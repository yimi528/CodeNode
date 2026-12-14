'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const runs = require('../../electron/runStore.cjs');
const memory = require('../../electron/projectMemory.cjs');
const { page } = require('../../electron/executionTimeline.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cn-scale-'));
const id = 'long-turn';
try {
  let seq = 0;
  const add = (type, data) => assert.ok(runs.appendEvent(root,id,type,{...data, activitySeq: ++seq}));
  add('run_start',{backend:'codex'});
  for (let i = 0; i < 1000; i++) {
    add('tool_result',{ toolCalls: [{ name:'read_file', callId:'read'+i, ok:true, args:{path:'src/'+i+'.ts'},result:'untrusted'.repeat(16) }] });
    if (i === 499) {
      add('tool_result',{toolCalls:[{name:'read_file',callId:'bad',ok:false}]});
      add('run_state',{ state:'WAITING_USER' });
      add('backend_approval',{phase:'requested',authorizationId:'unique',question:'SENSITIVE'});
      const active = memory.read(root,id);
      assert.equal(active.calls.at(-1).status,'waiting');
      add('run_state',{state:'RUNNING'});
      add('backend_approval',{phase:'resolved'});
    }
  }
  // One large source record forces rotation past both the failure and the approval.
  add('backend_changes',{padding:'x'.repeat(2060000)});
  add('run_finish',{ state:'COMPLETED' });
  assert.equal(memory.save(root,id),true);
  const record = memory.read(root,id);
  assert.ok(record.partial);
  const all = [];
  let cursor, pages = 0;
  do {
    const batch = page(record,cursor);
    assert.ok(batch.calls.length <= 200);
    pages++;
    all.push(...batch.calls);
    cursor = batch.next;
  } while (cursor);
  assert.equal(all.filter(c=>c.kind==='inspect' && c.status==='passed').length,1000);
  assert.equal(all.filter(c=>c.status==='failed').length,1);
  assert.equal(all.filter(c=>c.kind==='approval' && c.status==='resolved').length,1);
  assert.equal(all[500].status,'failed');
  assert.equal(all.at(-1).path,'src/999.ts');
  assert.doesNotMatch(JSON.stringify(all), /SENSITIVE|untrusted/);
  assert.throws(()=>page(record,{offset:200,digest:'expired'}));
  assert.throws(()=>page(record,{offset:-2}));
  assert.equal(pages,6);
  console.log('EXECUTION SCALE: PASS (1,000 reads + failure + approval, rotation, persisted order, 6 pages, stale cursor rejected)');
} finally {fs.rmSync(root,{recursive:true,force:true});}
