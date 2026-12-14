import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ArchitectureVersions, ArchitectureChanges } from '../lib/architecture';
import { useUiStore } from '../store/uiStore';
import { CanvasIconButton } from './CanvasIcons';
import './ArchitectureChanges.css';

function Changes({root,indexId,close}:{root:string;indexId:string;close:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  const theme=useUiStore(s=>s.theme);
  const [versions,list]=useState<ArchitectureVersions|null>();
  const [baseline,select]=useState('');
  const [delta,update]=useState<ArchitectureChanges|null>();
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  useEffect(()=>{
    let valid=true;
    list(undefined);
    void window.codenode!.architectureVersions(root).then(result=>{
      if (valid) list(result);
    }).catch(()=>{if (valid)list(null);});
    return ()=>{valid=false;};
  },[root,revision]);
  useEffect(()=>{
    let valid=true;
    update(undefined);
    if (baseline) void window.codenode!.architectureCompare(root,baseline,indexId).then(result=>{
      if(valid)update(result && result.beforeId===baseline && result.afterId===indexId ? result : null);
    }).catch(()=>{if(valid)update(null);});
    return ()=>{valid=false;};
  },[root,indexId,baseline,revision]);
  const choices=versions?.rows.filter(row=>row.id!==indexId) || [];
  return <div className={'theme-'+theme}><dialog className="arch-changes" aria-label="比较模块依赖" ref={ref} onCancel={close}>
    <header><strong>比较模块依赖</strong><button type="button" aria-label="关闭依赖比较" onClick={close}>×</button></header>
    <p>对照版本 → 正在查看的快照 <code>{indexId.slice(0,10)}</code></p>
    <small>时间为快照保存时间。只核对本项目静态索引中的模块关系，无法据此认定变更由某一次运行造成。</small>
    {versions===undefined ? <p role="status">正在读取快照…</p> :
      !versions ? <p role="alert">无法读取本项目的架构快照。</p> :
      !choices.length ? <p>尚无其他架构版本。源码变化后可刷新总览生成新快照。</p> :
      <select aria-label="选择对照快照" value={baseline} onChange={e=>{update(undefined);select(e.target.value);}}>
        <option value="">选择对照快照</option>
        {choices.map(row=><option value={row.id} key={row.id}>{new Date(row.savedAt).toLocaleString()} · {row.id.slice(0,10)}</option>)}
      </select>}
    {versions?.truncated && <small>仅列出最近保存的 100 个版本。</small>}
    {baseline && (delta===undefined ? <p role="status">正在比较…</p> :
      delta===null ? <p role="alert">快照不完整、已移除或格式不同，无法确认依赖变化。</p> :
      <section>
        <h3>{delta.count ? delta.count+' 条关系有变化' : '本地模块依赖与引用次数未见变化'}</h3>
        {delta.rows.map(item=><div className="arch-change-row" key={JSON.stringify([item.from,item.to,item.kind])}>
          <strong data-change={item.change}>{{added:'新增',removed:'移除',count:'次数变化'}[item.change]}</strong>
          <span>{item.from} → {item.to}</span>
          <small>{item.kind} · {item.before} → {item.after} 次</small>
        </div>)}
        {delta.truncated && <small>仅显示前 250 条变化。</small>}
      </section>)}
    <button type="button" onClick={()=>{select('');refresh(n=>n+1);}}>重新读取列表</button>
  </dialog></div>;
}

export default function ArchitectureChangesButton({root,indexId}:{root:string;indexId:string}) {
  const [open,setOpen]=useState(false);
  return <>
    <CanvasIconButton label="比较模块依赖" icon="checkpoints" onClick={()=>setOpen(true)}/>
    {open && createPortal(<Changes root={root} indexId={indexId} close={()=>setOpen(false)}/>,document.body)}
  </>;
}
