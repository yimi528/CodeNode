'use strict';

// The journal owns the details. The history file only retains a bounded projection.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { withFileLock } = require('./fileLock.cjs');
const { atomicWriteFile } = require('./atomicFile.cjs');
const timeline = require('./executionTimeline.cjs');
const proofs = require('./acceptanceProof.cjs');
const { safePath: filePath } = timeline;
const { redact } = require('./redaction.cjs');
const { decisionRefs } = require('./executionEvidence.cjs');
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ITEMS = 250;
const idOk = id => typeof id === 'string' && /^[a-zA-Z0-9_.-]{1,120}$/.test(id) && !/^\.+$/.test(id);
const hash = data => createHash('sha256').update(data).digest('hex');
const token = value => idOk(value) && redact(value) === value ? value : null;
const array = value => Array.isArray(value) ? value : [];
const choice = (value, options) => options.includes(value) ? value : 'unknown';
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;

function directory(root, history, create = false) {
  let current = fs.realpathSync(root);
  for (const segment of history ? ['.codenode','history','v1'] : ['.codenode','runs']) {
    current = path.join(current, segment);
    if (create && !fs.existsSync(current)) fs.mkdirSync(current, { mode: 0o700 });
    if (!fs.lstatSync(current).isDirectory()) throw Error('运行记录目录不可用');
  }
  return current;
}

function readFile(file, limit = MAX_BYTES) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit) throw Error('记录不可用');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try { return fs.readFileSync(fd, 'utf8'); } finally { fs.closeSync(fd); }
}

const statuses = ['passed','failed','stale','not_run','unconfigured','disabled','partial','cancelled','timed_out','not_supported'];
function report(input) {
  if (!input) return null;
  const status = choice(input.status, statuses);
  return {
    status: status === 'passed' && input.verified !== true ? 'unknown' : status,
    ...(input.inputProof ? {inputProof:proofs.clean(input.inputProof)} : {}),
    verified: status === 'passed' && input.verified === true,
    checks: array(input.checks).slice(0, MAX_ITEMS).map(check => ({
      kind: token(check?.kind), status: choice(check?.status, statuses),
      phase: choice(check?.phase, ['before','after']), path: filePath(check?.path),
      exitCode: Number.isSafeInteger(check?.exitCode) ? check.exitCode : null,
    })),
  };
}

// Revalidate stored data on every read. Never send arbitrary project JSON to the UI.
function clean(value, runId) {
  if (value?.version !== 1 || value.runId !== runId || typeof value.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.digest)) throw Error('记录版本或归属无效');
  return {
    version: 1, runId, digest: value.digest,
    sourceLength: Number.isSafeInteger(value.sourceLength) && value.sourceLength > 0 && value.sourceLength <= MAX_BYTES ? value.sourceLength : null,
    backend: token(value.backend),
    goalId: token(value.goalId), taskId: token(value.taskId),
    decisions: decisionRefs({ decisions: array(value.decisions).slice(0, MAX_ITEMS) }),
    historySources: array(value.historySources).filter(idOk).slice(0,8),
    resumedFrom: token(value.resumedFrom), finishedAt: date(value.finishedAt),
    state: choice(value.state, ['COMPLETED','FAILED','CANCELLED','LIMIT_REACHED','INTERRUPTED']),
    partial: value.partial !== false, snapshot: choice(value.snapshot, ['complete','partial','observed']),
    through: Number.isSafeInteger(value.through) ? value.through : 0,
    calls: array(value.calls).slice(0, timeline.MAX_CALLS).map(timeline.cleanCall),
    files: array(value.files).slice(0, MAX_ITEMS).filter(f => filePath(f.path)).map(f => ({
      path: filePath(f.path), kind: choice(f.kind, ['added','modified','deleted','observed']),
      after: typeof f.after === 'string' && /^[a-f0-9]{64}$/.test(f.after) ? f.after : null,
    })),
    verification: report(value.verification), acceptance: report(value.acceptance),
  };
}

/** @param {ReturnType<typeof timeline.timeline> | null} [live] */
function project(raw, runId, live = null) {
  const log = timeline.timeline(), files = new Map();
  let start, finish, measured, frozen, partial = false, expected = 1;
  function observe(file, snapshot) {
    const rel = filePath(file?.path);
    if (!rel) { partial = true; return; }
    files.set(rel, { path: rel, kind: snapshot ? file.kind : 'observed', after: snapshot ? file.after : null });
  }
  for (const [index, line] of raw.split('\n').entries()) {
    if (!line.trim()) continue;
    let event;
    try { event = JSON.parse(line); } catch { partial = true; continue; }
    if (event?.runId !== runId) throw Error('运行归属不符');
    if (event.activitySeq != null && event.activitySeq !== expected++) partial = true;
    if (event.type === 'run_start') {
      if (start) throw Error('运行标识重复');
      start = event;
    }
    if (event.type === 'task_acceptance_contract') frozen=event;
    if (event.type === 'run_finish') finish = event;
    if (event.type === 'backend_changes') measured = event.changes;
    if (event.type === 'file_change') observe(event.fileChange, false);
    log.add(event, index + 1);
  }
  const activity = (live && (partial || live.through > log.through) ? live : log).snapshot(!!finish);
  if (!start) throw Error('缺失运行起点');
  const changes = finish?.changes ?? measured;
  if (changes?.complete === true && Array.isArray(changes.files)) files.clear();
  for (const f of array(changes?.files)) observe(f, true);
  const verification = finish?.codeVerification, acceptance = finish?.taskAcceptance;
  if (acceptance?.verified && !acceptance.inputProof) acceptance.inputProof=proofs.legacy(frozen,acceptance);
  for (const file of files.values()) {
    if (file.kind === 'observed') file.after = verification?.sourceVersions?.[file.path] ?? null;
  }
  return clean({
    version: 1, runId, digest: hash(raw), sourceLength: raw.length, backend: start.backend, resumedFrom: start.resumedFrom,
    historySources: start.historySources,
    goalId: start.goalId, taskId: start.goalTaskId, decisions: start.decisionRefs,
    finishedAt: finish?.ts, state: finish?.state, verification, acceptance,
    partial: partial || start.activitySeq !== 1 || (!!finish && !finish.activitySeq) || activity.partial ||
      files.size > MAX_ITEMS || array(start.decisionRefs).length > MAX_ITEMS ||
      [verification, acceptance].some(r => array(r?.checks).length > MAX_ITEMS),
    snapshot: changes ? (changes.complete ? 'complete' : 'partial') : 'observed',
    through: activity.through, calls: activity.calls, files: [...files.values()],
  }, runId);
}

function journal(root, id) {
  return readFile(path.join(directory(root, false), id + '.jsonl'));
}

function persist(root, summary) {
  if (!summary.finishedAt) return false;
  const file = path.join(directory(root, true, true), summary.runId + '.json');
  return withFileLock(file, () => {
    if (fs.existsSync(file)) {
      const previous = clean(JSON.parse(readFile(file, MAX_BYTES * 8)), summary.runId);
      return previous.digest === summary.digest;
    }
    atomicWriteFile(file, JSON.stringify(summary));
    return true;
  });
}

function save(root, id) {
  if (!root || !idOk(id)) return false;
  try {
    const live = timeline.active(root, id, true);
    return persist(root, project(journal(root, id), id, live));
  }
  catch { return false; } // History failure cannot change the run outcome.
}

function read(root, id, backfill = true) {
  if (!idOk(id)) throw Error('无效运行标识');
  let summary, raw, saved = false, removed = false;
  try { raw = journal(root, id); } catch {}
  try {
    const value = JSON.parse(readFile(path.join(directory(root, true), id + '.json'), MAX_BYTES * 8));
    removed = value?.version===1 && value.removed===true;
    if (!removed) { summary = clean(value, id); saved = true; }
  } catch {}
  if (removed && !backfill) throw Error('该运行已从项目历史移除');
  // Upgrade old capped projections only when the exact supporting log is available.
  if (summary && !summary.through && raw && summary.partial && hash(raw.slice(0, summary.sourceLength ?? raw.length)) === summary.digest) {
    try { summary = project(raw.slice(0, summary.sourceLength ?? raw.length), id); } catch {}
  }
  if (!summary) {
    if (!raw) throw Error('没有可用记录');
    summary = project(raw, id, timeline.active(root, id));
    if (backfill && !removed && summary.finishedAt) try { saved = persist(root, summary); } catch {}
  }
  // Rollbacks append to the journal after settlement. They never rewrite
  // the historical checks, even when only some files were restored.
  const rolledBack = !!raw && raw.split('\n').some(line => {
    if (!line.includes('rollback_applied')) return false;
    try {
      const event = JSON.parse(line);
      return event.runId === id && event.type === 'rollback_applied' && array(event.applied).length > 0;
    } catch { return false; }
  });
  // Hooks, cost records and rollback events may be appended after settlement.
  // References remain valid while the original prefix is byte-for-byte unchanged.
  const sourceAvailable = !!raw && hash(raw.slice(0, summary.sourceLength ?? raw.length)) === summary.digest;
  if (raw && sourceAvailable && summary.acceptance?.verified && !summary.acceptance.inputProof && raw.includes('task_acceptance_contract')) {
    try {
      const original=project(raw.slice(0,summary.sourceLength ?? raw.length),id);
      summary.acceptance.inputProof=original.acceptance?.inputProof || null;
    } catch { /* A missing proof remains unknown. */ }
  }
  return { ...summary, saved, removed, rolledBack, sourceAvailable };
}

function historyDirectory(root) { return directory(root, true); }
function parseSummary(raw, id) {
  if (!idOk(id)) throw Error('运行编号无效');
  const value=JSON.parse(raw);
  if (value?.version===1 && value.removed===true) return null;
  return clean(value, id);
}

// Keep the run journal independent. A tiny marker at the same path atomically
// replaces this projection and prevents a subsequent read from backfilling it.
function removeSummary(root,id,expected) {
  if (!idOk(id) || typeof expected!=='string') throw Error('运行标识无效');
  const file=path.join(historyDirectory(root),id+'.json');
  return withFileLock(file,()=>{
    const raw=readFile(file,MAX_BYTES*8);
    const summary=parseSummary(raw,id);
    if (!summary?.finishedAt || summary.digest!==expected) throw Error('摘要已变化，请刷新');
    atomicWriteFile(file,JSON.stringify({version:1,removed:true}),'utf8',{expectedSha256:hash(raw)});
    return true;
  });
}
module.exports = { read, save, project, historyDirectory, parseSummary, removeSummary };
