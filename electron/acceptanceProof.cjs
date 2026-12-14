'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {safePath} = require('./executionTimeline.cjs');
const {shouldSkipDir} = require('./tools/fsCore.cjs');
const digest = entries => createHash('sha256').update(JSON.stringify([...entries].sort())).digest('hex');
const validHash = s => typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
const validPath = s => s==='.' || (typeof s==='string' && safePath(s)===s && !s.split('/').some(p=>p.startsWith('.git') || p==='.cache'));

function clean(proof) {
  if (![1,2].includes(proof?.version) || !validHash(proof.hash) ||
      !Array.isArray(proof.inputs) || !proof.inputs.length || proof.inputs.length>128 ||
      !proof.inputs.every(validPath)) return null;
  return {version:proof.version,hash:proof.hash,inputs:[...new Set(proof.inputs)]};
}

function capture(root, inputs, entries) {
  const relative = name => path.relative(root,path.resolve(root,name)).split(path.sep).join('/') || '.';
  const rows=[...entries].map(([file,value])=>[relative(file),value]);
  if (!rows.every(([file])=>validPath(file))) return null;
  return clean({version:2,hash:digest(rows),inputs:[...new Set(inputs.map(relative))]});
}

// Legacy fingerprints used absolute paths. Use only the original input names
// from the matching frozen contract. Never execute or export its commands.
function legacy(frozen, report) {
  try {
    if (!validHash(report?.contractHash) || frozen?.contractHash!==report.contractHash) return null;
    const {artifacts,checks}=frozen.contract;
    return clean({version:1,hash:report.fingerprint,inputs:[...new Set([
      ...artifacts.map(a=>a.path), ...checks.flatMap(c=>c.inputs),
    ])]});
  } catch {return null;}
}

async function compare(root,proof) {
  const rows=new Map();
  let remaining=8*1024*1024, count=0;
  async function visit(relative) {
    if (rows.has(relative)) return;
    if (++count>256 || !validPath(relative)) throw Error('范围无法完整核对');
    const file=path.resolve(root,relative);
    let stat;
    try {
      let current=root;
      for (const part of relative.split('/')) {
        current=path.join(current,part);
        stat=await fs.promises.lstat(current);
        if (stat.isSymbolicLink()) throw Error('路径含链接');
      }
    } catch (e) {
      if (e.code!=='ENOENT') throw e;
      rows.set(relative,null);
      return;
    }
    if (!stat || await fs.promises.realpath(file)!==file) throw Error('路径无效');
    if (stat.isDirectory()) {
      rows.set(relative,'directory');
      const dir=await fs.promises.opendir(file);
      for await (const item of dir) {
        if (shouldSkipDir(item.name) || ['.codenode','.cache'].includes(item.name)) continue;
        await visit(path.posix.join(relative,item.name));
      }
      if ((await fs.promises.lstat(file)).mtimeMs!==stat.mtimeMs) throw Error('目录已变化');
      return;
    }
    if (!stat.isFile() || (remaining-=stat.size)<0) throw Error('文件超限');
    const handle=await fs.promises.open(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW||0) | fs.constants.O_NONBLOCK);
    try {
      const opened=await handle.stat();
      if (!opened.isFile() || opened.dev!==stat.dev || opened.ino!==stat.ino || opened.size!==stat.size) throw Error('文件已变化');
      const buffer=Buffer.alloc(stat.size+1);
      const {bytesRead}=await handle.read(buffer,0,buffer.length,0);
      if (bytesRead!==stat.size || (await handle.stat()).ctimeMs!==stat.ctimeMs) throw Error('文件已变化');
      rows.set(relative,createHash('sha256').update(buffer.subarray(0,bytesRead)).digest('hex'));
    } finally {await handle.close();}
  }
  try {
    const checked=clean(proof);
    if (!checked) return 'unknown';
    root=await fs.promises.realpath(root);
    for (const input of checked.inputs) await visit(input);
    if (checked.version===2) return digest(rows)===checked.hash?'matched':'changed';
    const roots=[root];
    // Alternative spellings are used only for hashing, never for file access.
    if (process.platform==='darwin' && /^\/private\/(var|tmp)\//.test(root)) roots.push(root.slice(8));
    return roots.some(dir=>digest([...rows].map(([f,h])=>[path.resolve(dir,f),h]))===checked.hash)?'matched':'unknown';
  } catch {return 'unknown';}
}
module.exports={clean,capture,legacy,compare};
