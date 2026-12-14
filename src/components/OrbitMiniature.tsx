import type { ArchitectureModule } from '../lib/architecture';
import type { stageProjection } from '../lib/stageSceneRenderer';

type Point = [number,number,number];
type Project = ReturnType<typeof stageProjection>;

// Group files by immediate child. Cap the skyline at four masses per district.
export function cityBlocks(node:ArchitectureModule) {
  const groups=new Map<string,number>();
  for(const {file} of node.files){
    const relative=file.startsWith(node.name+'/')?file.slice(node.name.length+1):file;
    const key=relative.split('/')[0];
    groups.set(key,(groups.get(key)??0)+1);
  }
  const counts=[...groups.values()].sort((a,b)=>b-a);
  if(counts.length>4) counts.splice(3,counts.length-3,counts.slice(3).reduce((a,b)=>a+b,0));
  return counts.length?counts.sort((a,b)=>b-a):[0];
}

export function OrbitMiniature({node,project,blocks}:{node:ArchitectureModule;project:Project;blocks:number[]}) {
  const points=(vertices:Point[])=>vertices.map(v=>{
    const p=project(v);
    return p.x+','+p.y*.83;
  }).join(' ');
  const rim=(x:number,z:number,r:number,y:number):Point[]=>[
    [x-r,y,z-r],[x+r,y,z-r],[x+r,y,z+r],[x-r,y,z+r],
  ];
  if(node.kind==='unresolved')return <g className="miniature city-gap">
    <polygon points={points(rim(0,0,24,0))}/>
    <path d="M0 -8 9 7H-9Z M0 -3V1 M0 4v.2"/>
  </g>;
  const normals=([[0,0,-1],[1,0,0],[0,0,1],[-1,0,0]] as Point[]).map(project);
  const up=project([0,1,0]);
  const total=node.files.length;
  const height=total?40+Math.min(34,9*Math.log2(total)):44;
  const service=/^(api|services?|routes?|controllers?)$/i.test(node.name.split('/').pop()!);
  const pages=/^(pages?|views?|screens?)$/i.test(node.name.split('/').pop()!);
  const towers=blocks.map((count,i)=>{
    const x=blocks.length===1?0:i%2?13:-13;
    const z=blocks.length<=2?0:i<2?-13:13;
    const r=blocks.length===1?(service?16:22):11;
    const h=Math.min(78,height+(service?25:0))*(i===0?1:.48+.36*count/blocks[0]);
    return {x,z,r,h,base:0,depth:project([x,0,z]).depth};
  }).flatMap(t=>pages && blocks.length===1?[0,1,2].map(i=>({
    ...t,r:26-5*i,base:i*t.h/3,h:(i+1)*t.h/3,depth:i*up.depth
  })):[t]).sort((a,b)=>a.depth-b.depth);
  return <g className="miniature city-block">
    {towers.map(({x,z,r,h,base})=>{
      const low=rim(x,z,r,base),high=rim(x,z,r,h);
      return <g key={[x,z,base].join(',')}>
        {low.map((a,i)=>{
          const j=(i+1)%4;
          const normal=normals[i];
          if(normal.depth<=0)return null;
          return <polygon key={i} data-wall={i} className={normal.x<0?'city-west':'city-east'}
            points={points([a,high[i],high[j],low[j]])}/>;
        })}
        <polygon className={up.depth>=0?'city-roof':'city-base'} points={points(up.depth>=0?high:low)}/>
      </g>;
    })}
  </g>;
}
