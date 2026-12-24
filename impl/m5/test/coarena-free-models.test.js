// Coarena 免费档边界：免费账号只开放少数模型，误加付费模型会在运行期 402 并抬高降级。
// ★2026-12-02（p000079）：gpt-6-luna 与 gemini-3-8-flash 对本账号（HK）恒 400
//   model_region_restricted（账号侧地域限制，参数/端点均绕不过）⇒ 已从免费档清单摘除。
// ★2026-12-22：上游把 ergo-1-0 移出免费档（恒 402），免费档名单换血。
// ★2026-12-24：免费档**再次整体换血**——上游把 DeepSeek V4.1 Flash 1017 / Recursive Flint
//   v1.1 Free / GLM 5.3 Free **整批下线**（原样实调恒 400 `code=model_off`，且 /models 目录
//   已无这三个 id），402 名单只剩 GPT-6 Luna / 6.1 Terra / 6.1 Sol / 6.2 Sol，而 GPT-6 全家
//   对本账号（HK）地域封锁 ⇒ **本账号可用免费档为空** ⇒ 活动清单清空、开关关闭、候选留案。
//   本组断言同时锚定「已失效的模型不得回链」与「开关/清单/主模型三者一致」。
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const {
  COARENA_BASE_URL,
  COARENA_FREE_MODELS,
  COARENA_PRIMARY,
  COARENA_MAX_TOKENS,
  COARENA_ENABLED,
  COARENA_CANDIDATES,
  assertCoarenaConfig,
} = require('../scripts/coarena-free-models.js');

// 2026-12-24 取自上游 402 响应体原文的免费档名单（快照）——本班只把实测通过的放进去。
// ★注意：名单 ≠ 可调用。GPT-6 四兄弟虽在名单里，但对本账号（HK）地域封锁（CO3）⇒ 本班余 0 个。
const UPSTREAM_FREE_LIST_2026_12_24 = [
  'GPT-6 Luna',
  'GPT-6.1 Terra',
  'GPT-6.1 Sol',
  'GPT-6.2 Sol',
];

// 2026-12-22 的旧名单（留档对照；上游两天一小换、两天一大换，名单快照必须跟着换）。
const UPSTREAM_FREE_LIST_2026_12_22 = [
  'Recursive Flint v1.1 Free',
  'GLM 5.3 Free',
  'DeepSeek V4.1 Flash 1017',
  'GPT-6 Luna',
  'GPT-6.1 Terra',
  'GPT-6.1 Sol',
  'GPT-6.2 Sol',
];

// 2026-12-24：上游整批下线的三个模型（400 code=model_off，且已从 /models 目录移除）。
const MODEL_OFF_2026_12_24 = [
  'deepseek-v4-1-flash-1017',
  'recursive-flint-v1-1-free',
  'glm-5-3-free',
];

test('CO1 Coarena 免费模型清单与实测一致（2026-12-24 换血后本账号可用免费档为空）', () => {
  assert.strictEqual(COARENA_BASE_URL, 'https://coarena.ai/api/v1');
  // 本账号能调的免费档模型数为 0：原在链的 deepseek-1017 被整批下线（model_off），
  // 402 名单里的 GPT-6 全家地域封锁 ⇒ 清单必须为空（留死槽＝每次 failover 白打一次硬 400）。
  assert.deepStrictEqual(Object.keys(COARENA_FREE_MODELS), []);
  assert.strictEqual(COARENA_PRIMARY, null, '无主模型（调用点经 COARENA_ENABLED 短路，不会解引用）');
});

test('CO2 推理档：清单内模型须按模型级实测标注（reasoning_effort 不得臆造）', () => {
  // 推理档是供应商×模型级硬约束（p000075）：每换一个模型都要单独实测档位。
  // 清单为空时无对象可标；有模型时只允许 'none'（实测支持）或缺省（实测不下发）。
  for (const [id, m] of Object.entries(COARENA_FREE_MODELS)) {
    assert.ok(
      m.reasoningEffort === undefined || m.reasoningEffort === 'none',
      `${id} 的 reasoningEffort 须为实测值 none 或缺省，当前 ${m.reasoningEffort}`,
    );
  }
});

test('CO3 被地域封锁的模型不得再出现在免费档清单（p000079）', () => {
  const models = Object.values(COARENA_FREE_MODELS).map((m) => m.model);
  // 2026-12-24 免费档名单只剩 GPT-6 全家，但**账号侧地域封锁同样覆盖它们**
  // （原样实调四个都恒 400 "not available … accounts created in your country or region (HK)"）
  // ⇒ 在名单里 ≠ 能调用，别因「402 名单点名了它」就回链。
  for (const blocked of ['gpt-6-luna', 'gemini-3-8-flash', 'gpt-6-1-terra', 'gpt-6-1-sol', 'gpt-6-2-sol']) {
    assert.ok(!models.includes(blocked), `${blocked} 对本账号地域封锁（400 model_region_restricted），不得回链`);
  }
});

test('CO3d 不在免费档的模型（402）不得回链（2026-12-22：Astra 三兄弟）', () => {
  const models = Object.values(COARENA_FREE_MODELS).map((m) => m.model);
  for (const paid of ['gpt-6-astra', 'gpt-6-2-astra', 'gpt-6-3-astra']) {
    assert.ok(!models.includes(paid), `${paid} 不在免费档（恒 402 insufficient_quota），不得回链`);
  }
});

test('CO3e 待验证候选不得混入活动清单（2026-12-24：整批下线 model_off ⇒ 恒失败槽）', () => {
  // 候选只在 COARENA_CANDIDATES 里留案（上游重新上架后再实测入链）；混进活动清单＝每次
  // failover 白打一次硬 400。断言两者互斥，且每个候选都带 state（复测时先看失效形态）。
  const active = new Set(Object.values(COARENA_FREE_MODELS).map((m) => m.model));
  const candidates = Object.values(COARENA_CANDIDATES);
  assert.ok(candidates.length >= 1, '候选表须留案（上游重新上架后据以复测）');
  for (const c of candidates) {
    assert.ok(!active.has(c.model), `${c.model} 未完成三模式验证，不得进活动清单`);
    assert.ok(
      ['model_off_400_removed_from_catalog', 'upstream_capacity_503'].includes(c.state),
      `${c.model} 须标注已知失效形态，便于复测时判断，当前 ${c.state}`,
    );
    assert.match(String(c.checkedAt || ''), /^\d{4}-\d{2}-\d{2}$/, `${c.model} 须标注复测日期`);
  }
});

test('CO3b 已移出免费档的模型不得回链（2026-12-22：ergo-1-0 恒 402）', () => {
  // 上游免费档名单换血 ⇒ 名单外的模型一律 402（留在链上＝每次 failover 白打一次 402）。
  const models = Object.values(COARENA_FREE_MODELS).map((m) => m.model);
  assert.ok(!models.includes('ergo-1-0'), 'ergo-1-0 于 2026-12-22 移出免费档（402），不得回链');
});

test('CO3c 清单内模型须在实测免费档名单内（防误加付费模型，运行期会 402）', () => {
  // 只做「白名单 ⊆ 上游名单」的静态闸：新增模型前须按 p000056 三模式实调并更新这份快照。
  const known = {
    'deepseek-v4-1-flash-1017': 'DeepSeek V4.1 Flash 1017',
    'recursive-flint-v1-1-free': 'Recursive Flint v1.1 Free',
    'glm-5-3-free': 'GLM 5.3 Free',
    'gpt-6-luna': 'GPT-6 Luna',
    'gpt-6-1-terra': 'GPT-6.1 Terra',
    'gpt-6-1-sol': 'GPT-6.1 Sol',
    'gpt-6-2-sol': 'GPT-6.2 Sol',
  };
  for (const m of Object.values(COARENA_FREE_MODELS)) {
    assert.ok(UPSTREAM_FREE_LIST_2026_12_24.includes(known[m.model] || ''),
      `${m.model} 不在 2026-12-24 实测的免费档名单内（${UPSTREAM_FREE_LIST_2026_12_24.join(' / ')}）`);
  }
});

test('CO3f 被上游整批下线的模型不得回链（2026-12-24：400 code=model_off）', () => {
  // ★12-22 的教训补强（p000090）：上游换血时**在链的那个槽也会一起下线**——
  // 12-22 三模式实调通过、12-24 起每轮恒 400 model_off（sim 自 2026-12-22T20:43Z 起 17 轮）。
  const models = Object.values(COARENA_FREE_MODELS).map((m) => m.model);
  for (const off of MODEL_OFF_2026_12_24) {
    assert.ok(!models.includes(off), `${off} 于 2026-12-24 被上游整批下线（model_off），不得回链`);
  }
});

test('CO4 评测/回放链单槽主模型须是清单内模型（挂 d000005 前的历史坑：主模型不在池内即空槽）', () => {
  const models = Object.values(COARENA_FREE_MODELS).map((m) => m.model);
  if (COARENA_ENABLED) {
    assert.ok(COARENA_PRIMARY, '开关打开时主模型必须存在（否则评测链空引用）');
    assert.ok(models.includes(COARENA_PRIMARY.model), '主模型须在免费档清单内');
  } else {
    // 开关关闭时主模型要么为 null、要么在册——不得是「清单外的悬空对象」。
    assert.ok(COARENA_PRIMARY === null || models.includes(COARENA_PRIMARY.model),
      '开关关闭时主模型须为 null 或仍在清单内');
  }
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

test('CO8 开关与清单须一致：开关打开 ⇒ 清单非空且主模型在册；关闭 ⇒ 主模型不得悬空', () => {
  const models = Object.values(COARENA_FREE_MODELS).map((m) => m.model);
  if (COARENA_ENABLED) {
    assert.ok(models.length > 0, '开关打开却一个模型都没有＝六处调用点静默空挂');
    assert.ok(COARENA_PRIMARY && models.includes(COARENA_PRIMARY.model), '主模型须在清单内');
  } else {
    assert.ok(COARENA_PRIMARY === null || models.includes(COARENA_PRIMARY.model),
      '关闭态主模型须为 null 或仍在清单内，不得指向清单外的对象');
  }
});

test('CO9 候选表与活动清单互斥（候选只当留案，不得直接进链）', () => {
  const activeIds = new Set(Object.keys(COARENA_FREE_MODELS));
  for (const id of Object.keys(COARENA_CANDIDATES)) {
    assert.ok(!activeIds.has(id), `候选 ${id} 不得同时出现在活动清单`);
  }
});

test('CO10 坏配置必须 fail-fast（开关打开而清单/主模型缺失 ⇒ 抛错，不得静默空挂）', () => {
  assert.throws(
    () => assertCoarenaConfig({ enabled: true, freeModels: {}, primary: null }),
    /COARENA_ENABLED=true/,
    '开关打开但清单为空 ⇒ 必须抛错',
  );
  assert.throws(
    () => assertCoarenaConfig({ enabled: true, freeModels: { a: { model: 'x' } }, primary: null }),
    /COARENA_ENABLED=true/,
    '开关打开但主模型缺失 ⇒ 必须抛错',
  );
  assert.doesNotThrow(
    () => assertCoarenaConfig({ enabled: false, freeModels: {}, primary: null }),
    '关闭态不抛错',
  );
  assert.doesNotThrow(
    () => assertCoarenaConfig({
      enabled: true,
      freeModels: { 'coarena-x': { model: 'deepseek-v4-1-flash-1017' } },
      primary: { model: 'deepseek-v4-1-flash-1017' },
    }),
    '开关打开且清单/主模型齐备 ⇒ 不抛错',
  );
});
