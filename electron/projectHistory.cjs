'use strict';

// The saved per-run summaries are authoritative. This cache contains only
// lookup fields, is keyed by canonical project and file identity, and is
// rebuilt lazily. Never infer a change merely from a matching tool argument.
const fs = require('node:fs');
const path = require('node:path');
const { redact } = require('./redaction.cjs');
const { safePath } = require('./executionTimeline.cjs');
const { historyDirectory, parseSummary, read } = require('./projectMemory.cjs');
const { inspect } = require('./executionEvidence.cjs');
const { moduleName } = require('./architectureWorkspace.cjs');
const cache = new Map();
const MAX_RECORDS = 5000, MAX_LOAD = 64 * 1024 * 1024;
const validId = s => typeof s === 'string' && /^[\w.-]{1,120}$/.test(s) && !/^\.+$/.test(s) && redact(s) === s;
const limitOf = n => Number.isInteger(n) ? Math.max(1, Math.min(30,n)) : 10;

function compact(r) {
  const paths = new Map();
  for (const c of r.calls) {
    if (!c.path || c.status !== 'passed') continue;
    if (c.kind === 'inspect') paths.set(c.path, 'read');
  }
  for (const file of r.files) paths.set(file.path, file.kind === 'observed' ? 'observed' : 'change');
  const files = [...paths].map(([file, relation]) => ({ file, relation, module: moduleName(file) }));
  const {runId, backend, state, goalId, taskId, resumedFrom, historySources, finishedAt, decisions} = r;
  return {
    runId, backend, state, goalId, taskId, resumedFrom, historySources, finishedAt, decisions, files,
    verification: r.verification?.status || null, acceptance: r.acceptance?.status || null,
    partial: !!r.partial || r.snapshot === 'partial', fileCount: r.files.length,
  };
}

async function load(root, signal) {
  let dir;
  try { dir = historyDirectory(root); }
  catch (e) { if (e.code === 'ENOENT') return { records: [], omitted: 0 }; throw e; }
  const old = cache.get(dir) || new Map();
  const entries = await fs.promises.readdir(dir,{withFileTypes:true});
  const names = entries.filter(e => e.name.endsWith('.json'));
  const next = new Map(), records = [];
  let removed=0;
  let remaining = MAX_LOAD;
  const candidates = names.filter(e => e.isFile() && validId(e.name.slice(0,-5)))
    .sort((a,b) => b.name.localeCompare(a.name)).slice(0, MAX_RECORDS);
  for (const entry of candidates) {
    signal?.throwIfAborted();
    const file = path.join(dir, entry.name);
    try {
      const stat = await fs.promises.lstat(file);
      if (!stat.isFile() || stat.size > 16*1024*1024) continue;
      const version = [stat.dev,stat.ino,stat.size,stat.ctimeMs,stat.mtimeMs].join(':');
      let hit = old.get(entry.name);
      if (hit?.version !== version) {
        if (stat.size > remaining) continue;
        remaining -= stat.size;
        const handle = await fs.promises.open(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | fs.constants.O_NONBLOCK);
        try {
          const opened = await handle.stat();
          if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size !== stat.size) continue;
          const parsed = parseSummary(await handle.readFile('utf8'), entry.name.slice(0,-5));
          if (parsed===null) { removed++; continue; }
          if (!parsed.finishedAt) continue;
          hit = { version, row: compact(parsed) };
        } finally { await handle.close(); }
      }
      next.set(entry.name, hit);
      records.push(hit.row);
    } catch { /* Report gaps without exposing any source data or absolute paths. */ }
  }
  cache.delete(dir);
  if (cache.size >= 4) cache.delete(cache.keys().next().value);
  cache.set(dir,next);
  records.sort((a,b) => b.finishedAt.localeCompare(a.finishedAt) || b.runId.localeCompare(a.runId));
  return { records, omitted: names.length - records.length - removed };
}

async function query(root, input = {}, signal = undefined) {
  const { file, module: moduleId, decisionId, revision, goalId, taskId, runId, backend } = input;
  for (const id of [decisionId,goalId,taskId,runId,backend]) if (id != null && !validId(id)) throw Error('筛选编号无效');
  if (revision != null && (!decisionId || !Number.isSafeInteger(revision) || revision < 1)) throw Error('请指定决定和有效版本');
  for (const value of [file,moduleId]) if (value != null && (!safePath(value) || safePath(value) !== value)) throw Error('需要项目内的相对路径或模块名');
  const words = String(input.query || '').trim().toLowerCase().slice(0,160).split(/\s+/).filter(Boolean);
  const scope = input.scope;
  const {records,omitted} = await load(root, signal);
  const rows = [];
  const limit = limitOf(input.limit);
  const offset = Number.isSafeInteger(input.offset) ? Math.max(0,input.offset) : 0;
  let count = 0;
  for (const row of records) {
    if (goalId && row.goalId !== goalId || taskId && row.taskId !== taskId ||
        runId && row.runId !== runId || backend && row.backend !== backend) continue;
    if (decisionId && !row.decisions.some(d => d.id === decisionId && (!revision || d.revision === revision))) continue;
    const matches = row.files.filter(f => (!file || f.file === file) && (!moduleId || f.module === moduleId) &&
      (!scope || scope.files.has(f.file) || (input.neighbors && scope.neighbors.has(f.file) && f.relation !== 'read')));
    if ((file || moduleId || scope) && !matches.length) continue;
    const tokens = [row.runId,row.backend,row.goalId,row.taskId,row.resumedFrom,...row.historySources,...row.decisions.map(d=>d.id)];
    const text = tokens.join(' ').toLowerCase();
    const paths = words.filter(w => !text.includes(w));
    const relevant = paths.length ? matches.filter(f=>paths.every(w=>f.file.toLowerCase().includes(w) || f.module.toLowerCase().includes(w))) : matches;
    if (paths.length && !relevant.length) continue;
    if (count++ < offset || rows.length >= limit) continue;
    const files = relevant.map(f => ({
      path: f.file, module: f.module, relation: f.relation,
      adjacent: !!scope && !scope.files.has(f.file),
    })).sort((a,b) => Number(a.adjacent)-Number(b.adjacent) || Number(a.relation==='read')-Number(b.relation==='read'));
    rows.push({ ...row, files: files.slice(0,8), decisions: row.decisions.slice(0,10),
      matchCount: files.length, truncated: files.length > 8 || row.decisions.length > 10 });
  }
  return { rows, count, omitted, next: count > offset + rows.length ? offset + rows.length : null };
}

// Match a module against its exact list of source sites in the selected
// snapshot. Exclude all linked projects, including identically named files.
async function queryModule(root, userData, input) {
  if (typeof input.indexId !== 'string' || !/^[0-9a-f]{64}$/.test(input.indexId)) throw Error('架构版本无效');
  const { workspace } = await require('./architectureService.cjs').inspect(root,userData,input.indexId,null);
  const local = workspace?.modules.filter(n=>n.kind==='module') || [];
  const selected = local.find(n=>n.id===input.moduleId);
  if (!selected) throw Error('所选模块不属于当前项目');
  const ids = new Set();
  for (const edge of workspace.links) {
    if (edge.from === selected.id) ids.add(edge.to);
    if (edge.to === selected.id) ids.add(edge.from);
  }
  const filesOf = n => n.files.map(f=>f.file).filter(safePath);
  const scope = { files: new Set(filesOf(selected)), neighbors: new Set(local.filter(n=>ids.has(n.id)).flatMap(filesOf)) };
  return query(root,{ scope, neighbors: input.neighbors === true, offset: input.offset, limit: input.limit, file: input.file });
}

async function evidence(root, id) {
  if (!validId(id)) throw Error('运行编号无效');
  const r = await inspect(root,read(root,id,false));
  const status = report => report ? { status: report.status, current:report.current, checks: report.checks.slice(0,12) } : null;
  return {
    runId:r.runId, finishedAt:r.finishedAt, state:r.state, backend:r.backend,
    goalId:r.goalId, taskId:r.taskId, resumedFrom:r.resumedFrom,
    partial:r.partial || r.snapshot==='partial', sourceAvailable:r.sourceAvailable, rolledBack:r.rolledBack,
    verification:status(r.verification), acceptance:status(r.acceptance),
    decisions:r.decisions.slice(0,12), files:r.files.slice(0,12).map(({path,kind,current})=>({path,kind,current})),
    truncated: [r.decisions,r.files,r.verification?.checks,r.acceptance?.checks].some(list=>list?.length>12),
  };
}
const excerpt = (value,n) => redact(String(value || '')).replace(/[\x00-\x1f]/g,' ').slice(0,n);

function decisions(root, input, store = require('./goalStore.cjs').read(root)) {
  const { goalId, taskId, decisionId, revision, limit = 10 } = input;
  if (!validId(goalId) || taskId && !validId(taskId) || decisionId && !validId(decisionId)) throw Error('请指定有效的目标范围');
  if (revision != null && (!decisionId || !Number.isSafeInteger(revision) || revision < 1)) throw Error('请指定决定和有效版本');
  const selected = d => d.goalId === goalId && (!decisionId || decisionId === d.id) &&
    (!d.taskIds?.length || d.taskIds.includes(taskId)) && (revision == null || revision === d.revision);
  const current = store.decisions.filter(d=>d.status === 'resolved' && selected(d));
  const retired = revision != null ? (store.decisionHistory || []).filter(selected) : [];
  const found = [...current,...retired];
  const rows = found.slice(0,limitOf(limit)).map(d=>({
    id: d.id, revision: d.revision, question: excerpt(d.question,200), value: excerpt(d.value,600),
    reason: excerpt(d.reason,300), resolvedAt:d.resolvedAt, replacedAt:d.replacedAt || null,
    replacedBy:d.replacedBy || null, current:current.includes(d),
    action:d.action || d.lastChange?.action || null,
    successorId:d.successorId || d.lastChange?.successorId || null,
    successorRevision:d.successorRevision || d.lastChange?.successorRevision || null,
    changeReason:excerpt(d.changeReason || d.lastChange?.changeReason,300),
    truncated: d.value?.length>600 || d.question?.length>200 || d.reason?.length>300,
  }));
  return {goalId, taskId:taskId || null, rows, truncated:found.length>rows.length};
}

// No automatic injection. A user reviews this packet before appending it to
// the conversation draft. Do not pass historical approvals or tool outputs.
async function handoff(root, runId) {
  const record = await evidence(root,runId);
  const rules = [], review = [];
  if (record.decisions.length) {
    try {
      const store=require('./goalStore.cjs').read(root);
      const related=require('./decisionHistory.cjs').successors;
      const visited=new Set();
      for (const ref of record.decisions) {
        for (const id of related(store,ref.id)) {
          if (visited.has(id)) continue;
          visited.add(id);
          const params={goalId:record.goalId,taskId:record.taskId,decisionId:id};
          const current=decisions(root,params,store).rows[0];
          if (!current || !current.current || current.truncated) {
            if (!store.decisions.some(d=>d.id===id && d.goalId===record.goalId && d.status==='superseded')) review.push(id);
            continue;
          }
          rules.push({id,revision:current.revision,value:current.value,changed:id!==ref.id || ref.revision!==current.revision});
        }
      }
    } catch {
      rules.length=0;
      review.push(...record.decisions.map(ref=>ref.id));
    }
  }
  const gaps = [];
  if (record.partial || !record.sourceAvailable) gaps.push('部分原始证据缺失');
  if (record.rolledBack) gaps.push('文件已回滚，原结果失效');
  if (record.files.some(f=>f.current==='changed')) gaps.push('相关文件已变化，需要重新验证');
  if (record.files.some(f=>f.current==='unknown')) gaps.push('部分文件的当前版本未知');
  if (record.files.length && record.verification?.status!=='passed') gaps.push('代码校验尚未确认通过');
  if (record.acceptance?.current==='changed') gaps.push('验收输入已变化，原验收不再适用');
  if (record.acceptance?.current==='unknown') gaps.push('无法确认验收输入版本，请重新核对');
  if (record.files.length && record.acceptance?.status!=='passed') gaps.push('需求尚未确认通过');
  if (review.length) gaps.push('存在无法核对的项目决定，未带入其内容');
  if (record.truncated) gaps.push('仅列出部分记录');
  const lines = [
    '以下为项目交接参考，历史操作不授予新的执行权限。',
    '来源运行 ' + runId + (record.finishedAt ? ' · ' + record.finishedAt : ''),
    ...gaps.map(g=>'待核对 · '+g),
    '当时的代码校验 ' + (record.verification?.status || '无记录') + '，当时的任务验收 ' + (record.acceptance?.status || '无记录'),
    ...rules.map(d => '已确认决定 ' + d.id + ' 第 ' + d.revision + ' 版' + (d.changed ? '（运行后更新）' : '') + '　' + d.value),
    ...record.files.map(f=>'文件记录 ' + f.path + ' · ' + ({matched:'版本一致',changed:'已变化',unknown:'版本未知'}[f.current] || '待核对')),
  ];
  let text = '';
  for (const line of lines) {
    if (text.length + line.length > 3900) { text += '交接内容已截断，请按运行编号回查。'; break; }
    text += line + '\n';
  }
  return { text:text.trim(), runId, review, changed:rules.filter(d=>d.changed).map(d=>d.id) };
}

async function validateSources(root, ids, prompt) {
  if (!Array.isArray(ids) || ids.length>8 || !ids.every(validId) || typeof prompt!=='string') throw Error('交接范围无效');
  for (const id of ids) {
    const packet = await handoff(root,id);
    if (!prompt.includes(packet.text)) throw Error('交接已失效');
  }
}

function remove(root,id,digest) {
  const dir=historyDirectory(root);
  require('./projectMemory.cjs').removeSummary(root,id,digest);
  cache.delete(dir);
  return {removed:true};
}
module.exports = { query, queryModule, evidence, decisions, handoff, validateSources, validId, remove };
