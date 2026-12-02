// 影子运行指标聚合器：访问日志 + 审计链 → 日/窗口聚合快照（v1.0.0-rc 校准数据源）
// 口径：intents/authFailures/serverErrors 均只计**携带凭证**的请求；无凭证请求（公网探测/扫描）
//       单列 unauthenticatedRequests，不进健康基线。历史行无 cred 字段时以 actorId 有无近似。
// 用法：node collect-metrics.js <access.jsonl> [audit.jsonl] [provider-health.jsonl] [sim.log]
// 输出：JSON（stdout 可重定向）；口径对齐 docs/指标口径.md + AI评测策略 §3

'use strict';

const fs = require('node:fs');

const pct = (arr, p) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
};

/** 聚合核心（纯函数，可测试）：访问行 + 审计行 → 快照对象
 *  - accessRows: 访问日志行（已 JSON.parse 的对象数组）
 *  - auditRows:  审计链行（已 JSON.parse 的对象数组）或 null（无审计文件时）
 */
function buildSnapshot(accessRows, auditRows) {
  const byDay = new Map();
  for (const r of accessRows) {
    const day = (r.at || '').slice(0, 10);
    if (!day) continue;
    const d = byDay.get(day) || {
      requests: 0, intents: 0, queries: 0, needReview: 0, degraded: 0,
      authFailures: 0, errors: 0, unauthenticated: 0,
      latencyMs: [], actors: new Set(),
      approvalsCreated: 0,
      // 降级原因分类计数（t000045）：凭据/限流/超时/内容不可解析——巡检据此判该轮换 Key 还是该退避
      degradeReasons: {},
    };
    // cred 缺失的历史行：以 actorId 有无近似——401/扫描行无 actorId，认证后的 4xx/5xx 有
    const hadCred = r.cred ? r.cred !== 'none' : !!r.actorId;
    d.requests += 1;
    if (!hadCred) d.unauthenticated += 1;
    if (hadCred && r.path === '/v1/intent' && r.status === 200) d.intents += 1;
    if (r.kind === 'query') d.queries += 1;
    if (r.approvalId || r.hasApproval) d.approvalsCreated += 1;
    if (r.degraded === true) {
      d.degraded += 1;
      if (typeof r.degradeReason === 'string' && r.degradeReason) {
        d.degradeReasons[r.degradeReason] = (d.degradeReasons[r.degradeReason] || 0) + 1;
      }
    }
    if (r.status === 401 && hadCred) d.authFailures += 1;
    if (r.status >= 500 && hadCred) d.errors += 1;
    if (typeof r.latencyMs === 'number') d.latencyMs.push(r.latencyMs);
    if (r.actorId) d.actors.add(r.actorId);
    byDay.set(day, d);
  }

  const out = { generatedAt: new Date().toISOString(), days: {} };
  for (const [day, d] of [...byDay.entries()].sort()) {
    out.days[day] = {
      requests: d.requests,
      intents: d.intents,
      queries: d.queries,
      approvalsCreated: d.approvalsCreated,
      degradedIntents: d.degraded,
      degradeRate: d.intents ? +(d.degraded / d.intents).toFixed(4) : null,
      // 降级原因分布（t000045）：凭据→轮换 Key；限流→退避；超时→调 timeoutMs；内容→换模型
      degradeReasons: d.degradeReasons,
      authFailures: d.authFailures,
      unauthenticatedRequests: d.unauthenticated,
      serverErrors: d.errors,
      activeActors: d.actors.size,
      latencyMs: {
        p50: pct(d.latencyMs, 0.5),
        p95: pct(d.latencyMs, 0.95),
        p99: pct(d.latencyMs, 0.99),
        max: d.latencyMs.length ? Math.max(...d.latencyMs) : null,
      },
    };
  }

  // 审计链补充：审批决定/执行终态计数（2026-08-27：执行终态审计已落地——exec.complete/success、
  // exec.fail/failed 由 M4 completeJob/failJob 写入，此处按 intent=execute+result 计数）
  if (auditRows) {
    const decisions = { approved: 0, rejected: 0 };
    let jobCompleted = 0, jobFailed = 0, paramsIncomplete = 0, targetUnresolved = 0;
    for (const l of auditRows) {
      const e = l.entry || {};
      if (e.from === 'ui' && e.action && e.action.intent === 'approve') {
        if (e.result === 'approved') decisions.approved += 1;
        if (e.result === 'rejected') decisions.rejected += 1;
      }
      if (e.action && e.action.intent === 'execute' && e.result === 'success') jobCompleted += 1;
      if (e.action && e.action.intent === 'execute' && e.result === 'failed') {
        // 口径拆分（2026-08-30）：missing_param:* 属"参数不完整（澄清未完成）"、target_not_resolved 属"目标解析失败"，
        // 均非真实执行失败——单列，避免污染执行成功率（此前 missing_param 占失败 81%，致成功率失真）。
        const reason = (e.links && e.links.reason) || '';
        if (reason.startsWith('missing_param:')) paramsIncomplete += 1;
        else if (reason === 'target_not_resolved') targetUnresolved += 1;
        else jobFailed += 1;
      }
    }
    const execTotal = jobCompleted + jobFailed + paramsIncomplete + targetUnresolved;
    out.audit = {
      approvalDecisions: decisions,
      executionsCompleted: jobCompleted,
      executionsFailed: jobFailed,        // 仅真实执行失败（execution_failed 等）——2026-08-30 起口径变更，此前含 missing_param/target_not_resolved
      paramsIncomplete,                    // missing_param:*（参数不完整，澄清未完成，非执行失败）
      targetUnresolved,                    // target_not_resolved（目标解析失败）
      // 双口径成功率：executionSuccessRate 全量含参数缺失；effectiveSuccessRate 仅真执行失败（阈值校准用后者）
      executionSuccessRate: execTotal ? +(jobCompleted / execTotal).toFixed(4) : null,
      effectiveSuccessRate: (jobCompleted + jobFailed) ? +(jobCompleted / (jobCompleted + jobFailed)).toFixed(4) : null,
    };
  }

  return out;
}

/** 池内模型健康度（t000051）：sim.log 每行 summary 的 gen/failures 两个 map（键 'provider/model'）
 *  → 近 N 天「零产出且失败」清单。provider-health.jsonl 只到供应商粒度（run-ingress 按 p.id 记账），
 *  团队集里某个模型恒 404 零产出在日聚合里结构性不可见（p000056 那类，连续两班靠人工逐名核对）。
 *  判据按 p000056「是否出现过产出」而非失败计数；failRuns 只作持续性参考。
 *
 * ★t000064 补「尾部连续失败零产出」判据：producedZero 是**整窗**口径（窗口内 produced 必须为 0），
 *  对「窗口中途死掉但早前有产出」的模型**结构性不可见**——2026-12-01 断供的 coarena/gpt-6-luna
 *  与 gemini-3-8-flash 正属此类（12-01 死、11-30 还在出货 ⇒ 整窗 produced>0 ⇒ 不进清单），
 *  这正是连续两班靠人工逐名核对 sim.log 的根因。
 *  补的判据：按轮次看**尾部连续**「该轮失败且零产出」的轮次数（tailFailZeroProdStreak）。
 *  阈值取 ≥3 轮，且**尾部错误必须全是硬失败**（见下）。
 *
 * ★★「连续失败」本身不足以判死（t000064 校准，现网数据实测得出）：sensenova/deepseek-flash 这类
 *  **限流族**尾部也能连败 5 轮（全是 HTTP 429），但它仍偶有产出、属「限流噪音」按 p000067 不立案；
 *  而真断供的模型尾部是**同一种硬错误**且从不产出。⇒ 追加第二个条件：尾部连续段的错误
 *  **必须全是硬失败**（HTTP 4xx / 5xx / 上游明确拒绝），出现 429 / timeout / 内容层形态即**不判死**。
 *  现网校准数据（尾部段错误类型分布）：
 *   - 真断供（尾部全同一种硬错误）：sensenova/glm-5.2 117 轮全 400、apinex 三模型 21 轮全 402、
 *     openrouter 下架族 20~61 轮全 404、coarena 两模型 13 轮全 400、opencode 31 轮全 403。
 *   - 仍活着（尾部混形态）：sensenova/deepseek-flash 5 轮全 429、openrouter/flint 3 轮混 timeout+内容层。
 *  两个清单互不替代：producedZero 管「整窗没活过」，tailStreak 管「中途死透」，并集才是完整视图。
 */
function buildModelHealth(simRows, { now = Date.now(), windowDays = 7, tailStreakMin = 3 } = {}) {
  const cutoff = now - windowDays * 86400e3;
  const byModel = new Map();
  const ensure = (model) => {
    let m = byModel.get(model);
    if (!m) {
      m = { produced: 0, failRuns: 0, failDays: new Set(), lastError: null, lastFailedAt: null, tail: [] };
      byModel.set(model, m);
    }
    return m;
  };
  for (const r of simRows) {
    const t = Date.parse(r && r.at);
    if (!Number.isFinite(t) || t < cutoff) continue;
    for (const [model, n] of Object.entries(r.gen || {})) ensure(model).produced += n;
    for (const [model, err] of Object.entries(r.failures || {})) {
      const m = ensure(model);
      m.failRuns += 1;
      m.failDays.add(r.at.slice(0, 10));
      m.lastError = err;
      m.lastFailedAt = r.at;
    }
    // 尾部序列：每轮对每个「出现过」的模型记一次产出/失败标记（供尾部连续判据用）。
    const seen = new Set([...Object.keys(r.gen || {}), ...Object.keys(r.failures || {})]);
    for (const model of seen) {
      const m = ensure(model);
      m.tail.push({
        at: r.at,
        produced: Object.prototype.hasOwnProperty.call(r.gen || {}, model),
        failed: Object.prototype.hasOwnProperty.call(r.failures || {}, model),
        error: (r.failures || {})[model] || null,
      });
    }
  }
  const producedZero = [...byModel.entries()]
    .filter(([, m]) => m.produced === 0 && m.failRuns > 0)
    .map(([model, m]) => ({
      model,
      failRuns: m.failRuns,
      failDays: m.failDays.size,
      lastError: m.lastError,
      lastFailedAt: m.lastFailedAt,
    }))
    .sort((a, b) => b.failRuns - a.failRuns);

  // 尾部连续「失败且零产出」轮次数：从最新一轮往回数，遇「该轮有产出」或「该轮未失败」即停。
  // ★★并追加「尾部全是硬失败」条件：限流族（429）/超时/内容层形态不判死（见文件头注释的校准数据）。
  const tailStreak = [...byModel.entries()]
    .map(([model, m]) => {
      let streak = 0;
      const errs = [];
      for (let i = m.tail.length - 1; i >= 0; i -= 1) {
        const e = m.tail[i];
        if (e.failed && !e.produced) { streak += 1; errs.push(e.error); }
        else break;
      }
      const hardAll = errs.length > 0 && errs.every((x) => isHardFailure(x));
      return {
        model,
        streak,
        hardFailures: hardAll ? streak : 0,
        lastProducedAt: lastProducedAt(m),
        lastError: m.lastError,
        lastFailedAt: m.lastFailedAt,
      };
    })
    .filter((x) => x.streak >= tailStreakMin && x.hardFailures >= tailStreakMin)
    .sort((a, b) => b.streak - a.streak);

  return { windowDays, producedZero, tailStreak, tailStreakMin };
}

/** 硬失败判定：上游**明确拒绝**该模型（HTTP 4xx 且非 429）⇒ 判死候选。
 *  排除项（都是瞬时噪音，不判死）：
 *   - HTTP 429 限流（p000067：撞限流窗口不是模型慢/不可用；限流族仍偶有产出）；
 *   - HTTP 5xx 上游临时不可用（可自愈）；
 *   - timeout / exception 网络抖动；
 *   - 内容层形态（content_* / body_no_choice / empty_content：p000077 与 p000078
 *     的空壳/坏内容，属推理预算或模型产出问题，不是模型不可用）。
 *  校准依据见文件头注释的现网尾部错误类型分布。 */
function isHardFailure(err) {
  const s = String(err == null ? '' : err);
  const m = /^HTTP\s+(\d{3})/.exec(s);
  if (!m) return false;               // 非 HTTP 形态（timeout/exception/content_*）⇒ 不判死
  const code = Number(m[1]);
  if (code === 429) return false;     // 限流 ⇒ 不判死
  return code >= 400 && code < 500;   // 4xx（429 已排除）⇒ 上游明确拒绝 ⇒ 判死候选
}

/** 该模型最近一次有产出的轮次时间（无则 null） */
function lastProducedAt(m) {
  for (let i = m.tail.length - 1; i >= 0; i -= 1) {
    if (m.tail[i].produced) return m.tail[i].at;
  }
  return null;
}

function main() {
  const accessFile = process.argv[2];
  const auditFile = process.argv[3] || null;
  const healthFile = process.argv[4] || null;
  const simFile = process.argv[5] || null;
  if (!accessFile || !fs.existsSync(accessFile)) {
    console.error('用法: node collect-metrics.js <access.jsonl> [audit.jsonl] [provider-health.jsonl] [sim.log]');
    process.exit(1);
  }
  const accessRows = fs.readFileSync(accessFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const auditRows = (auditFile && fs.existsSync(auditFile))
    ? fs.readFileSync(auditFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
    : null;
  const snap = buildSnapshot(accessRows, auditRows);
  // 供应商健康度（t000045 ④）：取 provider-health.jsonl 最新一条快照——巡检据此直接看
  // 「哪家在限流/凭据失效」，不必等降级发生才发现。
  if (healthFile && fs.existsSync(healthFile)) {
    const lines = fs.readFileSync(healthFile, 'utf8').trim().split('\n').filter(Boolean);
    if (lines.length) {
      try {
        const last = JSON.parse(lines[lines.length - 1]);
        snap.providerHealth = { at: last.at, providers: last.providers };
      } catch (e) {
        snap.providerHealth = { at: null, providers: null, reason: 'parse_failed' };
      }
    }
  }
  // 池内模型零产出清单（t000051）：sim.log 每行是 simulate-traffic 的 summary（gen/failures 两个 map）。
  // 坏行跳过——日志尾被半行截断不应让整个日聚合失败。
  if (simFile && fs.existsSync(simFile)) {
    const simRows = fs.readFileSync(simFile, 'utf8').trim().split('\n').filter(Boolean).flatMap((l) => {
      try { return [JSON.parse(l)]; } catch (e) { return []; }
    });
    snap.modelHealth = buildModelHealth(simRows);
  }
  console.log(JSON.stringify(snap, null, 1));
}

module.exports = { buildSnapshot, buildModelHealth };
if (require.main === module) main();
