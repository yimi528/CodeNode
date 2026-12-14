'use strict';

// Journal rotation must not evict the beginning of a still-active turn. Retain
// only typed activity metadata in memory, never arguments, output or questions.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { redact } = require('./redaction.cjs');
const { isSensitivePath } = require('./tools/fsCore.cjs');
const live = new Map();
const MAX_CALLS = 12000;
const PAGE = 200;
const keyFor = (root, id) => path.join(fs.realpathSync(root), id);
const idHash = id => typeof id === 'string' && id ? createHash('sha256').update(id).digest('hex').slice(0, 24) : null;
const token = s => typeof s === 'string' && /^[a-zA-Z0-9_.-]{1,120}$/.test(s) && redact(s) === s ? s : null;
const positive = n => Number.isSafeInteger(n) && n > 0 ? n : null;
const types = ['inspect','edit','command','approval','input','other'];
const statuses = ['passed','failed','conflict','waiting','resolved','denied','running','unknown'];

function safePath(value) {
  if (typeof value !== 'string' || value.length > 512 || /[\x00-\x1f:]/.test(value)) return null;
  const rel = value.replace(/\\/g, '/').replace(/^\.\//,'');
  return rel.split('/').some(part => !part || part === '.' || part === '..' || part === '.codenode')
    || isSensitivePath(rel) || redact(rel) !== rel ? null : rel;
}

function kind(call) {
  if (['read','search','fetch'].includes(call.kind) || ['read_file','list_files','search_files','find_files','find_definition','find_references'].includes(call.name)) return 'inspect';
  if (['edit','delete','move'].includes(call.kind) || ['edit_file','write_file','bulk_edit'].includes(call.name)) return 'edit';
  if (call.kind === 'execute' || call.name === 'execute_shell') return 'command';
  return 'other';
}

const pipelineOps = new Set(['read','filter','project','distinct','count_by','sort','limit','union']);
const quantity = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

// Persist numeric dependencies, never expression text, user-supplied step IDs,
// raw rows or argument values. Revalidate when reading a saved summary too.
function pipelineEvidence(data) {
  if (!Array.isArray(data?.steps) || !data.steps.length || data.steps.length>16) return undefined;
  const steps = data.steps;
  const indexOf = value => typeof value === 'number' ? value : steps.findIndex(s=>s?.id===value)+1;
  const output = indexOf(data.output);
  if (!positive(output) || output>steps.length) return undefined;
  return { output, partial:data.partial===true, truncated:data.truncated===true,
    steps:steps.map((s,i)=>({
      op:pipelineOps.has(s?.op) ? s.op : 'unknown',
      from:Array.isArray(s?.from) ? s.from.slice(0,2).map(indexOf).filter(n=>positive(n) && n<=i) : [],
      count:quantity(s?.count),total:quantity(s?.total),nextOffset:quantity(s?.nextOffset),
      partial:s?.partial===true,approximate:s?.approximate===true,failed:!!s?.error || s?.failed===true,
    })),
  };
}

function cleanCall(call) {
  const file = safePath(call?.path);
  return {
    kind: types.includes(call?.kind) ? call.kind : 'other', name: token(call?.name),
    ref: positive(call?.ref), item: Number.isSafeInteger(call?.item) && call.item >= 0 ? call.item : null,
    status: statuses.includes(call?.status) ? call.status : 'unknown',
    ...(positive(call?.seq) ? { seq: call.seq } : {}),
    ...(positive(call?.end) ? { end: call.end } : {}),
    ...(file ? { path: file } : {}),
    ...(call?.name==='run_read_pipeline' && call.pipeline ? {pipeline:pipelineEvidence(call.pipeline)} : {}),
  };
}

function timeline() {
  const calls = new Map();
  function insert(key, item) {
    if (calls.size >= MAX_CALLS) {
      partial = true;
      // Preserve failures and waits in preference to ordinary successful calls.
      if (item.status === 'passed') return false;
      for (const [prior, call] of calls) {
        if (call.status === 'passed') { calls.delete(prior); break; }
      }
      if (calls.size >= MAX_CALLS) return false;
    }
    calls.set(key, item);
    return true;
  }
  let pendingState, through = 0, partial = false;
  const waiting = new Map();
  function add(event, line) {
    const seq = positive(event.activitySeq);
    if (seq) {
      if (seq !== through + 1) partial = true;
      through = seq;
    }
    const ref = { ref: line, item: 0, seq };
    if (event.type === 'run_state' && event.state === 'WAITING_USER' && !waiting.size && !pendingState) {
      pendingState = { ...ref, kind: event.reason === 'ask_user' ? 'input' : 'approval', status: 'waiting' };
      insert(Symbol(), pendingState);
    }
    if (event.type === 'run_state' && event.state !== 'WAITING_USER' && pendingState) {
      pendingState.status = 'resolved';
      pendingState.end = seq;
      pendingState = null;
    }
    if (event.type === 'backend_approval' || event.type === 'backend_input') {
      const kind = event.type === 'backend_approval' ? 'approval' : 'input';
      const request = event.phase === 'requested' || event.status === 'pending';
      const supplied = idHash(event.authorizationId || event.inputRequestId);
      // Some adapters include the port request ID only in the request.
      // Resolve an unkeyed result only if exactly one matching request exists.
      const matches = !supplied && !request ? [...waiting].filter(([, item]) => item.kind === kind) : [];
      const key = supplied || (matches.length === 1 ? matches[0][0] : kind);
      const item = pendingState || waiting.get(key) || { ...ref };
      if (!pendingState && !waiting.has(key) && !insert(Symbol(), item)) return;
      pendingState = null;
      item.kind = kind;
      item.status = request ? 'waiting' : event.phase === 'denied' || event.accepted === false ? 'denied' :
        event.phase === 'resolved' || event.accepted === true ? 'resolved' : 'unknown';
      if (request) waiting.set(key, item);
      else { waiting.delete(key); item.end = seq; }
    }
    if (!['tool','tool_result'].includes(event.type)) return;
    const tools = event.toolCalls || event.tools;
    if (!Array.isArray(tools)) { partial = true; return; }
    tools.forEach((tool, item) => {
      if (!tool) { partial = true; return; }
      const key = idHash(tool.callId) || Symbol();
      let current = calls.get(key);
      if (!current) {
        current = { ...ref, item, kind: kind(tool), name: token(tool.name), status: 'unknown' };
        if (!insert(key, current)) return;
      }
      if (event.type === 'tool' || !current.name) {
        current.kind = kind(tool);
        current.name = token(tool.name);
      }
      const file = safePath(tool.path || tool.args?.path);
      if (file) current.path = file;
      if (event.type === 'tool_result') {
        if (current.name==='run_read_pipeline' && tool.pipeline) current.pipeline=pipelineEvidence(tool.pipeline);
        current.end = seq;
        if (typeof tool.ok === 'boolean') {
          const next = tool.ok ? 'passed' : 'failed';
          current.status = current.status === 'unknown' || current.status === next ? next : 'conflict';
        }
      }
    });
  }
  return {
    add,
    fail() { partial = true; },
    get through() { return through; },
    snapshot(finished) {
      return { through, partial, calls: [...calls.values()].map(c => {
        const call = cleanCall(c);
        if (finished && call.status === 'waiting') call.status = 'unknown';
        if (!finished && !c.end && call.status === 'unknown' && !['input','approval'].includes(call.kind)) call.status = 'running';
        return call;
      }) };
    },
  };
}

function track(root, event, written) {
  if (!event.activitySeq) return;
  const key = keyFor(root, event.runId);
  if (event.type === 'run_start') {
    if (live.size >= 64) live.delete(live.keys().next().value);
    live.set(key, timeline());
  }
  const log = live.get(key);
  if (!log) return;
  if (!written) log.fail();
  log.add(event, null);
}

function active(root, id, consume = false) {
  const key = keyFor(root, id);
  const state = live.get(key);
  if (consume) live.delete(key);
  return state;
}

function page(summary, cursor) {
  const { calls } = summary;
  const from = cursor?.offset ?? 0;
  if (!Number.isSafeInteger(from) || from < 0 || from > calls.length ||
      (from && cursor?.digest !== summary.digest)) throw Error('执行记录已更新，请重新读取');
  const end = Math.min(from + PAGE, calls.length);
  const header = from ? { runId: summary.runId, digest: summary.digest } : summary;
  return { ...header, calls: calls.slice(from, end), total: calls.length,
    next: end < calls.length ? { offset: end, digest: summary.digest } : null };
}
module.exports = { timeline, pipelineEvidence, cleanCall, safePath, active, track, page, MAX_CALLS };
