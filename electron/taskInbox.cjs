'use strict';

// A snapshot must not switch the renderer's open project, poll a provider,
// recover a run, create a missing directory or backfill a history summary.
const fs = require('node:fs');
const path = require('node:path');
const { validId } = require('./projectHistory.cjs');
const { parseSummary } = require('./projectMemory.cjs');
const { goalRecords, runRecord } = require('./inboxProjection.cjs');
const { promises:fsp } = fs;
const MB = 1024 * 1024;
const MAX_RUNS = 150, MAX_ENTRIES = 4096;
// Cache only sanitized records. A tombstone, a new checkpoint or a changed
// journal invalidates a hit, even when the other two files are untouched.
const cache = new Map();
const version = stat => stat && [stat.dev,stat.ino,stat.size,stat.ctimeMs,stat.mtimeMs].join(':');

// Reject links at every component below the canonical project root.
async function directory(base, name) {
  if (!base) return null;
  const target = path.join(base, name);
  try {
    if (!(await fsp.lstat(target)).isDirectory()) throw Error('记录目录不可用');
    return target;
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

/** @param {import('node:fs').Stats} [known] */
async function readFile(file, limit, budget, known) {
  const info = known || await fsp.lstat(file);
  if (!info.isFile() || info.size > limit || info.size > budget.left) throw Error('记录不可用');
  budget.left -= info.size;
  const handle = await fsp.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | fs.constants.O_NONBLOCK);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || version(opened) !== version(info))
      throw Error('读取时记录已变化');
    const bytes = Buffer.alloc(info.size);
    const {bytesRead} = await handle.read(bytes, 0, info.size, 0);
    if (bytesRead !== info.size || version(await handle.stat()) !== version(opened)) throw Error('读取不完整');
    return bytes.toString('utf8');
  } finally { await handle.close(); }
}

async function locate(dir, name) {
  if (!dir) return;
  const file = path.join(dir, name);
  try { return {file,info:await fsp.lstat(file)}; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function candidates(dir, suffix, files, gap) {
  if (!dir) return;
  let count = 0;
  for await (const entry of await fsp.opendir(dir)) {
    if (++count > MAX_ENTRIES) { gap(); break; }
    if (!entry.name.endsWith(suffix) || entry.name.endsWith('.checkpoints.jsonl')) continue;
    const runId = entry.name.slice(0, -suffix.length);
    if (!validId(runId)) { gap(); continue; }
    try {
      const record = await locate(dir, entry.name);
      if (record) files.set(runId,Math.max(record.info.mtimeMs, files.get(runId) || 0));
    } catch { gap(); }
  }
}

async function read(root) {
  const data = await directory(root, '.codenode');
  const issues = new Set();
  const goals = [], runs = [];
  if (!data) return {goals, runs, issues:[]};
  const budget = {left:24 * MB};
  try {
    const projected = await goalRecords(await readFile(path.join(data, 'goals.json'), 8 * MB, budget), root);
    goals.push(...projected.goals);
    if (projected.partial) issues.add('部分目标记录未列出');
  } catch (error) { if (error.code !== 'ENOENT') issues.add('无法完整读取目标'); }

  const gap = () => issues.add('部分运行记录不可用');
  const journals = await directory(data, 'runs').catch(() => { gap(); return null; });
  // If we cannot determine whether history was removed, fail closed.
  let history;
  try { history = await directory(await directory(data, 'history'), 'v1'); }
  catch { return {goals, runs, issues:[...issues, '项目历史目录不可用']}; }
  const files = new Map();
  await Promise.all([
    candidates(journals, '.jsonl', files, gap).catch(gap),
    candidates(history, '.json', files, gap).catch(gap),
  ]);
  if (files.size > MAX_RUNS) issues.add('仅列出最近 ' + MAX_RUNS + ' 次运行');
  const recent = [...files].sort(([a, ta], [b, tb]) => tb - ta || a.localeCompare(b)).slice(0, MAX_RUNS);
  const old = cache.get(data), next = new Map();
  for (const [runId] of recent) {
    try {
      // An incomplete directory listing cannot establish absence. Check the
      // exact marker path even if the candidate came only from the journal.
      const [main, summary, sidecar] = await Promise.all([
        locate(journals, runId + '.jsonl'), locate(history, runId + '.json'),
        locate(journals, runId + '.checkpoints.jsonl'),
      ]);
      const signature = [main,summary,sidecar].map(e=>version(e?.info)).join('|');
      const hit = old?.get(runId);
      if (hit?.signature === signature) {
        if (hit.record) runs.push(hit.record);
        next.set(runId, hit);
        continue;
      }
      const saved = summary ? parseSummary(await readFile(summary.file, 16 * MB, budget, summary.info),runId) : undefined;
      if (saved === null) { next.set(runId,{signature,record:null}); continue; }
      let missing = false;
      const lost = () => { missing = true; gap(); return null; };
      const raw = main ? await readFile(main.file,2 * MB,budget,main.info).catch(lost) : null;
      const checkpoints = sidecar ? await readFile(sidecar.file,2 * MB,budget,sidecar.info).catch(lost) : null;
      const record = runRecord(runId, saved, raw, checkpoints);
      if (!missing) next.set(runId, {signature,record});
      if (record) runs.push(record);
    } catch { gap(); }
  }
  cache.delete(data);
  if (cache.size >= 12) cache.delete(cache.keys().next().value);
  cache.set(data,next);
  // Current input validity is deliberately not cached with immutable run
  // history. The journal can stay unchanged while the deliverable moves.
  const checked = [];
  let proofBudget = 16;
  const today = new Date().toDateString();
  for (const {inputProof, responseDates, ...run} of runs) {
    if (run.acceptance?.status === 'passed') {
      const current = run.rolledBack ? 'changed' : inputProof && proofBudget-- > 0
        ? await require('./acceptanceProof.cjs').compare(root,inputProof) : 'unknown';
      run.acceptance = {...run.acceptance,current};
    }
    checked.push({...run,today:responseDates.filter(at=>new Date(at).toDateString()===today).length});
  }
  return {goals, runs:checked, issues:[...issues]};
}

module.exports = { read };
