import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import PipelineSteps from './PipelineSteps';
import { useExecution } from '../hooks/useExecution';
import { belongsTo, getThread } from '../lib/conversationThreads';
import { activityKey, executionRows, groupCalls, type Call, type Execution } from '../lib/execution';
import { useChatStore, ownsActiveView } from '../store/chatStore';
import { useGraphStore } from '../store/graphStore';
import { useProjectStore } from '../store/projectStore';
import { useSessionStore } from '../store/sessionStore';
import { useToolStore } from '../store/toolStore';
import { useUiStore } from '../store/uiStore';
import type { SessionMsg } from '../types';
import { CanvasIcon, type CanvasIconName } from './CanvasIcons';
import { labels, Overview } from './ExecutionHistory';
import ExecutionHistory from './ExecutionHistory';
import './ExecutionCanvas.css';

const icons: Record<Call['kind'], CanvasIconName> = {
  inspect: 'folder', edit: 'edit', command: 'terminal', approval: 'shield',
  input: 'keyboard', other: 'flow', unknown: 'flow',
};
const label = (call: Call) => call.name==='run_read_pipeline' ? '本地只读编排' : call.kind === 'other' ? call.name || '工具调用' : labels[call.kind];
const exceptional = (call: Call) => call.pipeline?.partial || call.pipeline?.truncated || ['failed','denied','conflict','waiting','unknown'].includes(call.status);

function CallList({ group, record, message }: { group: Call[]; record: Execution; message: SessionMsg }) {
  const [limit, setLimit] = useState(50);
  const paths = new Set(group.map(c => c.path).filter(Boolean));
  const files = record.files.filter(f => paths.has(f.path));
  return <>
    <h3>{label(group[0])} <span>{group.length}</span></h3>
    {group.slice(0, limit).map(call => <div className="ec-call" key={activityKey(call)}>
      <strong>{call.name || label(call)}</strong> · {call.status === 'passed' ? '成功' : labels[call.status]}
      {call.pipeline && <PipelineSteps data={call.pipeline}/>}
      {call.path && <code>{call.path}</code>}
      <small>{record.sourceAvailable && call.ref ? '运行日志第 ' + call.ref + ' 行' :
        call.seq ? '活动序号 ' + call.seq : '历史摘要'}{call.item ? ' · 第 ' + (call.item + 1) + ' 项' : ''}</small>
    </div>)}
    {group.length > limit && <button type="button" onClick={() => setLimit(limit + 50)}>再看 50 项 · 剩余 {group.length - limit}</button>}
    {files.length > 0 && <section><h3>同路径的本轮变更</h3>
      {files.map(f => <div key={f.path}>{f.path} · {labels[f.kind]}</div>)}
      {message.backendDiff && <small>完整补丁见本轮结果</small>}
    </section>}
  </>;
}

function showChat() {
  useUiStore.setState({ conversationOpen: true, conversationAutoHidden: false, sideTab: 'agent' });
}

function VerificationDraft({ record }: { record: Execution }) {
  const [target, setTarget] = useState('');
  const threadId = useSessionStore(s => s.threadId);
  const choices = [record.verification, record.acceptance].flatMap((r, index) =>
    r?.checks.filter(c => c.status !== 'passed').map(c =>
      [index ? '需求验收' : '代码校验', c.kind, c.path].filter(Boolean).join(' · ')) || []);
  if (record.files.length && record.acceptance?.status !== 'passed') choices.push('文件变更');
  if (record.files.some(f => f.current === 'changed') || record.rolledBack || ['changed','unknown'].includes(record.acceptance?.current || '')) choices.push('当前版本复验');
  if (!record.finishedAt || !choices.length || (!record.files.length && record.acceptance?.status === 'unconfigured' && !record.verification)) return null;
  const options = [...new Set(choices)];
  const gap = options.includes(target) ? target : options[0];
  const prepare = () => {
    const state = useSessionStore.getState();
    if (state.threadId !== threadId || state.streaming || !getThread(state, threadId)) return;
    const draft = getThread(state, threadId)?.draft || '';
    const line = '请针对运行 ' + record.runId + ' 补验「' + gap + '」，核对当前版本并列出验证依据和仍未覆盖的内容。';
    if (!draft.includes(line)) state.patchThread(threadId, { draft: draft ? draft + '\n\n' + line : line });
    showChat();
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('#conversation-panel .pp-input')?.focus());
  };
  return <div className="ec-verify">
    <select aria-label="选择补验项" value={gap} onChange={event => setTarget(event.target.value)}>
      {options.map(c => <option key={c}>{c}</option>)}
    </select>
    <button type="button" title="添加到草稿，由你确认后发送" onClick={prepare}>继续补验</button>
  </div>;
}

type Viewport = { id: string; selection: string; zoom: number; expanded: boolean; left: number; top: number };
type ViewMemory = MutableRefObject<Viewport | undefined>;

function Diagram({ record, message, view }: { record: Execution; message: SessionMsg; view: ViewMemory }) {
  const previous = view.current?.id === record.runId ? view.current : undefined;
  const [selection, select] = useState(previous?.selection ?? '');
  const [zoom, setZoom] = useState(previous?.zoom ?? 1);
  const [expanded, expand] = useState(previous?.expanded ?? false);
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    scroll.current?.scrollTo(previous?.left || 0, previous?.top || 0);
  }, []);
  useLayoutEffect(() => {
    const el = scroll.current;
    return () => {
      view.current = { id: record.runId, selection, zoom, expanded, left: el?.scrollLeft || 0, top: el?.scrollTop || 0 };
    };
  }, [record.runId, view, selection, zoom, expanded]);
  const groups = groupCalls(record.calls);
  const group = groups.find(g => activityKey(g[0]) === selection);
  const important = groups.filter(g => exceptional(g[0]));
  const running = !record.finishedAt && message.status === 'running';
  const rows = executionRows(groups);
  const hidden = !expanded && rows.length > 16;
  const visible = rows.filter((row, i) => !hidden || i >= rows.length - 10 || row.some(n => groups[n][0].status !== 'passed'));
  const jump = (call: Call) => {
    select(activityKey(call));
    requestAnimationFrame(() => document.querySelector('.ec-step[aria-pressed=true]')?.scrollIntoView({ block:'nearest', inline:'nearest' }));
  };
  return <>
    <div className="ec-controls">
      <span>{record.calls.filter(c => !['approval','input'].includes(c.kind)).length} 次调用</span>
      {record.partial && <span>记录不完整</span>}
      {!!important.length && <select aria-label="定位异常或等待" value="" onChange={e => jump(important[Number(e.target.value)][0])}>
        <option disabled value="">需关注 · {important.length}</option>
        {important.map(([call], i) => <option key={activityKey(call)} value={i}>{labels[call.status]} · {label(call)} {call.seq || call.ref}</option>)}
      </select>}
      <div className="ec-zoom">
        <button type="button" aria-label="缩小执行图" onClick={() => setZoom(z => Math.max(.6,z-.1))}>−</button>
        <button type="button" aria-label="重置执行图缩放" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
        <button type="button" aria-label="放大执行图" onClick={() => setZoom(z => Math.min(1.6,z+.1))}>+</button>
      </div>
    </div>
    <div className="ec-body">
      <div className="ec-scroll" ref={scroll}>
        <div className="ec-map" style={{ zoom }}>
          {rows.length > 16 && <button className="ec-expand" type="button" onClick={() => expand(!expanded)}>
            {expanded ? '折叠早期成功步骤' : '展开早期步骤 · ' + (rows.length-visible.length) + ' 组'}</button>}
          {visible.map(row => <div className="ec-row" key={activityKey(groups[row[0]][0])}>
            {row.map(i => {
              const calls = groups[i], first = calls[0];
              const key = activityKey(first);
              return <button key={key} type="button" className="ec-step" data-status={first.status}
                aria-pressed={selection === key} onClick={() => select(key)}>
                <CanvasIcon name={icons[first.kind] || 'flow'} />
                <span>{label(first)}{calls.length > 1 && ' × ' + calls.length}
                  <small>{first.pipeline?.partial || first.pipeline?.truncated ? '结果不完整' : first.status === 'passed' ? '成功' : labels[first.status]}{calls.length === 1 && first.path && ' · ' + first.path}</small>
                </span>
              </button>;
            })}
          </div>)}
          <div className="ec-row">
            <button type="button" className="ec-step ec-result" aria-pressed={!group} onClick={() => select('')}>
              <CanvasIcon name="layout" /><span>{running ? '当前进度' : '本轮结果'}
                <small>{running ? '等待核对' : record.files.length + ' 个文件 · ' + (labels[record.state] || '待核对')}</small></span>
            </button>
          </div>
        </div>
      </div>
      <div className="execution-history ec-details" key={group ? selection : 'result'}>
        {group ? <>
          <button type="button" className="eh-configure" onClick={() => select('')}>返回本轮结果</button>
          <CallList group={group} record={record} message={message}/>
        </> : <>
          <Overview record={record} message={message}/>
          <VerificationDraft record={record}/>
        </>}
      </div>
    </div>
  </>;
}

function Turn({ root, message, close, view }: { root: string; message: SessionMsg; close: () => void; view: ViewMemory }) {
  const run = message.run!;
  const active = useChatStore(s => s.inflight.has(run.id) && ownsActiveView(run.id)) && message.status === 'running';
  const request = useToolStore(s => s.current);
  const record = useExecution(root, run.id, active);
  const auto = useUiStore(s => s.preferences.autoExecutionCanvas);
  const title = useSessionStore(s => {
    const prompt = s.messages[s.messages.indexOf(message) - 1];
    return prompt?.role === 'user' && belongsTo(prompt,s.threadId) ? prompt.content.trim().split('\n')[0].slice(0,120) : '';
  });
  const plan = useSessionStore(s => s.planRunId === run.id ? s.plan : null);
  return <section className="ec-view" aria-label="本轮执行" onDrop={e => { e.preventDefault(); e.stopPropagation(); }}
    onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
    <header>
      <strong><CanvasIcon name="flow"/> 本轮执行</strong>
      {title && <span className="ec-title" title={title}>{title}</span>}
      <button type="button" onClick={close}>工作流</button>
      <ExecutionHistory/>
      {active && request?.requestId === run.id && <button type="button" className="ec-attention" onClick={() => {
        if (useToolStore.getState().current?.id !== request.id || !ownsActiveView(run.id)) return;
        showChat();
        requestAnimationFrame(() => document.querySelector<HTMLElement>('.tool-dialog')?.focus());
      }}>{request.type === 'confirm' ? '处理审批' : '回答问题'}</button>}
      {active && <button type="button" className="ec-stop" onClick={() => {
        if (ownsActiveView(run.id)) useChatStore.getState().stop(run.id);
      }}>停止本轮</button>}
    </header>
    {!!plan?.length && <details className="ec-plan"><summary>计划 · {plan.length} 步</summary>
      {plan.map((step,i) => <div key={i}>{step.step}</div>)}</details>}
    {record ? <Diagram record={record} message={message} view={view}/> :
      <p role="status">{record === null && !active ? '运行记录不可用，请从执行记录核对。' : '等待本轮执行记录…'}</p>}
    <footer>
      <label><input type="checkbox" checked={auto} onChange={e => useUiStore.getState().updatePreferences({ autoExecutionCanvas: e.target.checked })}/> 空闲时自动显示</label>
      <span>虚线表示记录顺序</span>
    </footer>
  </section>;
}

export default function ExecutionCanvas() {
  const button = useRef<HTMLButtonElement>(null);
  const view = useRef<Viewport | undefined>(undefined);
  const root = useProjectStore(s => s.root);
  const activeId = useSessionStore(s => s.activeId);
  const thread = useSessionStore(s => s.threadId);
  const message = useSessionStore(s => {
    for (let i = s.messages.length - 1; i >= 0; i--) {
      const m = s.messages[i];
      if (m.role === 'assistant' && m.run?.id && belongsTo(m, thread)) return m;
    }
    return undefined;
  });
  const id = message?.run?.id;
  const scope = JSON.stringify([root, activeId, thread]);
  const [visible, show] = useState('');
  useEffect(() => {
    view.current = undefined;
    show('');
  }, [scope]);
  useEffect(() => {
    if (!id || !ownsActiveView(id)) return;
    const ui = useUiStore.getState();
    const session = useSessionStore.getState();
    if (!ui.preferences.autoExecutionCanvas || ui.stageReplayOpen || ui.sideTab !== 'agent' ||
        ui.appPage !== 'workbench' || ui.preferences.workbenchView === 'overview' || ui.settingsOpen || ui.dockOpen ||
        useGraphStore.getState().nodes.length || getThread(session,thread)?.draft || document.querySelector('dialog[open]')) return;
    show(scope);
  }, [id, scope, thread]);
  if (!root || !message || !id) return null;
  const host = button.current?.closest('.canvas-wrap');
  return <>
    <button ref={button} type="button" data-tip-heading="本轮执行" aria-description="查看本轮实际调用、等待项和核对结果。" className="canvas-run-trigger" onClick={() => show(scope)}><CanvasIcon name="flow"/>本轮执行</button>
    {visible === scope && host && createPortal(<Turn key={scope + id} view={view} root={root} message={message} close={() => show('')}/>, host)}
  </>;
}
