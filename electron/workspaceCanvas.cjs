'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { encodeCnode } = require('./cnode.cjs');

function bindingFile(root) {
  const dir = path.join(root, '.codenode');
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw Error('工作区配置路径不是目录：' + dir);
  return path.join(dir, 'canvas.json');
}

function readBinding(root) {
  const binding = bindingFile(root);
  const stat = fs.lstatSync(binding, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw Error('工作区画布绑定无效：' + binding);
  const name = JSON.parse(fs.readFileSync(binding, 'utf8')).file;
  if (typeof name !== 'string' || /[/\\]/.test(name) || !name.toLowerCase().endsWith('.cnode') || path.basename(name) !== name) {
    throw Error('工作区画布文件名无效：' + binding);
  }
  const canvas = path.join(root, name);
  if (!fs.lstatSync(canvas, { throwIfNoEntry: false })?.isFile()) throw Error('找不到工作区已绑定的画布：' + canvas);
  return canvas;
}

// Publish a complete file only if another opener has not already created it.
function createOnce(target, data) {
  const temp = target + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, data, { flag: 'wx' });
    try { fs.linkSync(temp, target); }
    catch (error) {
      if (error.code === 'EEXIST') return;
      if (!['ENOTSUP','EOPNOTSUPP','EPERM','ENOSYS'].includes(error.code)) throw error;
      try { fs.copyFileSync(temp, target, fs.constants.COPYFILE_EXCL); }
      catch (copyError) { if (copyError.code !== 'EEXIST') throw copyError; }
    }
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}

function workspaceCanvas(root, preferred, newName = 'workflow.cnode') {
  root = path.resolve(root);
  const bound = readBinding(root);
  if (bound) return bound;
  const files = fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.cnode$/i.test(entry.name)).map(entry => path.join(root, entry.name)).sort();
  if (path.basename(newName) !== newName || !newName.toLowerCase().endsWith('.cnode')) throw Error('无效的画布文件名');
  const fallback = path.join(root, 'workflow.cnode');
  const canvas = [preferred, fallback].find(candidate => files.includes(candidate)) || files[0] || path.join(root, newName);
  if (!files.includes(canvas)) createOnce(canvas, encodeCnode({ graph: { nodes: [], edges: [] } }));
  if (!fs.lstatSync(canvas).isFile()) throw Error('无法绑定画布：' + canvas);
  const binding = bindingFile(root);
  fs.mkdirSync(path.dirname(binding), { recursive: true });
  createOnce(binding, JSON.stringify({ file: path.basename(canvas) }) + '\n');
  const winner = readBinding(root);
  if (!winner) throw Error('未能保存工作区画布绑定');
  return winner;
}

module.exports = { workspaceCanvas, readBinding };
