import { useEffect, useRef, useState } from 'react';
import PipelineSteps from './PipelineSteps';
import { useExecution } from '../hooks/useExecution';
import { executionVerdict, groupCalls, type Execution } from '../lib/execution';
import { belongsTo } from '../lib/conversationThreads';
import { messageFileChanges } from '../lib/fileChanges';
import { CanvasIcon } from './CanvasIcons';
import { useSessionStore } from '../store/sessionStore';
import { useProjectStore } from '../store/projectStore';
import { useReplayStore } from '../store/replayStore';
import { useUiStore } from '../store/uiStore';
import type { SessionMsg } from '../types';
import './ExecutionHistory.css';
import RunTemplate from './RunTemplate';

export const labels: Record<string, string> = {
  approval: '审批请求', input: '用户提问', resolved: '已处理', denied: '已拒绝', waiting: '等待处理', running: '执行中',
  COMPLETED: '运行结束', FAILED: '运行失败', CANCELLED: '已取消', LIMIT_REACHED: '达到上限', INTERRUPTED: '已中断',
  passed: '通过', failed: '失败', unknown: '待核对', conflict: '结果冲突', partial: '部分完成',
  not_run: '未执行', unconfigured: '需求未验收', disabled: '已关闭', cancelled: '已取消', stale: '已失效',
  timed_out: '超时', not_supported: '不支持', added: '新增', deleted: '删除', modified: '修改', observed: '记录到写入',
  inspect: '查找与读取', edit: '编辑', command: '执行命令', other: '工具调用',
};
function checkLabel(kind: string | null) {
  switch (kind) {
    case 'artifact': return '必需产物';
    case 'command': return '验收命令';
    case 'syntax': return '语法检查';
    case 'test': return '测试';
    case 'lint': return '代码规范';
    default: return kind || '检查项';
  }
}

function ResultIcon({ status }: { status: string }) {
  const ok = status === 'passed' || status === 'good';
  const bad = ['failed', 'bad', 'conflict', 'timed_out'].includes(status);
  return <span className="eh-mark" data-tone={ok ? 'good' : bad ? 'bad' : status === 'neutral' ? 'neutral' : 'warn'}>
    <CanvasIcon name={ok ? 'circleCheck' : bad ? 'warning' : 'clock'} />
  </span>;
}

function Checks({ title, report, original }: {
  title: string; report: Execution['verification']; original: SessionMsg['codeVerification'] | SessionMsg['taskAcceptance'];
}) {
  const status = report?.status;
  const checks = report?.checks ?? [];
  const value = status === 'unconfigured' ? '未配置规则' : status === 'passed' && checks.length
    ? checks.length + ' 项通过' : status ? labels[status] || '待核对' : '无记录';
  const line = <span className="eh-line">
    <ResultIcon status={status || 'neutral'} />
    <span className="eh-name">{title}</span>
    <span className="eh-value">{value}</span>
  </span>;
  if (!checks.length) return <div className="eh-check">{line}</div>;
  return <details className="eh-check" open={status === 'failed' || checks.some(c => c.phase === 'before')}>
    <summary>{line}<CanvasIcon name="chevron" /></summary>
    <div className="eh-check-list">{checks.map((check, index) => {
      const entry = original?.checks[index];
      const matches = entry && entry.status === check.status && (entry.path ?? null) === check.path &&
        (entry.kind ?? null) === check.kind && (entry.exitCode ?? null) === check.exitCode &&
        ('phase' in entry ? entry.phase ?? 'unknown' : 'unknown') === check.phase;
      const expected = check.phase === 'before' && check.status === 'passed';
      return <div key={index}>
        <div className="eh-line">
          <span className="eh-name">{check.phase === 'before' ? '修改前复现' : check.phase === 'after' ? '修改后验收' : checkLabel(check.kind)}
            {check.path && <code> {check.path}</code>}</span>
          <span className="eh-value">{expected ? '已复现预期错误' : labels[check.status] || '待核对'}</span>
        </div>
        {check.exitCode != null && <small>退出码 {check.exitCode}</small>}
        {matches && entry.output && <details className="eh-output"><summary>查看输出</summary>
          <pre>{entry.output}{entry.truncated && '\n… 已截断'}</pre></details>}
      </div>;
    })}</div>
  </details>;
}

function Patch({ diff }: { diff: string }) {
  return <pre className="eh-diff">{diff.split('\n').map((line, i) =>
    <span key={i} className={line.startsWith('+') ? 'eh-added' : line.startsWith('-') ? 'eh-removed' : undefined}>{line}{'\n'}</span>)}</pre>;
}

function Files({ record, message }: { record: Execution; message: SessionMsg }) {
  const reviews = new Map(messageFileChanges(message).map(file => [file.path, file.reviews]));
  if (!record.files.length && !message.backendDiff) return null;
  return <section>
    <h3>文件变更 <span>{record.files.length}</span></h3>
    {record.snapshot === 'observed' && <p className="eh-note">仅列出已上报的写入，未核对最终差异。</p>}
    {record.files.map(file => {
      const history = reviews.get(file.path) ?? [];
      const row = <span className="eh-line">
        <span className="eh-kind" data-kind={file.kind}>{labels[file.kind] || '未知'}</span>
        <code className="eh-name">{file.path}</code>
        {record.finishedAt && <small data-current={file.current}>{file.current === 'changed' ? '已变化' :
          file.current === 'matched' ? '版本一致' : '版本未知'}</small>}
      </span>;
      if (!history.length) return <div className="eh-file" key={file.path}>{row}</div>;
      return <details className="eh-file" key={file.path}>
        <summary>{row}<CanvasIcon name="chevron" /></summary>
        {history.map((review, i) => <div key={i}>
          {history.length > 1 && <small>第 {i + 1} 次修改</small>}
          <Patch diff={review.diff} />
          {review.truncated && <small>差异已截断</small>}
        </div>)}
      </details>;
    })}
    {message.backendDiff && <details className="eh-output"><summary><CanvasIcon name="chevron" />查看代码差异</summary>
      <Patch diff={message.backendDiff} /></details>}
  </section>;
}

export function Overview({ record, message }: { record: Execution; message: SessionMsg }) {
  const verdict = executionVerdict(record, message.status === 'running', !!(record.rolledBack || message.run?.rolledBackAt));
  const notes = [
    record.partial && '部分执行记录缺失',
    !record.sourceAvailable && '原始记录不可用，当前显示历史摘要',
    record.removed ? '项目历史摘要已移除，当前仅查看运行日志' : record.finishedAt && !record.saved && '摘要未保存，当前显示运行日志',
    record.snapshot === 'partial' && '工作区快照不完整',
  ].filter(Boolean);
  return <>
    <div className="eh-verdict" role="status" data-tone={verdict.tone}>
      <ResultIcon status={verdict.tone} />
      <div><strong>{verdict.title}</strong><p>{verdict.note}</p></div>
    </div>
    {notes.length > 0 && <p className="eh-note">{notes.join('。')}。</p>}
    {record.finishedAt && (record.verification ||
      (record.acceptance && record.acceptance.status !== 'unconfigured')) && <section>
      <h3>当时的检查结果</h3>
      <Checks title="代码校验" report={record.verification} original={message.codeVerification} />
      {(record.acceptance && record.acceptance.status !== 'unconfigured') &&
        <Checks title="需求验收" report={record.acceptance} original={message.taskAcceptance} />}
    </section>}
    {record.acceptance?.current==='matched' && <p className="eh-note">已核对验收输入，内容与当时一致。未重新运行检查。</p>}
    <Files record={record} message={message} />
    {!!record.decisions?.length && <section><h3>引用的项目决定 <span>{record.decisions.length}</span></h3>
      {record.decisions.map(d => <div key={d.id} className="eh-line"><code className="eh-name">{d.id}</code>
        <small>第 {d.revision} 版{!d.currentRevision ? '，当前版本未知' : d.currentRevision !== d.revision ?
          '，已更新至第 ' + d.currentRevision + ' 版' : '，版本一致'}</small></div>)}
    </section>}
  </>;
}

const agentNames: Record<string, string> = { builtin: '内置 Agent', codex: 'Codex', claude: 'Claude Code', gemini: 'Gemini' };
const dateLabel = (time: number) => new Date(time).toLocaleString('zh-CN', {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});

export function RunDetails({ root, id, message, onReplay }: {
  root: string; id: string; message: SessionMsg; onReplay: () => void;
}) {
  const record = useExecution(root, id, message.status === 'running');
  const [selected, select] = useState<number | null>(null);
  const running = message.status === 'running';
  const [limit, setLimit] = useState(80);
  const [converting,convert]=useState(false);
  if (!record) return <>
    <p role="status">{record === undefined || running ? '正在读取运行记录…' : '没有找到这轮记录，请在运行面板核对历史。'}</p>
    <footer><button className="eh-replay" type="button" onClick={onReplay}>查看运行与恢复</button></footer>
  </>;
  if (converting) return <RunTemplate root={root} record={record} back={()=>convert(false)}/>;
  const groups = groupCalls(record.calls);
  const group = selected == null ? null : groups[selected];
  const backend = record.backend || '未知后端';
  const state = record.finishedAt ? labels[record.state] || '待核对' : running ? '执行中' : '缺少结束记录';
  return <>
    <div className="eh-meta">
      <span>{agentNames[backend] || backend}</span>
      <span>{message.run!.startedAt ? dateLabel(message.run!.startedAt) : '项目记录 · ' + id}</span>
      <span>{state}</span>
    </div>
    <div className="eh-body">
      {groups.length > 0 && <aside>
        <button type="button" className="eh-overview" aria-pressed={!group} onClick={() => select(null)}>
          <CanvasIcon name="layout" />本轮结果
        </button>
        <h3>执行过程</h3>
        <nav aria-label="执行活动（按记录顺序）">
          {groups.map(([call, ...rest], i) => <button key={i} type="button" aria-pressed={i === selected}
            onClick={() => { select(i); setLimit(80); }}>
            <ResultIcon status={call.status} />
            <span>{labels[call.kind] || '工具调用'}{rest.length > 0 && ' × ' + (rest.length + 1)}
              {call.status !== 'passed' && <small>{labels[call.status]}</small>}
            </span>
          </button>)}
        </nav>
      </aside>}
      <div className="eh-content" key={group ? selected : 'overview'} tabIndex={0}>
        {group ? <>
          <h3>{labels[group[0].kind]} <span>{group.length}</span></h3>
          {group.slice(0, limit).map((call, i) => <div key={i} className="eh-call">
            <div className="eh-line"><ResultIcon status={call.status} />
              <code className="eh-name">{call.name || labels[call.kind]}{call.path ? ' · ' + call.path : ''}</code>
              <span className="eh-value">{call.status === 'passed' ? '成功' : labels[call.status]}</span>
            </div>
            {call.pipeline && <PipelineSteps data={call.pipeline}/>}
            {record.sourceAvailable && call.ref && <small>日志第 {call.ref} 行，第 {(call.item ?? 0) + 1} 项</small>}
          </div>)}
          {limit < group.length && <button type="button" className="eh-configure" onClick={() => setLimit(limit + 80)}>继续查看（剩余 {group.length - limit} 项）</button>}
          {!record.sourceAvailable && <p className="eh-note">原始记录已不可用，当前显示历史摘要。</p>}
        </> : <Overview record={record} message={message} />}
      </div>
    </div>
    <footer>
      <details className="eh-info"><summary><CanvasIcon name="properties" />运行信息</summary>
        <div>运行编号　<code>{record.runId}</code>
          {record.finishedAt && <div>结束时间　{new Date(record.finishedAt).toLocaleString()}</div>}
          {record.historySources?.map(id=><div key={id}>交接来源　<code>{id}</code></div>)}
          {record.resumedFrom && <div>续自　<code>{record.resumedFrom}</code></div>}
        </div>
      </details>
      {record.finishedAt && !running && record.calls.some(c=>c.status==='passed') &&
        <button type="button" className="eh-replay rt-open" onClick={()=>convert(true)}>生成工作流模板</button>}
      <button type="button" className="eh-replay" onClick={onReplay}>查看运行与恢复<CanvasIcon name="chevron" /></button>
    </footer>
  </>;
}

function HistoryDialog({ root, messages, titles, close }: {
  root: string; messages: SessionMsg[]; titles: Map<string, string>; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setId] = useState(messages[0].run!.id);
  const message = messages.find(m => m.run?.id === selected) ?? messages[0];
  const id = message.run!.id;
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog className="execution-history" aria-label="执行记录" ref={dialog} onCancel={close}
    onKeyDown={event => event.stopPropagation()} onDrop={event => event.preventDefault()}>
    <header>
      <div className="eh-top"><CanvasIcon name="checkpoints" />执行记录
        <button type="button" className="eh-close" aria-label="关闭执行记录" onClick={close}>
          <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5L15 15M5 15L15 5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
        </button>
      </div>
      <div className="eh-task">
        <h2 title={titles.get(id)}>{titles.get(id) || '第 ' + (messages.length - messages.indexOf(message)) + ' 轮任务'}</h2>
        <label className="eh-switch">
          {messages.length > 1 ? '切换记录' : '第 1 轮'}{messages.length > 1 && <CanvasIcon name="chevron" />}
          <select disabled={messages.length === 1} aria-label="当前对话的运行" value={id} onChange={event => setId(event.target.value)}>
            {messages.map((m, i) => <option key={m.run!.id} value={m.run!.id}>
              第 {messages.length - i} 轮　{titles.get(m.run!.id) || dateLabel(m.run!.startedAt)}
            </option>)}
          </select>
        </label>
      </div>
    </header>
    <RunDetails key={id} root={root} id={id} message={message} onReplay={() => {
      close();
      useReplayStore.getState().setRunId(id);
      useUiStore.getState().openDock('runs');
    }} />
  </dialog>;
}

export default function ExecutionHistory() {
  const [open, setOpen] = useState(false);
  const root = useProjectStore(s => s.root);
  const activeId = useSessionStore(s => s.activeId);
  const threadId = useSessionStore(s => s.threadId);
  const messages = useSessionStore(s => s.messages);
  const thread = messages.filter(m => belongsTo(m, threadId));
  const runs = thread.filter(m => m.role === 'assistant' && m.run?.id).reverse();
  // Titles are derived only from this conversation. Never copy a prompt to disk.
  const titles = new Map<string, string>();
  if (open) thread.forEach((message, i) => {
    const prompt = thread[i - 1];
    if (message.run?.id && prompt?.role === 'user' && !prompt.compaction)
      titles.set(message.run.id, prompt.content.trim().split('\n')[0].slice(0, 64));
  });
  useEffect(() => setOpen(false), [root, activeId, threadId]);
  if (!root || !runs.length) return null;
  return <>
    <button type="button" data-tip-heading="执行记录" aria-description="按对话选择运行，核对当时的变更与检查。" className="canvas-run-trigger" onClick={() => setOpen(true)}><CanvasIcon name="clock" />执行记录</button>
    {open && <HistoryDialog key={JSON.stringify([root,activeId,threadId])} root={root} messages={runs} titles={titles} close={() => setOpen(false)} />}
  </>;
}
