'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, dialog, ipcMain, Menu } = require('electron');
const cnode = require("../../electron/cnode.cjs");

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codenode-project-ui-'));
const projectFile = path.join(root, 'created.cnode');
const invalidFile = path.join(root, 'invalid.cnode');
process.env.CODENODE_USER_DATA_DIR = path.join(root, 'userData');
let win = null;
let firstSendCalls = 0, completeFirstSend;
if (process.platform === 'darwin') app.dock?.hide();
app.on('browser-window-created', (_event, window) => {
  win = window;
  window.show = () => {};
  window.webContents.setBackgroundThrottling(false);
});
const originalSaveDialog = dialog.showSaveDialog;
const originalOpenDialog = dialog.showOpenDialog;
dialog.showSaveDialog = async () => ({ canceled: false, filePath: projectFile });
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] });
if (process.env.CODENODE_MODELS_UI_TEST === '1') {
  require(process.env.CODENODE_UI_TEST_PACKAGE
    ? path.join(path.resolve(process.env.CODENODE_UI_TEST_PACKAGE), 'resources', 'app.asar', 'electron', 'providerModels.cjs')
    : "../../electron/providerModels.cjs").discover = async (provider, key) => {
    assert.equal(provider, 'deepseek'); assert.equal(key, 'synthetic-ui-key');
    return ['alpha', 'beta'].map((name) => ({ id: 'deepseek:' + name, model: name, label: name, provider: 'deepseek', apiBase: 'https://api.deepseek.com', contextWindow: 128000, supportsEffort: false, priceInput: 0, priceInputHit: 0, priceOutput: 0 }));
  };
}
require(process.env.CODENODE_UI_TEST_PACKAGE
  ? path.join(path.resolve(process.env.CODENODE_UI_TEST_PACKAGE), 'resources', 'app.asar', 'electron', 'main.cjs')
  : "../../electron/main.cjs");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(check, label) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(80);
  }
  throw new Error('等待超时：' + label);
}

app.whenReady().then(async () => {
  if (process.env.CODENODE_FIRST_SEND_UI_TEST === '1') {
    ipcMain.removeHandler('agent:chat');
    ipcMain.handle('agent:chat', async (_event, payload) => { firstSendCalls++; assert.equal(payload.prompt, '你好'); return await new Promise(resolve => { completeFirstSend = () => resolve({ok:true,reply:'你好，我能为你做什么？',reasoning:'',tools:[]}); }); });
  }
  try {
    await waitFor(async () => win && await win.webContents.executeJavaScript('!!document.querySelector(".canvas-wrap") && !!document.querySelector(".pp-input") && window.__codenodeUi.getState().booted').catch(() => false), '启动工作台首页');
    win.hide();
    assert.equal(await win.webContents.executeJavaScript('window.__codenodeProject.getState().root'), null);
    assert.ok(await win.webContents.executeJavaScript('!!document.querySelector(".project-navigation") && document.querySelector(\'.workbench-view-switch [aria-current="page"]\')?.ariaLabel === "切换到画布" && !document.querySelector(".conversation-right").hidden'));
    const modelFixtures = require("../../electron/modelStore.cjs").seedModels({apiKey:'synthetic-ui-key'});
    fs.mkdirSync(app.getPath('userData'),{recursive:true});
    fs.writeFileSync(path.join(app.getPath('userData'),'models.json'),JSON.stringify({models:modelFixtures,activeId:modelFixtures[0].id}));
    fs.writeFileSync(projectFile, cnode.encodeCnode({graph:{nodes:[],edges:[]}}));
    const alternateRoot = path.join(root, 'alternate-project');
    fs.mkdirSync(alternateRoot, {recursive:true});
    const alternateFile = path.join(alternateRoot, 'alternate.cnode');
    fs.writeFileSync(alternateFile, cnode.encodeCnode({graph:{nodes:[],edges:[]},canvases:{sessions:[{id:'alternate-session',label:'另一项目聊天',status:'active',createdAt:Date.now(),nodeCount:0,root:{nodes:[],edges:[]}}],messages:[]}}));
    await win.webContents.executeJavaScript('localStorage.setItem("codenode.recentProjects", '+JSON.stringify(JSON.stringify([{root:alternateRoot,file:alternateFile,name:'alternate-project',openedAt:Date.now()}]))+')');
    await win.webContents.executeJavaScript('document.querySelector(".workspace-open-folder").click()');
    await waitFor(async () => await win.webContents.executeJavaScript('!!document.querySelector(".app") && !!window.__codenodeProject.getState().root'), '新建后进入工作台');
    assert.equal(fs.existsSync(projectFile), true);
    assert.equal(cnode.decodeCnode(fs.readFileSync(projectFile)).ok, true);
    const opened = await win.webContents.executeJavaScript('({root:window.__codenodeProject.getState().root,file:window.__codenodeProject.getState().projectFile})');
    assert.equal(opened.root, root);
    assert.equal(opened.file, projectFile);
    await waitFor(() => win.webContents.executeJavaScript("!!document.querySelector('.workspace-stage-replay:not([hidden])')"), '导入后进入项目总览');
    await win.webContents.executeJavaScript("document.querySelector('button[aria-label=切换到画布]').click()");


    await waitFor(async () => await win.webContents.executeJavaScript('!!document.querySelector(".pp-input") || !!document.querySelector(".crash")'), 'Agent 侧栏');
    win.webContents.on('console-message', event => { if (event.level === 'error') console.log('RENDER ERROR', event.message); });
    const agentView = await win.webContents.executeJavaScript(`(() => { const panel=document.querySelector('.conversation-workspace'); const input=document.querySelector('.pp-input'); return { crash:document.querySelector('.crash')?.textContent, panel:panel?.getBoundingClientRect().toJSON(), input:input?.getBoundingClientRect().toJSON(), text:panel?.textContent }; })()`);
    console.log('AGENT VIEW', JSON.stringify(agentView));
    const centered = await win.webContents.executeJavaScript(`(() => { const a=document.querySelector('.conversation-right').getBoundingClientRect(), b=document.querySelector('.pp-composer').getBoundingClientRect(); return {offset:Math.abs((a.left+a.right-b.left-b.right)/2),bottom:a.bottom-b.bottom,width:b.width,sideAgent:!!document.querySelector('.side-panel .pp-input')}; })()`);
    assert.ok(centered.offset < 2 && centered.bottom < 35 && centered.width > 280 && !centered.sideAgent, 'Agent composer must remain at the bottom of the right conversation pane');

    assert.ok(!agentView.crash, agentView.crash);
    assert.ok(agentView.panel?.width >= 260 && agentView.input?.height > 0, 'Agent panel and composer must be visible');
    if (process.env.CODENODE_SIDEBAR_REMOVE_UI_TEST === '1') {
      const js = code => win.webContents.executeJavaScript(code);
      const remove = async file => {
        const row = '.project-group[data-project-path=' + JSON.stringify(file) + ']';
        await js(`document.querySelector(${JSON.stringify(row + ' summary')}).click()`);
        await js(`[...document.querySelectorAll(${JSON.stringify(row + ' .project-row-menu button')})].find(b => b.textContent === '从侧栏移除').click()`);
      };
      await js(`window.__codenodeStore.getState().addNode({id:'keep',type:'task',position:{x:0,y:0},data:{label:'保留画布节点'}}); window.__codenodeSession.getState().pushUser('待归档消息')`);
      const renderedNode = "document.querySelector('.react-flow__node[data-id=keep]')";
      await waitFor(() => js(`!!${renderedNode}`), '原项目画布节点');
      await remove(alternateFile);
      assert.equal(await js('window.__codenodeProject.getState().root'), root);
      assert.ok(await js(`!!${renderedNode}`));
      await js("document.querySelector('.chat-archive-action').click()");
      await waitFor(() => js("!document.querySelector('.chat-archive-action') && window.__codenodeUi.getState().toast?.includes('已归档')"), '归档完成');
      await js("window.__codenodeProject.setState({dirty:true,draft:'文件草稿'});window.confirm=()=>false;void 0");
      await remove(projectFile);
      assert.equal(await js('window.__codenodeProject.getState().root'), root);
      assert.ok(await js(`!!${renderedNode}`));
      await js("window.confirm=()=>true;void 0");
      await remove(projectFile);
      await waitFor(() => js(`!window.__codenodeProject.getState().root && !${renderedNode} && !document.querySelector('.project-group')`), '退出项目后清空画布与侧栏');
      assert.deepEqual(await js('window.__codenodeStore.getState().past'), []);
      assert.deepEqual(await js('window.__codenodeSession.getState().messages'), []);
      assert.equal((await js('window.codenode.listChatArchive()')).length, 1);
      assert.equal(cnode.decodeCnode(fs.readFileSync(projectFile)).graph.nodes[0].id, 'keep');
      win.webContents.reload();
      await waitFor(() => js('window.__codenodeUi?.getState().booted && !!document.querySelector(".canvas-wrap")').catch(() => false), '重启工作台');
      assert.equal(await js('window.__codenodeProject.getState().root'), null);
      await js("document.querySelector('.workspace-open-folder').click()");
      await waitFor(() => js('window.__codenodeProject.getState().projectFile === ' + JSON.stringify(projectFile)), '重新打开原工程');
      await js("document.querySelector('button[aria-label=切换到画布]').click()");
      await waitFor(() => js(`!!${renderedNode}`), '原节点重新显示');
      console.log('SIDEBAR REMOVE UI: PASS');
      app.quit();
      return;
    }
    if (process.env.CODENODE_FILE_PREVIEW_UI_TEST === '1') {
      fs.writeFileSync(path.join(root, 'readme.txt'), '文件内容直接打开');
      const fileJs = code => win.webContents.executeJavaScript(code);
      win.showInactive();
      await waitFor(() => fileJs("!document.querySelector('.startup-splash')"), '启动动画结束');
      await fileJs(`const input = document.querySelector('.pp-input'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'draft retained'); input.dispatchEvent(new Event('input', { bubbles: true }));`);
      fs.writeFileSync(path.join(root, 'preview.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1600"><rect width="2400" height="1600" fill="blue"/></svg>');
      for (const documentName of ['real-word.docx', 'real-powerpoint.pptx']) {
        fs.copyFileSync(path.join(__dirname, '../fixtures/rag-documents', documentName), path.join(root, documentName));
      }
      const pdfStream = require('node:zlib').deflateSync('BT /F1 12 Tf 50 700 Td (A readable PDF paragraph for the project file preview.) Tj ET');
      fs.writeFileSync(path.join(root, 'preview.pdf'), Buffer.concat([
        Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${pdfStream.length} /Filter /FlateDecode >>\nstream\n`),
        pdfStream, Buffer.from('\nendstream\nendobj\n'),
      ]));
      await fileJs(`window.__codenodeStore.getState().loadDocument({nodes:[{id:'preview-node',type:'task',position:{x:200,y:150},data:{label:'文件页回归测试',prompt:'验证画布隐藏',status:'pending'}}],edges:[]});window.__codenodeUi.getState().setSideTab('node');`);
      await waitFor(() => fileJs(`document.querySelector('.workspace-canvas .react-flow__node')?.getBoundingClientRect().width > 0`), '打开文件前画布节点已渲染');
      assert.ok(await fileJs(`!!document.querySelector('.node-inspector-dock .sp-tabs')`));
      assert.equal(await fileJs(`Array.from(document.querySelectorAll('.sp-tab-label')).some(label => label.textContent === '文件')`), false);
      await fileJs('window.__codenodeProject.getState().refresh()');
      await fileJs(`document.querySelector('.activity-bar button[aria-label="文件"]').click()`);
      await waitFor(() => fileJs(`!!document.querySelector('.workspace-project .pm-file[title="readme.txt"]')`), '编辑器项目树');
      assert.equal(await fileJs(`document.querySelector('.activity-bar [aria-current="page"]').ariaLabel`), '文件');
      assert.equal(await fileJs(`getComputedStyle(document.querySelector('.workspace-canvas')).display`), 'none');
      assert.equal(await fileJs(`document.querySelector('.workspace-canvas .react-flow__node').getClientRects().length`), 0);
      assert.equal(await fileJs(`document.querySelector('.conversation-right').hidden`), true);
      await fileJs(`document.querySelector('.conversation-toggle').click()`);
      await waitFor(() => fileJs(`!document.querySelector('.conversation-right').hidden`), '文件页手动展开对话');
      await fileJs(`document.querySelector('[aria-label="切换到画布"]').click()`);
      await waitFor(() => fileJs(`document.querySelector('.workspace-canvas .react-flow__node')?.getBoundingClientRect().width > 0`), '返回画布后恢复节点');
      assert.equal(await fileJs(`document.querySelector('.conversation-right').hidden`), false);
      assert.equal(await fileJs(`document.querySelector('.pp-input').value`), 'draft retained');
      await fileJs(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'p',ctrlKey:true,bubbles:true,cancelable:true}))`);
      await waitFor(() => fileJs(`!!document.querySelector('.files-workspace') && document.querySelector('.conversation-right').hidden`), '快捷键重新打开文件并默认关闭对话');

      const openPreview = fileName => fileJs(`document.querySelector('.pm-file[title="${fileName}"]').click()`);
      await openPreview('preview.svg');
      await waitFor(() => fileJs(`document.querySelector('.file-image-preview img')?.naturalWidth === 2400`), 'SVG 图片预览');
      assert.ok(await fileJs(`(() => {
        const area = document.querySelector('.file-image-preview').getBoundingClientRect();
        const image = document.querySelector('.file-image-preview img').getBoundingClientRect();
        return image.width > 0 && image.left >= area.left && image.right <= area.right && image.bottom <= area.bottom;
      })()`), '图片完整显示在预览区内');
      for (const [fileName, content] of [['real-word.docx', '法务复核'], ['real-powerpoint.pptx', '季度发布计划'], ['preview.pdf', 'A readable PDF paragraph']]) {
        await openPreview(fileName);
        await waitFor(() => fileJs(`document.querySelector('.file-document-preview')?.textContent.includes(${JSON.stringify(content)})`), `${fileName} 只读预览`);
        assert.equal(await fileJs(`!!document.querySelector('.files-document .dock-code-editor')`), false);
        assert.equal(await fileJs(`window.__codenodeProject.getState().saveSelected()`), false);
      }
      await openPreview('readme.txt');
      await waitFor(() => fileJs(`document.querySelector('.dock-code-editor')?.value === '文件内容直接打开'`), '文本编辑器显示原文');
      await fileJs(`const editor = document.querySelector('.dock-code-editor'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, '修改后的文件内容'); editor.dispatchEvent(new Event('input', { bubbles: true }));`);
      await fileJs(`document.querySelector('.dock-primary').click()`);
      await waitFor(() => fs.readFileSync(path.join(root, 'readme.txt'), 'utf8') === '修改后的文件内容', '文本文件可以保存');
      console.log('PROJECT FILE PREVIEW UI: PASS');
      app.quit();
      return;
    }
    if (process.env.CODENODE_PROJECT_SWITCH_UI_TEST === '1') {
      const js = code => win.webContents.executeJavaScript(code);
      win.showInactive();
      await waitFor(() => js("!document.querySelector('.startup-splash')"), '启动动画结束');
      const sibling = path.join(root, 'sibling.cnode');
      const readme = path.join(root, 'preview-current.txt');
      const session = (id, label, content) => ({
        id, label, status: 'active', root: { nodes: [], edges: [] },
        messages: [{ role: 'user', content, status: 'done' }],
      });
      const first = session('sibling-first', '同目录第一条对话', '第一条消息');
      const second = session('sibling-second', '同目录第二条对话', '第二条独立消息');
      const writeSibling = sessions => fs.writeFileSync(sibling, cnode.encodeCnode({
        graph: { nodes: [], edges: [] }, canvases: { sessions, messages: first.messages },
      }));
      writeSibling([first, second]);
      fs.writeFileSync(readme, '当前目录文件');
      const currentPath = JSON.stringify(projectFile);
      const siblingPath = JSON.stringify(sibling);
      const group = target => `[...document.querySelectorAll('.project-group')].find(group => group.dataset.projectPath === ${JSON.stringify(target)})`;
      const state = () => js(`(() => {
        const p = window.__codenodeProject.getState();
        const s = window.__codenodeSession.getState();
        return { root:p.root, file:p.projectFile, selected:p.selected, draft:p.draft, dirty:p.dirty, id:s.activeId, messages:s.messages };
      })()`);
      await js(`(async () => {
        const ui = window.__codenodeUi.getState();
        ui.updatePreferences({autoSaveEnabled:false});
        window.__codenodeUi.setState({navigationOpen:true, theme:'light'});
        const entries = JSON.parse(localStorage.getItem('codenode.recentProjects'));
        localStorage.setItem('codenode.recentProjects', JSON.stringify([...entries, {root:${JSON.stringify(root)}, file:${siblingPath}, name:'sibling', openedAt:Date.now()}]));
        await window.__codenodeProject.getState().openFile('preview-current.txt');
        window.__codenodeProject.getState().updateDraft('保留未保存草稿');
      })()`);
      const before = await state();
      assert.equal(before.dirty, true);
      assert.equal(before.file, projectFile);

      assert.equal(await js(`document.querySelector('.activity-bar button[aria-label="文件"]')?.disabled`), false);
      await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'p',metaKey:true,bubbles:true,cancelable:true}))`);
      await waitFor(async () => await js(`document.querySelector('.files-document .dock-code-editor')?.value === '保留未保存草稿'`), '快捷键打开文件编辑器');
      await js(`document.querySelector('[aria-label="切换到画布"]').click()`);
      await waitFor(async () => await js(`document.querySelector('.workspace-agent') !== null`), '从编辑器返回对话');
      assert.deepEqual(await state(), before);
      assert.ok(await js(`!!(${group(projectFile)}) && !(${group(sibling)})`), '同目录只显示绑定画布');
      const alternate = `(${group(alternateFile)}).querySelector('.project-group-name')`;
      await js(`window.testSwitchConfirmCalls = 0; window.confirm = () => { window.testSwitchConfirmCalls++; return false; }; ${alternate}.click()`);
      await waitFor(() => js('window.testSwitchConfirmCalls === 1'), '取消切换');
      assert.deepEqual(await state(), before);
      let rejectSave = true;
      ipcMain.removeHandler('project:save');
      ipcMain.handle('project:save', (_event, target, payload) => {
        if (rejectSave) return { ok:false, error:'模拟磁盘写入失败' };
        fs.writeFileSync(target, cnode.encodeCnode(payload));
        return { ok:true, filePath:target };
      });
      await js(`window.confirm = () => true; window.__codenodeSession.getState().pushUser('切换前保存的消息'); ${alternate}.click()`);
      await waitFor(() => js("document.body.textContent.includes('当前项目未能保存')"), '保存失败阻止切换');
      assert.equal((await state()).file, projectFile);
      assert.equal((await state()).draft, before.draft);
      rejectSave = false;
      await js(`${alternate}.click()`);
      await waitFor(async () => (await state()).file === alternateFile, '进入另一个工作区');
      assert.ok(cnode.decodeCnode(fs.readFileSync(projectFile)).canvases.messages.some(message => message.content === '切换前保存的消息'));
      assert.equal(fs.readFileSync(readme, 'utf8'), '当前目录文件');
      console.log('PROJECT SWITCH AND FILE EDITOR UI: PASS');
      app.quit();
      return;
    }
    if(process.env.CODENODE_BATCH_ARCHIVE_TEST==='1'){
      const js=async code=>{try{return await win.webContents.executeJavaScript(code)}catch(error){throw new Error(code,{cause:error})}};win.showInactive();win.setSize(1300,850);
      await js(`window.__codenodeUi.getState().updatePreferences({autoSaveEnabled:false})`);
      const archivedIds=await js(`(()=>{const ids=[];for(let i=0;i<3;i++){const ss=window.__codenodeSession.getState();ss.newCanvas();const id=window.__codenodeSession.getState().activeId;window.__codenodeSession.setState(s=>({sessions:{...s.sessions,[id]:{...s.sessions[id],label:'已归档聊天 '+(i+1)}}}));window.__codenodeSession.getState().pushUser('旧消息 '+i);window.__codenodeSession.getState().setArchived(id,true);ids.push(id)}return ids})()`);
      const activeId=await js(`window.__codenodeSession.getState().activeId`);
      assert.equal(await js(`window.__codenodeSession.getState().deleteArchivedSessions([${JSON.stringify(archivedIds[0])},${JSON.stringify(activeId)}])`),false);
      assert.equal(await js(`Object.values(window.__codenodeSession.getState().sessions).filter(session=>session.archived).length`),3);
      await js(`document.querySelector('.project-nav-archive').click()`);
      await waitFor(async()=>await js(`!!document.querySelector('[aria-label="全选归档聊天"]')`),'已归档聊天列表');
      await js(`document.querySelector('[aria-label="全选归档聊天"]').click()`);await sleep(80);
      assert.equal(await js(`document.querySelectorAll('.archived-chat-choice input:checked').length`),3);
      await js(`document.querySelector('[aria-label="删除选中的归档聊天"]').click()`);await sleep(60);
      assert.ok(await js(`document.querySelector('.archive-delete-dialog h3').textContent.includes('3 个聊天')`));
      await js(`document.querySelector('.archive-delete-dialog button').click()`);await sleep(60);
      assert.equal(await js(`Object.values(window.__codenodeSession.getState().sessions).filter(session=>session.archived).length`),3);
      await js(`document.querySelectorAll('.archived-chat-choice input')[2].click()`);await sleep(60);
      assert.equal(await js(`document.querySelector('[aria-label="全选归档聊天"]').indeterminate`),true);
      ipcMain.removeHandler('project:save');let fail=true;
      ipcMain.handle('project:save',async(_event,target,payload)=>{if(fail)return {ok:false,error:'批量删除保存失败'};fs.writeFileSync(target,cnode.encodeCnode(payload));return {ok:true,filePath:target}});
      await js(`document.querySelector('[aria-label="删除选中的归档聊天"]').click()`);await sleep(60);
      await js(`document.querySelector('.archive-delete-dialog .archive-delete').click()`);
      await waitFor(async()=>await js(`!!document.querySelector('.archive-delete-error')`),'批量删除失败回退');
      assert.equal(await js(`Object.values(window.__codenodeSession.getState().sessions).filter(session=>session.archived).length`),3);
      assert.equal(await js(`document.querySelectorAll('.archived-chat-choice input:checked').length`),2);
      fail=false;await js(`document.querySelector('.archive-delete-dialog .archive-delete').click()`);
      await waitFor(async()=>await js(`!document.querySelector('.archive-delete-dialog')`),'批量删除成功');
      const remaining=await js(`window.__codenodeSession.getState().order`);
      assert.ok(!remaining.includes(archivedIds[0])&&!remaining.includes(archivedIds[1]));assert.ok(remaining.includes(archivedIds[2])&&remaining.includes(activeId));
      for(const theme of ['light','dark']){await js(`window.__codenodeUi.setState({theme:${JSON.stringify(theme)}})`);await sleep(350);assert.ok(await js(`document.querySelector('.archive-bulk-toolbar')!==null`));}
      await js(`window.__codenodeUi.getState().closeSettings()`);win.webContents.reload();
      await waitFor(async()=>await js(`window.__codenodeUi?.getState().booted && window.__codenodeProject?.getState().projectFile === ${JSON.stringify(projectFile)}`).catch(()=>false),'恢复已保存的归档项目');
      const saved=cnode.decodeCnode(fs.readFileSync(projectFile));assert.ok(!saved.canvases.sessions.some(session=>archivedIds.slice(0,2).includes(session.id)));assert.ok(saved.canvases.sessions.some(session=>session.id===archivedIds[2]));
      console.log('BATCH ARCHIVE UI: PASS (select/all/partial, count confirmation, cancel, all-or-nothing guard, failure rollback, preserve unselected/active, reload persistence, both themes)');
    }
    if (process.env.CODENODE_VECTOR_ARCHIVE_TEST === '1') {
      const js=code=>win.webContents.executeJavaScript(code);
      win.showInactive();win.setSize(1300,850);await sleep(100);
      await js(`window.__codenodeUi.getState().openSettings('rag')`);
      await waitFor(async()=>await js(`!!document.querySelector('[aria-label="向量存储"]')`),'向量存储设置');await sleep(100);
      assert.equal(await js(`document.querySelector('[aria-label="向量存储"]').disabled`),false);
      assert.deepEqual(await js(`[...document.querySelector('[aria-label="向量存储"]').options].map(option=>option.value)`),['memory','sqlite','milvus']);
      await js(`const select=document.querySelector('[aria-label="向量存储"]');select.value='sqlite';select.dispatchEvent(new Event('change',{bubbles:true}))`);await sleep(80);
      await js(`document.querySelector('.dock-rag-actions .dock-primary').click()`);
      await waitFor(async()=>await js(`!!document.querySelector('.dock-rag-success')`),'保存 SQLite 选择');
      assert.match(fs.readFileSync(path.join(root,'.codenode','agent.properties'),'utf8'),/rag.vector_store=sqlite/);
      await js(`window.__codenodeUi.getState().closeSettings();window.__codenodeUi.getState().openSettings('rag')`);await sleep(150);
      assert.equal(await js(`document.querySelector('[aria-label="向量存储"]').value`),'sqlite');
      await js(`window.__codenodeUi.getState().updatePreferences({autoSaveEnabled:false});window.__codenodeUi.getState().closeSettings();window.__codenodeSession.getState().pushUser('要删除的旧聊天');window.__codenodeSession.getState().beginTurn();window.__codenodeSession.getState().finishTurn('归档示例','',[])`);
      const archivedId=await js(`window.__codenodeSession.getState().activeId`);
      await js(`window.__codenodeSession.getState().setArchived(${JSON.stringify(archivedId)},true);window.__codenodeSession.getState().newCanvas();window.__codenodeSession.getState().pushUser('必须保留的聊天')`);await sleep(100);
      const activeId=await js(`window.__codenodeSession.getState().activeId`);
      assert.notEqual(activeId,archivedId);
      assert.equal(await js(`window.__codenodeSession.getState().deleteArchivedSession(${JSON.stringify(activeId)})`),false);
      await js(`window.__codenodeUi.getState().openSettings('archived')`);await sleep(100);
      await js(`document.querySelector('.archived-chat-row .archive-delete').click()`);await sleep(80);
      assert.ok(await js(`document.querySelector('[role="alertdialog"]').textContent.includes('永久删除')`));
      await js(`document.querySelector('.archive-delete-dialog button').click()`);await sleep(60);
      assert.equal(await js(`!!window.__codenodeSession.getState().sessions[${JSON.stringify(archivedId)}]`),true);
      await js(`document.querySelector('.archived-chat-row .archive-delete').click()`);await sleep(60);
      fs.mkdirSync(path.join(__dirname,"../../out"),{recursive:true});fs.writeFileSync(path.join(__dirname,"../../out/archive-delete-confirm.png"),(await win.webContents.capturePage()).toPNG());
      await js(`window.__codenodeUi.getState().updatePreferences({autoSaveEnabled:true,autoSaveDelayMs:500})`);await sleep(80);
      ipcMain.removeHandler('project:save');let writeFails=true;
      ipcMain.handle('project:save',async(_event,target,payload)=>{if(writeFails)return {ok:false,error:'模拟保存失败'};fs.writeFileSync(target,cnode.encodeCnode(payload));return {ok:true,filePath:target};});
      await js(`document.querySelector('.archive-delete-dialog .archive-delete').click()`);
      await waitFor(async()=>await js(`!!document.querySelector('.archive-delete-error')`),'删除失败保留聊天');
      assert.equal(await js(`!!window.__codenodeSession.getState().sessions[${JSON.stringify(archivedId)}]`),true);
      await sleep(650);assert.equal(await js(`!!window.__codenodeSession.getState().sessions[${JSON.stringify(archivedId)}]`),true);
      writeFails=false;
      await js(`document.querySelector('.archive-delete-dialog .archive-delete').click()`);
      await waitFor(async()=>await js(`!document.querySelector('.archive-delete-dialog')`),'永久删除成功');
      const saved=cnode.decodeCnode(fs.readFileSync(projectFile));
      assert.ok(!saved.canvases.sessions.some(session=>session.id===archivedId));
      assert.ok(saved.canvases.sessions.some(session=>session.id===activeId));
      assert.equal(await js(`window.__codenodeSession.getState().messages.some(message=>message.content==='必须保留的聊天')`),true);
      await js(`window.__codenodeUi.getState().closeSettings()`);
      win.webContents.reload();await sleep(350);
      await js(`Array.from(document.querySelectorAll('.project-group-name')).find(button => button.closest('.project-group').dataset.projectPath === ${JSON.stringify(projectFile)}).click()`);
      await waitFor(async()=>await js(`!!document.querySelector('.activity-bar')`),'重新打开项目');
      assert.equal(await js(`!!window.__codenodeSession.getState().sessions[${JSON.stringify(archivedId)}]`),false);
      await js(`window.__codenodeUi.getState().openSettings('rag')`);await sleep(120);
      assert.equal(await js(`document.querySelector('[aria-label="向量存储"]').value`),'sqlite');
      await js(`window.__codenodeUi.getState().closeSettings()`);
      await js(`window.__codenodeSession.setState({streaming:true})`);
      assert.equal(await js(`window.__codenodeSession.getState().deleteArchivedSession(${JSON.stringify(activeId)})`),false);
      await js(`window.__codenodeSession.setState({streaming:false});window.__codenodeSession.getState().setArchived(${JSON.stringify(activeId)},true);window.__codenodeUi.getState().openSettings('archived')`);await sleep(80);
      await js(`document.querySelector('.archived-chat-row .archive-delete').click()`);await sleep(50);await js(`document.querySelector('.archive-delete-dialog .archive-delete').click()`);
      await waitFor(async()=>await js(`window.__codenodeSession.getState().order.length===0&&!document.querySelector('.archive-delete-dialog')`),'删除最后一条归档聊天');
      assert.deepEqual(cnode.decodeCnode(fs.readFileSync(projectFile)).canvases.messages,[]);
      await js(`window.__codenodeUi.getState().closeSettings()`);
      console.log('VECTOR AND ARCHIVE UI: PASS (all backend choices, BM25 preserves SQLite, reload persistence, delete confirmation/cancel, failed-save rollback, active chat guard, permanent deletion persisted)');
    }
    if (process.env.CODENODE_SIMPLIFIED_WORKBENCH_TEST === '1') {
      const js=code=>win.webContents.executeJavaScript(code);
      win.showInactive();win.setSize(1300,850);await sleep(100);
      await js(`window.__codenodeUi.getState().updatePreferences({autoSaveEnabled:true,autoSaveDelayMs:500});window.__codenodeUi.setState({theme:'light'})`);await sleep(80);
      assert.equal(await js(`!!document.querySelector('.toolbar-save') || !!document.querySelector('.toolbar-run')`),false);
      await js(`window.__codenodeSession.setState({intentVerdict:{intent:'chat',risk:'low',authorization:'high',confidence:.95,reason:'普通问候',source:'model',tighten:false}})`);
      assert.equal(await js(`!!document.querySelector('.conversation-right .ap-intent')`),false);
      await js(`document.querySelector('.toolbar-dropdown summary').click()`);await sleep(60);
      assert.equal(await js(`!!document.querySelector('[data-action="workflow"]')`),false);
      await js(`document.querySelector('.toolbar-dropdown summary').click();window.__codenodeStore.getState().addNode({id:'auto-task',type:'task',position:{x:40,y:50},data:{label:'自动保存测试',prompt:'整理当前项目结构'}});window.__codenodeStore.getState().setSelectedIds([])`);
      await waitFor(async()=>cnode.decodeCnode(fs.readFileSync(projectFile)).graph.nodes.some(node=>node.id==='auto-task'),'画布自动保存');
      await waitFor(async()=>await js(`document.querySelector('.toolbar-save-state').textContent==='已保存'`),'已保存状态');
      await js(`window.__codenodeSession.getState().pushUser('自动保存对话测试');window.__codenodeSession.getState().beginTurn();window.__codenodeSession.getState().finishTurn('已收到。','',[])`);
      await waitFor(async()=>cnode.decodeCnode(fs.readFileSync(projectFile)).canvases.messages.some(message=>message.content==='已收到。'),'会话自动保存');
      for(const theme of ['light','dark']) {
        await js(`window.__codenodeUi.setState({theme:${JSON.stringify(theme)}})`);await sleep(350);
        fs.mkdirSync(path.join(__dirname,"../../out"),{recursive:true});fs.writeFileSync(path.join(__dirname,"../../out",'simplified-workbench-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
      }
      let executions=0;ipcMain.removeHandler('project:workflow-execute');ipcMain.handle('project:workflow-execute',()=>{executions++;return {ok:false,error:'不应自动执行'}});
      await js(`document.querySelector('[data-action="workflow"]').click()`);
      await waitFor(async()=>await js(`!!document.querySelector('.workflow-scope')`),'执行范围预览');
      assert.equal(executions,0);assert.ok(await js(`document.querySelector('.workflow-scope').textContent.includes('自动保存测试')`));
      assert.equal(await js(`document.querySelector('.run-diagnostics').open`),false);
      assert.equal(await js(`document.querySelector('.dock-run-toolbar .dock-primary').textContent`),'开始执行');
      await js(`window.__codenodeUi.getState().closeDock();window.__codenodeUi.getState().updatePreferences({autoSaveEnabled:false})`);await sleep(100);
      const prior=fs.readFileSync(projectFile,'utf8');
      await js(`window.__codenodeStore.getState().updateNodeData('auto-task',{label:'关闭自动保存后修改'})`);await sleep(750);
      assert.equal(fs.readFileSync(projectFile,'utf8'),prior);
      assert.equal(await js(`document.querySelector('.toolbar-save-state').textContent`),'未保存');
      Menu.getApplicationMenu().getMenuItemById('save-project').click(null, win);
      await waitFor(async()=>cnode.decodeCnode(fs.readFileSync(projectFile)).graph.nodes.some(node=>node.data.label==='关闭自动保存后修改'),'手动保存仍可用');
      await js(`window.__codenodeUi.getState().updatePreferences({autoSaveEnabled:true})`);await sleep(80);
      ipcMain.removeHandler('project:save');let saveFails=true;const writeScopes=[];
      ipcMain.handle('project:save',async(_event,target,payload)=>{
        if(saveFails)return {ok:false,error:'模拟磁盘写入失败'};
        await sleep(250);fs.writeFileSync(target,cnode.encodeCnode(payload));writeScopes.push({target,label:payload.graph.nodes[0]?.data?.label});return {ok:true,filePath:target};
      });
      await js(`window.__codenodeStore.getState().updateNodeData('auto-task',{label:'失败必须显示'})`);
      await waitFor(async()=>await js(`document.querySelector('.toolbar-save-state').textContent==='保存失败'`),'写入失败状态');
      assert.ok(await js(`document.querySelector('.toolbar-save-state').title.includes('模拟磁盘写入失败')`));
      saveFails=false;
      Menu.getApplicationMenu().getMenuItemById('save-project').click(null, win);
      await waitFor(async()=>await js(`document.querySelector('.toolbar-save-state').textContent==='已保存'`),'失败后重试');
      await js(`window.__codenodeStore.getState().updateNodeData('auto-task',{label:'旧项目最后一份修改'})`);await sleep(50);
      await js(`window.__codenodeProject.getState().loadRoot(${JSON.stringify(alternateRoot)})`);
      await js(`window.__codenodeProject.getState().setProjectFile(${JSON.stringify(alternateFile)});window.__codenodeStore.getState().clear()`);
      await waitFor(async()=>writeScopes.some(write=>write.target===projectFile&&write.label==='旧项目最后一份修改'),'切换项目前保留待保存快照');
      assert.equal(await js(`window.__codenodeProject.getState().projectFile`),alternateFile);
      assert.ok(!writeScopes.some(write=>write.target===alternateFile&&write.label==='旧项目最后一份修改'));
      await js(`window.__codenodeUi.getState().updatePreferences({autoSaveEnabled:false});window.__codenodeProject.getState().loadRoot(${JSON.stringify(root)})`);
      await js(`window.__codenodeProject.getState().setProjectFile(${JSON.stringify(projectFile)})`);await sleep(80);
      console.log('SIMPLIFIED WORKBENCH: PASS (autosave graph/conversation, disabled setting, manual save, failure/retry, project-switch isolation, workflow preview only, hidden intent, both themes)');
    }
    if (process.env.CODENODE_PLUGIN_RAIL_UI_TEST === '1') {
      const js=code=>win.webContents.executeJavaScript(code);
      win.setSize(1300,850);win.showInactive();await sleep(100);
      await js(`window.__codenodeUi.setState({navigationOpen:true});const input=document.querySelector('.pp-input');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'离开工作台也要保留这份草稿');input.dispatchEvent(new Event('input',{bubbles:true}));window.__codenodeStore.getState().addNode({id:'rail-test-node',type:'task',position:{x:60,y:70},data:{label:'保留节点'}});window.__codenodeStore.getState().setSelectedIds([])`);await sleep(80);
      // React Flow measures nodes asynchronously; compare durable node state across page changes.
      const workbenchSnapshot = () => js(`({messages:window.__codenodeSession.getState().messages,model:document.querySelector('.model-connection-trigger').title,nodes:window.__codenodeStore.getState().nodes.map(({measured, ...node}) => node)})`);
      const before = await workbenchSnapshot();
      const rail=await js(`(() => {const r=document.querySelector('.activity-bar').getBoundingClientRect();return {x:r.x,width:r.width,height:r.height,h:innerHeight}})()`);
      assert.equal(rail.x,0);assert.equal(rail.width,48);assert.ok(Math.abs(rail.height-rail.h)<1);
      for(const theme of ['light','dark']) {
        await js(`window.__codenodeUi.setState({theme:${JSON.stringify(theme)}});document.querySelector('.activity-bar button[aria-label="插件"]').click()`);await sleep(350);
        assert.equal(await js(`!!document.querySelector('.settings-mask')`),false);
        assert.equal(await js(`getComputedStyle(document.querySelector('.workspace-main')).visibility`),'hidden');
        assert.equal(await js(`getComputedStyle(document.querySelector('.app-workbench-toolbar')).display`),'none');
        assert.ok(await js(`document.querySelector('.plugin-navigation').textContent.includes('自定义')`));
        const layout=await js(`(() => {const rail=document.querySelector('.activity-bar').getBoundingClientRect(),nav=document.querySelector('.plugin-navigation').getBoundingClientRect(),page=document.querySelector('.plugin-page').getBoundingClientRect();return {railRight:rail.right,navX:nav.x,navRight:nav.right,pageX:page.x,pageW:page.width,viewport:innerWidth,pageR:page.right}})()`);
        assert.equal(layout.navX,layout.railRight);assert.equal(layout.pageX,layout.navRight);assert.ok(Math.abs(layout.pageR-layout.viewport)<1);
        fs.mkdirSync(path.join(__dirname,"../../out"),{recursive:true});fs.writeFileSync(path.join(__dirname,"../../out",'plugin-rail-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
        assert.equal(await js("document.querySelector('.market-header h2').textContent"), '插件市场');
        if (theme === 'light') {
          await js("document.querySelector('.market-controls nav button:last-child').click()");
          assert.equal(await js("!!document.querySelector('.market-vector')"), false);
          await js(`const search=document.querySelector('.market-header input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'提交');search.dispatchEvent(new Event('input',{bubbles:true}))`);
          await waitFor(() => js("document.querySelectorAll('.market-grid article').length === 1"), '市场搜索');
          await js("document.querySelector('.market-grid summary').click()");
          assert.ok(await js("document.querySelector('.market-grid details[open] code')?.getBoundingClientRect().width > 160"), '命令预览可读');
          await js("document.querySelector('.market-grid article button').click()");
          await waitFor(() => js("document.querySelector('.market-grid article button')?.textContent === '已安装'"), '市场安装');
          const manifest = JSON.parse(fs.readFileSync(path.join(root,'.codenode','extensions.json'),'utf8'));
          assert.equal(manifest.extensions.find(item => item.name === 'git_recent_commits')?.readOnly, true);
          await js("[...document.querySelectorAll('.plugin-navigation nav button')].find(button => button.textContent.includes('项目工具')).click()");
          await waitFor(() => js("document.querySelector('.extensions-installed')?.innerText.includes('git_recent_commits')"), '项目工具显示市场安装结果');
        }
        await js(`[...document.querySelectorAll('.plugin-navigation nav button')].find(b=>b.textContent.includes('技能')).click()`);await sleep(80);
        assert.equal(await js(`document.querySelector('.extensions-heading h2').textContent`),'技能');
        assert.ok(await js(`!!document.querySelector('[aria-label="GitHub 技能链接"]')`));
        await js(`document.querySelector('.toolbar-navigation-toggle').click()`);await sleep(80);
        assert.equal(await js(`!!document.querySelector('.plugin-navigation')`),false);
        await js(`document.querySelector('.toolbar-navigation-toggle').click();document.querySelector('.activity-bar button[aria-label="工作台"]').click()`);await sleep(80);
        assert.equal(await js(`document.querySelector('.pp-input').value`),'离开工作台也要保留这份草稿');
        assert.deepEqual(await workbenchSnapshot(), before);
        await js(`document.querySelector('.activity-bar button[aria-label="全局设置"]').click()`);await sleep(60);
        assert.equal(await js(`!![...document.querySelectorAll('.settings-layout nav button')].find(button=>button.textContent==='插件'||button.textContent==='扩展')`),false);
        await js(`window.__codenodeUi.getState().closeSettings();window.__codenodeUi.getState().setPluginView('plugins')`);await sleep(60);
      }
      for(const width of [700,500]) {
        win.setSize(width,740);await sleep(150);
        assert.equal(await js(`document.querySelector('.plugin-page').scrollWidth>document.querySelector('.plugin-page').clientWidth`),false);
        assert.ok(await js(`document.querySelector('.activity-bar button[aria-label="插件"]').getBoundingClientRect().width`)>0);
      }
      win.setSize(1300,850);await js(`window.__codenodeUi.getState().setAppPage('workbench');window.__codenodeStore.getState().clear()`);await sleep(100);
      console.log('PLUGIN RAIL UI: PASS (full-height narrow rail, independent page, secondary sidebar, Skills, no settings duplication, retained draft/session/model/canvas, themes and narrow layouts)');
    }
    if (process.env.CODENODE_EXTENSION_CONNECT_UI_TEST === '1') {
      const js=code=>win.webContents.executeJavaScript(code);
      win.setSize(1300,850);win.showInactive();
      await js(`window.__codenodeUi.getState().openSettings('extensions')`);
      await waitFor(() => js("!!document.querySelector('.project-tools .extensions-add')"), '项目工具接入入口');
      assert.doesNotMatch(await js("document.querySelector('.plugin-navigation').innerText"), /已接入|暂无项目扩展/);
      assert.equal(await js("!!document.querySelector('.plugin-installed-navigation')"), false);
      await js("document.querySelector('.extensions-add').click()");
      await waitFor(() => js("!!document.querySelector('[aria-label=扩展类型]')"), '工具接入表单');
      await js("const type = document.querySelector('[aria-label=扩展类型]'); type.value = 'mcp'; type.dispatchEvent(new Event('change', {bubbles:true}))");
      await waitFor(() => js(`!!document.querySelector('[aria-label="MCP 连接方式"]')`), 'MCP 连接方式');
      await js("document.querySelector('.extension-connect-head button').click()");
      await sleep(80);
      const fill=async(label,value)=>await js(`(() => {const input=document.querySelector('[aria-label='+${JSON.stringify(JSON.stringify(label))}+']');Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await js(`document.querySelector('.extensions-add').click()`);await sleep(80);
      await fill('扩展名称','ui-command');await fill('扩展启动命令','node tools/helper.cjs');await fill('扩展用途','处理项目文件');
      await js(`document.querySelector('.extension-connect button[type="submit"]').click()`);
      await waitFor(async()=>await js(`!!document.querySelector('.extensions-notice')`),'扩展保存成功');
      const manifest=path.join(root,'.codenode','extensions.json');
      assert.equal(JSON.parse(fs.readFileSync(manifest,'utf8')).extensions[0].name,'ui-command');
      await waitFor(async()=>await js(`document.querySelector('.extensions-installed')?.textContent.includes('ui-command')`),'已接入列表自动刷新');
      await js("document.querySelector('.plugin-installed-navigation button[title=ui-command]').click()");
      assert.equal(await js("document.querySelector('.plugin-installed-navigation [aria-current=true]')?.textContent"), 'ui-command');
      await js(`[...document.querySelectorAll('.plugin-navigation nav button')].find(button=>button.textContent.includes('技能')).click()`);
      await waitFor(() => js("!!document.querySelector('.skill-install input')"), '技能页直接输入链接');
      assert.equal(await js("document.querySelectorAll('.skills-panel input,.skills-panel select,.skills-panel textarea').length"),1);
      await fill('GitHub 技能链接','https://example.com/not-a-skill');
      await js("document.querySelector('.skill-install button[type=submit]').click()");
      await waitFor(() => js("document.querySelector('.extension-connect-error')?.textContent.includes('GitHub')"), '拒绝非 GitHub 链接');
      ipcMain.removeHandler('skills:install-github');
      ipcMain.handle('skills:install-github', async (_,target,link) => {
        assert.equal(link,'https://github.com/example/ui-skill');
        const result=await require('../../electron/tools/extensionSetup.cjs').add(target,{kind:'skills',name:'ui-skill',instructions:'测试技能'});
        return {...result,names:['ui-skill']};
      });
      await fill('GitHub 技能链接','https://github.com/example/ui-skill');
      await js("document.querySelector('.skill-install').requestSubmit()");
      await waitFor(() => js("document.querySelector('.skills-panel .extension-entry')?.innerText.includes('ui-skill')"), '链接安装后显示技能');
      assert.equal(JSON.parse(fs.readFileSync(manifest,'utf8')).extensions.length,2);
      await js(`[...document.querySelectorAll('.plugin-navigation nav button')].find(button=>button.textContent.includes('项目工具')).click()`);await sleep(80);
      await js(`document.querySelector('.extensions-add').click()`);await sleep(80);
      await fill('扩展名称','ui-command');await fill('扩展启动命令','node x');
      await js(`document.querySelector('.extension-connect button[type="submit"]').click()`);
      await waitFor(async()=>await js(`!!document.querySelector('.extension-connect-error')`),'重名提示');
      assert.equal(JSON.parse(fs.readFileSync(manifest,'utf8')).extensions.length,2);
      await js(`[...document.querySelectorAll('.extension-connect-modes button')].find(button=>button.textContent.includes('粘贴')).click()`);await sleep(60);
      await fill('扩展配置',JSON.stringify({name:'ui-import',command:'node tools/import.cjs'}));
      await js(`document.querySelector('.extension-connect button[type="submit"]').click()`);
      await waitFor(async()=>await js(`!document.querySelector('.extension-connect')`),'配置导入成功');
      assert.equal(JSON.parse(fs.readFileSync(manifest,'utf8')).extensions.length,3);
      for (const theme of ['light','dark']) {
        await js(`window.__codenodeUi.setState({theme:${JSON.stringify(theme)}})`);await sleep(350);
        fs.mkdirSync(path.join(__dirname,"../../out"),{recursive:true});fs.writeFileSync(path.join(__dirname,"../../out",'plugin-catalog-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
      }
      await js(`document.querySelector('.extensions-add').click()`);await sleep(80);
      for (const width of [700,500]) {win.setSize(width,740);await sleep(150);assert.equal(await js(`document.querySelector('.plugin-page').scrollWidth>document.querySelector('.plugin-page').clientWidth`),false);}
      await js(`window.__codenodeUi.getState().setAppPage('workbench')`);win.setSize(1300,850);await sleep(80);
      console.log('EXTENSION CONNECT UI: PASS (two-column catalog, add form, Skill, import, duplicate rejection, saved manifest, automatic refresh, themes, narrow layouts)');
    }
    if (process.env.CODENODE_EXTENSIONS_UI_TEST === '1') {
      const js=code=>win.webContents.executeJavaScript(code);
      win.setSize(1300,850);win.showInactive();
      await js(`window.__codenodeUi.getState().openSettings('extensions')`);
      await waitFor(async()=>await js(`document.querySelectorAll('.extension-entry').length>0`),'扩展列表');
      const original=await js(`window.codenode.listExtensions(${JSON.stringify(root)})`);
      const rows=await js(`document.querySelectorAll('.extension-entry').length`);
      assert.equal(rows,original.extensions.length);
      await waitFor(() => js("!document.querySelector('.startup-splash')"), '工具目录可见');
      assert.equal(await js("getComputedStyle(document.querySelector('.project-tools .extensions-grid')).gridTemplateColumns.split(' ').length"), 2);
      for (const theme of ['light','dark']) {
        await js(`window.__codenodeUi.setState({theme:${JSON.stringify(theme)}})`);await sleep(350);
        assert.equal(await js(`document.documentElement.dataset.theme`),theme);
        console.log('EXTENSION THEME',theme,await js(`getComputedStyle(document.documentElement).getPropertyValue('--glass-text')`));
        const layout=await js(`(() => { const list=document.querySelector('.extensions-list'),rows=[...list.querySelectorAll('details')];return {rows:rows.length,expanded:rows.filter(row=>row.open).length,maxHeight:Math.max(...rows.map(row=>row.getBoundingClientRect().height)),overflow:getComputedStyle(list).overflowY,nested:[...document.querySelectorAll('.plugin-page-content *')].filter(el=>['auto','scroll'].includes(getComputedStyle(el).overflowY)&&el.scrollHeight>el.clientHeight).length};})()`);
        assert.equal(layout.expanded,0);assert.ok(layout.maxHeight > 0 && layout.maxHeight < 90);assert.equal(layout.nested,0);
        fs.mkdirSync(path.join(__dirname,"../../out"),{recursive:true});
        fs.writeFileSync(path.join(__dirname,"../../out",'extensions-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
      }
      assert.equal(await js("!!document.querySelector('.project-tools [aria-label=扩展分类]')"), false);
      const search = term => js(`(() => {const input=document.querySelector('[aria-label="搜索扩展与工具"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(term)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      for (const term of ['workbench_edit', '画布编辑']) {
        await search(term);
        await waitFor(() => js("document.querySelectorAll('.extension-entry').length === 1 && document.querySelector('.extension-tool-id').textContent === 'workbench_edit'"), '搜索 ' + term);
      }
      assert.equal(await js(`document.querySelectorAll('.extension-entry').length`),1);
      await js(`document.querySelector('.extension-entry summary').click()`);await sleep(80);
      assert.equal(await js(`document.querySelector('.extension-entry').open`),true);
      assert.equal(await js(`document.querySelector('.extension-detail p').textContent`),
        original.extensions.find(item => item.name === 'workbench_edit').description);
      await search('无匹配工具用例');await sleep(80);
      assert.equal(await js(`!!document.querySelector('.extensions-empty')`),true);
      await js(`document.querySelector('.extensions-empty button').click()`);await sleep(80);
      ipcMain.removeHandler('extensions:list');
      let fixtureError=true;
      ipcMain.handle('extensions:list',async()=>fixtureError ? {ok:false,error:'测试读取失败'} : {ok:true,extensions:[...original.extensions,{name:'demo-service',kind:'mcp',description:'用于验证登记信息展示',enabled:false,source:'fixture'}]});
      await js(`document.querySelector('.extensions-refresh').click()`);
      await waitFor(async()=>await js(`!!document.querySelector('.extensions-empty[role="alert"]')`),'读取失败提示');
      fixtureError=false;
      await js(`document.querySelector('.extensions-empty button').click()`);
      await waitFor(async()=>await js(`document.querySelectorAll('.extension-entry').length===${rows+1}`),'重试刷新');
      await search('MCP');await sleep(80);
      assert.equal(await js(`document.querySelectorAll('.extension-entry').length`),1);
      assert.equal(await js(`document.querySelector('.extension-state').textContent`),'已停用');
      assert.equal(await js(`document.querySelector('.extensions-installed .extension-kind').innerText`),'MCP');
      for (const width of [700,500]) {
        win.setSize(width,740);await sleep(150);
        const overflow=await js(`(() => {const el=document.querySelector('.plugin-page');return el.scrollWidth>el.clientWidth})()`);
        assert.equal(overflow,false,'extension controls must fit at '+width);
      }
      await js(`window.__codenodeUi.getState().setAppPage('workbench')`);win.setSize(1300,850);await sleep(80);
      console.log('EXTENSIONS UI: PASS (actual counts, summaries, search by type, details, error/retry, disabled state, one scroll, both themes, narrow layouts)');
    }
    if (process.env.CODENODE_NIGHT_PALETTE_UI_TEST === '1') {
      const js=code=>win.webContents.executeJavaScript(code);
      win.setSize(1300,850); win.showInactive();
      await js(`window.__codenodeUi.setState({theme:'dark',navigationOpen:true,conversationOpen:true})`);await sleep(150);
      assert.equal(await js(`getComputedStyle(document.querySelector('.app')).backgroundColor`),'rgb(23, 25, 29)');
      await js(`window.__codenodeSession.getState().pushUser('这个项目可以做什么？');window.__codenodeSession.getState().beginTurn();window.__codenodeSession.getState().finishTurn('可以在这里查看项目文件、编辑代码，或在画布中整理任务。告诉我具体需求，我们就可以开始。','',[])`);await sleep(100);
      fs.mkdirSync(path.join(__dirname,"../../out"),{recursive:true});
      fs.writeFileSync(path.join(__dirname,"../../out/night-graphite-workspace.png"),(await win.webContents.capturePage()).toPNG());
      await js(`window.__codenodeUi.getState().openSettings()`);await sleep(100);
      fs.writeFileSync(path.join(__dirname,"../../out/night-graphite-settings.png"),(await win.webContents.capturePage()).toPNG());
      assert.equal(await js(`!!document.querySelector('[aria-label="夜间配色"]')`),false);
      await js(`localStorage.setItem('codenode.uiPreferences',JSON.stringify({...window.__codenodeUi.getState().preferences,nightPalette:'blue'}))`);
      win.webContents.reload(); await sleep(400);
      await js(`window.__codenodeProject.getState().loadRoot(${JSON.stringify(root)})`);
      await js(`window.__codenodeProject.getState().setProjectFile(${JSON.stringify(projectFile)})`);
      await sleep(100);
      assert.equal(await js(`getComputedStyle(document.querySelector('.app')).backgroundColor`),'rgb(23, 25, 29)');
      assert.equal(await js(`'nightPalette' in JSON.parse(localStorage.getItem('codenode.uiPreferences'))`),false);
      await js(`window.__codenodeUi.getState().toggleTheme()`);await sleep(60);
      assert.equal(await js(`document.documentElement.dataset.theme`),'light');
      await js(`window.__codenodeUi.getState().toggleTheme()`);await sleep(60);
      assert.equal(await js(`getComputedStyle(document.querySelector('.app')).backgroundColor`),'rgb(23, 25, 29)');
      console.log('NIGHT THEME UI: PASS (single appearance toggle, obsolete palette migration, neutral night theme)');
    }
    if (process.env.CODENODE_UI_PREFERENCES_TEST === '1') {
      const js = code => win.webContents.executeJavaScript(code);
      win.showInactive();
      await js(`window.__codenodeUi.getState().openSettings('layout')`);
      await waitFor(() => js(`[...document.querySelectorAll('.settings-row')].some(el=>el.textContent==='显示快捷键提示')`), '加载画布设置');
      await js(`(() => {
        const shortcuts=[...document.querySelectorAll('.settings-row')].find(el=>el.textContent==='显示快捷键提示');
        shortcuts.closest('details').open=true;
        shortcuts.querySelector('input').click();
      })()`); await sleep(80);
      assert.equal(await js(`window.__codenodeUi.getState().preferences.showShortcuts`),false);
      await js(`window.__codenodeUi.getState().updatePreferences({visibleActions:['terminal','duplicate'],hideDisabledActions:true,autoCollapseSidebars:false});window.__codenodeUi.getState().closeSettings();document.querySelector('[aria-label="切换到画布"]')?.click()`);
      await waitFor(async()=>await js(`!!document.querySelector('.canvas-display-controls')`),'打开画布工具栏');
      const actions=await js(`[...document.querySelectorAll('.canvas-display-controls [data-action]')].map(el=>el.dataset.action)`);
      assert.deepEqual(actions,['links','snap','minimap']);
      assert.equal(await js(`document.querySelector('[aria-label="撤销"]').dataset.tipHeading`),'撤销');
      const saved=await js(`JSON.stringify(window.__codenodeUi.getState().preferences)`);
      await js(`window.__codenodeUi.getState().toggleTheme()`); await sleep(80);
      assert.equal(await js(`JSON.stringify(window.__codenodeUi.getState().preferences)`),saved);
      win.webContents.reload(); await sleep(400);
      await js(`window.__codenodeProject.getState().loadRoot(${JSON.stringify(root)})`);
      await js(`window.__codenodeProject.getState().setProjectFile(${JSON.stringify(projectFile)})`);
      await waitFor(async()=>await js(`!!document.querySelector('.toolbar-navigation-toggle')`).catch(()=>false),'配置重新加载');
      assert.equal(await js(`JSON.stringify(window.__codenodeUi.getState().preferences)`),saved);
      await js(`window.__codenodeUi.getState().resetPreferences();window.__codenodeUi.setState({theme:'light',navigationOpen:true,conversationOpen:true})`); await sleep(80);
      assert.equal(await js(`window.__codenodeUi.getState().preferences.showShortcuts`),true);
      await js(`localStorage.setItem('codenode.uiPreferences',JSON.stringify({menuWidth:99999,menuRowHeight:'oops',visibleActions:['unknown','terminal','terminal']}))`);
      win.webContents.reload(); await sleep(400);
      await js(`window.__codenodeProject.getState().loadRoot(${JSON.stringify(root)})`);
      await js(`window.__codenodeProject.getState().setProjectFile(${JSON.stringify(projectFile)})`);
      await waitFor(async()=>await js(`!!document.querySelector('.toolbar-navigation-toggle')`).catch(()=>false),'异常配置恢复');
      const sanitized=await js(`window.__codenodeUi.getState().preferences`);
      assert.equal('menuWidth' in sanitized,false); assert.equal('menuRowHeight' in sanitized,false); assert.deepEqual(sanitized.visibleActions,['terminal','workflow','properties']);
      await js(`window.__codenodeUi.getState().resetPreferences()`);
      console.log('UI PREFERENCES: PASS (settings controls, immediate toolbar changes, reload persistence, shared themes, defaults, validation)');
    }
    if (process.env.CODENODE_THEME_PARITY_UI_TEST === '1') {
      assert.equal(await win.webContents.executeJavaScript(`document.querySelectorAll(".workspace-tabs").length`),0);
      assert.equal(await win.webContents.executeJavaScript(`document.querySelectorAll(".activity-bar button[aria-label=文件]").length`),1);
      assert.equal(await win.webContents.executeJavaScript(`document.querySelectorAll(".conversation-toggle").length`),1);
      assert.equal(await win.webContents.executeJavaScript(`document.querySelectorAll(".conversation-head button").length`),0);
      const js = code => win.webContents.executeJavaScript(code);
      win.setSize(1300,850); win.showInactive(); await sleep(150);
      await js(`document.querySelector('[aria-label="切换到画布"]')?.click()`);
      await waitFor(async()=>await js(`!!document.querySelector('.canvas-view-strip')`),'打开画布工具栏');
      await js(`window.__codenodeUi.setState({theme:'light',navigationOpen:true,conversationOpen:true}); const input=document.querySelector('.pp-input');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'切换主题保留草稿');input.dispatchEvent(new Event('input',{bubbles:true}));`);
      await sleep(100);
      for (const navigationOpen of [true,false]) {
        for (const conversationOpen of [true,false]) {
          await js(`window.__codenodeUi.setState({theme:'light',navigationOpen:${navigationOpen},conversationOpen:${conversationOpen}})`);
          await sleep(100);
          const snapshot = `(() => {
            const ui=window.__codenodeUi.getState(), ss=window.__codenodeSession.getState();
            const selectors=['.toolbar','.toolbar-navigation-toggle','.project-navigation','.workspace-tabs','.conversation-right','.pp-composer','.canvas-view-strip'];
            return {state:{navigationOpen:ui.navigationOpen,conversationOpen:ui.conversationOpen,navigationWidth:ui.navigationWidth,conversationWidth:ui.conversationWidth,sideTab:ui.sideTab,activeId:ss.activeId,messages:ss.messages},
              draft:document.querySelector('.pp-input').value,model:document.querySelector('.model-connection-trigger').title,
              controls:[...document.querySelectorAll('.toolbar button,.canvas-view-strip button')].map(el=>({text:el.textContent,label:el.getAttribute('aria-label'),disabled:!!el.disabled,expanded:el.getAttribute('aria-expanded')})),
              layout:selectors.map(selector=>{const el=document.querySelector(selector);if(!el)return null;const r=el.getBoundingClientRect(),s=getComputedStyle(el);return {selector,x:r.x,y:r.y,width:r.width,height:r.height,display:s.display,position:s.position,visibility:s.visibility,pointerEvents:s.pointerEvents}})};
          })()`;
          const day=await js(snapshot);
          const dayColor=await js(`getComputedStyle(document.querySelector('.canvas-view-strip')).backgroundColor`);
          await js(`window.__codenodeUi.getState().toggleTheme()`); await sleep(100);
          assert.deepEqual(await js(snapshot),day,'theme must preserve layout, controls and work state');
          assert.notEqual(await js(`getComputedStyle(document.querySelector('.canvas-view-strip')).backgroundColor`),dayColor);
          assert.equal(await js(`localStorage.getItem('codenode.theme')`),'dark');
          for (const theme of ['dark','light']) {
            assert.equal(await js(`document.documentElement.dataset.theme`),theme);
            await js(`document.querySelector('.toolbar-navigation-toggle').click()`); await sleep(60);
            assert.equal(await js(`window.__codenodeUi.getState().navigationOpen`),!navigationOpen);
            await js(`document.querySelector('.toolbar-navigation-toggle').click();document.querySelector('.conversation-toggle').click()`); await sleep(60);
            assert.equal(await js(`window.__codenodeUi.getState().conversationOpen`),!conversationOpen);
            await js(`document.querySelector('.conversation-toggle').click()`);
            await js(`window.__codenodeUi.getState().toggleTheme()`); await sleep(80);
          }
        }
      }
      await js(`window.__codenodeUi.setState({navigationOpen:true,conversationOpen:true,theme:'light'})`);
      console.log('THEME PARITY UI: PASS (same DOM, geometry, controls, sidebar actions, draft, model, session and persistence)');
    }
    if (process.env.CODENODE_CANVAS_MENU_UI_TEST === '1') {
      const js = code => win.webContents.executeJavaScript(code);
      assert.equal(await js(`document.querySelectorAll('.toolbar-navigation-toggle').length`),1);
      assert.equal(await js(`!!document.querySelector('.project-nav-toggle') || !!document.querySelector('[aria-label="收起项目导航"]')`),false);
      await js(`window.__codenodeUi.setState({navigationOpen:true})`);
      await sleep(80);
      await js(`document.querySelector('.toolbar-navigation-toggle').click()`);
      await sleep(80);
      assert.equal(await js(`!!document.querySelector('.project-navigation')`),false);
      assert.equal(await js(`document.querySelector('.toolbar-navigation-toggle').getAttribute('aria-label')`),'显示侧边栏');
      await js(`document.querySelector('.toolbar-navigation-toggle').click()`);
      await sleep(80);
      assert.equal(await js(`!!document.querySelector('.project-navigation')`),true);
      assert.equal(await js(`document.querySelector('.toolbar-navigation-toggle').getAttribute('aria-expanded')`),'true');
      await js(`document.querySelector('[aria-label="切换到画布"]')?.click()`);
      await waitFor(async()=>await js(`!!document.querySelector('.canvas-view-strip')`),'打开画布工具栏');
      for (const theme of ['light', 'dark']) {
        for (const width of [1300, 900, 720]) {
          win.setSize(width, 800); win.showInactive();
          await js(`window.__codenodeUi.setState({theme:${JSON.stringify(theme)}})`);
          await sleep(100);
          const controls = await js(`(() => {
            const canvas=document.querySelector('.canvas-wrap').getBoundingClientRect();
            const strip=document.querySelector('.canvas-view-strip').getBoundingClientRect();
            const buttons=[...document.querySelectorAll('.canvas-display-controls button')];
            return {
              contained:strip.left>=canvas.left && Math.abs(canvas.right-strip.right-12)<=1 &&
                Math.abs(strip.top-canvas.top-12)<=1 && strip.bottom<=canvas.bottom,
              actions:buttons.map(button=>button.dataset.action),
              arrangeDisabled:buttons.find(button=>button.dataset.action==='arrange')?.disabled,
            };
          })()`);
          assert.deepEqual(controls,{contained:true,actions:['arrange','links','snap','minimap'],arrangeDisabled:true});
        }
      }
      win.setSize(1300,850);
      await js(`window.__codenodeStore.getState().addNode({id:'menu-node',type:'task',position:{x:50,y:50},data:{label:'菜单验证'}});window.__codenodeStore.getState().setSelectedIds(['menu-node'])`);
      await sleep(100);
      await js(`document.querySelector('.react-flow__node.selected').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
      await sleep(80);
      await js(`document.querySelector('.node-action-list [data-action="duplicate"]').click()`);
      assert.equal(await js(`window.__codenodeStore.getState().nodes.length`),2);
      await js(`window.__codenodeStore.getState().clear()`);
      console.log('CANVAS TOOLBAR UI: PASS (both themes, three widths, disabled state, copy)');
    }
    if (process.env.CODENODE_RESPONSIVE_UI_TEST === '1') {
      for (const theme of ['light','dark']) {
        await win.webContents.executeJavaScript('window.__codenodeUi.setState({theme:'+JSON.stringify(theme)+'})');
        for (const [width,height] of [[1920,1080],[1280,800],[1024,700],[820,640],[520,600]]) {
          await win.webContents.executeJavaScript('document.activeElement?.blur()');
          win.setSize(width,height); await sleep(200);
          if (await win.webContents.executeJavaScript('document.querySelector(".conversation-right").hidden')) await win.webContents.executeJavaScript('document.querySelector(".conversation-toggle").click()');
          await sleep(80);
          const layout = await win.webContents.executeJavaScript(`(() => {const pane=document.querySelector('.conversation-right'),p=pane.getBoundingClientRect(),input=document.querySelector('.pp-composer').getBoundingClientRect(),canvas=document.querySelector('.canvas-wrap').getBoundingClientRect(),toolbar=document.querySelector('.toolbar'),workspace=document.querySelector('.workspace-main').getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth||toolbar.scrollWidth>toolbar.clientWidth,contained:input.left>=p.left&&input.right<=p.right+1&&input.bottom<=p.bottom+1,mode:getComputedStyle(pane).position,canvas:canvas.width,overlap:canvas.right>p.left+1,workspace:workspace.width,pane:p.width};})()`);
          assert.ok(!layout.overflow && layout.contained, 'responsive controls at '+theme+' '+width+'x'+height+': '+JSON.stringify(layout));
          if (layout.mode==='relative') assert.ok(layout.canvas>=278 && !layout.overlap, 'docked sidebars preserve the canvas');
          else assert.ok(layout.workspace<=660 && layout.pane<=layout.workspace-18,'compact conversation floats within the workspace');
        }
      }
      win.setSize(1280,800); await sleep(150);
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().setNavigationWidth(400);window.__codenodeUi.getState().setConversationWidth(640);window.__codenodeUi.setState({navigationOpen:true,conversationOpen:true,conversationAutoHidden:false})');
      await sleep(150);
      assert.ok(await win.webContents.executeJavaScript('document.querySelector(".canvas-wrap").getBoundingClientRect().width')>=278,'largest sidebar widths must not squeeze away the canvas');
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().setNavigationWidth(216);window.__codenodeUi.getState().setConversationWidth(400)');
      win.setSize(520,600); await sleep(200);
      await win.webContents.executeJavaScript('window.__codenodeUi.setState({conversationOpen:false,conversationAutoHidden:false})');
      await win.webContents.executeJavaScript('window.__codenodeUi.setState({navigationOpen:true,navigationAutoHidden:false})');
      await waitFor(async () => await win.webContents.executeJavaScript('!!document.querySelector(".project-nav-new")'), '窄窗口展开项目栏');
      await win.webContents.executeJavaScript('document.querySelector(".project-nav-new").click()');
      await sleep(100);
      assert.equal(await win.webContents.executeJavaScript('document.querySelector(".conversation-right").hidden'),false,'new chat must reveal the composer even in a narrow window');
      await win.webContents.executeJavaScript('window.__codenodeUi.setState({navigationOpen:true,conversationOpen:true,conversationAutoHidden:false})');
      win.setSize(1300,850); await sleep(100);
      console.log('RESPONSIVE WORKBENCH: PASS (five window sizes, both themes, maximum widths, new chat)');
    }
    if (process.env.CODENODE_FIRST_SEND_UI_TEST === '1') {
      await win.webContents.executeJavaScript(`(() => { const input=document.querySelector('.pp-input'); input.focus(); input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true})); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'你好'); input.dispatchEvent(new Event('input',{bubbles:true})); input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',isComposing:true,bubbles:true})); })()`);
      await sleep(150);
      assert.equal(firstSendCalls,0,'IME Enter must only confirm composing text');
      await win.webContents.executeJavaScript(`document.querySelector('.pp-input').dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))`);
      await sleep(80);
      await win.webContents.executeJavaScript(`document.querySelector('.pp-input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true}))`);
      await waitFor(async () => firstSendCalls === 1, '首次发送你好');
      assert.ok(await win.webContents.executeJavaScript('document.querySelector(".cs-msg-agent-name + [role=status]") !== null'));
      for (const theme of ['dark','light']) {
      await win.webContents.executeJavaScript('window.__codenodeUi.setState({theme:'+JSON.stringify(theme)+'})');
      for (const width of [1300,900,500]) {
        win.setSize(width,740); await sleep(150);
        const layout = await win.webContents.executeJavaScript(`(() => {const a=document.querySelector('.pp-composer').getBoundingClientRect(),b=document.querySelector('.pp-input').getBoundingClientRect(),c=document.querySelector('.pp-stop').getBoundingClientRect(),host=document.querySelector('.workspace-main').getBoundingClientRect(),controls=document.querySelector('.pp-controls');return {input:b.height,stop:c.height,editable:!document.querySelector('.pp-input').disabled,contained:c.right<=a.right&&b.left>=a.left&&b.right<=a.right,overflow:controls.scrollWidth>controls.clientWidth,bottom:a.bottom<=host.bottom+1};})()`);
        assert.ok(layout.input>=28 && layout.stop>=24 && layout.editable && layout.contained && !layout.overflow && layout.bottom, 'running composer must stay visible and contained at '+width+': '+JSON.stringify(layout));
      }
      }
      win.setSize(1300,850); win.showInactive(); await sleep(150);
      fs.mkdirSync(path.join(__dirname,"../../out"),{recursive:true});
      fs.writeFileSync(path.join(__dirname,"../../out/first-send-running.png"),(await win.webContents.capturePage()).toPNG());
      completeFirstSend();
      await waitFor(async () => await win.webContents.executeJavaScript('!window.__codenodeSession.getState().streaming && document.querySelector(".ap-body").textContent.includes("你好，我能为你做什么？")'), '首次回复显示');
      win.hide();
      assert.equal(firstSendCalls,1,'first send must run exactly once');
      console.log('FIRST SEND UI: PASS (Chinese IME, immediate status, running layout, reply)');
    }
    if (process.env.CODENODE_WORKBENCH_UI_TEST === '1') {
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().updatePreferences({advancedMode:true,vectorEditorEnabled:true})');
      await waitFor(async () => await win.webContents.executeJavaScript('!!document.querySelector(".canvas-wrap")'), '空画布');
      assert.equal(await win.webContents.executeJavaScript('!!document.querySelector(".canvas-tutorial-hint")'), false);
      await win.webContents.executeJavaScript("document.querySelector('.model-connection-trigger').click()");
      await waitFor(() => win.webContents.executeJavaScript("!!document.querySelector('.model-box-picker .pp-model')"), '盒子内的模型选择');
      const otherModel = await win.webContents.executeJavaScript('window.__codenodeUi && document.querySelector(".model-connection-trigger").title');
      await win.webContents.executeJavaScript('document.querySelector(".pp-model").click()');
      await sleep(80);
      await win.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.hermes-model-row > button:first-child')).find(button=>button.textContent.includes('Pro')).click()`);
      await waitFor(async () => await win.webContents.executeJavaScript('document.querySelector(".model-connection-trigger").title.includes("Pro")'), '切换到 Pro');
      assert.equal(JSON.parse(fs.readFileSync(path.join(app.getPath('userData'),'models.json'),'utf8')).activeId, 'deepseek-v4-pro');
      await win.webContents.executeJavaScript('document.querySelector(".pp-model").click()');
      await sleep(80);
      await win.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.hermes-model-row > button:first-child')).find(button=>button.textContent.includes('Flash')).click()`);
      await waitFor(async () => await win.webContents.executeJavaScript('document.querySelector(".model-connection-trigger").title.includes("Flash")'), '切回 Flash');
      const frame = await win.webContents.executeJavaScript(`(() => {const input=getComputedStyle(document.querySelector('.pp-input')),composer=getComputedStyle(document.querySelector('.pp-composer'));return {input:input.borderWidth,outer:composer.borderWidth,radius:composer.borderRadius};})()`);
      assert.equal(frame.input, '0px'); assert.equal(frame.outer, '1px'); assert.equal(frame.radius,'18px');
      const modelWidth = await win.webContents.executeJavaScript(`document.querySelector('.pp-model').getBoundingClientRect().width`);
      assert.ok(modelWidth >= 120, '配置盒中的模型名应可读');
      await win.webContents.executeJavaScript("document.querySelector('.composer-model-box .mm-close').click()");
      assert.equal(await win.webContents.executeJavaScript('document.querySelectorAll(".canvas-tutorial-hint button").length'), 0);
      assert.equal(await win.webContents.executeJavaScript('!!document.querySelector(".project-navigation")'), true);
      assert.equal(await win.webContents.executeJavaScript('document.querySelectorAll(".project-nav-foot button").length'), 0);
      assert.deepEqual(await win.webContents.executeJavaScript('Array.from(document.querySelectorAll(".project-nav-title button")).map(b=>b.getAttribute("aria-label"))'), ['打开文件夹']);
      await win.webContents.executeJavaScript(`(() => { const input=document.querySelector('.pp-input'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'draft retained'); input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
      await sleep(80);
      for (const view of ['node','project','agent']) {
        console.log('VIEW SWITCH', view);
        await win.webContents.executeJavaScript(`window.__codenodeUi.getState().setSideTab('${view}')`);
        await sleep(80);
        assert.ok(await win.webContents.executeJavaScript(`document.querySelector('.workspace-${view}') !== null`));
      }
      assert.equal(await win.webContents.executeJavaScript('document.querySelector(".pp-input").value'), 'draft retained');
      const canvasWidth = await win.webContents.executeJavaScript('document.querySelector(".canvas-wrap").getBoundingClientRect().width');
      await win.webContents.executeJavaScript('document.querySelector(".conversation-toggle").click()');
      await sleep(100);
      assert.ok(await win.webContents.executeJavaScript('document.querySelector(".conversation-right").hidden'));
      assert.ok(await win.webContents.executeJavaScript('document.querySelector(".canvas-wrap").getBoundingClientRect().width') > canvasWidth);
      await win.webContents.executeJavaScript('document.querySelector(".conversation-toggle").click()');
      await sleep(100);
      assert.equal(await win.webContents.executeJavaScript('document.querySelector(".pp-input").value'), 'draft retained');
      await win.webContents.executeJavaScript(`document.querySelector('.conversation-resize').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))`);
      await sleep(80);
      assert.equal(await win.webContents.executeJavaScript('window.__codenodeUi.getState().conversationWidth'), 416);
      await win.webContents.executeJavaScript(`(() => {const handle=document.querySelector('.conversation-resize'),right=document.querySelector('.conversation-right').getBoundingClientRect().right;handle.dispatchEvent(new PointerEvent('pointerdown',{button:0,bubbles:true}));window.dispatchEvent(new PointerEvent('pointermove',{clientX:right-480}));window.dispatchEvent(new PointerEvent('pointerup',{}));})()`);
      await sleep(80);
      assert.equal(await win.webContents.executeJavaScript('window.__codenodeUi.getState().conversationWidth'), 480);
      assert.equal(await win.webContents.executeJavaScript('localStorage.getItem("codenode.conversationWidth")'), '480');
      await win.webContents.executeJavaScript(`document.querySelector('.conversation-resize').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
      await sleep(80);
      assert.equal(await win.webContents.executeJavaScript('window.__codenodeUi.getState().conversationWidth'), 400);
      await win.webContents.executeJavaScript(`(() => {const handle=document.querySelector('.navigation-resize'),left=document.querySelector('.project-navigation').getBoundingClientRect().left;handle.dispatchEvent(new PointerEvent('pointerdown',{button:0,bubbles:true}));window.dispatchEvent(new PointerEvent('pointermove',{clientX:left+300}));window.dispatchEvent(new PointerEvent('pointerup',{}));})()`);
      await sleep(80);
      assert.equal(await win.webContents.executeJavaScript('window.__codenodeUi.getState().navigationWidth'), 300);
      assert.equal(await win.webContents.executeJavaScript('document.querySelector(".project-navigation").getBoundingClientRect().width'), 300);
      assert.equal(await win.webContents.executeJavaScript('localStorage.getItem("codenode.navigationWidth")'), '300');
      await win.webContents.executeJavaScript(`document.querySelector('.navigation-resize').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
      await sleep(80);
      assert.equal(await win.webContents.executeJavaScript('window.__codenodeUi.getState().navigationWidth'), 216);
      assert.equal(await win.webContents.executeJavaScript('Array.from(document.querySelectorAll(".workspace-tabs button")).some(button=>button.textContent==="预览")'), false);
      fs.writeFileSync(path.join(root,'readme.txt'),'文件内容直接打开');
      await win.webContents.executeJavaScript('window.__codenodeProject.getState().refresh()');
      await waitFor(() => win.webContents.executeJavaScript("!document.querySelector('.startup-splash')"), '启动完成后使用快捷键');
      await win.webContents.executeJavaScript(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'p',ctrlKey:true,bubbles:true,cancelable:true}))`);
      await waitFor(async () => await win.webContents.executeJavaScript(`!!document.querySelector('.workspace-project .pm-file[title="readme.txt"]')`), '编辑器项目树');
      await win.webContents.executeJavaScript(`document.querySelector('.workspace-project .pm-file[title="readme.txt"]').click()`);
      await waitFor(async () => await win.webContents.executeJavaScript('document.querySelector(".files-document .dock-code-editor")?.value==="文件内容直接打开"'), '显式编辑入口');
      await sleep(100);
      fs.mkdirSync(path.join(__dirname,"../../out"),{recursive:true});
      fs.writeFileSync(path.join(__dirname,"../../out/unified-file-view.png"),(await win.webContents.capturePage()).toPNG());

      await win.webContents.executeJavaScript(`(() => {const editor=document.querySelector('.files-document .dock-code-editor');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(editor,'修改后的文件内容');editor.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await sleep(80);
      await win.webContents.executeJavaScript(`(() => {const editor=document.querySelector('.files-document .dock-code-editor');editor.focus();editor.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true}));})()`);
      await waitFor(async () => fs.readFileSync(path.join(root,'readme.txt'),'utf8')==='修改后的文件内容', '文件页直接保存');
      for (const [width,height] of [[850,700],[520,600]]) {
        win.setSize(width,height); await sleep(200);
        const codeLayout = await win.webContents.executeJavaScript(`(() => {const area=document.querySelector('.files-document').getBoundingClientRect(),editor=document.querySelector('.dock-code-editor').getBoundingClientRect();return {height:editor.height,contained:editor.left>=area.left&&editor.right<=area.right+1&&editor.bottom<=area.bottom+1,overflow:document.documentElement.scrollWidth>innerWidth};})()`);
        assert.ok(codeLayout.height>=60 && codeLayout.contained && !codeLayout.overflow, 'inline editor fits '+width+'x'+height+': '+JSON.stringify(codeLayout));
      }
      win.setSize(1300,850); await sleep(200);

      await win.webContents.executeJavaScript(`document.querySelector('.files-explorer .pm-file[title="created.cnode"]').click()`);
      await waitFor(async () => await win.webContents.executeJavaScript('document.querySelector(".project-document-summary")?.textContent.includes("画布")'), '工程文件显示摘要');
      assert.equal(await win.webContents.executeJavaScript('!!document.querySelector(".files-document .dock-code-editor")'), false);
      const engineeringBytes = fs.readFileSync(projectFile);
      assert.equal(await win.webContents.executeJavaScript('window.__codenodeProject.getState().saveSelected()'),false);
      assert.equal(await win.webContents.executeJavaScript('window.__codenodeProject.getState().forceSaveSelected()'),false);
      const nativeSave = await win.webContents.executeJavaScript('window.codenode.writeProjectFile('+JSON.stringify(root)+',"created.cnode","invalid text")');
      assert.equal(nativeSave.ok,false);
      assert.ok(fs.readFileSync(projectFile).equals(engineeringBytes),'project container must retain its exact bytes');
      assert.equal(await win.webContents.executeJavaScript('Array.from(document.querySelectorAll(".toolbar button")).some(button=>button.textContent.trim()==="编辑")'),false);

      await win.webContents.executeJavaScript(`document.querySelector('.activity-bar button[aria-label="工作台"]').click()`);
      await sleep(80);
      const ui = source => win.webContents.executeJavaScript(source);
      const projectOrder = () => ui('Array.from(document.querySelectorAll(".project-group-name"),button=>button.title)');
      const beforeProjectOrder = await projectOrder();
      const projectGroup = file => `[...document.querySelectorAll('.project-group')].find(group => group.dataset.projectPath === ${JSON.stringify(file)})`;
      const chooseProject = async file => {
        await ui(`(${projectGroup(file)}).querySelector('.project-group-name').click()`);
        await waitFor(() => ui(`window.__codenodeProject.getState().projectFile===${JSON.stringify(file)} &&
          !!(${projectGroup(file)})?.querySelector('.project-group-name[aria-current=page]:not(:disabled)')`), '切换到 ' + path.basename(file));
        assert.deepEqual(await projectOrder(), beforeProjectOrder, 'switching a project must not reorder the sidebar');
      };
      // The current navigation opens the project directly and only shows that project's chats.
      assert.equal(await ui(`!!(${projectGroup(alternateFile)}).querySelector('.project-chat-list')`), false);
      await chooseProject(alternateFile);
      assert.equal(await ui('window.__codenodeSession.getState().activeId'), 'alternate-session');
      assert.equal(await ui(`!!(${projectGroup(projectFile)}).querySelector('.project-chat-list')`), false);
      await chooseProject(projectFile);
      assert.equal(await ui('window.__codenodeProject.getState().root'), root);
      await ui(`(()=>{const menu=(${projectGroup(projectFile)}).querySelector('.project-row-menu');menu.open=true;
        [...menu.querySelectorAll('button')].find(b=>b.textContent==='置顶').click()})()`);
      await waitFor(()=>ui("document.querySelector('.project-group-name').textContent.includes('置顶')"), '项目置顶');

      // A draft has no permanent thread until the first message. All conversations share the one canvas.
      const originalSession = await ui('window.__codenodeSession.getState().activeId');
      const originalThread = await ui('window.__codenodeSession.getState().threadId');
      await ui('window.__codenodeSession.getState().pushUser("原对话记录")');
      const beforeDraftCount = await ui('window.__codenodeSession.getState().threads.length');
      await ui('document.querySelector(".thread-create").click()');
      await waitFor(()=>ui('window.__codenodeSession.getState().pendingThread && document.querySelector(".pp-input").value===""'), '空白聊天');
      const draftId = await ui('window.__codenodeSession.getState().threadId');
      assert.notEqual(draftId, originalThread);
      assert.equal(await ui('window.__codenodeSession.getState().threads.length'), beforeDraftCount);
      assert.equal(await ui('document.querySelectorAll(".ap-body .cs-msg").length'), 0);
      await ui('document.querySelector(".thread-create").click()');
      assert.equal(await ui('window.__codenodeSession.getState().threadId'), draftId, 'repeated New must reuse the blank draft');
      await ui('window.__codenodeSession.getState().pushUser("第一条任务")');
      assert.equal(await ui('window.__codenodeSession.getState().threads.length'), beforeDraftCount + 1);
      assert.equal(await ui('window.__codenodeSession.getState().activeId'), originalSession);
      await waitFor(()=>ui(`!!document.querySelector('[data-thread-id="${originalThread}"]')`), '原聊天入口');
      await ui(`document.querySelector('[data-thread-id="${originalThread}"]').click()`);
      await waitFor(()=>ui('document.querySelector(".ap-body").innerText.includes("原对话记录")'), '还原原聊天');
      assert.equal(await ui('document.querySelector(".ap-body").innerText.includes("第一条任务")'), false);

      // Keep the legacy all-archived restore guard. Repeated newCanvas now ensures one active canvas.
      const legacy = await ui(`(()=>{
        const store=window.__codenodeSession, get=store.getState;
        get().syncActiveGraph();
        const original=get(); original.order.forEach(id=>get().setArchived(id,true));
        const archived=get(),count=archived.order.length;
        archived.restoreSessions(archived.order.map(id=>archived.sessions[id]),archived.messages);
        const restored=get();
        get().newCanvas();const first=get().current();
        get().newCanvas();const again=get().current();
        get().restoreSessions(original.order.map(id=>original.sessions[id]),original.messages,original.activeId,original.memoryConversationId,original.memoryTaskEpoch);
        store.setState({threads:original.threads,threadId:original.threadId,pendingThread:original.pendingThread});
        return {count,archivedId:archived.activeId,restoredId:restored.activeId,restoredCount:restored.order.length,
          name:first.label,reused:first.id===again.id};
      })()`);
      assert.deepEqual(legacy, {count:1,archivedId:null,restoredId:null,restoredCount:1,name:'画布1',reused:true});
      assert.equal(await ui('window.__codenodeSession.getState().activeId'), originalSession);
      assert.equal(await ui('window.__codenodeSession.getState().messages.some(m=>m.content==="原对话记录")'),true);
      const samePage = await win.webContents.executeJavaScript(`(() => { const canvas=document.querySelector('.canvas-wrap').getBoundingClientRect(), composer=document.querySelector('.pp-composer').getBoundingClientRect(), panel=document.querySelector('.conversation-right').getBoundingClientRect(); return {canvas:canvas.height,composer:composer.height,separated:canvas.right<=panel.left,mode:getComputedStyle(document.querySelector('.conversation-right')).position,visible:getComputedStyle(document.querySelector('.workspace-canvas')).visibility}; })()`);
      assert.ok(samePage.canvas > 150 && samePage.composer > 80 && (samePage.separated || samePage.mode === 'absolute') && samePage.visible === 'visible', 'canvas and composer must be usable together on the same page');
      const savedThread = () => cnode.decodeCnode(fs.readFileSync(projectFile)).canvases?.threads?.find(t=>t.id===originalThread);
      await ui(`document.querySelector('[data-thread-id="${originalThread}"] + .chat-archive-action').click()`);
      await waitFor(async()=>!!savedThread()?.archiveKey, '归档写入工程');
      assert.notEqual(await ui('window.__codenodeSession.getState().threadId'),originalThread);
      assert.equal(await ui('window.__codenodeSession.getState().activeId'),originalSession);
      win.webContents.reload();
      await waitFor(()=>ui(`window.__codenodeUi?.getState().booted && window.__codenodeProject.getState().projectFile===${JSON.stringify(projectFile)}
        && document.querySelectorAll('.project-group-name').length>1 && !document.querySelector('.startup-splash')`).catch(()=>false), '重启后恢复原工程');
      assert.equal(await ui(`!!document.querySelector('[data-thread-id="${originalThread}"]')`),false);
      assert.deepEqual(await projectOrder(),beforeProjectOrder,'project order must survive reload and reopening');
      await ui('document.querySelector(".global-settings-trigger").click()');
      await waitFor(()=>ui('!!document.querySelector(".settings-archive button")'), '设置中的归档入口');
      await ui('document.querySelector(".settings-archive button").click()');
      await waitFor(()=>ui('document.querySelector(".archived-chat-row")?.textContent.includes("原对话记录")'), '重启后保留归档');
      await ui(`document.querySelector('.archived-chat-row button[aria-label^="恢复聊天"]').click()`);
      await waitFor(async()=>!!savedThread() && !savedThread().archiveKey, '恢复写入工程');
      await waitFor(()=>ui(`!!document.querySelector('[data-thread-id="${originalThread}"]') && window.__codenodeSession.getState().messages.some(m=>m.content==="原对话记录")`), '恢复原聊天消息');
      await win.webContents.executeJavaScript('document.querySelector(".settings-close").click();document.querySelector(".global-settings-trigger").click()');
      await waitFor(async () => await win.webContents.executeJavaScript('!!document.querySelector(".settings-layout nav")'), '打开设置');
      await win.webContents.executeJavaScript(`[...document.querySelectorAll('.settings-layout nav button')].find(b=>b.textContent==='项目与工具').click()`);
      await win.webContents.executeJavaScript(`document.querySelector('[data-settings-page="rag"]').click()`);
      await waitFor(async () => await win.webContents.executeJavaScript('!!document.querySelector(".dock-rag-settings")'), '展开项目检索');
      await sleep(150);
      fs.mkdirSync(path.join(__dirname,"../../out"),{recursive:true});
      const settingsShot = await Promise.race([win.webContents.capturePage(),sleep(5000).then(()=>{throw new Error('capture timeout');})]);
      fs.writeFileSync(path.join(__dirname,"../../out/global-settings.png"),settingsShot.toPNG());
      await win.webContents.executeJavaScript('document.querySelector(".settings-close").click()');
      assert.equal(await win.webContents.executeJavaScript('Array.from(document.querySelectorAll(".toolbar button")).some(b=>b.textContent.trim()==="终端")'), false);
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().openDock("terminal")');
      await waitFor(async () => await win.webContents.executeJavaScript('Array.from(document.querySelectorAll(".dock-tabs button")).some(b=>b.textContent==="终端")'), '按需加载工作台 Dock');
      assert.equal(await win.webContents.executeJavaScript('Array.from(document.querySelectorAll(".dock-tabs button")).filter(b=>b.textContent==="终端").length'), 1);
      assert.equal(await win.webContents.executeJavaScript('Array.from(document.querySelectorAll(".dock-tabs button")).some(b=>["检索设置","扩展"].includes(b.textContent))'), false);
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().closeDock()');
      await win.webContents.executeJavaScript("document.querySelector('.model-connection-trigger').click()");
      await waitFor(() => win.webContents.executeJavaScript("!!document.querySelector('.model-box-picker .pp-model')"), '盒子内的模型选择');
      await win.webContents.executeJavaScript(`document.querySelector('.pp-model').click()`);
      await sleep(100);
      await win.webContents.executeJavaScript(`document.querySelector('.hermes-settings-trigger').click()`);
      await sleep(100);
      const flyout = await ui(`(() => {
        const main=document.querySelector('.hermes-model-menu').getBoundingClientRect();
        const sub=document.querySelector('.hermes-effort-menu').getBoundingClientRect();
        return {side:main.right+sub.width<innerWidth ? sub.left>=main.right : sub.right<=main.left,
          fits:sub.width>0 && sub.left>=0 && sub.right<=innerWidth && sub.top>=0 && sub.bottom<=innerHeight};
      })()`);
      assert.deepEqual(flyout,{side:true,fits:true},'effort appears next to the model menu, opening to the left when the right edge is too close');
      await sleep(150);
      fs.mkdirSync(path.join(__dirname,"../../out"),{recursive:true});
      const pickerShot = await Promise.race([win.webContents.capturePage(),sleep(5000).then(()=>{throw new Error('capture timeout');})]);
      fs.writeFileSync(path.join(__dirname,"../../out/hermes-model-picker.png"),pickerShot.toPNG());
      await win.webContents.executeJavaScript(`document.querySelectorAll('.hermes-effort-menu button')[2].click()`);
      await sleep(100);
      assert.ok(await win.webContents.executeJavaScript('document.querySelector(".pp-model").textContent.includes("max")'));
      assert.equal(await win.webContents.executeJavaScript('document.querySelectorAll(".pp-controls > select.pp-effort").length'), 0);
      await win.webContents.executeJavaScript('document.querySelector(".pp-model").click()');
      await ui('document.querySelector(".composer-model-box .mm-close").click()');
      assert.equal(await win.webContents.executeJavaScript('Array.from(document.querySelectorAll(".toolbar summary")).some(el=>el.textContent.includes("项目"))'), false);
      const checkpoints=Menu.getApplicationMenu().getMenuItemById('checkpoints');
      checkpoints.click(checkpoints,win);
      await waitFor(async () => await win.webContents.executeJavaScript('!!document.querySelector(".dock-checkpoints")'), '恢复菜单入口');
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().closeDock()');
      await sleep(200);
      fs.mkdirSync(path.join(__dirname,"../../out"),{recursive:true});
      const capture = await Promise.race([win.webContents.capturePage(),sleep(5000).then(()=>{throw new Error('capture timeout');})]);
      fs.writeFileSync(path.join(__dirname,"../../out/workbench-clean.png"),capture.toPNG());
      fs.writeFileSync(path.join(__dirname,"../../out/workbench-glass-dark.png"),capture.toPNG());
      assert.equal(await win.webContents.executeJavaScript('!!document.querySelector(".toolbar-theme")'), false);
      await ui('window.__codenodeUi.getState().setTheme("dark")');
      await ui('window.__codenodeUi.getState().openSettings("general")');
      await waitFor(()=>ui('!!document.querySelector("[data-theme-choice=light]")'), '日间主题按钮');
      await ui('document.querySelector("[data-theme-choice=light]").click()');
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().closeSettings()');
      await waitFor(async () => await win.webContents.executeJavaScript('document.documentElement.dataset.theme==="light"'), '日间主题');
      await sleep(250);
      assert.equal(await win.webContents.executeJavaScript('localStorage.getItem("codenode.theme")'), 'light');
      const material = await win.webContents.executeJavaScript(`(() => { const panel=getComputedStyle(document.querySelector('.pp-composer')); return {background:panel.backgroundColor,blur:panel.backdropFilter}; })()`);
      assert.deepEqual(material, {background:'rgb(255, 255, 255)',blur:'none'}, '日间输入框应保持纯白、不透明');
      const dayCapture = await Promise.race([win.webContents.capturePage(),sleep(5000).then(()=>{throw new Error('capture timeout');})]);
      fs.writeFileSync(path.join(__dirname,"../../out/workbench-glass-light.png"),dayCapture.toPNG());
      win.setSize(500,740); await sleep(200);
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().setSideTab("agent");window.__codenodeUi.setState({conversationOpen:true,conversationAutoHidden:false})');
      await sleep(100);
      const narrow = await win.webContents.executeJavaScript(`(() => { const toolbar=document.querySelector('.toolbar'); const input=document.querySelector('.pp-input'); return {overflow:toolbar.scrollWidth>toolbar.clientWidth,input:input.getBoundingClientRect().width}; })()`);
      assert.ok(!narrow.overflow && narrow.input>200, 'narrow window toolbar and composer must remain usable');
      win.setSize(1300,850);
      await sleep(100);
      await win.webContents.executeJavaScript(`(() => { const graph=window.__codenodeStore.getState(); graph.addNode({id:'phase-one',type:'task',position:{x:40,y:40},data:{label:'阶段一',prompt:'',status:'pending'}}); graph.addNode({id:'phase-two',type:'stage',position:{x:400,y:40},data:{label:'阶段二',prompt:'第二阶段原文',status:'pending'}}); graph.setSelectedIds(['phase-one']); })()`);
      await sleep(100);
      await win.webContents.executeJavaScript(`(() => { const input=document.querySelector('.node-editor textarea'); input.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'第一阶段任务'); input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
      await sleep(100);
      assert.equal(await win.webContents.executeJavaScript('document.querySelector(".node-editor textarea").value'), '第一阶段任务');
      assert.equal(await win.webContents.executeJavaScript('!!document.querySelector(".node-editor button[aria-label=保存节点]")'), false);
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().updatePreferences({autoSaveEnabled:true,autoSaveDelayMs:500})');
      await waitFor(async () => cnode.decodeCnode(fs.readFileSync(projectFile)).canvases?.sessions.some(s=>s.root?.nodes.some(n=>n.id==='phase-one' && n.data.prompt==='第一阶段任务')), '节点指令自动写入工程');
      await win.webContents.executeJavaScript('window.__codenodeStore.getState().setSelectedIds(["phase-two"])');
      await sleep(100);
      assert.equal(await win.webContents.executeJavaScript('document.querySelector(".node-editor textarea").value'), '第二阶段原文');
      await win.webContents.executeJavaScript('window.__codenodeStore.getState().updateNodeData("phase-one",{status:"running"})');
      await sleep(100);
      assert.ok(await win.webContents.executeJavaScript('!!document.querySelector(".wf-node-task.wf-status-running")'));
      assert.equal(await win.webContents.executeJavaScript('document.querySelector(".conversation-workspace").textContent.includes("你好")'), false);
      await win.webContents.executeJavaScript('window.__codenodeStore.getState().clear()');
      await sleep(100);
      await win.webContents.executeJavaScript('document.querySelector(".canvas-add-trigger").click()'); await sleep(80); await win.webContents.executeJavaScript('document.querySelector(".add-menu-item[data-node-type=vector]").click()');
      await waitFor(async () => await win.webContents.executeJavaScript('!!document.querySelector(".wf-vector-stage .vs-stage")'), '画布节点绘图区');
      const nodeLayout = await win.webContents.executeJavaScript(`(() => { const node=document.querySelector('.wf-vector'); const rail=node.querySelector('.wf-vector-rail'); return {welcome:!!document.querySelector('.canvas-tutorial-hint'),railOverflow:rail.scrollWidth>rail.clientWidth,stage:node.querySelector('.wf-vector-stage').getBoundingClientRect().width}; })()`);
      assert.ok(!nodeLayout.welcome && !nodeLayout.railOverflow && nodeLayout.stage>100, '画布节点绘图区和工具仍可操作');
      win.webContents.reload();
      await waitFor(async () => await win.webContents.executeJavaScript('!!window.__codenodeUi && document.documentElement.dataset.theme==="light"').catch(()=>false), '重载后保留日间主题');
      assert.equal(await win.webContents.executeJavaScript('window.__codenodeUi.getState().theme'), 'light');
      console.log('WORKBENCH CLEAN UI: PASS (menus, empty state, model row, narrow window)');
    }
    if (process.env.CODENODE_MODELS_UI_TEST === '1') {
      const modelFile = path.join(app.getPath('userData'), 'models.json');
      const locked = { id: 'legacy', label: 'Legacy', model: 'legacy', apiKey: 'safe:v1:invalid-cipher' };
      fs.writeFileSync(modelFile, JSON.stringify({ models: [locked], activeId: 'legacy' }));
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().openModelManager()');
      await waitFor(async () => await win.webContents.executeJavaScript('document.querySelector(".mm-provider-dialog")?.textContent.includes("部分旧 Key")'), '失效 Key 恢复提示');
      assert.ok(await win.webContents.executeJavaScript('!!document.querySelector(".mm-provider-sidebar") && !!document.querySelector(".mm-provider-detail")'));
      await win.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.mm-provider-dialog button')).find(b=>b.textContent.includes('添加供应商')).click()`);
      await win.webContents.executeJavaScript(`(()=>{const select=document.querySelector('select[aria-label="供应商"]');select.value='deepseek';select.dispatchEvent(new Event('change',{bubbles:true}));const input=document.querySelector('input[aria-label="API Key"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'synthetic-ui-key');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await sleep(100);
      await win.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.mm-provider-dialog button')).find(b=>b.textContent==='连接').click()`);
      await waitFor(async () => await win.webContents.executeJavaScript('document.querySelectorAll(".mm-provider-model-list button").length===2'), '实时模型列表');
      assert.equal(await win.webContents.executeJavaScript('document.querySelector(".mm-key-row input").value'), 'syntheti*****-key');
      await win.webContents.executeJavaScript('document.querySelectorAll(".mm-provider-model-list button")[1].click()');
      await win.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.mm-provider-dialog button')).find(b=>b.textContent==='保存并使用').click()`);
      await waitFor(async () => JSON.parse(fs.readFileSync(modelFile,'utf8')).activeId === 'deepseek:beta', '保存连接');
      const stored = JSON.parse(fs.readFileSync(modelFile,'utf8'));
      assert.equal(stored.activeId, 'deepseek:beta');
      assert.deepEqual(stored.models.find(model=>model.id==='legacy'), locked);
      assert.equal(fs.readFileSync(modelFile,'utf8').includes('synthetic-ui-key'), false);
      const usable = require("../../electron/modelStore.cjs").readUsableModels(app.getPath('userData'), {});
      assert.equal(usable.models.find(model=>model.id==='deepseek:beta').apiKey, 'synthetic-ui-key');
      assert.equal(usable.models.find(model=>model.id==='deepseek:alpha').apiKey, 'synthetic-ui-key');
      assert.equal(usable.models.find(model=>model.id==='legacy').apiKeyError, true);
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().closeModelManager()');
      await sleep(80);
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().openModelManager()');
      await waitFor(async () => await win.webContents.executeJavaScript('document.querySelector(".mm-key-row input")?.value === "syntheti*****-key"'), '重开窗口显示脱敏 Key');
      assert.equal(await win.webContents.executeJavaScript('document.querySelectorAll(".mm-provider-model-list button").length'), 2);
      await win.webContents.executeJavaScript('document.querySelectorAll(".mm-provider-model-list button")[0].click()');
      await waitFor(async () => JSON.parse(fs.readFileSync(modelFile,'utf8')).activeId === 'deepseek:alpha', '共享 Key 直接切换模型');
      assert.equal(await win.webContents.executeJavaScript('document.querySelector(".mm-key-row input").value'), 'syntheti*****-key');
      await waitFor(async () => await win.webContents.executeJavaScript(`!Array.from(document.querySelectorAll('.mm-provider-dialog button')).find(b=>b.textContent.includes('添加供应商'))?.disabled`), '供应商操作恢复');
      await win.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.mm-provider-dialog button')).find(b=>b.textContent.includes('添加供应商')).click()`);
      await waitFor(async () => await win.webContents.executeJavaScript('!!document.querySelector("select[aria-label=供应商]")'), '添加供应商表单');
      const providerEntries = await win.webContents.executeJavaScript('Array.from(document.querySelectorAll("select[aria-label=供应商] option")).map(o=>o.value)');
      assert.ok(providerEntries.includes('kimi') && providerEntries.includes('minimax') && providerEntries.includes('custom'), '主流供应商和兼容入口必须出现在 UI');
      await win.webContents.executeJavaScript(`(()=>{const select=document.querySelector('select[aria-label="供应商"]');select.value='custom';select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      assert.ok(await win.webContents.executeJavaScript(`!!document.querySelector('input[aria-label="供应商名称"]') && !!document.querySelector('input[aria-label="Base URL"]') && !!document.querySelector('select[aria-label="API 格式"]')`));
      win.setSize(500, 740);
      await sleep(200);
      const narrow = await win.webContents.executeJavaScript(`(() => { const dialog=document.querySelector('.mm-connect-dialog'); const input=dialog.querySelector('.mm-key-row input'); const a=dialog.getBoundingClientRect(), b=input.getBoundingClientRect(); return {width:a.width, window:innerWidth, inputWidth:b.width, overflow:dialog.scrollWidth>dialog.clientWidth}; })()`);
      assert.ok(narrow.width < narrow.window && narrow.inputWidth > 100 && !narrow.overflow, '窄窗口模型管理控件必须可见');
      win.setSize(1300, 850);
      await sleep(200);
      if (process.env.CODENODE_UI_CAPTURE === '1') {
        win.showInactive();
        await sleep(200);
        const screenshot = await Promise.race([win.webContents.capturePage(), sleep(5000).then(() => { throw new Error('Screenshot timed out'); })]);
        fs.mkdirSync(path.join(__dirname, "../../out"), { recursive: true });
        fs.writeFileSync(path.join(__dirname, "../../out/model-connection-ui.png"), screenshot.toPNG());
        win.hide();
      }
      await win.webContents.executeJavaScript('window.__codenodeUi.getState().closeModelManager()');
      await win.webContents.executeJavaScript('window.__codenodeUi.setState({conversationOpen:true,conversationAutoHidden:false})');
      await waitFor(() => win.webContents.executeJavaScript("document.querySelector('.model-connection-trigger')?.getBoundingClientRect().width > 0"), '显示模型按钮');
      assert.deepEqual(await win.webContents.executeJavaScript(`(() => {
        const button = document.querySelector('.model-connection-trigger');
        const rect = button.getBoundingClientRect();
        return {icon:!!button.querySelector('svg'),text:button.textContent.trim(),width:rect.width,height:rect.height,
          secondButton:!!document.querySelector('.pp-controls .pp-model-picker')};
      })()`), {icon:true, text:'', width:28, height:28, secondButton:false});
      await win.webContents.executeJavaScript("document.querySelector('[aria-label=配置模型连接]').click()");
      await waitFor(() => win.webContents.executeJavaScript(`!!document.querySelector('.composer-model-box [aria-label="Base URL"]')`), '对话模型配置盒');
      assert.ok(await win.webContents.executeJavaScript(`(() => {
        const dialog = document.querySelector('.composer-model-box [role=dialog]');
        const box = dialog.getBoundingClientRect();
        const rail = document.querySelector('.conversation-right').getBoundingClientRect();
        return box.height > box.width && box.left >= rail.left && box.right <= rail.right &&
          !!dialog.querySelector('.model-box-picker') && !dialog.querySelector('.model-advanced, .mm-connect-note, [aria-label="选择模型连接"], [aria-label="API 格式"]') &&
          dialog.querySelector('[aria-label="API Key"]').type === 'password' &&
          !dialog.querySelector('[aria-label="模型或部署 ID"]') && !document.querySelector('.mm-mask');
      })()`), '模型配置必须局限在右侧栏');
      await win.webContents.executeJavaScript("document.querySelector('.composer-model-box .mm-close').click()");
      const modelUi = code => win.webContents.executeJavaScript(code);
      process.env.HERMES_HOME = path.join(root, 'hermes-profile');
      fs.mkdirSync(process.env.HERMES_HOME);
      fs.writeFileSync(path.join(process.env.HERMES_HOME, 'config.yaml'), 'model:\n  default: step-5-preview\n');
      const setBackend = async backend => {
        const result = await modelUi(`window.codenode.backendSave(window.__codenodeProject.getState().root, 'project', ${JSON.stringify(backend)})`);
        assert.equal(result.ok, true);
        await modelUi("window.dispatchEvent(new Event('codenode-backend-settings'))");
      };
      await setBackend({ backend: 'hermes', sandbox: 'workspace-write' });
      await waitFor(() => modelUi("document.querySelector('.model-connection-trigger')?.textContent === 'step-5-preview'"), '输入栏显示 Hermes 默认模型');
      await modelUi("document.querySelector('.model-connection-trigger').click()");
      await waitFor(() => modelUi("document.querySelector('.agent-model-current strong')?.textContent === 'step-5-preview'"), '弹窗显示模型名称');
      assert.equal(await modelUi("!!document.querySelector('.composer-model-box :is(input, .mm-provider-sidebar, .model-connection-actions)')"), false);
      assert.equal(await modelUi("window.codenode.agentConfig(window.__codenodeProject.getState().root).then(c => c.backend.settings.model)"), '', '显示默认值不能覆盖 Agent 配置');
      await modelUi("document.querySelector('.mm-close').click()");
      await setBackend({ backend: 'opencode', sandbox: 'workspace-write', executable: process.execPath, args: [path.resolve(__dirname, '../fixtures/acp-full.cjs')] });
      await waitFor(() => modelUi("document.querySelector('.model-connection-trigger')?.title.includes('OpenCode')"), '切换外部 Agent');
      await modelUi("document.querySelector('.model-connection-trigger').click()");
      await waitFor(() => modelUi("!!document.querySelector('[aria-label=读取可选模型]')"), '读取模型入口');
      await modelUi("document.querySelector('[aria-label=读取可选模型]').click()");
      await waitFor(() => modelUi("document.querySelector('.agent-model-current strong')?.textContent === 'One'"), 'ACP 当前选项映射到名称');
      await modelUi("document.querySelectorAll('.agent-model-list button')[1].click()");
      await waitFor(() => modelUi("document.querySelector('.model-connection-trigger').textContent === 'Two'"), '外部模型切换同步输入栏');
      await modelUi("document.querySelector('.model-agent-body > button').click()");
      await modelUi(`(() => {
        const input = document.querySelector('.agent-model-manual input');
        input.value = 'long-model-id-'.repeat(9);
        input.form.requestSubmit();
      })()`);
      await waitFor(() => modelUi(`(() => {
        const trigger = document.querySelector('.model-connection-trigger');
        const text = trigger.querySelector('span');
        return trigger.textContent.length > 100 && text.scrollWidth > text.clientWidth &&
          text.getBoundingClientRect().right <= document.querySelector('.composer-voice').getBoundingClientRect().left;
      })()`), '长模型名省略且不遮挡语音按钮');
      await modelUi("document.querySelector('.mm-close').click()");
      await setBackend(null);
      await waitFor(() => modelUi("!!document.querySelector('[aria-label=配置模型连接]')"), '恢复内置模型');
      console.log('MODEL CONNECTION UI: PASS (provider credentials, responsive layout, Hermes default, ACP selection, long model names)');
    }

    const folder = fs.mkdtempSync(path.join(root,'composer-project-'));
    const composerFile = path.join(folder, 'workflow.cnode');
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths:[folder] });
    await win.webContents.executeJavaScript(`document.querySelector('.composer-project summary').click();
      [...document.querySelectorAll('.composer-project[open] button')].find(button => button.textContent.includes('打开项目文件夹')).click()`);
    await waitFor(() => win.webContents.executeJavaScript(`document.querySelector('.composer-project summary').textContent.includes('composer-project')`), '新增后选中项目');
    assert.ok(cnode.decodeCnode(fs.readFileSync(composerFile)).ok);
    assert.equal(await win.webContents.executeJavaScript(`!!document.querySelector('.conversation-welcome, .status-hint')`), false);

    assert.equal(await win.webContents.executeJavaScript("document.querySelector('.pp-input').placeholder"), '描述画布任务、节点或连线…');
    const invalidRoot = fs.mkdtempSync(path.join(root,'invalid-'));
    fs.writeFileSync(path.join(invalidRoot,'workflow.cnode'), 'invalid cnode file');
    dialog.showOpenDialog = async () => ({canceled:false,filePaths:[invalidRoot]});
    await win.webContents.executeJavaScript('window.__codenodeProject.setState({root:null,projectFile:null})');
    await waitFor(async () => await win.webContents.executeJavaScript('!!document.querySelector(".canvas-wrap") && window.__codenodeUi.getState().booted'), '返回启动工作台首页');
    await win.webContents.executeJavaScript('document.querySelector(".workspace-open-folder").click()');
    await waitFor(async () => await win.webContents.executeJavaScript('document.querySelector(".status-toast")?.textContent.includes("打开工作区失败")'), '损坏文件错误提示');
    const error = await win.webContents.executeJavaScript('document.querySelector(".status-toast:not(:empty)").textContent');
    assert.match(error, /打开工作区失败/);
    assert.equal(await win.webContents.executeJavaScript('window.__codenodeProject.getState().root'), null);
    console.log('PROJECT UI TEST: PASS');
    process.exitCode = 0;
    app.quit();
  } catch (error) {
    console.error('PROJECT UI TEST: FAIL', error);
    // Electron can return success from app.quit() despite a failed assertion.
    cleanup();
    app.exit(1);
  }
});

function cleanup() {
  dialog.showSaveDialog = originalSaveDialog;
  dialog.showOpenDialog = originalOpenDialog;
  if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('codenode-project-ui-')) {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  }
}
app.on('will-quit', cleanup);
