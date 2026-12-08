// OpenRouter 免费档模型单一真源（2026-12-08 更新）。
//
// 免费池换代史：
// - 2026-11-22：dots-studio/dots-3-note-preview:free 上游回 404
//   "dots-studio/dots-3-note-preview:free is no longer available on OpenRouter:
//    no provider serves this model anymore"；同池 cohere/north-mini-code:free 也不在
//   /api/v1/models 的 :free 列表里了 ⇒ 换 flint-v1.0 + ernie-5.5。
// - 2026-12-04：recursive/flint-v1.0:free 同样回 404
//   "recursive/flint-v1.0:free is no longer available on OpenRouter: no provider serves
//    this model anymore"（sim.log 尾部连续 16 轮 404、lastGen 2026-12-02T20:43Z）。
//   当日二次优化：ernie 升主槽 + low，router 降入口兜底。
// - 2026-12-08：**baidu/ernie-5.5-flash-preview:free 免费档下架**——2026-12-07T04:42Z 起
//   每轮 404「This model is unavailable for free. The paid version is available now」，
//   /api/v1/models 已无该 :free 条目；sim 尾部连续 14 轮硬 404、lastGen 2026-12-07T02:40Z
//   ⇒ 按 p000064 判据确认死亡，从活动调用点摘除。
//
// 2026-12-08 换代后的现实（为什么只剩 router）：
// - 在册 11 个 :free 中，nvidia/particle/liquid/google-gemma 系全部被账户隐私策略
//   `free model training violation` 过滤（d000004 已于 2026-10-17 裁定不放行；这类 404
//   直接归本决策，不再当作待修缺陷）。
// - recursive/flint-v1.1、~recursive/flint-latest、openrouter/free 三者短提示（6 条真实意图）
//   均 6/6 解析正确，但**长提示**（sim avoidHint 约 1200 字 + low）60s 全部超时
//   ⇒ 都不适合进长提示团队集/评测主槽。
// - 因此当前只留 **openrouter/free 自动路由**：入口兜底（短提示、15s 超时）＋单槽链主模型；
//   `team:false` 确保不注入 sim/redteam 团队集。免费池再出新模型时，按 p000056/p000062
//   三模式+长提示原样实调，通过后再改本文件（调用点会自动跟随）。
//
// 参数差异（关键）：免费端点**强制推理**，下发 reasoning_effort='none' 会被上游拒
//   400 "Reasoning is mandatory for this endpoint and cannot be disabled."
//   ⇒ 不下发 none；实测 **low 可接受且显著降推理/延迟**，统一用 low。
//   maxTokens 3000 留余量（1500/2000 在长提示下仍会吃满返空壳，p000078）。
'use strict';

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

// 入口链 provider id 带模型后缀，避免健康度把不同模型记成一家（与 cloudflare 两模型同款处理）。
// 2026-12-08 起只剩 router：入口链兜底（短提示、15s 超时）＋评测/回放单槽链主模型。
// team:false 表示不进模拟流量/红队的长提示团队集（长提示 60s 实测全超时，见文件头）。
const OPENROUTER_FREE_MODELS = Object.freeze([
  Object.freeze({
    id: 'openrouter-free',
    model: 'openrouter/free',
    reasoningEffort: 'low',
    maxTokens: 3000,
    timeoutMs: 15000,
    team: false,
  }),
]);

// 评测/回放链单槽用这个（2026-12-08 起为 router；ernie 已下架）。
const OPENROUTER_PRIMARY = OPENROUTER_FREE_MODELS[0];

module.exports = { OPENROUTER_BASE_URL, OPENROUTER_FREE_MODELS, OPENROUTER_PRIMARY };
