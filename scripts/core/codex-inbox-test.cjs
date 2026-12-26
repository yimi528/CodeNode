'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {EventEmitter} = require('node:events');
const {PassThrough} = require('node:stream');
const {randomUUID} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const {query} = require('../../electron/codexCatalog.cjs');
const {projectCatalog,createHandler} = require('../../electron/codexInbox.cjs');
const home = fs.mkdtempSync(path.join(os.tmpdir(),'cn-codex-test-'));
const id = randomUUID(), second = randomUUID(), other = randomUUID();
const segment = randomUUID();
const thread = {id,cwd:path.join(home,'project'),title:'验收报告',status:'notLoaded',flags:[],updatedAt:1000};
const input = {home,threads:[thread,{...thread,id:second}],limited:false};
const file = path.join(home,'thread_history_1.sqlite');

async function protocol() {
  const child = Object.assign(new EventEmitter(), {stdin:new PassThrough(),stdout:new PassThrough(),exitCode:0});
  const requests = [];
  child.stdin.on('data',bytes=>{
    const r = JSON.parse(bytes.toString());
    requests.push(r);
    if (r.id === 1) child.stdout.write('{"id":1,"result":{}}\n');
    if (r.id === 2) {
      const base = {id,source:'vscode',name:'工作记录 password=PRIVATE-KEY',preview:'PRIVATE-PROMPT',cwd:thread.cwd,updatedAt:17,status:{type:'active',activeFlags:['waitingOnUserInput']}};
      const rows = [base, base, {...base,id:'bad://id'}, {...base,id:other,source:'exec'},
        {...base,id:other,ephemeral:true},{...base,id:other,archived:true},{...base,id:other,parentThreadId:id}];
      child.stdout.write('{"method":"thread/status/changed","params":{}}\n');
      const answer = JSON.stringify({id:2,result:{data:rows,nextCursor:'not-trusted'}});
      child.stdout.write(answer.slice(0,34)); child.stdout.write(answer.slice(34) + '\n');
    }
  });
  const result = await query(child,undefined,undefined);
  assert.deepEqual(requests.map(r=>r.method),['initialize','initialized','thread/list']);
  assert.equal(requests[2].params.currentAccountOnly,true);
  assert.equal(requests[2].params.useStateDbOnly,true);
  assert.equal(requests[2].params.archived,false);
  assert.equal(result.limited,true);
  assert.equal(result.threads.length,1);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|preview/);
  const partial = await projectCatalog({home,...result});
  assert.equal(partial.rows[0].state,'input');
  assert.equal(partial.missing,1);
  assert.ok(!fs.existsSync(file),'no empty index creation');
  const c = new AbortController();
  const waiting = query(Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),exitCode:0}),undefined,c.signal);
  c.abort();
  await assert.rejects(waiting,/已停止读取/);
}

function seed() {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE thread_history_projection_state(thread_id,next_rollout_byte_offset);'+
    'CREATE TABLE thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at,final_agent_item_id);'+
    'CREATE TABLE thread_items(thread_id,turn_id,rollout_ordinal,item_type,created_at_ms,completed_at_ms,item_json);');
  const turn = db.prepare('INSERT INTO thread_turns VALUES (?,?,?,?,?,?,?)');
  turn.run(id,'old',1,'failed',120,130,null);
  turn.run(id,'current',2,'inProgress',200,null,null);
  turn.run(second,'closed',1,'completed',301,302,'final');
  turn.run(segment,'continued',3,'inProgress',400,null,null);
  db.prepare('INSERT INTO thread_history_projection_state VALUES (?,?)').run(segment,1024);
  turn.run(other,'hidden',1,'completed',301,303,'PRIVATE-FOREIGN');
  const item = db.prepare('INSERT INTO thread_items VALUES (?,?,?,?,?,?,?)');
  const insert = (ordinal,kind,data) => item.run(id,'current',ordinal,kind,200000+ordinal,200010+ordinal,JSON.stringify(data));
  insert(0,'reasoning',{text:'PRIVATE-REASONING'});
  insert(1,'agentMessage',{text:'PRIVATE-ANSWER'});
  insert(2,'commandExecution',{status:'completed',exitCode:0,command:'PRIVATE-CMD',aggregatedOutput:'PRIVATE-OUTPUT'});
  insert(3,'commandExecution',{status:'failed',exitCode:1});
  insert(4,'fileChange',{status:'completed',changes:[{path:path.join(thread.cwd,'out.md'),diff:'PRIVATE-PATCH'}]});
  insert(5,'fileChange',{status:'completed',changes:[{path:'../outside.md'}]});
  insert(6,'fileChange',{status:'completed',changes:[{path:'.env'}]});
  insert(7,'agentMessage',{type:'agentMessage',phase:'commentary',text:'已核对输出。[报告](/Users/test/hidden/file.md)\nPRIVATE-SECOND-LINE'});
  insert(8,'agentMessage',{type:'agentMessage',phase:'commentary',moderation:{},text:'PRIVATE-MODERATED'});
  insert(9,'reasoning',{type:'reasoning',phase:'commentary',text:'PRIVATE-REASONING'});
  item.run(second,'closed',10,'agentMessage',302000,302000,JSON.stringify({type:'agentMessage',phase:'final_answer',text:'password=PRIVATE-KEY'}));
  item.run(id,'old',0,'fileChange',120000,125000,JSON.stringify({status:'completed',changes:[{path:'old.md'}]}));
  db.close();
}

async function index() {
  seed();
  const before = fs.readFileSync(file);
  const result = await projectCatalog(input);
  assert.equal(result.missing,0);
  assert.equal(result.rows.length,2);
  const [current, last] = result.rows;
  assert.equal(current.state,'inProgress');
  assert.equal(current.evidence.commands,2);
  assert.equal(current.evidence.failed,1);
  assert.equal(current.evidence.succeeded,1);
  assert.deepEqual(current.evidence.files,['out.md']);
  assert.equal(last.state,'completed');
  assert.equal(last.evidence.answered,true);
  assert.ok(!JSON.stringify(result).includes(home));
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|outside|\.env|old\.md/);
  assert.doesNotMatch(JSON.stringify(result),/已核对输出/);
  const active = await projectCatalog({...input,threads:[{...thread,id:second,status:'active',flags:['waitingOnApproval']}]});
  assert.equal(active.rows[0].state,'approval');
  assert.equal(active.rows[0].evidence,null,'new, unsaved turn must not inherit prior delivery');
  // A continued session can have a different storage ID from its public ID.
  const parent = path.join(home,'sessions','2026','12','25');
  fs.mkdirSync(parent,{recursive:true});
  const rollout = path.join(parent,'rollout-2026-12-25T22-48-11-'+second+'_'+segment+'.jsonl');
  const continued = {...input,threads:[{...thread,id:second,rollout}]};
  const meta = owner => JSON.stringify({timestamp:'2026-12-25T22:48:11Z',ordinal:0,type:'session_meta',
    payload:{account_scoped:true,id:owner}}).padEnd(1024,' ');
  fs.writeFileSync(rollout,meta(second));
  const jumped = (await projectCatalog(continued)).rows[0];
  assert.equal(jumped.state,'inProgress','use the active segment instead of a stale original turn');
  assert.equal(jumped.id,second,'navigation must still target the public thread');
  assert.doesNotMatch(JSON.stringify(jumped),new RegExp(segment));
  fs.writeFileSync(rollout,meta(other));
  assert.equal((await projectCatalog(continued)).rows[0].state,'unknown','reject a segment from another thread');
  fs.writeFileSync(rollout,meta(second)+'extra');
  assert.equal((await projectCatalog(continued)).rows[0].state,'unknown','do not trust a truncated segment index');
  fs.unlinkSync(rollout);
  assert.equal((await projectCatalog(continued)).rows[0].state,'unknown','missing segment must not restore stale state');
  assert.deepEqual(fs.readFileSync(file),before);
  if (process.platform !== 'win32') {
    fs.renameSync(file,file+'.real');
    fs.symlinkSync(file+'.real',file);
    assert.equal((await projectCatalog(input)).rows[0].state,'unknown');
    fs.unlinkSync(file);
    fs.renameSync(file+'.real',file);
  }
}

async function authorization() {
  const calls = [], opened = [];
  const sender = Object.assign(new EventEmitter(),{mainFrame:{url:'app'}});
  const event = {sender,senderFrame:sender.mainFrame};
  let signedIn = true, focused = true, offline = false;
  const handle = createHandler({
    getFocusedWindow:()=>focused ? {webContents:sender} : null, isInternalUrl:url=>url==='app',
    shell:{openExternal:async url=>{opened.push(url);}},
    read:async ({only}={})=>{
      calls.push(only);
      if (offline) throw Error('PRIVATE-ACCOUNT-ERROR');
      return {...input,threads:signedIn ? input.threads.filter(t=>!only || only===t.id) : []};
    },
  });
  assert.equal(await handle(event,'open',id),null);
  assert.equal(await handle(event,'excerpt',id),null);
  assert.equal(await handle({...event,senderFrame:{url:'app'}},'list'),null);
  assert.equal(calls.length,0);
  await Promise.all([handle(event,'list'),handle(event,'list')]);
  assert.equal(calls.length,1,'coalesce concurrent refreshes');
  for (const bad of [other,id+'?prompt=send','../../bad','codex://threads/new','https://example.org',null])
    assert.equal(await handle(event,'open',bad),null);
  focused = false;
  assert.equal(await handle(event,'open',id),null);
  focused = true;
  assert.equal((await handle(event,'open',id)).ok,true);
  assert.deepEqual(opened,['codex://threads/'+id]);
  assert.deepEqual(await handle(event,'excerpt',id),{ok:true,excerpt:'已核对输出。报告'});
  assert.equal((await handle(event,'excerpt',second)).ok,false,'skip sensitive text');
  assert.equal(await handle(event,'excerpt',other),null);
  signedIn = false;
  assert.equal((await handle(event,'excerpt',id)).ok,false);
  assert.equal((await handle(event,'open',id)).ok,false);
  assert.equal(opened.length,1,'account change or archive revokes access');
  offline = true;
  const error = await handle(event,'list');
  assert.equal(error.ok,false);
  assert.doesNotMatch(JSON.stringify(error),/PRIVATE/);
  assert.equal(await handle(event,'open',id),null);
  signedIn = true; offline = false;
  await handle(event,'list'); await handle(event,'disconnect');
  assert.equal(await handle(event,'open',id),null);
  assert.equal(sender.listenerCount('destroyed'),0);
  const stale = handle(event,'list');
  await handle(event,'disconnect');
  assert.equal(await stale,null);
}

(async()=>{
  await protocol(); await index(); await authorization();
  console.log('CODEX INBOX: PASS (account-filtered RPC, bounded evidence, live precedence, unknown state, deep link recheck, disconnect and no writes)');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(home,{recursive:true,force:true}));
