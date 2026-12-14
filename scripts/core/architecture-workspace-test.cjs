'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const service=require('../../electron/architectureService.cjs');
const recent=require('../../electron/recentProjects.cjs');
const workflow=require('../../electron/workflowState.cjs');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'arch-workspace-'));
const client=path.join(tmp,'client'),server=path.join(tmp,'server'),profile=path.join(tmp,'profile');
function write(root,file,text){fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});fs.writeFileSync(path.join(root,file),text);}
async function main(){
  write(client,'pages/login.ts',"import { login } from '../services/auth';\nlogin();");
  write(client,'services/auth.ts',"export const login = () => fetch(process.env.AUTH_URL + '/login');\nfetch('/unknown');");
  write(client,'.env','AUTH_URL=http://localhost:5432\nSECRET=not-for-the-index');
  write(server,'api/login.js',"const express = require('express');\nconst app = express();\napp.get('/login', () => {});\napp.listen(5432);");
  write(client,'pythonpkg/app.py', 'from .helpers import login\n');
  write(client,'pythonpkg/helpers.py', 'def login(): pass\n');
  write(client,'go.mod','module demo/client\nreplace demo/server => ../server\n');
  write(server,'go.mod','module demo/server\n');
  write(server,'shared/model.go','package shared\n');
  write(client,'cmd/main.go','package main\nimport (\n "demo/server/shared"\n)\n');
  recent.remember(profile,{root:server});
  const graph={nodes:[{id:'one',type:'task',data:{label:'one'}}],edges:[]};
  const result=await workflow.execute(client,'demo',{graph,nodeId:'one',expectedRevision:0},{
    confirm:async()=>true,run:async()=>({ok:true,output:'done'}),
    captureArchitecture:async()=>(await service.scan(client,profile)).indexId
  });
  assert.ok(result.executionOk);
  const history=workflow.dispatch(client,'demo',{graph,action:'read',inspectTimeline:true});
  const id=history.stageTimeline[0].evidence.indexId;
  assert.match(id,/^[0-9a-f]{64}$/);
  const initial=await service.inspect(client,profile,id);
  const links=initial.workspace.links;
  assert.ok(links.some(e=>e.from==='module:pages'&&e.to==='module:services'));
  assert.ok(links.some(e=>e.kind==='import'&&e.from==='module:cmd'&&e.to==='project:'+server));
  if (require('node:child_process').spawnSync('python3',['--version']).status===0)
    assert.ok(links.some(e=>e.relations.some(r=>r.detail==='.helpers import login')));
  const http=links.find(e=>e.kind==='http');
  assert.equal(http.to,'project:'+server);
  const env=http.relations[0].evidence.find(s=>s.file==='.env');
  assert.equal((await service.inspect(client,profile,id,env.digest)).text,'AUTH_URL=http://localhost:5432\n');
  const unresolved=links.find(e=>e.kind==='unresolved');
  const key=unresolved.relations[0].bindingKey;
  service.bind(client,profile,key,server);
  const manual=await service.scan(client,profile);
  assert.ok(manual.workspace.links.some(e=>e.kind==='manual'&&e.to==='project:'+server));
  write(server,'api/login.js',"// route removed");
  const now=await service.scan(client,profile);
  assert.notEqual(now.indexId,id);
  assert.ok(!now.workspace.links.some(e=>e.kind==='http'));
  const endpoint=http.relations[0].evidence.at(-1);
  assert.match((await service.inspect(client,profile,id,endpoint.digest)).text,/app.get\('\/login'/);
  assert.ok((await service.inspect(client,profile,id)).workspace.links.some(e=>e.kind==='http'));
  const sameLocal=await service.compare(client,profile,id,now.indexId);
  assert.equal(sameLocal.count,0,'cross-project changes are not local links');
  const previous=now.indexId;
  write(client,'pages/login.ts','export const login = true;');
  const after=await service.scan(client,profile);
  const delta=await service.compare(client,profile,previous,after.indexId);
  assert.ok(delta.rows.some(r=>r.from==='pages'&&r.to==='services'&&r.change==='removed'));
  const reversed=await service.compare(client,profile,after.indexId,previous);
  assert.ok(reversed.rows.some(r=>r.from==='pages'&&r.to==='services'&&r.change==='added'));
  const versions=await service.versions(client,profile);
  assert.ok(versions.rows.find(v=>v.id===previous));
  await assert.rejects(service.compare(client,profile,id,id));
  await assert.rejects(service.compare(client,profile,id,'0'.repeat(64)));
  await assert.rejects(service.compare(server,profile,previous,after.indexId));
  assert.ok(!JSON.stringify(delta).includes('SECRET'));
  console.log('PASS background scan, non-Git modules, environment and route evidence, manual binding, stage snapshot and historical source');
}
main().finally(()=>fs.rmSync(tmp,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1;});
