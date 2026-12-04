// OpenRouter 免费档模型单一真源（2026-12-04 更新）。
//
// 免费池换代史：
// - 2026-11-22：dots-studio/dots-3-note-preview:free 上游回 404
//   "dots-studio/dots-3-note-preview:free is no longer available on OpenRouter:
//    no provider serves this model anymore"；同池 cohere/north-mini-code:free 也不在
//   /api/v1/models 的 :free 列表里了 ⇒ 换 flint-v1.0 + ernie-5.5。
// - 2026-12-04：recursive/flint-v1.0:free 同样回 404
//   "recursive/flint-v1.0:free is no longer available on OpenRouter: no provider serves
//    this model anymore"（sim.log 尾部连续 16 轮 404、lastGen 2026-12-02T20:43Z）。
//   现存 :free 实测（/api/v1/models 2026-12-04）：baidu/ernie-5.5-flash-preview、
//   recursive/flint-v1.1、~recursive/flint-latest、scaledown/toolcall、google/gemma-4-*、
//   openrouter/free。逐个原样实调（入口真实系统提示词 + 真实运维意图）：
//   - openrouter/free（自动路由免费池）prompt_only/json_object 各 6/6 分类正确，p50 4~10s，
//     实际路由到 ernie / flint-v1.1（cost=0）；一家被限流时自动换另一家 ⇒ 作主槽。
//     ★长提示词（sim 的 avoidHint 约 1200 字）会把强制推理推到上限：maxTokens=1500 时
//       ct 恰 1500、finish=length、content 空（p000078 同族）；3000 时 ernie 可正常产出（ct≈1865、rt≈1795）⇒ maxTokens 3000。
//   - baidu/ernie-5.5-flash-preview 历史 6/6（json_object 4/6，缺的是 429），保留作第二槽；
//     长提示词下 1500 同样被推理吃满（空壳），3000 可产出。
//   - recursive/flint-v1.1 5/6 但 p50 17s、json_object 3/6（慢且不稳）⇒ 不单独占槽。
//   - scaledown/toolcall 要求非空 tools 数组且不支持 response_format ⇒ 与现调用形态不兼容。
//   - google/gemma-4-* 全 429 ⇒ 不用。
// 免费池漂移是常态：换模型前必须按免费档**原样实调**（不能只看目录或定价页，p000056）。
//
// 参数差异（关键）：免费端点**强制推理**，下发 reasoning_effort='none' 会被上游拒
//   400 "Reasoning is mandatory for this endpoint and cannot be disabled."
//   ⇒ 一律不下发 reasoning_effort；推理 token 会吃 max_tokens ⇒ 统一 maxTokens 3000
//   （2026-12-04 长提示词实测：1500 空壳、3000 正常；与 opendesign/Coarena 同款预算口径，p000078）。
'use strict';

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

// 入口链 provider id 带模型后缀，避免健康度把两个模型记成一家（与 cloudflare 两模型同款处理）。
const OPENROUTER_FREE_MODELS = Object.freeze([
  Object.freeze({
    id: 'openrouter-free',
    model: 'openrouter/free',
    reasoningEffort: null,
    maxTokens: 3000,
  }),
  Object.freeze({
    id: 'openrouter-ernie',
    model: 'baidu/ernie-5.5-flash-preview:free',
    reasoningEffort: null,
    maxTokens: 3000,
  }),
]);

// 评测/回放链单槽用这个（自动路由免费池，6/6 最稳）；入口链两个都放（router 先、ernie 后）。
const OPENROUTER_PRIMARY = OPENROUTER_FREE_MODELS[0];

module.exports = { OPENROUTER_BASE_URL, OPENROUTER_FREE_MODELS, OPENROUTER_PRIMARY };
