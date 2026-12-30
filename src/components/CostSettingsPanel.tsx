import { useEffect, useState } from 'react';
import SettingsTabs from './SettingsTabs';
import AgentExecutionSettings from './AgentExecutionSettings';
import SchedulingSettingsPanel from './SchedulingSettingsPanel';
import defaults from '../../config/ui.costs.json';
import { useProjectStore } from '../store/projectStore';
import { useSessionStore } from '../store/sessionStore';
import type { CostSettings, RoleBudget, TaskCosts } from '../types';

const initial = (): CostSettings => ({ ...defaults.defaults, roleModels: { ...defaults.defaults.roleModels }, roleBudgets: structuredClone(defaults.defaults.roleBudgets) });
const budgetFields = [['maxTurns', '模型轮次'], ['tokenBudget', '总 token'], ['maxOutputTokens', '单次输出 token']] as const;
const money = (value: number | null) => value == null ? '未知' : '$' + value.toFixed(6);
const statuses: Record<string, string> = { completed: '已完成', failed: '失败', error: '失败', cancelled: '已取消', blocked: '受阻', limit_reached: '达到上限', unknown: '未记录结果' };

type Role = { name: string; label: string };
const inherited: RoleBudget = { maxTurns: 0, tokenBudget: 0, maxOutputTokens: 0 };

function budgetMode(role: string, budget: RoleBudget) {
  if (budgetFields.every(([field]) => !budget[field])) return 'inherit';
  if (role === 'explorer' && budgetFields.every(([field]) => budget[field] === defaults.presets.lightExplorer[field])) return 'light';
  return 'custom';
}

export default function CostSettingsPanel() {
  const root = useProjectStore(s => s.root);
  const streaming = useSessionStore(s => s.streaming);
  const [tab, setTab] = useState('策略');
  const [settings, setSettings] = useState<CostSettings>(initial);
  const [saved, setSaved] = useState<CostSettings>(initial);
  const [models, setModels] = useState<ModelSpecDto[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [selected, select] = useState('');
  const [editing, setEditing] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let alive = true;
    setSettings(initial()); setSaved(initial()); setMessage(''); setModels([]); setRoles([]);
    select(''); setEditing('');
    if (!root || !window.codenode) { setBusy(false); return; }
    setBusy(true);
    void window.codenode.agentConfig(root).then(config => {
      if (!alive) return;
      const current = config.costSettings || initial();
      setSettings(current); setSaved(current); setModels(config.models || []); setRoles(config.subagentRoles || []);
    }).catch(error => { if (alive) setMessage(String(error)); }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [root]);
  const save = async () => {
    if (!root || busy || streaming || !window.codenode) return;
    setBusy(true); setMessage('');
    try {
      const result = await window.codenode.costSettingsSave(root, settings);
      if (useProjectStore.getState().root !== root) return;
      if (result.ok) setSaved(settings);
      setMessage(result.ok ? '已保存，下次任务生效。' : result.error || '保存失败');
    } catch (error) { if (useProjectStore.getState().root === root) setMessage(String(error)); }
    finally { setBusy(false); }
  };
  const disabled = !root || busy || streaming;
  const role = roles.find(r => r.name === selected) ?? roles[0];
  const id = role?.name || '';
  const model = settings.roleModels[id] || '';
  const budget = settings.roleBudgets[id] || inherited;
  const mode = editing && editing === id ? 'custom' : budgetMode(id, budget);
  const update = (patch: Partial<CostSettings>) => { setSettings(prev => ({ ...prev, ...patch })); setMessage(''); };
  const changeBudget = (next: RoleBudget) => update({ roleBudgets: { ...settings.roleBudgets, [id]: next } });
  const dirty = JSON.stringify(settings) !== JSON.stringify(saved);
  return <div className="cost-settings">
    <SettingsTabs label="执行分类" items={['策略', '调度', '角色模型', '预算']} value={tab} onChange={setTab} />
    <div hidden={tab !== '策略'}>
      <AgentExecutionSettings />
      <label className="settings-row"><span>小任务由主 Agent 直接完成</span>
        <input aria-label="小任务直接执行" type="checkbox" checked={settings.delegationGate} disabled={disabled}
          onChange={event => update({ delegationGate: event.target.checked })} />
      </label>
      <label className="settings-row"><span>复用重复的只读结果</span>
        <input aria-label="重复结果使用引用" type="checkbox" checked={settings.repeatResultReferences} disabled={disabled}
          onChange={event => update({ repeatResultReferences: event.target.checked })} />
      </label>
    </div>
    <div hidden={tab !== '调度'}><SchedulingSettingsPanel /></div>
    {(tab === '角色模型' || tab === '预算') && role && <>
      <label className="settings-row"><span>角色</span>
        <select aria-label="选择角色" value={id} onChange={e => select(e.target.value)}>
          {roles.map(r => <option key={r.name} value={r.name}>{r.label}</option>)}
        </select>
      </label>
      {tab === '角色模型' ? <label className="settings-row"><span>模型</span>
        <select aria-label={role.label + '模型'} disabled={disabled} value={model}
          onChange={event => update({ roleModels: { ...settings.roleModels, [id]: event.target.value } })}>
          <option value="">跟随主 Agent</option>
          {model && !models.some(m => m.id === model && m.enabled !== false) && <option value={model}>模型已不可用，请重新选择</option>}
          {models.filter(m => m.enabled !== false).map(m => <option key={m.id} value={m.id}>{m.label || m.model}</option>)}
        </select>
      </label> : <>
        <label className="settings-row"><span>预算</span>
          <select aria-label="预算方案" disabled={disabled} value={mode} onChange={event => {
            const next = event.target.value;
            setEditing(next === 'custom' ? id : '');
            if (next !== 'custom') changeBudget(next === 'light' ? defaults.presets.lightExplorer : inherited);
          }}>
            <option value="inherit">沿用上级</option>
            {id === 'explorer' && <option value="light">轻量探查</option>}
            <option value="custom">自定义</option>
          </select>
        </label>
        {mode === 'custom' && <>
          {budgetFields.map(([field, label]) => <label className="settings-row" key={field}><span>{label}</span>
            <input type="number" aria-label={role.label + label} disabled={disabled} min="0" max={defaults.budgetLimits[field]} step="1"
              value={budget[field]} onChange={e => { setEditing(id); changeBudget({ ...budget, [field]:Number(e.target.value) }); }} />
          </label>)}
          <p className="settings-scope">填 0 沿用上级预算。角色只能降低额度。</p>
        </>}
        {mode === 'light' && <p className="settings-scope">{budget.maxTurns} 轮 · 总计 {budget.tokenBudget.toLocaleString()} token · 单次输出 {budget.maxOutputTokens.toLocaleString()} token</p>}
      </>}
    </>}
    {!root && tab !== '调度' && <p className="settings-scope">打开项目后可调整执行策略。</p>}
    {tab !== '调度' && dirty && <button className="cost-settings-save" disabled={disabled} onClick={() => void save()}>保存更改</button>}
    {tab !== '调度' && message && <p role="status" className="settings-scope">{message}</p>}
  </div>;
}

export function TaskUsagePanel() {
  const root = useProjectStore(s => s.root);
  const [costs, setCosts] = useState<TaskCosts | null>();
  const [roles, setRoles] = useState<Role[]>([]);
  const [message, setMessage] = useState('');
  const [selected, select] = useState(-1);
  useEffect(() => {
    let alive = true;
    select(-1); setMessage(''); setCosts(undefined); setRoles([]);
    if (!root || !window.codenode) return;
    void Promise.all([window.codenode.agentConfig(root), window.codenode.agentMetrics(root)]).then(([config, metrics]) => {
      if (!alive) return;
      setRoles(config.subagentRoles || []); setCosts(metrics.taskCosts || null);
    }).catch(error => { if (alive) setMessage(String(error)); });
    return () => { alive = false; };
  }, [root]);
  if (!root || !window.codenode) return <p className="settings-scope">打开项目后可查看用量。</p>;
  if (message) return <p role="alert">{message}</p>;
  if (!costs) return <p role="status" className="settings-scope">{costs === null ? '暂无记录' : '正在读取…'}</p>;
  const task = costs.tasks[selected];
  const roleName = (name: string) => roles.find(r => r.name === name)?.label || (name === 'main' ? '主 Agent' : name);
  return <div className="task-cost-list">
    {!!costs.tasks.length && <label className="settings-row"><span>查看</span>
      <select aria-label="用量范围" value={selected} onChange={e => select(Number(e.target.value))}>
        <option value={-1}>项目总览</option>
        {costs.tasks.slice(0, 20).map((entry,i) => <option key={i} value={i}>{roleName(entry.role)} · {entry.taskId} · {entry.runId}</option>)}
      </select>
    </label>}
    {task ? <>
      <div className="settings-row"><span>{roleName(task.role)} · {statuses[task.status] || task.status}</span>{task.totalTokens.toLocaleString()} token</div>
      <div className="settings-row"><span>费用</span>{money(task.costKnown ? task.costUsd : null)}</div>
      <p className="settings-scope">{task.models.join('、') || '未调用模型'} · {task.requests} 次请求 · {task.retries} 次重试 · {task.verified ? '局部校验通过' : '未记录通过的局部校验'}</p>
      <p className="settings-scope">输入 {task.promptTokens} · 输出 {task.completionTokens} · 缓存命中 {task.promptCachedTokens} · 估算请求 {task.estimated}</p>
      <p className="settings-scope">{Object.entries(task.kinds).map(([kind,count]) => kind+' × '+count).join(' · ')}</p>
    </> : <>
      <div className="settings-row"><span>已完成</span>{costs.completedRuns} / {costs.runCount} 次</div>
      <div className="settings-row"><span>局部校验通过</span>{costs.verifiedRuns} 次</div>
      <div className="settings-row"><span>总费用</span>{money(costs.totalCostUsd)}</div>
      <p className="settings-scope">每次完成 {money(costs.costPerCompletedRun)} · 每次通过局部校验 {money(costs.costPerVerifiedRun)}。含失败和取消的运行。</p>
    </>}
  </div>;
}
