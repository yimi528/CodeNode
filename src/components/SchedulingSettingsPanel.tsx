import { useEffect, useState } from 'react';
import schedulingUi from '../../config/ui.scheduling.json';
import type { SchedulingSettings } from '../types';
import { useProjectStore } from '../store/projectStore';
import { useSessionStore } from '../store/sessionStore';

const fields: { key: keyof SchedulingSettings; label: string }[] = [
  { key: 'concurrency', label: '子任务与模型请求并发上限' },
  { key: 'maxTasksPerRun', label: '每次运行子任务上限' },
  { key: 'maxBatchTasks', label: '单批子任务上限' },
  { key: 'warningPercent', label: '子任务配额预警百分比' },
  { key: 'maxAttemptsPerTask', label: '单任务尝试上限（含首次）' },
  { key: 'maxAttemptsPerRun', label: '每次运行尝试上限（含首次）' },
];

export default function SchedulingSettingsPanel() {
  const root = useProjectStore(state => state.root);
  const streaming = useSessionStore(state => state.streaming);
  const [settings, setSettings] = useState<SchedulingSettings>({ ...schedulingUi.defaults });
  const [busy, setBusy] = useState(true);
  const [group, setGroup] = useState('limits');
  const [message, setMessage] = useState('');
  useEffect(() => {
    let alive = true;
    setBusy(true); setMessage('');
    if (!window.codenode?.agentConfig) { setBusy(false); return; }
    void window.codenode.agentConfig(root).then(config => {
      if (alive) setSettings(config.scheduling || { ...schedulingUi.defaults });
    }).catch(error => { if (alive) setMessage(String(error)); }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [root]);
  const save = async () => {
    if (busy || streaming || !window.codenode?.schedulingSave) return;
    setBusy(true); setMessage('');
    try {
      const result = await window.codenode.schedulingSave(settings);
      if (result.ok && result.settings) { setSettings(result.settings); setMessage('已保存，下次任务生效。'); }
      else setMessage(result.error || '保存失败');
    } catch (error) { setMessage(String(error)); }
    finally { setBusy(false); }
  };
  return <div className="scheduling-settings">
    <label className="settings-row"><span>全局调度</span>
      <select aria-label="调度项目" value={group} onChange={e => setGroup(e.target.value)}>
        <option value="limits">并发与上限</option><option value="retry">重试与预警</option>
      </select>
    </label>
    {fields.map(({ key, label }, index) => <label className="settings-row" key={key} hidden={(index < 3) !== (group === 'limits')}>
      <span>{label}</span>
      <input aria-label={label} type="number" min={schedulingUi.limits[key].min} max={schedulingUi.limits[key].max}
        step="1" value={Number.isFinite(settings[key]) ? settings[key] : ''} disabled={busy || streaming}
        onChange={event => {
          const next = event.target.valueAsNumber;
          setSettings(previous => ({ ...previous, [key]:next }));
          setMessage('');
        }} />
    </label>)}
    <p className="settings-scope">适用于所有项目。子任务达到 {Math.ceil(settings.maxTasksPerRun * settings.warningPercent / 100) || 0}/{settings.maxTasksPerRun || 0} 时提醒，失败或启动后取消仍计入额度。</p>
    <button disabled={busy || streaming} onClick={() => void save()}>保存调度设置</button>
    {message && <p className="settings-scope" role="status">{message}</p>}
  </div>;
}
