'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path=require('node:path'), os=require('node:os');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'codenode-pipeline-'));
process.env.CODENODE_SOUL_FILE=path.join(root,'soul.md');
const runtime=process.env.CODENODE_PACKAGED_ASAR || path.resolve(__dirname,'../..');
const load=name=>require(path.join(runtime,'electron',name+'.cjs'));
const toolkit=load('tools/toolkit');
const pipeline=load('tools/readPipeline');
const {AgentToolContext}=load('tools/context');
const {installScriptedModel}=require('../lib/scripted-model.cjs');
const {AgentToolResult}=load('tools/result');
const agent=load('agent');
const controller=new AbortController();
const context=new AgentToolContext({projectRoot:root,readOnly:true,ragConfig:{enabled:true,embedProvider:'none',vectorStore:'memory'},signal:controller.signal});
const makeRegistry=denies=>{
  const r=toolkit.buildDefaultRegistryWithConfig({projectRoot:root});
  pipeline.register(r);
  toolkit.registerDiscoverTool(r);
  toolkit.filterByConfig(r,{toolsDeny:denies});
  return r;
};
const r=makeRegistry([]);
const activity=[];
const budget={reserve:n=>n<=6,start:step=>activity.push(step.id),finish:()=>{}};
const run=(input,registry=r)=>registry.execute('run_read_pipeline',input,context,{pipelineBudget:budget});
const first={id:'all',op:'read',tool:'find_references',args:{symbol:'loadRoot',path:'store.ts'}};
const flow={
  steps:[first,
    {id:'ui',op:'filter',from:'all',field:'extension',match:'eq',value:'.tsx'},
    {id:'unique',op:'distinct',from:'ui',fields:['path']},
    {id:'counts',op:'count_by',from:'unique',field:'directory'},
    {id:'sorted',op:'sort',from:'counts',field:'count',order:'desc'},
    {id:'report',op:'limit',from:'sorted',take:10}], output:'report',
};
async function main(){
  fs.writeFileSync(path.join(root,'store.ts'),'export function loadRoot(){}');
  for(const dir of ['ui','pages'])fs.mkdirSync(path.join(root,dir));
  for(const name of ['ui/Home.tsx','ui/Detail.tsx','pages/Editor.tsx','pages/Other.ts'])
    fs.writeFileSync(path.join(root,name),"import {loadRoot} from '../store';\nloadRoot(); loadRoot(); // DO_NOT_RETURN_INTERMEDIATE_SOURCE");
  const profiles=toolkit.profiles;
  assert.ok(profiles.resolveToolProfiles({prompt:'按目录统计符号引用'}).profiles.includes('pipeline'));
  r.setExposure(profiles.namesForProfiles(['core','code'],r.registeredExecutorNames()));
  assert.ok(!r.isExposed('run_read_pipeline'));
  assert.ok((await r.execute('discover_tools',{query:'run_read_pipeline'},context)).ok);
  assert.ok(r.isExposed('run_read_pipeline'));
  const examples=load('tools/toolExamples');
  const full=makeRegistry([]);
  new (load('subagents').SubagentManager)({leases:null,agent,toolkit,cfg:{},registry:full,runId:'examples',onDelta:()=>{}}).register(full);
  for (const [name,n] of Object.entries({file_ops:2,terminal:2,delegate:2,symbol_nav:2,workbench_edit:2,update_plan:1,run_read_pipeline:1})) {
    const samples=examples.forTool(full,name);
    assert.equal(samples.length,n,name);
    const guide=await full.execute('discover_tools',{query:name},context);
    assert.match(guide.modelContent,/参数示例/);
    assert.ok(guide.modelContent.includes(JSON.stringify(samples[0])));
  }
  const restricted=makeRegistry(['file_ops.edit','workbench_edit.create','find_references']);
  assert.deepEqual(examples.forTool(restricted,'file_ops').map(x=>x.kind),['read']);
  assert.ok(!examples.forTool(restricted,'workbench_edit').some(x=>x.kind==='edit'));
  assert.equal(examples.forTool(restricted,'run_read_pipeline').length,0);
  const success=await run(flow);
  assert.ok(success.ok,success.text);
  assert.deepEqual(success.data.rows,[{directory:'ui',count:2},{directory:'pages',count:1}]);
  assert.equal(success.data.steps[0].approximate,true);
  assert.doesNotMatch(success.modelContent,/DO_NOT_RETURN|Home\.tsx/);
  const files={id:'files',op:'read',tool:'find_files',args:{pattern:'**/*.tsx'}};
  const more={steps:[files,{...files,id:'more',args:{pattern:'**/*.ts'}},
    {id:'both',op:'union',from:'files',with:'more'},
    {id:'result',op:'project',from:'both',fields:['path']}],output:'result'};
  const merged=await run(more);
  assert.ok(merged.ok,merged.text);
  assert.ok(merged.data.rows.length>=4);
  assert.ok(merged.data.rows.every(row=>Object.keys(row).join(',')==='path'));
  const paged=await run({steps:[{...first,args:{symbol:'loadRoot',maxResults:1}}],output:'all'});
  assert.ok(paged.data.partial && paged.data.steps[0].nextOffset);
  const search=await run({steps:[{id:'hits',op:'read',tool:'search_files',args:{pattern:'DO_NOT_RETURN'}}],output:'hits'});
  assert.ok(search.ok && search.data.rows.length>0,search.text);
  assert.doesNotMatch(search.modelContent,/DO_NOT_RETURN/);
  const previous=activity.length;
  for (const step of [
    {id:'loop',op:'limit',from:'loop',take:10},
    {id:'inject',op:'project',from:'all',fields:['__proto__']},
    {id:'invalid',op:'filter',from:'all',field:'count',match:'eq',value:0},
    {id:'script',op:'eval',code:'arbitrary'},
    {id:'run',op:'read',tool:'execute_shell',args:{command:'pwd'}},
    {id:'nest',op:'read',tool:'run_read_pipeline',args:{}},
    {id:'unsafe',op:'read',tool:'search_files',args:{pattern:'a',path:'../outside'}},
    {id:'write',op:'read',tool:'write_file',args:{}},
    {...first,id:'all'},
  ]) assert.equal((await run({steps:[first,step],output:'all'})).ok,false,step.id);
  assert.equal((await run(flow,makeRegistry(['find_references']))).ok,false);
  assert.equal((await run(flow,makeRegistry(['symbol_nav.references']))).ok,false);
  assert.equal(activity.length,previous,'no nested reads before preflight completes');
  const partial=await run({steps:[files,{...first,args:{symbol:'missing',path:'no-such.ts'}}],output:'files'});
  assert.equal(partial.kind,'partial',partial.text);
  assert.ok(partial.data.rows.length && partial.data.steps[1].error);
  assert.equal((await r.execute('run_read_pipeline',flow,context,{pipelineBudget:{reserve:()=>false}})).ok,false);
  const original=r.tools.get('find_files').executor;
  let active=0,peak=0;
  r.tools.get('find_files').executor=async()=>{
    peak=Math.max(++active,peak);await new Promise(resolve=>setTimeout(resolve,14));active--;
    return AgentToolResult.ok('ok',{files:['ui/Home.tsx'],count:1,offset:0});
  };
  const parallel=await run({steps:Array.from({length:6},(_,i)=>({...files,id:'list'+i})),output:'list0'});
  assert.equal(parallel.ok,true);
  assert.equal(peak,2);
  r.tools.get('find_files').executor=original;
  async function chat(limit){
    const calls=[];
    const stub=installScriptedModel([{toolCalls:[{name:'run_read_pipeline',args:more}]},{content:'完成'}],{loopLast:true});
    try {
      const res=await agent.runAgentChat({
        cfg:{apiBase:'http://scripted.local/v1',apiKey:'',model:'scripted-model',maxTokens:1024,
          reliability:{maxAttempts:1},limits:{maxTotalTokens:100000,maxTotalToolCalls:limit,maxToolIterations:3},
          compression:{enabled:false},rag:{enabled:false},tools:{toolsParallel:true}},
        messages:[{role:'user',content:'统计文件'}],tools:{registry:r,context},soulEvolution:false,
        onActivity:item=>calls.push(item),signal:controller.signal,timeoutMs:15000,
      });
      return {calls,result:res.toolCalls[0]};
    }finally{stub.restore();}
  }
  const rejected=await chat(2);
  assert.equal(rejected.result.ok,false);
  assert.equal(rejected.calls.length,1);
  const accepted=await chat(3);
  assert.ok(accepted.result.ok,accepted.result.result);
  assert.deepEqual(accepted.calls.filter(c=>c.ok==null).map(c=>c.ordinal),[1,2,3]);
  assert.equal(accepted.calls.filter(c=>c.ok===true).length,2);
  const paused = makeRegistry([]);
  let began=0;
  paused.tools.get('find_files').executor=async ctx=>{
    began++;
    await new Promise(resolve=>ctx.signal().addEventListener('abort',resolve,{once:true}));
    return AgentToolResult.error('cancelled');
  };
  const inProgress=run({steps:Array.from({length:6},(_,i)=>({...files,id:'q'+i})),output:'q0'},paused);
  await new Promise(resolve=>setTimeout(resolve,20));
  controller.abort();
  const stopped=await inProgress;
  assert.equal(stopped.ok,false);
  assert.equal(stopped.data.code,'CANCELLED');
  assert.equal(began,2,'cancellation must prevent queued reads');
  assert.equal((await run(flow)).ok,false);
  console.log('READ PIPELINE: PASS (real symbol references → TSX → directory counts, output projection, partial failure, ACL, budget, cancel, concurrency)');
}
async function runTest() {
  try { await main(); }
  finally {
    load('rag/index').clearIndexCache();
    fs.rmSync(root,{recursive:true,force:true});
  }
}
module.exports={runTest};
if(require.main===module) runTest().catch(error=>{console.error(error);process.exitCode=1;});
