// Static IPC evidence for CodeNode's renderer, preload and main-process source layout.
'use strict';

const ts = require('@typescript/typescript6');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { atomicWriteFile } = require('./atomicFile.cjs');

const schemaVersion = 2;
const hash = data => createHash('sha256').update(data).digest('hex');
const literal = node => node && ts.isStringLiteralLike(node) ? node.text : undefined;
const named = (node, name) => node && ts.isIdentifier(node) && node.text === name;
function member(node, owner, method) {
  return ts.isPropertyAccessExpression(node) && named(node.expression, owner) && node.name.text === method;
}

function buildGraph(files) {
  const nodes = new Map(), edges = new Map(), issues = [];
  const calls = [], bridges = new Map(), handlers = new Map();
  function addNode(id, kind, label) {
    nodes.set(id, { id, kind, label });
    return id;
  }
  function edge(from, to, kind, evidence) {
    const key = JSON.stringify([from, to, kind]);
    if (!edges.has(key)) edges.set(key, { from, to, kind, evidence: [] });
    edges.get(key).evidence.push(evidence);
  }
  function record(map, key, value) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  }
  for (const { file, text } of files) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    function at(node) {
      const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
      return { file, line: line + 1, column: character + 1 };
    }
    function visit(node) {
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        if (file.startsWith('src/') && ts.isPropertyAccessExpression(expr) &&
            ts.isPropertyAccessExpression(expr.expression) && named(expr.expression.expression, 'window')) {
          const key = expr.expression.name.text;
          calls.push({ file, key, method: expr.name.text, site: at(expr) });
        }
        if (file === 'electron/preload.cjs' && member(expr, 'contextBridge', 'exposeInMainWorld')) {
          const [name, object] = node.arguments;
          const key = literal(name);
          if (key && object && ts.isObjectLiteralExpression(object)) {
            for (const prop of object.properties) {
              if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) continue;
              const fn = prop.initializer;
              const body = ts.isArrowFunction(fn) ? fn.body : undefined;
              const invoke = body && ts.isCallExpression(body) && member(body.expression, 'ipcRenderer', 'invoke') ? body : null;
              record(bridges, key + '.' + prop.name.text, {
                key, site: at(prop.name), channel: invoke && literal(invoke.arguments[0]), invoke: invoke && at(invoke),
              });
            }
          }
        }
        if (file.startsWith('electron/') && member(expr, 'ipcMain', 'handle')) {
          const channel = literal(node.arguments[0]);
          if (channel && node.arguments[1]) record(handlers, channel, at(node));
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  // Keep the known namespace even if the entire exposure has been removed.
  const namespaces = new Set(['codenode']);
  for (const definitions of bridges.values()) namespaces.add(definitions[0].key);
  for (const { file, key, method, site } of calls) {
    if (!namespaces.has(key)) continue;
    const caller = addNode('file:' + file, 'renderer', file);
    const name = key + '.' + method;
    const definitions = bridges.get(name) || [];
    if (definitions.length !== 1) {
      issues.push({ at: caller, expected: name, reason: definitions.length ? 'ambiguous-bridge' : 'missing-bridge', evidence: site });
      continue;
    }
    edge(caller, addNode('bridge:' + name, 'bridge', name), 'calls', site);
  }
  for (const [name, definitions] of bridges) {
    const bridge = 'bridge:' + name;
    if (!nodes.has(bridge)) continue;
    const [{ channel, site, invoke }] = definitions;
    nodes.get(bridge).evidence = site;
    if (!channel) {
      issues.push({ at: bridge, reason: 'no-literal-invoke', evidence: site });
      continue;
    }
    const ipc = addNode('channel:' + channel, 'channel', channel);
    edge(bridge, ipc, 'invokes', invoke);
  }
  for (const node of nodes.values()) {
    if (node.kind !== 'channel') continue;
    const targets = handlers.get(node.label) || [];
    if (targets.length !== 1) {
      issues.push({ at: node.id, reason: targets.length ? 'ambiguous-handler' : 'missing-handler', candidates: targets });
      continue;
    }
    const [site] = targets;
    const handler = addNode('handler:' + site.file + '#' + node.label, 'handler', node.label);
    nodes.get(handler).evidence = site;
    edge(node.id, handler, 'handled-by', site);
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()], issues };
}

// Module-level projection for the first drill-down. Keep counts and evidence together.
function replayChain(graph, files) {
  const caller = 'file:src/components/StageReplayWorkspace.tsx';
  const method = 'codenode.workflowState';
  const bridge = 'bridge:' + method;
  const call = graph.edges.find(edge => edge.from === caller && edge.to === bridge);
  const bridgeIssue = graph.issues.find(issue => issue.at === caller && issue.expected === method);
  if (!call && !bridgeIssue) return null;
  const invoke = graph.edges.find(edge => edge.from === bridge);
  const handler = invoke && graph.edges.find(edge => edge.from === invoke.to);
  const issue = bridgeIssue || graph.issues.find(item => item.at === bridge || (invoke && item.at === invoke.to));
  const sourceByFile = new Map(files.map(file => [file.file, file]));
  const sections = [call?.evidence || [bridgeIssue.evidence], invoke?.evidence ||
    graph.nodes.filter(node => node.id === bridge && node.evidence).map(node => node.evidence), handler?.evidence || []];
  return {
    issue: issue?.reason || null,
    stop: issue ? (bridgeIssue ? 1 : invoke ? 2 : 1) : null,
    channel: invoke?.to.slice('channel:'.length) || null,
    relationCount: [call, invoke, handler].filter(Boolean).length,
    sections: sections.map(sites => sites.map(site => ({ ...site, digest: sourceByFile.get(site.file).digest }))),
  };
}

const { captureProjects, analyzeProjects, moduleName } = require('./architectureWorkspace.cjs');
function indexRepository(root, cacheDir = path.join(root, '.cache', 'architecture'), verify = false, peers = [], bindings = {}) {
  const capture = () => captureProjects(root, peers);
  const fingerprint = projects => projects.map(p => [p.root, p.commit, p.directories, p.files.map(f => [f.file,f.digest])]);
  const projects = capture();
  if (!projects.length || projects[0].root !== root) throw new Error('工程目录不存在');
  const { commit, files } = projects[0];
  const sources = files.map(f => [f.file,f.digest]);
  const version = JSON.stringify([schemaVersion, ts.version, fingerprint(projects), bindings]);
  const indexId = hash(version);
  const filename = path.join(cacheDir, indexId + '.json');
  let index;
  if (fs.existsSync(filename)) {
    index = JSON.parse(fs.readFileSync(filename, 'utf8'));
  } else {
    const graph = buildGraph(files.filter(f => /^(src|electron)\//.test(f.file) && /\.[cm]?[jt]sx?$/.test(f.file)));
    const workspace = analyzeProjects(projects, bindings);
    const replay = replayChain(graph, files);
    if (replay) {
      const evidence = replay.sections.flat();
      const from = 'module:' + moduleName(evidence[0].file);
      const to = replay.issue ? 'ipc-gap:' + replay.issue : 'module:' + moduleName(evidence.at(-1).file);
      if (replay.issue) workspace.modules.push({id:to,kind:'unresolved',name:replay.issue,files:[]});
      workspace.links.push({id:'ipc:workflowState',from,to,kind:replay.issue?'ipc-gap':'ipc',
        relations:[{detail:replay.channel || 'codenode.workflowState', evidence}]});
    }
    // Retain only files referenced by this view, deduplicated across versions.
    const retained = new Set(replay?.sections.flat().map(site => site.digest));
    for (const node of workspace.modules) for (const site of node.files) retained.add(site.digest);
    for (const edge of workspace.links) for (const rel of edge.relations) for (const site of rel.evidence) retained.add(site.digest);
    for (const file of projects.flatMap(p => p.files)) {
      if (!retained.has(file.digest)) continue;
      const blob = path.join(cacheDir, 'sources', file.digest);
      if (!fs.existsSync(blob)) atomicWriteFile(blob, file.text);
    }
    index = { schemaVersion, indexId, commit, sources, replay, workspace, ...graph };
    atomicWriteFile(filename, JSON.stringify(index));
  }
  if (verify) {
    if (version !== JSON.stringify([schemaVersion, ts.version, fingerprint(capture()), bindings])) {
      throw new Error('扫描期间源码发生变化，请重新生成');
    }
  }
  return index;
}

module.exports = { indexRepository };

const { isMainThread, workerData, parentPort } = require('node:worker_threads');
if (!isMainThread && parentPort && workerData?.architecture) {
  try {
    const { indexId, commit, replay, workspace } = indexRepository(workerData.root, workerData.cacheDir, true, workerData.peers, workerData.bindings);
    parentPort.postMessage(workerData.referenceOnly ? { ok:true,indexId } : { ok: true, indexId, commit, replay, workspace });
  } catch (error) {
    parentPort.postMessage({ ok: false, error: String(error.message) });
  }
} else if (require.main === module) {
  const index = indexRepository(path.resolve(process.argv[2] || '.'));
  process.stdout.write(JSON.stringify(index, null, 2) + '\n');
}
