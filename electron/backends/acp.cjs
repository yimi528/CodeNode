'use strict';
const crypto = require('crypto');
const { StdioRpc } = require('./stdioRpc.cjs');
const { redact } = require('../redaction.cjs');
const config = require('../../config/agent.backends.json');
const { AcpClient } = require('./acpClient.cjs');
const { contentBlock, promptContent } = require('./acpContent.cjs');

function requiresOpenClawMcpArray(error) {
  if (error?.code !== -32602) return false;
  const detail = JSON.stringify(error.data || {});
  return /mcpServers/.test(detail) && /expected array,\s*received undefined/i.test(detail);
}

function sessionModel(info) {
  const option = info.configOptions?.find(item => item.category === 'model' || item.id === 'model');
  const value = option?.currentValue ?? info.models?.currentModelId;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function modelAnswer(model) {
  if (!model) return '当前 Agent 没有报告具体的模型标识。';
  if (/^(auto|default|automatic)$/i.test(model)) return '当前会话的模型设置为 ' + model + '，Agent 没有报告具体的模型标识。';
  return '当前会话使用的模型是 ' + model + '。';
}

function isModelQuestion(text) {
  const question = text.trim().replace(/[?？。.!！]+$/u, '').trim();
  return /^(?:请问[，, ]*)?(?:你|你们|当前会话|这个会话)?(?:现在|当前|正在|这次|本轮)?(?:正在)?(?:使用的?|用的?|调用的?)?(?:是)?(?:什么|哪个|哪种|哪款)(?:大语言|大)?模型(?:呀|啊|呢)?$/u.test(question)
    || /^(?:你|当前会话|这个会话)(?:当前|现在)?(?:使用|用)?的?模型(?:名称|版本|标识|型号)?是(?:什么|哪个)(?:呀|啊|呢)?$/u.test(question)
    || /^(?:what|which) model (?:are you(?: using| running)?|is this(?: session)? using)$/i.test(question);
}
class AcpBackend {
  constructor(settings, deps = {}) {
    this.settings = settings; this.deps = deps; this.rpc = null; this.listener = (delta) => {};
    this.sessionId = null; this.settle = null; this.timer = undefined; this.stopping = false;
    this.capabilityInfo = null; this.replyId = null; this.replyText = ''; this.afterTool = false; this.tools = new Map(); this.toolCalls = [];
    this.diffText = ''; this.cwd = null;
    // Agents without ACP permission requests cannot be constrained by the
    // read-only/approval policy; the limitation is reported instead of faked.
    this.permissionEnforcement = config.permissionEnforcement?.[settings.backend] || 'acp-requests';
    this.client = new AcpClient(this); this.reasoning = ''; this.usage = null; this.sessionInfo = {}; this.bridge = null;
  }
  events(listener) { this.listener = listener; }
  emit(delta) { this.listener(delta); }
  permissionWarning() {
    if (this.permissionEnforcement !== 'unavailable') return null;
    return { permissionEnforcement: 'unavailable', sandbox: this.settings.sandbox,
      warning: '该 Agent 不实现 ACP 权限请求（session/request_permission），CodeNode 的协议级'
        + (this.settings.sandbox === 'read-only' ? '只读' : '逐次审批')
        + '策略无法约束它的文件与命令操作；是否存在外层系统隔离以本轮 externalAgentIsolation 为准' };
  }
  command() {
    const command = this.settings.executable || config.commands[this.settings.backend];
    const args = Array.isArray(this.settings.args) ? this.settings.args : config.defaultArgs[this.settings.backend] || [];
    return { command, args: [...args] };
  }
  async sessionRequest(method, params) {
    try { return await this.rpc.request(method, params); }
    catch (error) {
      // Newer OpenClaw rejects mcpServers entirely, while older ACP bridges
      // require an array. Retry only the precise missing-array schema error.
      if (this.settings.backend !== 'openclaw' || Object.hasOwn(params, 'mcpServers') || !requiresOpenClawMcpArray(error)) throw error;
      return this.rpc.request(method, { ...params, mcpServers: [] });
    }
  }
  async newSession(cwd, servers = []) {
    const mcp = this.settings.backend === 'openclaw' && !servers.length ? {} : { mcpServers: servers };
    const session = await this.sessionRequest('session/new', { cwd, ...mcp });
    if (typeof session?.sessionId !== 'string' || !session.sessionId) throw new Error('ACP session/new 未返回会话编号');
    return session;
  }
  async inspectSession(cwd) {
    const info = await this.newSession(cwd, this.settings.acp?.mcpServers || []);
    if (this.capabilityInfo.sessionCapabilities?.close) {
      // This is an empty diagnostic session. A legacy implementation may omit
      // close even when it declares the capability. The caller closes stdio.
      await this.rpc.request('session/close', { sessionId: info.sessionId }).catch(() => {});
    }
    return { ...info, authMethods: this.authMethods, agentCapabilities: this.capabilityInfo };
  }
  async connect(cwd, context = {}) {
    if(this.rpc) return {protocolVersion:1,agentCapabilities:this.capabilityInfo,agentInfo:this.agentInfo};
    const { command, args } = this.command();
    const profile = require('./runtimeProfile.cjs').runtimeEnvironment(this.settings, context.sandboxPolicy, { ...process.env, ...this.deps.env });
    this.rpc = new (this.deps.StdioRpc || StdioRpc)(command, args, cwd, {...this.deps,
      policy:context.sandboxPolicy,context:context.sandboxContext,
      env:{...this.deps.env,...profile,...(this.settings.home?{DSH_HOME:this.settings.home}:{})}});
    this.rpc.on('notification', message => this.notification(message));
    this.rpc.on('request', message => { void this.dispatch(message); });
    this.rpc.on('disconnect', error => this.fail(error));
    const result = await this.rpc.request('initialize', { protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true, elicitation: { form: {} }, session: { notices: {}, configOptions: { boolean: {} } } },
      clientInfo: { name: 'codenode', title: 'CodeNode', version: require('../../package.json').version } });
    if (result.protocolVersion !== 1) throw new Error('Agent ACP 协议版本不兼容：' + result.protocolVersion);
    this.capabilityInfo = result.agentCapabilities || {};
    this.agentInfo = result.agentInfo || {};
    this.authMethods = result.authMethods || [];
    return result;
  }
  capabilitySnapshot() {
    return {backend:this.settings.backend,protocol:'ACP',protocolVersion:1,conversation:true,events:true,approvals:true,interrupt:true,resume:this.capabilityInfo?.loadSession===true||!!this.capabilityInfo?.sessionCapabilities?.resume,usage:true,hardBudget:false,customTools:true,authMethods:this.authMethods||[],permissions:this.settings.sandbox,permissionEnforcement:this.permissionEnforcement,proxySource:this.rpc?.proxySource,cost:'unknown',version:this.agentInfo?.version||'unknown'};
  }
  async close(){await this.client.close();await this.bridge?.close();this.bridge=null;await this.rpc?.close();this.rpc=null;}
  async capabilities(cwd) {
    try {
      await this.connect(cwd);
      return { backend: this.settings.backend, available: true, authenticated: null, protocol: 'ACP', protocolVersion: 1,
        conversation: true, events: true, approvals: true, interrupt: true,
        resume: this.capabilityInfo.loadSession === true || !!this.capabilityInfo.sessionCapabilities?.resume,
        usage: true, hardBudget: false, customTools: true, authMethods: this.authMethods, permissions: this.settings.sandbox, permissionEnforcement: this.permissionEnforcement, proxySource:this.rpc?.proxySource,
        cost: 'unknown', version: this.agentInfo.version || 'unknown' };
    } catch (error) { return { backend: this.settings.backend, available: false, error: error.message }; }
    finally { await this.rpc?.close(); this.rpc = null; }
  }
  async run(input) {
    if(input.onDelta)this.events(input.onDelta);
    this.input = input; this.cwd = input.projectRoot; this.sessionId = null; this.replyId = null; this.replyText = ''; this.afterTool = false; this.tools = new Map(); this.toolCalls = []; this.diffText = ''; this.stopping = false;
    this.reasoning = ''; this.usage = null; this.sessionInfo = {};
    const abort = () => { void this.interrupt(); };
    let promptDispatched = false;
    input.signal?.addEventListener('abort', abort, { once: true });
    try {
      if (input.signal?.aborted) return { content: '', state: 'CANCELLED', aborted: true, stopReason: 'cancelled' };
      await this.connect(input.projectRoot, input);
      const permission = this.permissionWarning();
      if (permission) this.emit({ kind: 'backend_info', info: permission });
      if (this.settings.acp?.authMethodId) await this.control('authenticate', { methodId: this.settings.acp.authMethodId });
      const fullBridge = this.settings.acp?.codeNodeTools === true;
      const canvasBridge = this.settings.backend === 'codex' && input.document?.root &&
        this.settings.acp?.codeNodeTools == null && !input.toolContext?.readOnly();
      if (input.toolRegistry && input.toolContext && (fullBridge || canvasBridge)) {
        this.bridge = await require('./acpMcp.cjs').createToolBridge(input.toolRegistry, input.toolContext,
          delta => this.emit(delta), fullBridge ? null : ['get_workbench_model', 'workbench_edit']);
      }
      // Newer OpenClaw ACP bridges reject the mcpServers field entirely.
      const mcpServers = [...(this.settings.acp?.mcpServers || []), ...(this.bridge ? [this.bridge.descriptor] : [])];
      for (const server of mcpServers) if (server.type && !this.capabilityInfo.mcpCapabilities?.[server.type]) throw new Error('Agent 未声明 MCP ' + server.type + ' 能力');
      const sessionMcp = this.settings.backend === 'openclaw' && !mcpServers.length ? {} : { mcpServers };
      const previousId = input.backendSession?.sessionId;
      const restoreMethod = this.capabilityInfo.loadSession === true ? 'session/load'
        : this.capabilityInfo.sessionCapabilities?.resume ? 'session/resume' : null;
      const canContinueFromHistory = input.allowHistoryContinuation === true && input.history?.length > 0;
      let resumed = false;
      if (previousId && restoreMethod) {
        this.sessionId = previousId;
        this.replaying = true;
        try {
          const params = { sessionId: previousId, cwd: input.projectRoot, ...sessionMcp };
          this.sessionInfo = await this.sessionRequest(restoreMethod, params) ?? {};
          resumed = true;
        } catch (error) {
          // Rebuild context only for an ordinary chat with a confirmed previous
          // result. Explicit recovery must retain the original ACP session.
          const missing = error.code === -32601 || (error.code === -32602 &&
            /(?:thread|session).*(?:not found|unknown|does not exist)|找不到会话/i.test(error.message));
          if (!canContinueFromHistory || !missing) throw error;
        } finally { this.replaying = false; }
      } else if (previousId && !canContinueFromHistory) {
        throw new Error(this.settings.backend + ' 未声明 ACP 会话恢复能力，不能恢复原执行');
      }
      if (!resumed) {
        this.sessionInfo = await this.newSession(input.projectRoot, mcpServers);
        this.sessionId = this.sessionInfo.sessionId;
      }
      this.emit({ kind: 'backend_info', info: redact(this.sessionInfo) });
      await this.configureSessionMode(input.approvalMode);
      if (this.settings.model) {
        const option = this.sessionInfo.configOptions?.find(x => x.category === 'model');
        if (option) await this.control('session/set_config_option', { configId: option.id, value: this.settings.model });
        else await this.control('session/set_model', { modelId: this.settings.model });
      }
      const model = sessionModel(this.sessionInfo);
      input.onSession?.({ backend: this.settings.backend, protocol: 'acp', protocolVersion: 1,
        sessionId: this.sessionId, cwd: input.projectRoot, model,
        adapterSettings:this.settings,
        permissions: { sandbox: this.settings.sandbox, network: 'agent-managed', enforcement: this.permissionEnforcement } });
      if (this.stopping || input.signal?.aborted) return { content: '', state: 'CANCELLED', aborted: true, stopReason: 'cancelled' };
      const terminal = new Promise(resolve => { this.settle = resolve; });
      this.emit({ kind: 'state', state: 'RUNNING', previous: null, sequence: 0 });
      const question = String(input.prompt || '');
      const rebuildingHistory = !resumed && input.history?.some(item => item.role === 'assistant');
      if (!rebuildingHistory && !input.attachments?.length && !input.acpContent?.length && isModelQuestion(question)) {
        const answer = modelAnswer(model);
        this.replyText = answer;
        this.emit({ kind: 'content', text: answer });
        this.finish('end_turn');
        return await terminal;
      }
      const prior = !resumed && input.history?.length ?
        '此前对话（仅作上下文）：\n' + input.history.map(item => item.role + ': ' + item.content).join('\n') + '\n\n' : '';
      const identity = /模型|\bmodels?\b/i.test(question) && !question.startsWith('/')
        ? '【本轮 ACP 会话信息】' + modelAnswer(model) + ' 回答模型身份问题时以此为准。\n\n' : '';
      const workspace = input.document?.root ? [
        '当前工作区目录：' + input.projectRoot,
        '交付文件默认保存在这个目录。临时目录的输出不能作为工作区内的交付。',
        this.settings.sandbox === 'read-only' || input.toolContext?.readOnly()
          ? '当前权限为只读。需要写入时说明限制，不得声称工作区或画布已更新。'
          : this.bridge ? '修改当前画布使用 CodeNode 的 workbench_edit，核对结果。另建 .cnode 文件不会更新当前画布。'
            : '当前未接入 CodeNode 画布工具。遇到画布修改请求时说明限制，不要以另建工程代替修改。',
      ].join('\n') : '';
      const text = identity + prior + question + (workspace ? '\n\n' + workspace : '') +
        (input.canvasSummary ? '\n\n当前画布上下文：\n' + input.canvasSummary : '');
      const prompt = promptContent(input, text, this.capabilityInfo.promptCapabilities || {});
      promptDispatched = true;
      const result = await this.rpc.request('session/prompt', { sessionId: this.sessionId, prompt },
        Number(this.settings.turnTimeoutMs) > 0 ? Number(this.settings.turnTimeoutMs) : 10 * 60 * 1000);
      if (this.settle) this.finish(result?.stopReason || 'end_turn');
      return await terminal;
    } catch (error) {
      return { content: this.content(), reasoning: this.reasoning, toolCalls: this.toolCalls, state: 'FAILED', error: error.message,
        ...(error.code != null ? { backendErrorCode: error.code } : {}), ...(error.data != null ? { backendErrorDetails: redact(error.data) } : {}),
        ...(error.method ? { backendErrorMethod: error.method } : {}),
        ...(this.rpc?.stderrTail?.length ? { backendStderr: redact(this.rpc.stderrTail.join('\n')).slice(-4000) } : {}),
        stopReason: promptDispatched ? 'backend_result_unknown' : 'backend_start_failed' };
    } finally {
      this.replaying = false; this.settle = null; clearTimeout(this.timer); input.signal?.removeEventListener('abort', abort);
      await this.client.close(); await this.bridge?.close(); this.bridge = null;
      await this.rpc?.close(); this.rpc = null;
    }
  }

  content() { return this.replyText; }
  finish(stopReason) {
    if (!this.settle) return;
    const settle = this.settle; this.settle = null; clearTimeout(this.timer);
    const aborted = stopReason === 'cancelled';
    settle({ content: this.content(), reasoning: this.reasoning, toolCalls: this.toolCalls, usage: this.usage,
      state: aborted ? 'CANCELLED' : ['end_turn', 'completed'].includes(stopReason) ? 'COMPLETED' : 'FAILED',
      aborted, error: !aborted&&!['end_turn','completed'].includes(stopReason)?'ACP 回合未完成：'+stopReason:null, stopReason, backendSession: { sessionId: this.sessionId } });
  }
  fail(error) { if (this.settle) { const done = this.settle; this.settle = null; done({ content: this.content(), toolCalls: this.toolCalls, state: 'FAILED', error: error.message, stopReason: 'backend_result_unknown' }); } }
  async dispatch(message) {
    try {
      if (message.method === 'session/request_permission') return await this.permission(message);
      if(message.method==='elicitation/create'){
        const p=message.params||{};
        if(p.sessionId&&p.sessionId!==this.sessionId)throw new Error('未知 ACP 会话');
        if(p.mode&&p.mode!=='form')return await this.rpc.respond(message.id,{action:'cancel'});
        const response=await this.input.askUser?.(String(p.message||'Agent 请求补充信息')+'\n需要的字段：'+JSON.stringify(p.requestedSchema||{}),[]);
        let content=response; if(typeof response==='string'){try{content=JSON.parse(response);}catch{const keys=Object.keys(p.requestedSchema?.properties||{});content=keys.length===1&&p.requestedSchema.properties[keys[0]].type==='string'?{[keys[0]]:response}:null;}}
        const properties=p.requestedSchema?.properties||{};
        const valid=content&&typeof content==='object'&&!Array.isArray(content)&&(p.requestedSchema?.required||[]).every(key=>Object.hasOwn(content,key))&&Object.entries(content).every(([key,value])=>{const item=properties[key];return Object.hasOwn(properties,key)&&item&&(!item.enum||item.enum.includes(value))&&(!item.type||item.type==='integer'?(!item?.type||Number.isInteger(value)):typeof value===item.type);});
        return await this.rpc.respond(message.id,valid?{action:'accept',content}:{action:'cancel'});
      }
      const known = ['fs/read_text_file', 'fs/write_text_file', 'terminal/create', 'terminal/output', 'terminal/wait_for_exit', 'terminal/kill', 'terminal/release'];
      if (!known.includes(message.method)) return await this.rpc.respondError(message.id, -32601, 'Method not found: ' + message.method);
      await this.rpc.respond(message.id, await this.client.handle(message.method, message.params || {}));
    } catch (error) { await this.rpc?.respondError(message.id, typeof error.code === 'number' ? error.code : -32603, String(redact(error.message))).catch(() => {}); }
  }
  async configureSessionMode(approvalMode) {
    const { modes, configOptions } = this.sessionInfo;
    const acp = this.settings.acp;
    const codex = this.settings.backend === 'codex';
    const review = codex && approvalMode === 'assist' && this.settings.sandbox === 'workspace-write';
    const explicit = codex && (review || approvalMode === 'request');
    const preset = review ? 'agent' : this.settings.sandbox;
    const modeConfig = configOptions?.find(item => item.id === 'mode');
    const choices = modeConfig?.options?.flatMap(item => item.options || [item]) || [];
    const advertised = modes?.availableModes?.some(item => item.id === preset);
    const configurable = choices.some(item => item.value === preset);
    if (review && !advertised && !configurable) {
      throw new Error('当前 Codex ACP 版本未提供自动审核模式，请更新 codex-acp 后再使用「帮我批准」');
    }
    // The Codex adapter's "agent" preset runs its reviewer with workspaceWrite.
    // Apply per-turn selection after session/new or load, ahead of saved presets.
    const modeId = (!explicit && acp?.modeId) || (codex && (advertised || configurable) ? preset : undefined);
    if (modeId && modes?.availableModes?.some(item => item.id === modeId)) {
      if (modes.currentModeId !== modeId) await this.control('session/set_mode', { modeId });
    } else if (modeId && choices.some(item => item.value === modeId)) {
      if (modeConfig.currentValue !== modeId) await this.control('session/set_config_option', { configId:'mode', value:modeId });
    } else if (modeId) {
      throw new Error('Agent 未提供该模式：' + modeId);
    }
    for (const [configId, value] of Object.entries(acp?.configValues || {})) {
      if (explicit && configId === 'mode') continue;
      await this.control('session/set_config_option', { configId, value, ...(typeof value === 'boolean' ? { type: 'boolean' } : {}) });
    }
  }
  async control(method, params = {}) {
    const allowed = ['authenticate', 'logout', 'session/set_mode', 'session/set_model', 'session/set_config_option', 'session/list', 'session/delete', 'session/close'];
    if (!allowed.includes(method)) throw new Error('不支持的 ACP 控制方法');
    if (method === 'authenticate') {
      const auth = this.authMethods?.find(x => x.id === params.methodId);
      if (!auth || (auth.type && auth.type !== 'agent')) throw new Error('该认证方式需在 Agent 自身终端完成登录');
    } else if (method === 'logout') {
      if (!this.capabilityInfo.auth?.logout) throw new Error('Agent 未声明 logout 能力');
    } else if (['session/list', 'session/delete', 'session/close'].includes(method)) {
      if (!this.capabilityInfo.sessionCapabilities?.[method.split('/')[1]]) throw new Error('Agent 未声明 ' + method + ' 能力');
    } else {
      if (!this.sessionId) throw new Error('尚未创建 ACP 会话');
      if (method === 'session/set_mode' && !this.sessionInfo.modes?.availableModes?.some(x => x.id === params.modeId)) throw new Error('Agent 未提供该模式');
      if (method === 'session/set_model' && !this.sessionInfo.models?.availableModels?.some(x => x.modelId === params.modelId)) throw new Error('Agent 未提供该模型或模型配置选项');
      if (method === 'session/set_config_option') {
        const option = this.sessionInfo.configOptions?.find(x => x.id === params.configId);
        const choices = option?.options?.flatMap(x => x.options || [x]) || [];
        if (!option || (option.type === 'boolean' ? typeof params.value !== 'boolean' : !choices.some(x => x.value === params.value))) throw new Error('Agent 配置项或值无效');
      }
    }
    const result = await this.rpc.request(method, { ...params, ...(method.startsWith('session/') && method !== 'session/list' ? { sessionId: params.sessionId || this.sessionId } : {}) });
    if (result.configOptions) this.sessionInfo.configOptions = result.configOptions;
    if (method === 'session/set_model') this.sessionInfo.models.currentModelId = params.modelId;
    this.emit({ kind: 'backend_info', info: redact(result) });
    return result;
  }
  notification(message) {
    const p = message.params || {};
    if (p.sessionId && p.sessionId !== this.sessionId) return;
    if (message.method === 'session/update') {
      if (this.replaying) return;
      const update = p.update || {};
      if (['agent_message_chunk', 'agent_thought_chunk', 'user_message_chunk'].includes(update.sessionUpdate)) {
        let block; try { block = contentBlock(update.content); } catch (error) { this.emit({ kind: 'backend_info', info: { error: error.message } }); return; }
        if (update.sessionUpdate === 'agent_thought_chunk' && block.type === 'text') { this.reasoning += block.text; this.emit({ kind: 'reasoning', text: block.text }); return; }
        if (update.sessionUpdate !== 'agent_message_chunk' || block.type !== 'text') { this.emit({ kind: 'backend_content', source: update.sessionUpdate, content: block }); return; }
        // Older codex-acp bridges wrap CLI notices as standalone, unlabelled text.
        if (this.settings.backend === 'codex' && !update.messageId && /^(?:Config warning:|Warning: Codex is ignoring\b)/i.test(block.text)) {
          console.warn('[Codex ACP]', redact(block.text));
          return;
        }
        if (!block.text) return;
        const id = update.messageId || 'assistant';
        if (this.replyText && (this.replyId !== id || this.afterTool)) {
          this.replyText = '';
          this.emit({ kind: 'content_reset', reason: 'next_assistant_message' });
        }
        this.replyId = id;
        this.afterTool = false;
        this.replyText += block.text;
        this.emit({ kind: 'content', text: update.content.text });
      } else if (update.sessionUpdate === 'tool_call') {
        this.afterTool = true;
        this.tools.set(update.toolCallId, update);
        this.emit({ kind: 'tool', toolCalls: [{ name: update.name || update.title || 'agent_tool', callId: update.toolCallId,
          kind: update.kind, args: redact(update.rawInput), result: null, ok: null }] });
        this.toolContent(update);
      } else if (update.sessionUpdate === 'tool_call_update') {
        const previous = this.tools.get(update.toolCallId) || {};
        const merged = { ...previous, ...update }; this.tools.set(update.toolCallId, merged);
        if (update.content) this.toolContent(merged);
        if (update.status && ['completed', 'failed'].includes(update.status)) {
          const record = { name: merged.name || merged.title || 'agent_tool', callId: update.toolCallId,
            ok: update.status === 'completed', args: redact(merged.rawInput), data: { content: redact(update.content || []), status: update.status } };
          this.toolCalls = this.toolCalls.filter(x => x.callId !== record.callId); this.toolCalls.push(record); this.emit({ kind: 'tool_result', toolCalls: [record] });
        }
      } else if (update.sessionUpdate === 'plan') {
        this.emit({ kind: 'plan', items: (update.entries || []).map(x => ({ step: x.content, status: x.status, priority: x.priority })) });
      } else {
        if (update.sessionUpdate === 'usage_update') {
          this.usage = redact(update);
          this.emit({ kind: 'backend_info', info: this.usage });
        }
        if (update.sessionUpdate === 'notice') console.warn('[ACP notice]', redact(update.title), redact(update.description || ''));
        if (update.sessionUpdate === 'config_option_update') this.sessionInfo.configOptions = update.configOptions;
        if (update.sessionUpdate === 'current_mode_update' && this.sessionInfo.modes) this.sessionInfo.modes.currentModeId = update.currentModeId;
      }
    }
  }
  toolContent(update) {
    const diffs = [];
    for (const tool of this.tools.values()) for (const block of tool.content || []) if (block.type === 'diff') diffs.push(`--- ${block.path}\n${block.oldText || ''}\n+++ ${block.path}\n${block.newText || ''}\n`);
    const text = diffs.join('');
    if (text !== this.diffText) { this.diffText = text; this.emit({ kind: 'backend_diff', diff: text }); }
    for (const block of update.content || []) if (block.type === 'content') {
      try { this.emit({ kind: 'backend_content', source: 'tool', callId: update.toolCallId, content: contentBlock(block.content) }); } catch {}
    }
  }
  async permission(message) {
    const p = message.params || {}; if (p.sessionId !== this.sessionId) { await this.rpc.respond(message.id, { outcome: { outcome: 'cancelled' } }); return; }
    const subject = p.subject || {}; const toolCall = p.toolCall || {};
    let option;
    if (this.settings.sandbox === 'read-only') {
      // ACP subject/tool kinds are agent-supplied metadata. They cannot authorize
      // filesystem or command access on their own, so read-only mode rejects every
      // permission request and lets the remote runtime continue with allowed reads.
      option = p.options?.find(item => item.kind === 'reject_once' || item.kind === 'reject_always');
      if (!option) return this.rpc.respond(message.id, { outcome: { outcome: 'cancelled' } });
      this.emit({kind:'backend_approval',phase:'denied',accepted:false});
    } else if (typeof this.input.acpPermissionDecision === 'boolean') {
      // The desktop host resolves opaque protocol escalation without opening a
      // second permission UI. Never persist a grant or grant after cancellation.
      const allowed = this.input.acpPermissionDecision && !this.stopping && !this.input.signal?.aborted;
      option = p.options?.find(item => item.kind === (allowed ? 'allow_once' : 'reject_once'));
      const accepted = option?.kind === 'allow_once';
      this.emit({ kind:'backend_approval', phase:accepted?'resolved':'denied', accepted });
    } else if (!this.stopping) {
      this.emit({ kind: 'backend_approval', phase: 'requested' });
      const accepted = await this.input.confirm?.('HIGH', this.settings.backend + ' ACP 权限请求',
        JSON.stringify({ title: p.title, description: p.description, subject: redact(subject), toolCall: redact(toolCall), options: p.options }, null, 2));
      this.emit({ kind: 'backend_approval', phase: accepted?'resolved':'denied', accepted });
      if (this.stopping || this.input.signal?.aborted) return this.rpc.respond(message.id, { outcome: { outcome: 'cancelled' } });
      if (accepted) option = p.options?.find(item => item.kind === 'allow_once') || option;
      else option = p.options?.find(item => item.kind === 'reject_once') || option;
    } else option = p.options?.find(item => item.kind === 'reject_once' || item.kind === 'reject_always');
    if (option?.kind === 'allow_always' || option?.kind === 'reject_always') option = p.options?.find(item => item.kind === (option.kind === 'allow_always' ? 'allow_once' : 'reject_once')) || option;
    await this.rpc.respond(message.id, { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } });
  }
  async interrupt() {
    this.stopping = true; void this.client.close(); if (!this.rpc || !this.sessionId || !this.settle) return;
    this.rpc.send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: this.sessionId } }).catch(error => this.fail(error));
    clearTimeout(this.timer); this.timer = setTimeout(() => this.fail(new Error('ACP 中断终态未获确认')), config.interruptTimeoutMs);
  }
}
module.exports = { AcpBackend };
