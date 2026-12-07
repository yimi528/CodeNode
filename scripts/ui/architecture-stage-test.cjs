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
   const point=await js(`(()=>{const r=document.querySelector('.arch-map').getBoundingClientRect();return {x:r.x+r.width*.5,y:r.y+r.height*.5}})()`);
   const frontScreen='.arch-node[aria-label="pages"] .screen';
   await wait('!!document.querySelector('+JSON.stringify(frontScreen)+')');
   win.webContents.debugger.attach('1.3');
   try {
     const wheel=(dx,dy,modifiers=0)=>win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:dx,deltaY:dy,modifiers});
     const plane="document.querySelector('.deck-surface').parentElement.getAttribute('transform')";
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
     await js("document.querySelector('.arch-filter select').focus()");
     win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});
     win.webContents.sendInputEvent({type:'keyUp',keyCode:'Tab'});
     await wait("document.activeElement.matches('.arch-map:focus-visible') && getComputedStyle(document.querySelector('.orbit-hint')).textDecorationLine==='underline'");
     await button('复位视角');
     await wait(plane+'==='+JSON.stringify(initial));
     const isBottom="document.querySelector('.arch-platform').dataset.side==='bottom'";
     await wheel(Math.PI/.006,0);
     await wait('!document.querySelector('+JSON.stringify(frontScreen)+')');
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
     await wait("!document.querySelector('.arch-orbit').parentElement.getAttribute('transform').includes('scale(1)')");
     await button('复位视角');
     await wait(plane+'==='+JSON.stringify(initial));
     assert.equal(await globe(topPole),initialPole);
     const nodePoint=await js(`(()=>{const r=document.querySelector('.arch-node[aria-label="pages"] .screen').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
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
   const graph={nodes:[{id:'v1',type:'task',data:{label:'已记录阶段'}},{id:'old',type:'task',data:{label:'早期阶段'}}],edges:[]};
   await js('window.__codenodeStore.getState().load('+JSON.stringify(graph.nodes.map((n,i)=>({...n,position:{x:i*200,y:0}})))+',[])');
   graph.nodes=await js("window.__codenodeStore.getState().nodes.map(n=>{const {status,boundary,...data}=n.data;return {id:n.id,type:n.type,data}})");
   const workflowId=await js("window.__codenodeSession.getState().activeId||'canvas'");
   const old=await workflow.execute(client,workflowId,{graph,nodeId:'old',expectedRevision:0},{confirm:async()=>true,run:async()=>({ok:true,output:'ok'})});
   assert.ok(old.executionOk,old.error);
   const recorded=await workflow.execute(client,workflowId,{graph,nodeId:'v1',expectedRevision:old.state.revision},{
     confirm:async()=>true,run:async()=>({ok:true,output:'ok'}),captureArchitecture:async()=>(await arch.scan(client,app.getPath('userData'))).indexId});
   assert.ok(recorded.executionOk,recorded.error);
   const timeline=await js('window.codenode.workflowState('+JSON.stringify(client)+','+JSON.stringify(workflowId)+','+JSON.stringify({action:'read',graph,inspectTimeline:true})+')');
   assert.ok(timeline.stageTimeline?.find(s=>s.nodeId==='v1')?.evidence.indexId,JSON.stringify(timeline));
   await js("window.__codenodeStore.getState().updateNodeData('v1',{status:'done'})");
   await wait("!!document.querySelector('.arch-toolbar option[value=v1]')");
   async function stage(id){await js("(()=>{const s=document.querySelector('.arch-toolbar select');s.value="+JSON.stringify(id)+";s.dispatchEvent(new Event('change',{bubbles:true}));})()");}
   await stage('old');await wait("document.querySelector('.workspace-stage-replay')?.innerText.includes('该阶段缺少架构快照')");
   await stage('v1');await wait("document.querySelector('.arch-head small')?.textContent.includes('阶段快照')");
   assert.deepEqual(errors,[]);
   console.log('PASS sidebar folder import → overview, local and satellite links, binding, evidence drawer, source, IPC breaks');
 }finally{win.destroy();}
}).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});
app.on('quit',()=>fs.rmSync(temp,{recursive:true,force:true}));
