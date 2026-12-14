'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isSensitivePath } = require('./tools/fsCore.cjs');
const { redact } = require('./redaction.cjs');

// Take references from the final, budgeted context. Never copy decision text
// or the user's prompt into the history index.
function decisionRefs(context) {
  const decisions = new Map();
  for (const item of [...(context.decisions || []), ...(context.handoff?.decisions || [])]) {
    if (item?.status && item.status !== 'resolved') continue;
    if (typeof item?.id !== 'string' || !/^[\w.-]{1,120}$/.test(item.id) || redact(item.id) !== item.id) continue;
    if (!Number.isSafeInteger(item.revision) || item.revision < 1) continue;
    decisions.set(item.id, { id: item.id, revision: item.revision });
  }
  return [...decisions.values()];
}

function decisionsNow(root, record) {
  if (!record.goalId || !record.decisions?.length) return [];
  let current;
  try {
    const data = require('./goalStore.cjs').read(root);
    current = new Map(data.decisions.filter(d => d.goalId === record.goalId && d.status === 'resolved')
      .map(d => [d.id, d.revision || 1]));
  } catch { /* unreadable project data cannot validate a historical reference */ }
  return record.decisions.map(ref => ({
    ...ref, currentRevision: current?.get(ref.id) ?? null,
  }));
}

// File checks are deliberately limited to recorded paths. Never scan the
// repository, follow links, run commands, or treat a matching file as a test.
async function compareFile(root, file, budget) {
  if (!file.after && file.kind !== 'deleted') return 'unknown';
  if (isSensitivePath(file.path) || file.path.split('/').some(s => !s || s === '.' || s === '..' || s.startsWith('.git') || s === '.codenode')) return 'unknown';
  let target = root;
  try {
    for (const part of file.path.split('/')) {
      target = path.join(target, part);
      const stat = await fs.promises.lstat(target);
      if (stat.isSymbolicLink()) return 'unknown';
    }
    if (file.kind === 'deleted') return 'changed';
    if (await fs.promises.realpath(target) !== target) return 'unknown';
    const stat = await fs.promises.lstat(target);
    if (!stat.isFile() || stat.size > budget.bytes) return 'unknown';
    const handle = await fs.promises.open(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | fs.constants.O_NONBLOCK);
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size !== stat.size) return 'unknown';
      budget.bytes -= stat.size;
      const buffer = Buffer.alloc(stat.size + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead !== stat.size || (await handle.stat()).mtimeMs !== opened.mtimeMs) return 'unknown';
      const digest = createHash('sha256').update(buffer.subarray(0, bytesRead)).digest('hex');
      return digest === file.after ? 'matched' : 'changed';
    } finally { await handle.close(); }
  } catch (error) {
    if (error.code === 'ENOENT') return file.kind === 'deleted' ? 'matched' : 'changed';
    return 'unknown';
  }
}

async function inspect(root, record) {
  const decisions = decisionsNow(root, record);
  const budget = { bytes: 8 * 1024 * 1024 };
  const files = [];
  for (const file of record.files) {
    const current = record.finishedAt && files.length < 64 ? await compareFile(root, file, budget) : 'unknown';
    files.push({ ...file, current });
  }
  let acceptance=record.acceptance;
  if (acceptance?.verified) {
    const {inputProof,...historical}=acceptance;
    const current=record.rolledBack?'changed':await require('./acceptanceProof.cjs').compare(root,inputProof);
    acceptance={...historical,current};
  }
  return { ...record, acceptance, decisions, files };
}

module.exports = { decisionRefs, inspect };
