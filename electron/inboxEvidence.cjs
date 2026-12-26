'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {shouldSkipDir, isSensitivePath} = require('./tools/fsCore.cjs');
const {evidenceStatus} = require('./goalStore.cjs');
const {snapshotFiles, snapshotBytes} = require('../config/agent.backends.json');
const fsp = fs.promises;
const cache = new Map();
const version = s => [s.dev, s.ino, s.size, s.ctimeMs, s.mtimeMs].join(':');

// Mirror workspaceDiff.capture + goalStore.fingerprint off the synchronous
// IPC path. Retain only file versions and digests. An incomplete scan must
// never validate a completed goal, even if the retained subset still matches.
async function fingerprint(root) {
  const previous = cache.get(root);
  const next = new Map(), entries = new Map();
  let bytes = 0;
  async function visit(relative) {
    const base = path.join(root,relative);
    const parent = await fsp.lstat(base);
    if (!parent.isDirectory() || await fsp.realpath(base) !== base) throw Error('目录不可核对');
    const dir = await fsp.opendir(base);
    for await (const child of dir) {
      const key = path.posix.join(relative, child.name);
      if (child.isSymbolicLink()) throw Error('路径含链接');
      if (child.isDirectory()) {
        if (!shouldSkipDir(child.name) && !['.codenode','release','.cache'].includes(child.name)) await visit(key);
        continue;
      }
      if (!child.isFile() || isSensitivePath(key)) continue;
      if (entries.size >= snapshotFiles) throw Error('文件数量超限');
      const file = path.join(base,child.name);
      const stat = await fsp.lstat(file);
      if (!stat.isFile() || (bytes += stat.size) > snapshotBytes) throw Error('文件不可核对');
      const stamp = version(stat);
      let hit = previous?.get(key);
      if (hit?.stamp !== stamp) {
        const handle = await fsp.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | fs.constants.O_NONBLOCK);
        try {
          if (version(await handle.stat()) !== stamp) throw Error('文件已变化');
          const digest = createHash('sha256');
          let read = 0;
          for await (const chunk of handle.createReadStream({autoClose:false})) {
            if ((read += chunk.length) > stat.size) throw Error('文件已变化');
            digest.update(chunk);
          }
          if (read !== stat.size || version(await handle.stat()) !== stamp) throw Error('文件已变化');
          hit = {stamp, hash:digest.digest('hex')};
        } finally { await handle.close(); }
      }
      entries.set(key,hit.hash);
      next.set(key,hit);
    }
    if (version(await fsp.lstat(base)) !== version(parent)) throw Error('目录已变化');
  }
  try {
    await visit('');
    cache.delete(root);
    if (cache.size >= 8) cache.delete(cache.keys().next().value);
    cache.set(root,next);
    return {complete:true, hash:createHash('sha256').update(JSON.stringify([...entries].sort())).digest('hex')};
  } catch { return {complete:false, hash:''}; }
}

// Keep the historical check result separate from its applicability now.
function freshness(goal, item, snapshot) {
  if (item.status !== 'passed') return 'missing';
  if (item.invalidatedAt) return 'stale';
  const current = evidenceStatus(goal,item,snapshot.hash,snapshot.complete);
  if (current.valid) return 'valid';
  if (!snapshot.complete || !item.sourceFingerprint || !item.scanComplete) return 'unknown';
  return 'stale';
}

// One valid proof per required criterion is sufficient. Keep checking the
// entire set even though the detail pane is limited to a handful of examples.
function coverage(required, proofs, title) {
  const applicable = new Map();
  // An inconclusive new proof may still be usable even when another
  // version of this criterion was explicitly invalidated.
  const priority = ['missing','stale','unknown','valid'];
  for (const {criterionId, current} of proofs) {
    const key = required.length ? criterionId : '*';
    if (priority.indexOf(current) > priority.indexOf(applicable.get(key))) applicable.set(key,current);
  }
  const ids = required.length ? required : ['*'];
  const gaps = ids.filter(id => applicable.get(id) !== 'valid');
  const first = gaps.find(id => applicable.get(id) === 'stale') ?? gaps[0];
  return {total:ids.length, valid:ids.length - gaps.length,
    status:!gaps.length ? 'valid' : applicable.get(first) || 'missing',
    missing:gaps.length ? first === '*' ? '阶段校验' : title(first) : ''};
}

module.exports = { fingerprint, freshness, coverage };
