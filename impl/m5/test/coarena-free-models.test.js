// Coarena 免费档边界：免费账号只开放 4 个模型，误加付费模型会在运行期 402 并抬高降级。
// ★2026-12-02（p000079）：gpt-6-luna 与 gemini-3-8-flash 对本账号（HK）恒 400
//   model_region_restricted（账号侧地域限制，参数/端点均绕不过）⇒ 已从免费档清单摘除，
//   换 ergo-1-0 补位。本组断言同时锚定「被封锁的模型不得再回链」。
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const {
  COARENA_BASE_URL,
  COARENA_FREE_MODELS,
  COARENA_PRIMARY,
  COARENA_MAX_TOKENS,
  COARENA_ENABLED,
} = require('../scripts/coarena-free-models.js');

test('CO1 Coarena 免费模型恰好两个且 ID 与实测一致', () => {
  assert.strictEqual(COARENA_BASE_URL, 'https://coarena.ai/api/v1');
  assert.deepStrictEqual(Object.keys(COARENA_FREE_MODELS), [
    'coarena-deepseek',
    'coarena-ergo',
  ]);
  assert.deepStrictEqual(
    Object.values(COARENA_FREE_MODELS).map((m) => m.model),
    ['deepseek-v4-1-flash-1017', 'ergo-1-0'],
  );
});

test('CO2 推理档：deepseek 下发 none；ergo 不下发（null）', () => {
  // deepseek-1017 实测支持 reasoning_effort=none（reasoning_tokens=0）。
  assert.strictEqual(COARENA_FREE_MODELS['coarena-deepseek'].reasoningEffort, 'none');
  // ergo-1-0 实测 null/none/low/medium/high 全 200 且 reasoning_tokens=0 ⇒ 省略即最优，
  // 与 opendesign 同款口径（不下发）。
  assert.strictEqual(COARENA_FREE_MODELS['coarena-ergo'].reasoningEffort, null);
});

test('CO3 被地域封锁的模型不得再出现在免费档清单（p000079）', () => {
  const models = Object.values(COARENA_FREE_MODELS).map((m) => m.model);
  for (const blocked of ['gpt-6-luna', 'gemini-3-8-flash']) {
    assert.ok(!models.includes(blocked), `${blocked} 对本账号地域封锁（400 model_region_restricted），不得回链`);
  }
});

test('CO4 评测/回放链单槽主模型须是清单内模型（挂 d000005 前的历史坑：主模型不在池内即空槽）', () => {
  const models = Object.values(COARENA_FREE_MODELS).map((m) => m.model);
  assert.ok(models.includes(COARENA_PRIMARY.model), '主模型须在免费档清单内');
});

test('CO5 推理预算：maxTokens 须 ≥2500（ergo-1-0 有未披露推理 token，吃满即返空 content）', () => {
  // 2026-12-02 实测：ergo-1-0 的 usage 里 reasoning_tokens 恒 0，但 completion_tokens 含未披露推理
  // token——max_tokens=300 时 HTTP 200、ct=300、content 空、finish_reason=length；
  // 真实 sim 长提示词下 max_tokens=1500 空壳 6/8、3000 空壳 0/6 ⇒ 统一 ≥2500（同 p000078 口径）。
  assert.ok(COARENA_MAX_TOKENS >= 2500, `推理预算须 ≥2500，当前 ${COARENA_MAX_TOKENS}`);
  for (const [id, m] of Object.entries(COARENA_FREE_MODELS)) {
    assert.ok(m.maxTokens >= 2500, `${id} 的 maxTokens 须 ≥2500，当前 ${m.maxTokens}`);
  }
});

test('CO6 调用点不得把 Coarena 的 maxTokens 压回硬编码小值（单一真源为准）', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const SCRIPT_DIR = path.join(__dirname, '../scripts');
  const files = fs.readdirSync(SCRIPT_DIR).filter((f) => f.endsWith('.js'));
  const sources = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(SCRIPT_DIR, f), 'utf8')]));
  const consumers = files.filter((f) => f !== 'coarena-free-models.js' && sources[f].includes('COARENA_'));
  assert.ok(consumers.length >= 6, '入口/团队集/红队/评测/回放链均应接入 Coarena 真源');
  // 两种压值形态都要挡住：① 硬编码字面量（maxTokens: 1500）；② 绕过真源直接写小常量
  //   （如 COARENA_PRIMARY.model 后面跟 , t, 1500 这类位置参数）。
  const offenders = consumers.filter((f) => sources[f]
    .split('\n')
    .filter((l) => l.includes('COARENA_'))
    .some((l) => /maxTokens:\s*(?:1500|2000)\b/.test(l)
      || /(?:COARENA_PRIMARY\.model|COARENA_FREE_MODELS)\b[^\n]*?,\s*(?:t|timeoutMs)\s*,\s*(?:1500|2000)\b/.test(l)
      || /\bmaxTokens:\s*(?:1500|2000)\b/.test(l)));
  assert.deepStrictEqual(offenders, [], 'Coarena 调用点须沿用单一真源的 maxTokens（≥2500）');
});

test('CO7 维护态开关（p000084）：全部调用点须经 COARENA_ENABLED 统一绕开', () => {
  assert.strictEqual(typeof COARENA_ENABLED, 'boolean');
  const fs = require('node:fs');
  const path = require('node:path');
  const SCRIPT_DIR = path.join(__dirname, '../scripts');
  const files = fs.readdirSync(SCRIPT_DIR).filter((f) => f.endsWith('.js'));
  const sources = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(SCRIPT_DIR, f), 'utf8')]));
  const consumers = files.filter((f) => f !== 'coarena-free-models.js' && sources[f].includes('COARENA_'));
  assert.ok(consumers.length >= 6, `入口/团队集/红队/评测/回放链均应接开关，当前 ${consumers.length}`);
  const ungated = consumers.filter((f) => !/COARENA_ENABLED\s*&&\s*process\.env\.VOYAGE_COARENA/.test(sources[f]));
  assert.deepStrictEqual(ungated, [], '调用点须用 COARENA_ENABLED && VOYAGE_COARENA 双条件，不得只判 key');
});
