'use strict';
const { app, BrowserWindow, dialog } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { createHash } = require('node:crypto');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codenode-execution-ui-'));
const source = process.env.CODENODE_PACKAGED_ASAR || path.join(__dirname, '../..');
const root = path.join(tmp, 'project');
fs.mkdirSync(root);
process.env.CODENODE_USER_DATA_DIR = path.join(tmp, 'data');
process.env.CODENODE_HOME = path.join(tmp, 'home');
process.env.CODENODE_SOUL_FILE = path.join(tmp, 'soul.md');
app.disableHardwareAcceleration();
app.on('browser-window-created', (_, win) => { win.show = () => {}; win.hide(); });
require(path.join(source, 'electron/main.cjs'));
const runStore = require(path.join(source, 'electron/runStore.cjs'));
const memory = require(path.join(source, 'electron/projectMemory.cjs'));
const id = 'run-review';
const file = path.join(root, 'index.ts');
const patch = '+const answer = 42;';
const change = { kind: 'modified', path: 'index.ts', after: createHash('sha256').update('first').digest('hex') };
const report = { status: 'passed', verified: true, files: ['index.ts'], checks: [{ status: 'passed', kind: 'test', exitCode: 0, output: '1 test passed' }] };
const acceptance = { status: 'unconfigured', verified: false, checks: [] };
const longPath = 'src/workspace/' + 'very-long-component-name-'.repeat(6) + 'test.ts';
const changes = { complete: true, files: [change, { path: longPath, kind: 'deleted', after: null }] };
fs.writeFileSync(file, 'first');
runStore.startRun(root, id, { activitySeq: 1, backend: 'codex' });
let seq = 1;
for (const name of ['search_files', 'read_file', 'edit_file', 'execute_shell']) {
  runStore.appendEvent(root, id, 'tool_result', { activitySeq: ++seq, tools: [{ name, callId: name, ok: true }] });
}
runStore.finishRun(root, id, 'completed', { activitySeq: ++seq, state: 'COMPLETED', codeVerification: report, taskAcceptance: acceptance, changes });
runStore.startRun(root, 'prior', { activitySeq: 1, backend: 'codex' });
runStore.finishRun(root, 'prior', 'completed', { activitySeq: 2, state: 'COMPLETED', changes: { complete: true, files: [] } });
assert.ok(memory.save(root, id));
const message = { role: 'assistant', content: '已结束', status: 'done', backendChanges: changes, backendDiff: patch,
  codeVerification: report, taskAcceptance: acceptance, run: { id, startedAt: Date.now(), state: 'COMPLETED' } };
const fixture = [
  { role: 'user', content: '定位工作区切换的入口' },
  { role: 'assistant', content: '已定位', status: 'done', run: { id: 'prior', startedAt: Date.now() - 30000 } },
  { role: 'user', content: '修复切换工作区后画布没有恢复的问题' }, message,
  { ...message, threadId: 'other', run: { id: 'foreign', startedAt: Date.now() } },
];
async function check(changed) {
  const win = new BrowserWindow({ show: false, width: changed ? 920 : 1400, height: 850,
    webPreferences: { sandbox: true, backgroundThrottling: false, preload: path.join(source, 'electron/preload.cjs') } });
  const js = code => win.webContents.executeJavaScript(code).catch(error => { throw Error(code.slice(0,220) + " / " + error.message); });
  async function preview(name) {
    if (!process.env.CODENODE_REVIEW_PREVIEW) return;
    await new Promise(resolve => setTimeout(resolve, 200));
    const image = await win.webContents.capturePage();
    const width = image.getSize().width;
    fs.writeFileSync(path.join(process.env.CODENODE_REVIEW_PREVIEW, name + '.png'),
      image.resize({ width: Math.min(1100, width) }).toPNG());
  }
  async function wait(code) {
    for (let i = 0; i < 200; i++) {
      if (await js(code)) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw Error('Timeout: ' + code + ' ' + await js('document.body.innerText.slice(0,500)'));
  }
  try {
    await win.loadFile(path.join(source, 'dist/index.html'));
    await wait('window.__codenodeUi?.getState().booted && !!document.querySelector(".canvas-wrap")');
    await js(`(async () => {
      const ui = window.__codenodeUi;
      ui.getState().updatePreferences({ autoSaveEnabled: false, autoCollapseSidebars: false });
      await window.__codenodeProject.getState().loadRoot(${JSON.stringify(root)});
      window.__codenodeSession.getState().newCanvas();
      window.__codenodeSession.setState({messages:${JSON.stringify(fixture)}, threadId:'main'});
      ui.setState({conversationOpen:false,sideTab:'agent',stageReplayOpen:false,theme:'${changed ? 'dark' : 'light'}'});
    })()`);
    await wait('!!document.querySelector(".canvas-run-trigger")');
    const graph = () => js('JSON.stringify(window.__codenodeStore.getState().getDocument())');
    const before = await graph();
    await wait('!document.querySelector(".app").inert');
    await js(`[...document.querySelectorAll('.canvas-run-trigger')].find(b=>b.textContent==='项目历史').click()`);
    await wait('!!document.querySelector(".ph-hit")');
    await js(`(()=>{const input=document.querySelector(".ph-dialog input[type=search]"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"index.ts"); input.dispatchEvent(new Event("input",{bubbles:true}));})()`);
    await wait('document.querySelectorAll(".ph-hit").length===1 && document.querySelector(".ph-hit").textContent.includes("index.ts")');
    await preview(changed ? 'history-dark' : 'history-light');
    await js('document.querySelector(".ph-hit").click()');
    await wait('!!document.querySelector(".ph-dialog .eh-verdict")');
    await js(`[...document.querySelectorAll(".ph-tools button")].find(b=>b.textContent==='预览交接').click()`);
    await wait('document.querySelector(".ph-list pre")?.textContent.includes("run-review")');
    await js(`window.__codenodeSession.getState().patchThread("main",{draft:"保留原稿"});[...document.querySelectorAll(".ph-tools button")].find(b=>b.textContent==='追加到当前草稿').click()`);
    await wait('document.querySelector(".pp-input")?.value.includes("run-review")');
    assert.ok(await js('document.querySelector(".pp-input").value.startsWith("保留原稿")'));
    assert.equal(await js('window.__codenodeSession.getState().messages.length'),fixture.length);
    await js('window.__codenodeUi.setState({conversationOpen:false})');
    await wait(`[...document.querySelectorAll('.canvas-run-trigger')].some(b=>b.textContent==='本轮执行')`);
    await js(`[...document.querySelectorAll('.canvas-run-trigger')].find(b=>b.textContent==='本轮执行').click()`);
    await wait(`document.querySelector('.ec-view .eh-verdict')?.innerText.includes('${changed?'已变化':'文件已变更'}')`);
    assert.equal(await js('document.querySelectorAll(".ec-step").length'),4);
    await wait('!document.querySelector(".app").inert');
    await preview(changed ? 'canvas-dark' : 'canvas-light');
    await js('document.querySelector(".ec-step").click()');
    await wait('document.querySelectorAll(".ec-call").length === 2');
    await js('document.querySelector(".ec-zoom button:last-child").click();document.querySelector(".ec-view header button").click()');
    await wait('!document.querySelector(".ec-view")');
    await wait(`[...document.querySelectorAll('.canvas-run-trigger')].some(b=>b.textContent==='本轮执行')`);
    await js(`[...document.querySelectorAll('.canvas-run-trigger')].find(b=>b.textContent==='本轮执行').click()`);
    await wait('document.querySelectorAll(".ec-call").length===2');
    await js('document.querySelector(".ec-result").click()');
    assert.ok(await js('document.querySelector(".ec-verify select").checkVisibility({checkOpacity:true})'));
    await js('window.__codenodeSession.getState().patchThread("main",{draft:"测试草稿"});document.querySelector(".ec-verify button").click()');
    await wait('document.querySelector(".pp-input")?.value.includes("补验")');
    assert.ok(await js('document.querySelector(".pp-input").value.startsWith("测试草稿")'));
    assert.equal(await js('window.__codenodeSession.getState().messages.length'),fixture.length);
    await js('document.querySelector(".ec-view header button").click()');
    await wait('!document.querySelector(".ec-view")');
    assert.equal(await graph(), before);
    await js('window.__codenodeUi.setState({conversationOpen:false})');
    await js(`[...document.querySelectorAll('.canvas-run-trigger')].find(b=>b.textContent==='执行记录').click()`);
    await wait(`document.querySelector('.execution-history')?.innerText.includes('代码校验')`);
    assert.equal(await js('document.querySelectorAll(".execution-history option").length'), 2);
    assert.match(await js('document.querySelector(".execution-history h2").textContent'), /修复切换工作区/);
    assert.match(await js('document.querySelector(".eh-verdict strong").innerText'), changed ? /已变化/ : /文件已变更/);
    assert.equal(await js('document.querySelectorAll(".execution-history nav button").length'), 3);
    await preview(changed ? 'dark' : 'light');
    const templateFile=path.join(tmp,changed?'review-dark.cnode':'review-light.cnode');
    let dialogs=0;
    dialog.showSaveDialog=async (...args)=>{
      assert.equal(args[args.length-1].defaultPath,'workflow-template.cnode');
      dialogs++;
      return dialogs===1 ? {canceled:true,filePath:''} : {canceled:false,filePath:templateFile};
    };
    await js('document.querySelector(".rt-open").click()');
    await wait('!!document.querySelector(".rt-editor")');
    assert.equal(await js('document.querySelector(".rt-save").disabled'),true);
    assert.equal(await js('document.querySelectorAll(".rt-editor article").length'),3);
    await js('document.querySelectorAll(".rt-editor article .rt-select input")[0].click()');
    await js('document.querySelectorAll(".rt-editor article .rt-select input")[2].click()');
    await wait('document.querySelectorAll(".rt-fields").length===2');
    await js('document.querySelector(".rt-editor article:last-child .rt-fields > div input").click()');
    await js('document.querySelector(".rt-editor > .rt-select input").click()');
    await preview(changed?'template-dark':'template-light');
    await js('document.querySelector(".rt-save").click()');
    await wait('document.querySelector(".rt-editor").innerText.includes("已取消保存")');
    assert.ok(!fs.existsSync(templateFile));
    await js('document.querySelector(".rt-save").click()');
    await wait('document.querySelector(".rt-editor").innerText.includes("模板已保存")');
    const template=require(path.join(source,'electron/cnode.cjs')).decodeCnode(fs.readFileSync(templateFile));
    assert.equal(template.ok,true);
    assert.equal(template.manifest.template.kind,'workflow');
    assert.equal(template.graph.nodes.length,2);
    assert.equal(template.graph.edges.length,1);
    assert.ok(template.graph.nodes.every(n=>n.data.status==='pending' && n.data.prompt && n.data.completionCondition));
    assert.doesNotMatch(JSON.stringify(template), /1 test passed|const answer|run-review|修复切换工作区/);
    assert.equal(await graph(),before);
    await js('document.querySelector(".rt-editor + footer button").click()');
    await wait('!!document.querySelector(".execution-history nav button")');
    await js('document.querySelector(".execution-history nav button").click()');
    await wait('document.querySelectorAll(".eh-call").length===2');
    await js('document.querySelector(".eh-overview").click()');
    await wait('!!document.querySelector(".eh-verdict")');
    assert.equal(await js('document.querySelector(".execution-history [data-current]").dataset.current'), changed ? 'changed' : 'matched');
    await js('document.querySelectorAll(".eh-content summary").forEach(s => s.click())');
    const text = await js('document.querySelector(".execution-history").innerText');
    assert.match(text, /const answer = 42/);
    assert.match(text, /1 test passed/);
    if (changed) assert.match(text, /只适用于当时/);
    win.setContentSize(620, 690);
    await wait('window.innerWidth <= 720');
    await preview(changed ? 'narrow-dark' : 'narrow-light');
    assert.ok(await js('Array.from(document.querySelectorAll(".execution-history, .eh-content, .eh-file, .eh-file .eh-name")).every(el=>el.scrollWidth<=el.clientWidth)'));
    await js('const pick=document.querySelector(".execution-history select");pick.value="prior";pick.dispatchEvent(new Event("change",{bubbles:true}))');
    await wait('document.querySelector(".eh-verdict")?.innerText.includes("未发现文件变化")');
    assert.equal(await js('document.querySelectorAll(".execution-history nav").length'), 0);
    await js('pick.value="run-review";pick.dispatchEvent(new Event("change",{bubbles:true}))');
    await wait('!!document.querySelector(".execution-history .eh-file")');
    assert.ok(await js('!document.querySelector(".eh-verdict .eh-configure, .task-acceptance-options, .execution-review-prompt")'));
    await js('window.__codenodeSession.setState({threadId:"other"})');
    await wait('!document.querySelector(".execution-history")');
    assert.equal(await graph(), before);
    const longId = 'long-' + changed;
    runStore.startRun(root,longId,{activitySeq:1,backend:'codex'});
    const calls = Array.from({ length: 500 }, (_, i) => ({ callId: 'a'+i, name: 'read_file', ok: true }));
    runStore.appendEvent(root,longId,'tool_result',{activitySeq:2,tools:calls});
    runStore.appendEvent(root,longId,'tool_result',{activitySeq:3,tools:[{callId:'failed',name:'read_file',ok:false}]});
    runStore.appendEvent(root,longId,'backend_input',{activitySeq:4,phase:'requested'});
    runStore.appendEvent(root,longId,'backend_input',{activitySeq:5,phase:'resolved'});
    runStore.appendEvent(root,longId,'tool_result',{activitySeq:6,tools:calls.map(c=>({...c,callId:'b'+c.callId}))});
    runStore.finishRun(root,longId,'completed',{activitySeq:7,state:'COMPLETED'});
    assert.ok(memory.save(root,longId));
    await js(`window.__codenodeSession.setState({threadId:'main',messages:[{role:'assistant',content:'本轮结束',status:'done',run:{id:'${longId}',startedAt:Date.now()}}]})`);
    await wait(`[...document.querySelectorAll('.canvas-run-trigger')].some(b=>b.textContent==='本轮执行')`);
    await js(`[...document.querySelectorAll('.canvas-run-trigger')].find(b=>b.textContent==='本轮执行').click()`);
    await wait('document.querySelector(".ec-controls")?.innerText.includes("1001 次调用")');
    assert.equal(await js('document.querySelectorAll(".ec-step").length'),5);
    assert.ok(await js('document.querySelector(".ec-step[data-status=failed]").textContent.includes("失败")'));
    assert.ok(await js('document.querySelector(".ec-step[data-status=resolved]").textContent.includes("用户提问")'));
    await js('document.querySelector(".ec-step").click()');
    await wait('document.querySelectorAll(".ec-call").length===50');
    await js('document.querySelector(".ec-details > button:last-child").click()');
    await wait('document.querySelectorAll(".ec-call").length===100');
    assert.equal(await graph(), before);
    await js('document.querySelector(".ec-view header button").click()');
    await wait('!document.querySelector(".ec-view")');
    const focused=BrowserWindow.getFocusedWindow, confirm=dialog.showMessageBox;
    let prompts=0;
    try {
      BrowserWindow.getFocusedWindow=()=>win;
      dialog.showMessageBox=async (...args)=>{
        const opts=args[args.length-1];
        assert.equal(opts.defaultId,0);
        assert.equal(opts.cancelId,0);
        assert.ok(opts.detail.includes(longId));
        return {response:prompts++,checkboxChecked:false};
      };
      await js(`document.querySelector('[data-tip-heading="项目历史"]').click()`);
      await wait(`[...document.querySelectorAll(".ph-hit")].some(el=>el.innerText.includes("${longId}"))`);
      await js(`[...document.querySelectorAll(".ph-hit")].find(el=>el.innerText.includes("${longId}")).click()`);
      await wait('!!document.querySelector(".ph-dialog .eh-verdict")');
      await js('document.querySelector(".ph-remove").click()');
      await wait('!document.querySelector(".ph-remove").disabled');
      assert.equal(prompts,1);
      assert.equal(memory.read(root,longId).saved,true);
      await js('document.querySelector(".ph-remove").click()');
      await wait('document.querySelector(".ph-notice")?.innerText.includes("摘要已移除")');
      assert.equal(prompts,2);
      assert.equal(memory.read(root,longId).removed,true);
      assert.equal(memory.read(root,longId).saved,false);
      assert.ok(runStore.readRun(root,longId).length>0);
    } finally { BrowserWindow.getFocusedWindow=focused; dialog.showMessageBox=confirm; }
  } finally { win.destroy(); }
}
app.whenReady().then(async () => {
  await check(false);
  fs.writeFileSync(file, 'second');
  await check(true);
  console.log('EXECUTION REVIEW UI: PASS (hidden chat, two threads, separate windows, file drift, patch, output, workflow unchanged)');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
app.on('quit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
