'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, dialog, BrowserWindow, ipcMain } = require('electron');
const { encodeCnode, decodeCnode } = require('../../electron/cnode.cjs');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'codenode-node-chat-'));
process.env.CODENODE_USER_DATA_DIR = path.join(directory, 'profile');
process.env.CODENODE_HOME = path.join(directory, 'home');
process.env.CODENODE_SOUL_FILE = path.join(directory, 'soul.md');
const node = id => ({ id, type:'task', position:{ x:id === 'A' ? 30 : 320, y:80 }, data:{ label:id, prompt:'' } });
const createFile = (name, ids) => {
  const graph = { nodes:ids.map(node), edges:[] };
  const folder = path.join(directory, name);
  fs.mkdirSync(folder);
  const file = path.join(folder, name + '.cnode');
  fs.writeFileSync(file, encodeCnode({graph, canvases:{sessions:[
    {id:'legacy', label:'你好', root:{nodes:[],edges:[]}},
    {id:name, label:'画布1', root:graph, messages:[]},
  ]}}));
  return file;
};
const first = createFile('first', ['A','B']), second = createFile('second', ['C']);
let chosen = first;
dialog.showOpenDialog = async () => ({canceled:false,filePaths:[chosen]});
const base = process.env.CODENODE_TEST_ASAR || path.resolve(__dirname, '../..');
const profile = process.env.CODENODE_USER_DATA_DIR;
require(path.join(base,'electron/modelStore.cjs')).writeModels(profile,[{id:'canvas-test',model:'canvas-test',label:'测试模型',apiBase:'http://127.0.0.1:12345',apiKey:'',auth:'none'}],'canvas-test');
require(path.join(base, 'electron/main.cjs'));
app.whenReady().then(async () => {
  BrowserWindow.getAllWindows()[0]?.webContents.setBackgroundThrottling(false);
  const calls = [];
  /** @type {{release?: () => void}} */
  const pending = {};
  const js = code => BrowserWindow.getAllWindows()[0]?.webContents.executeJavaScript(code).catch(error => {throw Error(code + '：' + error.message);});
  const wait = async (test, label) => {
    for (let i=0; i<120; i++) {
      if (await test()) return;
      await new Promise(resolve => setTimeout(resolve,100));
    }
    throw Error('Timed out: ' + label + ' ' + await js("JSON.stringify({zoom:document.querySelector('[aria-label=画布缩放倍率]')?.textContent,layout:['.canvas-wrap','.node-editor','.node-actions'].map(s=>document.querySelector(s)?.getBoundingClientRect().toJSON()),toast:window.__codenodeUi.getState().toast,project:window.__codenodeProject.getState().root,messages:window.__codenodeSession.getState().messages.map(m=>m.content).slice(-3)})"));
  };
  const ready = code => wait(() => js(code), code);
  const visible = () => js("document.querySelector('.conversation-right .ap-body').textContent");
  const send = async prompt => {
    await ready("!!document.querySelector('.conversation-right .pp-input')");
    await js(`(() => { const el=document.querySelector('.conversation-right .pp-input'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(prompt)}); el.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await ready("!document.querySelector('.conversation-right .pp-send').disabled");
    await js("document.querySelector('.conversation-right .pp-send').click()");
  };
  const open = async file => {
    chosen = path.dirname(file);
    await js("document.querySelector('.workspace-open-folder').click()");
    await ready(`window.__codenodeProject.getState().projectFile===${JSON.stringify(file)}`);
  };
  try {
    await ready("window.__codenodeUi?.getState().booted && !!document.querySelector('.project-navigation')");
    await ready("!document.querySelector('.startup-splash')");
    const composer = '.conversation-right .pp-input';
    await ready(`document.querySelector('${composer}')?.getBoundingClientRect().height > 0`);
    assert.equal(await js(`document.querySelector('${composer}').disabled`), false);
    const scripted = require('../lib/scripted-model.cjs').installScriptedModel([
      {toolCalls:[{name:'workbench_edit',args:{operations:[
        {action:'create',id:'left',type:'task',name:'输入'},
        {action:'create',id:'right',type:'task',name:'输出'},
        {action:'connect',sourceId:'left',targetId:'right'}
      ]}}]}, {content:'已创建两个节点并连接。'}
    ], {intentVerdict:{intent:'canvas',risk:'low',authorization:'high',confidence:1,reason:'明确要求编辑画布'}});
    try {
      await send('创建输入和输出两个画布节点，从输入连到输出');
      await ready("window.__codenodeStore.getState().edges.some(e=>e.source==='left'&&e.target==='right') && !window.__codenodeSession.getState().streaming");
      await ready("document.querySelector('.conversation-right .ap-body').textContent.includes('创建输入和输出两个画布节点')");
      assert.equal(await js("window.__codenodeStore.getState().nodes.length"),2);
      const modelFetch = global.fetch;
      global.fetch = async (...args) => {
        await new Promise(resolve => setTimeout(resolve, 300));
        return modelFetch(...args);
      };
      const lock = await js(`(async()=>{
        const root=window.__codenodeProject.getState().root;
        const run=id=>window.codenode.agentChat({projectRoot:root,requestId:id,modelId:'canvas-test',prompt:'查看画布',history:[],document:{root:window.__codenodeStore.getState().getDocument()}});
        const [first,second]=await Promise.all([run('lock-first'),run('lock-second')]);
        return {first:first.ok,error:first.error,second:second.error};
      })()`);
      assert.equal(lock.first,true,JSON.stringify(lock));
      assert.match(lock.second,/其他任务正在执行/);
    } finally { scripted.restore(); }
    ipcMain.removeHandler('agent:chat');
    ipcMain.handle('agent:chat', async ({sender}, payload) => {
      calls.push(payload);
      sender.send('agent:delta', {kind:'context_usage', tokens:18, requestId:payload.requestId});
      if (calls.length === 1) await new Promise(resolve => { pending.release = () => resolve(true); });
      return {ok:true,reply:'reply-' + payload.prompt};
    });

    await open(first);
    assert.equal(await js("window.__codenodeSession.getState().order.length"),1);
    assert.equal(await js("!!document.querySelector('.project-nav-new,.project-nav-archive,.project-session-row')"),false);
    const select = async id => {
      await js(`document.querySelector('.react-flow__node[data-id="${id}"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
      await ready(`window.__codenodeStore.getState().selectedId === ${JSON.stringify(id)} && !!document.querySelector('.node-editor textarea')`);
    };
    const nodeSend = async value => {
      await js(`(()=>{const el=document.querySelector('.node-editor textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await ready(`document.querySelector('.node-editor textarea').value===${JSON.stringify(value)}`);
      await js(`document.querySelector('[aria-label="发送节点指令"]').click()`);
    };
    await select('A');
    const geometry = await js(`(()=>{const n=document.querySelector('.react-flow__node[data-id="A"]').getBoundingClientRect(), e=document.querySelector('.node-editor').getBoundingClientRect();return {gap:e.top-n.bottom,offset:Math.abs((n.left+n.right-e.left-e.right)/2)};})()`);
    assert.ok(geometry.gap >= 5 && geometry.gap < 16,JSON.stringify(geometry));
    await nodeSend('first question');
    await wait(() => pending.release, 'first send');
    await ready("document.querySelector('.node-reply [role=status]')?.textContent === '思考中' && !!document.querySelector('.node-reply [data-phase=thinking] .phase-brain-fold')");
    await select('B');
    assert.ok(pending.release);
    pending.release();
    await ready('!window.__codenodeSession.getState().streaming');
    assert.ok(!(await visible()).includes('first question'));
    await nodeSend('second question');
    await ready("document.querySelector('.node-reply')?.textContent.includes('reply-second question')");
    assert.equal(calls[1].nodeId,'B');
    assert.deepEqual(calls[1].history,[]);
    await select('A');
    await nodeSend('follow-up');
    await ready('!window.__codenodeSession.getState().streaming');
    assert.deepEqual(calls[2].history.map(m=>m.content),['first question','reply-first question']);
    assert.equal(calls[0].sessionId,calls[2].sessionId);
    assert.equal(calls[0].nodeId,'A');
    assert.ok(await js("document.querySelector('.status-bar').textContent.includes('18 tokens')"));
    await send('canvas follow-up');
    await ready("document.querySelector('.ap-body').textContent.includes('reply-canvas follow-up')");
    assert.equal(calls[3].nodeId,null);
    assert(!calls[3].history.some(item=>item.content.includes('first question')));
    await open(second);
    await js(`document.querySelector('[data-project-path="${first}"] .project-group-name').click()`);
    await ready(`window.__codenodeProject.getState().projectFile===${JSON.stringify(first)}`);
    await select('A');
    await ready("document.querySelector('.node-reply')?.textContent.includes('reply-follow-up')");
    assert.ok(!(await visible()).includes('second question'));
    const stored = decodeCnode(fs.readFileSync(first));
    assert.equal(stored.canvases.sessions.length,1);
    assert.equal(stored.canvases.legacySessions[0].label,'你好');
    const window = BrowserWindow.getAllWindows()[0];
    await select('B');
    const checkLayout = async () => {
      await js(`(async()=>{const plus=document.querySelector('.canvas-zoom-controls [aria-label="放大画布"]'); for(let i=0;i<12&&!plus.disabled;i++){plus.click();await new Promise(r=>setTimeout(r,150));}})()`);
      await ready("document.querySelector('[aria-label=画布缩放倍率]').textContent==='200%'");
      await ready(`(()=>{const bounds=s=>document.querySelector(s).getBoundingClientRect(),c=bounds('.canvas-wrap'),e=bounds('.node-editor');
        const bar=bounds('.node-actions'); return bar.left>=c.left && bar.right<=c.right+1 && e.height>=150 && e.width>=Math.min(400,c.width-20) && e.left>=c.left && e.right<=c.right+1 && e.bottom<=c.bottom+1;})()`);
      const titleOffset = await js(`(() => {
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        const panel = bounds('.project-navigation'), title = bounds('.project-nav-head strong');
        return Math.abs((panel.left + panel.right - title.left - title.right) / 2);
      })()`);
      assert.ok(titleOffset <= 1, 'sidebar title should be centered');
    };
    const checkSidebar = async width => {
      await js(`window.__codenodeUi.getState().setNavigationWidth(${width})`);
      await ready(`(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const close = (a,b) => Math.abs(a-b) <= 1;
        const name = rect('.project-group-name'), more = rect('.project-row-menu summary');
        const add = rect('.workspace-open-folder'), header = rect('.project-nav-title > span');
        const range = document.createRange();
        range.selectNodeContents(document.querySelector('.project-nav-title > span'));
        return close(rect('.project-navigation').width, ${width}) &&
          close(range.getBoundingClientRect().left, rect('.project-group-name svg').left) &&
          close(add.right, more.right) && close(add.width, more.width) &&
          close(add.height, more.height) && name.right < more.left && header.right <= add.left;
      })()`);
    };
    await checkSidebar(180);
    await checkSidebar(400);
    await checkSidebar(216);
    await checkLayout();
    window.setSize(900,680);
    await ready("innerWidth<=900");
    await checkLayout();
    window.setSize(1280,820);
    await ready("innerWidth>=1200");
    await checkLayout();
    await ready(`(()=>{const e=document.querySelector('.node-editor textarea'),r=e?.getBoundingClientRect();return r && document.elementFromPoint(r.x+15,r.y+8)===e;})()`);
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    fs.writeFileSync(path.join(directory,'node-chat.png'),(await window.webContents.capturePage()).toPNG());
    const point = await js(`(()=>{const pane=document.querySelector('.workspace-canvas .react-flow__pane'),r=pane.getBoundingClientRect();for(let y=r.top+20;y<r.bottom;y+=25)for(let x=r.left+20;x<r.right;x+=25)if(document.elementFromPoint(x,y)===pane)return {x:Math.round(x),y:Math.round(y)};})()`);
    assert.ok(point);
    window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});
    window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
    await ready("!document.querySelector('.node-editor') && !document.querySelector('.conversation-right .pp-input').disabled");
    chosen = path.join(directory, 'empty workspace');
    fs.mkdirSync(chosen);
    await js("document.querySelector('.workspace-open-folder').click()");
    await ready(`window.__codenodeProject.getState().root===${JSON.stringify(chosen)}`);
    assert.equal(await js("window.__codenodeProject.getState().projectFile"),path.join(chosen,'workflow.cnode'));
    await send('folder question');
    await ready("document.querySelector('.ap-body').textContent.includes('reply-folder question')");
    assert.equal(calls[calls.length-1].projectRoot,chosen);
    // Switching the viewer must not redirect an in-flight reply, even on the first turn.
    ipcMain.removeHandler('agent:chat');
    /** @type {(() => void) | undefined} */
    let finish;
    ipcMain.handle('agent:chat', async (_event, payload) => {
      calls.push(payload);
      if (payload.prompt === '执行中的任务') await new Promise(resolve => { finish = () => resolve(true); });
      return {ok:true,reply:'独立回复'};
    });
    let failSummary = false;
    const summaryModel = require(path.join(base,'electron/agent.cjs'));
    const originalCompletion = summaryModel.chatCompletion;
    summaryModel.chatCompletion = async () => ({content:failSummary ? '无效格式' :
      JSON.stringify({rules:'保留搜索约定',changes:'实现了搜索框',next:'检查空结果'})});
    const action = async label => {
      if (label === '空白对话') { await js("document.querySelector('.project-navigation .thread-create').click()"); return; }
      await js("document.querySelector('.project-navigation .thread-options-trigger').click()");
      await ready("document.querySelector('.thread-create-options').matches(':popover-open')");
      await js(`[...document.querySelectorAll('.thread-create-options button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`);
      await ready("!document.querySelector('.thread-create-options').matches(':popover-open')");
    };
    const switchThread = id => js(`document.querySelector('[data-thread-id="'+${JSON.stringify(id)}+'"]').click()`);
    const fill = (selector,value) => js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await send('执行中的任务');
    await wait(()=>!!finish,'admitted');
    const aligned = await js(`(() => {
      const x = sel => document.querySelector(sel).getBoundingClientRect().left;
      return Math.abs(x('.thread-create svg') - x('.project-group-name svg')) <= 1;
    })()`);
    assert.ok(aligned, '新聊天和项目图标应共用左边线');
    const beforeNew = await js('window.__codenodeSession.getState().threads.length');
    await action('空白对话');
    assert.equal(await js('window.__codenodeSession.getState().threads.length'),beforeNew);
    await ready("document.querySelector('.workspace-canvas').getBoundingClientRect().width===0");
    await ready("document.querySelector('.ap-body').textContent.trim()==='' && !document.querySelector('.pp-input').disabled");
    await fill(composer,'另一个话题');
    assert.equal(await js("document.querySelector('.conversation-right .pp-send').disabled"),true);
    assert.ok(finish);
    finish();
    await ready('!window.__codenodeSession.getState().streaming');
    assert.equal((await visible()).trim(),'');
    const blank = await js('window.__codenodeSession.getState().threadId');
    await switchThread('main');
    await ready("document.querySelector('.ap-body').textContent.includes('独立回复')");
    assert.equal(await js(`!!document.querySelector('[data-thread-id="${blank}"]')`), false);
    await action('空白对话');
    assert.equal(await js('window.__codenodeSession.getState().threadId'),blank);
    assert.equal(await js("document.querySelector('.pp-input').value"),'另一个话题');
    await send('只属于新对话');
    await ready('!window.__codenodeSession.getState().streaming');
    assert.equal(await js(`document.querySelector('[data-thread-id="${blank}"]').textContent`), '只属于新对话');
    assert.deepEqual(calls.at(-1).history,[]);
    assert.equal(calls.at(-1).projectRoot,chosen);
    await action('带摘要新建');
    await ready("document.querySelector('.handoff-card textarea')?.value==='保留搜索约定'");
    await fill('.handoff-card textarea','用户修订的约定');
    await send('按约定继续');
    await ready('!window.__codenodeSession.getState().streaming');
    assert.ok(calls.at(-1).prompt.includes('用户修订的约定'));
    assert.ok(!calls.at(-1).prompt.includes('保留搜索约定'));
    const handoff = await js('window.__codenodeSession.getState().threadId');
    const handoffFile = path.join(chosen,'workflow.cnode');
    await open(first);
    await open(handoffFile);
    await ready(`window.__codenodeSession.getState().threadId===${JSON.stringify(handoff)}`);
    assert.equal(await js("document.querySelector('.handoff-card textarea').value"),'用户修订的约定');
    assert.equal(await js("!!document.querySelector('.conversation-head strong,.current-chat-title')"),false);
    assert.ok(await js(`(()=>{const a=document.querySelector('[aria-label="选择 Agent"]').getBoundingClientRect(), p=document.querySelector('.conversation-right').getBoundingClientRect(); return a.width>24 && p.right>=a.right && p.right-a.right<45;})()`));
    const graphBefore = await js('JSON.stringify(window.__codenodeStore.getState().getDocument())');
    await js(`document.querySelector('[data-thread-id="${handoff}"] + .chat-archive-action').click()`);
    await ready(`!document.querySelector('[data-thread-id="${handoff}"]')`);
    const list = await js('window.codenode.listChatArchive()');
    assert.equal(list.length,1);
    assert.equal(list[0].projectFile,handoffFile);
    const archivedBody=JSON.parse(fs.readFileSync(path.join(profile,'archived_sessions',list[0].key+'.json'),'utf8'));
    assert.equal(archivedBody.thread.card.rules,'用户修订的约定');
    assert.ok(archivedBody.messages.some(m=>m.content==='按约定继续'));
    await open(first);
    await js("window.__codenodeUi.getState().openSettings('general')");
    await ready("[...document.querySelectorAll('.settings-row button')].some(b=>b.textContent==='查看归档')");
    await js("[...document.querySelectorAll('.settings-row button')].find(b=>b.textContent==='查看归档').click()");
    await ready("!!document.querySelector('[aria-label^=恢复聊天]')");
    await js("document.querySelector('[aria-label^=恢复聊天]').click()");
    await ready(`window.__codenodeProject.getState().projectFile===${JSON.stringify(handoffFile)} && !!document.querySelector('[data-thread-id="${handoff}"]')`);
    await wait(async()=>(await js('window.codenode.listChatArchive()')).length===0,'restored archive cleared');
    await js("window.__codenodeUi.getState().closeSettings()");
    assert.equal(await js("document.querySelector('.handoff-card textarea').value"),'用户修订的约定');
    assert.equal(await js('JSON.stringify(window.__codenodeStore.getState().getDocument())'),graphBefore);
    failSummary = true;
    await action('带摘要新建');
    await ready("document.querySelector('.handoff-card [role=status]')?.textContent.includes('失败')");
    assert.equal(await js("document.querySelectorAll('.handoff-card textarea').length"),4);
    summaryModel.chatCompletion = originalCompletion;
    console.log('NODE CONVERSATION PASS',directory);
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
});
