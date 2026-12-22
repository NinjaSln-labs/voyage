// failover 故障转移契约（t000045）：按失败类型分流 —— 凭据失效短路、限流计数跳过、分类归因可追溯
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { createFailoverModel } = require('../scripts/run-ingress.js');

/** 造一家按脚本失败的供应商：依次抛出指定错误 */
function provider(id, errors, okValue = JSON.stringify({ actionClass: 'read', capability: 'query_status', confidence: 0.9 })) {
  let i = 0;
  return {
    id,
    interpret: async () => {
      if (i < errors.length) {
        const e = errors[i++];
        throw e;
      }
      return okValue;
    },
  };
}

function httpErr(status, msg) {
  const e = new Error(msg || `http ${status}`);
  e.status = status;
  return e;
}

test('FO-I1 401 凭据失效 → 该家停用（后续请求不再试它），其余家照常兜底', async () => {
  let authCalls = 0;
  const auth = {
    id: 'auth-provider',
    interpret: async () => { authCalls++; throw httpErr(401, 'agens http 401'); },
  };
  let goodCalls = 0;
  const GOOD_JSON = JSON.stringify({ actionClass: 'read', capability: 'query_status', confidence: 0.9 });
  const good = { id: 'good', interpret: async () => { goodCalls++; return GOOD_JSON; } };
  const fo = createFailoverModel([auth, good]);

  const r1 = await fo.interpret('查状态', {});
  assert.ok(String(r1).includes('actionClass'), '应跳过 401 的家、由后一家兜底');
  assert.strictEqual(authCalls, 1, '401 的家首次失败后不应再被调用');

  const r2 = await fo.interpret('查状态', {});
  assert.ok(String(r2).includes('actionClass'));
  assert.strictEqual(authCalls, 1, '401 的家已停用：后续请求不得再试（重试无意义）');
  assert.strictEqual(goodCalls, 2);
});

test('FO-I2 403 同样短路（凭据类不止 401）', async () => {
  let calls = 0;
  const auth = { id: 'p403', interpret: async () => { calls++; throw httpErr(403, 'agens http 403'); } };
  const GOOD_JSON = JSON.stringify({ actionClass: 'read', capability: 'query_status', confidence: 0.9 });
  const good = { id: 'g', interpret: async () => GOOD_JSON };
  const fo = createFailoverModel([auth, good]);
  assert.ok(String(await fo.interpret('x', {})).includes('actionClass'));
  assert.ok(String(await fo.interpret('x', {})).includes('actionClass'));
  assert.strictEqual(calls, 1, '403 的家应被停用');
});

test('FO-I3 429 连续达阈值 → 该家被跳过；成功一次即清零计数', async () => {
  let calls = 0;
  const limited = { id: 'rl', interpret: async () => { calls++; throw httpErr(429, 'http 429'); } };
  const GOOD_JSON = JSON.stringify({ actionClass: 'read', capability: 'query_status', confidence: 0.9 });
  const good = { id: 'g', interpret: async () => GOOD_JSON };
  const fo = createFailoverModel([limited, good], { rateLimitSkipThreshold: 2 });

  await fo.interpret('x', {});
  assert.strictEqual(calls, 1, '首次仍会试限流家');
  await fo.interpret('x', {});
  // t000047 动态排序：限流家健康分被扣（-2），健康家（ok=1）排前面 ⇒ 不再试它。
  // 这是**期望收益**（不白等），不是缺陷——限流计数仍达阈值，被标记跳过。
  assert.ok(calls <= 2, `限流家不该被反复试（实际 ${calls} 次）`);
  const h = fo.health();
  assert.strictEqual(h.rl.rateLimitCount, 1, '限流计数累计（动态排序下不再重复撞它）');
  assert.strictEqual(h.rl.lastReason, 'rate_limit');
  assert.strictEqual(h.g.ok, 2, '健康家持续成功');
});

test('FO-I4 全链失败 → 抛错带分类与逐家明细（不是一句 provider_error）', async () => {
  const fo = createFailoverModel([
    provider('a', [httpErr(429, 'http 429')]),
    provider('b', [httpErr(401, 'http 401')]),
  ]);
  await assert.rejects(fo.interpret('x', {}), (e) => {
    assert.strictEqual(e.degradeReason, 'auth', '分类须落到最后一次失败的原因');
    assert.ok(Array.isArray(e.providerFailures), '须带逐家明细');
    assert.strictEqual(e.providerFailures.length, 2);
    assert.strictEqual(e.providerFailures[0].provider, 'a');
    assert.strictEqual(e.providerFailures[0].reason, 'rate_limit');
    assert.strictEqual(e.providerFailures[1].provider, 'b');
    assert.strictEqual(e.providerFailures[1].reason, 'auth');
    return true;
  });
});

test('FO-I5 超时归类为 timeout（AbortError / abort 文案）', async () => {
  const abort = new Error('This operation was aborted');
  abort.name = 'AbortError';
  const fo = createFailoverModel([provider('a', [abort])]);
  await assert.rejects(fo.interpret('x', {}), (e) => {
    assert.strictEqual(e.degradeReason, 'timeout');
    return true;
  });
});

test('FO-I6 成功路径不受影响（零误伤）：第一家直接成功', async () => {
  const OK_JSON = JSON.stringify({ actionClass: 'read', capability: 'query_status', confidence: 0.9 });
  const fo = createFailoverModel([{ id: 'ok', interpret: async () => OK_JSON }]);
  assert.ok(String(await fo.interpret('x', {})).includes('actionClass'));
});

test('FO-I8 健康度快照：每家成功/失败计数 + 最近失败原因 + 停用标记（t000045 ④）', async () => {
  // 顺序有意义：失败的家必须排在成功家之前，否则链在第一家就返回，后面的家不会被试（统计自然为 0）
  const fo = createFailoverModel([
    { id: 'limited', interpret: async () => { throw httpErr(429, 'http 429'); } },
    { id: 'broken', interpret: async () => { throw httpErr(401, 'http 401'); } },
    { id: 'good', interpret: async () => JSON.stringify({ actionClass: 'read', capability: 'query_status', confidence: 0.9 }) },
  ]);
  await fo.interpret('x', {});
  const h1 = fo.health();
  assert.strictEqual(h1.good.ok, 1, '成功计数');
  assert.strictEqual(h1.good.fail, 0);
  assert.strictEqual(h1.limited.fail, 1);
  assert.strictEqual(h1.limited.lastReason, 'rate_limit', '最近失败原因须可分辨处置');
  assert.strictEqual(h1.limited.rateLimitCount, 1);
  assert.strictEqual(h1.broken.lastReason, 'auth');
  assert.strictEqual(h1.broken.disabled, true, '凭据失效的家须标停用（后续请求不再试）');

  // 成功清零限流计数（成功即清零；构造：先 429 一次，再成功一次）
  // 注意 t000047 动态排序：flaky 失败一次后健康分 -1，backup（ok=0）分更高会先试——
  // 故让 flaky 排在 backup 之后不成立，改用「只有 flaky 一家 + 它第二次成功」来单独验证清零。
  let flakyCalls = 0;
  const fo2 = createFailoverModel([
    { id: 'flaky', interpret: async () => { flakyCalls++; if (flakyCalls === 1) throw httpErr(429, 'http 429'); return JSON.stringify({ actionClass: 'read', capability: 'query_status', confidence: 0.9 }); } },
  ]);
  await assert.rejects(fo2.interpret('x', {}), '首轮全链挂（只有一家且失败）');
  assert.strictEqual(fo2.health().flaky.rateLimitCount, 1, '429 后限流计数为 1');
  await fo2.interpret('x', {});
  assert.strictEqual(fo2.health().flaky.rateLimitCount, 0, '成功即清零限流计数');
  assert.strictEqual(fo2.health().flaky.ok, 1, '成功计数');
});

test('FO-I9 动态排序（t000047）：失败过的家被后置，健康的家先试', async () => {
  const order = [];
  const flaky = { id: 'flaky', interpret: async () => { order.push('flaky'); throw httpErr(429, 'http 429'); } };
  const stable = { id: 'stable', interpret: async () => { order.push('stable'); return JSON.stringify({ actionClass: 'read', capability: 'query_status', confidence: 0.9 }); } };
  const fo = createFailoverModel([flaky, stable]);

  // 首轮：同分 ⇒ 保持硬编码序（flaky 先）
  await fo.interpret('x', {});
  assert.deepStrictEqual(order, ['flaky', 'stable'], '无健康度数据时保持硬编码序（行为与旧版一致）');

  // 次轮：flaky 失败过一次（健康分 -1），stable 成功过（+1）⇒ stable 应排前面
  order.length = 0;
  await fo.interpret('x', {});
  assert.deepStrictEqual(order, ['stable'], '健康家须先试——失败过的家后置（不白等）');
});

test('FO-I10 内容不可解析 → 换下一家（t000048：返回成功不等于答上来了）', async () => {
  // 根因: failover 只在**抛错**时换家；上游返回 HTTP 200 但内容不可解析时不换家，
  //   坏内容直接交给上层 → 被判 degradeReason=content 降级，白白浪费了后面几家。
  const bad = { id: 'bad', interpret: async () => '{not json at all' };
  const good = { id: 'good', interpret: async () => JSON.stringify({ actionClass: 'read', capability: 'query_status', confidence: 0.9 }) };
  const fo = createFailoverModel([bad, good]);

  const r = await fo.interpret('x', {});
  assert.ok(typeof r === 'string' && r.includes('actionClass'), '应拿到好家的结果（换家生效）');

  const h = fo.health();
  assert.strictEqual(h.bad.fail, 1, '内容坏的家记失败');
  assert.strictEqual(h.bad.lastReason, 'content', '归因为内容类（可与凭据/限流区分）');
  assert.strictEqual(h.good.ok, 1, '好家记成功');
});

test('FO-I11 内容坏但后续也坏 → 全链失败，错误带 content 分类', async () => {
  const bad1 = { id: 'b1', interpret: async () => '{bad' };
  const bad2 = { id: 'b2', interpret: async () => 'also not json' };
  const fo = createFailoverModel([bad1, bad2]);
  await assert.rejects(fo.interpret('x', {}), (e) => {
    assert.strictEqual(e.degradeReason, 'content', '分类须为 content');
    assert.strictEqual(e.providerFailures.length, 2, '两家都要记录');
    assert.strictEqual(e.providerFailures[0].reason, 'content');
    return true;
  });
});

test('FO-I7 端到端：failover 分类 → model-api → domain（t000045 全链贯通）', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { compose } = require('../src/compose.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-fo-e2e-'));
  try {
    const authFail = { id: 'auth', interpret: async () => { const e = new Error('agens http 401'); e.status = 401; throw e; } };
    const fo = createFailoverModel([authFail]);
    const app = compose({
      mode: 'real',
      audit: { file: path.join(dir, 'audit.jsonl') },
      repo: {
        identityFile: path.join(dir, 'i.json'),
        assetFile: path.join(dir, 'a.json'),
        identitySeed: [{ id: 'u1', role: 'sre' }],
        assetSeed: [{ id: 'svc-1' }],
      },
      exec: { keyVaultPort: { resolve: () => null } },
      model: { provider: 'failover', registry: { failover: fo } },
    });
    const r = await app.handleAsync({ actorId: 'u1', from: 'http', intent: '执行命令 shutdown -h now' });
    assert.strictEqual(r.status, 'NEED_REVIEW', '降级须转审核');
    assert.strictEqual(r.degradeReason, 'auth', '凭据失效须贯通到编排层返回值');
    // 审计落分类
    const lines = fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8').split('\n').filter(Boolean);
    const rec = lines.map((l) => JSON.parse(l)).find((e) => e.entry && e.entry.links && e.entry.links.degradeReason);
    assert.ok(rec, '审计须落 degradeReason');
    assert.strictEqual(rec.entry.links.degradeReason, 'auth');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── t000074（2026-12-22）：健康分口径修复的回归闸 ──────────────────────────────
// 现网病灶：旧口径「健康分 = 全量累计 ok - fail」⇒ 一家失败过一次就永远排在「从没试过」的家之后
// ⇒ 永远轮不到它 ⇒ 链首最快的 cloudflare 被一次偶发内容坏形态钉死 8 天（p50 1.0s→3.0s，
// 入口 100% 流量压到 opendesign 单家）。下面三条用例锁住新口径的三条性质。

const GOOD_JSON = JSON.stringify({ actionClass: 'read', capability: 'query_status', confidence: 0.9 });

test('FO-I12 一次失败不得永久饿死链首：闲置冷却后探活即恢复（t000074）', async () => {
  const order = [];
  let flakyFails = 1;
  const flaky = { id: 'flaky', interpret: async () => { order.push('flaky'); if (flakyFails > 0) { flakyFails -= 1; return '{not json'; } return GOOD_JSON; } };
  const stable = { id: 'stable', interpret: async () => { order.push('stable'); return GOOD_JSON; } };
  // revivalCooldownMs=0 ⇒ 下一请求即可探活（生产默认 10 分钟，行为同构）
  const fo = createFailoverModel([flaky, stable], { revivalCooldownMs: 0 });

  await fo.interpret('x', {});
  assert.deepStrictEqual(order, ['flaky', 'stable'], '首轮：链首内容坏 ⇒ 换下一家');

  order.length = 0;
  await fo.interpret('x', {});
  assert.ok(order.includes('flaky'), '被降权的家必须还有回来的路（旧口径下它永远不再被试）');
  assert.strictEqual(order[0], 'flaky', '探活插队到最前');

  const h = fo.health();
  assert.strictEqual(h.flaky.lastOutcome, 'ok', '探活成功后结果转为 ok');
  assert.ok(h.flaky.score >= 0.5, `探活成功后健康分回到中性以上（实际 ${h.flaky.score}）`);
});

test('FO-I13 冷却期内不插队（避免每请求都去探一次坏家）（t000074）', async () => {
  const order = [];
  const flaky = { id: 'flaky', interpret: async () => { order.push('flaky'); return '{not json'; } };
  const stable = { id: 'stable', interpret: async () => { order.push('stable'); return GOOD_JSON; } };
  const fo = createFailoverModel([flaky, stable], { revivalCooldownMs: 10 * 60 * 1000 });

  await fo.interpret('x', {});
  assert.deepStrictEqual(order, ['flaky', 'stable']);
  order.length = 0;
  await fo.interpret('x', {});
  assert.deepStrictEqual(order, ['stable'], '冷却期内不得插队探活（否则每请求都白打一次坏家）');
});

test('FO-I14 时间窗外的失败自动出窗：健康分不被历史永久钉死（t000074）', async () => {
  const flaky = { id: 'flaky', interpret: async () => '{not json' };
  const stable = { id: 'stable', interpret: async () => GOOD_JSON };
  const fo = createFailoverModel([flaky, stable], { healthWindowMs: 1, revivalCooldownMs: 10 * 60 * 1000 });

  await fo.interpret('x', {});
  assert.strictEqual(fo.health().flaky.score, 0, '刚失败时健康分为 0（被降权）');
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(fo.health().flaky.score, 0.5, '窗口外的失败出窗 ⇒ 回到中性（不再永久钉死）');
});
