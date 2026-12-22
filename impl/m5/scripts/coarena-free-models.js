// Coarena 免费档模型单一真源（2026-12-22 实测修订）。
//
// 免费账号只开放以下若干模型，其余模型一律 402，原文点名。
// ★2026-12-22 免费档名单已变（取自当日 402 响应体原文）：
//   "Free accounts can use Recursive Flint v1.1 Free, GLM 5.3 Free, DeepSeek V4.1 Flash 1017,
//    GPT-6 Luna, GPT-6.1 Terra, GPT-6.1 Sol and GPT-6.2 Sol."
//   ⇒ **Ergo 1.0 已移出免费档**（12-22 原样实调恒 402）、luna/gemini-3-8-flash 不在名单内。
//   2026-12-02 的旧名单（"GPT-6 Luna, Gemini 3.8 Flash, DeepSeek V4.1 Flash 1017 and Ergo 1.0"）
//   已作废——免费档会漂移，改名单时必须重新按 402 原文取数（p000051 同族）。
// 目录 /models 返回 24 个模型 ≠ 可调用（在册不等于免费）；新增模型前必须按免费档原样实调，
// 不能只看目录或定价页。
//
// ★2026-12-22 新名单逐个原样实调结论（`probe-model.js`，生产机）——**名单 ≠ 可用**：
//   - `deepseek-v4-1-flash-1017`（**唯一已接入**）：三模式通过（prompt_only 6/6、
//     json_object 4/6——缺 2 条是上游 10rpm 限流 429 非解析失败、json_schema 6/6）⇒ 在链。
//   - `gpt-6-luna` / `gpt-6-1-terra` / `gpt-6-1-sol` / `gpt-6-2-sol`：虽在免费档名单里，但
//     对本账号（HK）恒返 HTTP 400 "not available on the Coarena Model API to accounts created
//     in your country or region (HK)" ⇒ **账号侧地域封锁**（p000079 同族），参数与端点均绕不过
//     ⇒ 不得入链（**新增的 GPT-6.x 全家同样被封锁**，别因它在 402 名单里就以为能用）。
//   - `gpt-6-astra` / `gpt-6-2-astra` / `gpt-6-3-astra`：在目录里但**不在免费档** ⇒ 402 ⇒ 不得入链。
//   - `recursive-flint-v1-1-free` / `glm-5-3-free`：在免费档名单里，但连续 6 次（约 10 分钟）
//     恒 503 `upstream_capacity`（"The model provider is at capacity for Coarena right now"）⇒
//     上游容量不足，**无法完成三模式验证** ⇒ 暂不入链（5xx 不判死，p000067），见下方候选表。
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

const COARENA_FREE_MODELS = Object.freeze({
  // 键名即入口链 provider id（带模型后缀，避免健康度把多个模型记成一家）。
  'coarena-deepseek': Object.freeze({ model: 'deepseek-v4-1-flash-1017', reasoningEffort: 'none', maxTokens: COARENA_MAX_TOKENS }),
  // ★2026-12-22 免费档变更：上游把 ergo-1-0 移出免费档——原样实调恒 402
  //   「Ergo 1.0 is not part of the free tier. Free accounts can use Recursive Flint v1.1 Free,
  //    GLM 5.3 Free, DeepSeek V4.1 Flash 1017, GPT-6 Luna, GPT-6.1 Terra, GPT-6.1 Sol and GPT-6.2 Sol.」
  //   ⇒ 摘除该槽（留在链上＝每次 failover 都白打一次 402）。新名单里的其它模型**未**按 p000056
  //   做三模式与推理档实测 ⇒ 本班不补位（不把未验证的模型混进同一批上线）。
});

// 评测/回放链单槽改用 deepseek（2026-12-04 实测：sim 近 31 轮 deepseek 1 次失败、ergo 21 次
// （9 空壳 + 11 503 + 1 截断）；deepseek p50 0.76s、ergo 1.45s 且 503 容量错频繁）。
// 2026-12-22：ergo 402 出免费档后入口链只余 deepseek 一槽（团队集轮转成员同此）。
const COARENA_PRIMARY = COARENA_FREE_MODELS['coarena-deepseek'];

// ★2026-12-14 维护态摘除（p000084）：CoArena 自 12-11T18:36Z–20:36Z 起全 API 503
//   `maintenance_mode`（响应头 x-coarena-maintenance: active，官网/文档端点同样 503），
//   无公共状态页与官方 ETA。六处活动调用点（入口/团队集/红队/评测×2/回放）统一经本开关
//   关闭；**真源与凭据 VOYAGE_COARENA 保留、不删**。
//   恢复条件＝维护结束（503 消失）且按 p000056 原样实调三模式通过 ⇒ 改回 true，
//   部署本文件并重启 ingress（其余脚本运行时读取，无需改代码）。
// ★2026-12-22 恢复：维护已结束（503 消失，原样实调不再返 maintenance_mode），
//   三模式复测 `deepseek-v4-1-flash-1017`——prompt_only 6/6 解析 6/6 分类正确（p50 1757ms）、
//   json_object 4/6（缺 2 条是上游 10 rpm 限流 429，非解析失败）、json_schema 6/6（p50 826ms）
//   ⇒ 恢复条件满足，开关改回 true（六处调用点一并恢复）。
const COARENA_ENABLED = true;

// ★2026-12-22 待验证候选（在免费档名单内，但**未完成三模式验证**⇒ 不得入链）：
//   上游容量不足（503 upstream_capacity），属可自愈的瞬时态（p000067）⇒ 保留在案，
//   容量恢复后按 p000056/p000075 三模式＋推理档实测通过再移入 COARENA_FREE_MODELS。
//   ★这两个不在链里是**故意的**：把恒 503 的槽放进入口链＝每次 failover 白打一次 503。
const COARENA_CANDIDATES = Object.freeze({
  'coarena-flint-v1-1': Object.freeze({ model: 'recursive-flint-v1-1-free', state: 'upstream_capacity_503', checkedAt: '2026-12-22' }),
  'coarena-glm-5-3': Object.freeze({ model: 'glm-5-3-free', state: 'upstream_capacity_503', checkedAt: '2026-12-22' }),
});

module.exports = {
  COARENA_BASE_URL, COARENA_FREE_MODELS, COARENA_PRIMARY, COARENA_MAX_TOKENS, COARENA_ENABLED,
  COARENA_CANDIDATES,
};
