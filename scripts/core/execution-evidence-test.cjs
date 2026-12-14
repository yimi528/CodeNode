'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { createHash } = require('node:crypto');
const memory = require('../../electron/projectMemory.cjs');
const { inspect, decisionRefs } = require('../../electron/executionEvidence.cjs');
const store = require('../../electron/goalStore.cjs');
const runs = require('../../electron/runStore.cjs');

async function test(root) {
  const goal = store.createGoal(root, { title: '画布', criteria: ['可回看'] });
  const task = store.createTask(root, goal.id, { title: '核对记录' });
  const decision = store.addDecision(root, goal.id, { question: '保留手工编排吗？', options: ['保留', '改为可选'], taskIds: [task.id] });
  store.resolveDecision(root, decision.id, '保留', 'DECISION_TEXT_PRIVATE');
  store.addDecision(root, goal.id, { question: '待确认', options: ['待定'] });
  const context = store.contextForRole(root, goal.id, task.id, 'implement');
  const refs = decisionRefs(context);
  assert.deepEqual(refs, [{ id: decision.id, revision: 2 }]);
  const id = 'run-1';
  const sha = createHash('sha256').update('first').digest('hex');
  const source = path.join(root, 'index.ts');
  fs.writeFileSync(source, 'first');
  const start = { goalId: goal.id, goalTaskId: task.id, backend: 'codex', activitySeq: 1,
    decisionRefs: refs, prompt: 'PROMPT_PRIVATE' };
  const checks = { verified: true, status: 'passed', checks: [{ kind: 'test', status: 'passed', output: 'OUTPUT_PRIVATE', exitCode: 0 }] };
  const changes = { complete: true, files: [{ path: 'index.ts', after: sha, kind: 'modified' }, { path: 'gone.ts', kind: 'deleted' }] };
  runs.startRun(root, id, start);
  runs.appendEvent(root, id, 'file_change', { activitySeq: 2, fileChange: { path: 'undone.ts' } });
  runs.finishRun(root, id, 'completed', { activitySeq: 3, state: 'COMPLETED', changes, codeVerification: checks,
    taskAcceptance: { status: 'unconfigured', verified: false } });
  assert.ok(memory.save(root, id));
  assert.ok(memory.save(root, id));
  const saved = path.join(root, '.codenode/history/v1', id + '.json');
  const original = fs.readFileSync(saved, 'utf8');
  assert.doesNotMatch(original, /PRIVATE|undone.ts/);
  const get = () => inspect(root, memory.read(root, id));
  let result = await get();
  assert.deepEqual(result.files.map(f => f.current), ['matched', 'matched']);
  assert.equal(result.decisions[0].currentRevision, 2);
  assert.equal(result.acceptance.status, 'unconfigured');

  fs.writeFileSync(source, 'second');
  fs.writeFileSync(path.join(root, 'gone.ts'), 'recreated');
  store.resolveDecision(root, decision.id, '改为可选');
  result = await get();
  assert.deepEqual(result.files.map(f => f.current), ['changed', 'changed']);
  assert.deepEqual(result.decisions, [{ id: decision.id, revision: 2, currentRevision: 3 }]);
  assert.equal(result.verification.status, 'passed', 'history is immutable');
  fs.unlinkSync(source);
  fs.symlinkSync('gone.ts', source);
  assert.equal((await get()).files[0].current, 'unknown');
  runs.appendEvent(root, id, 'rollback_applied', { applied: [] });
  assert.equal((await get()).rolledBack, false);
  runs.appendEvent(root, id, 'rollback_applied', { applied: [{ path: 'index.ts' }] });
  assert.equal((await get()).rolledBack, true);
  fs.writeFileSync(path.join(root, '.codenode/runs', id + '.jsonl'), '{');
  result = await get();
  assert.equal(result.sourceAvailable, false);
  assert.equal(result.decisions[0].revision, 2);
  assert.equal(fs.readFileSync(saved, 'utf8'), original);

  const legacy = 'legacy';
  runs.startRun(root, legacy, { backend: 'builtin' });
  runs.appendEvent(root, legacy, 'file_change', { fileChange: { path: 'gone.ts' } });
  runs.finishRun(root, legacy, 'completed', { state: 'COMPLETED', codeVerification: { ...checks, sourceVersions: { 'gone.ts': sha } } });
  const old = await inspect(root, memory.read(root, legacy));
  assert.equal(old.partial, true);
  assert.equal(old.files[0].current, 'changed');
  assert.throws(() => memory.read(root, '../escape'));
  console.log('EXECUTION EVIDENCE: PASS (resolved decision versions, net changes, drift, deletion, links, rollback, rotation, legacy)');
}

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codenode-evidence-')));
test(root).finally(() => fs.rmSync(root, { recursive: true, force: true })).catch(error => { console.error(error); process.exitCode = 1; });
