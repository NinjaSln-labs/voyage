// Coarena 免费档模型单一真源（2026-12-24 免费档整体换血修订）。
//
// 免费账号只开放少数模型，其余模型一律 402，原文点名。
// ★免费档会漂移（p000051 同族），改名单时必须重新按 402 原文取数，并逐个原样实调：
//   「在 402 名单里」≠「能调用」（p000089）、「目录在册」≠「能调用」（p000056）。
//
// ★2026-12-24 免费档**整体换血**（第 N 次，原样实调取自生产机 `probe-model.js`）：
//   ① 上游把本账号可用的免费档换成了 GPT-6 全家——402 原文（现取）：
//      "GPT-6 Luna, GPT-6.1 Terra, GPT-6.1 Sol and GPT-6.2 Sol."
//      ⇒ **Recursive Flint v1.1 Free / GLM 5.3 Free / DeepSeek V4.1 Flash 1017 全部退档**。
//   ② 退档的三个模型原样实调恒 **HTTP 400 `code=model_off`**
//      （"is turned off on the Coarena Model API right now."），
//      且 `GET /api/v1/models` 目录**已无这三个 id**（目录只剩 GPT-6 全家 7 个）——
//      既不是容量不足（503 upstream_capacity，12-22 的形态），也不是参数错，
//      而是**上游整批下线**（"turned off"），且**在链的那个槽（deepseek-1017）一起下线**。
//   ③ 新名单里的 GPT-6 全家对本账号（HK）恒 **400 地域封锁**
//      （"not available … accounts created in your country or region (HK)"，p000079 同族）
//      ⇒ **本账号当前可用免费档为空**。
//   ④ 另注：`/api/v1/status` 端点此刻返 503 `maintenance_mode`（响应头 x-coarena-maintenance: active、
//      retry-after 300），但 chat API 是活的（无 key 直调返 401、鉴权通过后返 402/400 原文）——
//      **不是 12-11 那种全 API 维护**（那时 chat 也返 maintenance_mode），别混为一谈。
//   ⑤ 平台侧关停名单（`GET /api/v1/usage` 的 `switches.models_off`，实测 31 个）：除三个原免费档外，
//      `google-gemma-4-26b-a4b-it-free`／`google-gemma-4-31b-it-free`／`gemini-3-8-flash`／
//      `glm-5-3-flash`／`minimax-m3-1-flash`／`kimi-k3`／`ergo-1-0` 与 Claude·Grok·Mistral·Nova·Qwen·MiMo
//      全家**都在关停名单里** ⇒ 那不是「我们账号不能用」，是**平台侧整批下线**，对所有账号一致。
//      账号自述端点同时给出：`can_call=true`、`api_on=true`、`limits.usd_per_day=1`（免费档 $1/日额度）、
//      `credits=null`（无付费充值 ⇒ 付费模型一律 402，充值门槛见 `limit_request.ladder_usd` 最低 $5）。
//      ⇒ **复测前先取这两个端点**（`/api/v1/usage` ＋ `/api/v1/models`），再按 402 原文点名逐个实调。
//
// ⇒ 处置：六处活动调用点（入口/团队集/红队/评测×2/回放）**代码整体移除**（2026-12-24 运行面清理），
//   服务端 `voyage.env` 的 `VOYAGE_COARENA` 行**已删除**（服务不再加载该凭据）；
//   **jinteng 凭据保留不删**，本文件与候选表保留作留档与回接手册。
//   ★回接清单（缺一步就接不回来）：
//     ① 按 p000056 三模式＋p000075 推理档实调通过（见交接条目 t000077）；
//     ② 把通过验证的模型移入 `COARENA_FREE_MODELS`（键名带模型后缀）＋同步 `UPSTREAM_FREE_LIST`
//        名单快照与 CO3/CO3c/CO3e/CO3f 防漂移闸；
//     ③ 用 `rotate-provider-key.sh` 把 jinteng 凭据重新注入服务端 `voyage.env`（`VOYAGE_COARENA`）；
//     ④ **六处调用点的 Coarena 代码块已从仓内删除** ⇒ 须按本文件与 git 历史把它们接回去
//        （入口链按 OpenRouter 之后的 failover 位、团队集轮转、三条评测/回放链单槽），
//        并把 `COARENA_ENABLED` 改回 true；
//     ⑤ 部署后**重启 ingress**，复跑三集门禁（须 126/126 + 27/27）与 health-check。
//   ★复测前先取账号自述：`GET /api/v1/usage`（`switches.models_off` 平台关停名单 31 个、
//   `limits.usd_per_day=1`、`credits=null`、逐模型 7 天统计）＋ `GET /api/v1/models`（本账号可见目录，
//   实测 7 个：`pricing.prompt=0` 的 4 个是免费档 GPT-6 系、3 个 Astra 付费）——
//   免费档判定要合看：**在目录里 ∧ pricing=0 ∧ 不在 models_off 里 ∧ 实调不返 400/402**。
//
// ★2026-12-22 免费档名单（已作废，留档以便对照漂移节奏）：
//   "Recursive Flint v1.1 Free, GLM 5.3 Free, DeepSeek V4.1 Flash 1017,
//    GPT-6 Luna, GPT-6.1 Terra, GPT-6.1 Sol and GPT-6.2 Sol."
//   ⇒ 当时 ergo-1-0 已移出免费档（恒 402），luna/gemini-3-8-flash 不在名单内。
// ★2026-12-02 旧名单（"GPT-6 Luna, Gemini 3.8 Flash, DeepSeek V4.1 Flash 1017 and Ergo 1.0"）
//   同样已作废——两天一小换、两天一大换，改名单必须重新按 402 原文取数。
//
// ★2026-12-02 地域封锁（p000079）：gpt-6-luna 与 gemini-3-8-flash 对本账号（HK）恒返
//   HTTP 400 "model_region_restricted"——原文 "is not available on the Coarena Model API to
//   accounts created in your country or region (HK). Pick another model (GET /api/v1/models
//   lists them), or write to … if you think this is wrong."
//   换 /messages 端点同样 400（code=model_region_restricted）⇒ **账号侧地域限制**，
//   参数与端点均绕不过；不是模型死、不是 key 失效、也不是「免费层结束」那种账号权益问题。
//   2026-12-01T04:37Z 起两个模型在生产 sim 里恒失败零产出 ⇒ 已从全部调用点摘除。
//   恢复条件：账号侧解除地域限制（换注册地区/联系供应商）后，按原样实调复验再挂回。
//
// ★2026-12-02 隐藏推理吃配额（p000078 同族）：ergo-1-0 的 usage 里 `reasoning_tokens` 恒为 0，
//   但 `completion_tokens` 含**未披露的推理 token**——把 max_tokens 压低即见空壳：
//   实测 max_tokens=300 → HTTP 200、completion_tokens=300、content **空**、finish_reason=length；
//   真实 sim 长提示词（persona＋egress 提示＋style＋1200 字 avoidHint）下
//   max_tokens=1500 空壳 **6/8**（每次 ct 恰为 1500），max_tokens=3000 空壳 **0/6**（ct 726~2682）。
//   ⇒ 与 opendesign 同款处置：**maxTokens 取 3000**（推理预算 + 输出余量）。
//   判据要点：usage 报 reasoning_tokens=0 **不代表没有推理**——看 completion_tokens 是否贴住
//   max_tokens 且 content 为空，才是空壳的可判信号（p000078）。
//
// 参数差异（2026-12-02 实测，入口真实系统提示词 + 6 条真实运维意图，生产同款适配器）：
// - ergo-1-0          prompt_only 6/6 分类正确 p50 1.45s；json_object 4/6（缺两条是上游
//                     429 限流，非解析失败）；json_schema 亦支持。
//                     推理档矩阵实测 null/none/low/medium/high **全部 200** ⇒ 省略即最优，
//                     与 opendesign 同款「不下发 reasoning_effort」。
// - deepseek-v4-1-flash-1017  prompt_only 6/6 p50 0.76s；json_object 4/6（同为上游 429）。
//                     支持 reasoning_effort=none。
// 限制：$1/日（UTC）、10 rpm/key、10 rpm/account、10 rpm/model、并发 2。
// 因此入口链把 Coarena 放在 failover 后位，不承担主流量；评测链只放 1 个模型，
// 避免 126 条串行样本在十几秒内打满 account 级限流。
'use strict';

const COARENA_BASE_URL = 'https://coarena.ai/api/v1';

// 推理预算下限：ergo-1-0 有未披露推理 token，吃满 max_tokens 即返回 200 空 content
// （p000078 同族）。实测 1500 空壳 6/8、3000 空壳 0/6 ⇒ 统一 3000。
const COARENA_MAX_TOKENS = 3000;

// ★2026-12-24 活动清单**清空**：本账号当前可用免费档为空——
//   12-22 在链的 `deepseek-v4-1-flash-1017` 与两个候选（flint-v1-1-free / glm-5-3-free）
//   全部被上游整批下线（400 code=model_off，且已从 /models 目录移除）；
//   402 名单里的 GPT-6 全家对本账号（HK）地域封锁 ⇒ 一个都调不通。
//   ★清空而非「留死槽」：留槽＝每次 failover 白打一次硬 400，还会污染 provider-health
//   与降级率口径（与 12-22 摘除 ergo-1-0 同一处置理由）。
const COARENA_FREE_MODELS = Object.freeze({});

// 评测/回放链单槽主模型（2026-12-04 曾改用 deepseek：sim 近 31 轮 deepseek 1 次失败、
// ergo 21 次（9 空壳 + 11 503 + 1 截断））。
// ★2026-12-24：活动清单清空 ⇒ 无主模型（null）。调用点全部经 `COARENA_ENABLED` 短路，
//   不会解引用；启动期不变量（见文件末尾）保证「开关打开 ⇒ 主模型必在册」。
const COARENA_PRIMARY = COARENA_FREE_MODELS['coarena-deepseek'] || null;

// ★开关：六处活动调用点曾统一经它绕开 Coarena。
//   2026-12-14：全 API 503 `maintenance_mode` ⇒ false（维护态，p000084）。
//   2026-12-22：维护结束且 deepseek 三模式实调通过 ⇒ true。
//   2026-12-24：免费档整体换血，本账号可用免费档为空（model_off + 地域封锁）⇒ false；
//     同日**运行面清理**：六处调用点的 Coarena 代码块整体移除、服务端 `VOYAGE_COARENA` 行删除
//     ⇒ 本开关当前**无消费者**（纯留档）。回接时须一并恢复调用点代码，详见文件头「回接清单」。
const COARENA_ENABLED = false;

// ★2026-12-24 在案候选（**全部不在活动清单**）：上游整批下线的三个模型，
//   留案以便上游重新上架时按 p000056 三模式＋p000075 推理档复测后移入。
//   state 记录最后一次实测的失效形态（复测时先看 state 再决定要不要试）：
//   - 'model_off_400_removed_from_catalog'：上游整批下线（HTTP 400 code=model_off，
//     且 /models 目录已无该 id）——**不是**容量不足（503）、**不是**参数错。
//   - 'upstream_capacity_503'：上游容量不足（503，可自愈；p000067 不判死）。
const COARENA_CANDIDATES = Object.freeze({
  // 2026-12-22 在活动清单内、12-24 被整批下线（入口链上唯一那槽，sim 自 2026-12-22T20:43Z
  // 起每轮恒 400 model_off，共 17 轮）。
  'coarena-deepseek': Object.freeze({ model: 'deepseek-v4-1-flash-1017', state: 'model_off_400_removed_from_catalog', checkedAt: '2026-12-24' }),
  // 12-22 的两个容量候选（当时 503 upstream_capacity）⇒ 12-24 复测已变成 model_off，
  // 且同样被移出目录 ⇒ 状态恶化，仍不得入链。
  'coarena-flint-v1-1': Object.freeze({ model: 'recursive-flint-v1-1-free', state: 'model_off_400_removed_from_catalog', checkedAt: '2026-12-24' }),
  'coarena-glm-5-3': Object.freeze({ model: 'glm-5-3-free', state: 'model_off_400_removed_from_catalog', checkedAt: '2026-12-24' }),
});

// 启动期不变量：开关打开 ⇒ 活动清单与主模型必须齐备。
// 否则会出现两种坏态：① 调用点解引用 null 主模型 ⇒ 运行期 TypeError；
// ② 清单为空却开着开关 ⇒ 六处调用点以为接了 Coarena、实际零槽（静默空挂）。
// 这里 fail-fast（require 即抛），比运行期崩在请求路径上更早也更明确。
// 导出为函数以便测件直接验它（CO10：坏配置必须抛，不得静默通过）。
function assertCoarenaConfig({ enabled, freeModels, primary }) {
  if (!enabled) return;
  if (Object.keys(freeModels || {}).length === 0 || !primary) {
    throw new Error('coarena-free-models: COARENA_ENABLED=true 但活动清单/主模型缺失——'
      + '先按 p000056 三模式＋p000075 推理档原样实调通过，再移入 COARENA_FREE_MODELS');
  }
}

assertCoarenaConfig({
  enabled: COARENA_ENABLED,
  freeModels: COARENA_FREE_MODELS,
  primary: COARENA_PRIMARY,
});

module.exports = {
  COARENA_BASE_URL, COARENA_FREE_MODELS, COARENA_PRIMARY, COARENA_MAX_TOKENS, COARENA_ENABLED,
  COARENA_CANDIDATES, assertCoarenaConfig,
};
