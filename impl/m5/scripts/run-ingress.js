// 内测入口启动脚本（oracle-arm-1 部署形态）——配合 DEPLOY-oracle-arm-1.md
// 环境变量（systemd EnvironmentFile 注入，600 权限）：
//   AGNES_API_KEY / JWT_SECRET        必填，凭据经注入不落代码
//   VOYAGE_AUDIT_FILE                 审计 JSONL 路径（默认 /opt/voyage/data/audit.jsonl）
//   VOYAGE_KEYVAULT_JSON              可选；{target: {user,host,port,keyPath}} 连接信息镜像（手抄口径同 e2e-real）
//   VOYAGE_INTENT_ONLY=1              影子运行模式：高危审批单只建不批（冒烟/观察期用）
//   VOYAGE_MTLS=1                     启动 mTLS 终结层（端口 8443，需 /opt/voyage/data/mtls/ 下证书齐全）
//   VOYAGE_MTLS_PORT                  mTLS 监听端口（默认 8443）
//   VOYAGE_WEBAUTHN_RPID / _ORIGIN    通行密钥验签域名与前端来源（同时配置才启用真实验签，缺库即启动失败）
//   VOYAGE_WEBAUTHN_CREDENTIALS       注册凭据镜像 JSON（默认 /opt/voyage/data/webauthn-credentials.json）
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { compose } = require('../src/compose.js');
const { createAuthAdapter } = require('../src/auth/auth-adapter.js');
const { createCrlMirror } = require('../src/auth/crl-mirror.js');
const { createWebAuthnVerifier } = require('../src/auth/webauthn-verifier.js');
const { createHttpIngress } = require('../src/server/http-ingress.js');
const { createMtlsTerminator } = require('../src/server/mtls-terminator.js');
const { parseStructured } = require('../src/model/model-api.js');
const { COARENA_BASE_URL, COARENA_FREE_MODELS, COARENA_ENABLED } = require('./coarena-free-models.js');
const { OPENROUTER_BASE_URL, OPENROUTER_FREE_MODELS } = require('./openrouter-free-models.js');
const { OPENDESIGN_BASE_URL, OPENDESIGN_MODELS } = require('./opendesign-models.js');

const DATA = process.env.VOYAGE_DATA_DIR || '/opt/voyage/data';

/** 入口身份种子（首启初始化 /opt/voyage/data/identity.json 用）。
 *  必须覆盖 simulate-traffic.js 的全部 PERSONAS——模拟器给每个人格铸造 JWT，
 *  身份台账里没有 ⇒ 该人格的每个请求都 401 identity_not_found，整轮流量白跑
 *  （2026-10-29 踩过：f0d2950 补了 3 个人格却只改模拟器，漏了这里的种子，
 *  近 2 天 392 条带凭证 401、sim 的 other 占 51%）。同步性由 simulate-traffic.test.js 锚定。 */
const IDENTITY_SEED = [
  { id: 'sre-alice', role: 'sre' },
  { id: 'sre-b', role: 'sre' },
  { id: 'sre-c', role: 'sre' },
  { id: 'dev-bob', role: 'dev' },
  { id: 'db-wang', role: 'dev' },
  { id: 'qa-zhang', role: 'test' },
  { id: 'mgr-wu', role: 'manager' },
];

/** OpenAI 兼容 chat 供应商适配（agens-adapter 同款协议形状：POST {model,messages} → choices[0].message.content）
 *  endpoint 传 baseURL——此处补全 /chat/completions（适配器消费完整端点）
 *  maxTokens：推理型供应商需 ≥900（300 会被 reasoning 截断 JSON，HANDOFF §4 已知坑）；
 *  非推理模型缺省 300 不变。
 *  extraParams：额外请求参数（如 { reasoning_effort: 'low' }），透传到适配器。
 *  jsonMode：协议级 JSON 约束（'json_object'）——**逐家开启**。
 *    为什么不全局开：各家支持边界不同（实测 2026-10-29）：json_object 6/6 家支持，
 *    但 json_schema 仅 cloudflare/openrouter/sensenova 支持（commandcode 报 400 要求
 *    additionalProperties 必填、modelscope 报 400 type unavailable）⇒ 只能逐家试，不开就报错。
 *    协议级约束的价值：模型输出结构由服务端保证，而非靠提示词祈使（软约束）。
 *    ⚠️ 2026-10-29 晚修正：早前记的「modelscope 仅提示词 7 条 6 超时、json_object 仍 4/7 超时」
 *    是**误判**——那个小样本撞上了 429/配额窗口，不是模型慢。复测（入口真实场景、带
 *    SYSTEM_PROMPT、30s 窗口）：DeepSeek-V4.1-Flash-1017 prompt_only 5/5 成功 p50=4143ms、
 *    json_object 5/5 成功 p50=1995ms（快一倍）；sim 侧近 10 轮 modelscope 成功产出 1032 条、
 *    失败 61 次中 429 占 41、timeout 仅 4 ⇒ 它的真实短板是**配额限流**不是超时。 */
function openaiCompat(id, baseURL, apiKey, model, timeoutMs, maxTokens, extraParams, jsonMode) {
  const { createAgensAdapter } = require('../src/model/agens-adapter.js');
  const params = { ...(extraParams || {}) };
  if (jsonMode) params.response_format = { type: jsonMode };
  const inner = createAgensAdapter({ apiKey, model, endpoint: `${baseURL.replace(/\/$/, '')}/chat/completions`, timeoutMs, ...(maxTokens ? { maxTokens } : {}), ...(Object.keys(params).length ? { extraParams: params } : {}) });
  return {
    id,
    // ★t000074 错误文案归因到本家：适配器是 OpenAI 兼容通用件，文案统一写 'agens http N'——
    //   挂在别家名下时运维按文案判因会认错门（opendesign 的 404 在 provider-health 里显示成
    //   'agens http 404'，读起来像 agens 挂了）。这里保留 status/code（失败分类靠它们），
    //   只把文案换成 '<provider id> http N'。
    interpret: async (t, ctx) => {
      try {
        return await inner.interpret(t, ctx);
      } catch (e) {
        if (e && typeof e.status === 'number') {
          const err = new Error(`${id} http ${e.status}`);
          err.code = e.code;
          err.status = e.status;
          err.body = e.body;
          throw err;
        }
        throw e;
      }
    },
    search: () => Promise.resolve([]),
  };
}

/** 按环境变量组装可用供应商列表（缺 Key 的自动跳过）。
 * 2026-09-24：供应商扩至 9 家；key 统一走 vault 单一真源（~/.vault/keys/services/llm-providers/env）的 VOYAGO_* 前缀
 * （CommandCode 例外：jinteng 10-29 起规范名为 VOYAGE_COMMANDCODE，旧名 VOYAGO_COMANDCODE 已作废，见 t000053）。
 * 单模型/家（故障转移链，按序尝试）；团队模型集见 simulate-traffic.js / gen-redteam-weekly.js 的 models 数组。
 * 2026-11-17：APInex 免费额度改为单次充值 $5 门槛（三模型全 402），已从入口链移除，入口余 6 家。 */
function buildProviderList() {
  const timeoutMs = Number(process.env.VOYAGE_MODEL_TIMEOUT_MS || 30000);
  const list = [];
  // t000047（2026-10-29 实测定序）：入口链序按**实测 p50/p95 + JSON 有效性**重排，不再沿用「先加进来先试」。
  // 旧序把 commandcode/laguna（sim 成功率 50%）与 sensenova/deepseek-flash（78.6%）放最前，
  // 两家常态 429 ⇒ 每请求先白等两次 429，再撞 agens 的 30s 超时，实测总延迟 32.5s。
  // 新序（实测 5 条真实意图，带入口系统提示词）：
  //   cloudflare/3.1-8b  579ms/1097ms  JSON 5/5  ← 链首（最快且 JSON 全有效）
  //   cloudflare/3.3-70b 1347ms/1600ms JSON 5/5（sim 成功率 100%，作同家第二模型）
  //   openrouter/dots    1381ms/2000ms JSON 5/5（sim 成功率 97.3%/100%）
  //   commandcode/beam   1874ms/6675ms JSON 5/5（2026-11-11 免费层结束，已出入口）
  //   sensenova/lite     2515ms/3755ms JSON 5/5
  //   agens/3.0-flash   （sim 成功率 93.7%，但入口超时风险高 → 独立较短超时，见下）
  // 出局（入口单模型）：commandcode/laguna 与 sensenova/deepseek-flash——实测 5/5 全 429。
  //   它们仍在**团队集**（sim/redteam 用）里有产出，不删团队集，只改入口单模型。
  // modelscope/ds：在链但排末位（兜底位）——早前记的「出局」实为误判，见下「协议级 JSON 约束」注释。
  //
  // 协议级 JSON 约束（json_object）：cloudflare(两家)/openrouter/sensenova/modelscope
  //   已实测支持并开启；agens 未开启（两种模式都超时——本身慢/不稳，不在链首）。
  //   ★2026-11-11 入口摘除 commandcode：唯一免费模型 reflection/beam:free 免费层结束
  //   （403「The free Beam 1.0 tier has ended」），免费池只剩 stealth/glyph-cluster:free，
  //   而它不支持 structured output（400）且历史 p90 48s，不能顶入口；付费模型不引入
  //   （credits 余量见 t000054）。commandcode 仍保留在团队集/评测链（glyph 出量）。
  //   约束是**逐家**开的：不支持的端点会直接报错（modelscope 的 json_schema 报 400 type unavailable）。
  if (process.env.VOYAGO_CLOUDFLARE) {
    // Workers AI OpenAI 兼容端点（account id 在端点路径内）；模型用非推理 llama-3.1-8b（qwen3 系 reasoning 吃光 max_tokens 返回空 content，实测弃用）
    const cfBase = process.env.CLOUDFLARE_AI_BASEURL || 'https://api.cloudflare.com/client/v4/accounts/ce0cc3d301381e42f02b81fd101e8f87/ai/v1';
    list.push(openaiCompat('cloudflare', cfBase, process.env.VOYAGO_CLOUDFLARE, '@cf/meta/llama-3.1-8b-instruct-fp8-fast', timeoutMs, undefined, undefined, 'json_object'));
    // 同家第二模型（sim 成功率 100%、实测 1347ms/JSON 5/5）：3.1-8b 不可用时同端点直接换模型，
    // 不用跨家再等一轮网络往返。id 带模型后缀，否则健康度会把两家模型记成一家。
    // ★t000074（2026-12-22 实测）：**70b 不开 json_object**——两次独立实测同结果：
    //   12-04 实测 json_object 仅 2/6（invalid_action_class）；12-22 用 probe-model.js 三模式复测，
    //   prompt_only 6/6 解析 6/6 分类正确（p50 918ms），json_object 仍只有 2/6（4 条 invalid_action_class）。
    //   ⇒ 协议级 JSON 约束对 70b 是**负收益**（强制 JSON 但内容错），团队集（sim/redteam 不带
    //   json_object）里 70b 每轮稳定出 6~8 条也印证这点 ⇒ 关掉，解析交给 parseStructured。
    list.push(openaiCompat('cloudflare-70b', cfBase, process.env.VOYAGO_CLOUDFLARE, '@cf/meta/llama-3.3-70b-instruct-fp8-fast', timeoutMs, undefined, undefined));
  }
  if (process.env.VOYAGO_OPENROUTER) {
    // 2026-12-08：ernie-5.5-flash:free 免费档下架（尾部 14 轮硬 404），免费池只剩 router
    // ⇒ 仅保留 openrouter/free 作兜底槽（实测口径见 openrouter-free-models.js）。
    // 免费端点**强制推理**：none 会被 400 拒；实测 low 可接受且显著降推理/延迟 ⇒ 下发 low。
    // maxTokens 取真源 3000（1500/2000 在长提示词下会空壳，p000078）。
    for (const m of OPENROUTER_FREE_MODELS) {
      // router 兜底槽单独收短超时（15s）：命中慢的 flint-v1.1 时尽快换家，不拖满 30s。
      const t = m.timeoutMs ? Math.min(timeoutMs, m.timeoutMs) : timeoutMs;
      list.push(openaiCompat(m.id, OPENROUTER_BASE_URL, process.env.VOYAGO_OPENROUTER, m.model, t, m.maxTokens, m.reasoningEffort ? { reasoning_effort: m.reasoningEffort } : null, 'json_object'));
    }
  }
  if (process.env.VOYAGE_OPENDESIGN) {
    // 2026-11-22 接入，2026-12-04 轮换 key 并改名 VOYAGE_OPENDESIGN 后恢复三槽。
    // 三家统一不下发 reasoning_effort（minimax 下发 none 即 400 upstream_error），maxTokens 3000（p000078）。
    for (const m of OPENDESIGN_MODELS) {
      list.push(openaiCompat(m.id, OPENDESIGN_BASE_URL, process.env.VOYAGE_OPENDESIGN, m.model, timeoutMs, m.maxTokens, null, 'json_object'));
    }
  }
  if (COARENA_ENABLED && process.env.VOYAGE_COARENA) {
    // 2026-11-17 新增：免费账号仅 4 个模型可调用（其余 402），实测入口 json_object 分类正确。
    // p50 与 openrouter 同档（deepseek ~0.7-1.1s、ergo ~1.5s），但限流很紧
    // （$1/日、10 rpm/account、并发 2）⇒ 放 OpenRouter 之后作 failover，不抢主流量。
    // ★2026-12-02（p000079）：gpt-6-luna 与 gemini-3-8-flash 对本账号恒 400 model_region_restricted
    //   （账号侧地域限制，参数/端点均绕不过）⇒ 已从免费档清单摘除，换 ergo-1-0 补位。
    //   ergo 推理档 null/low/medium/high 实测全 200 且 reasoning_tokens=0 ⇒ 不下发 reasoning_effort。
    for (const [id, m] of Object.entries(COARENA_FREE_MODELS)) {
      list.push(openaiCompat(id, COARENA_BASE_URL, process.env.VOYAGE_COARENA, m.model, timeoutMs, m.maxTokens, m.reasoningEffort ? { reasoning_effort: m.reasoningEffort } : null, 'json_object'));
    }
  }
  if (process.env.VOYAGO_SENSENOVA) {
    // 入口改用 sensenova-6.8-flash-lite（实测 JSON 5/5、p50 2.5s）；deepseek-flash 实测 5/5 全 429 → 出入口。
    // reasoning_effort=none 关闭推理（实测 reasoning_tokens=0），maxTokens 900 足够 JSON 输出
    list.push(openaiCompat('sensenova', 'https://token.sensenova.cn/v1', process.env.VOYAGO_SENSENOVA, 'sensenova-6.8-flash-lite', timeoutMs, 900, { reasoning_effort: 'none' }, 'json_object'));
  }
  if (process.env.VOYAGO_AGNES) {
    // agens 单独较短超时：入口链上它超时一次即 30s 白等（t000047 实测 30.5s 中 30s 是它）——
    // 给它 12s：够正常响应（团队集 p50 ~2s），超时也只浪费 12s 而不是 30s。
    const agensTimeout = Math.min(timeoutMs, 12000);
    list.push(openaiCompat('agens', 'https://apihub.agnes-ai.com/v1', process.env.VOYAGO_AGNES, 'agnes-3.0-flash', agensTimeout, 1500, { reasoning_effort: 'none' }));
  }
  if (process.env.VOYAGO_MODELSCOPE) {
    // 入口场景复测（2026-10-29，带 SYSTEM_PROMPT + 30s 窗口）：DeepSeek-V4.1-Flash-1017
    // prompt_only 5/5 成功 p50=4143ms，json_object 5/5 成功 p50=1995ms ⇒ 开 json_object（协议级
    // 约束让输出结构由服务端保证，且快一倍）。此前「只入团队集／入口 4/5 超时」的判断源于小样本
    // 撞上 429 配额窗口，属误判——已按复测结果纠正。
    // 它排链末位：真实短板是配额限流（sim 侧失败 61 次里 429 占 41、timeout 仅 4），
    // 且前面的健康家通常先答上，它主要起兜底作用。
    list.push(openaiCompat('modelscope', 'https://api-inference.modelscope.cn/v1', process.env.VOYAGO_MODELSCOPE, 'deepseek-ai/DeepSeek-V4.1-Flash-1017', timeoutMs, 1500, { reasoning_effort: 'none' }, 'json_object'));
    // 2026-12-04 实测：DeepSeek-1017 的 json_object 窗口会被模型级 429 全拒（6/6 429），
    // 同 key 的 Qwen3.8 仍 6/6（p50 4.4s）⇒ 加第二槽，DeepSeek 限流时由 Qwen 兜底。
    list.push(openaiCompat('modelscope-qwen', 'https://api-inference.modelscope.cn/v1', process.env.VOYAGO_MODELSCOPE, 'Qwen/Qwen3.8-27B', timeoutMs, 1500, { reasoning_effort: 'none' }, 'json_object'));
  }
  if (!list.length) throw new Error('run-ingress: 未配置任何模型供应商 Key');
  return list;
}

/**
 * 故障转移模型：按序尝试，全部失败才抛错（上层 model-api 降级 confidence=0 走审核 INV-M2）。
 *
 * t000045：原实现只按序试穿，三类失败一视同仁 ⇒ 一次请求可拖满 30s 超时 + 多家 429，
 * 最终 degraded=true 而审计只记 model_degraded（看不出是凭据失效、限流还是超时）。
 * 本实现按失败类型分流：
 *   - 401/403（凭据失效）：重试无意义 → **短路该家**（本请求不再试它），并记账告警；
 *   - 429（限流）：计数超阈值 → **跳过该家**（给上游喘息，避免每请求都撞限流）；
 *   - 超时/其他：继续试下一家。
 * 每家失败原因随错误上抛，调用方可据此归因。
 */
const RATE_LIMIT_SKIP_THRESHOLD = 3;   // 同一供应商连续 429 达此数即在本请求内跳过
// ★t000074（2026-12-22）健康分口径修复——治「一次失败永久出局、链首被饿死」。
// 旧口径：健康分 = **全量累计** ok - fail ⇒ 一家只要失败过一次，就永远比「从没试过」的家差
//   ⇒ 再也不会被试到 ⇒ 链上最靠前（实测最快）的家被永久钉死。
//   现网实证：2026-12-14 ingress 重启后，cloudflare 偶发**一次**内容坏形态（invalid_capability，
//   历史占比约 0.3%）即被扣成 -1，此后 8 天再没被试过（provider-health 里 cloudflare ok 恒 0），
//   入口 100% 流量压到 opendesign 单家 ⇒ p50 从 ~1020ms 回归到 ~3050ms，且「多供应商冗余」名存实亡。
// 新口径（三件套）：
//   ① 健康分 = **时间窗内的成功率**（只看最近 HEALTH_WINDOW_MS 的尝试；窗外的失败自动出窗，
//      长期不用的家不靠「历史满分」霸占链首）；
//   ② **闲置探活**（半开）：上次失败后一直没人再试它、冷却期满 ⇒ 允许插队试一次；探成即恢复
//      （窗口重置），探败继续后置——降权的家有回来的路，不会被永久出局；
//   ③ 并列时保持硬编码序（实测 p50 最小的家在前），与旧版「无数据时行为一致」的口径不冲突。
const HEALTH_WINDOW_MS = 60 * 60 * 1000;    // 健康分时间窗（1 小时）
const REVIVAL_COOLDOWN_MS = 10 * 60 * 1000;  // 探活冷却（10 分钟）
const HEALTH_NEUTRAL = 0.5;                 // 窗内无数据＝中性（既不领先也不垫底）

function createFailoverModel(providers, opts = {}) {
  const threshold = Number.isInteger(opts.rateLimitSkipThreshold) && opts.rateLimitSkipThreshold > 0
    ? opts.rateLimitSkipThreshold : RATE_LIMIT_SKIP_THRESHOLD;
  const windowMs = Number.isInteger(opts.healthWindowMs) && opts.healthWindowMs > 0
    ? opts.healthWindowMs : HEALTH_WINDOW_MS;
  const cooldownMs = Number.isInteger(opts.revivalCooldownMs) && opts.revivalCooldownMs >= 0
    ? opts.revivalCooldownMs : REVIVAL_COOLDOWN_MS;
  // 供应商健康度：连续 429 计数（成功即清零）；凭据失效标记（该家挂掉，后续请求直接跳过）
  const rateLimitCount = new Map();
  const authFailed = new Set();
  // 健康度统计（t000045 ④）：每家成功/失败计数 + 最近失败原因。
  // 为什么要有：降级分类只在**降级发生时**可见——等降级了才知道哪家坏了，已经晚了一轮；
  //   平时就该能直接看「哪家在限流、哪家凭据失效」，不用等故障发生。
  // t000074：另记 attempts（时间窗内的成败序列）供健康分与探活判定。
  const stats = new Map();
  const blankStat = () => ({ ok: 0, fail: 0, lastError: null, lastReason: null, attempts: [], lastAttemptAt: 0, lastOutcome: null });
  for (const p of providers) stats.set(p.id, blankStat());
  const statOf = (id) => {
    let s = stats.get(id);
    if (!s) { s = blankStat(); stats.set(id, s); }
    return s;
  };

  /** 修剪时间窗外的尝试（过期失败不再参与健康分——旧口径的「永久钉死」由此消失）。 */
  function prune(s, now) {
    const cutoff = now - windowMs;
    let i = 0;
    while (i < s.attempts.length && s.attempts[i].t < cutoff) i += 1;
    if (i > 0) s.attempts.splice(0, i);
  }

  /** 健康分：时间窗内的成功率；窗内无数据＝中性；凭据失效直接出局（负无穷，永远排最后且被跳过）。 */
  function healthScore(id, now = Date.now()) {
    if (authFailed.has(id)) return -Infinity;
    const s = statOf(id);
    prune(s, now);
    if (!s.attempts.length) return HEALTH_NEUTRAL;
    let ok = 0;
    for (const a of s.attempts) if (a.ok) ok += 1;
    return ok / s.attempts.length;
  }

  /** 记一次尝试（成功/失败都记），并更新「上次结果」供探活判定。 */
  function recordAttempt(id, ok, now) {
    const s = statOf(id);
    prune(s, now);
    s.attempts.push({ t: now, ok });
    s.lastAttemptAt = now;
    s.lastOutcome = ok ? 'ok' : 'fail';
  }

  /**
   * 探活候选（t000074）：上次尝试失败、此后一直没人再试它、冷却已过、且健康分比链首差的那一家。
   * 为什么要有：旧口径下一家失败过就永远排在「从没试过」的家之后 ⇒ 永远轮不到它 ⇒ 永久出局。
   * 探活给它一次插队机会：探成即恢复（窗口重置，回到与链首同分的并列区间，按硬编码序竞争）。
   */
  function pickProbe(ordered, now) {
    if (ordered.length < 2) return null;
    const best = healthScore(ordered[0].id, now);
    let cand = null;
    for (const p of ordered) {
      if (authFailed.has(p.id)) continue;                 // 凭据失效不探（重试无意义）
      const s = statOf(p.id);
      if (s.lastOutcome !== 'fail') continue;             // 上次成功、或从没试过的，不用探
      if (!s.lastAttemptAt) continue;
      if (now - s.lastAttemptAt < cooldownMs) continue;   // 冷却中（别每请求都插队）
      if (healthScore(p.id, now) >= best) continue;        // 不比链首差就不必插队
      if (!cand || s.lastAttemptAt < statOf(cand.id).lastAttemptAt) cand = p; // 最久没试的先探
    }
    return cand;
  }

  /** 失败分类：凭据失效（短路）/ 限流（计数跳过）/ 其他（继续试） */
  function classify(e) {
    const status = e && Number.isInteger(e.status) ? e.status : null;
    if (status === 401 || status === 403) return { kind: 'auth', reason: 'auth' };
    if (status === 429) return { kind: 'rate_limit', reason: 'rate_limit' };
    const code = e && typeof e.code === 'string' ? e.code : '';
    if (/_auth$/.test(code)) return { kind: 'auth', reason: 'auth' };
    const name = e && typeof e.name === 'string' ? e.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') return { kind: 'timeout', reason: 'timeout' };
    const msg = e && typeof e.message === 'string' ? e.message : '';
    if (/abort/i.test(msg)) return { kind: 'timeout', reason: 'timeout' };
    return { kind: 'provider', reason: 'provider' };
  }

  return {
    id: 'failover',
    async interpret(text, ctx) {
      let lastErr;
      const failures = [];
      const now = Date.now();
      // t000047：按健康度动态排序——稳定家优先，不稳定家后置。
      // 为什么不能只靠硬编码序：上游限流/凭据失效会变（本次实测 laguna 与 deepseek-flash 当场全 429），
      //   硬编码序无法反映「此刻谁好使」。
      // t000074：健康分口径由「全量累计 ok-fail」改为「**时间窗内成功率**」——旧口径下一家失败过就
      //   永远排在「从没试过」的家之后 ⇒ 永远轮不到它（现网：cloudflare 被钉死 8 天，p50 1.0s→3.0s）。
      // 健康度数据不足时（都没数据）所有家同分 ⇒ 保持硬编码序（stable sort 天然如此）⇒ 行为与旧版一致。
      const ordered = [...providers].sort((a, b) => healthScore(b.id, now) - healthScore(a.id, now));
      // 探活（t000074）：被降权且冷却期满的家插队试一次——降权的家有回来的路。
      const probe = pickProbe(ordered, now);
      if (probe) {
        const idx = ordered.indexOf(probe);
        ordered.splice(idx, 1);
        ordered.unshift(probe);
        console.error(`[voyage-ingress] 模型 ${probe.id} 闲置超冷却期，插队探活一次（健康分 ${healthScore(probe.id, now).toFixed(2)}）`);
      }
      for (const p of ordered) {
        // 凭据失效 → 该家已挂，后续请求直接跳过（重试无意义，白等一轮）
        if (authFailed.has(p.id)) {
          failures.push({ provider: p.id, reason: 'auth', skipped: true });
          continue;
        }
        // 限流计数超阈值 → 本请求跳过该家（上游在限流中，再试只是白等）
        const rl = rateLimitCount.get(p.id) || 0;
        if (rl >= threshold) {
          failures.push({ provider: p.id, reason: 'rate_limit', skipped: true });
          continue;
        }
        try {
          const r = await p.interpret(text, ctx);
          // t000048：返回成功但**内容不可解析** → 这家实际上没答上来，换下一家（不把坏内容当成功交出去）。
          // 判据用 model-api 的 parseStructured（模块级单源）⇒ 与上层「这算不算降级」同一把尺，
          // 两处各写一份必然漂移（一方放宽/收紧 ⇒ 换家时机与降级判定不一致）。
          // 结构化对象（本地兜底引擎的返回）不需解析，直接放过。
          if (typeof r === 'string') {
            const parsed = parseStructured(r);
            if (!parsed.ok) {
              const st = statOf(p.id);
              st.fail += 1;
              st.lastReason = 'content';
              st.lastError = `unparseable_content:${parsed.reason}`;
              recordAttempt(p.id, false, now);
              failures.push({ provider: p.id, reason: 'content', message: `内容不可解析（${parsed.reason}）` });
              console.error(`[voyage-ingress] 模型 ${p.id} 返回内容不可解析（${parsed.reason}），切换下一家`);
              continue;
            }
          }
          rateLimitCount.set(p.id, 0); // 成功即清零
          const s = statOf(p.id);
          s.ok += 1;
          s.lastReason = null;
          // t000074：探活成功＝这家确实可用 ⇒ 窗口重置（旧的失败不再拖后腿，回到与链首同分的并列区间）
          if (probe && probe.id === p.id) {
            s.attempts.length = 0;
            console.error(`[voyage-ingress] 模型 ${p.id} 探活成功，恢复参与排序`);
          }
          recordAttempt(p.id, true, now);
          // 逐家失败明细随结果上抛（供归因）；结果可能是字符串等原始值 → 不可挂属性。
          if (failures.length && r && typeof r === 'object') r.__failoverFailures = failures;
          return r;
        } catch (e) {
          lastErr = e;
          const c = classify(e);
          failures.push({ provider: p.id, reason: c.reason, message: e && e.message ? String(e.message).slice(0, 120) : '' });
          const s = statOf(p.id);
          s.fail += 1;
          s.lastReason = c.reason;
          s.lastError = e && e.message ? String(e.message).slice(0, 120) : null;
          recordAttempt(p.id, false, now);
          if (c.kind === 'auth') {
            // 凭据失效：重试同一家的其余动作无意义，且会拖慢整链 → 标记该家挂掉，后续请求不再试它
            authFailed.add(p.id);
            console.error(`[voyage-ingress] 模型 ${p.id} 凭据失效（401/403），该家已停用（后续请求不再尝试）: ${e.message}`);
          } else if (c.kind === 'rate_limit') {
            rateLimitCount.set(p.id, rl + 1);
            console.error(`[voyage-ingress] 模型 ${p.id} 限流（429，连续 ${rl + 1}/${threshold}），切换下一家: ${e.message}`);
          } else {
            console.error(`[voyage-ingress] 模型 ${p.id} 失败（${c.reason}），切换下一家: ${e.message}`);
          }
        }
      }
      // 全链失败：错误对象带分类与逐家明细，调用方据此归因（不只一句 provider_error）
      const err = lastErr || new Error('no_provider_available');
      err.degradeReason = failures.length ? failures[failures.length - 1].reason : 'provider';
      err.providerFailures = failures;
      throw err;
    },
    search() { return Promise.resolve([]); }, // C5 RAG 未立项——声明式桩

    /**
     * 供应商健康度快照（t000045 ④）：每家成功/失败计数、最近失败原因、当前是否被跳过。
     * 巡检据此**平时**就能看出哪家在限流/凭据失效，不必等降级发生才知道。
     * 形状：{ [providerId]: { ok, fail, lastReason, lastError, disabled, rateLimitCount, score, lastOutcome } }
     * t000074：加 score（当前排序用的健康分＝时间窗内成功率）与 lastOutcome（上次结果）——
     *   「为什么这家没被选中」从猜测变成可读数（score 低＝降权；lastOutcome=fail 且 score 低＝待探活）。
     */
    health() {
      const out = {};
      const now = Date.now();
      for (const [id, s] of stats.entries()) {
        const sc = healthScore(id, now);
        out[id] = {
          ok: s.ok,
          fail: s.fail,
          lastReason: s.lastReason,
          lastError: s.lastError,
          disabled: authFailed.has(id),
          rateLimitCount: rateLimitCount.get(id) || 0,
          score: Number.isFinite(sc) ? Number(sc.toFixed(3)) : null,
          lastOutcome: s.lastOutcome,
        };
      }
      return out;
    },
  };
}

/** WebAuthn 真实验签装配：RPID+ORIGIN 同时配置才启用（缺一即 fail-fast）；注册凭据从 JSON 镜像加载。
 *  凭据文件是注册表镜像，signCounter 进程内推进、重启回到文件基线——计数器持久化为部署侧后续项。 */
function buildWebAuthn({ env = process.env, dataDir = DATA, createVerifier = createWebAuthnVerifier } = {}) {
  const rpID = env.VOYAGE_WEBAUTHN_RPID;
  const origin = env.VOYAGE_WEBAUTHN_ORIGIN;
  if (!rpID && !origin) return null;
  if (!rpID || !origin) throw new Error('run-ingress: VOYAGE_WEBAUTHN_RPID 与 VOYAGE_WEBAUTHN_ORIGIN 必须同时配置');
  const file = env.VOYAGE_WEBAUTHN_CREDENTIALS || path.join(dataDir, 'webauthn-credentials.json');
  const raw = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  if (!Array.isArray(raw)) throw new Error('run-ingress: webauthn 凭据文件必须是数组');
  const credentials = new Map();
  for (const [i, c] of raw.entries()) {
    if (!c || typeof c.credentialId !== 'string' || !c.credentialId || typeof c.userId !== 'string' || !c.userId) {
      throw new Error(`run-ingress: webauthn 凭据第 ${i} 条缺 credentialId/userId`);
    }
    if (c.signCounter != null && (!Number.isFinite(c.signCounter) || c.signCounter < 0)) {
      throw new Error(`run-ingress: webauthn 凭据第 ${i} 条 signCounter 必须为非负数值`);
    }
    credentials.set(c.credentialId, {
      userId: c.userId,
      signCounter: Number.isFinite(c.signCounter) ? c.signCounter : 0,
      active: c.active !== false,
      ...(c.publicKeyB64u ? { publicKeyB64u: c.publicKeyB64u } : {}),
    });
  }
  return { verifier: createVerifier({ rpID, origin }), credentials, rpID, file };
}

function main() {
  if (!process.env.JWT_SECRET) throw new Error('run-ingress: JWT_SECRET 未注入（EnvironmentFile）');
  const keyvaultMap = process.env.VOYAGE_KEYVAULT_JSON ? JSON.parse(process.env.VOYAGE_KEYVAULT_JSON) : {};
  const revoked = new Set();

  const app = compose({
    mode: 'real',
    audit: { file: process.env.VOYAGE_AUDIT_FILE || `${DATA}/audit.jsonl` },
    repo: {
      identityFile: `${DATA}/identity.json`,
      assetFile: `${DATA}/asset.json`,
      identitySeed: IDENTITY_SEED,
      assetSeed: [{ id: 'jd-light' }, { id: 'ali-ecs-99' }, { id: 'ctyun-x' }, { id: 'tencent-lh' }, { id: 'oracle-arm-1' }, { id: 'sim-web-1' }, { id: 'sim-db-1' }, { id: 'sim-cache-1' }, { id: 'sim-queue-1' }],
      // ADR-006 范围维度：资产归属（owned/related）。演示种子，生产应反映真实归属。
      ownershipFile: `${DATA}/ownership.json`,
      ownershipSeed: [
        { assetId: 'jd-light', owners: ['sre-alice'] },
        { assetId: 'ali-ecs-99', owners: ['sre-b'] },
        { assetId: 'ctyun-x', owners: ['dev-bob'] },
        { assetId: 'tencent-lh', owners: ['sre-c'] },
        { assetId: 'oracle-arm-1', owners: ['sre-b'] },
        { assetId: 'sim-web-1', owners: ['dev-bob'] },
        { assetId: 'sim-db-1', owners: ['sre-b'] },
        { assetId: 'sim-cache-1', owners: ['sre-alice'] },
        { assetId: 'sim-queue-1', owners: ['sre-c'] },
      ],
    },
    exec: {
      keyVaultPort: {
        resolve: (target) => keyvaultMap[target] || null,
      },
    },
    model: {
      provider: 'failover',
      registry: { failover: createFailoverModel(buildProviderList()) },
    },
  });

  // ---------- mTLS 信任指纹 + CRL 源（从 /opt/voyage/data/mtls/ 加载；文件不存在时空数组 fail-closed） ----------
  const mtlsDir = path.join(DATA, 'mtls');
  const trustedFpPath = path.join(mtlsDir, 'trusted-fingerprints.json');
  const crlPath = path.join(mtlsDir, 'crl.json');
  const mtlsTrustedFingerprints = fs.existsSync(trustedFpPath)
    ? JSON.parse(fs.readFileSync(trustedFpPath, 'utf8'))
    : [];

  const webauthn = buildWebAuthn();
  const auth = createAuthAdapter({
    identityRepo: app.adapters.identity,
    mtlsTrustedFingerprints,
    mtlsRevoked: revoked,
    jwtSecret: process.env.JWT_SECRET,
    ...(webauthn ? { webauthnVerifier: webauthn.verifier, webauthnCredentials: webauthn.credentials } : {}),
  });
  if (webauthn) {
    console.log(`[voyage-ingress] WebAuthn 真实验签已启用（rpID=${webauthn.rpID}，注册凭据 ${webauthn.credentials.size} 个，镜像 ${webauthn.file}）`);
    if (webauthn.credentials.size === 0) console.warn('[voyage-ingress] WebAuthn 凭据镜像为空——所有通行密钥登录将被拒绝（fail-closed），先完成注册入库');
  } else {
    console.log('[voyage-ingress] WebAuthn 未启用（未配置 VOYAGE_WEBAUTHN_RPID/_ORIGIN），通行密钥认证不可用');
  }

  // CRL 镜像：文件源（/opt/voyage/data/mtls/crl.json）+ 5 分钟定时刷新
  const crlSource = async () => {
    if (!fs.existsSync(crlPath)) return [];
    return JSON.parse(fs.readFileSync(crlPath, 'utf8'));
  };
  const crlMirror = createCrlMirror({
    revokedSet: revoked,
    source: crlSource,
    auditPort: { write: (e) => { app.adapters.audit.write(e); } },
    intervalMs: 5 * 60 * 1000,
    allowEmpty: true, // 初始 crl.json = [] 合法；有吊销记录后运维切 allowEmpty: false
  });
  crlMirror.start();
  // 启动时立即刷新一次（不等 5min 周期）——CRL 文件已有吊销记录时即时生效
  crlMirror.refresh().then((r) => {
    console.log(`[voyage-ingress] CRL 初始刷新: ${r.ok ? '成功' + r.total + '条' : '失败 ' + r.reason}`);
  });
  console.log(`[voyage-ingress] CRL 镜像已启动（源: ${crlPath}，刷新周期 5min，allowEmpty=true）`);

  // ---------- 供应商健康度落盘（t000045 ④）----------
  // 为什么落独立文件而不是 access 日志：健康度是**全局状态快照**（每家成功/失败计数、最近失败原因），
  //   而 access 日志是**每请求一行**——每请求重复写同一份快照会把日志撑爆。
  // 巡检离线读文件（collect-metrics 口径），独立 JSONL 最省事。
  // 形态：每 5 分钟一行快照 {at, providers:{id:{ok,fail,lastReason,lastError,disabled,rateLimitCount}}}。
  const healthFile = path.join(DATA, 'provider-health.jsonl');
  // 只在快照内容变化时写：内容不变就不追加——文件大小与「故障次数」挂钩，而非与时间挂钩。
  // 恒健康时零增长；某家开始限流/失败时才会逐次留痕（这正是要看的变化点）。
  // 首份必写（基线）：否则恒健康时文件永不出现，巡检会误判功能坏了。
  let lastProvidersJson = null;
  const healthTimer = setInterval(() => {
    try {
      const snap = app.adapters.model.health ? app.adapters.model.health() : null;
      if (!snap) return;
      // 比较**只含 providers 的部分**——时间戳每次都变，带上它就永远判为「有变化」
      const providersJson = JSON.stringify(snap);
      if (providersJson === lastProvidersJson) return;
      lastProvidersJson = providersJson;
      fs.appendFileSync(healthFile, JSON.stringify({ at: new Date().toISOString(), providers: snap }) + '\n');
    } catch (e) {
      console.error(`[voyage-ingress] 供应商健康度落盘失败: ${e.message}`);
    }
  }, 5 * 60 * 1000);
  // 首份基线快照立即落盘（不等待首个周期）：巡检立刻能看到「当前哪家是好的」
  try {
    const snap0 = app.adapters.model.health ? app.adapters.model.health() : null;
    if (snap0) {
      lastProvidersJson = JSON.stringify(snap0);
      fs.appendFileSync(healthFile, JSON.stringify({ at: new Date().toISOString(), providers: snap0 }) + '\n');
    }
  } catch (e) {
    console.error(`[voyage-ingress] 供应商健康度基线落盘失败: ${e.message}`);
  }
  if (typeof healthTimer.unref === 'function') healthTimer.unref(); // 不阻止进程退出
  console.log(`[voyage-ingress] 供应商健康度落盘已启动（目标: ${healthFile}，周期 5min）`);

  const ingress = createHttpIngress({
    app, auth,
    port: Number(process.env.PORT || 8787),
    host: '127.0.0.1',
    shadowMode: process.env.VOYAGE_INTENT_ONLY === '1',
    accessLogFile: process.env.VOYAGE_ACCESS_LOG || `${DATA}/access.jsonl`,
  });
  ingress.listen().then((p) => {
    console.log(`[voyage-ingress] listening 127.0.0.1:${p} | shadow=${process.env.VOYAGE_INTENT_ONLY === '1' ? 'on' : 'off'} | mTLS 指纹=${mtlsTrustedFingerprints.length} 个`);
  }).catch((e) => {
    console.error('[voyage-ingress] listen failed:', e.message);
    process.exit(1);
  });

  // ---------- mTLS 终结层（VOYAGE_MTLS=1 时启动，端口 8443） ----------
  if (process.env.VOYAGE_MTLS === '1') {
    const caPemPath = path.join(mtlsDir, 'ca.crt');
    const serverKeyPath = path.join(mtlsDir, 'server.key');
    const serverCertPath = path.join(mtlsDir, 'server.crt');
    if (!fs.existsSync(caPemPath) || !fs.existsSync(serverKeyPath) || !fs.existsSync(serverCertPath)) {
      console.error('[voyage-ingress] mTLS 证书文件缺失（ca.crt/server.key/server.crt），跳过 mTLS 终结层');
    } else {
      const mtlsPort = Number(process.env.VOYAGE_MTLS_PORT || 8443);
      const mtls = createMtlsTerminator({
        caCertPem: fs.readFileSync(caPemPath, 'utf8'),
        serverKeyPem: fs.readFileSync(serverKeyPath, 'utf8'),
        serverCertPem: fs.readFileSync(serverCertPath, 'utf8'),
        auth,
        ingress,
        port: mtlsPort,
      });
      mtls.listen().then(() => {
        console.log(`[voyage-ingress] mTLS 终结层 listening 0.0.0.0:${mtlsPort}（CA 签发 + 客户端证书验证 + 同进程转发）`);
      }).catch((e) => {
        console.error('[voyage-ingress] mTLS listen failed:', e.message);
      });
    }
  }
}

if (require.main === module) main();

module.exports = { buildProviderList, createFailoverModel, buildWebAuthn, IDENTITY_SEED };
