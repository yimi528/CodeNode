const { app, ipcMain, protocol } = require('electron');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { Readable } = require('node:stream');
const mimeTypes = require('../config/canvas-media.json');

const supported = new Set(Object.keys(mimeTypes).filter(ext => !mimeTypes[ext].startsWith('image/')));
const grants = new Map();
const scheme = 'codenode-media';

function isInside(root, file) {
  const rel = path.relative(root, file);
  return rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

async function mediaFile(file) {
  const full = await fs.realpath(file);
  if (!supported.has(path.extname(full).slice(1).toLowerCase()) || !(await fs.stat(full)).isFile()) {
    throw new Error('请选择支持的音频或视频文件');
  }
  return full;
}

async function streamFile(file, request) {
  const handle = await fs.open(file, 'r');
  let streaming = false;
  try {
    const { size } = await handle.stat();
    const range = request.headers.get('range');
    let start = 0;
    let end = size - 1;
    const headers = { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes', 'Content-Type': mimeTypes[path.extname(file).slice(1).toLowerCase()] };
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match?.[1]) {
        start = Number(match[1]);
        if (match[2]) end = Math.min(end, Number(match[2]));
      } else if (match?.[2]) start = Math.max(0, size - Number(match[2]));
      else start = size;
      if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
    }
    headers['Content-Length'] = String(end - start + 1);
    const init = { status: range ? 206 : 200, headers };
    if (!size || request.method === 'HEAD') return new Response(null, init);
    const stream = handle.createReadStream({ start, end });
    streaming = true;
    return new Response(Readable.toWeb(stream), init);
  } finally {
    if (!streaming) await handle.close();
  }
}

function register() {
  app.on('web-contents-created', (_event, contents) => {
    const owner = contents.id;
    const release = () => {
      for (const [url, grant] of grants) if (grant.owner === owner) grants.delete(url);
    };
    contents.once('destroyed', release);
    contents.on('did-navigate', release);
  });
  protocol.handle(scheme, async request => {
    const grant = grants.get(request.url);
    if (!grant) return new Response(null, { status: 404 });
    try {
      const file = await mediaFile(grant.file);
      if (!isInside(grant.root, file)) return new Response(null, { status: 403 });
      return await streamFile(file, request);
    } catch { return new Response(null, { status: 404 }); }
  });
  ipcMain.handle('media:open', async (event, root, relPath) => {
    const base = await fs.realpath(root);
    const file = await mediaFile(path.resolve(base, relPath));
    if (!isInside(base, file)) throw new Error('路径越界');
    const url = scheme + '://asset/' + randomUUID();
    grants.set(url, { root: base, file, owner: event.sender.id });
    return url;
  });
  ipcMain.on('media:release', (event, url) => {
    if (grants.get(url)?.owner === event.sender.id) grants.delete(url);
  });
  ipcMain.handle('media:import', async (_event, root, source) => {
    const base = await fs.realpath(root);
    const file = await mediaFile(source);
    if (isInside(base, file)) return path.relative(base, file).split(path.sep).join('/');
    const directory = path.join(base, 'media');
    await fs.mkdir(directory, { recursive: true });
    if (await fs.realpath(directory) !== directory) throw new Error('媒体目录不能是符号链接');
    const name = path.basename(file);
    const target = path.join(directory, randomUUID() + '-' + name);
    await fs.copyFile(file, target, constants.COPYFILE_EXCL);
    return path.relative(base, target).split(path.sep).join('/');
  });
}

module.exports = { register, scheme };
