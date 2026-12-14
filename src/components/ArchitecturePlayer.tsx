import { useEffect, useState } from 'react';
import { nextFrame, type PlaybackFrame } from '../lib/architecturePlayback';
import type { StageRecord } from '../lib/stageScene';
import ArchitectureStage from './ArchitectureStage';

type Entry = {record:StageRecord; frame:PlaybackFrame};
export default function ArchitecturePlayer({root,timeline,label}:{root:string;timeline:StageRecord[];label:(id:string)=>string}) {
  const [entries,setEntries] = useState<Entry[]>();
  const [index,seek] = useState(0);
  const [playing,play] = useState(false);
  const [speed,setSpeed] = useState(1);
  const [retry,reload] = useState(0);
  useEffect(()=>{
    let live=true;
    setEntries(undefined);
    seek(0);
    play(false);
    void (async()=>{
      const list:Entry[]=[];
      for(const record of timeline){
        const id=record.evidence?.indexId;
        if(!id) continue;
        const data=await window.codenode!.architecture(root,id).catch(()=>null);
        if(!live) return;
        if(data?.ok && data.workspace && data.indexId===id)
          list.push({record,frame:nextFrame(data,list[list.length-1]?.frame)});
      }
      setEntries(list);
    })();
    return ()=>{live=false;};
  },[root,timeline,retry]);
  const last=(entries?.length??0)-1;
  useEffect(()=>{
    if(!playing) return;
    if(index>=last){play(false);return;}
    const timer=setTimeout(()=>seek(index+1),3000/speed);
    return ()=>clearTimeout(timer);
  },[index,last,playing,speed]);
  if(!entries) return <p className="arch-state" role="status">正在读取阶段快照…</p>;
  const entry=entries[index];
  if(!entry) return <div className="arch-state" role="status">没有可读取的架构快照<button onClick={()=>reload(n=>n+1)}>重试</button></div>;
  const {record,frame}=entry;
  const {nodes,wires}=frame;
  const action=playing?'暂停':index===last?'重播':'播放';
  const jump=(i:number)=>{play(false);seek(i);};
  const available=new Set(entries.map(e=>e.record.nodeId));
  const skipped=timeline.filter(t=>!available.has(t.nodeId));
  return <div className="arch-player" onWheel={()=>play(false)} onPointerDown={e=>{
    if((e.target as Element).closest('.arch-surface')) play(false);
  }} onKeyDown={e=>{if((e.target as Element).closest('.arch-surface')) play(false);}}>
    <ArchitectureStage root={root} indexId={record.evidence.indexId!} historical changes={record.evidence.files} frame={frame}/>
    <section className="arch-transport" aria-label="架构回放">
      <div aria-live="polite"><strong title={label(record.nodeId)}>{label(record.nodeId)}{record.evidence.phase==='failed'?'（失败）':''}</strong>
        <span>{index===0?'起始快照':`节点 新增 ${nodes.added.size} · 修改 ${nodes.modified.size} · 移除 ${nodes.removed.length}　连线 +${wires.added.size} / 修改 ${wires.modified.size} / −${wires.removed.length}`}</span>
        {!!skipped.length&&<span className="arch-skipped" title={skipped.map(t=>label(t.nodeId)).join('、')}>跳过 {skipped.length} 个缺失或不可读快照</span>}
      </div>
      <div>
        <button title="上一阶段" aria-label="上一阶段" disabled={!index} onClick={()=>jump(index-1)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 4h2v12H4zM16 4v12L7 10z"/></svg>
        </button>
        <button className="arch-play" title={action} aria-label={action} disabled={!last} onClick={()=>{if(index===last)seek(0);play(!playing);}}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            {playing?<path d="M5 4h3.5v12H5zm6.5 0H15v12h-3.5z"/>:index===last?
              <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M4 8a6.3 6.3 0 1 1 .5 5M4 3.5V8h4.5"/>:
              <path d="M6 3.5v13L16.5 10z"/>}
          </svg>
        </button>
        <button title="下一阶段" aria-label="下一阶段" disabled={index===last} onClick={()=>jump(index+1)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M14 4h2v12h-2zM4 4v12l9-6z"/></svg>
        </button>
        <input aria-label="回放进度" aria-valuetext={`第 ${index+1} 阶段，共 ${entries.length} 阶段`} type="range"
          style={{backgroundSize:`${last?100*index/last:0}% 3px,100% 3px`}}
          min={0} max={last} disabled={!last} value={index} onChange={e=>jump(+e.target.value)}/>
        <span className="arch-count">{index+1} / {entries.length}</span>
        <select aria-label="播放速度" value={speed} onChange={e=>setSpeed(+e.target.value)}>
          {[.5,1,1.5,2].map(s=><option key={s} value={s}>{s}×</option>)}
        </select>
      </div>
    </section>
  </div>;
}
