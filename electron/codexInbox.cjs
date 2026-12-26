'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {setImmediate:yieldToUI} = require('node:timers/promises');
const catalog = require('./codexCatalog.cjs');
const {safePath} = require('./executionTimeline.cjs');

function projectGroup(cwd) {
  return createHash('sha256').update(path.normalize(cwd || '.')).digest('hex').slice(0,24);
}

// Only on a separate, explicit request for one visible thread. Never include
// model reasoning, user text, tool output, fenced code or link destinations.
function publicLine(db,key,turn) {
  const message = db.prepare(
    "SELECT substr(json_extract(item_json,'$.text'),1,480) AS excerpt FROM thread_items " +
    "WHERE thread_id=? AND turn_id=? AND item_type='agentMessage' " +
    "AND json_extract(item_json,'$.type')='agentMessage' AND json_extract(item_json,'$.moderation') IS NULL " +
    "AND json_extract(item_json,'$.phase') IN ('commentary','partial_answer','final_answer') " +
    "ORDER BY rollout_ordinal DESC LIMIT 1").get(key,turn.turn_id);
  const line = String(message?.excerpt || '').trim().split(/\r?\n|~~~|\x60{3}/,1)[0];
  if (/PRIVATE KEY|(?:token|api[_-]?key|secret|password|authorization)\s*[:=]|sk-[\w-]{10}|Bearer\s+/i.test(line)) return '';
  return catalog.safeText(line.replace(/!?\[([^\]]*)\]\([^)]*\)/g,'$1')
    .replace(/(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)[^\s,，。]*/g,'[本机路径]')
    .replace(/[#*\x60]/g,''),160);
}

// A continued desktop thread can use rollout-...-<thread>_<segment>.jsonl.
// Use the suffix only to look up its owned projection. Never treat it as a
// thread the renderer can open, or fall back to the prior, interrupted turn.
function storageKey(home,thread,db) {
  const {id,rollout} = thread;
  if (!rollout || rollout.endsWith('-' + id + '.jsonl')) return id;
  const name = path.basename(rollout);
  const match = /^rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-([a-f0-9-]{36})_([a-f0-9-]{36})\.jsonl$/i.exec(name);
  if (!match || match[1] !== id || !catalog.isId(match[2])) return null;
  const relative = path.relative(path.join(home,'sessions'), rollout);
  if (!/^\d{4}[/\\]\d\d[/\\]\d\d[/\\][^/\\]+$/.test(relative) ||
      fs.realpathSync(rollout) !== path.join(fs.realpathSync(home),'sessions',relative)) return null;
  const fd = fs.openSync(rollout,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return null;
    const expected = db.prepare('SELECT next_rollout_byte_offset AS size FROM thread_history_projection_state WHERE thread_id=?').get(match[2]);
    if (expected?.size !== stat.size) return null;
    // Only the identity prefix of the session_meta record is needed.
    const header = Buffer.alloc(512);
    const n = fs.readSync(fd,header,0,header.length,0);
    const line = header.toString('utf8',0,n).split('\n')[0];
    const owner = /"type"\s*:\s*"session_meta"\s*,\s*"payload"\s*:\s*\{[^{}]*?"id"\s*:\s*"([a-f0-9-]{36})"/i.exec(line);
    if (owner?.[1] !== id || fs.fstatSync(fd).size !== stat.size) return null;
    return match[2];
  } finally { fs.closeSync(fd); }
}

// A separate stdio server does not own the desktop's running turns. In
// particular, "notLoaded" is not an idle/failed signal. For IDs already
// authorized by thread/list only, check the desktop's local turn index.
// Schema drift, a busy index and old installations all degrade to metadata.
function turnIndex(home) {
  const file = path.join(home,'thread_history_1.sqlite');
  let db;
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const {DatabaseSync} = require('node:sqlite');
    db = new DatabaseSync(file,{readOnly:true,allowExtension:false});
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=25;');
    const latest = db.prepare(
      'SELECT turn_id,status,started_at,completed_at,final_agent_item_id IS NOT NULL AS answered ' +
      'FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal DESC LIMIT 1');
    // Project only typed metadata out of the last operational items. Never
    // select raw item JSON, messages, command text, output, diffs or reasoning.
    const trace = db.prepare(
      "SELECT item_type, created_at_ms, completed_at_ms, " +
      "CASE WHEN length(CAST(item_json AS BLOB))<=262144 THEN json_extract(item_json,'$.status') END AS state," +
      "CASE WHEN item_type='commandExecution' AND length(CAST(item_json AS BLOB))<=262144 THEN json_extract(item_json,'$.exitCode') END AS code," +
      "CASE WHEN item_type='fileChange' AND length(CAST(item_json AS BLOB))<=262144 THEN json_extract(item_json,'$.changes[0].path') END AS file," +
      "CASE WHEN item_type='fileChange' AND length(CAST(item_json AS BLOB))<=262144 THEN json_array_length(item_json,'$.changes') END AS changes " +
      "FROM thread_items WHERE thread_id=? AND turn_id=? AND item_type IN ('commandExecution','fileChange','mcpToolCall','webSearch','sleep') " +
      "ORDER BY rollout_ordinal DESC LIMIT 24");
    return {close:()=>db.close(), excerpt:(thread,expected)=>{
      const key = storageKey(home,thread,db);
      if (!key) return '';
      const turn = latest.get(key);
      if (!turn || !expected || stamp(turn.started_at)*1000 !== expected ||
          (thread.status === 'active' && turn.status !== 'inProgress')) return '';
      return publicLine(db,key,turn);
    }, lookup:thread=>{
      const key = storageKey(home,thread,db);
      if (!key) return null;
      const turn = latest.get(key);
      if (!turn) return null;
      const events = trace.all(key,turn.turn_id);
      const files = new Set();
      let commands = 0, succeeded = 0, failed = 0, changes = 0;
      let lastActivity = 0;
      for (const event of events) {
        lastActivity = Math.max(lastActivity,stamp(event.created_at_ms),stamp(event.completed_at_ms));
        if (event.item_type === 'commandExecution') {
          commands++;
          if (event.code === 0 && event.state === 'completed') succeeded++;
          else if (event.state === 'failed' || Number.isInteger(event.code) && event.code !== 0) failed++;
        }
        if (event.item_type === 'fileChange' && event.state === 'completed') {
          changes += typeof event.changes === 'number' && Number.isSafeInteger(event.changes) ? event.changes : 0;
          if (typeof event.file !== 'string' || !path.isAbsolute(thread.cwd)) continue;
          const rel = safePath(path.relative(thread.cwd,path.resolve(thread.cwd,event.file)));
          if (rel && files.size < 5) files.add(rel);
        }
      }
      return {state:turn.status, startedAt:stamp(turn.started_at)*1000, finishedAt:stamp(turn.completed_at)*1000,
        answered:!!turn.answered, lastActivity, commands,succeeded,failed,changes,files:[...files],
        sleeping:events[0]?.item_type === 'sleep' && !events[0].completed_at_ms};
    }};
  } catch { db?.close(); return null; }
}

function stamp(value) {
  return Number.isSafeInteger(value) && value > 0 && value < 8_640_000_000_000_000 ? value : 0;
}
function describe(thread, turn) {
  const group = projectGroup(thread.cwd);
  const project = catalog.safeText(path.basename(thread.cwd),90) || '未分组';
  let state = 'unknown';
  if (thread.status === 'systemError') state = 'failed';
  else if (thread.status === 'active') {
    state = thread.flags.includes('waitingOnApproval') ? 'approval' :
      thread.flags.includes('waitingOnUserInput') ? 'input' : 'active';
  } else if (turn && ['inProgress','failed','completed','interrupted'].includes(turn.state)) {
    state = turn.state === 'inProgress' && turn.sleeping ? 'sleeping' : turn.state;
  } else if (thread.status === 'idle') state = 'idle';
  // A new live turn can precede its persisted index. Do not attribute the
  // previous delivery or earlier approvals to a fresh run.
  const evidence = thread.status === 'active' && turn?.state !== 'inProgress' ? null : turn;
  return {id:thread.id, title:thread.title, group, project, state, evidence,
    updatedAt:Math.max(stamp(thread.updatedAt),evidence?.startedAt || 0,evidence?.lastActivity || 0,evidence?.finishedAt || 0)};
}

/** @param {Awaited<ReturnType<typeof catalog.read>>} source @param {AbortSignal} [signal] */
async function projectCatalog({home, threads, limited}, signal) {
  const index = turnIndex(home);
  const rows = [];
  let missing = 0;
  try {
    for (const thread of threads) {
      if (signal?.aborted) break;
      let turn = null;
      try { turn = index?.lookup(thread); } catch { /* No inference from a failed lookup. */ }
      if (!turn) missing++;
      rows.push(describe(thread,turn || null));
      if (rows.length % 4 === 0) await yieldToUI();
    }
  } finally { index?.close(); }
  return {rows,limited,missing,updatedAt:Date.now()};
}

// The only navigable target is an existing thread returned to this window.
// Validate scope again on click in case the account or archive changed.
/**
 * @param {{getFocusedWindow:()=>any,shell?:{openExternal?:(url:string)=>Promise<unknown>},
 *   isInternalUrl?:(url:string)=>boolean, read?:typeof catalog.read}} options
 */
function createHandler({getFocusedWindow, shell, isInternalUrl, read = catalog.read}) {
  const windows = new WeakMap();
  return async (event, action, threadId) => {
    const sender = event.sender;
    const trusted = () => sender?.mainFrame && event.senderFrame === sender.mainFrame && isInternalUrl?.(event.senderFrame.url);
    if (!trusted()) return null;
    let connection = windows.get(sender);
    if (action === 'disconnect') {
      connection?.controller.abort();
      if (connection) sender.removeListener('destroyed',connection.dispose);
      windows.delete(sender);
      return {ok:true};
    }
    if (action === 'list') {
      if (!connection) {
        connection = {controller:new AbortController(),ids:new Map()};
        windows.set(sender,connection);
        const current = connection;
        current.dispose = () => current.controller.abort();
        sender.once('destroyed',current.dispose);
      }
      if (connection.pending) return connection.pending;
      const signal = connection.controller.signal;
      connection.pending = (async()=>{
        try {
          const result = await projectCatalog(await read({signal}),signal);
          if (signal.aborted || !trusted()) return null;
          connection.ids = new Map(result.rows.map(row=>[row.id,row.evidence?.startedAt]));
          return {ok:true,...result};
        } catch (error) {
          connection.ids.clear();
          return {ok:false,error:error?.message?.startsWith('未找到受支持') || error?.message?.startsWith('无法确认 Codex') ?
            error.message : '无法读取当前账号的 Codex 会话，请检查本机登录状态后刷新。'};
        } finally { connection.pending = null; }
      })();
      return connection.pending;
    }
    const allowed = () => catalog.isId(threadId) && connection?.ids.has(threadId) &&
      !connection.controller.signal.aborted && getFocusedWindow()?.webContents === sender && trusted();
    if (!['open','excerpt'].includes(action) || !allowed()) return null;
    try {
      const expected = connection.ids.get(threadId);
      const fresh = await read({only:threadId,signal:connection.controller.signal});
      const thread = fresh.threads.find(t=>t.id===threadId);
      if (!allowed() || !thread) return {ok:false,error:'该会话已不可用，请刷新收件箱。'};
      if (action === 'excerpt') {
        const index = turnIndex(fresh.home);
        try {
          const excerpt = index?.excerpt(thread,expected);
          return excerpt ? {ok:true,excerpt} : {ok:false,error:'没有可显示的本轮进展，或会话已更新。'};
        } finally { index?.close(); }
      }
      if (!shell?.openExternal) return null;
      await shell.openExternal('codex://threads/'+threadId);
      return {ok:true};
    } catch { return {ok:false,error:'无法打开原会话。请确认本机 Codex 已安装并登录。'}; }
  };
}

module.exports = {projectCatalog,createHandler,projectGroup};
