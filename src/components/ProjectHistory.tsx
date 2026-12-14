import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ArchitectureModule } from '../lib/architecture';
import type { DecisionVersion, HandoffPreview, HistoryHit, ProjectHistoryPage } from '../lib/projectHistory';
import { getThread } from '../lib/conversationThreads';
import { useProjectStore } from '../store/projectStore';
import { useSessionStore } from '../store/sessionStore';
import { useUiStore } from '../store/uiStore';
import { useReplayStore } from '../store/replayStore';
import { CanvasIcon } from './CanvasIcons';
import { labels, RunDetails } from './ExecutionHistory';
import './ProjectHistory.css';

type Scope = { module?: ArchitectureModule; indexId?: string; historical?: boolean };
const relation = { read: '只读查看', observed: '上报写入', change: '检测到变化' };
const localTime = (ts: string) => new Date(ts).toLocaleString('zh-CN', {hour12:false});
const agent = (name: string | null) => name === 'builtin' ? '内置 Agent' : name || '未知后端';

function Decisions({ root, hit }: { root:string; hit:HistoryHit }) {
  const [versions, setVersions] = useState<Array<[DecisionVersion|null,DecisionVersion|null]>>([]);
  useEffect(()=>{
    let live = true;
    const goalId = hit.goalId;
    if (!goalId) return;
    const load = async (ref: HistoryHit['decisions'][number]):Promise<[DecisionVersion|null,DecisionVersion|null]> => {
      const base = { goalId, taskId:hit.taskId, decisionId:ref.id };
      return Promise.all([window.codenode!.historyDecision(root,{...base,revision:ref.revision}),window.codenode!.historyDecision(root,base)]);
    };
    void Promise.all(hit.decisions.map(load)).then(rows=>{if(live)setVersions(rows);}).catch(()=>{if(live)setVersions([]);});
    return ()=>{live=false;};
  },[root,hit]);
  if (!hit.decisions.length) return null;
  return <details className="ph-decisions"><summary>查看决定版本 · {hit.decisions.length}</summary>
    {hit.decisions.map((ref,i)=>{
      const [then,now]=versions[i] || [];
      return <article key={ref.id}>
        <strong>{then?.question || now?.question || ref.id}</strong>
        <p>当时 · 第 {ref.revision} 版　{then?.value || '原文不可用'}{then?.truncated && '（已截断）'}</p>
        <p>当前 · {now ? now.revision===ref.revision ? '版本一致' : '第 '+now.revision+' 版　'+now.value : '无可核对的有效决定'}</p>
        {then?.successorId && <p>替代来源 · {then.successorId} 第 {then.successorRevision} 版</p>}
        {then?.action==='withdraw' && <p>当时的决定已撤回</p>}
        {then?.action==='conflict' && <p>当时的决定存在冲突，已重新提请确认</p>}
        {then?.changeReason && <p>变更原因　{then.changeReason}</p>}
        {now?.reason && <small>理由　{now.reason}</small>}
      </article>;
    })}
  </details>;
}

function Browser({root,scope,close}:{root:string;scope:Scope;close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query,setQuery] = useState(''), [file,setFile] = useState('');
  const [neighbors,includeNeighbors] = useState(false);
  const [offset,setOffset] = useState(0);
  const [page,update] = useState<ProjectHistoryPage|null>();
  const [hit,choose] = useState<HistoryHit>();
  const [preview,setPreview] = useState<HandoffPreview|null>();
  const [refresh,reload] = useState(0);
  const [working,setWorking] = useState(false);
  const thread = useSessionStore(s=>s.threadId);
  const session = useSessionStore(s=>s.activeId);
  const stream = useSessionStore(s=>s.streaming);
  const ui = useUiStore(s=>s.theme);
  const [filter,setFilter] = useState<'query'|'decisionId'|'goalId'|'module'|'file'>('query');
  const [revision,setRevision] = useState('');
  useEffect(()=>{
    const element=dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[]);
  useEffect(()=>{
    let live=true;
    update(undefined);
    const timer=setTimeout(async()=>{
      const text = query.trim();
      try {
        const result = await window.codenode!.projectHistory(root, {
          ...(scope.module ? { moduleId:scope.module.id,indexId:scope.indexId,neighbors,file:file||undefined } :
            { [filter]:text || undefined, revision:filter==='decisionId' && text && revision ? Number(revision):undefined }),
          limit:8,offset,
        });
        if(live)update(result);
      } catch { if(live)update(null); }
    },query ? 180 : 0);
    return ()=>{live=false;clearTimeout(timer);};
  },[root,scope.module?.id,scope.indexId,neighbors,file,query,filter,revision,offset,refresh]);
  const current = () => dialog.current?.open && useProjectStore.getState().root===root &&
    useSessionStore.getState().threadId===thread && useSessionStore.getState().activeId===session;
  const prepare = async (append:boolean) => {
    if (!hit || working || !current()) return;
    setWorking(true);
    try {
      const next=await window.codenode!.historyHandoff(root,hit.runId);
      if (!current()) return;
      if (!next || next.runId!==hit.runId) { setPreview(null); return; }
      if (!append || next.text!==preview?.text) {
        setPreview(next);
        if (append) useUiStore.getState().setToast('证据有变化，请重新核对交接内容');
        return;
      }
      const state=useSessionStore.getState();
      const target=getThread(state,thread);
      if (!target || state.streaming) return;
      const draft=target.draft||'';
      const refs = (target.historySources || []).filter(id=>draft.includes('来源运行 '+id+' · '));
      const historySources = Array.from(new Set([...refs,hit.runId]));
      if (historySources.length > 8) {
        useUiStore.getState().setToast('单次交接最多引用 8 次运行，请先整理草稿。');
        return;
      }
      state.patchThread(thread,{historySources,draft:draft.includes(next.text)?draft:draft ? draft+'\n\n'+next.text:next.text});
      close();
      useUiStore.getState().closeStageReplay();
      useUiStore.setState({conversationOpen:true,conversationAutoHidden:false,sideTab:'agent'});
      requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('#conversation-panel .pp-input')?.focus());
    } catch { if(current())setPreview(null); } finally { if(current())setWorking(false); }
  };
  const [notice,setNotice]=useState('');
  const back=()=>{setPreview(undefined);choose(undefined);setNotice('');};
  const remove = async () => {
    if (!hit || working || stream || !current()) return;
    setWorking(true);setNotice('');
    try {
      const result=await window.codenode!.removeHistorySummary(root,hit.runId);
      if (!current() || result?.cancelled) return;
      if (!result?.removed) throw Error();
      back();setOffset(0);reload(n=>n+1);setNotice('摘要已移除。原运行日志仍可在对话中查看。');
    } catch { if (current()) setNotice('无法移除此摘要，请刷新项目历史后再试。'); }
    finally { if (current()) setWorking(false); }
  };
  return <div className={'theme-'+ui}><dialog className="execution-history ph-dialog" ref={dialog} onCancel={close}
    aria-label="项目历史" onKeyDown={e=>e.stopPropagation()} onDrop={e=>e.preventDefault()}>
    <header>
      <div className="eh-top"><CanvasIcon name="checkpoints"/>项目历史
        <button type="button" className="eh-close" aria-label="关闭项目历史" onClick={close}>×</button>
      </div>
      {hit ? <div className="ph-tools">
        <button disabled={working} type="button" onClick={back}>‹ 返回列表</button>
        <button disabled={working} type="button" onClick={()=>void prepare(false)}>预览交接</button>
        {!preview && <button className="ph-remove" type="button" disabled={working || stream} onClick={()=>void remove()}>移除摘要</button>}
      </div> : scope.module ? <>
        <h2>{scope.module.name}</h2>
        <small>按{scope.historical?'所选历史':'当前'}架构快照中的路径匹配。相邻模块的变化仅提示可能的影响。</small>
        <div className="ph-tools">
          <select aria-label="模块文件" value={file} onChange={e=>{setFile(e.target.value);setOffset(0);}}>
            <option value="">全部模块文件</option>
            {scope.module.files.map(site=><option key={site.file}>{site.file}</option>)}
          </select>
          <label><input type="checkbox" checked={neighbors} disabled={!!file} onChange={e=>{includeNeighbors(e.target.checked);setOffset(0);}}/> 包含相邻模块</label>
        </div>
      </> : <div className="ph-tools">
        <select aria-label="筛选字段" value={filter} onChange={e=>{setFilter(e.target.value as typeof filter);setOffset(0);setQuery('');setRevision('');}}>
          <option value="query">关键词</option><option value="file">文件路径</option><option value="module">模块</option>
          <option value="goalId">目标编号</option><option value="decisionId">决定编号</option>
        </select>
        <input type="search" aria-label="检索项目历史" value={query} maxLength={512}
          placeholder={filter==='query'?'文件名、运行编号、后端或决定编号':'输入完整路径、名称或编号'}
          onChange={e=>{setQuery(e.target.value);setOffset(0);}}/>
        {filter==='decisionId' && <input aria-label="决定版本" type="number" min={1} value={revision} placeholder="版本" onChange={e=>{setRevision(e.target.value);setOffset(0);}}/>}
        <button type="button" onClick={()=>reload(refresh+1)}>刷新</button>
      </div>}
    </header>
    {notice && <p className="ph-notice" role="status">{notice}</p>}
    {hit ? preview ? <div className="ph-list">
      <h3>核对交接内容</h3>
      <small>只追加到当前对话草稿。不会自动发送或授权操作。</small>
      {!!preview.changed.length && <p>部分决定已经更新，已选用当前确认版本。</p>}
      <pre>{preview.text}</pre>
      <div className="ph-tools">
        <button disabled={working} type="button" onClick={()=>setPreview(undefined)}>返回证据</button>
        <button disabled={working||stream} type="button" onClick={()=>void prepare(true)}>追加到当前草稿</button>
      </div>
    </div> : <>
      {preview===null && <p role="status">交接内容不可用，请检查来源。</p>}
      <Decisions root={root} hit={hit}/>
      <RunDetails root={root} id={hit.runId} message={{role:'assistant',content:'',status:'done',run:{id:hit.runId,startedAt:0}}}
        onReplay={()=>{close();useReplayStore.getState().setRunId(hit.runId);useUiStore.getState().openDock('runs');}}/>
    </> : <>
      <div className="ph-list" key={offset}>
        {!page ? <p role="status">{page===undefined?'正在读取项目历史…':'无法读取，请核对项目、筛选条件和快照版本。'}</p> :
          !page.rows.length ? <p>没有匹配的运行。这里只显示已经保存的运行摘要。</p> :
          page.rows.map(row=><button type="button" className="ph-hit" key={row.runId} onClick={()=>{setNotice('');choose(row);}}>
            <span><b>{row.files[0]?.path || row.runId}</b> {row.matchCount>1 && '等 '+row.matchCount+' 项'}</span>
            <span>{row.files[0] && (row.files[0].adjacent?'相邻模块 · ':'')}{row.files[0] && relation[row.files[0].relation]}
              {'　'}{labels[row.state] || '待核对'} · {row.acceptance==='passed'?'当时验收通过':row.acceptance==='failed'?'验收失败':'验收待核对'}
              {row.partial && ' · 记录不完整'}{row.truncated && ' · 摘要已截断'}</span>
            <small>{localTime(row.finishedAt)} · {agent(row.backend)} · {row.runId}</small>
          </button>)}
      </div>
      {page && <footer>
        <small>{page.count} 次运行{page.omitted ? ' · '+page.omitted+' 份摘要未加载':''}</small>
        <div className="ph-tools">
          <button type="button" disabled={!offset} onClick={()=>setOffset(Math.max(0,offset-8))}>上一页</button>
          <button type="button" disabled={page.next===null} onClick={()=>setOffset(page.next || 0)}>下一页</button>
        </div>
      </footer>}
    </>}
  </dialog></div>;
}

export default function ProjectHistory(scope:Scope) {
  const root=useProjectStore(s=>s.root);
  const owner=useSessionStore(s=>JSON.stringify([root,s.activeId,s.threadId,scope.indexId,scope.module?.id]));
  const [active,setActive]=useState('');
  useEffect(()=>setActive(''),[owner]);
  if(!root)return null;
  return <>
    <button type="button" data-tip-heading="项目历史" aria-description="按文件、模块或决定查看本项目的历史运行和验收证据。"
      className={scope.module?'arch-path':'canvas-run-trigger'} onClick={()=>setActive(owner)}>
      <CanvasIcon name="checkpoints"/>{scope.module?'模块历史':'项目历史'}
    </button>
    {active===owner && createPortal(<Browser key={owner} root={root} scope={scope} close={()=>setActive('')}/>,document.body)}
  </>;
}
