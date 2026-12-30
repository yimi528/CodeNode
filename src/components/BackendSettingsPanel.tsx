import SettingsTabs from './SettingsTabs';
import './BackendDiagnostics.css';
import { useEffect, useState } from 'react';
import backendConfig from '../../config/agent.backends.json';
import type { AgentBackendSettings } from '../types';
import { useProjectStore } from '../store/projectStore';
import { useSessionStore } from '../store/sessionStore';

const backendArgs = backendConfig.defaultArgs as Partial<Record<AgentBackendSettings['backend'], string[]>>;
const backendCommands = backendConfig.commands as Record<AgentBackendSettings['backend'], string>;

function sessionOptions(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    if (value.codeNodeTools != null && typeof value.codeNodeTools !== 'boolean') return null;
    return value;
  } catch { return null; }
}

export default function BackendSettingsPanel() {
  const [tab, setTab] = useState('连接');
  const root = useProjectStore(s => s.root);
  const streaming = useSessionStore(s => s.streaming);
  const [settings, setSettings] = useState(backendConfig.defaults as AgentBackendSettings);
  const [scope, setScope] = useState<'machine' | 'project'>('machine');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [argsText, setArgsText] = useState('');
  const [acpText, setAcpText] = useState('{}');
  const [diagnostics,setDiagnostics] = useState<BackendDiagnosticsDto|null>(null);
  const [agentInfo, setAgentInfo] = useState<any>(null);
  const isAcp = backendConfig.acpBackends.includes(settings.backend);
  const isMsp = (backendConfig.mspBackends as readonly string[]).includes(settings.backend);
  const external = isAcp || isMsp;
  const permissionEnforcement = (backendConfig.permissionEnforcement as Record<string, string | undefined>)[settings.backend];
  const permissionLabel = isMsp ? 'MSP 权限请求策略' : 'ACP 权限请求策略';
  useEffect(() => {
    let alive = true;
    setBusy(true); setMessage('');
    void window.codenode?.agentConfig(root).then(result => {
      if (!alive) return;
      setSettings(result.backend?.settings || backendConfig.defaults as AgentBackendSettings);
      setArgsText(JSON.stringify(result.backend?.settings.args || [], null, 2));
      setAcpText(JSON.stringify(result.backend?.settings.acp || {}, null, 2)); setAgentInfo(null);
      setScope(result.backend?.scope || 'machine');
    }).catch(error => { if (alive) setMessage(String(error)); }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [root]);
  useEffect(()=>setDiagnostics(null),[settings,argsText,acpText]);
  const save = async (inherit = false) => {
    if (busy || streaming || !window.codenode) return;
    setBusy(true); setMessage('');
    try {
      let next = settings;
      if (!inherit) {
        let args: unknown;
        try { args = JSON.parse(argsText || '[]'); } catch { setMessage('启动参数必须是 JSON 字符串数组'); setBusy(false); return; }
        if (!Array.isArray(args) || args.some(item => typeof item !== 'string')) { setMessage('启动参数必须是 JSON 字符串数组'); setBusy(false); return; }
        next = { ...settings, args, ...(isAcp ? { acp: JSON.parse(acpText) } : {}) };
      }
      const result = await window.codenode.backendSave(root, inherit ? 'project' : scope, inherit ? null : next);
      if (useProjectStore.getState().root !== root) return;
      if (!result.ok) { setMessage(result.error || '保存失败'); return; }
      if (result.settings) { setSettings(result.settings); setArgsText(JSON.stringify(result.settings.args || [], null, 2)); setAcpText(JSON.stringify(result.settings.acp || {}, null, 2)); }
      if (result.scope) setScope(result.scope);
      window.dispatchEvent(new Event('codenode-backend-settings'));
      setMessage('已保存，下次任务生效。已有后端会话只通过原后端恢复。');
    } catch (error) { if (useProjectStore.getState().root === root) setMessage(String(error)); }
    finally { setBusy(false); }
  };
  const check = async () => {
    if (busy || streaming || !window.codenode) return;
    setBusy(true); setMessage('');
    try {
      let args: unknown;
      try { args = JSON.parse(argsText || '[]'); } catch { setMessage('启动参数必须是 JSON 字符串数组'); return; }
      if (!Array.isArray(args) || args.some(item => typeof item !== 'string')) { setMessage('启动参数必须是 JSON 字符串数组'); return; }
      const result = await window.codenode.backendStatus(root, { ...settings, args, ...(isAcp ? { acp: JSON.parse(acpText) } : {}) });
      if (useProjectStore.getState().root !== root) return;
      setDiagnostics(result.diagnostics || null);
      window.dispatchEvent(new Event('codenode-backend-settings'));
      const c = result.capabilities;
      setMessage(!result.ok || !c?.available ? result.error || c?.error || '后端不可用' : c.backend === 'builtin' ? 'CodeNode 可用。' : `${c.backend}${c.version ? ' ' + c.version : ''} ${c.protocol||'agent protocol'} 握手成功；${c.resume?'可恢复会话。':'不支持恢复会话。'}检测不会保存配置，认证由本机 Agent 管理。`);
    } catch (error) { if (useProjectStore.getState().root === root) setMessage(String(error)); }
    finally { setBusy(false); }
  };
  const control = async (method: string) => {
    if (busy || streaming || !window.codenode) return;
    setBusy(true); setMessage('');
    try {
      const next = { ...settings, args: JSON.parse(argsText), acp: JSON.parse(acpText) };
      const result = await window.codenode.backendControl(root, next, method, method === 'authenticate' ? { methodId: next.acp.authMethodId } : {});
      if (useProjectStore.getState().root !== root) return;
      if (!result.ok) setMessage(result.error || 'ACP 请求失败');
      else if (method === 'inspect') { setAgentInfo(result.value); setMessage('已读取 Agent 提供的模式、模型、配置项和认证方式。'); }
      else setMessage('ACP 认证请求已完成。');
    } catch (error) { setMessage(String(error)); } finally { setBusy(false); }
  };
  const disabled = busy || streaming;
  const current = settings.backend === 'builtin' ? '连接' : tab;
  const options = isAcp ? sessionOptions(acpText) : null;
  const invalid = isAcp && !options;
  const chooseTools = (value: string) => {
    if (!options) return;
    const next = { ...options };
    if (value === 'default') delete next.codeNodeTools;
    else next.codeNodeTools = value === 'on';
    setAcpText(JSON.stringify(next, null, 2));
    setMessage('');
  };
  return <div className="agent-execution-settings backend-settings-panel" data-testid="backend-settings">
    {settings.backend !== 'builtin' &&
      <SettingsTabs label="连接分类" value={current} onChange={setTab} items={external ? ['连接','会话','参数'] : ['连接','参数']} />}
    <div hidden={current !== '连接'}>
      <label className="settings-row"><span>执行后端</span><select aria-label="执行后端" value={settings.backend} disabled={disabled} onChange={e => { const backend=e.target.value as AgentBackendSettings['backend']; setDiagnostics(null); setAgentInfo(null); setMessage(''); setSettings(s=>({...s,backend,executable:backendCommands[backend]||'',args:backendArgs[backend]||[]})); setArgsText(JSON.stringify(backendArgs[backend]||[],null,2)); }}>{backendConfig.backends.map(backend => <option value={backend} key={backend}>{backendConfig.labels[backend as keyof typeof backendConfig.labels]}</option>)}</select></label>
      <label className="settings-row"><span>配置范围</span><select aria-label="后端配置范围" value={scope} disabled={disabled} onChange={e => setScope(e.target.value as 'machine' | 'project')}><option value="machine">本机默认</option><option value="project" disabled={!root}>当前项目覆盖</option></select></label>
      {external && <label className="settings-row"><span>{permissionLabel}</span><select aria-label={permissionLabel} value={settings.sandbox} disabled={disabled} onChange={e => setSettings(s => ({ ...s, sandbox: e.target.value as AgentBackendSettings['sandbox'] }))}><option value="read-only">只读／拒绝扩权请求</option><option value="workspace-write">允许项目修改</option></select></label>}
      {external && <p className="settings-scope">外部 Agent 使用本机登录，可能产生费用。权限请求策略不能代替系统隔离。</p>}
    </div>
    {permissionEnforcement === 'unavailable' && <p className="settings-scope backend-permission-warning" role="note">该 Agent 不实现协议权限请求，无法提供逐次审批。CodeNode 仅在连接检查显示文件系统隔离已生效时提供外层写入边界；隔离降级时只应在可信项目中使用。</p>}
    {settings.backend !== 'builtin' && <div hidden={current !== '参数'}>
      <label className="settings-row"><span>启动命令</span><input aria-label="后端启动命令" value={settings.executable} disabled={disabled} onChange={e => {setDiagnostics(null);setSettings(s => ({ ...s, executable: e.target.value }));}} /></label>
      {settings.backend === 'minimax' && <p className="settings-scope">需要 MiniMax CLI。可填写 <code>mcode</code> 的完整路径。</p>}
      <label className="settings-row"><span>启动参数（JSON 数组）</span><textarea aria-label="后端启动参数" value={argsText} disabled={disabled} rows={3} onChange={e => setArgsText(e.target.value)} /></label>
      {isAcp && <label className="settings-row"><span>会话参数（JSON）</span><textarea aria-label="ACP 会话配置" rows={4} value={acpText} disabled={disabled} onChange={e => setAcpText(e.target.value)} /></label>}
      {settings.backend==='deepseek-harness' && <label className="settings-row"><span>Harness home（留空跟随 Agent）</span><input aria-label="Harness home" value={settings.home} disabled={disabled} onChange={e=>setSettings(s=>({...s,home:e.target.value}))}/></label>}
    </div>}
    {external && <div hidden={current !== '会话'}>
      {isMsp && <>
        <label className="settings-row"><span>模型</span><input aria-label="MSP 模型" placeholder="跟随 Muse" value={settings.model} disabled={disabled} onChange={e => setSettings(s => ({ ...s, model: e.target.value }))} /></label>
        <p className="settings-scope">Muse 会话仅用于本轮，不接入 CodeNode 工具。</p>
      </>}
      {isAcp && <>
        <label className="settings-row"><span>模型</span><input aria-label="ACP 模型" placeholder="跟随 Agent" value={settings.model} disabled={disabled} onChange={e => setSettings(s => ({ ...s, model: e.target.value }))} /></label>
        <label className="settings-row"><span>CodeNode 工具</span>
          <select aria-label="CodeNode 工具接入" disabled={disabled || invalid}
            value={options?.codeNodeTools == null ? 'default' : options.codeNodeTools ? 'on' : 'off'}
            onChange={event => chooseTools(event.target.value)}>
            <option value="default">跟随后端默认</option>
            <option value="on">接入可用工具</option>
            <option value="off">不接入</option>
          </select>
        </label>
        <div className="settings-row"><button disabled={disabled || invalid} onClick={() => void control('inspect')}>读取选项</button><button disabled={disabled || invalid} onClick={() => void control('authenticate')}>认证</button></div>
        {agentInfo && <details><summary>Agent 提供的可选项</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify({ authMethods: agentInfo.authMethods, modes: agentInfo.modes, models: agentInfo.models, configOptions: agentInfo.configOptions }, null, 2)}</pre></details>}
      </>}
    </div>}
    {invalid && <p role="alert" className="settings-scope">请在「参数」中检查会话 JSON。工具接入只支持布尔值。</p>}
    <div className="settings-row">
      {root && scope === 'project' && current === '连接' && <button onClick={() => void save(true)} disabled={disabled}>项目跟随本机默认</button>}
      {current !== '会话' && <button onClick={() => void check()} disabled={disabled || invalid}>检测当前配置</button>}
      <button onClick={() => void save()} disabled={disabled || invalid || scope === 'project' && !root}>保存后端</button>
    </div>
    {diagnostics && <section className="backend-diagnostics" aria-label="后端诊断"><strong>{diagnostics.label}</strong><p>{diagnostics.error}</p>{diagnostics.fixes.map(fix=><p key={fix}>{fix}</p>)}{diagnostics.isolation&&<p>文件隔离：{diagnostics.isolation.filesystemIsolation?'已生效':'未提供'} · 进程隔离：{diagnostics.isolation.processIsolation?'已生效':'未提供'}</p>}{diagnostics.evidence&&<p>历史验证：{diagnostics.evidence.date} · {diagnostics.evidence.platform} · {diagnostics.evidence.version} · {diagnostics.evidence.coverage.join('、')}。待验证：{diagnostics.evidence.incomplete.join('、')}。</p>}<small>连接检查不证明真实任务、权限拒绝或取消恢复通过。外部后端仍属实验性能力。</small></section>}
    {message && <p className="settings-scope" role="status">{message}</p>}
  </div>;
}
