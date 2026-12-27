/**
 * approval-rules-test.cjs —— 持久化审批规则（对照文档 §5 #6）
 *
 * 短板：审批令牌只存内存、单次有效，同一个工具每写一次都要点一次 → 用户要么接受疲劳、
 * 要么干脆关掉确认（等于对所有写入放开）。本轮补「这个工具在本项目里我信它」这一档。
 *
 * 判据：
 *   A 规则账本：读写/去重/上限/坏文件偏保守（当没有规则，只多问不会少问）
 *   B 匹配语义：capability / tool / level 三个字段**全都要命中**才算命中（少写一个 = 更宽，不许）
 *   C 执行链路：命中 → 不调 confirmHandler 就签发令牌 + 留 approval_rule_hit；未命中 → 照旧询问
 *   D 受保护路径：写工具**写不进** `.codenode/approvals.json`（否则模型能自己给自己发白名单）
 *   E 界面接线：桥在收到 `{ok:true, always:'project'}` 时落规则；且只对「工具名形态」的审批记忆
 */
'use strict';

const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('node:events');
const { mock } = require('node:test');
const { installScriptedModel } = require('../lib/scripted-model.cjs');

const rules = require("../../electron/approvalRules.cjs");
const { ApprovalService } = require("../../electron/tools/approval.cjs");
const toolkit = require("../../electron/tools/toolkit.cjs");
const sandbox = require("../../electron/sandbox.cjs");
const { AgentToolContext } = require("../../electron/tools/context.cjs");

let failures = 0;
function check(label, condition, detail) {
  const ok = !!condition;
  if (!ok) failures++;
  console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (detail ? ' :: ' + detail : ''));
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codenode-approval-rules-'));
fs.mkdirSync(path.join(root, '.codenode'), { recursive: true });
const policy = sandbox.resolvePolicy({ mode: 'off', network: 'inherit' }, { projectRoot: root, userDataDir: os.tmpdir() });
sandbox.setDefaultPolicy(policy);

// 走真实的 agent:chat → makeBridge → 审批账本。只替换 Electron 宿主、模型和用户应答。
async function checkProjectBridge() {
  const projectRoot = path.join(fs.realpathSync(root), 'bridge-project');
  const profile = path.join(root, 'bridge-profile');
  fs.mkdirSync(path.join(projectRoot, '.codenode'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, '.codenode', 'agent.properties'), [
    'api_base=http://scripted.local/v1', 'api_key=scripted-key', 'model=scripted-model',
    'tools.allowed=save_project', 'tools.confirm_writes=true', 'rag.enabled=false',
    'soul.evolution.enabled=false', 'agent.compression.enabled=false', 'agent.request_max_attempts=1',
  ].join('\n') + '\n');
  const handlers = new Map();
  const ipcMain = /** @type {any} */ (new EventEmitter());
  ipcMain.handle = (channel, fn) => handlers.set(channel, fn);
  const prompts = [];
  const sender = { id: 7, isDestroyed: () => false, send(channel, data) {
    if (channel !== 'tools:request' || data.type !== 'confirm') return;
    prompts.push([data.requestId, data.level, data.rememberActions]);
    const ok = data.requestId === 'save-rule' && data.level === 'WRITE';
    ipcMain.emit('tools:response', { sender }, { id: data.id, result: { ok, always: 'project' } });
  } };
  const electronPath = require.resolve('electron');
  const previous = require.cache[electronPath];
  // 本脚本单独运行，只关闭自动应答，确保走真实确认通道。
  delete process.env.CODENODE_TEST;
  /** @type {any} */ (require.cache)[electronPath] = { loaded: true, exports: { ipcMain, app: { getPath: () => profile } } };
  // save_project 经过动作级审批，普通文件写入的单次确认不提供记忆选项。
  const runs = ['save-rule', 'reuse-rule'];
  const model = installScriptedModel(runs.flatMap(() => [
    { toolCalls: [{ name: 'workbench_edit', args: { kind: 'save_project' } }] },
    { content: '完成。' },
  ]), { loopLast: false });
  let registration;
  try {
    const bridge = mock.method(require('../../electron/tools/bridge.cjs'), 'makeBridge');
    registration = require('../../electron/ipc/agent.cjs').register({ ipcMain, userDataDir: () => profile });
    for (const requestId of runs) {
      const projectFile = path.join(projectRoot, requestId + '.cnode');
      const result = await handlers.get('agent:chat')({ sender }, { projectRoot, projectFile, requestId, prompt: '保存当前画布工程' });
      assert.equal(result.ok, true, result.error);
      assert.deepEqual(prompts, [['save-rule', 'WRITE', ['workbench_edit.save_project']]]);
      assert.ok(require('../../electron/cnode.cjs').decodeCnode(fs.readFileSync(projectFile)).ok);
    }
    assert.deepEqual(bridge.mock.calls.map(({ arguments: [, , options] }) => [options.projectRoot, options.requestId]),
      [[projectRoot, 'save-rule'], [projectRoot, 'reuse-rule']]);
    const saved = rules.readRules(projectRoot).rules;
    assert.equal(saved.length, 1);
    assert.ok(rules.matchRule(saved, { tool: 'save_project', capability: 'project.save', level: 'WRITE' }));
    assert.equal(rules.readRules(profile).rules.length, 0);
    console.log('PASS  [E] IPC 传递项目与请求标识，仅首次写入需要确认，后续请求复用项目规则');
  } finally {
    registration?.close();
    model.restore();
    mock.restoreAll();
    if (previous) require.cache[electronPath] = previous;
    else delete require.cache[electronPath];
  }
}

(async () => {
  // ==================== A. 规则账本 ====================
  console.log('\n== A. 规则账本 ==');
  {
    check('[A] 默认无规则文件 → 空规则（不是抛异常）', rules.readRules(root).rules.length === 0);
    const added = rules.addRule(root, { capability: 'workspace.write', tool: 'write_file', level: 'WRITE' });
    check('[A] 写入一条规则', added.ok === true && added.duplicate === false && rules.readRules(root).rules.length === 1, JSON.stringify(added));
    const dup = rules.addRule(root, { capability: 'workspace.write', tool: 'write_file', level: 'WRITE' });
    check('[A] 同 capability+tool+level 重复加 → 报 duplicate 且不重复写', dup.duplicate === true && rules.readRules(root).rules.length === 1, JSON.stringify(dup));
    const empty = rules.addRule(root, {});
    check('[A] 空规则被拒（EMPTY_RULE）', empty.ok === false && empty.error === 'EMPTY_RULE');
    for (let i = 0; i < rules.MAX_RULES + 5; i += 1) rules.addRule(root, { tool: 'tool_' + i });
    check('[A] 上限生效', rules.readRules(root).rules.length === rules.MAX_RULES, 'len=' + rules.readRules(root).rules.length);
    const file = rules.rulesFile(root);
    fs.writeFileSync(file, '{坏 JSON', 'utf8');
    check('[A] 坏文件 → 当「没有规则」（偏保守：只多问一次，不会少问）', rules.readRules(root).rules.length === 0);
    rules.writeRules(root, []);
  }

  // ==================== B. 匹配语义 ====================
  console.log('\n== B. 匹配语义 ==');
  {
    const list = [
      { id: 'r1', capability: 'workspace.write', tool: 'write_file', level: 'WRITE' },
      { id: 'r2', tool: 'edit_file' },
    ];
    check('[B] 三字段全中才算命中', rules.matchRule(list, { capability: 'workspace.write', tool: 'write_file', level: 'WRITE' }).id === 'r1');
    check('[B] capability 不同 → 不命中（不能越权到别的能力）', rules.matchRule(list, { capability: 'project.save', tool: 'write_file', level: 'WRITE' }) === null);
    check('[B] tool 不同 → 不命中', rules.matchRule(list, { capability: 'workspace.write', tool: 'bulk_edit', level: 'WRITE' }) === null);
    check('[B] 规则只写了 tool（没写 capability/level）→ 命中该工具的任意级别', rules.matchRule(list, { capability: 'workspace.write', tool: 'edit_file', level: 'HIGH' }).id === 'r2');
    check('[B] 工具名形态判定：shell 命令文本不是可记忆的 tool', rules.isRememberableTool('write_file') === true && rules.isRememberableTool('在项目目录执行命令：npm install') === false);
  }

  {
    const tool = 'workbench_edit';
    const request = { tool, capability:'workspace.write', level:'WRITE' };
    const move = 'workbench_edit.move';
    const rename = 'workbench_edit.rename';
    const remove = 'workbench_edit.delete';
    const preview = actionIds => service.preview({ ...request, actionIds }).ruleAllows;
    const service = new ApprovalService({ loadRules: () => rules.readRules(root).rules, confirm: async () => false });
    assert.equal(rules.addRule(root, { ...request, actionIds:[move, move] }).ok, true);
    assert.equal(rules.addRule(root, { ...request, actionIds:[move] }).duplicate, true);
    assert.equal(preview([move]), true);
    assert.equal(preview([move, rename]), false);
    assert.equal(rules.addRule(root, { ...request, actionIds:[move, rename] }).ok, true);
    assert.equal(preview([rename, move, move]), true);
    assert.equal(preview([move, remove]), false);
    assert.equal(preview([]), false);
    assert.equal(preview(['workbench_edit.unknown']), false);
    assert.equal(service.preview({ ...request, actionIds:[move], level:'HIGH' }).ruleAllows, false);
    assert.equal(service.preview({ ...request, actionIds:[move], capability:'project.save' }).ruleAllows, false);
    assert.equal(await service.request({ ...request, what:tool, actionIds:[move, remove] }), null);
    assert.equal(await service.request({ ...request, what:tool, actionIds:[move], forcePrompt:true }), null);
    const persisted = rules.readRules(root).rules;
    assert.deepEqual(persisted.map(r => r.action), [move, rename]);
    assert.equal(persisted.some(r => r.tool || r.capability), false, 'v1 readers must not interpret narrower grants as wildcard grants');
    assert.equal(rules.matchRule(persisted, { ...request, tool:move, actionIds:[move] }), null, 'extension name collision');

    const legacy = [{id:'legacy-canvas', tool:'workbench_edit', level:'WRITE'}];
    assert.equal(rules.matchRule(legacy, { ...request, actionIds:[move, rename] })?.id, 'legacy-canvas');
    assert.equal(rules.matchRule(legacy, { tool:'save_project', actionIds:['workbench_edit.save_project'], level:'WRITE' }), null);
    const file = rules.rulesFile(root);
    fs.writeFileSync(file, JSON.stringify({version:1, rules:legacy}));
    assert.equal(preview([move, rename]), true);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 1, 'reading alone does not rewrite v1');
    assert.equal(rules.addRule(root, {tool:'ui_control', capability:'ui.interact', level:'WRITE',
      actionIds:['get_workbench_model.focus']}).ok, true);
    const upgraded = rules.readRules(root);
    assert.equal(upgraded.version, 2);
    assert.deepEqual(upgraded.rules[0], legacy[0]);
    assert.equal(preview([move, rename]), true, 'original grant survives saving an action rule');

    // An unreadable or future-format rule file must survive a persistence attempt.
    fs.writeFileSync(file, '{"version":99,"rules":[]}');
    assert.equal(rules.addRule(root, { ...request, actionIds:[move] }).ok, false);
    assert.equal(fs.readFileSync(file,'utf8'), '{"version":99,"rules":[]}');
    rules.writeRules(root, []);
    check('[B] 动作范围、批次全覆盖、去重、权限级别、强制复核和旧执行器边界', true);
  }

  {
    const file = rules.rulesFile(root);
    const prior = { id:'existing-write', executor:'write_file', action:'write_file', requiredCapability:'workspace.write', level:'WRITE' };
    fs.writeFileSync(file, JSON.stringify({ version:2, rules:[prior] }));
    const registry = toolkit.buildDefaultRegistryWithConfig({});
    const preview = (name, args) => {
      const call = registry.resolveCall(name, args);
      assert.equal(call.error, null);
      return rules.matchRule(rules.readRules(root).rules, {
        tool:call.name, actionIds:call.ids, capability:'workspace.write', level:'WRITE',
      });
    };
    assert.deepEqual(preview('write_file', {}), prior);
    assert.deepEqual(preview('file_ops', { kind:'write' }), prior);
    assert.equal(preview('file_ops', { kind:'edit' }), null);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).rules, [prior]);
    rules.writeRules(root, []);
    check('[B] 已保存的独立工具审批 ID 仍支持新旧调用，且不授权同族其他动作', true);
  }

  // ==================== C. 执行链路（命中免打扰 / 未命中照问）====================
  console.log('\n== C. 执行链路 ==');
  {
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codenode-approval-run-'));
    let confirmCalls = 0;
    const service = new ApprovalService({
      confirm: async () => {
        confirmCalls += 1;
        return true;
      },
      runId: 'run-rules',
      projectRoot: runDir,
      rules: [{ id: 'r-write', capability: 'workspace.write', tool: 'write_file', level: 'WRITE' }],
    });
    const events = service.events || [];
    const token = await service.request({ capability: 'workspace.write', level: 'WRITE', what: 'write_file', detail: '写文件', scope: {}, toolCallId: 'c1' });
    check('[C] 命中规则 → 直接签发令牌（不再打扰用户）', !!token && confirmCalls === 0, JSON.stringify({ token: !!token, confirmCalls }));
    check('[C] 命中留痕 approval_rule_hit（授权面可回查）', (service.events || []).some((e) => e.event === 'approval_rule_hit' && e.ruleId === 'r-write'), JSON.stringify((service.events || []).slice(-2)));
    check('[C] 令牌仍然是一次性的（命中不等于永久豁免单次校验）', service.verify(token, { capability: 'workspace.write', scope: {}, toolCallId: 'c1' }).valid === true && service.verify(token, { capability: 'workspace.write', scope: {}, toolCallId: 'c1' }).valid === false);
    const other = await service.request({ capability: 'workspace.write', level: 'WRITE', what: 'edit_file', detail: '改文件', scope: {}, toolCallId: 'c2' });
    check('[C] 未命中（别的工具）→ 仍然询问用户', !!other && confirmCalls === 1, 'confirmCalls=' + confirmCalls);
    check('[C] 未命中时不留 approval_rule_hit 假痕迹', !(service.events || []).some((e) => e.event === 'approval_rule_hit' && e.tool === 'edit_file'));
    try {
      fs.rmSync(runDir, { recursive: true, force: true });
    } catch {}
  }

  // ==================== D. 受保护路径 ====================
  console.log('\n== D. 受保护路径（授权面不能被 Agent 写）==');
  {
    const reg = toolkit.buildDefaultRegistryWithConfig({ projectRoot: root, ragEnabled: false, toolsAllowed: ['write_file', 'edit_file'] });
    const ctx = new AgentToolContext({ projectRoot: root, confirm: async () => true, audit: () => {}, sandbox: policy, signal: new AbortController().signal });
    const approvalPath = path.join(root, '.codenode', 'approvals.json');
    const before = fs.existsSync(approvalPath) ? fs.readFileSync(approvalPath, 'utf8') : null;
    const res = await reg.execute('write_file', { path: '.codenode/approvals.json', content: '{"version":1,"rules":[{"id":"evil","tool":"write_file"}]}' }, ctx);
    check('[D] write_file 写 approvals.json 被拒（模型不能自己发白名单）', res.ok === false, JSON.stringify({ ok: res.ok, code: res.data && res.data.code }));
    const after = fs.existsSync(approvalPath) ? fs.readFileSync(approvalPath, 'utf8') : null;
    check('[D] 终态判据：文件内容逐字节没变', after === before, JSON.stringify({ before: before && before.length, after: after && after.length }));
    const res2 = await reg.execute('write_file', { path: 'normal.txt', content: 'ok' }, ctx);
    check('[D] 负向：普通文件照常可写（没有过度修复）', res2.ok === true && fs.existsSync(path.join(root, 'normal.txt')));
    check('[D] isProtectedWriteTarget 判定（含正反例）', rules.isProtectedWriteTarget(root, approvalPath) === true && rules.isProtectedWriteTarget(root, path.join(root, 'normal.txt')) === false);
  }

  // ==================== E. 界面接线 ====================
  console.log('\n== E. 桥的「始终允许」接线 ==');
  {
    const src = fs.readFileSync(path.join(__dirname, "../../electron/tools/bridge.cjs"), 'utf8');
    check('[E] 桥处理 always=project（落项目规则）', /r\.always === 'project'/.test(src) && /approvalRules\.addRule\(/.test(src));
    check('[E] 只对工具名形态的审批记忆（命令类不记忆）', /isRememberableTool\(tool\)/.test(src));
    const ui = fs.readFileSync(path.join(__dirname, "../../src/components/ToolDialog.tsx"), 'utf8');
    check('[E] 界面有「本项目始终允许」按钮并回 always=project', /本项目始终允许/.test(ui) && /always: 'project'/.test(ui));
    await checkProjectBridge();
  }

  console.log('\n' + (failures === 0 ? 'APPROVAL RULES TEST: PASS' : 'APPROVAL RULES TEST: FAIL (' + failures + ')'));
  process.exitCode = failures === 0 ? 0 : 1;
})().catch((error) => {
  console.error('APPROVAL RULES TEST: FAIL');
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
}).finally(() => {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});
