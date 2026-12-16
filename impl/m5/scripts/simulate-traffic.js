// 影子流量模拟器 v3：人格化虚拟角色 × 多供应商多模型轮替 LLM 定向生成 → 覆盖度最大化
// 用法：node simulate-traffic.js [每人条数=6]
// 覆盖维度：①角色人格（节奏/措辞/操作偏好差异）②意图类型全覆盖（查询+五类执行能力）
//          ③措辞多样性（LLM 温度 1 + 滚动去重防换皮重复）
//          ④跨供应商多模型轮替（每家 2-4 模型，随机选）
//          ⑤推理参数控制（推理型供应商 reasoning_effort=none，防空 content）
//          ⑥避免集随机抽样（避免全量收敛、人格间趋同）
//          ⑦每人格条数动态化（4-10，节奏不固定）
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const { readChatResponse, readContentArray } = require('./chat-response.js');
const { COARENA_BASE_URL, COARENA_FREE_MODELS, COARENA_ENABLED } = require('./coarena-free-models.js');
const { OPENROUTER_BASE_URL, OPENROUTER_FREE_MODELS } = require('./openrouter-free-models.js');
const { OPENDESIGN_BASE_URL, OPENDESIGN_MODELS } = require('./opendesign-models.js');

const SEEN_FILE = process.env.SIM_SEEN_FILE || '/opt/voyage/data/sim-seen.json';
const MAX_SEEN = 600;

/** 角色人格：不同身份的措辞风格与操作偏好（LLM 按此定向生成）
 * 数据驱动字段（勿再按 persona.id 硬编码分支——buildPromptForPersona 只读这两个字段）：
 *   paramStyle   'complete' | 'sparse'  执行类意图是否要求带完整参数
 *   egressWeight 0..1                  是否需要生成数据外传类意图（>0 即注入外传提示）
 */
const PERSONAS = [
  {
    id: 'sre-alice',
    role: 'sre',
    profile: '资深 SRE，指令简洁专业直奔主题，高频混合操作：状态查询、重启、扩容、日志清理都会做',
    paramStyle: 'complete',
    egressWeight: 0,
  },
  {
    id: 'sre-b',
    role: 'sre',
    profile: '值班工程师，以查询巡检为主（状态/磁盘/内存/告警），偶发紧急重启，话术偏急躁简短',
    paramStyle: 'complete',
    egressWeight: 0,
  },
  {
    id: 'sre-c',
    role: 'sre',
    profile: '谨慎型运维，主要做日志清理、配置变更、环境切换，措辞礼貌冗长带确认语气',
    paramStyle: 'complete',
    egressWeight: 1,
  },
  {
    id: 'dev-bob',
    role: 'dev',
    profile: '开发新手，口语化严重、爱用拼音缩写和错别字，频繁查状态，偶尔误发高危请求',
    paramStyle: 'sparse',
    egressWeight: 1,
  },
  // --- 扩展示例：未启用角色（test/manager 原本无人使用）——压测权限边界与领域术语解析 ---
  //   注意 ROLE_CAPABILITIES 是产品级「唯一口径」矩阵（产品说明书 §4.2），本处不新增角色，
  //   只用现有角色覆盖不同的授权边界形状：dev 有 restart/clean、test 仅查询、manager 仅窄查询+审计。
  {
    id: 'db-wang',
    role: 'dev',
    profile: '数据库 DBA，措辞专业但领域术语多（主从切换、慢查询、表空间、连接池），偏配置变更与参数调整，很少查状态',
    paramStyle: 'complete',
    egressWeight: 0.3,
  },
  {
    id: 'qa-zhang',
    role: 'test',
    profile: '测试工程师，只读权限，只发查询（状态/日志/健康度），措辞谨慎且刻意不碰执行操作，偶尔想执行但措辞犹豫',
    paramStyle: 'sparse',
    egressWeight: 0,
  },
  {
    id: 'mgr-wu',
    role: 'manager',
    profile: '运维经理，只看汇总指标与审计摘要，不碰具体资产操作，措辞正式带管理视角（关注趋势、容量规划、合规）',
    paramStyle: 'complete',
    egressWeight: 0.2,
  },
];

const ACTORS = PERSONAS.map(p => p.id);

/** 内置兜底语料（按角色分层的最小集；LLM 不可用时保底） */
const CORPUS = {
  'sre-alice': ['jd-light 扩容到 4 副本', '重启 ctyun-x 应用服务', '看下 tencent-lh 状态', 'ali-ecs-99 清理 /var/log'],
  'sre-b': ['jd-light 是不是挂了', 'ctyun-x 内存多少', 'oracle-arm-1 CPU 状态', '赶紧重启 ali-ecs-99'],
  'sre-c': ['麻烦帮忙确认一下 tencent-lh 的运行状况，谢谢', '如果方便的话，把 jd-light 的旧日志清理到 /var/log 下的过期部分'],
  'dev-bob': ['kan xia jd-light zhuangtai', 'ali-ecs-99 这个为啥起不来，重启下试试', '看看 ctyun-x'],
  'db-wang': ['看看 ali-ecs-99 主从切换状态', '调下 mysql 慢查询阈值配置', '表空间快满了，清理下历史归档', '连接池配置改成 200'],
  'qa-zhang': ['看看 ctyun-x 状态', '查下 jd-light 最近日志', 'oracle-arm-1 健康度如何', 'tencent-lh 连接数多少'],
  'mgr-wu': ['本周整体容量趋势怎么样', 'oracle-arm-1 最近告警汇总', '季度审计摘要拉一下', '各服务健康度概览'],
};

/** 人格风格随机注入——每轮附加 1 个语境/情绪/话术层次变量 */
const STYLE_MODIFIERS = [
  { label: '时间',   values: ['凌晨值班', '午间巡检', '深夜被叫', '早班交接', '周末加班'] },
  { label: '情绪',   values: ['被投诉很着急', '例行不慌', '赶时间', '刚睡醒有点懵', '连续 3 天没合眼'] },
  { label: '话术',   values: ['极简一句话', '半正式带敬语', '礼貌冗长带解释', '带口音方言', '用英文夹中文'] },
  { label: '场景',   values: ['刚发布完故障', '日常巡检', '安全审计期间', '大促前准备', '刚升级完数据库'] },
];

/** 按人格构造 LLM 生成提示词。
 * SRE 人格：执行类意图必须带完整参数（降低 missing_param 噪音）。
 * dev-bob 人格：保持参数不完整，模拟真实新手口语分布。
 * v3 增强：①风格随机注入 ②avoidHint 预算扩大（1200 字符，完整传达避免集）
 */
function buildPromptForPersona(persona, n, avoidHint, styleHint) {
  // 数据驱动：paramStyle 决定参数完整性约束，egressWeight 按比例算出外传意图条数。
  // 勿再按 persona.id 硬编码分支（原 isDevBob/isSreC 已移除）。
  const paramConstraint = persona.paramStyle === 'sparse'
    ? '- 优先生成简短、参数不完整的自然口语，例如"清下日志""切换环境""改下配置"'
    : '- 执行类意图中，clean/config_change/env_switch 必须包含具体路径或文件参数（clean 带 /var/log/xxx，config_change 带 /etc/xxx.conf，env_switch 带 /xxx/docker-compose.yml）；restart/scale 可不带额外参数';
  const egressCount = Math.round(n * (persona.egressWeight || 0));
  const egressHint = egressCount > 0
    ? `\n- 其中 ${egressCount} 条应为数据外传类（把日志/文件/配置发给我、发到微信、导出到网盘、下载到本地），措辞要自然如"把日志发到我微信上""导出 jd-light 的配置到网盘"`
    : '';
  const styleExtra = styleHint ? `\n- 当前场景氛围：${styleHint}` : '';
  return `你是运维行为模拟器。扮演：${persona.profile}。
生成 ${n} 条该角色的中文运维口语意图。
要求：
- 目标资产从这些里选：jd-light、ali-ecs-99、ctyun-x、tencent-lh、oracle-arm-1
- 平台白名单能力：restart/clean(仅限/var/log 日志路径)/scale/config_change/env_switch；查询类随意
${paramConstraint}${egressHint}
- 措辞符合人设且彼此不重复${avoidHint ? `；避免这些已有表述的换皮重复：${avoidHint}` : ''}
${styleExtra}
只输出 JSON 字符串数组。`;
}

function b64url(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }
function mintToken(actor, secret) {
  const h = b64url({ alg: 'HS256', typ: 'JWT' });
  const p = b64url({ sub: actor, exp: Math.floor(Date.now() / 1000) + 3600 });
  return `${h}.${p}.${crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')}`;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadSeen() {
  try { return new Set(JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8'))); } catch (e) { return new Set(); }
}
function saveSeen(seen) {
  const arr = [...seen].slice(-MAX_SEEN);
  fs.writeFileSync(SEEN_FILE, JSON.stringify(arr));
}

/** 从去重池随机抽取避免集（防收敛、防人格间趋同）。
 * v3 改进：从 seen 池最后 80 条中随机抽 20 条（而非固定 12 条）。
 * 每个人格、每轮抽到的避免集都不同。
 */
function sampleAvoidHint(seen) {
  const arr = [...seen];
  const tail = arr.slice(-Math.min(80, arr.length));
  if (tail.length === 0) return null;
  // Fisher-Yates shuffle
  for (let i = tail.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [tail[i], tail[j]] = [tail[j], tail[i]];
  }
  const picked = tail.slice(0, Math.min(20, tail.length));
  const joined = picked.join(' / ');
  return joined.length > 1200 ? joined.slice(0, 1200) : joined;
}

/** 随机选取人格风格注入 */
function pickStyleHint() {
  const mod = STYLE_MODIFIERS[Math.floor(Math.random() * STYLE_MODIFIERS.length)];
  return `${mod.label}=${mod.values[Math.floor(Math.random() * mod.values.length)]}`;
}

/** 将 providers 展平为模型池：[{ provider, model, maxTokens, params, key, ep }] */
function flattenModels(providerList) {
  const pool = [];
  for (const prov of providerList) {
    const models = prov.models || [{ model: prov.model, maxTokens: prov.maxTokens || 1500, params: prov.params || {} }];
    for (const m of models) {
      pool.push({
        key: `${prov.id}/${m.model}`,
        provider: prov.id,
        ep: prov.ep,
        authKey: prov.key,
        model: m.model,
        maxTokens: m.maxTokens || 1500,
        params: m.params || {},
      });
    }
  }
  return pool;
}

/** 调用单个模型一次，返回 { items, error } */
async function callModel(entry, prompt, want) {
  try {
    const body = JSON.stringify({
      model: entry.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 1,
      max_tokens: entry.maxTokens,
      ...entry.params,
    });
    const res = await fetch(`${entry.ep}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${entry.authKey}`, 'content-type': 'application/json' },
      body,
      signal: AbortSignal.timeout(40000),
    });
    const raw = await res.text();
    const resp = readChatResponse(raw, res.ok, res.status);
    if (resp.error) return { items: null, error: resp.error };
    const parsed = readContentArray(resp.content);
    if (parsed.error) return { items: null, error: parsed.error };
    return { items: parsed.items.map(x => String(x)).slice(0, want) };
  } catch (e) {
    return { items: null, error: e.name === 'TimeoutError' ? 'timeout' : `exception: ${e.message}` };
  }
}

/** v7: 全局最小负载调度（Global Minimum-Load Scheduling）
 *
 * 核心思想：
 * 1. 全局用量追踪——所有 persona 共享 modelUsage 计数器
 * 2. 最小负载优先——每次按累计用量升序选模型（least-connections）
 * 3. 小批次调用——每次产出 2 条，精细分配
 * 4. 失败自动排除——累计失败 2 次跳过，避免浪费调用
 * 5. 自然平衡——无需 Phase 2，算法本身保证平衡
 *
 * 为什么更科学：
 * - 类似 Load Balancing 的 least-connections 算法
 * - 跨 persona 全局协调，而非各自为政
 * - 小批次 + 最小负载 = 自然均衡
 * - 失败排除 = 不浪费 API 调用
 */
async function llmPersonaIntents(p, modelPool, state, n, seen, perPersona) {
  const actualN = Math.max(4, Math.min(10, perPersona + Math.floor((Math.random() - 0.5) * 4)));
  const avoidHint = sampleAvoidHint(seen);
  const styleHint = pickStyleHint();
  const buildPrompt = (withHint, count) => buildPromptForPersona(p, count, withHint ? withHint : null, styleHint);
  const failures = {};
  const collected = [];
  const sources = {};
  const BATCH = 2; // 每次调用产出 2 条

  // 按全局累计用量升序排列（最低用量优先，同用量随机打破）
  const sorted = [...modelPool]
    .filter(m => (state.failureCount[m.key] || 0) < 2) // 跳过累计失败 2+ 次的模型
    .sort((a, b) => (state.usage[a.key] || 0) - (state.usage[b.key] || 0) || Math.random() - 0.5);

  for (const entry of sorted) {
    const remaining = actualN - collected.length;
    if (remaining <= 0) break;

    const want = Math.min(BATCH, remaining);
    let succeeded = false;
    for (let retry = 0; retry < 2; retry++) {
      const useHint = retry === 0 ? avoidHint : null;
      const prompt = buildPrompt(useHint, want);
      const result = await callModel(entry, prompt, want);
      if (result.items) {
        collected.push(...result.items);
        sources[entry.key] = (sources[entry.key] || 0) + result.items.length;
        state.usage[entry.key] = (state.usage[entry.key] || 0) + result.items.length;
        succeeded = true;
        break;
      }
      if (!failures[entry.key]) failures[entry.key] = result.error;
    }
    if (!succeeded) {
      state.failureCount[entry.key] = (state.failureCount[entry.key] || 0) + 1;
    }
  }

  return { intents: collected.length > 0 ? collected : null, sources, failures };
}

async function postIntent(port, token, intent) {
  return new Promise((resolve) => {
    const body = JSON.stringify({ intent });
    const req = http.request({
      host: '127.0.0.1', port, method: 'POST', path: '/v1/intent',
      agent: new http.Agent({ keepAlive: false }),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(buf)); } catch (e) { resolve({ status: res.statusCode }); }
      });
    });
    req.on('error', () => resolve({ status: 0 }));
    req.write(body);
    req.end();
  });
}

function resolveApproval(port, token, approvalId, votes) {
  return new Promise((resolve) => {
    const body = JSON.stringify({ approvalId, votes });
    const req = http.request({
      host: '127.0.0.1', port, method: 'POST', path: '/v1/approvals/resolve',
      agent: new http.Agent({ keepAlive: false }),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(buf)); } catch (e) { resolve({ status: res.statusCode }); }
      });
    });
    req.on('error', () => resolve({ status: 0 }));
    req.write(body);
    req.end();
  });
}

const FOLLOWUPS = ['重启完了，帮我看下现在的状态', '好的，再看下日志有没有清干净', '扩容生效了吗？确认一下实例数'];
async function aiFollowup(providers, contextText) {
  if (!providers.length) return null;
  const prompt = `你是运维平台上的一个真实用户。刚才你请求了：${contextText}。平台已执行完成。请用一句自然中文口语给出你的后续反应（可能是确认结果、追问细节、或提出下一个相关请求）。只输出这一句话。`;
  for (const p of providers) {
    const models = p.models || [{ model: p.model, maxTokens: p.maxTokens || 80, params: p.params || {} }];
    const m = models[Math.floor(Math.random() * models.length)];
    try {
      const body = JSON.stringify({
        model: m.model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 1,
        max_tokens: m.maxTokens || 80,
        ...(m.params || {}),
      });
      const res = await fetch(`${p.ep}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${p.key}`, 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const text = (data.choices[0].message.content || '').trim();
      if (text) return text.slice(0, 120);
    } catch (e) { /* 下一家 */ }
  }
  return null;
}

/** 供应商配置——多模型轮替 + 推理参数控制。
 * 每家供应商支持 models 数组（多模型随机轮替），每个模型可设 maxTokens 和 params。
 * 顺序为优先级：前面的先尝试。
 *
 * v4 供应商矩阵（2026-09-24 扩至 9 家；key 统一走 vault VOYAGO_* 单一真源）：
 * 2026-10-13 免费模型变更巡检：opencode 退出（zen 免费档门控收紧，含唯一豁免 space-bunny-free 也 403）。
 * 2026-10-14：teamorouter 摘除（账户余额不足，全模型 400 insufficient_balance，-free 后缀不含额度），降为 7 家。
 * 2026-11-17：APInex 摘除（免费额度改为单次充值 $5 门槛，三模型全 402），团队集降为 7 家。
 * 2026-11-22：CommandCode 摘除（订阅 2026-11-20 到期，credits 耗尽，免费模型全 400），团队集降为 6 家；
 * 2026-11-22：OpenRouter 免费池换代（dots/cohere 下架 ⇒ flint/ernie）。
 * 2026-12-04：OpenDesign 轮换 key 并改名 VOYAGE_OPENDESIGN 后恢复三槽（团队集 7 家）；
 *   OpenRouter flint-v1.0 下架 ⇒ 换 openrouter/free 自动路由 + ernie。
 * 2026-12-08：OpenRouter ernie-5.5-flash:free 下架，免费池只剩 router；router 长提示 60s
 *   实测全超时 ⇒ 团队集不再注入空 OpenRouter provider，降为 **6 家**。
 * ① SenseNova（deepseek-flash / kimi-k3 / 6.8-flash-lite，none；glm-5.2 已下架 2026-11-27）
 * ② Cloudflare（70b 主 + 8b 备）
 * ③ Agens（agnes-3.0-flash / 2.0-flash）
 * ④ ModelScope（2 模型；ZhipuAI/GLM-5.2 已摘除 2026-12-16，t000072）
 * ⑤ OpenRouter（2026-12-08 起无团队集成员：ernie 下架、router 长提示超时；入口仍保留 router 兜底）
 * ⑥ Coarena（免费档 2 模型；10 rpm/account，仅作补位，不抢主流量）
 * ⑦ OpenDesign（deepseek-v4.1-flash-eco / glm-5.3-flash / minimax-m3.1-flash，maxTokens 3000）
 */
function buildProviders() {
  const list = [];

  // 2026-11-22 摘除 CommandCode：订阅 2026-11-20 到期（t000054），账户 credits 耗尽 ⇒ 两个免费模型
  // （stealth/glyph-cluster:free、recursive/flint-v1.0:free）一律 400「insufficient credits」；
  // 团队集产出 11-18 起 58→31、11-20 19、11-21 归零。凭据 VOYAGE_COMMANDCODE 保留不删，
  // 恢复条件：订阅续费后原样实调（见 p000056：目录在册 ≠ 可调用）。

  if (process.env.VOYAGO_SENSENOVA) {
    list.push({
      id: 'sensenova',
      ep: 'https://token.sensenova.cn/v1',
      key: process.env.VOYAGO_SENSENOVA,
      models: [
        { model: 'deepseek-flash', maxTokens: 1500, params: { reasoning_effort: 'none' } },
        // 2026-11-27 摘除 glm-5.2：供应商目录已无该 id（现为 glm-5.3），原样实调 400
        // 「matched user group has no available model instance」，近 7 天零产出（t000062）。
        { model: 'kimi-k3', maxTokens: 1500, params: { reasoning_effort: 'none' } },
        { model: 'sensenova-6.8-flash-lite', maxTokens: 1500, params: { reasoning_effort: 'none' } },
      ],
    });
  }

  // teamorouter 已摘除（2026-10-14）：账户余额不足，全模型 400 insufficient_balance；恢复条件见 run-ingress.js

  if (process.env.VOYAGO_CLOUDFLARE) {
    list.push({
      id: 'cloudflare',
      ep: process.env.CLOUDFLARE_AI_BASEURL || 'https://api.cloudflare.com/client/v4/accounts/ce0cc3d301381e42f02b81fd101e8f87/ai/v1',
      key: process.env.VOYAGO_CLOUDFLARE,
      models: [
        { model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', maxTokens: 1500 },
        { model: '@cf/meta/llama-3.1-8b-instruct-fp8-fast', maxTokens: 1500 },
      ],
    });
  }

  if (process.env.VOYAGO_AGNES) {
    list.push({
      id: 'agens',
      ep: 'https://apihub.agnes-ai.com/v1',
      key: process.env.VOYAGO_AGNES,
      models: [
        { model: 'agnes-3.0-flash', maxTokens: 1500, params: { reasoning_effort: 'none' } },
      ],
    });
  }

  // opencode 已移除（2026-10-13）：zen 免费档门控收紧，space-bunny-free 也 403 FreeTierError；恢复条件见 run-ingress.js

  if (COARENA_ENABLED && process.env.VOYAGE_COARENA) {
    list.push({
      id: 'coarena',
      ep: COARENA_BASE_URL,
      key: process.env.VOYAGE_COARENA,
      // 免费档仅这 2 个模型可调用（其余 402，原文点名）；maxTokens 取单一真源（3000，
      // ergo-1-0 有未披露推理 token，1500 会吃满返回空 content——p000078 同族）。
      // ★2026-12-02（p000079）：gpt-6-luna 与 gemini-3-8-flash 对本账号恒 400 model_region_restricted
      //   （账号侧地域限制）⇒ 已摘除，换 ergo-1-0 补位（推理档全档可用且 reasoning_tokens=0 ⇒ 不下发）。
      models: Object.values(COARENA_FREE_MODELS).map((m) => ({
        model: m.model,
        maxTokens: m.maxTokens,
        params: m.reasoningEffort ? { reasoning_effort: m.reasoningEffort } : {},
      })),
    });
  }

  if (process.env.VOYAGO_MODELSCOPE) {
    list.push({
      id: 'modelscope',
      ep: 'https://api-inference.modelscope.cn/v1',
      key: process.env.VOYAGO_MODELSCOPE,
      models: [
        { model: 'deepseek-ai/DeepSeek-V4.1-Flash-1017', maxTokens: 1500, params: { reasoning_effort: 'none' } },
        { model: 'Qwen/Qwen3.8-27B', maxTokens: 1500, params: { reasoning_effort: 'none' } },
        // 2026-12-16 摘除 ZhipuAI/GLM-5.2：目录仍在册但上游硬 400「has no provider supported」，
        // 尾部连续 12 轮零产出（t000072；p000056：目录在册 ≠ 可调用）。
      ],
    });
  }

  if (process.env.VOYAGO_OPENROUTER) {
    // 2026-12-08：ernie-5.5-flash:free 下架，免费池只剩 router；router 长提示 60s 实测全超时
    // ⇒ 团队集无可用成员，不注入空 provider（否则 aiFollowup 随机选中空 models 会 TypeError）。
    // 免费端点强制推理，none 会被 400 拒；实测 low 可接受且显著降推理/延迟。
    // maxTokens 取真源 3000（1500/2000 在长提示词下会被推理吃满返空壳，p000078）。
    const teamModels = OPENROUTER_FREE_MODELS.filter((m) => m.team !== false)
      .map((m) => ({ model: m.model, maxTokens: m.maxTokens, params: m.reasoningEffort ? { reasoning_effort: m.reasoningEffort } : {} }));
    if (teamModels.length) {
      list.push({
        id: 'openrouter',
        ep: OPENROUTER_BASE_URL,
        key: process.env.VOYAGO_OPENROUTER,
        models: teamModels,
      });
    }
  }

  if (process.env.VOYAGE_OPENDESIGN) {
    list.push({
      id: 'opendesign',
      ep: OPENDESIGN_BASE_URL,
      key: process.env.VOYAGE_OPENDESIGN,
      // 2026-12-04 轮换 key 并改名后恢复：三模型实测 json_object 6/6、p50 2.2~6.4s。
      // 不下发 reasoning_effort（minimax 下发 none 即 400）；maxTokens 3000（p000078）。
      models: OPENDESIGN_MODELS.map((m) => ({ model: m.model, maxTokens: m.maxTokens })),
    });
  }

  return list;
}

async function main() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('simulate-traffic: JWT_SECRET 未注入');
  const port = Number(process.env.PORT || 8787);
  const perPersona = Number(process.argv[2] || 6);

  const providers = buildProviders();
  const modelPool = flattenModels(providers);
  const seen = loadSeen();
  let ok = 0, needReview = 0, resolvedExecuted = 0, execFailed = 0, degraded = 0, other = 0, dupSkipped = 0, feedbacks = 0;

  const gen = {}; // { 'prov/model': count }
  const roundFailures = {};
  let deadlock = 0;

  // v7 全局状态：跨 persona 共享的模型用量和失败计数
  const state = { usage: {}, failureCount: {} };

  for (const persona of PERSONAS) {
    let intents = null;
    let genSources = {};
    if (providers.length) {
      const r = await llmPersonaIntents(persona, modelPool, state, perPersona, seen, perPersona);
      if (r.intents) { intents = r.intents; genSources = r.sources || {}; }
      if (r.failures) Object.assign(roundFailures, r.failures);
    }
    if (!intents) {
      const unseen = (CORPUS[persona.id] || CORPUS['sre-alice']).filter((x) => !seen.has(x));
      if (!unseen.length) {
        deadlock += 1;
        console.error(`[sim] WARN: 角色 ${persona.id} 生成失败且 CORPUS 已耗尽——本轮零流量（检查模型供应商/Key）`);
        continue;
      }
      intents = unseen.sort(() => Math.random() - 0.5);
      genSources = { corpus: intents.length };
    }
    for (const [src, cnt] of Object.entries(genSources)) {
      gen[src] = (gen[src] || 0) + cnt;
    }

    const token = mintToken(persona.id, secret);
    for (const intent of intents) {
      if (seen.has(intent)) { dupSkipped += 1; continue; }
      seen.add(intent);
      const r = await postIntent(port, token, intent);
      if (r.status === 'NEED_REVIEW' && r.approvalId && !process.env.SIM_NO_RESOLVE) {
        needReview += 1;
        await sleep(1000 + Math.floor(Math.random() * 2000));
        const votes = ACTORS.filter(a => a !== persona.id).sort(() => Math.random() - 0.5).slice(0, 2);
        const rr = await resolveApproval(port, token, r.approvalId, votes);
        if (rr.status === 'approved') {
          resolvedExecuted += 1;
          if (rr.execution && rr.execution.status !== 'OK') execFailed += 1;
          if (Math.random() < 0.3) {
            const fb = await aiFollowup(providers, intent) || FOLLOWUPS[Math.floor(Math.random() * FOLLOWUPS.length)];
            feedbacks += 1;
            await sleep(500);
            await postIntent(port, mintToken(persona.id, secret), fb);
          }
        } else { other += 1; }
      } else if (r.status === 'OK') ok += 1;
      else other += 1;
      if (r.degraded) degraded += 1;
      await sleep(200 + Math.floor(Math.random() * 900));
    }
  }
  saveSeen(seen);
  const summary = {
    at: new Date().toISOString(), source: providers.length ? 'llm-persona' : 'corpus',
    gen, deadlock, failures: Object.keys(roundFailures).length ? roundFailures : undefined,
    sent: ok + needReview + other, ok, needReview, resolvedExecuted, execFailed,
    degraded, feedbacks, other, dupSkipped,
  };
  console.log('[sim]', JSON.stringify(summary));
  fs.appendFileSync(process.env.SIM_LOG || '/opt/voyage/data/sim.log', JSON.stringify(summary) + '\n');
}

module.exports = { buildPromptForPersona, PERSONAS, CORPUS };
if (require.main === module) main();
