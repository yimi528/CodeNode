'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { Worker } = require('node:worker_threads');

const digest = text => createHash('sha256').update(text).digest('hex');
const validId = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
function cacheDirectory(root, userData) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('工程目录无效');
  return path.join(userData, 'architecture', digest(path.resolve(root)));
}

function peersFor(root,userData) {
  return require('./recentProjects.cjs').read(userData).flatMap(entry=>entry ? [entry.root] : []).filter(dir=>path.isAbsolute(dir) && dir!==root).sort();
}
function bindingsFor(dir) {
  try { return JSON.parse(require('node:fs').readFileSync(path.join(dir,'bindings.json'),'utf8')); }
  catch(error) { if(error.code==='ENOENT') return {}; throw error; }
}
function bind(root,userData,key,target) {
  if (typeof key!=='string' || key.length>8192 || !peersFor(root,userData).includes(target)) throw new Error('请选择已导入的目标项目');
  const dir=cacheDirectory(root,userData);
  require('./atomicFile.cjs').atomicWriteFile(path.join(dir,'bindings.json'),JSON.stringify({...bindingsFor(dir),[key]:target}));
  return {ok:true};
}
async function scan(root, userData, referenceOnly = false) {
  const cacheDir = cacheDirectory(root, userData);
  const entry = path.join(__dirname, 'architectureIndex.cjs').replace(/app\.asar(?=[/\\])/, 'app.asar.unpacked');
  return new Promise((resolve, reject) => {
    const worker = new Worker(entry, { workerData: { architecture: true, root, cacheDir, referenceOnly, peers:peersFor(root,userData), bindings:bindingsFor(cacheDir) } });
    const timer = setTimeout(() => { reject(new Error('架构索引生成超时')); void worker.terminate(); }, 30000);
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => { clearTimeout(timer); reject(new Error('架构索引进程已退出')); });
  });
}

async function inspect(root, userData, indexId, sourceDigest) {
  if (indexId === null && sourceDigest == null) return scan(root, userData);
  if (!validId(indexId)) throw new Error('架构快照标识无效');
  const dir = cacheDirectory(root, userData);
  const index = JSON.parse(await fs.readFile(path.join(dir, indexId + '.json'), 'utf8'));
  if (index.indexId !== indexId) throw new Error('架构快照标识不匹配');
  if (sourceDigest == null) return { ok: true, indexId, schemaVersion:index.schemaVersion, commit: index.commit, replay: index.replay, workspace:index.workspace };
  if (!validId(sourceDigest) || !(index.replay?.sections.flat().some(site => site.digest === sourceDigest) || index.workspace?.modules.some(n=>n.files.some(s=>s.digest===sourceDigest)) || index.workspace?.links.some(e=>e.relations.some(r=>r.evidence.some(s=>s.digest===sourceDigest))))) {
    throw new Error('源码未包含在本次快照中');
  }
  const text = await fs.readFile(path.join(dir, 'sources', sourceDigest), 'utf8');
  if (digest(text) !== sourceDigest) throw new Error('快照源码校验失败');
  return { ok: true, text };
}
// Read only existing snapshots. A history query must never trigger a scan of
// other recently opened projects. Make the selected version explicit.
async function localModules(root, userData, indexId) {
  const dir = cacheDirectory(root,userData);
  if (!indexId) {
    const candidates = (await fs.readdir(dir,{withFileTypes:true}))
      .filter(e=>e.isFile() && /^[0-9a-f]{64}\.json$/.test(e.name));
    let latest = -1;
    for (const entry of candidates) {
      const stat = await fs.lstat(path.join(dir,entry.name));
      if (stat.mtimeMs > latest) { latest = stat.mtimeMs; indexId=entry.name.slice(0,-5); }
    }
  }
  if (!validId(indexId)) throw Error('没有可用架构快照');
  const {workspace,schemaVersion} = await inspect(root,userData,indexId,null);
  const modules = workspace.modules.filter(n=>n.kind==='module');
  const ids = new Set(modules.map(n=>n.id));
  return {indexId, schemaVersion, modules, links:workspace.links.filter(e=>ids.has(e.from)&&ids.has(e.to))};
}

async function versions(root,userData) {
  const dir=cacheDirectory(root,userData);
  const files=await fs.readdir(dir,{withFileTypes:true});
  const rows=[];
  for (const file of files) {
    if (!file.isFile() || !/^[0-9a-f]{64}\.json$/.test(file.name)) continue;
    const stat=await fs.lstat(path.join(dir,file.name));
    if (stat.isFile()) rows.push({id:file.name.slice(0,-5),savedAt:stat.mtimeMs});
  }
  rows.sort((a,b)=>b.savedAt-a.savedAt || a.id.localeCompare(b.id));
  return {rows:rows.slice(0,100),truncated:rows.length>100};
}

// Only compare typed local module links in two immutable snapshots. No scan,
// current source substitution or attribution to a particular run.
async function compare(root,userData,beforeId,afterId) {
  if (!validId(beforeId) || !validId(afterId) || beforeId===afterId) throw Error('请选择两个不同的架构版本');
  const [before,after]=await Promise.all([localModules(root,userData,beforeId),localModules(root,userData,afterId)]);
  if (!Number.isSafeInteger(before.schemaVersion) || before.schemaVersion!==after.schemaVersion) throw Error('快照结构不可比');
  function edges(snapshot) {
    const names=new Map();
    for (const m of snapshot.modules) {
      if (!m.root || path.resolve(m.root)!==path.resolve(root) || typeof m.name!=='string' || m.id!=='module:'+m.name)
        throw Error('快照所属项目不一致');
      names.set(m.id,m.name);
    }
    const links=new Map();
    for (const edge of snapshot.links) {
      if (!Array.isArray(edge.relations) || !edge.relations.length || typeof edge.kind!=='string') throw Error('快照的依赖证据不完整');
      const key=JSON.stringify([edge.from,edge.to,edge.kind]);
      links.set(key,{from:names.get(edge.from),to:names.get(edge.to),kind:edge.kind,count:edge.relations.length});
    }
    return links;
  }
  const old=edges(before), next=edges(after);
  const rows=[];
  for (const key of new Set([...old.keys(),...next.keys()])) {
    const a=old.get(key),b=next.get(key);
    if (a?.count===b?.count) continue;
    const {from,to,kind}=b || a;
    rows.push({from,to,kind,before:a?.count||0,after:b?.count||0,change:!a?'added':!b?'removed':'count'});
  }
  return {beforeId,afterId,rows:rows.slice(0,250),count:rows.length,truncated:rows.length>250};
}
module.exports = { scan, inspect, bind, localModules, versions, compare };
