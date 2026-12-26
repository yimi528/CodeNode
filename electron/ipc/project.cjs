/**
 * 工程侧通道：graph:save / graph:open、project:choose / create / list / read / write / search /
 * project:run / run:start / run:stop / run:input、project:save / load、extensions:list。
 *
 * 这一组连同它专用的一整套 helper（目录遍历、路径边界、命令白名单与流式执行、审计写入）一起搬出来：
 * 它们此前散在 main.cjs 里，且只被这几条通道使用 —— 留在原处只会让"工程命令怎么被执行"这件事
 * 被窗口逻辑淹没。
 *
 * 依赖：Node 内建与 cnode/toolkit/ragIndex 之类的无状态模块本模块自己 require；
 * 带状态的应用单例（sandbox 执行隔离策略）与 Electron 的 dialog/窗口句柄由 register(ctx) 注入。
 */

const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');

const cnode = require('../cnode.cjs');
const { workspaceCanvas, readBinding } = require('../workspaceCanvas.cjs');
const toolkit = require('../tools/toolkit.cjs');
const ragIndex = require('../rag/index.cjs');
const runStore = require('../runStore.cjs');
const agent = require('../agent.cjs');
const recentProjects = require('../recentProjects.cjs');
const { isBinaryPath } = require('../tools/fsCore.cjs');
const { isDocumentFile, MAX_TEXT_CHARS } = require('../tools/impl/documentText.cjs');
const { runFsTask } = require('../tools/fsRunner.cjs');

const PREVIEW_IMAGE_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.avif': 'image/avif',
};
const LEGACY_OFFICE_EXTENSIONS = new Set(['.doc', '.xls', '.ppt']);

const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'target',
  'out',
  'build',
  '.idea',
  '.vscode',
  '.codenode',
  '.cache',
  '.next',
  '.obsidian',
  'logs',
]);

const PROJECT_COMMANDS = new Set([
  'npm', 'npx', 'node', 'git', 'python', 'python3', 'py', 'java', 'javac',
  'mvn', 'mvnw', 'mvnw.cmd', 'gradle', 'gradlew', 'gradlew.bat', 'go', 'cargo',
  'cmd', 'powershell', 'pwsh',
]);

/** 终端会话：sessionId → { sessionId, child, timer, done }（project:run:start/stop/input 共享） */
const projectProcesses = new Map();

async function walkProject(root) {
  const files = [];
  const queue = [''];
  const MAX = 20000;
  while (queue.length && files.length < MAX) {
    const relDir = queue.shift() || '';
    const absDir = path.join(root, relDir);
    let items;
    try {
      items = await fsp.readdir(absDir, { withFileTypes: true });
    } catch (error) {
      if (!relDir) throw error;
      continue;
    }
    for (const it of items) {
      if (IGNORE_DIRS.has(it.name)) continue;
      const rel = relDir ? `${relDir}/${it.name}` : it.name;
      const abs = path.join(absDir, it.name);
      if (it.isDirectory()) {
        queue.push(rel);
      } else if (it.isFile()) {
        if (files.length >= MAX) break;
        let size = 0;
        try {
          size = (await fsp.stat(abs)).size;
        } catch {}
        files.push({ relPath: rel, size });
      }
    }
  }
  files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return files;
}

function safeProjectPath(root, relPath) {
  const resolvedRoot = path.resolve(root);
  const full = path.resolve(root, relPath);
  const relative = path.relative(resolvedRoot, full);
  return relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ? null : full;
}

async function resolvePreviewPath(root, full) {
  const [realRoot, realFile] = await Promise.all([fsp.realpath(root), fsp.realpath(full)]);
  if (!safeProjectPath(realRoot, realFile)) throw new Error('路径越界');
  return realFile;
}

function splitProjectCommand(command) {
  const tokens = [];
  let current = '';
  let quote = '';
  for (const c of String(command || '')) {
    if ((c === '"' || c === "'") && !quote) { quote = c; continue; }
    if (c === quote) { quote = ''; continue; }
    if (/\s/.test(c) && !quote) {
      if (current) { tokens.push(current); current = ''; }
    } else current += c;
  }
  if (current) tokens.push(current);
  return tokens;
}

function decodeProcessOutput(buf) {
  try {
    const text = Buffer.from(buf || '').toString('utf8');
    return text.includes('\uFFFD') ? Buffer.from(buf || '').toString('latin1') : text;
  } catch { return String(buf || ''); }
}

/** 工程审计：写到 <root>/.codenode/audit.jsonl（脱敏后），失败不抛 */
function auditLog(projectRoot, entry) {
  try {
    if (!projectRoot) return;
    const dir = path.join(projectRoot, '.codenode');
    require('fs').mkdirSync(dir, { recursive: true });
    const redacted = agent.redactSecrets(String(entry || ''));
    runStore.appendJsonl(path.join(dir, 'audit.jsonl'), { ts: new Date().toISOString(), entry: redacted });
    // S8：审计也进统一流（同一条内容，不再要求回放时去翻第五个文件）
    require('../eventBus.cjs').bridge(projectRoot, 'audit', { entry: redacted });
  } catch {}
}

/**
 * @param {{
 *   ipcMain: import('electron').IpcMain,
 *   dialog: import('electron').Dialog,
 *   shell?: Pick<typeof import('electron').shell, 'openPath'> & Partial<Pick<typeof import('electron').shell, 'openExternal'>>,
 *   isInternalUrl?: (url:string) => boolean,
 *   getFocusedWindow: () => import('electron').BrowserWindow | null,
 *   sandbox: any,
 *   runWorkflowChat: (event: any, payload: any) => Promise<any>,
 *   userDataDir?: () => string,
 * }} ctx
 */
function register(ctx) {
  const { ipcMain, dialog, shell, getFocusedWindow, sandbox, runWorkflowChat } = ctx;
  const userDataDir = ctx.userDataDir || (() => process.cwd());

  /** 与 Agent 工具共用同一套执行隔离策略（同一把锁，不留后门） */
  function spawnProjectProcess(tokens, base, cwd) {
    const env = { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
    const policy = sandbox.currentPolicy(null);
    if (process.platform === 'win32' || (base !== 'powershell' && base !== 'pwsh' && base !== 'cmd')) {
      // 需要交互式 stdin：Windows Job 代理会接管 stdin，故这里只在不干扰 stdio 的包装后端下隔离，
      // 其余情况如实降级并写审计（见 sandbox.guardedInteractiveSpawn）
      return sandbox.guardedInteractiveSpawn({ file: tokens[0], args: tokens.slice(1) }, { cwd, env, policy });
    }
    const raw = tokens.slice(1).join(' ');
    if (base === 'cmd') return sandbox.guardedInteractiveSpawn({ file: '/bin/sh', args: ['-lc', raw] }, { cwd, env, policy });
    const sleep = raw.match(/Start-Sleep\s+(?:-Seconds\s+)?(\d+)/i);
    const output = raw.match(/Write-Output\s+(.+)$/i);
    const parts = [];
    if (sleep) parts.push('sleep ' + Math.min(3600, Number(sleep[1])));
    if (output) parts.push("printf '%s\\n' '" + output[1].trim().replace(/^['"]|['"]$/g, '').replace(/'/g, "'\\''") + "'");
    return sandbox.guardedInteractiveSpawn({ file: '/bin/sh', args: ['-lc', parts.join('; ') || 'true'] }, { cwd, env, policy });
  }

  function runProjectCommand(root, command, timeoutSeconds = 120) {
    const tokens = splitProjectCommand(command);
    const base = ((tokens[0] || '').replace(/\\/g, '/').split('/').pop() || '').toLowerCase();
    if (!tokens.length) return Promise.resolve({ ok: false, error: '命令为空' });
    if (!PROJECT_COMMANDS.has(base)) return Promise.resolve({ ok: false, error: `命令不在白名单：${tokens[0]}` });
    const cwd = path.resolve(root || '.');
    let child;
    try {
      child = spawnProjectProcess(tokens, base, cwd);
    } catch (e) {
      return Promise.resolve({ ok: false, error: String((e && e.message) || e) });
    }
    return new Promise((resolve) => {
      let output = '';
      let settled = false;
      const finish = (result) => { if (settled) return; settled = true; resolve(result); };
      const append = (data) => { output += decodeProcessOutput(data); if (output.length > 120000) output = output.slice(-120000); };
      child.stdout?.on('data', append);
      child.stderr?.on('data', append);
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        finish({ ok: false, output: output + '\n…（命令超时，已终止）', exitCode: -1, timedOut: true, error: '执行超时' });
      }, Math.max(1, Number(timeoutSeconds) || 120) * 1000);
      child.on('error', (e) => { clearTimeout(timer); finish({ ok: false, output, exitCode: -1, error: String((e && e.message) || e) }); });
      child.on('close', (exitCode) => { clearTimeout(timer); finish({ ok: exitCode === 0, output, exitCode }); });
    });
  }

  function startProjectStream(event, root, command, timeoutSeconds = 180) {
    const tokens = splitProjectCommand(command);
    const base = ((tokens[0] || '').replace(/\\/g, '/').split('/').pop() || '').toLowerCase();
    if (!tokens.length) return { ok: false, error: '命令为空' };
    if (!PROJECT_COMMANDS.has(base)) return { ok: false, error: `命令不在白名单：${tokens[0]}` };
    const sessionId = 'term-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    const cwd = path.resolve(root || '.');
    let child;
    try { child = spawnProjectProcess(tokens, base, cwd); }
    catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    /** @type {{sessionId: string, child: any, timer: any, done: boolean}} */
    const job = { sessionId, child, timer: null, done: false };
    projectProcesses.set(sessionId, job);
    const send = (payload) => { try { if (!event.sender.isDestroyed()) event.sender.send('project:run:event', { sessionId, ...payload }); } catch {} };
    const finish = (payload) => {
      if (job.done) return;
      job.done = true;
      if (job.timer) clearTimeout(job.timer);
      projectProcesses.delete(sessionId);
      send(payload);
    };
    const output = (data) => send({ kind: 'output', text: decodeProcessOutput(data) });
    child.stdout?.on('data', output);
    child.stderr?.on('data', output);
    job.timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish({ kind: 'done', exitCode: -1, timedOut: true, error: '执行超时' }); }, Math.max(1, Number(timeoutSeconds) || 180) * 1000);
    child.on('error', (e) => finish({ kind: 'error', exitCode: -1, error: String((e && e.message) || e) }));
    child.on('close', (exitCode) => finish({ kind: 'done', exitCode }));
    return { ok: true, sessionId };
  }

  ipcMain.handle('graph:save', async (_event, payload) => {
    const { canceled, filePath } = await dialog.showSaveDialog(/** @type {any} */ (getFocusedWindow()), {
      title: '另存为 CodeNode 工程',
      defaultPath: payload?.manifest?.template ? 'workflow-template.cnode' : 'workflow.cnode',
      filters: [{ name: 'CodeNode 工程文件', extensions: ['cnode'] }],
    });
    if (canceled || !filePath) return { ok: false };
    try {
      const root = path.dirname(filePath);
      const template = !!payload?.manifest?.template;
      const bound = template ? readBinding(root) : workspaceCanvas(root, filePath, path.basename(filePath));
      if (bound && (template ? bound === filePath : bound !== filePath)) throw Error('当前工作区已绑定画布：' + bound);
      require('../atomicFile.cjs').atomicWriteFile(filePath, cnode.encodeCnode(payload));
      return { ok: true, filePath };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle('graph:open', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(/** @type {any} */ (getFocusedWindow()), {
      title: '打开 CodeNode 工程',
      filters: [{ name: 'CodeNode 工程文件', extensions: ['cnode'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths[0]) return { ok: false };
    try {
      const data = fs.readFileSync(filePaths[0]);
      const dec = cnode.decodeCnode(data);
      if (!dec.ok) return { ok: false, filePath: filePaths[0], error: dec.error };
      return {
        ok: true,
        filePath: filePaths[0],
        data: {
          graph: dec.graph,
          workspace: dec.workspace,
          manifest: dec.manifest,
          canvases: dec.canvases || null,
          checkpoints: dec.checkpoints || null,
          warnings: dec.warnings,
        },
      };
    } catch (e) {
      return { ok: false, filePath: filePaths[0], error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle('project:choose', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(/** @type {any} */ (getFocusedWindow()), {
      title: '打开工作区文件夹',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (canceled || !filePaths[0]) return { ok: false };
    return { ok: true, root: filePaths[0] };
  });

  ipcMain.handle('project:create-draft', async () => {
    const drafts = path.join(userDataDir(), 'canvas-drafts');
    await fsp.mkdir(drafts, { recursive: true });
    const root = await fsp.mkdtemp(path.join(drafts, 'canvas-'));
    const filePath = path.join(root, '未命名画布.cnode');
    await fsp.writeFile(filePath, cnode.encodeCnode({ graph: { revision: 1, nodes: [], edges: [] } }));
    workspaceCanvas(root, filePath);
    return { root, filePath };
  });

  ipcMain.handle('project:create', async (_event, currentFile) => {
    const { canceled, filePath } = await dialog.showSaveDialog(/** @type {any} */ (getFocusedWindow()), {
      title: '新建 CodeNode 项目',
      defaultPath: '未命名项目.cnode',
      filters: [{ name: 'CodeNode 工程文件', extensions: ['cnode'] }],
    });
    if (canceled || !filePath) return { ok: false };
    try {
      if (typeof currentFile === 'string' && currentFile && fs.existsSync(filePath) && fs.existsSync(currentFile)) {
        const selected = fs.statSync(filePath);
        const current = fs.statSync(currentFile);
        if (selected.dev === current.dev && selected.ino === current.ino) {
          return { ok: false, error: '请选择其他位置，当前工程正在打开。' };
        }
      }
      const buf = cnode.encodeCnode({
        graph: { revision: 1, nodes: [], edges: [] },
        workspace: { viewport: { x: 0, y: 0, zoom: 1 } },
      });
      const root = path.dirname(filePath);
      // An existing Windows drive root can reject mkdir even with recursive: true.
      if (!fs.existsSync(root)) fs.mkdirSync(root, { recursive: true });
      const bound = readBinding(root);
      if (bound) return { ok: false, error: '该工作区已绑定画布，请打开工作区：' + bound };
      fs.writeFileSync(filePath, buf, { flag: 'wx' });
      workspaceCanvas(root, filePath);
      return { ok: true, filePath, root };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle('project:recent-list', async () => {
    try { return { ok: true, projects: recentProjects.read(userDataDir()) }; }
    catch (error) { return { ok: false, projects: [], error: String(error && error.message || error) }; }
  });
  ipcMain.handle('project:recent-remember', async (_event, entry) => {
    try { return { ok: true, projects: recentProjects.remember(userDataDir(), entry) }; }
    catch (error) { return { ok: false, projects: [], error: String(error && error.message || error) }; }
  });
  ipcMain.handle('project:recent-forget', async (_event, entry) => {
    try { return { ok: true, projects: recentProjects.forget(userDataDir(), entry) }; }
    catch (error) { return { ok: false, projects: [], error: String(error && error.message || error) }; }
  });
  ipcMain.handle('project:recent-clear', async () => {
    try { return { ok: true, projects: recentProjects.clear(userDataDir()) }; }
    catch (error) { return { ok: false, projects: [], error: String(error && error.message || error) }; }
  });

  // Bind history reads to a project successfully listed by this renderer.
  const opened = new WeakMap();
  ipcMain.handle('project:codex-inbox', require('../codexInbox.cjs').createHandler(ctx));
  // The inbox may read a limited projection of recent workspaces only.
  // Never grant history, execution or file access as a side effect of listing.
  ipcMain.handle('project:inbox', async (event, root) => {
    try {
      if (!event.sender?.mainFrame || event.senderFrame !== event.sender.mainFrame ||
          typeof root !== 'string' || !path.isAbsolute(root)) return null;
      const allowed = () => opened.get(event.sender) === root ||
        recentProjects.read(userDataDir()).some(entry => entry?.root === root);
      if (!allowed()) return null;
      const actual = await fsp.realpath(root);
      if (!(await fsp.stat(actual)).isDirectory()) return null;
      const result = await require('../taskInbox.cjs').read(actual);
      return allowed() && event.senderFrame === event.sender.mainFrame && await fsp.realpath(root) === actual
        ? {...result,group:require('../codexInbox.cjs').projectGroup(actual)} : null;
    } catch { return null; }
  });
  // One immutable snapshot per renderer keeps pagination consistent while
  // the journal is still growing. A newer read invalidates older cursors.
  const snapshots = new WeakMap();
  ipcMain.handle('project:history', async (event, root, action, input) => {
    try {
      const actual = fs.realpathSync(root);
      if (opened.get(event.sender) !== actual || !input || typeof input !== 'object') return null;
      const history = require('../projectHistory.cjs');
      let result;
      if (action === 'remove') {
        const window=getFocusedWindow();
        if (!window || window.webContents!==event.sender || event.senderFrame!==event.sender.mainFrame ||
            !history.validId(input.runId)) return null;
        const summary=require('../projectMemory.cjs').read(actual,input.runId,false);
        if (!summary.saved || !summary.finishedAt) return null;
        const answer=await dialog.showMessageBox(window,{
          type:'warning',buttons:['取消','移除摘要'],defaultId:0,cancelId:0,
          message:'从项目历史移除此运行摘要？',
          detail:path.basename(actual)+' · '+input.runId+'\n将清除项目历史中的这一条摘要和检索索引，不能撤销。原对话、工程、运行日志和决定仍保留。'
        });
        if (answer.response!==1) return {removed:false,cancelled:true};
        if (opened.get(event.sender)!==actual || window.isDestroyed() || window.webContents!==event.sender ||
            event.senderFrame!==event.sender.mainFrame) return null;
        snapshots.delete(event.sender);
        result=history.remove(actual,input.runId,summary.digest);
      }
      else if (action === 'architecture-versions') result=await architecture.versions(root,userDataDir());
      else if (action === 'architecture-compare') result=await architecture.compare(root,userDataDir(),input.beforeId,input.afterId);
      else if (action === 'search') {
        result = input.moduleId ? await history.queryModule(root, userDataDir(), input)
          : await history.query(actual, { ...input, scope: undefined });
      } else if (action === 'handoff') result = await history.handoff(actual,input.runId);
      else if (action === 'decision') result = history.decisions(actual,input).rows[0] || null;
      else return null;
      return opened.get(event.sender) === actual ? result : null;
    } catch { return null; }
  });
  ipcMain.handle('project:execution', async (event, root, id, cursor) => {
    try {
      const actual = fs.realpathSync(root);
      if (opened.get(event.sender) !== actual) return null;
      const { page } = require('../executionTimeline.cjs');
      if (cursor) {
        const last = snapshots.get(event.sender);
        return last?.root === actual && last.record.runId === id ? page(last.record, cursor) : null;
      }
      const record = require('../projectMemory.cjs').read(actual, id);
      const evidence = await require('../executionEvidence.cjs').inspect(actual, record);
      if (opened.get(event.sender) !== actual) return null;
      if (evidence.calls.length > 200) snapshots.set(event.sender, { root: actual, record: evidence });
      return page(evidence);
    } catch { return null; }
  });
  ipcMain.handle('project:list', async (_event, root) => {
    try {
      const files = await walkProject(root);
      if (_event?.sender) opened.set(_event.sender, fs.realpathSync(root));
      return { ok: true, files };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle('project:read', async (_event, root, relPath, options) => {
    try {
      const requested = safeProjectPath(root, relPath);
      if (!requested) {
        return { ok: false, error: '路径越界' };
      }
      const full = options?.preview ? await resolvePreviewPath(root, requested) : requested;
      const ext = path.extname(requested).toLowerCase();
      const imageMime = PREVIEW_IMAGE_MIME[ext];
      if (options?.binary && !imageMime) return { ok: false, error: '不是支持的图片格式：' + (ext || '未知') };
      if (imageMime && (options?.binary || options?.preview)) {
        const MAX_IMG = 8 * 1024 * 1024;
        const stat = await fsp.stat(full);
        if (stat.size > MAX_IMG) {
          const message = `图片过大（${(stat.size / 1048576).toFixed(1)}MB，上限 8MB）`;
          return options?.preview ? { ok: true, preview: { kind: 'image', message } } : { ok: false, error: message };
        }
        const buf = await fsp.readFile(full);
        const dataUrl = `data:${imageMime};base64,${buf.toString('base64')}`;
        return { ok: true, dataUrl, bytes: buf.length, mtimeMs: stat.mtimeMs,
          ...(options?.preview ? { preview: { kind: 'image', dataUrl } } : {}) };
      }
      const stat = await fsp.stat(full);
      if (options?.preview) {
        if (ext === '.cnode') return { ok: true, mtimeMs: stat.mtimeMs };
        if (LEGACY_OFFICE_EXTENSIONS.has(ext)) {
          return { ok: true, preview: { kind: 'document', message: '旧版 Office 文件可使用系统应用打开。' } };
        }
        if (isDocumentFile(requested)) {
          const task = ext === '.pdf' ? 'readPdfText' : 'readOfficeText';
          const { result } = await runFsTask(task, { path: full });
          if (result?.ok) {
            return { ok: true, content: result.text.slice(0, MAX_TEXT_CHARS),
              truncated: !!result.truncated || result.text.length > MAX_TEXT_CHARS,
              mtimeMs: stat.mtimeMs, preview: { kind: 'document' } };
          }
          const message = result?.errorKind === 'too-large' ? `文件超过 ${result.limitMb} MB 的预览上限。` : '无法提取可预览的文字。';
          return { ok: true, preview: { kind: 'document', message } };
        }
        if (isBinaryPath(requested)) return { ok: true, preview: { kind: 'unsupported' } };
      }
      const MAX = 1024 * 1024;
      const bytes = await fsp.readFile(full);
      if (options?.preview && bytes.includes(0)) return { ok: true, preview: { kind: 'unsupported' } };
      const buf = bytes.toString('utf8');
      const truncated = buf.length > MAX;
      return { ok: true, content: truncated ? buf.slice(0, MAX) : buf, truncated, mtimeMs: stat.mtimeMs };
    } catch {
      return { ok: false, error: '无法读取（可能为二进制文件）' };
    }
  });

  ipcMain.handle('project:open-document', async (_event, root, relPath) => {
    if (!shell) return { ok: false, error: '系统无法打开此文档' };
    try {
      const requested = safeProjectPath(root, relPath);
      if (!requested || (!isDocumentFile(requested) && !LEGACY_OFFICE_EXTENSIONS.has(path.extname(requested).toLowerCase()))) {
        return { ok: false, error: '无法打开此文档' };
      }
      const full = await resolvePreviewPath(root, requested);
      if (path.extname(full).toLowerCase() !== path.extname(requested).toLowerCase() || !(await fsp.stat(full)).isFile()) {
        return { ok: false, error: '无法打开此文档' };
      }
      const error = await shell.openPath(full);
      return error ? { ok: false, error: '系统无法打开此文档' } : { ok: true };
    } catch {
      return { ok: false, error: '无法打开此文档' };
    }
  });

  ipcMain.handle('project:write', async (_event, root, relPath, content, backup = true, expectedMtimeMs) => {
    if (/\.cnode$/i.test(String(relPath || ''))) return {ok:false,error:'工程文件通过工作台修改，不能以文本保存'};
    try {
      const full = safeProjectPath(root, relPath);
      if (!full || !String(relPath || '').trim()) return { ok: false, error: '路径越界或为空' };
      const value = String(content ?? '');
      if (expectedMtimeMs != null && fs.existsSync(full)) {
        const current = (await fsp.stat(full)).mtimeMs;
        if (Math.abs(current - Number(expectedMtimeMs)) > 1) return { ok: false, conflict: true, currentContent: await fsp.readFile(full, 'utf8'), currentMtimeMs: current, error: '文件已被外部修改' };
      }
      await fsp.mkdir(path.dirname(full), { recursive: true });
      if (backup && fs.existsSync(full)) await fsp.copyFile(full, full + '.bak');
      await fsp.writeFile(full, value, 'utf-8');
      try { ragIndex.invalidateProjectIndex(root, relPath); } catch {}
      auditLog(root, `editor_write ${relPath} bytes=${Buffer.byteLength(value, 'utf8')}`);
      return { ok: true, bytes: Buffer.byteLength(value, 'utf8'), mtimeMs: (await fsp.stat(full)).mtimeMs };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle('project:search', async (_event, root, query, maxResults = 80) => {
    try {
      const needle = String(query || '').trim().toLowerCase();
      if (!needle) return { ok: true, matches: [] };
      const limit = Math.max(1, Number(maxResults) || 80);
      const files = await walkProject(root);
      const matches = [];
      for (const file of files) {
        if (matches.length >= limit) break;
        if (file.size > 1024 * 1024) continue;
        const full = safeProjectPath(root, file.relPath);
        if (!full) continue;
        let content;
        try { content = await fsp.readFile(full, 'utf8'); } catch { continue; }
        if (content.includes('\u0000')) continue;
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length && matches.length < limit; i++) {
          if (lines[i].toLowerCase().includes(needle)) {
            matches.push({ path: file.relPath, line: i + 1, text: lines[i].trim().slice(0, 220) });
          }
        }
      }
      return { ok: true, matches };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle('project:run', async (_event, root, command, timeoutSeconds) => {
    return runProjectCommand(root || '.', command, timeoutSeconds);
  });

  const architecture = require('../architectureService.cjs');
  ipcMain.handle('project:architecture-bind', (_event, root, key, target) => {
    try { return architecture.bind(root, userDataDir(), key, target); }
    catch (error) { return { ok: false, error: String(error.message) }; }
  });
  ipcMain.handle('project:architecture', async (_event, root, indexId, sourceDigest) => {
    try { return await architecture.inspect(root, userDataDir(), indexId, sourceDigest); }
    catch (error) { return { ok: false, error: error.code === 'ENOENT' ? '找不到该版本的快照或源码' : String(error.message) }; }
  });

  ipcMain.handle('project:workflow-state', (_event, root, workflowId, request) => {
    return require('../workflowState.cjs').dispatch(root, workflowId, request);
  });

  ipcMain.handle('project:workflow-execute', async (event, root, workflowId, request) => {
    const focused = getFocusedWindow();
    if (!focused || event.sender !== focused.webContents || (event.senderFrame && event.senderFrame !== focused.webContents.mainFrame)) {
      return { ok: false, error: '工作流执行请求必须来自当前主窗口主 frame' };
    }
    const graph = request && request.graph;
    const host = {
      captureArchitecture: async () => (await architecture.scan(root, userDataDir(), true)).indexId || null,
      ownerAlive: () => !event.sender.isDestroyed() && (!event.senderFrame || !event.senderFrame.isDestroyed()),
      confirm: async (info) => {
        if (!host.ownerAlive()) return false;
        const result = await dialog.showMessageBox(focused, {
          type: 'warning', title: '确认工作流节点执行',
          message: String(info.label || '工作流节点'),
          detail: (info.review ? '之前执行结果可能未知，需要先核对副作用。\n' : '') + '可能写入：' + String(info.writeScope || '未声明'),
          buttons: ['取消', '确认执行'], defaultId: 0, cancelId: 0,
        });
        return result.response === 1 && host.ownerAlive();
      },
      run: async (node, fullGraph, state, attemptId) => {
        const data = node.data || {};
        const trellisBinding = data.trellis ? require('../trellis/canvas.cjs').resolveBinding(root, data.trellis) : null;
        const prompt = String(data.prompt || '').trim();
        const explicit = prompt.match(/^(?:run:|\$)\s*(.+)$/i);
        const command = explicit && explicit[1] ? explicit[1].trim() : /^(npm|npx|node|git|python3?|py|java|javac|mvn|mvnw|gradle|go|cargo|cmd|powershell|pwsh)\b/i.test(prompt) ? prompt : '';
        if (node.type === 'file' || node.type === 'image' || node.type === 'object') {
          return { ok: true, output: '资料：' + String(data.filePath || data.imagePath || data.objectName || data.label || node.id) };
        }
        if (['start', 'end', 'scope', 'vector'].includes(node.type || '')) return { ok: true, output: '结构节点已通过' };
        if (command && !trellisBinding) {
          const response = await runProjectCommand(root, command, 180);
          return { ok: !!response.ok, output: '运行：' + command + '\n' + String(response.output || response.error || '') };
        }
        if (!prompt || !['task', 'stage', 'tool'].includes(node.type || '')) return { ok: false, output: '无执行内容：该节点需要填写 Prompt 或命令' };
        if (typeof runWorkflowChat !== 'function') return { ok: false, output: 'Agent 工作流执行器未接线' };
        const input = state.selectedInputs[node.id] || [];
        const upstreamIds = new Set(input.map(item => item.id));
        const attachments = [];
        for (const source of fullGraph.nodes) {
          if (!upstreamIds.has(source.id)) continue;
          const name = String(source.data.label || source.id);
          if (source.type === 'file' && typeof source.data.content === 'string' && source.data.content.length) {
            const mime = 'text/plain';
            attachments.push({ name, mime, dataUrl: 'data:' + mime + ';base64,' + Buffer.from(source.data.content).toString('base64') });
          } else if (source.type === 'image' && typeof source.data.dataUrl === 'string') {
            const mime = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(source.data.dataUrl)?.[1];
            if (mime) attachments.push({ name, mime, dataUrl: source.data.dataUrl });
          }
        }
        const normalized = require('../attachments.cjs').normalizeAttachments(attachments);
        if (!normalized.ok) return { ok: false, output: '无法读取上游资料：' + normalized.error };
        const modeInstruction = trellisBinding ? '' : node.type === 'stage'
          ? '请在当前 Agent 支持时委派子代理执行，并汇总其结果。'
          : node.type === 'tool' ? '请根据指令实际调用对应的工具并返回结果。' : '';
        const response = await runWorkflowChat(event, {
          projectRoot: root,
          trellisBinding,
          attachments: normalized.attachments,
          sessionId: workflowId,
          prompt: `你正在执行一个画布工作流阶段。请先理解任务，再实际使用可用工具完成它。${modeInstruction}\n\n阶段：${String(data.label || node.id)}\n任务要求：\n${prompt}\n\n上游阶段交付：\n${input.map((item) => item.id + ': ' + item.output).join('\n') || '无'}\n\n交付名称：${String(data.outputName || data.label || node.id)}\n完成条件：${String(data.completionCondition || '返回执行结果与验证信息')}\n允许或预期写入范围：${String(data.writeScope || '未声明')}\n\n任务完成后，请用通俗中文给用户一份简洁但具体的阶段总结，严格按以下标题组织：\n要解决的问题：说明本阶段要处理什么。\n做了什么：列出实际完成的关键动作和产物。\n解决方法：说明采用了什么思路、工具或步骤，为什么这样处理。\n结果与验证：说明得到什么结果、做过哪些检查及其结果；没有验证就明确写“未验证”。\n遗留事项：说明尚未解决或需要用户确认的内容；没有则写“无”。\n总结只写本轮实际执行和工具结果能够支持的事实；不要把计划说成已完成，不要猜测，也不要堆砌未解释的技术术语。`,
          history: [], canvasSummary: JSON.stringify(fullGraph.nodes.map((item) => ({ id: item.id, type: item.type, label: item.data?.label, status: item.data?.status }))),
          nodeId: node.id, requestId: 'workflow-' + attemptId,
          document: { root: fullGraph },
        });
        return { ok: !!response.ok && response.aborted !== true, output: 'Agent：' + String(response.reply || response.error || '无返回内容') };
      },
    };
    return require('../workflowState.cjs').execute(root, workflowId, request, host);
  });

  ipcMain.handle('project:run:start', async (event, root, command, timeoutSeconds) => {
    return startProjectStream(event, root || '.', command, timeoutSeconds);
  });

  ipcMain.handle('project:run:stop', async (_event, sessionId) => {
    const job = projectProcesses.get(String(sessionId || ''));
    if (!job) return { ok: false };
    try { job.child.kill('SIGTERM'); } catch {}
    return { ok: true };
  });

  ipcMain.handle('project:run:input', async (_event, sessionId, input) => {
    const job = projectProcesses.get(String(sessionId || ''));
    if (!job || job.done || !job.child?.stdin?.writable) return { ok: false };
    try { job.child.stdin.write(String(input ?? '') + '\n'); return { ok: true }; } catch { return { ok: false }; }
  });

  ipcMain.handle('skills:install-github', (_event, root, link, selected) =>
    require('../tools/githubSkill.cjs').install(root, link, selected, require('electron').net.fetch));
  ipcMain.handle('extensions:add', (_event,root,input) => require('../tools/extensionSetup.cjs').add(root,input));

  ipcMain.handle('extensions:list', async (_event, root) => {
    const builtinRegistry = toolkit.buildDefaultRegistryWithConfig({});
    const builtins = builtinRegistry.listTools().map((tool) => {
      const descriptor = builtinRegistry.descriptorOf(tool.name);
      return {
      name: tool.name,
      kind: '内置工具',
      description: tool.description,
      enabled: true,
      source: 'CodeNode Toolkit',
      contract: descriptor ? {
        explicit: descriptor.source === 'explicit',
        outputSchema: descriptor.outputSchema != null,
        readOnly: descriptor.readOnly === true,
        timeoutMs: descriptor.timeoutMs == null ? null : descriptor.timeoutMs,
      } : undefined,
      };
    });
    const files = [
      root && path.join(root, '.codenode', 'extensions.json'),
      root && path.join(root, 'config', 'extensions.json'),
    ].filter(Boolean);
    for (const file of files) {
      try {
        const parsed = JSON.parse(await fsp.readFile(file, 'utf8'));
        const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.extensions) ? parsed.extensions : [];
        for (const item of list) {
          if (!item || !item.name) continue;
          builtins.push({
            name: String(item.name),
            kind: String(item.kind || '项目扩展'),
            description: String(item.description || ''),
            enabled: item.enabled !== false,
            source: file,
            contract: {
              explicit: true,
              outputSchema: !!(item.outputSchema),
              readOnly: item.readOnly === true,
              timeoutMs: Number.isFinite(Number(item.timeoutMs)) ? Number(item.timeoutMs) : null,
            },
          });
        }
        break;
      } catch {}
    }
    return { ok: true, extensions: builtins };
  });

  ipcMain.handle('project:save', async (_event, target, payload) => {
    try {
      if (!target) return { ok: false, error: '未指定保存位置' };
      const isFile = String(target).toLowerCase().endsWith('.cnode') && !fs.statSync(target, { throwIfNoEntry:false })?.isDirectory();
      const filePath = isFile ? path.resolve(target) : path.join(path.resolve(target), 'workflow.cnode');
      const root = path.dirname(filePath);
      if (!fs.existsSync(root)) fs.mkdirSync(root, { recursive: true });
      const bound = workspaceCanvas(root, isFile ? filePath : undefined, path.basename(filePath));
      if (isFile && bound && bound !== filePath) throw Error('当前工作区已绑定画布：' + bound);
      require('../atomicFile.cjs').atomicWriteFile(bound, cnode.encodeCnode(payload));
      return { ok: true, filePath: bound };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle('project:load', async (_event, target) => {
    try {
      let filePath = path.resolve(target);
      if (fs.statSync(filePath).isDirectory()) {
        filePath = readBinding(filePath) || workspaceCanvas(filePath,
          recentProjects.read(userDataDir()).find(entry => entry?.root === filePath)?.file);
      }
      const data = fs.readFileSync(filePath);
      const dec = cnode.decodeCnode(data);
      if (!dec.ok) return { ok: false, error: dec.error };
      return {
        ok: true,
        filePath,
        data: {
          graph: dec.graph,
          workspace: dec.workspace,
          manifest: dec.manifest,
          canvases: dec.canvases || null,
          checkpoints: dec.checkpoints || null,
          warnings: dec.warnings,
        },
      };
    } catch (error) {
      return { ok: false, error: String(error.message || error) };
    }
  });
}

module.exports = { register, auditLog, safeProjectPath, walkProject, splitProjectCommand };
