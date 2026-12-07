'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { indexRepository } = require('../../electron/architectureIndex.cjs');

const project = path.join(__dirname, '../..');
const renderer = 'src/components/StageReplayWorkspace.tsx';
const preload = 'electron/preload.cjs';
const main = 'electron/ipc/project.cjs';
const caller = 'file:' + renderer;
const bridge = 'bridge:codenode.workflowState';
const channel = 'channel:project:workflow-state';
const handler = 'handler:' + main + '#project:workflow-state';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'architecture-index-'));
function checkChain(graph, root) {
  for (const [from, to, kind, file, marker] of [
    [caller, bridge, 'calls', renderer, 'window.codenode.workflowState'],
    [bridge, channel, 'invokes', preload, "ipcRenderer.invoke('project:workflow-state'"],
    [channel, handler, 'handled-by', main, "ipcMain.handle('project:workflow-state'"],
  ]) {
    const link = graph.edges.find(edge => edge.from === from && edge.to === to && edge.kind === kind);
    assert.ok(link, from + ' → ' + to);
    const [site] = link.evidence;
    assert.equal(site.file, file);
    const line = fs.readFileSync(path.join(root, file), 'utf8').split('\n')[site.line - 1];
    assert.ok(line.slice(site.column - 1).startsWith(marker));
  }
}
try {
  checkChain(indexRepository(project, path.join(tmp, 'real-cache')), project);
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  for (const file of [renderer, preload, main, 'src/global.d.ts']) {
    const out = path.join(repo, file);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.copyFileSync(path.join(project, file), out);
  }
  const git = (...args) => execFileSync('git', ['-C', repo, ...args]);
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture');
  const cache = path.join(tmp, 'cache');
  const scan = () => indexRepository(repo, cache);
  const full = scan();
  checkChain(full, repo);
  const cached = path.join(cache, full.indexId + '.json');
  const before = fs.statSync(cached).mtimeMs;
  assert.deepEqual(scan(), full);
  assert.equal(fs.statSync(cached).mtimeMs, before);
  assert.deepEqual(indexRepository(repo, path.join(tmp, 'cold-cache')), full);
  const mainPath = path.join(repo, main);
  const original = fs.readFileSync(mainPath, 'utf8');
  fs.writeFileSync(mainPath, original.replace("ipcMain.handle('project:workflow-state'", "ipcMain.handle('other:state'"));
  const broken = scan();
  assert.notEqual(broken.indexId, full.indexId);
  assert.ok(broken.edges.some(edge => edge.from === bridge && edge.to === channel));
  assert.ok(broken.issues.some(issue => issue.at === channel && issue.reason === 'missing-handler'));
  assert.ok(!broken.edges.some(edge => edge.from === channel));
  fs.writeFileSync(mainPath, original);
  assert.equal(scan().indexId, full.indexId);
  fs.unlinkSync(path.join(repo, preload));
  const missing = scan();
  assert.ok(missing.issues.some(issue => issue.at === caller && issue.expected === 'codenode.workflowState' && issue.reason === 'missing-bridge'));
  assert.ok(!missing.nodes.some(node => node.id === bridge));
  assert.deepEqual(JSON.parse(fs.readFileSync(cached, 'utf8')), full);
  console.log('PASS real IPC evidence, stable rebuild, cache reuse, dirty handler and missing preload with declaration intact');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
