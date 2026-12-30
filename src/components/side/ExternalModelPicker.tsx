import { useState } from 'react';
import backendConfig from '../../../config/agent.backends.json';
import { agentLabel } from '../../lib/agentLabel';
import type { AgentBackendSettings } from '../../types';
import { CanvasIcon } from '../CanvasIcons';
import ModelConnectionControl from './ModelConnectionControl';

type ModelChoice = { id: string; label: string };
type AcpModelOption = { value?: string; name?: string; options?: AcpModelOption[] };
type AcpModelInfo = {
  models?: { currentModelId?: string; availableModels?: { modelId: string; name?: string }[] };
  configOptions?: { id?: string; category?: string; currentValue?: string; options?: AcpModelOption[] }[];
};

function concrete(value?: string) {
  return typeof value === 'string' && !/^(auto|automatic|default)$/i.test(value.trim()) ? value.trim() : '';
}

export default function ExternalModelPicker({ settings, root, model, reportedModel, defaultModel, busy, canList, onChange }: {
  settings: AgentBackendSettings;
  root: string | null;
  model: string;
  reportedModel?: string;
  defaultModel?: string;
  busy: boolean;
  canList: boolean;
  onChange: (model: string) => void;
}) {
  const [choices, setChoices] = useState<ModelChoice[]>([]);
  const [inspected, setInspected] = useState('');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [manual, setManual] = useState(false);
  const name = agentLabel(settings.backend);
  const current = concrete(model) || concrete(reportedModel) || inspected || concrete(defaultModel);
  const label = choices.find(item => item.id === current)?.label ||
    (settings.backend === 'hermes' ? current.replace(/^[\w-]+:/, '') : current);
  const loadModels = async () => {
    const api = window.codenode;
    if (!api || loading) return;
    setLoading(true);
    setNotice('');
    try {
      const response = await api.backendControl(root, settings, 'inspect');
      if (!response.ok) throw new Error(response.error || '读取模型失败');
      const info = response.value as AcpModelInfo;
      const option = info.configOptions?.find(item => item.category === 'model' || item.id === 'model');
      const configured = (option?.options || []).flatMap(item => item.options || [item]).flatMap(item =>
        typeof item.value === 'string' ? [{ id: item.value, label: item.name || item.value }] : []);
      const available = configured.length ? configured : (info.models?.availableModels ?? []).map(item =>
        ({ id: item.modelId, label: item.name || item.modelId }));
      setInspected(concrete(option?.currentValue) || concrete(info.models?.currentModelId));
      setChoices(Array.from(new Map(available.map(item => [item.id, item])).values()));
      if (!available.length) setNotice(`${name} 未提供可选模型，可手动填写模型 ID。`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '读取模型失败');
    } finally {
      setLoading(false);
    }
  };
  // Only probe a stock CLI on open. Custom commands and MCP servers require an explicit action.
  const args = (backendConfig.defaultArgs as Record<string, string[]>)[settings.backend];
  const standard = settings.executable === backendConfig.commands[settings.backend] &&
    args?.length === settings.args.length && args.every((arg, index) => arg === settings.args[index]) &&
    !settings.acp?.mcpServers?.length;
  return <ModelConnectionControl label={label} backendName={name} busy={busy} onOpen={() => {
    setManual(false);
    if (canList && !current && standard) void loadModels();
  }}>
    <div className="agent-model-current">
      <CanvasIcon name="box" />
      <span>
        <strong title={current}>{label || (loading ? '正在读取模型…' : '未获取模型名称')}</strong>
        {label && <small>{concrete(model) || concrete(reportedModel) ? '当前会话' : `${name} 默认模型`}</small>}
      </span>
      {canList && <button type="button" disabled={busy || loading} onClick={() => void loadModels()}
        aria-label="读取可选模型" title="读取可选模型"><CanvasIcon name="refresh" /></button>}
    </div>
    {loading && label && <p role="status">正在读取模型…</p>}
    {notice && <p role="status">{notice}</p>}
    {!!choices.length && <div className="agent-model-list" aria-label="可选模型">
      {choices.map(item => <button key={item.id} type="button" disabled={busy || loading} title={item.id}
        aria-pressed={item.id === current} onClick={() => onChange(item.id)}>
        <span className="model-picker-label">{item.label}</span>
        {item.id === current && <CanvasIcon name="circleCheck" />}
      </button>)}
    </div>}
    {manual ? <form className="agent-model-manual" onSubmit={event => {
      event.preventDefault();
      const value = String(new FormData(event.currentTarget).get('model') || '').trim();
      if (value && !busy) { onChange(value); setManual(false); }
    }}>
      <input className="mm-input" name="model" aria-label="Agent 模型 ID" placeholder="模型 ID" autoFocus
        disabled={busy} maxLength={200} required defaultValue={model} />
      <button type="submit" disabled={busy}>使用</button>
    </form> : <button type="button" disabled={busy} onClick={() => setManual(true)}>
      <CanvasIcon name="edit" />手动输入模型 ID
    </button>}
  </ModelConnectionControl>;
}
