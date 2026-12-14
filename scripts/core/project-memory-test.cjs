'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const memory = require('../../electron/projectMemory.cjs');
const runs = require('../../electron/runStore.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codenode-run-memory-'));
try {
  const id = 'run-privacy';
  const call = { name: 'read_file', callId: 'c1', kind: 'read', args: { text: 'PRIVATE-INPUT' } };
  const result = { callId: call.callId, ok: true, result: 'PRIVATE-OUTPUT' };
  runs.startRun(root, id, { activitySeq: 1, backend: 'codex', prompt: 'PRIVATE-PROMPT' });
  runs.appendEvent(root, id, 'tool_result', { activitySeq: 2, toolCalls: [result] });
  runs.appendEvent(root, id, 'tool', { activitySeq: 3, toolCalls: [call] });
  runs.appendEvent(root, id, 'tool_result', { activitySeq: 4, toolCalls: [result, { ...result, ok: false }] });
  runs.appendEvent(root, id, 'tool_result', { activitySeq: 6, tools: [{ name: 'execute_shell', ok: true }, { name: 'execute_shell', ok: false }] });
  assert.equal(memory.save(root, id), false);
  runs.finishRun(root, id, 'completed', { activitySeq: 7, state: 'COMPLETED',
    changes: { complete: true, files: [{path: '.env'}, {path: '../other'}, {path: 'a.ts', kind: 'modified'}] },
    taskAcceptance: { status: 'passed', verified: false, checks: [] } });
  assert.equal(memory.save(root, id), true);
  const filename = path.join(root, '.codenode/history/v1', id + '.json');
  assert.doesNotMatch(fs.readFileSync(filename, 'utf8'), /PRIVATE|\.env|other/);
  runs.appendEvent(root, id, 'cost', { total: 100 });
  const summary = memory.read(root, id);
  assert.ok(summary.partial && summary.sourceAvailable);
  assert.equal(summary.acceptance.status, 'unknown');
  assert.deepEqual(summary.calls.map(c => [c.kind, c.status]), [['inspect','conflict'], ['command','passed'], ['command','failed']]);
  assert.deepEqual(summary.files.map(file => file.path), ['a.ts']);
  assert.throws(() => memory.read(root, '../../other'));
  const log = path.join(root, '.codenode/runs', id + '.jsonl');
  fs.writeFileSync(log, 'broken');
  assert.equal(memory.save(root, id), false);
  assert.equal(memory.read(root, id).sourceAvailable, false);
  fs.unlinkSync(log);
  assert.equal(memory.read(root, id).calls.length, 3);
  fs.symlinkSync(filename, path.join(root, '.codenode/history/v1', 'link.json'));
  assert.throws(() => memory.read(root, 'link'));
  console.log('PROJECT MEMORY: PASS (privacy, out-of-order events, duplicate/conflicting results, append, missing source, path isolation)');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
