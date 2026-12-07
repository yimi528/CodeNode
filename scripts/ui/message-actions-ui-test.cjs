'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {app,BrowserWindow,clipboard,ipcMain}=require('electron');app.disableHardwareAcceleration();
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'codenode-message-actions-')),project=path.join(temp,'project');fs.mkdirSync(project);
process.env.CODENODE_USER_DATA_DIR=path.join(temp,'userdata');process.env.CODENODE_HOME=path.join(temp,'home');process.env.CODENODE_SOUL_FILE=path.join(temp,'soul.md');
const appRoot=process.env.CODENODE_PACKAGED_ASAR||path.resolve(__dirname,'../..');
app.on('browser-window-created',(_event,win)=>win.hide());require(path.join(appRoot,'electron/main.cjs'));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const originalClipboard=clipboard.readText();
app.whenReady().then(async()=>{
 const win=new BrowserWindow({width:1300,height:850,show:false,webPreferences:{sandbox:true,preload:path.join(appRoot,'electron/preload.cjs')}});
 const js=code=>win.webContents.executeJavaScript(code),wait=async code=>{for(let i=0;i<100;i++){if(await js(code))return;await sleep(70)}throw Error('UI wait: '+code+' '+await js(`JSON.stringify({active:document.activeElement.className,inputs:[...document.querySelectorAll('.pp-input')].map(n=>[n.value,n.disabled,n.offsetWidth]),toast:window.__codenodeUi.getState().toast})`))};
 const text='完整回答：中文和 Unicode 🐱\n第二行可以复制。';
 const load=async()=>{await js(`window.__codenodeSession.getState().initProject();window.__codenodeSession.setState({memoryConversationId:'feedback-conversation',activeId:'feedback-session',messages:[{role:'user',content:'用户问题'},{role:'assistant',content:${JSON.stringify(text)},feedbackInput:'用户问题',status:'done',tools:[]}]});window.__codenodeProject.getState().loadRoot(${JSON.stringify(project)});window.__codenodeUi.getState().updatePreferences({typewriterEnabled:false,workbenchView:"conversation",autoCollapseSidebars:false,conversationOpen:true});`);await wait(`document.querySelector('.cs-msg-agent .cs-msg-text')?.textContent===${JSON.stringify(text)}`)};
 try{
  await win.loadFile(path.join(appRoot,'dist/index.html'));
  await wait('window.__codenodeUi?.getState().booted');
  await load();await js(`window.__codenodeUi.setState({tutorialOpen:false,appPage:"workbench",sideTab:"agent",conversationOpen:true,conversationAutoHidden:false})`);win.show();win.focus();await wait("document.querySelector('.pp-input') && !document.querySelector('.pp-input').closest('[inert]')");
  const wrappedQuestion = '我想做一个大狗相关的视频，你有什么建议';
  await js(`window.__codenodeSession.setState({messages:[{role:'user',content:${JSON.stringify(wrappedQuestion)}}]})`);
  await wait(`document.querySelector('.conversation-right .cs-msg-user .cs-msg-text')?.textContent===${JSON.stringify(wrappedQuestion)}`);
  const lines = await js(`(() => {
    const body = document.querySelector('.conversation-right .cs-msg-user .cs-msg-text');
    body.style.inlineSize = '18em';
    const range = document.createRange();
    range.selectNodeContents(body);
    return Array.from(range.getClientRects(), rect => ({left:rect.left, top:rect.top}));
  })()`);
  assert.equal(lines.length, 2);
  assert.ok(lines[1].top > lines[0].top && Math.abs(lines[1].left - lines[0].left) < 1,
    'Wrapped user text should start at the same left edge on both lines');
  await js("document.querySelector('.cs-msg-user .cs-msg-text').style.removeProperty('inline-size')");
  await load();
  for(const theme of ['light','dark']){
   await js(`window.__codenodeUi.setState({theme:${JSON.stringify(theme)}})`);
   await sleep(80);
   const messages = await js(`['user','agent'].map(role => {
     const message = document.querySelector('.conversation-right .cs-msg-' + role);
     const style = getComputedStyle(message);
     return {color:getComputedStyle(message.querySelector('.cs-msg-text')).color,
       border:style.borderTopWidth, background:style.backgroundColor};
   })`);
   assert.equal(messages[0].color, messages[1].color);
   for (const message of messages) {
     assert.equal(message.border, '0px');
     assert.equal(message.background, 'rgba(0, 0, 0, 0)');
   }
   assert.equal(await js(`getComputedStyle(document.querySelector('.cs-msg-text')).userSelect`),'text');
   await js(`(()=>{const n=document.querySelector('.cs-msg-agent .cs-msg-text');const r=document.createRange();r.selectNodeContents(n);const s=window.getSelection();s.removeAllRanges();s.addRange(r)})()`);assert.equal(await js('window.getSelection().getRangeAt(0).toString()'),text);
   await js(`document.querySelector('[aria-label="复制回答"]').click()`);await sleep(100);assert.equal(await clipboard.readText(),text);
  }
  assert.equal(await js("document.querySelectorAll('.cs-msg-agent .cs-msg-feedback button').length"),1);
  assert.equal(await js("document.querySelectorAll('.cs-msg-user .cs-msg-feedback button svg').length"),2);
  await js(`document.querySelector('[aria-label="复制消息"]').click()`);
  await sleep(100);
  assert.equal(await clipboard.readText(),'用户问题');
  const input=async(selector,value)=>js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const attachment={name:'note.txt',mime:'text/plain',dataUrl:'data:text/plain;base64,YQ=='};
  const history=[
    {role:'user',content:'第一问',compacted:true},{role:'assistant',content:'第一答',compacted:true},
    {role:'user',content:'用户问题',attachments:[attachment],compacted:true},
    {role:'assistant',content:'旧回答'},{role:'user',content:'后续问题'},{role:'assistant',content:'旧的后续输出'},
    {role:'system',content:'旧摘要',compaction:true},{role:'user',content:'节点对话',nodeId:'node-keep'},
  ];
  await js('window.__codenodeSession.getState().initProject();window.__codenodeSession.setState({messages:'+JSON.stringify(history)+'})');
  await input('.pp-input','保留草稿');
  const edit=()=>js(`document.querySelectorAll('[aria-label="编辑消息"]')[1].click()`);
  await edit();
  await wait(`document.activeElement.matches('.cs-msg-user .cs-inline-edit textarea') && document.activeElement.value==='用户问题'`);
  await input('.cs-inline-edit textarea','不应发送');
  await js(`document.querySelector('.cs-inline-edit button[type=button]').click()`);
  assert.deepEqual(await js('window.__codenodeSession.getState().messages'),history);
  await edit();
  await wait(`document.querySelector('.cs-inline-edit textarea')?.value==='用户问题'`);
  await input('.cs-inline-edit textarea','改写的问题');
  const calls=[];
  ipcMain.removeHandler('agent:chat');
  ipcMain.handle('agent:chat',(_event,payload)=>{calls.push(payload);return {ok:true,reply:'重新生成的回答'};});
  await js(`document.querySelector('.cs-inline-edit button[type=submit]').click()`);
  await wait(`document.querySelector('.ap-body')?.textContent.includes('重新生成的回答') && !window.__codenodeSession.getState().streaming`);
  assert.equal(calls.length,1);
  assert.equal(calls[0].prompt,'改写的问题');
  assert.deepEqual(calls[0].attachments,[attachment]);
  assert.deepEqual(calls[0].history,[{role:'user',content:'第一问'},{role:'assistant',content:'第一答'}]);
  assert.ok(calls[0].historyRevision);
  assert.deepEqual(await js('window.__codenodeSession.getState().messages.filter(m=>!m.nodeId).map(m=>m.content)'),['第一问','第一答','改写的问题','重新生成的回答']);
  assert.ok(await js("window.__codenodeSession.getState().messages.some(m=>m.nodeId==='node-keep')"));
  assert.equal(await js("document.querySelector('.pp-input').value"),'保留草稿');
  await js("window.__codenodeChat.getState().send('再问一次')");
  assert.equal(calls[1].historyRevision,calls[0].historyRevision);
  assert.deepEqual(calls[1].history.map(m=>m.content),['第一问','第一答','改写的问题','重新生成的回答']);
  await input('.pp-input','用户问题');
  await js(`window.__codenodeSession.setState({streaming:true,messages:[{role:'assistant',content:'',status:'running'}]})`);
  await wait(`!document.querySelector('.pp-input').disabled && !!document.querySelector('[aria-label="发送插话"]')`);
  assert.equal(await js("document.querySelector('.cs-reply-phase').textContent"),'思考中');
  await js(`window.__codenodeSession.getState().streamDelta({kind:'tool',toolCalls:[{callId:'r1',name:'read_file'}]})`);
  await wait(`document.querySelector('.cs-reply-phase')?.textContent==='读取中'`);
  await js(`window.__codenodeSession.getState().streamDelta({kind:'tool_result',toolCalls:[{callId:'r1',name:'read_file',ok:true}]})`);
  await wait(`document.querySelector('.cs-reply-phase')?.textContent==='思考中'`);
  await js(`window.__codenodeChat.setState({steer:async value=>{window.__lastSteer=value;return {accepted:true}}});document.querySelector('.pp-input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
  await wait(`window.__lastSteer==='用户问题' && document.querySelector('.pp-input').value==='' && !!document.querySelector('.pp-stop')`);
  win.webContents.debugger.attach('1.3');
  const motion = value => win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features:[{name:'prefers-reduced-motion',value}]
  });
  const animation = selector => js(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).animationName`);
  await motion('no-preference');
  const rail = () => js("getComputedStyle(document.querySelector('.cs-reply-phase'),'::after').animationName");
  assert.ok(await js(`(() => {
    const name = document.querySelector('.ap-body .cs-msg-agent-name');
    const phase = name.nextElementSibling;
    const a = name.getBoundingClientRect(), b = phase.getBoundingClientRect();
    return document.querySelectorAll('.cs-reply-phase').length === 1 && phase.querySelector('.phase-thinking')
      && phase.querySelector('svg').getBoundingClientRect().width === 16
      && b.left >= a.right && b.left - a.right <= 10 && b.top < a.bottom && a.top < b.bottom;
  })()`));
  assert.equal(await animation('.phase-brain-fold'),'phase-glow');
  const frame = () => js("Array.from(document.querySelectorAll('.phase-brain-fold'), n => getComputedStyle(n).opacity).join(',')");
  const initial = await frame();
  await wait(`Array.from(document.querySelectorAll('.phase-brain-fold'), n => getComputedStyle(n).opacity).join(',')!==${JSON.stringify(initial)}`);
  assert.equal(await animation('.phase-thinking path:first-child'),'none');
  assert.equal(await rail(),'none');
  await motion('reduce');
  assert.equal(await animation('.phase-brain-fold'),'none');
  assert.equal(await rail(),'none');
  await motion('no-preference');
  const phase = name => wait(`document.querySelector('.cs-reply-phase')?.dataset.phase===${JSON.stringify(name)}`);
  const delta = event => js(`window.__codenodeSession.getState().streamDelta(${JSON.stringify(event)})`);
  await delta({kind:'content',text:'处理中'});
  await phase('output');
  assert.equal(await rail(),'none');
  assert.equal(await animation('.phase-last-line'),'phase-compose');
  await motion('reduce');
  assert.equal(await animation('.phase-last-line'),'none');
  await motion('no-preference');
  assert.ok(await js("!document.querySelector('.cs-msg-agent').textContent.includes('处理中')"));
  for (const [name,args,kind,expected,selector] of [
    ['search_files',{},undefined,'read','.phase-read'],
    ['file_ops','{"kind":"edit"}',undefined,'edit','.phase-ink-line'],
    ['terminal',{},undefined,'command','.phase-cursor'],
    ['外部调用',{},'read','read','.phase-read'],
    ['unknown_tool',{},undefined,'tool','.phase-wrench'],
  ]) {
    await delta({kind:'tool',toolCalls:[{callId:name,name,args,kind}]});
    await phase(expected);
    assert.equal(await js("!!document.querySelector('.cs-typewriter-cursor')"),false);
    assert.match(await animation(selector),/^phase-/);
    await motion('reduce');
    assert.equal(await animation(selector),'none');
    await motion('no-preference');
    if (name === 'search_files') {
      const positions = await js(`(() => {
        const lens = document.querySelector('.phase-read');
        const orbit = lens.getAnimations().find(a => a.animationName === 'phase-search-circle');
        orbit.pause();
        const samples = [0, .25, .5, .75].map(fraction => {
          orbit.currentTime = orbit.effect.getComputedTiming().duration * fraction;
          const matrix = new DOMMatrix(getComputedStyle(lens).transform);
          return [matrix.e, matrix.f, matrix.b, matrix.c].map(value => Math.round(value * 100) / 100 || 0);
        });
        orbit.play();
        return samples;
      })()`);
      assert.deepEqual(positions, [[2,0,0,0],[0,2,0,0],[-2,0,0,0],[0,-2,0,0]]);
    }
    if (expected === 'tool') {
      const margin = await js(`(() => {
        const path = document.querySelector('.phase-wrench');
        const svg = path.ownerSVGElement;
        const turn = path.getAnimations().find(a => a.animationName === 'phase-turn');
        const duration = turn.effect.getComputedTiming().duration;
        const length = path.getTotalLength();
        const points = Array.from({length:129}, (_, i) => path.getPointAtLength(length * i / 128));
        turn.pause();
        let inset = Infinity;
        for (let frame = 0; frame <= 40; frame++) {
          turn.currentTime = duration * frame / 40;
          const matrix = svg.getScreenCTM().inverse().multiply(path.getScreenCTM());
          const radius = parseFloat(getComputedStyle(path).strokeWidth) * Math.hypot(matrix.a, matrix.b) / 2;
          for (const point of points) {
            const {x,y} = point.matrixTransform(matrix);
            inset = Math.min(inset, Math.min(x, y, 16-x, 16-y) - radius);
          }
        }
        turn.play();
        return inset;
      })()`);
      assert.ok(margin >= .5, 'Wrench stroke must clear every viewport edge throughout the turn: ' + margin);
    }
    if (expected === 'edit') {
      assert.equal(await animation('.phase-pencil'),'phase-write');
      assert.equal(await animation('.phase-edit path:first-child'),'none');
      assert.equal(await js("document.querySelector('.reply-inline').textContent"),'编辑中');
      assert.equal(await rail(),'none');
      win.webContents.send('tools:request',{id:'phase-test',type:'confirm',what:'确认修改？',level:'WRITE'});
      await phase('waiting');
      assert.equal(await rail(),'none');
      assert.equal(await animation('.phase-hand'),'phase-breathe');
      assert.equal(await js("document.querySelector('.reply-inline').textContent"),'等待确认');
      await wait("getComputedStyle(document.querySelector('.phase-edit')).opacity === '0'");
      await motion('reduce');
      assert.equal(await animation('.phase-hand'),'none');
      await motion('no-preference');
      win.webContents.send('tools:request',{id:'phase-test',type:'cancel'});
      await phase('edit');
    }
    await delta({kind:'tool_result',toolCalls:[{callId:name,name,ok:true}]});
    await phase('output');
  }
  await js("window.__codenodeSession.getState().finishTurn('完成','',[])");
  await wait("!document.querySelector('.cs-reply-phase,.cs-typewriter-cursor')");
  await wait("document.querySelector('.cs-msg-agent .cs-msg-text')?.textContent==='完成'");
  win.webContents.debugger.detach();
  console.log('MESSAGE ACTIONS UI: PASS (copy, edit, steering, seven reply phases, approval priority, reduced motion, completion)');
 }finally{win.destroy();await clipboard.writeText(await originalClipboard)}
 app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
app.on('quit',()=>{try{fs.rmSync(temp,{recursive:true,force:true})}catch{}});
