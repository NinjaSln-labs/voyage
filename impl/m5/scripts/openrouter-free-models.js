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
//   openrouter/free。
//
// 2026-12-04 二次优化（按实测重排 + 推理档）：
// - **baidu/ernie-5.5-flash-preview:free** 直接调用最稳：短提示 3/3、长提示（sim avoidHint
//   约 1200 字）+ reasoning_effort='low' **4/4**，p50 3~7s、ct 327~500（rt 274~443）；
//   不给 low 时推理会膨胀到 ~1800 token、12~16s，1500 上限还会空壳 ⇒ 升为主槽并下发 low。
// - **openrouter/free（自动路由）** 会经常命中慢的 flint-v1.1（短提示+low 仍 2/3 超时；
//   长提示+low 3/3 超时）⇒ 只保留为**入口兜底槽**（短提示、15s 超时），不进长提示团队集。
//   router 命中 ernie 时 short+low 4~6s、cost=0；命中 flint 则超时由 failover 换家。
// - 其余候选：recursive/flint-v1.1 单独用 p50 17s、json_object 3/6（慢且不稳）；
//   scaledown/toolcall 要求非空 tools 且不支持 response_format；google/gemma-4-* 全 429。
// 免费池漂移是常态：换模型前必须按免费档**原样实调**（不能只看目录或定价页，p000056）。
//
// 参数差异（关键）：免费端点**强制推理**，下发 reasoning_effort='none' 会被上游拒
//   400 "Reasoning is mandatory for this endpoint and cannot be disabled."
//   ⇒ 不下发 none；实测 **low 可接受且显著降推理/延迟**，统一用 low。
//   maxTokens 3000 留余量（1500/2000 在长提示下仍会吃满返空壳，p000078）。
'use strict';

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

// 入口链 provider id 带模型后缀，避免健康度把两个模型记成一家（与 cloudflare 两模型同款处理）。
// 主槽在前（ernie，短/长提示都稳，OPENROUTER_PRIMARY 指向它）；router 仅入口兜底。
// team:false 表示不进模拟流量/红队的长提示团队集（router 长提示高概率超时）。
const OPENROUTER_FREE_MODELS = Object.freeze([
  Object.freeze({
    id: 'openrouter-ernie',
    model: 'baidu/ernie-5.5-flash-preview:free',
    reasoningEffort: 'low',
    maxTokens: 3000,
  }),
  Object.freeze({
    id: 'openrouter-free',
    model: 'openrouter/free',
    reasoningEffort: 'low',
    maxTokens: 3000,
    timeoutMs: 15000,
    team: false,
  }),
]);

// 评测/回放链单槽用这个（ernie + low，长提示也稳）；入口链两个都放（ernie 先、router 兜底）。
const OPENROUTER_PRIMARY = OPENROUTER_FREE_MODELS[0];

module.exports = { OPENROUTER_BASE_URL, OPENROUTER_FREE_MODELS, OPENROUTER_PRIMARY };
