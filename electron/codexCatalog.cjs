'use strict';

// One short-lived, read-only App Server client per refresh. The renderer
// cannot provide a binary, working directory, JSON-RPC method or arguments.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFile, spawn} = require('node:child_process');
const {promisify} = require('node:util');
const {redact} = require('./redaction.cjs');
const exec = promisify(execFile);
const isId = value => typeof value === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const MAX_THREADS = 100;
const MAX_RESPONSE = 6 * 1024 * 1024;
const TIMEOUT = 15_000;
const cliPaths = [
  '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
  '/Applications/Codex.app/Contents/Resources/codex',
  '/opt/homebrew/bin/codex','/usr/local/bin/codex','/usr/bin/codex',
];

function safeText(value, max = 140) {
  return typeof value === 'string' ? redact(value).replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]+/g,' ').trim().slice(0,max) : '';
}

function runtime() {
  const cli = cliPaths.find(file => {
    try { return fs.statSync(file).isFile() && !!(fs.statSync(file).mode & 0o111); }
    catch { return false; }
  });
  if (!cli) throw Error('未找到受支持的本机 Codex CLI，请检查桌面应用是否已安装。');
  const home = path.join(os.homedir(),'.codex');
  // No inherited model credentials, command hooks, NODE_OPTIONS or remote
  // endpoint overrides. Only use the local desktop profile.
  const env = {HOME:os.homedir(), CODEX_HOME:home, TMPDIR:os.tmpdir(), LANG:'en_US.UTF-8',
    PATH:'/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin'};
  return {cli,home,env};
}

let schemaKey = '';
async function checkSchema(cli,env,cwd) {
  const stat = await fs.promises.stat(cli);
  const key = [cli,stat.dev,stat.ino,stat.size,stat.ctimeMs].join(':');
  if (key === schemaKey) return;
  // Older servers can silently ignore unknown parameters. Verify the exact
  // installed schema before making ANY request for thread metadata.
  try {
    const out = path.join(cwd,'schema');
    await exec(cli,['app-server','generate-ts','--out',out],{cwd,env,timeout:TIMEOUT,maxBuffer:256*1024});
    const params = await fs.promises.readFile(path.join(out,'v2','ThreadListParams.ts'),'utf8');
    if (!/currentAccountOnly\??:\s*boolean/.test(params) || !/useStateDbOnly\??:\s*boolean/.test(params) ||
        !/includedThreadIds\??:/.test(params)) throw Error();
    schemaKey = key;
  } catch { throw Error('无法确认 Codex 支持当前账号过滤，已停止读取。请检查或更新本机 Codex。'); }
}

/** @typedef {{id:string,title:string,cwd:string,updatedAt:number,status:string,flags:string[],rollout?:string}} CatalogEntry */
/** @typedef {{threads:CatalogEntry[],limited:boolean}} Catalog */
/** @returns {Promise<Catalog>} */
function query(child, only, signal) {
  return new Promise((resolve,reject) => {
    let done = false, bytes = 0, tail = '', initialized = false;
    const timer = setTimeout(()=>finish('Codex 查询超时，请稍后再试。'),TIMEOUT);
    const cancel = () => finish('已停止读取 Codex。');
    /** @param {string | null} error @param {Catalog} [result] */
    function finish(error, result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
      child.stdin.end();
      const stop = setTimeout(()=>{ if (child.exitCode === null) child.kill(); },1200);
      stop.unref();
      child.once('exit',()=>clearTimeout(stop));
      if (result) resolve(result); else reject(Error(error || '读取失败'));
    }
    const failed = () => finish('无法读取 Codex 会话，请检查桌面端登录状态和本机 CLI。');
    const send = msg => { if (!done) child.stdin.write(JSON.stringify(msg)+'\n'); };
    child.once('error',failed);
    child.once('close',failed);
    child.stdin.on('error',failed);
    child.stdout.on('error',failed);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>{
      if (done) return;
      if ((bytes += Buffer.byteLength(chunk)) > MAX_RESPONSE) return finish('会话列表过大，已停止读取。');
      tail += chunk;
      let index;
      while (!done && (index=tail.indexOf('\n')) !== -1) {
        const line = tail.slice(0,index).trim();
        tail = tail.slice(index+1);
        if (!line) continue;
        let message;
        try { message = JSON.parse(line); } catch { return failed(); }
        if (!message || message.method || ![1,2].includes(message.id)) continue;
        if (message.error || !message.result) return failed();
        if (message.id === 1 && !initialized) {
          initialized = true;
          send({method:'initialized'});
          send({id:2, method:'thread/list', params:{
            limit:only ? 1 : MAX_THREADS, sortKey:'updated_at', sortDirection:'desc', archived:false,
            sourceKinds:['cli','vscode','appServer'],currentAccountOnly:true, useStateDbOnly:true,
            ...(only ? {includedThreadIds:[only]} : {}),
          }});
        } else if (message.id === 2 && initialized) {
          const {data,nextCursor} = message.result;
          if (!Array.isArray(data)) return failed();
          const seen = new Set();
          const threads = [];
          for (const item of data.slice(0,MAX_THREADS)) {
            if (!isId(item?.id) || seen.has(item.id) || (only && item.id !== only) || item.ephemeral || item.archived ||
                item.parentThreadId || !['vscode','cli','appServer'].includes(item.source)) continue;
            seen.add(item.id);
            // Discard preview, git info and content. cwd and the local
            // rollout locator are used in main only, never in the renderer.
            threads.push({id:item.id,title:safeText(item.name) || '未命名会话',cwd:typeof item.cwd === 'string' ? item.cwd : '',
              rollout:typeof item.path === 'string' ? item.path : undefined,
              updatedAt:Number.isSafeInteger(item.updatedAt) ? item.updatedAt*1000 : 0,
              status:item.status?.type, flags:Array.isArray(item.status?.activeFlags) ? item.status.activeFlags : []});
          }
          finish(null,{threads,limited:!!nextCursor || data.length>MAX_THREADS});
        }
      }
    });
    if (signal?.aborted) return cancel();
    signal?.addEventListener('abort',cancel,{once:true});
    send({id:1,method:'initialize',params:{clientInfo:{name:'codenode_inbox',title:'CodeNode Inbox',version:require('../package.json').version},
      capabilities:{experimentalApi:false,requestAttestation:false}}});
  });
}

/** @param {{only?:string;signal?:AbortSignal}} [options] */
async function read({only,signal} = {}) {
  if (only !== undefined && !isId(only)) throw Error('会话编号无效。');
  const {cli,home,env} = runtime();
  const cwd = await fs.promises.mkdtemp(path.join(os.tmpdir(),'cn-codex-catalog-'));
  try {
    await checkSchema(cli,env,cwd);
    if (signal?.aborted) throw Error('已停止读取 Codex。');
    const socket = path.join(home,'app-server-control','app-server-control.sock');
    const shared = (await fs.promises.lstat(socket).catch(()=>null))?.isSocket();
    const args = shared ? ['app-server','proxy'] : ['app-server','--stdio'];
    const child = spawn(cli,args,{cwd,env,windowsHide:true,stdio:['pipe','pipe','ignore']});
    const result = await query(child,only,signal);
    return {...result,home};
  } finally {
    await fs.promises.rm(cwd,{recursive:true,force:true}).catch(()=>{});
  }
}

module.exports = {read,query,isId,safeText};
