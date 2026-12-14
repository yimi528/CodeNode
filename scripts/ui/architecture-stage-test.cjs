'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {app,BrowserWindow,dialog}=require('electron');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'architecture-ui-'));
const client=path.join(temp,'client'),server=path.join(temp,'identity');
const bundle=process.env.ARCH_TEST_BUNDLE;
const runtime=bundle ? path.join(bundle,'Contents/Resources/app.asar') : path.join(__dirname,'../..');
process.env.CODENODE_USER_DATA_DIR=path.join(temp,'profile');
process.env.CODENODE_SOUL_FILE=path.join(temp,'soul.md');
let folder=server;
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});
app.disableHardwareAcceleration();
require(path.join(runtime,'electron/main.cjs'));
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function write(dir,file,text){fs.mkdirSync(path.dirname(path.join(dir,file)),{recursive:true});fs.writeFileSync(path.join(dir,file),text);}
write(client,'pages/login.ts',"import '../api/auth';");
write(client,'api/auth.ts',"fetch('http://localhost:8432/login');\nfetch('/missing');");
write(server,'server.js',"const express=require('express');\nconst app=express();\napp.get('/login',()=>{});\napp.listen(8432);");
for(const f of ['src/components/StageReplayWorkspace.tsx','electron/preload.cjs','electron/ipc/project.cjs']){
  write(client,f,fs.readFileSync(path.join(__dirname,'../..',f),'utf8'));
}
const runs = require(path.join(runtime,'electron/runStore.cjs'));
const memory = require(path.join(runtime,'electron/projectMemory.cjs'));
for (const [root,id,file] of [[client,'view','pages/login.ts'],[client,'auth','api/auth.ts'],[server,'foreign','pages/login.ts']]) {
  runs.startRun(root,id,{activitySeq:1,backend:'codex'});
  runs.finishRun(root,id,'completed',{activitySeq:2,state:'COMPLETED',changes:{complete:true,files:[{path:file,kind:'modified'}]}});
  assert.ok(memory.save(root,id));
}
app.whenReady().then(async()=>{
 const win=BrowserWindow.getAllWindows()[0], errors=[];
 win.webContents.on('render-process-gone',(_,e)=>errors.push(String(e.reason)));
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message);});
 const js=code=>win.webContents.executeJavaScript(code).catch(error=>{throw new Error(code+': '+error.message);});
 async function wait(expr){for(let i=0;i<160;i++){if(await js(expr).catch(()=>false))return;await pause(60);}throw Error('UI timeout: '+expr+' '+await js("document.querySelector('.workspace-stage-replay')?.innerText"));}
 const click=selector=>js('document.querySelector('+JSON.stringify(selector)+').dispatchEvent(new MouseEvent("click",{bubbles:true}))');
 const capture=async name=>{
   if(!process.env.ARCH_EVIDENCE_DIR)return;
   await pause(180);
   fs.writeFileSync(path.join(process.env.ARCH_EVIDENCE_DIR,name+'.png'),(await win.webContents.capturePage()).toPNG());
 };
 const button=text=>js('Array.from(document.querySelectorAll(".arch-surface button")).find(b=>b.ariaLabel==='+JSON.stringify(text)+').click()');
 try{
   win.setSize(1280,800);win.showInactive();
   await wait("window.__codenodeUi?.getState().booted && document.querySelector('.workspace-open-folder')");
   await click('.workspace-open-folder');await wait("!!document.querySelector('.arch-map')");
   folder=client; await click('.workspace-open-folder');
   await wait("document.querySelector('.arch-node.project')?.textContent.includes('identity')");
   await wait("!!document.querySelector('.arch-wire.broken')");
   assert.ok(await js("document.querySelector('.arch-map').getBoundingClientRect().width>300"));
   await wait("!document.querySelector('.startup-splash') && !document.querySelector('#startup-splash')");
   await pause(400);
   if(process.env.ARCH_TEST_SHOT)fs.writeFileSync(process.env.ARCH_TEST_SHOT,(await win.webContents.capturePage()).toPNG());
   assert.ok(await js(`[...document.querySelectorAll('.workbench-view-switch button,.arch-tools button')].every(b=>b.querySelector('svg') && !b.textContent.trim() && b.title && b.ariaLabel)`));
   assert.ok(await js(`[...document.querySelectorAll('.orientation-globe [data-pole]')].every(g=>/^[UDLRFB]$/.test(g.querySelector('text').textContent) && g.querySelector('title'))`));
   await capture('overview');
   // Trusted Chromium wheel input exercises hit testing and the non-passive listener.
   const point=await js(`(()=>{const r=document.querySelector('.arch-map').getBoundingClientRect();for(const u of [.4,.6,.3,.7]){const x=r.x+r.width*u,y=r.y+r.height*.5;if(document.elementFromPoint(x,y)?.matches('.arch-map'))return {x,y}}})()`);
   assert.ok(point,'Expected an empty spot on the grid for the drag test');
   assert.ok(await js("document.querySelector('.city-gap polygon') && !document.querySelector('.deck-surface') && document.querySelectorAll('.city-roof').length >= 5"));
   await button('二维关系图');
   await wait("document.querySelector('.arch-map[data-orbit=false] .deck-surface') && !document.querySelector('.city-block')");
   await button('3D 总览');
   const frontWall='.arch-node[aria-label="pages"] [data-wall="2"]';
   await wait('!!document.querySelector('+JSON.stringify(frontWall)+')');
   win.webContents.debugger.attach('1.3');
   try {
     const wheel=(dx,dy,modifiers=0)=>win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:dx,deltaY:dy,modifiers});
     const plane="document.querySelector('.deck-grid').parentElement.getAttribute('transform')";
     const initial=await js(plane);
     const globe=documentSelector=>js("document.querySelector("+JSON.stringify(documentSelector)+")?.getAttribute('transform')");
     const topPole='.arch-head .orientation-globe [data-pole="U"]';
     const initialPole=await globe(topPole);
     assert.ok(initialPole && await js("document.querySelector('.orientation-globe').getBoundingClientRect().width>=60"));
     for(const type of ['mousePressed','mouseMoved','mouseReleased']){
       await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type,
         x:point.x+(type==='mousePressed'?0:20),y:point.y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
     }
     await wait(plane+'!=='+JSON.stringify(initial));
     assert.ok(await js("document.activeElement.matches('.arch-map') && getComputedStyle(document.activeElement).outlineStyle==='none'"),'Dragging empty stage must not outline the viewport');
     await js("Array.from(document.querySelectorAll('.arch-filter select')).at(-1).focus()");
     win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});
     win.webContents.sendInputEvent({type:'keyUp',keyCode:'Tab'});
     await wait("document.activeElement.matches('.arch-map:focus-visible') && getComputedStyle(document.querySelector('.orbit-hint')).textDecorationLine==='underline'");
     await button('复位视角');
     await wait(plane+'==='+JSON.stringify(initial));
     const isBottom="document.querySelector('.arch-platform').dataset.side==='bottom'";
     await wheel(Math.PI/.006,0);
     await wait('!document.querySelector('+JSON.stringify(frontWall)+')');
     await capture('reverse');
     await button('复位视角');
     await wait(plane+'==='+JSON.stringify(initial));
     // Cross the edge twice using the same gesture direction, then close a full turn.
     for(let step=1;step<=4;step++){
       const before=await js(plane);
       await wheel(0,Math.PI/2/.005);
       await wait(plane+'!=='+JSON.stringify(before)+' && ('+(step<=2 ? isBottom : '!('+isBottom+')')+')');
       if(step===2){
         assert.ok(await js("!!document.querySelector('.orientation-globe [data-pole=D][data-facing=near]')"));
         assert.notEqual(await globe(topPole),initialPole);
         await capture('underside');
       }
     }
     const values=s=>s.slice(7,-1).split(' ').map(Number);
     const restored=values(await js(plane));
     assert.ok(values(initial).every((v,i)=>Math.abs(v-restored[i])<.025),'continuous vertical revolution returns to start');
     await wheel(135,95);
     await wait(plane+'!=='+JSON.stringify(initial));
     await capture('tilt');
     await wheel(0,-30,2);
     await wait("!document.querySelector('.arch-platform').parentElement.getAttribute('transform').includes('scale(1)')");
     await button('复位视角');
     await wait(plane+'==='+JSON.stringify(initial));
     assert.equal(await globe(topPole),initialPole);
     const nodePoint=await js(`(()=>{const r=document.querySelector('.arch-node[aria-label="pages"] [data-wall="2"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
     for(const type of ['mousePressed','mouseMoved','mouseReleased']){
       await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type,
         x:nodePoint.x+(type==='mousePressed'?0:48),y:nodePoint.y+(type==='mousePressed'?0:16),
         button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
     }
     await wait(plane+'!=='+JSON.stringify(initial));
     assert.ok(await js("!document.querySelector('.arch-drawer')"),'Dragging a node orbits without opening its evidence');
     await button('复位视角');
     await wait(plane+'==='+JSON.stringify(initial));
     for(const type of ['mousePressed','mouseReleased']){
       await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{
         type,...nodePoint,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});
     }
     await wait("document.querySelector('.arch-drawer header')?.textContent.includes('pages')");
     assert.ok(await js("document.activeElement.matches('.arch-node') && getComputedStyle(document.activeElement).outlineStyle==='none'"));
     await js(`[...document.querySelectorAll('.arch-drawer button')].find(b=>b.textContent==='模块历史').click()`);
     await wait('document.querySelectorAll(".ph-hit").length===1');
     assert.match(await js('document.querySelector(".ph-hit").innerText'), /pages\/login.ts/);
     await click('.ph-dialog input[type=checkbox]');
     await wait('document.querySelectorAll(".ph-hit").length===2');
     const related=await js('document.querySelector(".ph-list").innerText');
     assert.match(related,/相邻模块/);assert.doesNotMatch(related,/foreign/);
     await pause(350);
     await capture('history');
     await click('[aria-label="关闭项目历史"]');
     await click('[aria-label="关闭证据"]');
   } finally {win.webContents.debugger.detach();}

   assert.ok(await js(`Array.from(document.querySelectorAll('.arch-wire .wire-stroke')).every(p=>p.hasAttribute('marker-end'))`));
   assert.ok(await js(`(()=>{const a=document.querySelector('.arch-filter').getBoundingClientRect(),b=document.querySelector('.status-toast').getBoundingClientRect();return b.left>=a.right||a.top>=b.bottom||a.bottom<=b.top})()`));
   await js("document.querySelector('.arch-node[aria-label=pages]').focus()");
   win.webContents.sendInputEvent({type:'keyDown',keyCode:'Enter'});
   win.webContents.sendInputEvent({type:'keyUp',keyCode:'Enter'});
   await wait("document.querySelector('.arch-drawer header')?.textContent.includes('pages')");
   assert.ok(await js("document.activeElement.matches('.arch-node') && getComputedStyle(document.activeElement).outlineStyle==='none'"));
   await click('[aria-label="关闭证据"]');
   await js("document.querySelector('.arch-wire.cross').focus()");
   assert.ok(await js("getComputedStyle(document.activeElement).outlineStyle==='none'"));
   await click('.arch-wire.cross');await wait("document.querySelector('.arch-drawer')?.textContent.includes('HTTP 请求')");
   await click('.arch-path');await wait("document.querySelector('.arch-source textarea')?.value.includes('fetch')");
   await capture('evidence');
   const initialTheme=await js("window.__codenodeUi.getState().theme");
   await js("window.__codenodeUi.getState().setTheme('light')");
   await wait("document.documentElement.dataset.theme==='light'");
   await capture('evidence-light');
   await js("window.__codenodeUi.getState().setTheme("+JSON.stringify(initialTheme)+")");
   await click('[aria-label="关闭证据"]');
   await click('.arch-node.unresolved');await wait("!!document.querySelector('[aria-label=绑定目标项目]')");
   await capture('binding');
   await js("const pick=document.querySelector('[aria-label=绑定目标项目]');pick.selectedIndex=1;pick.dispatchEvent(new Event('change',{bubbles:true}))");
   await wait("!!document.querySelector('.arch-map') && !document.querySelector('.arch-wire.broken')");
   await button('进程调用链');await click('[aria-label="查看主进程连线证据"]');
   await wait("document.querySelectorAll('.arch-drawer .arch-path').length===3");
   await click('.arch-drawer section:last-child button');await wait("document.querySelector('textarea[aria-label=快照源码]')?.value.includes('ipcMain.handle')");
   await click('[aria-label="关闭证据"]');
   write(client,'electron/ipc/project.cjs',"ipcMain.handle('other',()=>{});");
   await button('刷新');await wait("document.querySelector('.ipc-graph')?.textContent.includes('missing-handler')");
   fs.unlinkSync(path.join(client,'electron/preload.cjs'));await button('刷新');
   await wait("document.querySelector('.ipc-graph')?.textContent.includes('missing-bridge')");
   assert.equal(await js("document.querySelector('.ipc-hop .broken').getAttribute('aria-label')"),'查看桥接层连线证据');
   const workflow=require(path.join(runtime,'electron/workflowState.cjs'));
   const arch=require(path.join(runtime,'electron/architectureService.cjs'));
   const graph={nodes:[{id:'v2',type:'task',data:{label:'添加购物车'}},{id:'v1',type:'task',data:{label:'已记录阶段'}},{id:'old',type:'task',data:{label:'早期阶段'}}],edges:[]};
   await js('window.__codenodeStore.getState().load('+JSON.stringify(graph.nodes.map((n,i)=>({...n,position:{x:i*200,y:0}})))+',[])');
   graph.nodes=await js("window.__codenodeStore.getState().nodes.map(n=>{const {status,boundary,...data}=n.data;return {id:n.id,type:n.type,data}})");
   const workflowId=await js("window.__codenodeSession.getState().activeId||'canvas'");
   const old=await workflow.execute(client,workflowId,{graph,nodeId:'old',expectedRevision:0},{confirm:async()=>true,run:async()=>({ok:true,output:'ok'})});
   assert.ok(old.executionOk,old.error);
   write(client,'legacy/index.ts','export const version=1;');
   const recorded=await workflow.execute(client,workflowId,{graph,nodeId:'v1',expectedRevision:old.state.revision},{
     confirm:async()=>true,run:async()=>({ok:true,output:'ok'}),captureArchitecture:async()=>(await arch.scan(client,app.getPath('userData'))).indexId});
   assert.ok(recorded.executionOk,recorded.error);
   fs.unlinkSync(path.join(client,'legacy/index.ts'));
   write(client,'cart/index.ts',"import '../api/auth';");
   write(client,'pages/login.ts',"import '../cart/index';");
   const second=await workflow.execute(client,workflowId,{graph,nodeId:'v2',expectedRevision:recorded.state.revision},{
     confirm:async()=>true,run:async()=>({ok:true,output:'ok'}),captureArchitecture:async()=>(await arch.scan(client,app.getPath('userData'))).indexId});
   assert.ok(second.executionOk,second.error);
   const timeline=await js('window.codenode.workflowState('+JSON.stringify(client)+','+JSON.stringify(workflowId)+','+JSON.stringify({action:'read',graph,inspectTimeline:true})+')');
   assert.ok(timeline.stageTimeline?.find(s=>s.nodeId==='v1')?.evidence.indexId,JSON.stringify(timeline));
   await js("window.__codenodeStore.getState().updateNodeData('v1',{status:'done'})");
   await wait("!!document.querySelector('.arch-toolbar option[value=v1]')");
   async function stage(id){await js("(()=>{const s=document.querySelector('.arch-toolbar select');s.value="+JSON.stringify(id)+";s.dispatchEvent(new Event('change',{bubbles:true}));})()");}
   await stage('old');await wait("document.querySelector('.workspace-stage-replay')?.innerText.includes('该阶段缺少架构快照')");
   await stage('v1');await wait("document.querySelector('.arch-head small')?.textContent.includes('阶段快照')");
   await click('.arch-toolbar button[aria-pressed]');
   await wait("document.querySelector('.arch-transport')?.innerText.includes('起始快照')");
   const pagesPosition="document.querySelector('.arch-node[aria-label=pages]').getAttribute('transform')";
   const position=await js(pagesPosition);
   assert.match(await js("document.querySelector('.arch-transport').innerText"),/跳过 1/);
   const playButton='.arch-transport button:nth-child(2)';
   await click(playButton);
   await wait("document.querySelector('.arch-transport .arch-play')?.getAttribute('aria-label')==='暂停'");
   await click(playButton);
   await wait("document.querySelector('.arch-transport .arch-play')?.getAttribute('aria-label')==='播放'");
   await js("(()=>{const s=document.querySelector('.arch-transport select');s.value='2';s.dispatchEvent(new Event('change',{bubbles:true}));})()");
   if(process.env.ARCH_EVIDENCE_DIR){
     await js("window.__codenodeUi.getState().setTheme('light')");
     await wait("document.documentElement.dataset.theme==='light'");
     await capture('playback-light');
     await js("window.__codenodeUi.getState().setTheme("+JSON.stringify(initialTheme)+")");
   }
   await click(playButton);
   await wait("document.querySelector('.arch-transport .arch-play')?.getAttribute('aria-label')==='重播'");
   assert.equal(await js(pagesPosition),position);
   await wait("document.querySelector('.arch-node[aria-label=cart][data-change=added]') && !!document.querySelector('.arch-node[aria-label=pages][data-change=modified]')");
   assert.match(await js("document.querySelector('.arch-transport').innerText"),/移除 1/);
   assert.equal(await js("document.querySelector('.arch-count').textContent"),'2 / 2');
   await capture('playback');
   if(process.env.ARCH_EVIDENCE_DIR){await pause(1500); await capture('city');}
   win.setSize(900,680);await capture('playback-small');
   assert.ok(await js("Array.from(document.querySelectorAll('.arch-transport, .arch-transport > div')).every(el=>el.scrollWidth<=el.clientWidth)"));
   await click('.arch-transport button:first-child');
   await wait("document.querySelector('.arch-transport')?.innerText.includes('起始快照')");
   await js("(()=>{const s=document.querySelector('.arch-transport input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(s,'1');s.dispatchEvent(new Event('input',{bubbles:true}));})()");
   await wait("document.querySelector('.arch-transport')?.innerText.includes('添加购物车')");
   win.setSize(1280,800);
   await click('.arch-toolbar button[aria-pressed]');
   await wait("!!document.querySelector('.arch-toolbar select')");
   const beforeId=timeline.stageTimeline.find(s=>s.nodeId==='v1').evidence.indexId;
   write(client,'pages/login.ts','export const removed = true;');
   const afterId=(await arch.scan(client,app.getPath('userData'))).indexId;
   assert.notEqual(afterId,beforeId);
   await stage('overview');
   await wait(`document.querySelector('.arch-head small')?.textContent.includes('${afterId.slice(0,8)}')`);
   await button('比较模块依赖');
   await wait('!!document.querySelector(".arch-changes select")');
   await js(`(()=>{const s=document.querySelector('.arch-changes select');s.value='${beforeId}';s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
   await wait('!!document.querySelector(".arch-change-row")');
   const difference=await js('document.querySelector(".arch-changes").innerText');
   assert.match(difference,/移除/);assert.match(difference,/pages → api/);
   await capture('comparison');
   await click('[aria-label="关闭依赖比较"]');
   if(process.env.ARCH_TEST_REPOSITORY){
     win.setSize(1280,800);
     folder=path.join(temp,'CodeNode');
     for(const dir of ['src','electron','scripts'])fs.cpSync(path.join(__dirname,'../..',dir),path.join(folder,dir),{recursive:true});
     await click('.workspace-open-folder');
     await wait("document.querySelector('.arch-head strong')?.textContent==='CodeNode' && document.querySelector('.arch-map[data-dense=true] .city-block')");
     assert.ok(await js("[...document.querySelectorAll('.city-block')].every(g=>g.getBBox().height<100)"),'Grouped files must stay within their lot');
     assert.ok(await js("document.querySelectorAll('.arch-node').length<=7 && !document.querySelector('.arch-wire')"));
     await capture('dense');
     await js("document.querySelector('.arch-node').dispatchEvent(new PointerEvent('pointerover',{bubbles:true}))");
     await wait("!!document.querySelector('.arch-wire')");
     await capture('links');
   }
   assert.ok(await js("!!document.querySelector('.project-nav-title span svg')"));
   assert.equal(await js("!!document.querySelector('.task-acceptance-options')"),false);
   await js(`localStorage.setItem('codenode.projectNavigation',JSON.stringify(Object.fromEntries(
     JSON.parse(localStorage.getItem('codenode.recentProjects')).map(p=>[p.file||p.root,{hidden:true}]))))`);
   const reloaded=new Promise(resolve=>win.webContents.once('did-finish-load',()=>resolve(undefined)));
   win.webContents.reload();await reloaded;
   await wait("window.__codenodeUi?.getState().booted && document.querySelector('.project-nav-empty')");
   assert.ok(await js("!window.__codenodeProject.getState().root && !window.__codenodeStore.getState().nodes.length && !window.__codenodeStore.getState().edges.length"));
   await wait("!document.querySelector('.startup-splash') && !document.querySelector('#startup-splash')");
   await capture('empty');
   await click('.workspace-open-folder');
   await wait("!!document.querySelector('.project-group-name[aria-current=page]')");
   assert.deepEqual(errors,[]);
   console.log('PASS sidebar folder import → overview, local and satellite links, binding, evidence drawer, source, IPC breaks');
 }finally{win.destroy();}
}).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});
app.on('quit',()=>fs.rmSync(temp,{recursive:true,force:true}));
