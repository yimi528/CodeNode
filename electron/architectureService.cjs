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
  if (sourceDigest == null) return { ok: true, indexId, commit: index.commit, replay: index.replay, workspace:index.workspace };
  if (!validId(sourceDigest) || !(index.replay?.sections.flat().some(site => site.digest === sourceDigest) || index.workspace?.modules.some(n=>n.files.some(s=>s.digest===sourceDigest)) || index.workspace?.links.some(e=>e.relations.some(r=>r.evidence.some(s=>s.digest===sourceDigest))))) {
    throw new Error('源码未包含在本次快照中');
  }
  const text = await fs.readFile(path.join(dir, 'sources', sourceDigest), 'utf8');
  if (digest(text) !== sourceDigest) throw new Error('快照源码校验失败');
  return { ok: true, text };
}
module.exports = { scan, inspect, bind };
