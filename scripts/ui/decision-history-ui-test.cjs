'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {app,BrowserWindow}=require('electron');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'cn-decision-'));
const project=path.join(tmp,'project');
fs.mkdirSync(project);
process.env.CODENODE_USER_DATA_DIR=path.join(tmp,'data');
process.env.CODENODE_HOME=path.join(tmp,'home');
process.env.CODENODE_SOUL_FILE=path.join(tmp,'soul.md');
const source=process.env.CODENODE_PACKAGED_ASAR || path.join(__dirname,'../..');
app.disableHardwareAcceleration();
app.on('browser-window-created',(_,win)=>{win.show=()=>{};win.hide();});
require(path.join(source,'electron/main.cjs'));
const goals=require(path.join(source,'electron/goalStore.cjs'));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:1400,height:920,webPreferences:{sandbox:true,backgroundThrottling:false,preload:path.join(source,'electron/preload.cjs')}});
 const js=code=>win.webContents.executeJavaScript(code).catch(e=>{throw Error(code+' '+e.message);});
 const wait=async expr=>{
   for(let i=0;i<200;i++){if(await js(expr))return;await sleep(50);}
   throw Error('Timeout '+expr+' '+await js('document.body.innerText.slice(-420)'));
 };
 try{
  const goal=goals.createGoal(project,{title:'画布交付',criteria:['可核对变更']});
  const task=goals.createTask(project,goal.id,{title:'查看画布'});
  const add=(question,value)=>{
    const item=goals.addDecision(project,goal.id,{question,options:[value],taskIds:[task.id]});
    return goals.resolveDecision(project,item.id,value);
  };
  const old=add('原有功能','取消编辑；保留查看');
  const later=add('编辑模式','恢复编辑');
  await win.loadFile(path.join(source,'dist/index.html'));
  await wait('window.__codenodeUi?.getState().booted && !document.querySelector(".startup-splash")');
  await js(`window.__codenodeProject.getState().loadRoot(${JSON.stringify(project)})`);
  await js('window.__codenodeUi.getState().updatePreferences({autoSaveEnabled:false,workbenchView:"overview"})');
  await wait(`!!document.querySelector('[data-goal-id="${goal.id}"]')`);
  await js(`document.querySelector('[data-goal-id="${goal.id}"]').click()`);
  await wait('document.querySelectorAll(".goal-decision").length===2');
  await js(`window.pick=()=>[...document.querySelectorAll('.goal-decision')].find(el=>el.querySelector('span')?.textContent.includes('原有功能'));void 0;`);
  await js('pick().closest("details").open=true;pick().querySelector("details").open=true;pick().scrollIntoView()');
  const change=async(selector,value)=>{
    await js(`(()=>{const element=pick().querySelector(${JSON.stringify(selector)});const select=element.tagName==='SELECT';Object.getOwnPropertyDescriptor(select?HTMLSelectElement.prototype:HTMLTextAreaElement.prototype,'value').set.call(element,${JSON.stringify(value)});element.dispatchEvent(new Event(select?'change':'input',{bubbles:true}));})()`);
    await sleep(65);
  };
  await change('select','supersede');
  await change('label:nth-of-type(2) select',later.id+'@2');
  await change('textarea','取消编辑；');
  await change('label:nth-of-type(4) textarea','保留用户选择');
  assert.match(await js('pick().innerText'),/保留内容\s*保留查看/);
  assert.ok(await js('pick().querySelector("button").disabled'));
  await js('pick().querySelector("input[type=checkbox]").click()');
  await wait('!pick().querySelector("button").disabled');
  if(process.env.CODENODE_DECISION_PREVIEW){
    await sleep(250);
    fs.writeFileSync(process.env.CODENODE_DECISION_PREVIEW,(await win.webContents.capturePage()).toPNG());
  }
  await js('pick().querySelector("button").click()');
  await wait('pick().innerText.includes("第 3 版")');
  const context=goals.contextForRole(project,goal.id,task.id,'implement');
  assert.equal(context.decisions.find(d=>d.id===old.id).value,'保留查看');
  assert.doesNotMatch(JSON.stringify(context),/取消编辑/);
  const stale=await js(`window.codenode.goalDecisionResolve(${JSON.stringify(project)},${JSON.stringify(old.id)},"旧窗口",undefined,2)`);
  assert.equal(stale.ok,false);
  await js('pick().querySelector("details").open=true');
  await change('textarea','需要进一步确认');
  await js('pick().querySelector("input[type=checkbox]").click()');
  await wait('!pick().querySelector("button").disabled');
  await js('pick().querySelector("button").click()');
  await wait('pick().innerText.includes("已撤回")');
  assert.equal(goals.canRun(project,goal.id,task.id).decision,'needs-user');
  console.log('DECISION UI: PASS (real IPC, explicit confirmation, retained clause, stale window, withdrawal and gate)');
 }finally{win.destroy();}
 app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
app.on('quit',()=>{try{fs.rmSync(tmp,{recursive:true,force:true});}catch{}});
