import { useEffect, useRef, useState } from 'react';
import { CanvasIcon, type CanvasIconName } from './CanvasIcons';
import { labels, RunDetails } from './ExecutionHistory';
import { useProjectStore } from '../store/projectStore';
import { useGoalControlStore } from '../store/goalControlStore';
import { useReplayStore } from '../store/replayStore';
import { useSessionStore } from '../store/sessionStore';
import { useUiStore } from '../store/uiStore';
import { isSending } from '../store/chatStore';
import { useSending } from '../lib/useSending';
import { openRecentProject } from '../lib/projectActions';
import { taskPriorityLabel } from '../lib/goalTaskPriority';
import {waitingHours, type InboxRow, type InboxRun, type Category} from '../lib/taskInbox';
import {handoff, prompts} from '../lib/inboxHandoff';

export const categoryIcons: Record<Category, CanvasIconName> = {
  decision:'question', blocked:'warning', review:'circleCheck', watch:'clock', normal:'flow',
};
const dateTime = (ts: number) => ts ? new Date(ts).toLocaleString('zh-CN', {hour12:false}) : '时间未知';
const statusLabel = (status?: string) => status === 'passed' ? '当时通过' : status === 'unconfigured' ? '未配置' :
  status === 'unknown' ? '未确认' : status && labels[status] || '无记录';

function CheckLine({name, report}: {name: string; report: InboxRun['acceptance']}) {
  return <div className="inbox-fact">
    <span>{name}</span><strong data-result={report?.status}>{statusLabel(report?.status)}
      {report && report.checks > 0 && <small> · {report.checks} 项{report.failed ? '，' + report.failed + ' 项失败' : ''}</small>}
    </strong>
  </div>;
}

function Evidence({row}: {row: InboxRow}) {
  const {task, goal, run, external} = row;
  const coverage = task?.coverage || goal?.coverage;
  const proofs = task?.evidence || goal?.evidence || [];
  const criteria = task?.criteria.length ? task.criteria : goal?.criteria || [];
  if (row.codex) {
    const turn = row.codex.evidence;
    return <>
      <section>
        <h3>最近一轮的证据</h3>
        {!turn ? <p className="inbox-muted">未取得本机轮次记录。请在 Codex 查看原会话。</p> : <>
          <div className="inbox-fact"><span>本轮开始</span><strong>{dateTime(turn.startedAt)}</strong></div>
          {!!turn.finishedAt && <div className="inbox-fact"><span>本轮结束</span><strong>{dateTime(turn.finishedAt)}</strong></div>}
          <div className="inbox-fact"><span>命令退出码为 0</span><strong>{turn.succeeded} / {turn.commands}</strong></div>
          {!!turn.failed && <p className="inbox-caution">记录到 {turn.failed} 次命令异常，后续可能已修复。</p>}
          <div className="inbox-fact"><span>上报文件修改</span><strong>{turn.changes} 次</strong></div>
          <div className="inbox-files">{turn.files.map(file=><div key={file}><code>{file}</code></div>)}</div>
          <p className="inbox-muted">只统计最近 24 条操作，最多展示 5 个项目内路径。命令退出码不能证明需求已通过验收。</p>
        </>}
      </section>
      <section><h3>验收状态</h3><p>未独立核验，请回原会话核对交付内容。</p></section>
    </>;
  }
  return <>
    <section>
      <h3>成果与证据</h3>
      {task?.summary && <p>{task.summary}</p>}
      {external && <p>{external.outcome || '快照未提供成果说明。'}</p>}
      {external?.evidence.map((entry, index) => <p className="inbox-proof" key={index}>{entry}</p>)}
      {run && run.fileCount > 0 && <div className="inbox-files">
        {run.files.map((file,i) => <div key={i}><span>{labels[file.kind] || '记录'}</span><code>{file.path}</code></div>)}
        {run.fileCount > run.files.length && <small>另有 {run.fileCount - run.files.length} 个文件，可查看完整运行。</small>}
      </div>}
      {proofs.map((proof,i) => <div className="inbox-proof" key={i}>
        <div className="inbox-fact"><span>{proof.criterion}</span>
          <strong data-result={proof.current === 'valid' ? 'passed' : proof.current === 'stale' ? 'stale' : undefined}>
            {proof.current === 'valid' ? '当前有效' : proof.current === 'unknown' ? '无法核对' :
              proof.current === 'stale' ? '已失效' : statusLabel(proof.status)}
          </strong></div>
        <small>{dateTime(proof.checkedAt)}{proof.runId && ' · ' + proof.runId}</small>
      </div>)}
      {run?.activity && <div className="inbox-proof">
        <div className="inbox-fact">
          <span>{run.failedCalls ? '最近一次工具异常' : '最近活动'}</span>
          <strong>{labels[run.activity.kind] || '工具调用'} · {labels[run.activity.status] || '未知'}</strong>
        </div>
        <small>{[run.activity.name, run.activity.path].filter(Boolean).join(' · ')}</small>
      </div>}
      {!proofs.length && !run?.fileCount && !run?.activity && !task?.summary && !external && <p className="inbox-muted">暂无可展示的成果或文件记录。</p>}
      {run?.sourceChanged && <p className="inbox-caution">日志内容已变化，未合并后续事件。</p>}
      {run?.partial && <p className="inbox-caution">运行证据不完整，仅展示保留的记录。</p>}
      {run?.rolledBack && <p className="inbox-caution">检测到回滚，请重新核对当前版本。</p>}
    </section>
    <section>
      <h3>验收状态</h3>
      {criteria.length > 0 && <ul>{criteria.map((criterion,i) => <li key={i}>{criterion}</li>)}</ul>}
      {external ? <div className="inbox-fact"><span>快照声明</span><strong>{statusLabel(external.acceptance)}</strong></div> :
        <>
          {run && <CheckLine name="代码校验" report={run.verification} />}
          {run && <CheckLine name="运行时需求验收" report={run.acceptance} />}
          {run?.acceptance?.current && <div className="inbox-fact"><span>当前验收输入</span>
            <strong data-result={run.acceptance.current === 'changed' ? 'stale' : undefined}>
              {({changed:'已变化',matched:'与验收时一致',unknown:'无法确认'})[run.acceptance.current]}</strong></div>}
          {coverage && <div className="inbox-fact"><span>{task ? '任务' : '目标'}有效证据</span>
            <strong data-result={coverage.status === 'valid' ? 'passed' : coverage.status}>
              {coverage.valid} / {coverage.total} 项{coverage.status === 'unknown' ? ' · 未能完整核对' : ''}</strong></div>}
        </>}
      <p className="inbox-muted">{external ? '外部快照未连接源项目，CodeNode 未核验证据。' :
        '依据已有检查记录和当前文件核对，未重新执行命令。'}</p>
    </section>
    {!external && <section>
      <h3>记录来源</h3>
      {task && <div className="inbox-fact"><span>负责人</span><strong>{task.owner || 'main'} · {taskPriorityLabel(task.priority)}优先级</strong></div>}
      {run && <div className="inbox-fact"><span>运行编号</span><code>{run.runId}</code></div>}
      {run && <div className="inbox-fact"><span>后端</span><strong>{run.backend === 'builtin' ? '内置 Agent' : run.backend || '未记录'}</strong></div>}
      {run && <div className="inbox-fact"><span>已记录活动</span><strong>{run.callCount} 项{run.failedCalls > 0 && '，异常 ' + run.failedCalls + ' 项'}</strong></div>}
      <div className="inbox-fact"><span>{task ? '任务运行中的人工答复' : goal ? '目标决定与人工复核' : '运行中的人工答复'}</span>
        <strong>{row.interventions} 次</strong></div>
      <div className="inbox-fact"><span>最近更新</span><strong>{dateTime(row.updatedAt)}</strong></div>
    </section>}
  </>;
}

function CodexAction({id}:{id:string}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const open = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await window.codenode?.openCodexThread(id);
      if (!result?.ok) setError(result?.error || '会话已变化，请刷新后再试。');
    } catch { setError('打开原会话失败，请检查 Codex 桌面端。'); }
    finally { setBusy(false); }
  };
  return <>
    <div className="inbox-actions">
      <button onClick={() => void open()} disabled={busy}>{busy ? '正在核对会话…' : '回到 Codex'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </>;
}

function useHandoff(row: InboxRow) {
  const [excerpt,setExcerpt] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const summary = handoff(row,excerpt);
  useEffect(()=>{setExcerpt(''); setError('');},[row.codex?.updatedAt]);
  const [copied,setCopied] = useState('');
  useEffect(()=>{
    if (!copied) return;
    const timer = window.setTimeout(()=>setCopied(''),2500);
    return ()=>window.clearTimeout(timer);
  },[copied]);
  const copy = async () => {
    try {
      const result = await window.codenode?.copyMessage(summary.text);
      setCopied(result?.ok ? '已复制' : '请手动复制');
    } catch { setCopied('请手动复制'); }
  };
  const showProgress = async () => {
    if (!row.codex || busy) return;
    setError(''); setCopied('');
    if (excerpt) {setExcerpt('');return;}
    setBusy(true);
    try {
      const result = await window.codenode?.codexProgress(row.codex.id);
      if (result?.ok && result.excerpt) setExcerpt(result.excerpt);
      else setError(result?.error || '请刷新后重新查看。');
    } catch { setError('未能读取本轮进展。'); }
    finally { setBusy(false); }
  };
  return {summary,copy,copied,excerpt,showProgress,busy,error};
}

function RecordDialog({root, run, close}: {root:string; run:InboxRun; close:()=>void}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="execution-history" aria-label="收件箱运行证据" onCancel={close}>
    <header><div className="eh-top"><CanvasIcon name="checkpoints"/>运行证据
      <button className="eh-close" aria-label="关闭运行证据" onClick={close}>×</button>
    </div></header>
    <RunDetails root={root} id={run.runId} message={{role:'assistant',content:'',status:'done',run:{id:run.runId,startedAt:run.startedAt}}}
      onReplay={() => {
        close();
        useReplayStore.getState().setRunId(run.runId);
        useUiStore.getState().setAppPage('workbench');
        useUiStore.getState().openDock('runs');
      }} />
  </dialog>;
}

function InboxActions({row}: {row:InboxRow}) {
  const {project, goal, task, decision, run} = row;
  const root = useProjectStore(s => s.root);
  const sending = useSending();
  const streaming = useSessionStore(s => s.streaming);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [record,setRecord] = useState(false);
  const switching = project.root !== root;
  const locked = switching && (streaming || sending);
  const open = async (action:'goal'|'record'|'live') => {
    if (busy || locked || !project.root) return;
    setError('');
    setBusy(true);
    try {
      if (switching && (isSending() || !await openRecentProject({root:project.root, file:project.file}))) {
        setError('未切换项目。请检查目录或当前项目的保存状态。');
        return;
      }
      const ui = useUiStore.getState();
      if (useProjectStore.getState().root !== project.root || ui.appPage !== 'inbox') return;
      ui.closeDock();
      if (action === 'record') { setRecord(true); return; }
      ui.setSideTab('agent');
      ui.setAppPage('workbench');
      if (action === 'goal' && goal) {
        ui.updatePreferences({workbenchView:'overview'});
        useGoalControlStore.setState({inboxTarget:{
          root:project.root, goalId:goal.id, taskId:task?.id, decisionId:decision?.id,
          section:row.category === 'review' ? 'acceptance' : !task && goal.budget.exhausted ? 'budget' : undefined,
        }});
        if (!switching) void useGoalControlStore.getState().refresh(project.root);
      } else {
        ui.updatePreferences({workbenchView:'conversation'});
        useUiStore.setState({conversationOpen:true, conversationAutoHidden:false});
      }
    } finally { setBusy(false); }
  };
  const live = run?.waiting && row.category === 'decision' && !decision;
  const prefix = switching ? '切换项目并' : '';
  const label = decision ? '查看决定' : row.category === 'review' ? '查看验收' : task ? '查看任务' : '查看目标';
  return <>
    <div className="inbox-actions">
      {live && <button disabled={busy || locked} onClick={() => void open('live')}>回到工作台答复</button>}
      {goal && <button disabled={busy || locked} onClick={() => void open('goal')} title={prefix+label} aria-label={prefix+label}>
        {label}{switching && <CanvasIcon name="open"/>}</button>}
      {run && <button disabled={busy || locked} onClick={() => void open('record')}
        title={prefix+'查看运行证据'} aria-label={prefix+'查看运行证据'}>运行证据{switching && <CanvasIcon name="open"/>}</button>}
    </div>
    {locked && <p role="status">当前项目有运行中的任务，结束后可切换项目。</p>}
    {error && <p role="alert">{error}</p>}
    {record && run && root && !switching && <RecordDialog root={root} run={run} close={() => setRecord(false)} />}
  </>;
}

type Props = {
  row:InboxRow; back:()=>void; confirm:()=>void; notice:string; toggleRead:()=>void; read:boolean;
  navigate:(direction:-1|1)=>void; first:boolean; last:boolean;
};

export default function InboxDetail({row,back,confirm,notice,toggleRead,read,navigate,first,last}: Props) {
  const {project,goal,task,category,external} = row;
  const {summary,copy,copied,excerpt,showProgress,busy,error} = useHandoff(row);
  const hours = waitingHours(row,Date.now());
  const coverage = (task || goal)?.coverage;
  const info = [
    task && task.priority !== 'normal' && taskPriorityLabel(task.priority),
    !!row.downstream && '影响 ' + row.downstream + ' 项任务',
    hours > 0 && !external && category !== 'normal' && '已等 ' + hours + ' 小时',
  ].filter(Boolean);
  const actionable = category !== 'normal';
  const primary = actionable ? summary.values[2] : summary.values[0];
  return <article className="inbox-detail" data-category={category} aria-label="任务详情">
    <header className="inbox-reader-tools">
      <button className="inbox-back" onClick={back} title="返回列表 (Esc)" aria-label="返回列表"><CanvasIcon name="chevron"/>返回</button>
      <button onClick={()=>void copy()} aria-label="复制交接摘要" title="仅复制交接摘要到剪贴板">
        <CanvasIcon name="duplicate"/><span role="status">{copied || '复制交接'}</span>
      </button>
      <button className="inbox-prev" disabled={first} aria-label="上一项" title="上一项" onClick={()=>navigate(-1)}><CanvasIcon name="chevron"/></button>
      <button className="inbox-next-task" disabled={last} aria-label="下一项" title="下一项" onClick={()=>navigate(1)}><CanvasIcon name="chevron"/></button>
    </header>
    <div className="inbox-reader-body">
      <div className="inbox-origin">
        <span title={project.root}>{project.name}</span>
        <span>{row.label}</span>
        {row.codex && <span>Codex</span>}
        {external && <span>快照 · {dateTime(row.updatedAt)}</span>}
        {info.length > 0 && <span>{info.join(' · ')}</span>}
      </div>
      <h2>{row.title}</h2>
      <p className="inbox-question">{primary}</p>
      {row.decision?.options.length ? <p className="inbox-options-note">{row.decision.options.join('　/　')}
        {row.decision.optionCount > row.decision.options.length && ' 等'}</p> : null}
      {row.notes.map(note=><p className="inbox-caution" key={note}>{note}</p>)}
      {task?.waitCondition?.nextCheckAt ? <small>检查时间 · {dateTime(task.waitCondition.nextCheckAt)}</small> : null}
      <div className="inbox-actions-wrap">
        {row.codex ? <CodexAction id={row.codex.id}/> : !external && <InboxActions row={row} />}
        <div className="inbox-review-line">
          {notice ? <span role="status">{notice}</span> : <button onClick={confirm} title="记录本次回顾用时，不改变任务状态">
            <CanvasIcon name="clock"/>已理清上下文</button>}
          {!goal && actionable && !row.run?.waiting && !(row.codex && category==='decision') &&
            <button onClick={toggleRead} title="仅影响当前窗口的提醒">{read ? '放回提醒' : '收起提醒'}</button>}
        </div>
      </div>
      <details name="inbox-detail" className="inbox-next inbox-disclosure" aria-label="交接摘要">
        <summary>交接摘要<CanvasIcon name="chevron"/></summary>
        <dl>{prompts.map((label,index)=><div key={label}><dt>{label}</dt><dd>{summary.values[index]}</dd></div>)}</dl>
        {row.codex?.evidence && <button className="inbox-excerpt" disabled={busy} onClick={()=>void showProgress()}
          title="仅提取最近公开进展的首行，复制交接时会包含已显示的摘录">
          {excerpt ? '移除摘录' : busy ? '正在核对…' : '附上本轮公开进展摘录'}</button>}
        {error && <p role="status">{error}</p>}
      </details>
      <details name="inbox-detail" className="inbox-evidence inbox-disclosure">
        <summary>证据与验收
          {coverage && <small>{coverage.valid} / {coverage.total} 项有效</small>}
          <CanvasIcon name="chevron"/>
        </summary>
        {task && <p className="inbox-muted">所属目标 · {goal?.title}</p>}
        <Evidence row={row} />
      </details>
    </div>
  </article>;
}
