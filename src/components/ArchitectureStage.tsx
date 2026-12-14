import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ArchitectureModule, ArchitectureResult, ArchitectureSite } from '../lib/architecture';
import type { PlaybackFrame } from '../lib/architecturePlayback';
import type { StageFile } from '../lib/stageScene';
import { initialStageView, stageProjection } from '../lib/stageSceneRenderer';
import { openRecentProject } from '../lib/projectActions';
import { useProjectList } from './ProjectListProvider';
import ReplyActivity from './side/ReplyActivity';
import { wireControl, projectWire, type WireObstacle } from '../lib/architectureWire';
import { ArchitectureGlyph, ArchitectureMaterials } from './ArchitectureGlyph';
import { cityLayout, cityAngle, cityOverview } from '../lib/cityLayout';
import { cityBlocks, OrbitMiniature } from './OrbitMiniature';
import { initialTrackball, trackballProjection, turnTrackball, dragTrackball, ballPoint } from '../lib/trackball';
import { CanvasIconButton } from './CanvasIcons';
import OrientationGlobe from './OrientationGlobe';
import ArchitectureChangesButton from './ArchitectureChangesButton';
import ProjectHistory from './ProjectHistory';
import './architectureStage.css';

const defaultCamera = initialTrackball(-cityAngle,initialStageView.elevation);
const labels = ['渲染端', '桥接层', '主进程'];
const relationNames = {ipc:'IPC 调用','ipc-gap':'IPC 断链',import:'导入', http:'HTTP 请求', manual:'人工绑定', unresolved:'待关联'};
function SnapshotSource({root,indexId,site}:{root:string;indexId:string;site:ArchitectureSite}) {
  const [content,setContent]=useState<string>(), [error,setError]=useState('');
  const viewer=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{
    let live=true;
    void window.codenode!.architecture(root,indexId,site.digest).then(r=>{
      if (!live) return;
      if (r.ok && typeof r.text==='string') setContent(r.text);
      else setError(r.error || '快照源码不可用');
    }).catch(()=>live && setError('快照源码不可用'));
    return ()=>{live=false;};
  },[root,indexId,site.digest]);
  useLayoutEffect(()=>{
    const el=viewer.current;
    if(!el || content===undefined) return;
    const lines=el.value.split('\n');
    const offset=lines.slice(0,site.line-1).reduce((sum,line)=>sum+line.length+1,0)+site.column-1;
    el.focus(); el.setSelectionRange(offset,offset+1);
    el.scrollTop=Math.max(0,(site.line-3)*20);
  },[content,site]);
  return <section className="arch-source"><b>{site.file}:{site.line}:{site.column}</b>
    {content===undefined ? <p role="status">{error || '正在读取快照源码'}</p> :
      <textarea ref={viewer} aria-label="快照源码" readOnly wrap="off" value={content}/>}</section>;
}

type Props={root:string;indexId:string|null;changes:StageFile[];historical:boolean;frame?:PlaybackFrame};
export default function ArchitectureStage({root,indexId,changes,historical,frame}:Props) {
  const {projects}=useProjectList();
  const peers=projects.filter(p=>p.root!==root);
  const peerKey=historical?'':JSON.stringify(peers.map(p=>p.root).sort());
  const [revision,refresh]=useState(0);
  const [loaded,setData]=useState<ArchitectureResult>();
  const data=frame?.data ?? loaded;
  const [hover,setHover]=useState('');
  const [selection,select]=useState(''),[source,setSource]=useState<ArchitectureSite>();
  const [flat,setFlat]=useState(false),[ipc,setIpc]=useState(false),[focus,setFocus]=useState('');
  const [view,setView]=useState(defaultCamera),[message,setMessage]=useState('');
  const mapRef=useRef<SVGSVGElement>(null);
  const drag=useRef<{id:number;x:number;y:number;moving:boolean}|null>(null);
  const suppressClick=useRef(false);
  useLayoutEffect(()=>{
    let live=true;
    setHover('');setData(undefined); select('');setSource(undefined);setMessage('');
    if(frame){setFocus('');setIpc(false);return;}
    if (!window.codenode?.architecture) {setData({ok:false,error:'架构索引服务不可用'}); return;}
    void window.codenode.architecture(root,indexId).then(value=>{if(live)setData(value);})
      .catch(()=>live&&setData({ok:false,error:'无法读取架构索引'}));
    return ()=>{live=false;};
  },[root,indexId,revision,peerKey,frame]);
  const net=data?.workspace, replay=data?.replay;
  const modules=net?.modules, links=net?.links;
  const isIpc=!!replay && ipc;
  const orbitEnabled=!flat && !isIpc && !!modules?.length && !!data?.ok;
  useEffect(()=>{
    const svg=mapRef.current;
    if(!svg || !orbitEnabled)return;
    const wheel=(event:WheelEvent)=>{
      event.preventDefault();
      const unit=event.deltaMode===1 ? 16 : event.deltaMode===2 ? svg.clientHeight : 1;
      if(event.ctrlKey){
        const factor=Math.exp(-event.deltaY*unit*.01);
        setView(v=>({...v,zoom:Math.max(.4,Math.min(3,v.zoom*factor))}));
      }else{
        const dx=event.deltaX*unit*.006,dy=-event.deltaY*unit*.005;
        setView(v=>turnTrackball(v,dx,dy));
      }
    };
    svg.addEventListener('wheel',wheel,{passive:false});
    return ()=>svg.removeEventListener('wheel',wheel);
  },[orbitEnabled]);
  const picked=modules?.find(n=>n.id===selection);
  const edge=links?.find(e=>e.id===selection);
  const changed=useMemo(()=>new Set(changes.filter(f=>!f.reverted).map(f=>f.path)),[changes]);
  const choose=(id:string)=>{select(id);setSource(undefined);setMessage('');};
  const degree=useMemo(()=>{
    const counts=new Map<string,number>();
    for(const e of links||[]) for(const id of [e.from,e.to]) counts.set(id,(counts.get(id)||0)+e.relations.length);
    return counts;
  },[links]);
  const visible=useMemo(()=>{
    if(frame&&!focus)return (modules||[]).filter(n=>(flat?frame.slots:frame.city).has(n.id));
    if(!flat&&!focus)return cityOverview(modules??[],degree);
    const related=focus ? new Set([focus,...(links||[]).filter(e=>e.from===focus||e.to===focus).flatMap(e=>[e.from,e.to])]) : null;
    const all=(modules||[]).filter(n=>!related||related.has(n.id)).sort((a,b)=>Number(b.id===focus)-Number(a.id===focus)||(degree.get(b.id)||0)-(degree.get(a.id)||0));
    if(!flat)return all.slice(0,7);
    return [...all.filter(n=>n.kind==='module').slice(0,12),...all.filter(n=>n.kind!=='module').slice(0,8)];
  },[modules,links,degree,focus,frame,flat]);
  const dense=!flat&&((modules?.length??0)>7||(links?.length??0)>8);
  const missing=modules?.filter(n=>n.kind==='unresolved')??[];
  const origins=useMemo(()=>{
    const files=new Map<string,string>();
    for(const e of links??[]){
      const source=e.relations[0]?.evidence[0]?.file;
      if(e.kind==='unresolved'&&source)files.set(e.to,source.split('/').pop()!);
    }
    return files;
  },[links]);
  const names=new Map((modules||[]).map(n=>[n.id,n.name]));
  const camera=flat ? stageProjection({...initialStageView,elevation:Math.PI/2}) : trackballProjection(view);
  const zoom=flat?1:view.zoom;
  const gridX=camera([1,0,0]),gridZ=camera([0,0,1]);
  const up=camera([0,1,0]);
  const underside=!flat && up.depth<0;
  const floorMatrix=(height:number)=>`matrix(${gridX.x} ${gridX.y*.83} ${gridZ.x} ${gridZ.y*.83} ${380+up.x*height} ${255+up.y*.83*height})`;
  const blocks=useMemo(()=>{
    const removed=frame?.nodes.removed.filter(n=>frame.priorCity?.has(n.id))??[];
    return new Map([...visible,...removed].map(n=>[n.id,cityBlocks(n)]));
  },[visible,frame]);
  const prior=flat?frame?.prior:frame?.priorCity;
  const layout=useMemo(()=>{
    if(!flat)return frame&&!focus?frame.city:cityLayout(visible,degree);
    if(frame&&!focus)return frame.slots;
    const layout=new Map<string,{x:number;z:number}>();

    for(const outer of [false,true]){
      const group=visible.filter(n=>(n.kind!=='module')===outer);
      group.forEach((n,i)=>{
        const phi=2*Math.PI*i/group.length-.5;
        const r=!outer&&group.length===1?0:outer?285:165;
        layout.set(n.id,{x:Math.cos(phi)*r,z:Math.sin(phi)*r});
      });
    }
    return layout;
  },[visible,frame,focus,flat,degree]);
  const controls=useMemo(()=>{
    const reference=flat?stageProjection({...initialStageView,elevation:Math.PI/2}):trackballProjection(defaultCamera);
    const obstacles=new Map<string,WireObstacle>();
    for(const n of visible){
      const p=layout.get(n.id)!;
      const screen=reference([p.x,0,p.z]);
      obstacles.set(n.id,{x:screen.x,y:screen.y*.83,labelWidth:Math.max(28,Math.min(n.name.length,20)*9)});
    }
    const vx=reference([1,0,0]),vz=reference([0,0,1]);
    const det=vx.x*vz.y-vx.y*vz.x;
    const result=new Map<string,[number,number,number]>();
    const all=[...obstacles.values()];
    for(const link of links||[]){
      const a=obstacles.get(link.from),b=obstacles.get(link.to);
      if(!a||!b||a===b) continue;
      const c=wireControl(a,b,all,link.kind==='manual'?22:0);
      const y=c.y/.83;
      result.set(link.id,[(vz.y*c.x-vz.x*y)/det,0,(vx.x*y-vx.y*c.x)/det]);
    }
    return result;
  },[flat,layout,links,visible]);
  const positions=new Map([...layout].map(([id,p])=>{
    const s=camera([p.x,0,p.z]);
    return [id,{depth:s.depth,x:380+s.x,y:255+s.y*.83}];
  }));
  const siteRow=(site:ArchitectureSite,i:number,role?:string)=>{
    const project=site.project && site.project!==root ? projects.find(p=>p.root===site.project)?.name || site.project.split(/[\\/]/).pop() : '';
    return <button className="arch-path evidence-path" key={i} onClick={()=>setSource(site)}
      aria-pressed={source?.digest===site.digest && source.line===site.line && source.column===site.column}>
      <svg aria-hidden="true" width="14" height="16" viewBox="0 0 14 16" fill="none" stroke="currentColor"><path d="M2.5 1.5h6l3 3v10h-9Z M8 2v3h3M5 8h4m-4 3h3"/></svg>
      <span>{role&&<em>{role}</em>}{project && <small>{project} / </small>}{site.file}</span><code>{site.line}:{site.column}</code>
    </button>;
  };
  const inspectSite=(site:ArchitectureSite,i:number)=>siteRow(site,i);
  const activate=(event:React.KeyboardEvent,fn:()=>void)=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();fn();}};
  const bind=async(key:string,target:string)=>{
    try{const res=await window.codenode!.architectureBind(root,key,target);if(res.ok) refresh(n=>n+1);else setMessage(res.error||'绑定失败');}catch{setMessage('绑定失败');}
  };
  const showModule=(node:ArchitectureModule)=>{
    const {x,y}=positions.get(node.id)!;
    const active=frame?frame.nodes.modified.has(node.id):node.files.some(s=>changed.has(s.file)&&(!s.project||s.project===root));
    const origin=!flat&&node.name==='未关联服务'?origins.get(node.id):undefined;
    const caption=origin?'? '+origin:node.name;
    const limit=dense&&!flat?16:20;
    const openNode=()=>{
      const incoming=node.kind==='unresolved' ? links?.filter(link=>link.to===node.id) : undefined;
      choose(incoming?.length===1 ? incoming[0].id : node.id);
    };
    return <g key={node.id} data-change={frame?.nodes.added.has(node.id)?'added':active?'modified':undefined} aria-pressed={selection===node.id} className={'arch-node '+node.kind+(active?' changed':'')} transform={`translate(${x} ${y})`} tabIndex={0} role="button" aria-label={origin?node.name+' · '+origin:node.name}
      onPointerEnter={()=>{if(!flat&&!drag.current)setHover(node.id);}} onPointerLeave={()=>setHover('')}
      onClick={openNode} onKeyDown={e=>activate(e,openNode)}>
      <title>{node.name}{origin&&' · '+origin}{!flat&&node.files.length>0?' · '+node.files.length+' 个文件':''}{active?' · 本阶段改动':''}</title>
      {!flat&&!underside&&node.kind!=='unresolved'&&<ellipse className="mini-shadow" cx="3" cy="4" rx="42" ry="22"/>}
      {flat ? <ArchitectureGlyph node={node} flat/> : <OrbitMiniature node={node} project={camera} blocks={blocks.get(node.id)!}/>}
      <text y={flat?31:36}>{caption.length>limit?caption.slice(0,limit-1)+'…':caption}</text>
    </g>;
  };
  return <div className="arch-surface" onDoubleClick={e=>e.stopPropagation()}>
    {!data ? <div className="arch-state"><ReplyActivity phase={{kind:'read',label:'正在生成架构索引'}}/></div> :
      !data.ok ? <div className="arch-state" role="status">{data.error}<button onClick={()=>refresh(n=>n+1)}>重试</button></div> :
      <><header className="arch-head"><div><strong>{isIpc?'进程调用链':projects.find(p=>p.root===root)?.name||root.split(/[\\/]/).pop()}</strong>
        <small>{historical?'阶段快照':'当前项目'} · {data.indexId?.slice(0,8)}</small></div>
        <div className="arch-tools">
          {!isIpc && data.indexId && <ArchitectureChangesButton key={root+data.indexId} root={root} indexId={data.indexId}/>}
          {orbitEnabled && <CanvasIconButton icon="fit" label="复位视角" onClick={()=>setView(defaultCamera)}/>}
          {replay && <CanvasIconButton icon={isIpc?'layout':'links'} label={isIpc?'项目总览':'进程调用链'} onClick={()=>{setIpc(!isIpc);choose('');}}/>}
          {!isIpc && <CanvasIconButton icon={flat?'cube':'diagram'} label={flat?'3D 总览':'二维关系图'} onClick={()=>setFlat(!flat)}/>}
          {!historical && <CanvasIconButton icon="refresh" label="刷新" onClick={()=>refresh(n=>n+1)}/>}
        </div>{orbitEnabled && <OrientationGlobe project={camera}/>}</header>
        {isIpc&&replay ? <section className="ipc-graph" aria-label="进程调用链">
          {labels.map((label,i)=><div className="ipc-hop" key={label}>
            {i>0&&<button className={'ipc-wire'+(replay.stop===i?' broken':'')} aria-label={'查看'+label+'连线证据'} onClick={()=>choose('ipc')}>{replay.stop===i?'×':'→'}</button>}
            <button onClick={()=>choose('ipc')} className={'ipc-end'+(replay.stop!==null&&i>=replay.stop?' missing':'')}>{label}</button>
          </div>)}
          <small>{replay.issue||replay.relationCount+' 条关系'}</small></section> :
        <><div className="arch-filter"><select aria-label="聚焦模块或项目" value={!flat&&missing.some(n=>n.id===focus)?'':focus} onChange={e=>{setFocus(e.target.value);choose('');}}>
          <option value="">{flat?'全部模块':'项目概览'} · {modules?.length||0}</option>{modules?.filter(n=>flat||n.kind!=='unresolved').map(n=><option key={n.id} value={n.id}>{n.name}</option>)}</select>
          {orbitEnabled&&missing.length>0&&<select aria-label="查看未关联服务" value={missing.some(n=>n.id===focus)?focus:''} onChange={e=>{setFocus(e.target.value);choose('');}}>
            <option value="">未关联 · {missing.length}</option>{missing.map((n,i)=><option key={n.id} value={n.id}>{i+1} · {origins.get(n.id)??n.name}</option>)}
          </select>}
          {orbitEnabled&&<small className="orbit-hint">{dense?'悬停查看依赖':'拖动旋转 · 捏合缩放'}</small>}
          {visible.length<(modules?.length||0)&&<small>当前显示 {visible.length} 个节点</small>}</div>
          {!visible.length&&!!frame?.nodes.removed.length&&<p className="arch-state">暂无可展示的模块</p>}
          {!visible.length&&!frame?.nodes.removed.length?<p className="arch-state">暂无可展示的模块</p>:<svg ref={mapRef} className="arch-map" data-orbit={orbitEnabled} data-dense={dense} tabIndex={0} viewBox="0 0 760 510" aria-label={flat?'二维组件关系':'三维组件关系'}
            onKeyDown={e=>{if(!orbitEnabled)return;
              const steps:Record<string,[number,number]>={ArrowLeft:[-.15,0],ArrowRight:[.15,0],ArrowUp:[0,.12],ArrowDown:[0,-.12]};
              if(e.key==='Home'){e.preventDefault();setView(defaultCamera);}
              else if(steps[e.key]){e.preventDefault();setView(v=>turnTrackball(v,...steps[e.key]));}
            }}
            onPointerDown={e=>{
              if(!orbitEnabled||!e.isPrimary||e.button!==0)return;
              suppressClick.current=false;
              drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,moving:false};
            }}
            onPointerMove={e=>{
              const p=drag.current;
              if(!p||p.id!==e.pointerId||!(e.buttons&1))return;
              const dx=e.clientX-p.x,dy=e.clientY-p.y;
              if(!p.moving && Math.hypot(dx,dy)<4)return;
              if(!p.moving){p.moving=true;e.currentTarget.setPointerCapture(e.pointerId);}
              const rect=e.currentTarget.getBoundingClientRect();
              const from=ballPoint(p.x,p.y,rect),to=ballPoint(e.clientX,e.clientY,rect);
              p.x=e.clientX;p.y=e.clientY;suppressClick.current=true;
              setView(v=>dragTrackball(v,from,to));
            }}
            onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}
            onLostPointerCapture={()=>{drag.current=null;}}
            onClickCapture={e=>{if(suppressClick.current && e.detail>0){suppressClick.current=false;e.stopPropagation();}}}>
            <title>{flat?'二维组件关系':'拖动平面随意翻转，沿边缘拖动可倾转；双指滑动旋转，捏合缩放'}</title>
            <defs><ArchitectureMaterials/>
              <radialGradient id="city-falloff"><stop offset=".45" stopColor="white"/><stop offset="1" stopColor="black"/></radialGradient>
              <mask id="city-fade" maskUnits="userSpaceOnUse" x="-220" y="-160" width="1200" height="830">
                <ellipse cx="380" cy="255" rx="590" ry="400" fill="url(#city-falloff)"/>
              </mask>{['local','cross','broken'].map(kind=><marker key={kind} id={'arch-arrow-'+kind} className={'arch-arrow '+kind} orient="auto" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="7" viewBox="0 0 10 9" refX="9" refY="4.5"><path d="M0 0 10 4.5 0 9 2.5 4.5Z"/></marker>)}</defs>
            <g key={frame?indexId:undefined} transform={`translate(380 255) scale(${zoom}) translate(-380 -255)`}>
            {flat?<><circle className="arch-orbit" r="285" transform={floorMatrix(0)}/>
              <g className="arch-platform" transform={floorMatrix(0)}>
                <circle className="deck-surface" r="217"/><circle className="deck-grid" r="215"/>
              </g></>:<g className="arch-platform" data-side={underside?'bottom':'top'} mask="url(#city-fade)">
              <g transform={floorMatrix(0)}>
                {Math.abs(up.depth)>.06&&<rect className="deck-grid" x="-1200" y="-1200" width="2400" height="2400"/>}
              </g>
            </g>}
            {frame&&!focus&&frame.wires.removed.map(e=>{
              const a=prior?.get(e.from),b=prior?.get(e.to);
              if(!a||!b)return null;
              const start=camera([a.x,0,a.z]),end=camera([b.x,0,b.z]);
              return <line key={e.id} className="arch-exit" stroke="currentColor" strokeDasharray="4 3"
                x1={380+start.x} y1={255+.83*start.y} x2={380+end.x} y2={255+.83*end.y}/>;
            })}
            {frame&&!focus&&frame.nodes.removed.map(node=>{
              const pos=prior?.get(node.id);
              if(!pos)return null;
              const p=camera([pos.x,0,pos.z]);
              return <g key={node.id} aria-hidden="true" transform={`translate(${380+p.x} ${255+.83*p.y})`}>
                <g className="arch-exit arch-node">
                  {flat?<ArchitectureGlyph node={node} flat/>:<OrbitMiniature node={node} project={camera} blocks={blocks.get(node.id)!}/>}
                  <text y="36">− {node.name}</text>
                </g>
              </g>;
            })}
            {links?.map(e=>{
              const a=positions.get(e.from),b=positions.get(e.to);
              if(!a||!b||e.from===e.to)return null;
              const cross=e.from.startsWith('project:')||e.to.startsWith('project:');
              const broken=e.kind==='unresolved'||e.kind==='ipc-gap';
              const c=camera(controls.get(e.id)!);
              const {d,gap}=projectWire(a,b,{x:380+c.x,y:255+c.y*.83});
              const marker=broken?'broken':cross?'cross':'local';
              const inspecting=hover||picked?.id||focus;
              const connected=inspecting===e.from||inspecting===e.to;
              if(dense&&!connected&&selection!==e.id&&!frame?.wires.added.has(e.id)&&!frame?.wires.modified.has(e.id))return null;
              return <g data-related={!flat&&inspecting&&positions.has(inspecting)?connected:undefined} data-change={frame?.wires.added.has(e.id)?'added':frame?.wires.modified.has(e.id)?'modified':undefined} className={'arch-wire'+(broken?' broken':cross?' cross':'')} key={e.id} role="button" aria-pressed={selection===e.id} tabIndex={0}
                aria-label={names.get(e.from)+' → '+names.get(e.to)+'，'+e.relations.length+' 处引用'} onClick={()=>choose(e.id)} onKeyDown={k=>activate(k,()=>choose(e.id))}>
                <title>{names.get(e.from)} → {names.get(e.to)} · {e.relations.length}</title><path className="wire-stroke" markerEnd={`url(#arch-arrow-${marker})`} d={d}/><path className="hit" d={d}/>
                {flat&&broken&&<text x={gap.x} y={gap.y} dominantBaseline="central">×</text>}</g>;
            })}{visible.slice().sort((a,b)=>positions.get(a.id)!.depth-positions.get(b.id)!.depth).map(showModule)}</g>
          </svg>}</>}
        {selection&&<aside className="arch-drawer" aria-label="关系证据"><header><strong>{picked?.name||'关系证据'}</strong><button aria-label="关闭证据" onClick={()=>choose('')}>×</button></header>
          {(isIpc||edge?.kind==='ipc'||edge?.kind==='ipc-gap')&&replay&&labels.map((name,i)=><section key={name}><b>{name}</b>{replay.sections[i].map(inspectSite)}
            {!replay.sections[i].length&&<small>{i===replay.stop?replay.issue:'未找到可核实的源码'}</small>}</section>)}
          {picked&&<>{picked.kind==='project'&&<button onClick={async()=>{const peer=peers.find(p=>p.root===picked.root);if(peer)try{await openRecentProject(peer);}catch{setMessage('无法打开关联项目');}}}>打开关联项目</button>}
            {links?.filter(e=>e.from===picked.id||e.to===picked.id).map(e=><button className="arch-path" key={e.id} onClick={()=>choose(e.id)}>{names.get(e.from)} → {names.get(e.to)} · {e.relations.length}</button>)}
            {picked.kind==='module' && data.indexId && <ProjectHistory module={picked} indexId={data.indexId} historical={historical}/>}
            {picked.files.map(inspectSite)}</>}
          {edge&&edge.kind!=='ipc'&&edge.kind!=='ipc-gap'&&<><h3 className="arch-route">{names.get(edge.from)} <span>→</span> {names.get(edge.to)}</h3><small>{relationNames[edge.kind]} · {edge.relations.length} 处</small>
            {edge.relations.map((rel,i)=><section key={i}><code>{rel.detail}</code>{rel.evidence.map((site,j)=>{
                const last=rel.evidence.length-1;
                const role=edge.kind==='http' ? (j===0?'发起请求':j===last?'匹配路由':j===last-1?'服务监听':'环境配置') : undefined;
                return siteRow(site,j,role);
              })}
              {!historical&&rel.bindingKey&&peers.length>0&&<select aria-label="绑定目标项目" value="" onChange={e=>void bind(rel.bindingKey!,e.target.value)}><option value="">绑定目标项目…</option>{peers.map(p=><option key={p.root} value={p.root}>{p.name}</option>)}</select>}</section>)}</>}
          {source&&data.indexId&&<SnapshotSource key={[source.digest,source.line,source.column].join('/')} root={root} indexId={data.indexId} site={source}/>}
          {message&&<p role="alert">{message}</p>}
        </aside>}</>}
  </div>;
}
