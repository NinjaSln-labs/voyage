// OpenRouter 免费池单一真源锚定（2026-11-22 免费池换代）。
// 背景：dots-studio/dots-3-note-preview:free 与 cohere/north-mini-code:free 于 2026-11-21 前后
// 上游下架（404「no provider serves this model anymore」），全部调用点须改用新免费模型。
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { OPENROUTER_BASE_URL, OPENROUTER_FREE_MODELS, OPENROUTER_PRIMARY } = require('../scripts/openrouter-free-models.js');

const SCRIPT_DIR = path.join(__dirname, '../scripts');
const scriptFiles = fs.readdirSync(SCRIPT_DIR).filter((f) => f.endsWith('.js'));
const sources = Object.fromEntries(scriptFiles.map((f) => [f, fs.readFileSync(path.join(SCRIPT_DIR, f), 'utf8')]));

test('OR-1 免费模型单一真源形状正确', () => {
  assert.match(OPENROUTER_BASE_URL, /^https:\/\/openrouter\.ai\/api\/v1$/);
  assert.ok(OPENROUTER_FREE_MODELS.length >= 1, '至少留一个可调用的免费模型');
  const ids = new Set();
  for (const m of OPENROUTER_FREE_MODELS) {
    assert.ok(m.id && !ids.has(m.id), `provider id 须唯一：${m.id}`);
    ids.add(m.id);
    // 免费档含普通 :free 模型与 openrouter/free 自动路由（其 cost=0，实测路由到免费池）。
    assert.ok(m.model.endsWith(':free') || m.model === 'openrouter/free', `只登记免费档模型：${m.model}`);
    // 2026-12-04 长提示词实测：强制推理端点 maxTokens=1500 时 ct 恰 1500、content 空（p000078 同族），
    // 3000 才正常；团队集 sim 的 avoidHint 约 1200 字，故下限抬到 2500。
    assert.ok(m.maxTokens >= 2500, '长提示词下推理 token 会吃满上限返空壳（p000078），须 ≥2500');
    // 2026-12-04 实测：none 被 400 拒；low 可接受且把 rt 从 ~1800 降到 ~300-450（长提示 4/4、3~7s）。
    assert.strictEqual(m.reasoningEffort, 'low', '免费端点统一下发 low（none 会被 400 拒）');
  }
  assert.strictEqual(OPENROUTER_PRIMARY.model, OPENROUTER_FREE_MODELS[0].model, '单槽链用的主模型须是列表首个');
  // 2026-12-08：ernie 下架后免费池只剩 router；长提示 60s 实测全超时 ⇒ 明确不进团队集，
  // 主模型 = router 作为入口兜底＋单槽链兜底。以后出现能进团队集的新模型，须同步改本断言。
  const router = OPENROUTER_FREE_MODELS.find((m) => m.model === 'openrouter/free');
  assert.ok(router, 'openrouter/free 兜底槽须保留');
  assert.strictEqual(OPENROUTER_PRIMARY.id, router.id, '单槽链主模型应为 router（唯一存活免费端点）');
  assert.strictEqual(OPENROUTER_PRIMARY.team, false, 'router 长提示超时 ⇒ 不进团队集');
  assert.ok(router.timeoutMs && router.timeoutMs <= 20000, 'router 兜底槽须有较短超时');
});

test('OR-2 已下架的 OpenRouter 免费模型不得再被引用', () => {
  const dead = ['dots-studio/dots-3-note-preview', 'cohere/north-mini-code', 'apodex-1.1-mini',
    'recursive/flint-v1.0', 'baidu/ernie-5.5-flash-preview'];
  // 注释里可以记录「哪个模型何时下架」（那是要留证据的地方），但**可执行代码**里不能再出现。
  const codeOf = (f) => sources[f]
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n');
  const offenders = scriptFiles.filter((f) => dead.some((d) => codeOf(f).includes(d)));
  assert.deepStrictEqual(offenders, [], '下架模型不得再出现在活动脚本（会整轮白跑）');
});

test('OR-3 OpenRouter 调用点统一读单一真源', () => {
  const consumers = scriptFiles.filter((f) => f !== 'openrouter-free-models.js'
    && (sources[f].includes('OPENROUTER_BASE_URL') || sources[f].includes('OPENROUTER_FREE_MODELS')
      || sources[f].includes('OPENROUTER_PRIMARY')));
  assert.ok(consumers.length >= 6, '入口/团队集/评测链均应接入 OpenRouter 免费真源');
  const hardcoded = consumers.filter((f) => sources[f].includes('openrouter.ai/api/v1')
    && !sources[f].includes('OPENROUTER_BASE_URL'));
  assert.deepStrictEqual(hardcoded, [], '端点常量应来自单一真源');
});

test('OR-4 团队集无成员时不注入空 OpenRouter provider', () => {
  for (const f of ['simulate-traffic.js', 'gen-redteam-weekly.js']) {
    assert.match(sources[f], /const teamModels = OPENROUTER_FREE_MODELS\.filter/, `${f} 须先过滤团队集模型`);
    assert.match(sources[f], /if \(teamModels\.length\)/, `${f} 须在团队集为空时跳过 provider`);
  }
});
