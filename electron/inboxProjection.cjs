'use strict';

// Only this projection crosses the project boundary. Goal settlement excerpts
// are redacted and bounded. Never transfer the conversation or raw journal rows.
const {createHash} = require('node:crypto');
const { redact } = require('./redaction.cjs');
const { validId } = require('./projectHistory.cjs');
const { project } = require('./projectMemory.cjs');
const { stored } = require('./goalTaskPriority.cjs');
const { evaluate } = require('./goalBudget.cjs');
const { contract } = require('./goalExecution.cjs');
const { fingerprint, freshness, coverage } = require('./inboxEvidence.cjs');
const { safePath } = require('./executionTimeline.cjs');

const list = value => Array.isArray(value) ? value : [];
const id = value => validId(value) ? value : null;
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
const text = (value, length = 180) => {
  if (typeof value !== 'string') return '';
  const line = redact(value).replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
  return line.length > length ? line.slice(0, length) + '…' : line;
};
const status = (value, options) => options.includes(value) ? value : 'unknown';

// Checkpoints distinguish explicit replies from automatic grants, and
// correlate tool calls even when their result is also logged in the journal.
function activity(rows, external) {
  const pending = new Map(), settled = new Map(), intents = new Map();
  let previous = '', streak = 0, repeated = 0;
  for (const row of rows) {
    if (row.type === 'wait_start' && row.waitId) pending.set(row.waitId, row.kind);
    if (row.type === 'wait_settle' && pending.delete(row.waitId) &&
        ['approved','denied','answered'].includes(row.outcome)) settled.set(row.waitId,time(row.ts));
    if (row.type === 'tool_intent' && row.callId) intents.set(row.callId, row);
    if (row.type !== 'tool_commit') continue;
    const start = intents.get(row.callId);
    intents.delete(row.callId);
    const signature = start?.argsDigest && row.resultDigest && start.tool === row.tool &&
      !['ask_user','delegate_task','delegate_tasks','ui_control'].includes(row.tool)
      ? JSON.stringify([row.tool, start.argsDigest, row.resultDigest, row.ok]) : '';
    streak = signature && previous === signature ? streak + 1 : signature ? 1 : 0;
    previous = signature;
    if (streak >= 3) repeated = Math.max(repeated, streak);
  }
  // A backend may also emit a resolved event for an automatic policy
  // decision. Count only paired requests. Never double count WAITING_USER.
  const answers = [];
  for (const row of external) {
    const kind = row.type === 'backend_input' ? 'question' : 'approval';
    const token = row.authorizationId || row.inputRequestId;
    const key = token ? kind + '/' + token : kind;
    if (row.phase === 'requested' || row.status === 'pending') pending.set(key, kind);
    else if (['resolved','denied'].includes(row.phase) || typeof row.accepted === 'boolean') {
      const matching = [...pending.keys()].filter(k => k === kind || String(k).startsWith(kind + '/'));
      const target = !token && matching.length === 1 ? matching[0] : key;
      if (pending.delete(target)) answers.push(time(row.ts));
    }
  }
  return {
    interventions: settled.size + answers.length, repeated,
    responseDates:[...settled.values(),...answers].filter(Boolean),
    waiting: pending.size ? [...pending.values()].includes('question') ? 'question' : 'approval' : null,
  };
}

function events(raw, runId, gap) {
  const rows = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { gap(); continue; }
    if (row?.runId !== runId) throw Error('运行归属无效');
    rows.push(row);
  }
  return rows;
}

function runRecord(runId, summary, raw, checkpoints) {
  let partial = false;
  const gap = () => { partial = true; };
  // A reused ID is not evidence that the saved result and the new journal
  // belong together. Later append-only events (e.g. rollback) are valid.
  const changed = !!(summary && raw &&
    createHash('sha256').update(raw.slice(0, summary.sourceLength ?? raw.length)).digest('hex') !== summary.digest);
  const rows = raw && !changed ? events(raw, runId, gap) : [];
  const start = rows.find(r => r.type === 'run_start');
  if (start?.runKind === 'goal_verification') return null; // Already in the goal's evidence.
  const reverse = [...rows].reverse();
  const last = type => reverse.find(r => r.type === type);
  const finish = last('run_finish');
  const record = summary || project(raw || '', runId);
  const superseded = !!last('run_retry_started');
  const rolledBack = rows.some(r => r.type === 'rollback_applied' && list(r.applied).length);
  const recovered = !!last('run_recovered');
  const checks = checkpoints && raw && !changed ? events(checkpoints, runId, gap) : [];
  const tracked = activity(checks,
    rows.filter(r => r.type === 'backend_approval' || r.type === 'backend_input'));
  const terminal = record.finishedAt || finish;
  let state = record.state;
  if (superseded) state = 'SUPERSEDED';
  else if (!terminal) state = recovered ? 'INTERRUPTED' : 'UNFINISHED';
  else if (state === 'unknown') {
    if (finish?.status === 'completed') state = 'COMPLETED';
    if (finish?.status === 'cancelled') state = 'CANCELLED';
    if (['error','failed'].includes(finish?.status)) state = 'FAILED';
  }
  const report = value => value ? {
    status:value.status, checks:value.checks.length,
    failed:value.checks.filter(c => c.status === 'failed' || c.status === 'timed_out').length,
  } : null;
  const failed = record.calls.filter(c => c.status === 'failed' || c.status === 'conflict');
  const lastCall = failed[failed.length-1] || record.calls[record.calls.length-1];
  return {
    runId, goalId:record.goalId, taskId:record.taskId, backend:record.backend, state, rolledBack,
    startedAt:time(start?.ts), updatedAt:Math.max(time(rows[rows.length-1]?.ts), time(record.finishedAt), time(checks[checks.length-1]?.ts)),
    partial:partial || !raw || changed || record.partial || record.snapshot === 'partial',
    sourceChanged:changed, callCount:record.calls.length, failedCalls:failed.length,
    activity:lastCall ? {kind:lastCall.kind, status:lastCall.status, path:lastCall.path || null, name:lastCall.name} : null,
    files:record.files.slice(0, 8).map(f => ({path:f.path, kind:f.kind})), fileCount:record.files.length,
    verification:report(record.verification), acceptance:report(record.acceptance),
    inputProof:record.acceptance?.verified ? record.acceptance.inputProof : null,
    ...tracked, waiting:state === 'UNFINISHED' ? tracked.waiting : null,
  };
}

async function goalRecords(raw,root) {
  const data = JSON.parse(raw);
  if (data?.version !== 1 || !Array.isArray(data.goals) || !Array.isArray(data.decisions) ||
      !Array.isArray(data.settlements) || !Array.isArray(data.admissions)) throw Error('无效目标记录');
  const needsProof = data.goals.some(g => g?.status !== 'archived' && list(g?.evidence).some(e => e?.status === 'passed'));
  const snapshot = needsProof ? await fingerprint(root) : {complete:false,hash:''};
  const goals = [];
  let partial = false, remaining = 500;
  for (const goal of data.goals) {
    if (goal?.status === 'archived') continue;
    if (!id(goal?.id) || !Array.isArray(goal.tasks) || !Array.isArray(goal.criteria)) { partial = true; continue; }
    if (remaining <= 0) { partial = true; break; }
    const items = goal.tasks.slice(0, remaining).filter(t => id(t?.id));
    if (items.length !== goal.tasks.length) partial = true;
    remaining -= Math.max(1, items.length);
    const decisions = data.decisions.filter(d => d?.goalId === goal.id && id(d.id));
    const budget = goal.budget || {};
    const current = contract(goal);
    const criteria = new Map(goal.criteria.map(c => [c.id, c]));
    const criterionTitle = key => text(criteria.get(key)?.text) || '已移除的条件';
    const evidence = list(goal.evidence).map(e => ({...e, current:freshness(goal,e,snapshot)}));
    const proof = entry => ({
      runId:id(entry.runId), checkedAt:time(entry.checkedAt),
      criterion:entry.criterionId ? criterionTitle(entry.criterionId) : '阶段校验', current:entry.current,
      status:entry.invalidatedAt || entry.goalContract && entry.goalContract !== current ||
        entry.criterionId && criteria.get(entry.criterionId)?.revision !== entry.criterionRevision ? 'stale' :
        entry.status === 'passed' && !entry.scanComplete ? 'unknown' : status(entry.status, ['passed','failed','not_run']),
    });
    const execution = goal.execution;
    const unresolved = decisions.filter(d => d.status === 'open');
    const reviewed = [
      ...decisions.filter(d=>d.status==='resolved').map(d=>time(d.resolvedAt)),
      ...list(data.decisionHistory).filter(d=>d.goalId===goal.id).map(d=>time(d.resolvedAt)),
      ...items.flatMap(t=>list(t.runReviews).filter(r=>r.reviewedBy==='user').map(r=>time(r.reviewedAt))),
    ].filter(Boolean);
    const today = new Date().toDateString();
    if (unresolved.length > 100) partial = true;
    goals.push({
      id:goal.id, title:text(goal.title), updatedAt:time(goal.updatedAt),
      status:status(goal.status, ['active','paused','stopped','completed']),
      budget:{...evaluate(budget), maxTokens:Number.isFinite(budget.maxTokens) ? budget.maxTokens : null,
        maxCostUsd:Number.isFinite(budget.maxCostUsd) ? budget.maxCostUsd : null,
        tokenUnknown:budget.tokenUnknown === true, costUnknown:budget.costUnknown === true},
      execution:execution && id(execution.id) ? { id:execution.id, currentTaskId:id(execution.currentTaskId),
        status:status(execution.status, ['active','blocked','waiting','stopped','completed']),
        reason:text(execution.reason), actionRequired:execution.actionRequired === true } : null,
      decisions:unresolved.slice(0, 100).map(d => ({ id:d.id, status:'open', question:text(d.question, 360),
        options:list(d.options).slice(0,3).map(option=>text(option,56)).filter(Boolean), optionCount:list(d.options).length,
        taskIds:list(d.taskIds).filter(id).slice(0, 100), updatedAt:time(d.lastChange?.at) || time(d.createdAt) })),
      interventions:reviewed.length, today:reviewed.filter(at=>new Date(at).toDateString()===today).length,
      coverage:coverage(goal.criteria.filter(c=>c.required).map(c=>c.id),evidence,criterionTitle),
      evidence:evidence.slice(0, 6).map(proof),
      criteria:goal.criteria.filter(c => c.required).slice(0, 8).map(c => text(c.text)),
      tasks:items.map(task => {
        const last = data.settlements.find(s => s.goalId === goal.id && s.taskId === task.id);
        const open = data.admissions.find(a => a.goalId === goal.id && a.taskId === task.id && !a.settledAt);
        const wait = task.waitCondition;
        const requirements = list(task.criteriaIds);
        const proofs = evidence.filter(e => e.taskId === task.id);
        const scope = list(task.writeScope).map(s => typeof s === 'string' ? safePath(s.replace(/\/+$/,'')) : null);
        return {
          id:task.id, title:text(task.title), owner:text(task.owner, 80), priority:stored(task.priority),
          status:status(task.status, ['todo','ready','in_progress','waiting','blocked','completed','failed','cancelled']),
          executionStatus:task.executionStatus ? status(task.executionStatus, ['running','reviewed','completed','failed','cancelled','waiting','blocked']) : null,
          updatedAt:time(task.updatedAt),
          runId:id(task.pendingReviewRunId) || id(open?.runId) || id(last?.runId),
          settledAt:time(last?.finishedAt), summary:text(last?.summary, 320),
          waitCondition:wait ? { description:text(wait.description), user:wait.kind === 'user_input', since:time(wait.createdAt),
            manual:!wait.provider || wait.provider === 'manual', nextCheckAt:time(wait.nextCheckAt) } : null,
          dependsOn:list(task.dependsOn).filter(id).slice(0, 500),
          writeScope:scope.length > 50 || scope.some(s=>!s) ? null : scope,
          criteria:requirements.slice(0, 8).map(criterionTitle),
          coverage:coverage(requirements, proofs, criterionTitle),
          evidence:proofs.slice(0, 6).map(proof),
        };
      }),
    });
  }
  return { goals, partial };
}

module.exports = { runRecord, goalRecords };
