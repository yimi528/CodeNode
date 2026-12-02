'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const yaml = require('js-yaml');
const setup = require('./extensionSetup.cjs');

const MiB = 1024 * 1024;
const encodePath = parts => parts.map(encodeURIComponent).join('/');

function parseLink(input) {
  let url;
  try { url = new URL(input); } catch { throw Error('请输入完整的 GitHub HTTPS 链接'); }
  const raw = url.hostname === 'raw.githubusercontent.com';
  if ((!raw && url.hostname !== 'github.com') || url.protocol !== 'https:' || url.port || url.username || url.password) {
    throw Error('仅支持公开的 GitHub HTTPS 链接');
  }
  const [owner, repoPart = '', ...tail] = url.pathname.replace(/^\/|\/$/g, '').split('/').map(decodeURIComponent);
  const repo = repoPart.replace(/\.git$/, '');
  if (![owner, repo].every(value => /^[\w.-]+$/.test(value) && !/^\.+$/.test(value))) throw Error('链接中缺少有效的 GitHub 仓库名');
  const mode = raw ? 'blob' : tail.shift();
  if (raw && tail[0] === 'refs' && ['heads', 'tags'].includes(tail[1])) tail.splice(0, 2);
  if (mode && (!['tree', 'blob'].includes(mode) || !tail.length)) throw Error('请使用仓库、技能目录或 SKILL.md 的链接');
  if (mode === 'blob' && tail.at(-1) !== 'SKILL.md') throw Error('文件链接必须指向 SKILL.md');
  return { owner, repo, tail, mode };
}

async function read(url, fetcher, signal, limit, accept = 'application/json') {
  const response = await fetcher(url, { signal, redirect: 'error', headers: { Accept: accept } });
  if (!response.ok) {
    await response.body?.cancel();
    const hint = { 404: '找不到公开仓库、分支或文件', 403: 'GitHub 拒绝访问或请求次数已达上限', 429: 'GitHub 请求过于频繁，请稍后重试' };
    throw Object.assign(Error(hint[response.status] || 'GitHub 请求失败（' + response.status + '）'), {status: response.status});
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw Error('GitHub 返回的数据超过大小限制');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function resolveTree(link, fetcher, signal) {
  const api = 'https://api.github.com/repos/' + encodePath([link.owner, link.repo]);
  // GitHub URLs do not delimit the end of a branch name when it contains slashes.
  const count = link.mode === 'blob' ? link.tail.length - 1 : link.tail.length;
  for (let length = link.mode ? 1 : 0; length <= count; length++) {
    const ref = link.tail.slice(0, length).join('/') || 'HEAD';
    let commit;
    try {
      commit = (await read(api + '/commits/' + encodeURIComponent(ref), fetcher, signal, 256, 'application/vnd.github.sha')).toString().trim();
    } catch (err) {
      if (err.status === 404 || err.status === 422) continue;
      throw err;
    }
    if (!/^[a-f\d]{40}$/i.test(commit)) throw Error('GitHub 返回了无效的版本号');
    const data = JSON.parse((await read(api + '/git/trees/' + commit + '?recursive=1', fetcher, signal, 10 * MiB)).toString());
    if (data.truncated) throw Error('仓库文件目录过大，无法完整读取');
    const location = link.tail.slice(length).join('/');
    if (!location || data.tree.some(entry => entry.path === location)) return {tree: data.tree, commit, location};
  }
  throw Error('找不到该公开仓库、分支或技能路径，请检查链接');
}

function parseSkill(bytes, fallback) {
  const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes).replace(/\r\n/g, '\n');
  const front = /^---[^\S\n]*\n([\s\S]*?)\n---[^\S\n]*(?:\n|$)/.exec(text);
  const meta = front ? yaml.load(front[1], {schema: yaml.FAILSAFE_SCHEMA}) : {};
  const body = text.slice(front?.[0].length || 0).trim();
  if (!body) throw Error('SKILL.md 缺少技能指令');
  const name = (typeof meta?.name === 'string' ? meta.name : fallback).trim();
  if (!/^[\p{L}\p{N}_-]{1,80}$/u.test(name)) throw Error('SKILL.md 的技能名称无效');
  return { name, body, description: typeof meta?.description === 'string' ? meta.description.trim() : '' };
}

function safeFile(relative) {
  return relative.split('/').every(part => part && part !== '.' && part !== '..' &&
    !/[<>:"\\|?*\x00-\x1f]|[. ]$/.test(part) && !/^(?:\.git|con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));
}

async function install(root, input, selected = '', fetcher = fetch) {
  const staged = [];
  try {
    const loc = setup.targetFor(root);
    const link = parseLink(input);
    const signal = AbortSignal.timeout(300000);
    const {tree, commit, location} = await resolveTree(link, fetcher, signal);
    const exact = link.mode === 'blob' ? location : (location ? location + '/' : '') + 'SKILL.md';
    const manifests = tree.filter(entry => /^(100644|100755)$/.test(entry.mode) && path.posix.basename(entry.path) === 'SKILL.md');
    const hasExact = location && manifests.some(entry => entry.path === exact);
    const candidates = hasExact ? [exact] : manifests.map(entry => entry.path)
      .filter(file => !location || file.startsWith(location + '/')).sort();
    if (!candidates.length) throw Error('这个位置没有找到 SKILL.md，请检查技能目录');
    if (selected && !candidates.includes(selected)) throw Error('该链接下没有找到指定技能');
    const targets = selected ? [selected] : candidates;
    const installed = require('./extensions.cjs').readManifest(loc.root);
    const sources = new Set(installed.filter(item => item.kind === 'skills').map(item => item.githubSource));
    const entries = [];
    const parent = path.join(loc.root, '.codenode', 'skills');
    const prefixes = new Set(manifests.map(entry => path.posix.dirname(entry.path)));
    let totalBytes = 0;
    async function download(entry) {
      const url = 'https://raw.githubusercontent.com/' + encodePath([link.owner, link.repo, commit, ...entry.path.split('/')]);
      const bytes = await read(url, fetcher, signal, entry.size, '*/*');
      if (bytes.length !== entry.size) throw Error('技能文件下载不完整，请重试');
      return bytes;
    }

    for (const manifest of targets) {
      const githubSource = 'https://github.com/' + encodePath([link.owner, link.repo, 'blob', commit, ...manifest.split('/')]);
      if (sources.has(githubSource)) continue;
      const prefix = manifest.slice(0, -'SKILL.md'.length);
      const files = tree.filter(entry => {
        if (entry.type === 'tree' || !entry.path.startsWith(prefix)) return false;
        // Each file belongs to its nearest skill directory.
        let dir = path.posix.dirname(entry.path);
        while (dir !== '.' && !prefixes.has(dir)) dir = path.posix.dirname(dir);
        return dir === path.posix.dirname(manifest);
      });
      const bytesInSkill = files.reduce((sum, entry) => sum + (entry.size || 0), 0);
      totalBytes += bytesInSkill;
      if (files.length > 500 || bytesInSkill > 32 * MiB || totalBytes > 128 * MiB) throw Error('下载内容过大，请使用具体技能链接');
      for (const e of files) {
        if (!safeFile(e.path.slice(prefix.length)) || !['100644','100755'].includes(e.mode)) throw Error('技能目录中含有不支持的文件路径、符号链接或子模块');
        if (!Number.isSafeInteger(e.size) || e.size < 0 || e.size > 8 * MiB) throw Error('技能文件超过大小限制');
      }
      const bytes = await download(files.find(e => e.path === manifest));
      const skill = parseSkill(bytes, prefix.split('/').filter(Boolean).pop() || link.repo);
      await fs.mkdir(parent, {recursive: true});
      if (await fs.realpath(parent) !== parent) throw Error('技能安装目录不能是符号链接');
      const bundle = await fs.mkdtemp(path.join(parent, skill.name + '-'));
      staged.push(bundle);
      async function save(entry) {
        const target = path.join(bundle, entry.path.slice(prefix.length));
        await fs.mkdir(path.dirname(target), {recursive: true});
        await fs.writeFile(target, entry.path === manifest ? bytes : await download(entry), {
          flag: 'wx', mode: entry.mode === '100755' ? 0o700 : 0o600,
        });
      }
      for (let start = 0; start < files.length; start += 6) {
        const writes = await Promise.allSettled(files.slice(start, start + 6).map(save));
        const failure = writes.find(write => write.status === 'rejected');
        if (failure?.status === 'rejected') throw failure.reason;
      }
      const relative = path.relative(loc.root, bundle).split(path.sep).join('/');
      entries.push({kind: 'skills', name: skill.name, description: skill.description,
        instructions: '技能目录（相对于项目根目录）：' + relative + '/\n\n' + skill.body, readOnly: true, githubSource});
    }
    if (entries.length) {
      const result = await setup.add(loc.root, entries);
      if (!result.ok) throw Error(result.error);
      staged.length = 0;
    }
    return {ok: true, names: entries.map(entry => entry.name), name: entries[0]?.name};
  } catch (err) {
    return {ok: false, error: err.name === 'TimeoutError' ? 'GitHub 下载超时，请重试' : err.message || 'GitHub 安装失败'};
  } finally {
    await Promise.all(staged.map(dir => fs.rm(dir, {recursive: true, force: true})));
  }
}
module.exports = {install};
