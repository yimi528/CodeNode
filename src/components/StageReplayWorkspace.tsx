import { useEffect, useMemo, useState } from 'react';
import { useGraphStore } from '../store/graphStore';
import { useUiStore } from '../store/uiStore';
import { isWorkflowStage, workflowGraph, workflowSignature } from '../lib/workflowRunState';
import type { StageRecord } from '../lib/stageScene';
import ArchitectureStage from './ArchitectureStage';
import ReplyActivity from './side/ReplyActivity';
import StageScene from './side/StageScene';

const emptyTimeline: StageRecord[] = [];

export default function StageReplayWorkspace({ root, workflowId, active }: {
  root: string | null; workflowId: string; active: boolean;
}) {
  const nodes = useGraphStore(s => s.nodes);
  const edges = useGraphStore(s => s.edges);
  const canvasSelection = useGraphStore(s => s.selectedId);
  const target = useUiStore(s => s.stageReplayTarget);
  const openStageReplay = useUiStore(s => s.openStageReplay);
  const graph = useMemo(() => workflowGraph(nodes, edges), [nodes, edges]);
  const signature = useMemo(() => workflowSignature(graph), [graph]);
  const stageNodes = useMemo(() => nodes.filter(node => isWorkflowStage(node.type)), [nodes]);
  const statuses = JSON.stringify(stageNodes.map(node => node.data.status));
  const [history, setHistory] = useState<{ signature: string; statuses: string; timeline?: StageRecord[]; order?: string[] } | null>(null);

  useEffect(() => {
    if (!active || !root || !stageNodes.length || !window.codenode?.workflowState) return;
    let current = true;
    void window.codenode.workflowState(root, workflowId, { action: 'read', graph, inspectTimeline: true }).then(result => {
      if (!current) return;
      setHistory(result.ok && result.state
        ? { signature, statuses, timeline: result.stageTimeline, order: result.state.order }
        : { signature, statuses });
    }).catch(() => {
      if (current) setHistory({ signature, statuses });
    });
    return () => { current = false; };
  }, [active, root, workflowId, signature, statuses, stageNodes.length]);

  const scope = JSON.stringify([root, workflowId]);
  const record = history?.signature === signature && history.statuses === statuses ? history : null;
  const timeline = record?.timeline ?? emptyTimeline;
  const byId = new Map(stageNodes.map(node => [node.id, node]));
  const order = new Set([...timeline.map(item => item.nodeId), ...(record?.order ?? []), ...byId.keys()]);
  const stageIds = [...order].filter(id => byId.has(id));
  const requested = target?.scope === scope ? target.nodeId : canvasSelection;
  const latest = timeline[timeline.length - 1];
  const selected = (requested && byId.get(requested)) || (latest && byId.get(latest.nodeId)) || stageNodes[0];
  const selectedId = selected?.id ?? '';
  const step = (direction: number) => {
    const next = stageIds[stageIds.indexOf(selectedId) + direction];
    if (next) openStageReplay({ scope, nodeId: next });
  };
  const explicitTarget = target?.scope === scope ? target.nodeId : null;
  const [mode,setMode] = useState<'overview'|'stage'>(explicitTarget ? 'stage' : 'overview');
  const [legacy,setLegacy] = useState(false);
  useEffect(()=>{ if(active) setMode(explicitTarget ? 'stage' : 'overview'); },[explicitTarget,active]);
  const evidence = timeline.find(item=>item.nodeId===selectedId)?.evidence;
  if(!active || !root) return null;
  const historical = mode==='stage' && !!selected;
  return <>
    <div className="arch-toolbar" onDoubleClick={e=>e.stopPropagation()}>
      <select aria-label="架构版本" value={historical?selectedId:'overview'} onChange={e=>{
        setLegacy(false);
        if(e.target.value==='overview'){setMode('overview');return;}
        setMode('stage');openStageReplay({scope,nodeId:e.target.value});
      }}><option value="overview">当前项目总览</option>{stageIds.map(id=><option value={id} key={id}>阶段 · {String(byId.get(id)?.data.label||id)}</option>)}</select>
      {historical&&<button onClick={()=>setLegacy(!legacy)}>{legacy?'组件关系':'文件变更'}</button>}
    </div>
    {historical && legacy ? <StageScene open={active} selectedId={selectedId} timeline={timeline} onStep={step}/> :
      historical && (!record || selected?.data.status==='running') ? <div className="arch-state"><ReplyActivity phase={{kind:'read',label:'正在生成架构索引'}}/></div> :
      historical && !evidence?.indexId ? <p className="arch-state">该阶段缺少架构快照</p> :
      <ArchitectureStage key={historical?selectedId+evidence?.attemptId:'overview'} root={root} indexId={historical?evidence!.indexId!:null}
        changes={historical?evidence!.files:[]} historical={historical}/>}
  </>;
}
