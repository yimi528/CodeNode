'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cn-inbox-ui-')));
const source = process.env.CODENODE_PACKAGED_ASAR || path.join(__dirname, '../..');
process.env.CODENODE_USER_DATA_DIR = path.join(tmp, 'data');
process.env.CODENODE_HOME = path.join(tmp, 'home');
process.env.CODENODE_SOUL_FILE = path.join(tmp, 'soul.md');
app.disableHardwareAcceleration();
app.on('browser-window-created', (_, win) => { win.show = () => {}; win.hide(); });
require(path.join(source, 'electron/main.cjs'));
const goals = require(path.join(source, 'electron/goalStore.cjs'));
const runs = require(path.join(source, 'electron/runStore.cjs'));
const recent = require(path.join(source, 'electron/recentProjects.cjs'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const names = ['Design Studio', 'SampleBench', '交付站', '材料对照', 'Audio Tools'];
const roots = names.map(name => path.join(tmp,name));

function seed() {
  for (const root of [...roots].reverse()) {
    fs.mkdirSync(root);
    recent.remember(process.env.CODENODE_USER_DATA_DIR, {root});
  }
  function task(i, title, objective, check, priority = 'normal') {
    const g = goals.createGoal(roots[i], {title, criteria:[check]});
    const t = goals.createTask(roots[i],g.id,{title:objective,priority,criteriaIds:[g.criteria[0].id]});
    return {root:roots[i], goal:g, task:t};
  }
  const design = task(0,'批量设计交付','验收第一批设计成品','核对印刷尺寸、文字层级和导出文件。');
  goals.admit(roots[0],design.goal.id,design.task.id,'design-review');
  goals.settle(roots[0],'design-review',{status:'completed',summary:'首批三份交付稿已导出，等待印刷规格复核。'});
  const bench = task(1,'双模型与 Harness 实验','判断实验结论','核对同一任务集、运行预算与未评分项。','urgent');
  const decision = goals.addDecision(roots[1],bench.goal.id,{question:'两组有效样本数不同，是否先补跑缺失样本再比较？',
    options:['先补跑缺失样本','只报告共同样本'],taskIds:[bench.task.id]});
  goals.admit(roots[1],bench.goal.id,goals.createTask(roots[1],bench.goal.id,{title:'整理可复核的实验记录'}).id,'prior-bench');
  goals.settle(roots[1],'prior-bench',{status:'cancelled'});
  const delivery = task(2,'优化、测试与部署','确认最终交付','复核失败的交付检查。');
  goals.admit(roots[2],delivery.goal.id,delivery.task.id,'delivery');
  goals.settle(roots[2],'delivery',{status:'failed',summary:'交付前检查未能完成，请核对测试输出。'});
  const research = task(3,'超算与机理分析','判断证据是否支持论文结论','复核两个材料的对照条件与原始输出。');
  goals.updateTask(roots[3],research.goal.id,research.task.id,{waitCondition:{kind:'user_input',description:'现有对照是否足以支持机理解释？'}});
  const pr = task(4,'开源贡献调研','选择值得提交的 PR','确认复现步骤与修改范围。');
  goals.addDecision(roots[4],pr.goal.id,{question:'优先修复音频输入校验还是补齐示例？',options:['输入校验','示例'],taskIds:[pr.task.id]});
  runs.startRun(roots[0],'standalone',{backend:'codex',activitySeq:1,prompt:'OMITTED-PROMPT'});
  runs.finishRun(roots[0],'standalone','completed',{activitySeq:2,state:'COMPLETED',
    changes:{complete:true,files:[{path:'exports/design-checklist.md',kind:'added'}]},
    codeVerification:{status:'passed',verified:true,checks:[{kind:'test',status:'passed',exitCode:0}]}});
  return {decision,bench};
}

async function main() {
  const win = new BrowserWindow({show:false,width:1360,height:872,
    webPreferences:{sandbox:true,backgroundThrottling:false,preload:path.join(source,'electron/preload.cjs')}});
  const errors = [];
  win.webContents.on('console-message', detail => {
    if (['error','warning'].includes(detail.level) && !detail.message.includes('Electron Security Warning')) errors.push(detail.message.slice(0,220));
  });
  const js = code => win.webContents.executeJavaScript(code).catch(error => { throw Error(code.slice(0,140) + ': ' + error.message); });
  const wait = async code => {
    for (let i = 0; i < 240; i++) { if (await js(code)) return; await sleep(50); }
    throw Error('Timeout: ' + code + ' / ' + await js('document.body.innerText.slice(0,700)'));
  };
  const click = async selector => {
    await wait('document.querySelector(' + JSON.stringify(selector) + ')?.disabled === false || document.querySelector(' +
      JSON.stringify(selector) + ')?.tagName === "SUMMARY"');
    assert.ok(await js('document.querySelector(' + JSON.stringify(selector) + ').checkVisibility()'), 'visible control: ' + selector);
    await js('document.querySelector(' + JSON.stringify(selector) + ').click()');
    await sleep(65);
  };
  const capture = async file => {
    await sleep(200);
    assert.equal(await js('document.querySelector(".task-inbox").scrollWidth <= document.querySelector(".task-inbox").clientWidth + 1'), true, file);
    assert.equal(await js('!!document.querySelector("vite-error-overlay,.error-boundary")'), false);
    assert.deepEqual(await js('[...document.querySelectorAll(".inbox-main,.inbox-head,.inbox-list,.inbox-preview,.inbox-disclosure,.inbox-sidebar")].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+1).map(e=>e.className)'), [],file);
    if (process.env.CODENODE_INBOX_PREVIEW) {
      const image = await win.webContents.capturePage();
      assert.ok(!image.isEmpty());
      fs.writeFileSync(path.join(process.env.CODENODE_INBOX_PREVIEW,file+'.png'),image.resize({width:win.getContentSize()[0]}).toPNG());
    }
  };
  const open = async () => {
    await click('.activity-bar [aria-label="任务收件箱"]');
    await wait('document.querySelector(".task-inbox:not([hidden]) .inbox-row") && !document.querySelector(".inbox-tools button:disabled")');
  };
  const selectFirst = async () => {
    await click('.inbox-row');
    await wait('!!document.querySelector(".inbox-detail")');
  };
  const more = async () => {
    await click('.inbox-more');
    await wait('!!document.querySelector("#inbox-options:popover-open")');
    assert.ok(await js('(()=>{const m=document.getElementById("inbox-options").getBoundingClientRect();return m.x>0 && m.right<=innerWidth && m.bottom<=innerHeight;})()'));
  };
  const fromMenu = async selector => {
    await more();
    await click(selector);
    await wait('!document.querySelector("#inbox-options:popover-open")');
  };
  const pickStatus = async status => {
    assert.ok(await js('document.querySelector(".inbox-view-picker select").checkVisibility()'));
    await js('pickFilter(".inbox-view-picker select",'+JSON.stringify(status)+')');
    // The native select value changes before React has finished replacing the rows.
    await wait(`document.querySelector('.inbox-view-picker select').value===${JSON.stringify(status)} &&
      !!document.querySelector('.inbox-row') &&
      [...document.querySelectorAll('.inbox-row')].every(row=>row.dataset.category===${JSON.stringify(status)})`);
  };
  const press = keyCode => {
    win.webContents.sendInputEvent({type:'keyDown',keyCode});
    win.webContents.sendInputEvent({type:'keyUp',keyCode});
  };
  const checkPicker = async (file, selector = '.inbox-view-picker select') => {
    await win.webContents.executeJavaScript(`document.querySelector("${selector}").showPicker()`, true);
    await wait(`!!document.querySelector("${selector}:open")`);
    await capture(file);
    assert.ok(await js(`(() => {
      const picker = document.querySelector("${selector}");
      const rows = [...picker.options].map(option => option.getBoundingClientRect());
      return picker.clientHeight <= 36 && picker.scrollWidth <= picker.clientWidth + 1 &&
        rows[0].top >= picker.getBoundingClientRect().bottom &&
        rows.every(r => r.height >= 30 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight) &&
        getComputedStyle(picker.selectedOptions[0]).fontSize === '14px';
    })()`), file);
    press('Escape');
    await wait(`!document.querySelector("${selector}:open") && document.querySelector("${selector}").checkVisibility()`);
  };
  try {
    const file = path.join(source,'dist/index.html');
    await win.loadFile(file);
    await wait('window.__codenodeUi?.getState().booted && !document.querySelector(".startup-splash")');
    assert.equal(await js('document.documentElement.dataset.theme'),'light','white is the default for a new profile');
    await click('.activity-bar [aria-label="任务收件箱"]');
    await wait('document.querySelector(".inbox-empty")?.innerText.includes("任务会自动出现")');
    await capture('empty');
    await checkPicker('empty-menu');
    await win.webContents.executeJavaScript('document.querySelector(".inbox-view-picker select").showPicker()', true);
    await wait('!!document.querySelector(".inbox-view-picker select:open")');
    press('Down');
    press('Enter');
    await wait('document.querySelector(".inbox-view-picker select").value==="running" && document.querySelector("[data-filter=running]").ariaPressed==="true"');
    const {decision,bench} = seed();
    await win.loadFile(file);
    await wait('window.__codenodeUi?.getState().booted && !document.querySelector(".startup-splash")');
    assert.equal(win.webContents.getTitle(),'CodeNode');
    assert.ok(win.webContents.getURL().endsWith('/dist/index.html'));
    assert.equal(await js('document.documentElement.dataset.theme'),'light');
    const before = fs.readFileSync(path.join(bench.root,'.codenode/goals.json'),'utf8');
    await open();
    assert.equal(await js('document.querySelectorAll(".inbox-row").length'),6);
    assert.equal(await js('!!document.querySelector(".inbox-detail")'),false,'the first screen is a task list, with no automatic selection');
    assert.ok(await js('[".app",".activity-bar",".task-inbox"].every(s=>getComputedStyle(document.querySelector(s)).backgroundColor==="rgb(255, 255, 255)" || (s===".activity-bar" && getComputedStyle(document.querySelector(s)).backgroundColor==="rgba(0, 0, 0, 0)"))'));
    assert.deepEqual(await js('[...document.querySelectorAll(".inbox-tools button")].filter(e=>e.checkVisibility()).map(e=>e.getAttribute("aria-label"))'), ['搜索任务','更多操作']);
    assert.equal(await js('document.querySelectorAll(".inbox-view-picker option").length'),7);
    await capture('inbox');
    await click('.toolbar-navigation-toggle');
    await wait('document.querySelector(".inbox-view-picker select").checkVisibility()');
    assert.equal(await js('document.querySelector(".inbox-sidebar").checkVisibility()'),false);
    await js('window.pickFilter=(selector,value)=>{const el=document.querySelector(selector);el.value=value;el.dispatchEvent(new Event("change",{bubbles:true}))};pickFilter(".inbox-view-picker select","all")');
    await wait('document.querySelectorAll(".inbox-row").length===7');
    await js('pickFilter(".inbox-view-picker select","attention")');
    await wait('document.querySelectorAll(".inbox-row").length===6');
    await click('.toolbar-navigation-toggle');
    await wait('document.querySelector(".inbox-sidebar").checkVisibility()');
    win.setContentSize(390,690);
    await wait('innerWidth<=400');
    await capture('phone');
    await checkPicker('phone-menu');
    await checkPicker('phone-projects', '.inbox-project-picker select');
    await more();
    await click('.inbox-stats-trigger');
    await click('[aria-label="关闭统计"]');
    await wait('document.activeElement===document.querySelector(".inbox-more")');
    win.setContentSize(1360,840);
    await wait('innerWidth>1100 && document.querySelector(".inbox-sidebar").checkVisibility()');
    await more();
    await capture('actions');
    await js('document.getElementById("inbox-options").hidePopover()');
    await selectFirst();
    await capture('decision');
    assert.ok(await js('!document.querySelector(".inbox-next").open&&!document.querySelector(".inbox-evidence").open'));
    await click('.inbox-next-task');
    assert.equal(await js('document.querySelector(".inbox-row:nth-child(2)").ariaCurrent'),'true');
    await click('.inbox-prev');
    assert.equal(await js('document.querySelector(".inbox-detail h2").textContent'),'判断实验结论');
    await js('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
    await wait('!document.querySelector(".inbox-detail") && document.activeElement.classList.contains("inbox-row")');
    await selectFirst();
    assert.equal(await js('window.__codenodeProject.getState().root'),roots[0]);
    assert.equal(fs.readFileSync(path.join(bench.root,'.codenode/goals.json'),'utf8'),before);
    assert.deepEqual(fs.readdirSync(bench.root),['.codenode']);
    assert.doesNotMatch(await js('document.querySelector(".task-inbox").innerText'),/OMITTED-PROMPT|已取消/);
    await click('.inbox-next > summary');
    assert.deepEqual(await js('[...document.querySelectorAll(".inbox-next dt")].map(el=>el.innerText)'),
      ['已有进展','现有证据','为何需要我','下一步']);
    await capture('handoff');
    let copied = '';
    ipcMain.removeHandler('message:copy');
    ipcMain.handle('message:copy',(_event,value)=>{ copied = value; return {ok:true}; });
    await click('[aria-label="复制交接摘要"]');
    assert.match(copied,/SampleBench[\s\S]*是否先补跑缺失样本[\s\S]*只报告共同样本/);
    assert.doesNotMatch(copied,/OMITTED-PROMPT|\/Users\/|\.codenode/);
    assert.equal(fs.readFileSync(path.join(bench.root,'.codenode/goals.json'),'utf8'),before);
    await pickStatus('decision');
    assert.equal(await js('document.querySelectorAll(".inbox-row").length'),3);
    await selectFirst();
    // Simulate foreground focus in our deliberately hidden test window.
    await js('Object.defineProperty(document,"hasFocus",{configurable:true,value:()=>true});window.dispatchEvent(new Event("focus"))');
    await sleep(100);
    await click('.inbox-review-line button');
    await wait('document.querySelector(".inbox-review-line")?.innerText.includes("已记录")');
    const durations = await js('JSON.parse(localStorage.getItem("codenode.inbox.reviewTimes.v1"))');
    assert.ok(durations.length === 1 && Number.isFinite(durations[0]) && durations[0] > 0);
    await js('delete document.hasFocus;window.dispatchEvent(new Event("blur"))');
    assert.equal(await js('document.querySelectorAll(".inbox-row").length'),3,'review time does not resolve any task');
    await js('window.__codenodeSession.setState({streaming:true})');
    await wait('document.querySelector(".inbox-actions button")?.disabled');
    await js('window.__codenodeSession.setState({streaming:false})');
    await wait('!document.querySelector(".inbox-actions button").disabled');
    await js('window.__codenodeProject.setState({dirty:true,draft:"unsaved"});window.confirm=()=>false;void 0');
    await click('.inbox-actions button');
    await wait('!!document.querySelector(".inbox-detail [role=alert]")');
    assert.equal(await js('window.__codenodeProject.getState().root'),roots[0]);
    assert.equal(await js('window.__codenodeProject.getState().draft'),'unsaved');
    assert.deepEqual(fs.readdirSync(bench.root),['.codenode'],'cancel before creating the target canvas');
    assert.equal(await js('window.codenode.readExecution(' + JSON.stringify(roots[0]) + ',"standalone").then(r=>r?.runId)'),'standalone');
    await js('window.__codenodeProject.setState({dirty:false,draft:""})');
    await click('.inbox-actions button');
    await wait('document.querySelector(".overview-goal-editor:not([hidden]) .goal-decision")?.closest("details").open');
    assert.equal(await js('window.__codenodeProject.getState().root'),roots[1]);
    assert.equal(await js('document.querySelector(".goal-decision").dataset.decisionId'),decision.id);
    assert.match(await js('document.querySelector(".goal-task-detail").textContent'),/判断实验结论/);
    await js('window.inputValue=(selector,value)=>{const field=document.querySelector(selector);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(field,value);field.dispatchEvent(new Event("input",{bubbles:true}));};inputValue(".goal-decision input","先补跑缺失样本")');
    await wait('!document.querySelector(".goal-decision button").disabled');
    await click('.goal-decision button');
    await wait('document.querySelector(".goal-decision").innerText.includes("已决定")');
    await open();
    await wait('document.querySelectorAll(".inbox-row").length===2');
    await fromMenu('.inbox-stats-trigger');
    assert.equal(await js('document.querySelector(".inbox-statistics[open] dd").textContent'),'1 次');
    await wait('document.querySelector(".inbox-statistics").innerText.includes("前台用时")');
    assert.ok(await js('JSON.parse(localStorage.getItem("codenode.inbox.foreground.v1")).ms > 0'));
    await capture('statistics');
    await click('[aria-label="关闭统计"]');
    await wait('document.activeElement===document.querySelector(".inbox-more")');
    await pickStatus('review');
    await wait('[...document.querySelectorAll(".inbox-row")].some(r=>r.innerText.includes("验收第一批设计成品"))');
    await js('[...document.querySelectorAll(".inbox-row")].find(r=>r.innerText.includes("验收第一批设计成品")).click()');
    await wait('document.querySelector(".inbox-actions button")?.innerText.includes("查看验收")');
    await click('.inbox-actions button');
    await wait('document.querySelector(".overview-goal-editor:not([hidden]) [data-inbox-section=acceptance]")?.open');
    assert.match(await js('document.querySelector(".goal-management-section[open]").innerText'),/验收条件与当前证据[\s\S]*核对印刷尺寸/);
    assert.equal(await js('document.querySelector("[aria-label=验收命令]").closest("details").open'),false);
    await open();
    await click('[aria-label="搜索任务"]');
    await js('window.__codenodeUi.getState().setTheme("dark");inputValue(".inbox-search input","checklist")');
    await wait('document.querySelectorAll(".inbox-row").length===1');
    await checkPicker('dark-menu');
    await selectFirst();
    await click('.inbox-evidence > summary');
    assert.match(await js('document.querySelector(".inbox-detail").innerText'),/代码校验[\s\S]+当时通过/);
    await capture('evidence');
    await click('.inbox-actions button');
    await wait('document.querySelector(".execution-history[open] .eh-content")?.innerText.includes("design-checklist")');
    assert.equal(await js('window.__codenodeProject.getState().root'),roots[0]);
    await click('.execution-history .eh-close');
    await click('.inbox-review-line button:last-child');
    await wait('!document.querySelector(".inbox-row")');
    await click('[data-filter="all"]');
    await selectFirst();
    await click('.inbox-review-line button:last-child');
    await click('[aria-label="退出搜索"]');
    await js('window.__codenodeUi.getState().setTheme("light")');
    await wait('document.querySelectorAll(".inbox-row").length===7');
    await click('.inbox-projects button[title$="Audio Tools"]');
    assert.equal(await js('document.querySelectorAll(".inbox-row").length'),1);
    await click('.inbox-projects button');
    win.setContentSize(720,560);
    await wait('window.innerWidth<=800 && !document.querySelector(".inbox-detail")');
    await capture('narrow');
    await click('.inbox-row');
    await wait('!!document.querySelector(".inbox-detail")');
    await capture('narrow-detail');
    await click('.inbox-back');
    const snapshot = {version:1,capturedAt:new Date().toISOString(),tasks:[{project:'快照项目',title:'核对外部任务',state:'review',next:'查看外部报告'}]};
    const upload = async data => {
      await js('(()=>{const picker=document.querySelector(".inbox-tools input");const dt=new DataTransfer();dt.items.add(new File([' +
        JSON.stringify(JSON.stringify(data))+'],"tasks.json"));picker.files=dt.files;picker.dispatchEvent(new Event("change",{bubbles:true}));})()');
    };
    await upload(snapshot);
    await wait('document.querySelector(".inbox-list").innerText.includes("核对外部任务")');
    await js('[...document.querySelectorAll(".inbox-row")].find(r=>r.innerText.includes("核对外部任务")).click()');
    await wait('!!document.querySelector(".inbox-detail")');
    await click('.inbox-review-line button:last-child');
    await click('.inbox-back');
    assert.match(await js('document.querySelector(".inbox-list").innerText'),/已收起/);
    await upload({...snapshot,tasks:[{...snapshot.tasks[0],title:'另一项外部任务'}]});
    await wait('document.querySelector(".inbox-list").innerText.includes("另一项外部任务")');
    assert.doesNotMatch(await js('document.querySelector(".inbox-list").innerText'),/已收起/);
    await upload({version:2});
    await wait('!!document.querySelector(".inbox-banner[role=alert]")');
    assert.equal(await js('document.querySelectorAll(".inbox-row").length'),8);
    await click('.inbox-banner button');
    await wait('document.querySelectorAll(".inbox-row").length===7');
    await fromMenu('.inbox-options button[aria-label="刷新收件箱"]');
    await wait('!document.querySelector(".inbox-tools button:disabled")');
    // Keep the test hermetic. The main-process account/URL checks are
    // separately exercised against synthetic protocol and SQLite fixtures.
    let opens = 0, page = 0;
    const now = Date.now();
    const liveId = '01234567-1234-7654-8888-123456789abc';
    const observed = {title:'核对双模型对照组',id:liveId,group:require(path.join(source,'electron/codexInbox.cjs')).projectGroup(roots[1]),project:names[1],
      updatedAt:now,state:'inProgress',evidence:{state:'inProgress',startedAt:now-60000,lastActivity:now,
        answered:false,commands:6,succeeded:5,failed:1,changes:2,files:['reports/coverage.md']}};
    ipcMain.removeHandler('project:codex-inbox');
    ipcMain.handle('project:codex-inbox',(_event,action,key)=>{
      if (action === 'disconnect') return {ok:true};
      if (action === 'excerpt') {assert.equal(key,liveId);return {ok:true,excerpt:'已校对共同样本。'};}
      if (action === 'open') { assert.equal(key,liveId); opens++; return {ok:true}; }
      assert.equal(action,'list');
      if (page === 2) return {ok:false,error:'本机登录已变化，请检查后刷新。'};
      return {ok:true,updatedAt:now,limited:false,missing:0,rows:[
        {...observed,state:page===1?'approval':'inProgress'},
        {...observed,id:'11234567-1234-7654-8888-123456789abc',title:'整理运行成本',state:'completed',evidence:null},
      ]};
    });
    win.setContentSize(1360,852);
    await wait('window.innerWidth>1100');
    await click('[aria-label="搜索任务"]');
    await js('inputValue(".inbox-search input","仅用于测试的查询")');
    await fromMenu('.inbox-options [aria-label="连接本机 Codex"]');
    await wait('document.querySelectorAll(".inbox-row").length===9');
    assert.equal(await js('document.querySelector(".inbox-search input").checkVisibility()'), false, 'source selection clears stale search');
    assert.equal(await js('document.querySelectorAll(".inbox-projects button").length'),6,'five project roots and the all-projects control');
    await click('[data-filter="running"]');
    await wait('document.querySelectorAll(".inbox-row").length===1');
    await selectFirst();
    await click('.inbox-evidence > summary');
    assert.match(await js('document.querySelector(".inbox-detail").innerText'),/回到 Codex[\s\S]*reports\/coverage.md/);
    await click('[aria-label="复制交接摘要"]');
    assert.match(copied,/5 \/ 6 条命令退出码为 0/);
    assert.ok(copied.includes('codex://threads/'+liveId));
    await js('window.__codenodeSession.setState({streaming:true})');
    await click('.inbox-actions button');
    assert.equal(opens,1);
    assert.equal(await js('window.__codenodeProject.getState().root'),roots[0]);
    await js('window.__codenodeSession.setState({streaming:false})');
    await click('.inbox-next > summary');
    assert.ok(await js('document.querySelector(".inbox-next").open && !document.querySelector(".inbox-evidence").open'));
    await click('.inbox-excerpt');
    await wait('document.querySelector(".inbox-next").innerText.includes("已校对共同样本")');
    await click('[aria-label="复制交接摘要"]');
    assert.match(copied,/Codex 自述 · 已校对共同样本/);
    await click('.inbox-excerpt');
    assert.doesNotMatch(await js('document.querySelector(".inbox-next").innerText'),/已校对共同样本/);
    await click('.inbox-evidence > summary');
    assert.ok(await js('!document.querySelector(".inbox-next").open && document.querySelector(".inbox-evidence").open'));
    await capture('codex');
    page=1;
    await fromMenu('.inbox-options button[aria-label="刷新收件箱"]');
    await click('[data-filter="attention"]');
    await wait('document.querySelector(".inbox-row")?.innerText.includes("等待审批")');
    await selectFirst();
    await wait('document.querySelector(".inbox-detail")?.innerText.includes("等待审批")');
    assert.equal(await js('document.querySelectorAll(".inbox-review-line button").length'),1,'live approvals cannot be dismissed');
    await fromMenu('.inbox-options button[aria-pressed]');
    await wait('document.querySelectorAll(".inbox-row").length===2');
    page=2;
    await fromMenu('.inbox-options button[aria-label="刷新收件箱"]');
    await wait('!!document.querySelector(".inbox-connection-error[role=alert]")');
    assert.equal(await js('document.querySelectorAll(".inbox-row").length'),0,'do not retain stale data after account failure');
    await more();
    await click('.inbox-options button:last-of-type');
    await wait('document.querySelectorAll(".inbox-row").length===7');
    assert.doesNotMatch(await js('JSON.stringify(localStorage)'),/核对双模型对照组|reports\/coverage|01234567-1234-7654/);
    const filePath = path.join(roots[2],'delivery.txt');
    fs.writeFileSync(filePath,'verified');
    const g = goals.createGoal(roots[2],{title:'本地交付',criteria:['交付文件内容一致']});
    const t = goals.createTask(roots[2],g.id,{title:'核对上线文件',criteriaIds:[g.criteria[0].id]});
    goals.recordEvidence(roots[2],g.id,{taskId:t.id,criterionId:g.criteria[0].id,status:'passed',check:'本地内容检查',runId:'local-check'});
    goals.updateTask(roots[2],g.id,t.id,{status:'completed'});
    goals.updateGoal(roots[2],g.id,{status:'completed'});
    const refresh = async () => {
      await fromMenu('.inbox-options button[aria-label="刷新收件箱"]');
      await wait('!document.querySelector(".inbox-tools button:disabled")');
    };
    await refresh();
    await js('window.dispatchEvent(new KeyboardEvent("keydown",{key:"f",metaKey:true,cancelable:true}))');
    await wait('document.querySelector(".inbox-search input")===document.activeElement');
    await js('inputValue(".inbox-search input","核对上线文件")');
    await wait('document.querySelectorAll(".inbox-row").length===1');
    await selectFirst();
    await click('.inbox-next > summary');
    await wait('document.querySelector(".inbox-next")?.innerText.includes("1 / 1 项条件有当前有效证据")');
    fs.writeFileSync(filePath,'replaced');
    await refresh();
    await wait('document.querySelector(".inbox-next")?.innerText.includes("原证据已失效")');
    await click('[data-filter="attention"]');
    await pickStatus('review');
    assert.equal(await js('document.querySelectorAll(".inbox-row").length'),1);
    await selectFirst();
    await click('.inbox-evidence > summary');
    await capture('changed');
    fs.writeFileSync(filePath,'verified');
    await refresh();
    await wait('!document.querySelector(".inbox-row")');
    const long = {...snapshot,tasks:Array.from({length:100},(_,i)=>({
      project:'交付核对',state:'decision',title:'任务 '+i+' '+'长任务名称'.repeat(25),next:'是否重新核对最终产物？',outcome:'A'.repeat(540),
      evidence:['directory/'.repeat(20)+'report.md'],
    }))};
    await upload(long);
    await wait('document.querySelectorAll(".inbox-row").length===108');
    await click('[aria-label="搜索任务"]');
    await js('inputValue(".inbox-search input","长任务名称")');
    await wait('document.querySelectorAll(".inbox-row").length===100');
    await js('document.querySelector(".inbox-row").focus();document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true}))');
    await wait('document.querySelector(".inbox-row:nth-child(2)")?.ariaCurrent==="true"');
    win.setContentSize(390,690);
    await wait('window.innerWidth<=400 && document.querySelector(".inbox-back")===document.activeElement');
    assert.ok(await js('document.querySelector(".inbox-preview").scrollWidth<=document.querySelector(".inbox-preview").clientWidth+1'));
    await click('.inbox-back');
    await wait('document.activeElement.classList.contains("inbox-row")');
    assert.ok(await js('document.querySelector(".inbox-main").scrollWidth<=document.querySelector(".inbox-main").clientWidth+1'));
    await capture('compact');
    await js('window.__codenodeUi.getState().setTheme("dark")');
    await win.loadFile(file);
    await wait('window.__codenodeUi?.getState().booted && !document.querySelector(".startup-splash")');
    assert.equal(await js('document.documentElement.dataset.theme'),'dark','an explicit night preference survives restart');
    assert.deepEqual(errors,[]);
    console.log('TASK INBOX UI: PASS · five projects, evidence drift, decision, live source, revoke, handoff, 100 tasks, light/dark, 390/720/1360px');
  } finally { if (errors.length) console.log(errors); win.destroy(); }
}
app.whenReady().then(main).then(() => app.exit(0)).catch(error => {console.error(error);app.exit(1);});
app.on('quit', () => { fs.rmSync(tmp,{recursive:true,force:true}); });
