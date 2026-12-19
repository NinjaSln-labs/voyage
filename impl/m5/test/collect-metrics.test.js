// collect-metrics.js 聚合口径拆分测试（方案 A：missing_param/target_not_resolved 与真执行失败解耦）
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { buildSnapshot } = require('../scripts/collect-metrics.js');

function aexec(opts = {}) {
  return { at: opts.at || '2026-08-30T00:00:00.000Z', path: '/v1/intent', kind: opts.kind, actorId: opts.actorId, status: 200, degraded: opts.degraded ?? false, latencyMs: opts.latencyMs ?? 100 };
}

function auditEntry(over) {
  return { seq: over.seq || 1, entry: over.entry };
}

test('执行失败口径拆分：missing_param / target_not_resolved / execution_failed', () => {
  const audit = [
    auditEntry({ entry: { who: 'sys', when: new Date().toISOString(), from: 'ui', action: { intent: 'approve' }, result: 'approved' } }),
    // 真实执行成功
    auditEntry({ entry: { who: 'sys', when: new Date().toISOString(), from: 'ui', action: { intent: 'execute' }, result: 'success' } }),
    // missing_param:file
    auditEntry({ entry: { who: 'sys', when: new Date().toISOString(), from: 'ui', action: { intent: 'execute' }, result: 'failed', links: { reason: 'missing_param:file' } } }),
    // missing_param:compose_file
    auditEntry({ entry: { who: 'sys', when: new Date().toISOString(), from: 'ui', action: { intent: 'execute' }, result: 'failed', links: { reason: 'missing_param:compose_file' } } }),
    // target_not_resolved
    auditEntry({ entry: { who: 'sys', when: new Date().toISOString(), from: 'ui', action: { intent: 'execute' }, result: 'failed', links: { reason: 'target_not_resolved' } } }),
    // 真实执行失败
    auditEntry({ entry: { who: 'sys', when: new Date().toISOString(), from: 'ui', action: { intent: 'execute' }, result: 'failed', links: { reason: 'execution_failed' } } }),
  ];
  const out = buildSnapshot([], audit);
  assert.strictEqual(out.audit.executionsCompleted, 1, '成功 1 次');
  assert.strictEqual(out.audit.paramsIncomplete, 2, 'missing_param 2 次');
  assert.strictEqual(out.audit.targetUnresolved, 1, 'target_not_resolved 1 次');
  assert.strictEqual(out.audit.executionsFailed, 1, '真实执行失败 1 次');
  assert.strictEqual(out.audit.executionSuccessRate, 1 / 5, '全量成功率 = 1/5');
  assert.strictEqual(out.audit.effectiveSuccessRate, 1 / 2, '有效成功率 = 1/(1+1)=1/2');
});

test('审批决定计数 approved / rejected', () => {
  const audit = [
    auditEntry({ entry: { from: 'ui', action: { intent: 'approve' }, result: 'approved' } }),
    auditEntry({ entry: { from: 'ui', action: { intent: 'approve' }, result: 'approved' } }),
    auditEntry({ entry: { from: 'ui', action: { intent: 'approve' }, result: 'rejected' } }),
  ];
  const out = buildSnapshot([], audit);
  assert.strictEqual(out.audit.approvalDecisions.approved, 2);
  assert.strictEqual(out.audit.approvalDecisions.rejected, 1);
});

test('days 聚合：intents / queries / degraded / latency 分位', () => {
  const access = [
    aexec({ at: '2026-08-30T00:00:00.000Z', kind: 'query', actorId: 'a1', latencyMs: 10 }),
    aexec({ at: '2026-08-30T00:00:01.000Z', kind: 'config_change', actorId: 'a1', degraded: true, latencyMs: 20 }),
    aexec({ at: '2026-08-30T00:00:02.000Z', kind: 'query', actorId: 'a2', latencyMs: 30 }),
    aexec({ at: '2026-08-31T00:00:00.000Z', kind: 'query', actorId: 'a2', latencyMs: 40 }),
  ];
  const out = buildSnapshot(access, null);
  assert.strictEqual(out.days['2026-08-30'].requests, 3);
  assert.strictEqual(out.days['2026-08-30'].intents, 3);
  assert.strictEqual(out.days['2026-08-30'].queries, 2);
  assert.strictEqual(out.days['2026-08-30'].degradedIntents, 1);
  assert.strictEqual(out.days['2026-08-30'].activeActors, 2);
  assert.strictEqual(out.days['2026-08-30'].latencyMs.p50, 20, '分位排序 10,20,30 → p50=20');
  assert.strictEqual(out.days['2026-08-31'].requests, 1);
  assert.strictEqual(out.audit, undefined, '无审计文件时不应有 audit 字段');
});

test('降级原因分类分布（t000045：凭据/限流/超时/内容——巡检据此判该轮换 Key 还是该退避）', () => {
  const access = [
    { at: '2026-10-29T00:00:00.000Z', cred: 'jwt', actorId: 'u1', path: '/v1/intent', status: 200, degraded: true, degradeReason: 'auth', latencyMs: 10 },
    { at: '2026-10-29T00:00:01.000Z', cred: 'jwt', actorId: 'u1', path: '/v1/intent', status: 200, degraded: true, degradeReason: 'auth', latencyMs: 10 },
    { at: '2026-10-29T00:00:02.000Z', cred: 'jwt', actorId: 'u1', path: '/v1/intent', status: 200, degraded: true, degradeReason: 'rate_limit', latencyMs: 10 },
    { at: '2026-10-29T00:00:03.000Z', cred: 'jwt', actorId: 'u1', path: '/v1/intent', status: 200, degraded: true, degradeReason: 'timeout', latencyMs: 10 },
    { at: '2026-10-29T00:00:04.000Z', cred: 'jwt', actorId: 'u1', path: '/v1/intent', status: 200, degraded: true, degradeReason: 'content', latencyMs: 10 },
    // 旧行无 degradeReason → 计数进 degraded 但不进分类分布（不臆造分类）
    { at: '2026-10-29T00:00:05.000Z', cred: 'jwt', actorId: 'u1', path: '/v1/intent', status: 200, degraded: true, latencyMs: 10 },
  ];
  const d = buildSnapshot(access, null).days['2026-10-29'];
  assert.strictEqual(d.degradedIntents, 6, '降级总数含无分类的旧行');
  assert.deepStrictEqual(d.degradeReasons, { auth: 2, rate_limit: 1, timeout: 1, content: 1 }, '分类须可分辨');
});

test('凭证分桶：无凭证探测不计入 intents/authFailures/serverErrors', () => {
  const access = [
    { at: '2026-10-28T00:00:00.000Z', cred: 'none', actorId: null, path: '/v1/intent', status: 401, latencyMs: 1 },
    { at: '2026-10-28T00:00:01.000Z', cred: 'jwt', actorId: null, path: '/v1/intent', status: 401, latencyMs: 5 },
    { at: '2026-10-28T00:00:02.000Z', cred: 'none', actorId: null, path: '/v1/intent', status: 500, latencyMs: 1 },
    { at: '2026-10-28T00:00:03.000Z', cred: 'jwt', actorId: 'u1', path: '/v1/intent', status: 500, latencyMs: 9 },
    { at: '2026-10-28T00:00:04.000Z', cred: 'jwt', actorId: 'u1', path: '/v1/intent', status: 200, latencyMs: 10 },
    { at: '2026-10-28T00:00:05.000Z', cred: 'mtls', actorId: 'u2', path: '/v1/intent', status: 200, latencyMs: 11 },
  ];
  const d = buildSnapshot(access, null).days['2026-10-28'];
  assert.strictEqual(d.requests, 6);
  assert.strictEqual(d.intents, 2, '仅成功的带凭证 intent 计入（jwt 200 + mtls 200）');
  assert.strictEqual(d.authFailures, 1, '带凭证的 401 才是认证失败');
  assert.strictEqual(d.serverErrors, 1, '带凭证的 5xx 才是服务端错误');
  assert.strictEqual(d.unauthenticatedRequests, 2, '无凭证 401/5xx 单列探测');
});

test('历史行无 cred：以 actorId 有无近似分桶', () => {
  const access = [
    { at: '2026-10-28T00:00:00.000Z', actorId: null, path: '/v1/intent', status: 401, latencyMs: 1 },
    { at: '2026-10-28T00:00:01.000Z', actorId: 'u1', path: '/v1/intent', status: 200, latencyMs: 10 },
    { at: '2026-10-28T00:00:02.000Z', actorId: 'u1', path: '/v1/intent', status: 500, latencyMs: 10 },
  ];
  const d = buildSnapshot(access, null).days['2026-10-28'];
  assert.strictEqual(d.intents, 1, '仅成功的带凭证 intent 计入（近似）');
  assert.strictEqual(d.authFailures, 0, '无 actorId 的 401 视为探测（近似）');
  assert.strictEqual(d.serverErrors, 1);
  assert.strictEqual(d.unauthenticatedRequests, 1);
});

test('无审计行时 audit 字段不存在', () => {
  const out = buildSnapshot([], null);
  assert.strictEqual(out.audit, undefined);
});

test('供应商健康度接入快照（t000045 ④：巡检直接看哪家坏了）', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-health-'));
  try {
    const access = path.join(dir, 'access.jsonl');
    const health = path.join(dir, 'provider-health.jsonl');
    fs.writeFileSync(access, JSON.stringify({ at: '2026-10-29T00:00:00.000Z', cred: 'jwt', actorId: 'u1', path: '/v1/intent', status: 200, latencyMs: 10 }) + '\n');
    fs.writeFileSync(health, [
      JSON.stringify({ at: '2026-10-29T00:00:00.000Z', providers: { commandcode: { ok: 1, fail: 0 } } }),
      JSON.stringify({ at: '2026-10-29T00:05:00.000Z', providers: { commandcode: { ok: 2, fail: 3, lastReason: 'rate_limit', disabled: false } } }),
    ].join('\n') + '\n');

    const out = JSON.parse(execFileSync(process.execPath, [
      path.join(__dirname, '../scripts/collect-metrics.js'), access, path.join(dir, 'none.jsonl'), health,
    ], { encoding: 'utf8' }));
    assert.ok(out.providerHealth, '须带 providerHealth 字段');
    assert.strictEqual(out.providerHealth.at, '2026-10-29T00:05:00.000Z', '取最新一条快照');
    assert.strictEqual(out.providerHealth.providers.commandcode.fail, 3);
    assert.strictEqual(out.providerHealth.providers.commandcode.lastReason, 'rate_limit');

    // 无健康度文件时不影响其他字段
    const out2 = JSON.parse(execFileSync(process.execPath, [
      path.join(__dirname, '../scripts/collect-metrics.js'), access, path.join(dir, 'none.jsonl'),
    ], { encoding: 'utf8' }));
    assert.strictEqual(out2.providerHealth, undefined, '无健康度文件时不应有该字段');
    assert.strictEqual(out2.days['2026-10-29'].intents, 1, '其他口径不受影响');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('池内模型零产出检测（t000051）：日聚合直接列出近 7 天零产出且失败的模型', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { execFileSync } = require('node:child_process');
  const { buildModelHealth } = require('../scripts/collect-metrics.js');

  // 纯函数口径：零产出 + 失败才进清单；有产出/窗口外不进
  const now = Date.parse('2026-11-05T00:00:00.000Z');
  const rows = [
    { at: '2026-11-04T06:00:00.000Z', gen: { 'commandcode/beam:free': 4 }, failures: { 'commandcode/laguna-s-2.1-free': 'HTTP 404: not_found' } },
    { at: '2026-11-03T06:00:00.000Z', gen: { 'commandcode/beam:free': 2 }, failures: { 'commandcode/laguna-s-2.1-free': 'HTTP 404: not_found', 'openrouter/dots:free': 'timeout' } },
    { at: '2026-10-20T06:00:00.000Z', gen: {}, failures: { 'old/model': 'HTTP 404' } }, // 窗口外
  ];
  const mh = buildModelHealth(rows, { now });
  assert.deepStrictEqual(mh.producedZero.map(x => x.model), ['commandcode/laguna-s-2.1-free', 'openrouter/dots:free']);
  assert.strictEqual(mh.producedZero[0].failRuns, 2, '失败轮次可读');
  assert.strictEqual(mh.producedZero[0].failDays, 2, '失败天数可读');
  assert.match(mh.producedZero[0].lastError, /404/, '保留最近错误原文');

  // CLI 接线：sim.log 作为第 5 参数并入快照；坏行（半行截断）跳过不炸
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-sim-'));
  try {
    const access = path.join(dir, 'access.jsonl');
    const sim = path.join(dir, 'sim.log');
    fs.writeFileSync(access, JSON.stringify({ at: new Date().toISOString(), cred: 'jwt', actorId: 'u1', path: '/v1/intent', status: 200, latencyMs: 10 }) + '\n');
    fs.writeFileSync(sim, [
      JSON.stringify({ at: new Date().toISOString(), gen: {}, failures: { 'commandcode/laguna-s-2.1-free': 'HTTP 404: not_found' } }),
      '{"at":"truncated-line',
    ].join('\n') + '\n');
    const out = JSON.parse(execFileSync(process.execPath, [
      path.join(__dirname, '../scripts/collect-metrics.js'), access,
      path.join(dir, 'none.jsonl'), path.join(dir, 'none.jsonl'), sim,
    ], { encoding: 'utf8' }));
    assert.strictEqual(out.modelHealth.windowDays, 7);
    assert.deepStrictEqual(out.modelHealth.producedZero.map(x => x.model), ['commandcode/laguna-s-2.1-free']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('池内模型「中途死透」检测（t000064）：尾部连续失败零产出即列可疑，不等整窗归零', () => {
  const { buildModelHealth } = require('../scripts/collect-metrics.js');

  // 复刻 2026-12-02 生产实况：coarena/gpt-6-luna 12-01 断供（早前有产出，整窗 produced>0），
  // 而 sensenova 三模型是限流族（仍偶有产出，尾部只有 1~2 轮失败零产出）。
  const now = Date.parse('2026-12-02T06:00:00.000Z');
  const rows = [];
  const row = (at, gen, failures) => rows.push({ at, gen, failures });
  // 11-30：luna 正常出货
  row('2026-11-30T06:00:00.000Z', { 'coarena/gpt-6-luna': 4 }, {});
  // 12-01 起：luna 连续 4 轮失败零产出（地域封锁 400）
  for (const at of ['2026-12-01T04:00:00.000Z', '2026-12-01T08:00:00.000Z', '2026-12-01T12:00:00.000Z', '2026-12-02T00:00:00.000Z']) {
    row(at, {}, { 'coarena/gpt-6-luna': 'HTTP 400: model_region_restricted' });
  }
  // sensenova 限流族：每轮都有产出，只是偶发失败 ⇒ 尾部不构成连续失败
  row('2026-12-01T04:00:00.000Z', { 'sensenova/kimi-k3': 2 }, {});
  row('2026-12-01T08:00:00.000Z', { 'sensenova/kimi-k3': 2 }, {});
  row('2026-12-01T12:00:00.000Z', {}, { 'sensenova/kimi-k3': 'HTTP 429' });
  row('2026-12-02T00:00:00.000Z', { 'sensenova/kimi-k3': 3 }, {});

  const mh = buildModelHealth(rows, { now });
  // 关键：luna 整窗 produced>0 ⇒ 旧口径 producedZero 看不见它
  assert.deepStrictEqual(mh.producedZero.map(x => x.model), [], '整窗有产出 ⇒ 不进 producedZero');
  // 新口径：尾部连续 4 轮失败零产出 ⇒ 必须被列出
  assert.ok(mh.tailStreak.some(x => x.model === 'coarena/gpt-6-luna'), '尾部连续失败零产出须进 tailStreak');
  const luna = mh.tailStreak.find(x => x.model === 'coarena/gpt-6-luna');
  assert.strictEqual(luna.streak, 4, '连续轮次可读');
  assert.match(luna.lastError, /region_restricted/, '保留最近错误原文');
  assert.strictEqual(luna.lastProducedAt, '2026-11-30T06:00:00.000Z', '最近一次产出时间可读');
  // 反例：限流族尾部不构成连续失败零产出 ⇒ 不得误报
  assert.ok(!mh.tailStreak.some(x => x.model === 'sensenova/kimi-k3'), 'flaky 但仍在出货的模型不得误报');

  // ★★限流族连续失败也能达阈值但**不得判死**（现网校准：sensenova/deepseek-flash 尾部连败 5 轮全 429，
  //   属 p000067 限流噪音、仍偶有产出）⇒ 尾部错误必须全是硬失败（4xx 且非 429）。
  const rateLimited = buildModelHealth([
    { at: '2026-12-01T20:00:00.000Z', gen: { 'sensenova/deepseek-flash': 2 }, failures: {} },
    { at: '2026-12-02T00:00:00.000Z', gen: {}, failures: { 'sensenova/deepseek-flash': 'HTTP 429: tpm' } },
    { at: '2026-12-02T04:00:00.000Z', gen: {}, failures: { 'sensenova/deepseek-flash': 'HTTP 429: tpm' } },
    { at: '2026-12-02T06:00:00.000Z', gen: {}, failures: { 'sensenova/deepseek-flash': 'HTTP 429: tpm' } },
  ], { now });
  assert.deepStrictEqual(rateLimited.tailStreak.map(x => x.model), [], '限流族（429）连续失败不得判死');

  // 超时/内容层形态同样不判死（p000077 空壳 / p000078 推理预算问题）
  const transient = buildModelHealth([
    { at: '2026-12-01T20:00:00.000Z', gen: {}, failures: { 'x/timeout': 'timeout' } },
    { at: '2026-12-02T00:00:00.000Z', gen: {}, failures: { 'x/timeout': 'timeout' } },
    { at: '2026-12-02T04:00:00.000Z', gen: {}, failures: { 'x/timeout': 'timeout' } },
  ], { now });
  assert.deepStrictEqual(transient.tailStreak.map(x => x.model), [], '超时形态不得判死');
  const emptyShell = buildModelHealth([
    { at: '2026-12-01T20:00:00.000Z', gen: {}, failures: { 'x/shell': 'empty_content' } },
    { at: '2026-12-02T00:00:00.000Z', gen: {}, failures: { 'x/shell': 'empty_content' } },
    { at: '2026-12-02T04:00:00.000Z', gen: {}, failures: { 'x/shell': 'empty_content' } },
  ], { now });
  assert.deepStrictEqual(emptyShell.tailStreak.map(x => x.model), [], '空壳/内容层形态不得判死（p000078 属推理预算问题）');

  // 5xx 上游临时不可用也不判死（可自愈）
  const server5xx = buildModelHealth([
    { at: '2026-12-01T20:00:00.000Z', gen: {}, failures: { 'x/5xx': 'HTTP 503: upstream' } },
    { at: '2026-12-02T00:00:00.000Z', gen: {}, failures: { 'x/5xx': 'HTTP 503: upstream' } },
    { at: '2026-12-02T04:00:00.000Z', gen: {}, failures: { 'x/5xx': 'HTTP 503: upstream' } },
  ], { now });
  assert.deepStrictEqual(server5xx.tailStreak.map(x => x.model), [], '5xx 不得判死（可自愈）');

  // 真断供（4xx 硬拒绝）必须报出
  const hardDead = buildModelHealth([
    { at: '2026-12-01T20:00:00.000Z', gen: {}, failures: { 'x/dead': 'HTTP 404: not_found' } },
    { at: '2026-12-02T00:00:00.000Z', gen: {}, failures: { 'x/dead': 'HTTP 404: not_found' } },
    { at: '2026-12-02T04:00:00.000Z', gen: {}, failures: { 'x/dead': 'HTTP 404: not_found' } },
  ], { now });
  assert.deepStrictEqual(hardDead.tailStreak.map(x => x.model), ['x/dead'], '4xx 硬拒绝须判死');
  assert.strictEqual(hardDead.tailStreak[0].hardFailures, 3, '硬失败轮次可读');

  // 阈值可配，且默认 ≥3 轮；连续 2 轮不进清单
  const short = buildModelHealth([
    { at: '2026-12-02T00:00:00.000Z', gen: {}, failures: { 'x/m': 'HTTP 400' } },
    { at: '2026-12-01T12:00:00.000Z', gen: {}, failures: { 'x/m': 'HTTP 400' } },
  ], { now });
  assert.deepStrictEqual(short.tailStreak.map(x => x.model), [], '连续 2 轮低于阈值 3，不得进清单');
  assert.strictEqual(short.tailStreakMin, 3, '默认阈值须为 3 轮');
  const loose = buildModelHealth([
    { at: '2026-12-02T00:00:00.000Z', gen: {}, failures: { 'x/m': 'HTTP 400' } },
    { at: '2026-12-01T12:00:00.000Z', gen: {}, failures: { 'x/m': 'HTTP 400' } },
  ], { now, tailStreakMin: 2 });
  assert.deepStrictEqual(loose.tailStreak.map(x => x.model), ['x/m'], '阈值下调后须进清单');
});

test('「已摘除」与「死透」分离（t000073）：主动摘除的模型单列 retired，不进两清单', () => {
  const { buildModelHealth } = require('../scripts/collect-metrics.js');

  // 复刻 2026-12-16 生产实况：modelscope/ZhipuAI/GLM-5.2 于 12-16 被主动摘除（t000072），
  // 摘除前它连续硬失败（HTTP 400 has no provider supported）。
  // 旧口径：从「最后出现的轮次」往回数 ⇒ 摘除后计数冻结，仍天天报 tailStreak（streak 冻结在 12），
  // 与「上游断供」在数据上完全同形 ⇒ 每日误报。
  const now = Date.parse('2026-12-19T06:00:00.000Z');
  const rows = [];
  const at = (d, h) => `2026-12-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`;
  // 12-14 ~ 12-16 凌晨：GLM-5.2 每轮都在被调用且连续硬失败（真实死模型形态）
  for (const [d, h] of [[14, 0], [14, 6], [14, 12], [15, 0], [15, 6], [16, 0]]) {
    rows.push({ at: at(d, h), gen: {}, failures: { 'modelscope/ZhipuAI/GLM-5.2': 'HTTP 400: has no provider supported' } });
  }
  // 12-16 摘除之后：GLM-5.2 不再出现；同池另有一个健康模型每轮都在（证明并非 sim 停摆）
  for (const [d, h] of [[16, 6], [16, 12], [17, 0], [17, 6], [17, 12], [18, 0]]) {
    rows.push({ at: at(d, h), gen: { 'opendesign/deepseek-v4.1-flash-eco': 4 }, failures: {} });
  }
  const mh = buildModelHealth(rows, { now });

  assert.deepStrictEqual(mh.tailStreak.map(x => x.model), [], '已摘除模型不得留在 tailStreak（摘除后计数会冻结）');
  assert.deepStrictEqual(mh.producedZero.map(x => x.model), [], '已摘除模型不得留在 producedZero');
  assert.ok(mh.retired.some(x => x.model === 'modelscope/ZhipuAI/GLM-5.2'), '已摘除模型须单列 retired（不静默丢弃）');
  const retired = mh.retired.find(x => x.model === 'modelscope/ZhipuAI/GLM-5.2');
  assert.match(retired.lastError, /no provider supported/, 'retired 保留最近错误原文');
  assert.strictEqual(retired.roundsSinceLastSeen, 6, '距最后一次出现的轮次可读');
  assert.strictEqual(mh.retireAfterRounds, 3, '退役宽限轮次可读');

  // ★★反向回归：仍被调用、仍在硬失败的模型**必须**照旧报出（不能被「退役」判据吞掉）
  const stillCalled = buildModelHealth([
    { at: '2026-12-19T00:00:00.000Z', gen: {}, failures: { 'x/dead': 'HTTP 404: not_found' } },
    { at: '2026-12-19T02:00:00.000Z', gen: {}, failures: { 'x/dead': 'HTTP 404: not_found' } },
    { at: '2026-12-19T04:00:00.000Z', gen: {}, failures: { 'x/dead': 'HTTP 404: not_found' } },
  ], { now });
  assert.deepStrictEqual(stillCalled.tailStreak.map(x => x.model), ['x/dead'], '仍在调用且硬失败的模型须照旧判死');
  assert.deepStrictEqual(stillCalled.retired.map(x => x.model), [], '仍在调用的模型不得被判退役');

  // 宽限：缺席不足 K 轮不算退役（防单轮抖动误判）
  const grace = buildModelHealth([
    { at: '2026-12-18T00:00:00.000Z', gen: {}, failures: { 'x/gone': 'HTTP 404: not_found' } },
    { at: '2026-12-18T06:00:00.000Z', gen: {}, failures: { 'x/gone': 'HTTP 404: not_found' } },
    { at: '2026-12-18T12:00:00.000Z', gen: {}, failures: { 'x/gone': 'HTTP 404: not_found' } },
    { at: '2026-12-19T00:00:00.000Z', gen: { 'x/live': 2 }, failures: {} },
  ], { now });
  assert.deepStrictEqual(grace.retired.map(x => x.model), [], '缺席不足 K 轮不得判退役（宽限生效）');
  assert.deepStrictEqual(grace.tailStreak.map(x => x.model), ['x/gone'], '宽限期内仍照旧判死');
});
