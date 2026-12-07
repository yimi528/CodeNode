import { useState, type ReactNode } from 'react';
import { useGoalControlStore } from '../store/goalControlStore';
import { useProjectStore } from '../store/projectStore';

export default function GoalDraftPanel({ root, initialObjective, onCreated, onCancel, resizeHandle }: {
  root: string | null;
  initialObjective: string;
  onCreated: (id: string) => void;
  onCancel: () => void;
  resizeHandle: ReactNode;
}) {
  const [title, setTitle] = useState(initialObjective.slice(0, 300));
  const [objective, setObjective] = useState(initialObjective);
  const [criteria, setCriteria] = useState('');
  const [scope, setScope] = useState('');
  const [exclusions, setExclusions] = useState('');
  const [maxTokens, setMaxTokens] = useState('');
  const [maxCost, setMaxCost] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function create() {
    if (busy || !root || !window.codenode || !title.trim() || !criteria.trim()) return;
    setBusy(true);
    setError('');
    try {
      const result = await window.codenode.goalCreate(root, {
        title: title.trim(),
        objective: objective.trim() || title.trim(),
        scope, exclusions,
        criteria: criteria.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
        maxTokens: maxTokens ? Number(maxTokens) : undefined,
        maxCostUsd: maxCost ? Number(maxCost) : undefined,
      });
      if (!result.ok || !result.value?.id) throw Error(result.error || '无法创建目标');
      await useGoalControlStore.getState().refresh(root);
      if (useProjectStore.getState().root === root) onCreated(result.value.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return <section className="overview-goal-editor overview-create-panel" aria-label={title.trim() || '新建目标'} onKeyDown={event => {
    if (event.key === 'Escape' && !busy) { event.preventDefault(); onCancel(); }
  }}>
    <form onSubmit={event => { event.preventDefault(); void create(); }}>
      <div className="goal-create-form draft-fields">
        <label className="draft-title">目标名称
          <input aria-label="Goal 标题" value={title} placeholder="例如：给任务列表加上搜索" maxLength={300} required autoFocus onChange={event => setTitle(event.target.value)} />
        </label>
        <div className="draft-columns">
          <label>预期成果 <small>选填</small>
            <textarea aria-label="Goal 目标" value={objective} onChange={event => setObjective(event.target.value)} placeholder="希望得到什么结果？" rows={3} />
          </label>
          <label>验收条件
            <textarea aria-label="验收条件" value={criteria} onChange={event => setCriteria(event.target.value)} placeholder="每行写一条，例如：输入关键词后只显示匹配的任务" rows={3} required />
          </label>
        </div>
        <details className="goal-create-advanced">
          <summary>范围与预算 <small>选填</small></summary>
          <div className="draft-columns">
            <label>包含范围<textarea aria-label="Goal 范围" value={scope} onChange={event => setScope(event.target.value)} rows={2} /></label>
            <label>排除项<textarea aria-label="Goal 排除项" value={exclusions} onChange={event => setExclusions(event.target.value)} rows={2} /></label>
            <label>Token 上限<input aria-label="Goal Token 预算" type="number" min="1" value={maxTokens} onChange={event => setMaxTokens(event.target.value)} /></label>
            <label>费用上限（USD）<input aria-label="Goal 费用预算 USD" type="number" min="0" step="any" value={maxCost} onChange={event => setMaxCost(event.target.value)} /></label>
          </div>
        </details>
        {error && <p role="alert">{error}</p>}
      </div>
      <footer className="draft-actions">
        <button type="button" aria-label="关闭目标编辑" disabled={busy} onClick={onCancel}>取消</button>
        <button className="goal-create-submit" type="submit" disabled={busy || !title.trim() || !criteria.trim()}>{busy ? '创建中…' : '创建目标'}</button>
      </footer>
    </form>
    {resizeHandle}
  </section>;
}
