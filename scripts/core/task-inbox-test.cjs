'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('@typescript/typescript6');
const goals = require('../../electron/goalStore.cjs');
const history = require('../../electron/projectHistory.cjs');
const runs = require('../../electron/runStore.cjs');
const checkpoints = require('../../electron/runCheckpoint.cjs');
const memory = require('../../electron/projectMemory.cjs');
const recent = require('../../electron/recentProjects.cjs');
const inbox = require('../../electron/taskInbox.cjs');

function load(file) {
  const source = fs.readFileSync(file, 'utf8');
  const compiled = ts.transpileModule(source, {compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true,
  }}).outputText;
  const localRequire = name => {
    const target = path.resolve(path.dirname(file), name);
    return name.endsWith('.json') ? require(target) : load(target + '.ts');
  };
  const exports = {};
  new Function('exports', 'require', compiled)(exports, localRequire);
  return exports;
}
const {projectInbox, compareInboxRows, matches} = load(path.resolve(__dirname, '../../src/lib/taskInbox.ts'));
const {parseInboxSnapshot} = load(path.resolve(__dirname, '../../src/lib/inboxSnapshot.ts'));
const {handoff, managementStats} = load(path.resolve(__dirname, '../../src/lib/inboxHandoff.ts'));
const {codexProjects,mergeSources} = load(path.resolve(__dirname,'../../src/lib/codexInbox.ts'));
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cn-inbox-')));
const root = path.join(tmp, 'A'), other = path.join(tmp, 'B'), profile = path.join(tmp, 'data');
const project = {key:root, root, name:'Project'};
const journal = (id, dir = root) => path.join(dir,'.codenode','runs',id+'.jsonl');
const initial = Date.now();
const ago = minutes => new Date(initial - minutes * 60_000).toISOString();
const run = (dir, name, extra={}) => runs.startRun(dir,name,{
  activitySeq:1,backend:'codex',prompt:'PRIVATE-PROMPT',model:'PRIVATE-MODEL',...extra,
});
const finish = (dir,name,extra={}) => runs.finishRun(dir,name,'completed',{
  activitySeq:2,state:'COMPLETED',reply:'PRIVATE-REPLY',changes:{complete:true,files:[]},...extra,
});
const changes = {complete:true,files:[{path:'report.md',kind:'added'},{path:'.env',kind:'modified'},{path:'../outside',kind:'added'}]};
const passed = {status:'passed',verified:true,checks:[{status:'passed',kind:'test',command:'PRIVATE-CMD',output:'PRIVATE-OUTPUT'}]};
const signature = dir => fs.readdirSync(dir, {recursive:true}).sort().map(file => {
  const info = fs.lstatSync(path.join(dir,file.toString()));
  return [file,info.size,info.mtimeMs];
});

async function testRuns() {
  fs.mkdirSync(root); fs.mkdirSync(other);
  assert.deepEqual(await inbox.read(root),{runs:[],goals:[],issues:[]});
  assert.deepEqual(fs.readdirSync(root),[]);
  run(root,'same'); finish(root,'same',{changes,codeVerification:passed});
  run(other,'same'); finish(other,'same',{changes:{complete:true,files:[{path:'other.ts',kind:'modified'}]},taskAcceptance:passed});
  assert.ok(memory.save(root,'same'));
  run(root,'retired'); finish(root,'retired');
  assert.ok(memory.save(root,'retired'));
  history.remove(root,'retired',memory.read(root,'retired',false).digest);
  run(root,'fresh',{ts:ago(14)});
  run(root,'quiet',{ts:ago(15)});
  run(root,'old',{ts:ago(12000)}); finish(root,'old',{ts:ago(11800),changes});
  run(root,'old-fail',{ts:ago(12000)}); finish(root,'old-fail',{ts:ago(11800),state:'FAILED'});
  run(root,'tool');
  runs.appendEvent(root,'tool','tool_result',{activitySeq:2,tools:[{name:'read_file',path:'notes/index.md',ok:false,output:'PRIVATE-OUT'}]});
  finish(root,'tool',{activitySeq:3,state:'FAILED'});
  run(root,'interrupted'); runs.appendEvent(root,'interrupted','run_recovered',{status:'interrupted'});
  run(root,'retry'); assert.ok(runs.markRetry(root,'retry','replacement').ok);
  run(root,'cancelled'); finish(root,'cancelled',{state:'CANCELLED'});
  run(root,'failed'); finish(root,'failed',{state:'FAILED',error:'PRIVATE-ERROR'});
  run(root,'limited'); finish(root,'limited',{state:'LIMIT_REACHED'});
  run(root,'rolled'); finish(root,'rolled',{changes,taskAcceptance:passed});
  assert.ok(memory.save(root,'rolled'));
  runs.appendEvent(root,'rolled','rollback_applied',{applied:['report.md']});
  run(root,'unverified'); finish(root,'unverified',{changes,taskAcceptance:{...passed,verified:false}});
  run(root,'stale'); finish(root,'stale',{taskAcceptance:{status:'stale'}});
  run(root,'subcheck',{runKind:'goal_verification'}); finish(root,'subcheck');
  run(root,'wait');
  for (const outcome of ['approved','denied','answered','error','cancelled','pending']) {
    const detail = {waitId:outcome,kind:outcome === 'answered' ? 'question' : 'approval',what:'PRIVATE-REQUEST'};
    checkpoints.recordWait(root,'wait',{...detail,type:'wait_start'});
    if (outcome !== 'pending') for (let i=0; i<2; i++) checkpoints.recordWait(root,'wait',{...detail,type:'wait_settle',outcome});
  }
  run(root,'acp');
  for (const event of [
    {phase:'resolved',accepted:true,reason:'ordinary_project_text_write'},
    {phase:'requested',authorizationId:'PRIVATE-ID'},{phase:'requested',authorizationId:'PRIVATE-ID'},
    {phase:'denied',accepted:false},{phase:'denied',accepted:false},
  ]) runs.appendEvent(root,'acp','backend_approval',event);
  runs.appendEvent(root,'acp','backend_input',{status:'pending',inputRequestId:'PRIVATE-QUESTION'});
  run(root,'loop');
  for (let i=0; i<3; i++) {
    const common = {callId:'c'+i,tool:'read_file',effect:'read',idemKey:null};
    checkpoints.recordIntent(root,'loop',{...common,argsDigest:'PRIVATE-ARGUMENT'});
    checkpoints.recordCommit(root,'loop',{...common,ok:true,resultDigest:'PRIVATE-RESULT',elapsedMs:2,error:''});
  }
  const before = signature(root);
  const data = await inbox.read(root);
  assert.deepEqual(signature(root),before,'inbox must not backfill or recover a project');
  assert.deepEqual(data.issues,[]);
  assert.doesNotMatch(JSON.stringify(data),/PRIVATE-|\.env|outside|retired|other\.ts|subcheck/);
  const live = new Set(['wait','acp']);
  const result = projectInbox(project,data,initial,live);
  const byId = id => result.rows.find(item=>item.run?.runId===id);
  assert.equal(byId('same').category,'review','code verification cannot substitute acceptance');
  assert.equal(byId('same').run.files.length,1);
  assert.equal(byId('unverified').category,'review');
  assert.equal(byId('old').category,'normal');
  assert.equal(byId('old-fail').category,'blocked');
  assert.equal(byId('tool').run.failedCalls,1);
  assert.match(byId('tool').title,/notes\/index\.md/);
  assert.equal(byId('stale').category,'review');
  assert.equal(byId('fresh').category,'normal');
  assert.equal(byId('quiet').category,'watch');
  assert.equal(matches(byId('quiet'),'attention'),false,'uncertain stalls must not request a decision');
  assert.equal(byId('loop').run.repeated,3);
  assert.equal(byId('loop').category,'watch');
  for (const id of ['interrupted','failed','limited']) assert.equal(byId(id).category,'blocked');
  for (const id of ['retry','cancelled','rolled']) assert.equal(byId(id).category,'normal');
  assert.equal(byId('wait').category,'decision');
  assert.equal(byId('wait').interventions,3);
  assert.equal(byId('acp').run.waiting,'question');
  assert.equal(byId('acp').interventions,1);
  assert.equal(result.interventions,4);
  assert.equal(result.today,4);
  assert.doesNotMatch(handoff(byId('same')).text,/PRIVATE-|\.env|outside/);
  assert.match(handoff(byId('same')).text,/report\.md[\s\S]*代码校验当时通过/);
  assert.equal(projectInbox(project,data,initial).rows.some(row=>row.category==='decision'),false,'old approvals cannot be replayed');
  const second = projectInbox({...project,root:other,key:other},await inbox.read(other),initial);
  assert.equal(second.rows.length,1);
  assert.notEqual(second.rows[0].key,byId('same').key);
  assert.equal(second.rows[0].category,'normal');
  assert.equal(second.rows[0].run.files[0].path,'other.ts');
  assert.deepEqual(await inbox.read(root),data,'warm reads must match the initial projection');
  checkpoints.recordWait(root,'wait',{waitId:'pending',kind:'approval',type:'wait_settle',outcome:'approved'});
  const changed = (await inbox.read(root)).runs.find(r=>r.runId==='wait');
  assert.equal(changed.waiting,null);
  assert.equal(changed.interventions,4,'a changed checkpoint invalidates a cached projection');
  const original = fs.readFileSync(journal('same'),'utf8');
  fs.writeFileSync(journal('same'),original.replace('codex','other'));
  assert.equal((await inbox.read(root)).runs.find(r=>r.runId==='same').sourceChanged,true);
  fs.writeFileSync(journal('same'),original);
  history.remove(root,'same',memory.read(root,'same',false).digest);
  assert.equal((await inbox.read(root)).runs.some(r=>r.runId==='same'),false,'a tombstone invalidates an old hit');
  // Simulate a directory whose first 4096 entries do not include our
  // tombstone, without generating thousands of files in every CI run.
  const realOpen = fs.promises.opendir;
  const longDirectory = async function* () {
    for (let i=0; i<4100; i++) yield {name:'irrelevant.txt'};
  };
  try {
    fs.promises.opendir = /** @type {any} */(async dir => dir === path.join(root,'.codenode','history','v1')
      ? longDirectory() : realOpen(dir));
    const limited = await inbox.read(root);
    assert.ok(limited.issues.length);
    assert.ok(limited.runs.some(r=>r.runId==='fresh'));
    assert.ok(!limited.runs.some(r=>r.runId==='same' || r.runId==='retired'),'directory limits must not bypass tombstones');
  } finally { fs.promises.opendir = realOpen; }
}

async function testGoals() {
  const dir = path.join(tmp,'goals');
  fs.mkdirSync(dir);
  const goal = goals.createGoal(dir,{title:'交付验收',criteria:['通过独立验收']});
  const task = (title,extra={})=>goals.createTask(dir,goal.id,{title,...extra});
  const linked = task('整理交付证据',{criteriaIds:[goal.criteria[0].id]});
  goals.admit(dir,goal.id,linked.id,'bound');
  run(dir,'bound',{goalId:goal.id,goalTaskId:linked.id});
  finish(dir,'bound',{changes,codeVerification:passed});
  goals.settle(dir,'bound',{status:'completed',summary:'已导出校验报告 password=PRIVATE-KEY'});
  const user = task('确认目标范围');
  goals.updateTask(dir,goal.id,user.id,{waitCondition:{kind:'user_input',description:'选择保留哪些产物'}});
  const future = task('等待 CI');
  goals.updateTask(dir,goal.id,future.id,{waitCondition:{kind:'time',nextCheckAt:ago(-60),description:'等待报告'}});
  const first = task('校对外部验收报告'), second = task('校对外部验收报告');
  const dependent = task('校对外部验收报告',{dependsOn:[first.id,second.id]});
  const choice = goals.addDecision(dir,goal.id,{question:'是否继续？',options:['继续','暂停'],taskIds:[first.id,second.id]});
  const otherDecision = goals.addDecision(dir,goal.id,{question:'是否保留历史版本？',options:['是','否']});
  const active = task('上次未结算的运行');
  goals.admit(dir,goal.id,active.id,'open');
  const snapshot = signature(dir);
  const data = await inbox.read(dir);
  assert.deepEqual(snapshot,signature(dir));
  assert.equal(goals.read(dir).admissions.find(a=>a.runId==='open').settledAt,null);
  assert.doesNotMatch(JSON.stringify(data),/PRIVATE-/);
  const result = projectInbox({...project,key:dir,root:dir},data,Date.now());
  const get = t=>result.rows.find(r=>r.task?.id===t.id);
  assert.equal(result.rows.filter(r=>r.run?.runId==='bound').length,1);
  assert.equal(get(linked).category,'review');
  assert.equal(get(user).category,'decision');
  assert.equal(get(future).category,'normal');
  assert.equal(result.rows.filter(r=>r.decision?.id===choice.id).length,1);
  assert.equal(get(second).category,'watch');
  assert.equal(get(dependent).category,'normal');
  assert.equal(result.rows.sort(compareInboxRows)[0].category,'decision');
  goals.resolveDecision(dir,choice.id,'继续');
  goals.resolveDecision(dir,otherDecision.id,'是');
  goals.resolveDecision(dir,otherDecision.id,'否','更正');
  goals.reconcileAdmissions(dir);
  const refreshed = projectInbox(project,await inbox.read(dir),Date.now());
  assert.equal(refreshed.interventions,3);
  assert.equal(refreshed.today,3);
  assert.equal(refreshed.rows.find(r=>r.task?.id===active.id).category,'blocked');
  assert.equal(refreshed.rows.some(r=>r.decision),false);
  goals.updateGoal(dir,goal.id,{status:'stopped'});
  goals.updateGoal(dir,goal.id,{status:'archived'});
  assert.equal(projectInbox(project,await inbox.read(dir),Date.now()).rows.length,0);
}

async function testFreshnessAndRanking() {
  const dir = path.join(tmp,'freshness');
  fs.mkdirSync(dir);
  const file = path.join(dir,'deliverable.txt');
  fs.writeFileSync(file,'approved');
  const g = goals.createGoal(dir,{title:'交付验收',criteria:['导出完成','内容正确']});
  const t = goals.createTask(dir,g.id,{title:'核对两个条件',criteriaIds:g.criteria.map(c=>c.id)});
  const record = (index,runId) => goals.recordEvidence(dir,g.id,{taskId:t.id,runId,
    criterionId:g.criteria[index].id,status:'passed',check:'本地样例检查'});
  record(1,'review-b'); record(0,'review-a');
  goals.updateTask(dir,g.id,t.id,{status:'completed'});
  goals.updateGoal(dir,g.id,{status:'completed'});
  const view = async () => projectInbox(project, await inbox.read(dir), Date.now()).rows;
  const item = async () => (await view()).find(row=>row.task?.id===t.id);
  assert.ok(goals.audit(dir,g.id).complete);
  assert.equal((await item()).category,'normal');
  fs.writeFileSync(file,'new version');
  assert.equal(goals.audit(dir,g.id).complete,false);
  assert.equal((await item()).category,'review','changed files must invalidate a completed task');
  assert.match(handoff(await item()).text,/0 \/ 2 项条件有当前有效证据/);
  assert.equal(managementStats([projectInbox(project,await inbox.read(dir),Date.now())],Date.now()).valid,0);
  fs.writeFileSync(file,'approved');
  assert.equal((await item()).category,'normal','restored content matches the evidence again');
  assert.equal(managementStats([projectInbox(project,await inbox.read(dir),Date.now())],Date.now()).valid,1);
  const store = path.join(dir,'.codenode/goals.json'), data = goals.read(dir);
  const evidence = data.goals[0].evidence;
  evidence[1].invalidatedAt = ago(1);
  for (const order of [evidence,[...evidence].reverse()]) {
    data.goals[0].evidence = order;
    fs.writeFileSync(store,JSON.stringify(data));
    assert.equal((await item()).category,'review','all bound criteria matter, regardless of evidence order');
    assert.match((await item()).reason,/内容正确/);
  }
  record(1,'new-b');
  assert.equal((await item()).category,'normal','superseded stale proof must not shadow fresh proof');
  for (let i=0; i<7; i++) record(0,'new-a-'+i);
  assert.equal((await item()).category,'normal','validate beyond the display cap');
  const f = goals.createGoal(dir,{title:'发布',criteria:['可部署']});
  const task = (title,extra={}) => goals.createTask(dir,f.id,{title,...extra});
  const urgent = task('迁移失败',{priority:'urgent'});
  goals.updateTask(dir,f.id,urgent.id,{status:'failed'});
  const a = task('检查交付报告内容',{writeScope:['alpha/report.md']});
  const b = task('检查交付报告内容',{writeScope:['beta/report.md']});
  const gate = task('确认发布窗口');
  const after = task('构建',{dependsOn:[gate.id]});
  task('测试',{dependsOn:[gate.id,after.id]});
  const realDecision = goals.addDecision(dir,f.id,{question:'何时发布？',options:['周二','周三'],taskIds:[gate.id]});
  for (let n=0;n<30;n++) goals.addDecision(dir,f.id,{question:'确认配色 '+n,options:['A','B']});
  const ranked = (await view()).sort(compareInboxRows);
  assert.equal(ranked[0].task?.id,urgent.id,'urgent failure outranks 30 routine questions');
  assert.equal(ranked[1].decision?.id,realDecision.id,'downstream work increases priority');
  assert.equal(ranked[1].downstream,2,'count transitive dependants once');
  assert.ok(ranked.filter(row=>row.task && [a.id,b.id].includes(row.task.id)).every(row=>row.category==='normal'),
    'matching titles alone cannot establish duplication in disjoint scopes');
  const questions = ranked.filter(row => row.decision && !row.task);
  assert.ok(questions[0].updatedAt <= questions.at(-1).updatedAt,'longer waits should not get buried');
  const live = projectInbox(project,await inbox.read(root),initial,new Set(['quiet']));
  assert.equal(live.rows.find(row=>row.run?.runId==='quiet').category,'normal','live processing alone is not proof of a stall');
  const standalone = path.join(tmp,'proof');
  fs.mkdirSync(standalone);
  fs.writeFileSync(path.join(standalone,'result.txt'),'before');
  const snapshot = require('../../electron/taskAcceptance.cjs').snapshot({projectRoot:()=>standalone},['result.txt'],true);
  assert.ok('inputProof' in snapshot && snapshot.inputProof);
  const {inputProof} = snapshot;
  run(standalone,'passed'); finish(standalone,'passed',{taskAcceptance:{...passed,inputProof}});
  const before = await inbox.read(standalone);
  assert.equal(before.runs[0].acceptance.current,'matched');
  assert.doesNotMatch(JSON.stringify(before),/inputProof|result\.txt/);
  fs.writeFileSync(path.join(standalone,'result.txt'),'after');
  const updated = await inbox.read(standalone);
  assert.equal(updated.runs[0].acceptance.current,'changed','a warm journal cache must not freeze proof status');
  assert.equal(projectInbox(project,updated,Date.now()).rows[0].category,'review');
  if (process.platform !== 'win32') {
    fs.symlinkSync(file,path.join(dir,'alias'));
    assert.equal((await item()).category,'review');
    assert.equal((await item()).task.coverage.status,'unknown','do not validate incomplete workspace snapshots');
  }
}

async function testBoundaries() {
  const handlers = {};
  // Only handles under test are invoked. No Electron process or native dialogs.
  const context = {ipcMain:{handle:(name,fn)=>{handlers[name]=fn;}},userDataDir:()=>profile};
  require('../../electron/ipc/project.cjs').register(/** @type {any} */(context));
  const mainFrame = {}, event = {sender:{mainFrame},senderFrame:mainFrame};
  const read = (dir,source=event)=>handlers['project:inbox'](source,dir);
  assert.equal(await read(root),null);
  recent.remember(profile,{root});
  assert.ok(await read(root));
  assert.equal(await read(other),null);
  assert.equal(await read(root,{...event,senderFrame:{}}),null);
  assert.equal(await read(path.join(root,'..','B')),null);
  assert.equal(await handlers['project:execution'](event,root,'same'),null,'a snapshot must not grant execution access');
  recent.clear(profile);
  assert.equal(await read(root),null);
  assert.equal((await handlers['project:list'](event,other)).ok,true);
  assert.ok(await read(other));
  assert.equal(await read(root),null);
  const dir = path.join(tmp,'bad'), db = path.join(dir,'.codenode');
  fs.mkdirSync(dir);
  fs.symlinkSync(path.join(root,'.codenode'),db,'junction');
  await assert.rejects(inbox.read(dir));
  fs.unlinkSync(db);
  run(dir,'valid'); finish(dir,'valid');
  fs.writeFileSync(path.join(db,'goals.json'),'{');
  fs.writeFileSync(journal('foreign',dir),fs.readFileSync(journal('same')));
  fs.writeFileSync(journal('invalid',dir),'broken');
  if (process.platform !== 'win32') fs.symlinkSync(journal('same'),journal('same',dir));
  fs.truncateSync(journal('invalid',dir),3*1024*1024);
  const part = await inbox.read(dir);
  assert.deepEqual(part.runs.map(r=>r.runId),['valid']);
  assert.equal(part.issues.length,2);
  assert.doesNotMatch(JSON.stringify(part),/PRIVATE-|report\.md/);
}

async function testScaleAndSnapshots() {
  const dir = path.join(tmp,'many');
  fs.mkdirSync(dir);
  const goal = goals.createGoal(dir,{title:'批量检查',criteria:['覆盖全部任务']});
  for (let group=0; group<4; group++) goals.createTaskBatch(dir,goal.id,
    Array.from({length:25},(_,i)=>({key:String(i),title:'核对交付记录 '+(group*25+i)})));
  const hundred = projectInbox(project,await inbox.read(dir),initial);
  assert.equal(new Set(hundred.rows.map(row=>row.key)).size,100);
  assert.ok(hundred.rows.every(row=>row.category==='normal'));
  const valid = {version:1,capturedAt:ago(5),tasks:[
    {project:'外部',title:'测试',state:'decision',next:'检查',root,runId:'same',command:'PRIVATE-CMD'},
    {project:'外部',title:'完成',state:'done',outcome:'已导出',evidence:['结果摘要']},
  ]};
  const [source] = parseInboxSnapshot(JSON.stringify(valid));
  assert.equal(source.rows.length,2);
  assert.equal(source.rows[0].category,'decision');
  assert.match(handoff(source.rows[0]).text,/快照没有附证据/);
  assert.equal(source.interventions,null);
  assert.equal(source.project.root,undefined);
  assert.doesNotMatch(JSON.stringify(source),/PRIVATE-|same/);
  for (const bad of [null,{}, {version:2}, {...valid,tasks:[]}, {...valid,tasks:[{...valid.tasks[0],state:'__proto__'}]},
    {...valid,tasks:new Array(501).fill(valid.tasks[0])}]) assert.throws(()=>parseInboxSnapshot(JSON.stringify(bad)));
}

function testHandoffs() {
  const now = Date.now();
  const rows = ['approval','input','active','inProgress','failed','completed','idle','sleeping','interrupted','unknown']
    .map((state,i)=>({state,id:'thread'+i,group:'a',project:'A',title:'任务 '+i,updatedAt:now - (i===4?25:0)*3600_000,
      evidence:{commands:3,succeeded:2,failed:1,changes:1,files:['out.txt'],answered:false}}));
  const [source] = codexProjects({ok:true,rows,updatedAt:now});
  const items = source.rows;
  const local = {project:{key:'project',root:'/workspace/A',name:'A'},rows:[],interventions:0,group:'a'};
  const grouped = mergeSources([local],[source]);
  assert.equal(grouped.length,1);
  assert.equal(grouped[0].rows[0].project.root,undefined,'merging cannot grant project access to Codex');
  assert.equal(mergeSources([{...local,group:'b'}],[source]).length,2,'same project name is not a match');
  assert.deepEqual(items.map(r=>r.category),['decision','decision','normal','normal','blocked','review','normal','normal','watch','normal']);
  assert.equal(items.filter(r=>matches(r,'running')).length,2);
  assert.equal(managementStats([source],now).overdue,1);
  assert.equal(managementStats([source],now).today,null);
  assert.equal(managementStats([source],now).deliveries,0);
  for (const row of items) {
    const h = handoff(row);
    assert.equal(h.values.length,4);
    assert.ok(h.values.every(s=>s.length));
    assert.match(h.text,/codex:\/\/threads\/thread/);
    assert.doesNotMatch(h.text,/验收通过/);
  }
  assert.match(handoff(items[0]).values[3],/范围和风险/);
  assert.match(handoff(items[5]).values[1],/2 \/ 3/);
}

async function main() {
  await testRuns();
  await testGoals();
  await testFreshnessAndRanking();
  await testBoundaries();
  await testScaleAndSnapshots();
  testHandoffs();
  console.log('TASK INBOX: PASS (read-only IPC, redaction, identity, decisions, attention, metrics, 100 tasks and external snapshots)');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(tmp,{recursive:true,force:true}));
