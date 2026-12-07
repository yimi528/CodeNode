import type { stageProjection } from '../lib/stageSceneRenderer';
import './orientationGlobe.css';

type Point = [number, number, number];
const directions: { label: string; meaning: string; axis: Point }[] = [
  {label:'U',meaning:'上',axis:[0,1,0]}, {label:'D',meaning:'下',axis:[0,-1,0]},
  {label:'R',meaning:'右',axis:[1,0,0]}, {label:'L',meaning:'左',axis:[-1,0,0]},
  {label:'F',meaning:'前',axis:[0,0,1]}, {label:'B',meaning:'后',axis:[0,0,-1]},
];
const radius=33;
const circles: Point[][] = [];
for (const latitude of [-Math.PI/4,0,Math.PI/4]) {
  circles.push(Array.from({length:49},(_,i)=>{
    const t=i*Math.PI/24;
    return [Math.cos(t)*Math.cos(latitude),Math.sin(latitude),Math.sin(t)*Math.cos(latitude)];
  }));
}
for (const longitude of [0,Math.PI/4,Math.PI/2,3*Math.PI/4]) {
  circles.push(Array.from({length:49},(_,i)=>{
    const t=i*Math.PI/24;
    return [Math.cos(longitude)*Math.cos(t),Math.sin(t),Math.sin(longitude)*Math.cos(t)];
  }));
}

export default function OrientationGlobe({project}:{project:ReturnType<typeof stageProjection>}) {
  const axes=directions.map(({label,meaning,axis})=>({label,meaning,...project(axis)})).sort((a,b)=>b.depth-a.depth);
  const paths=circles.map(circle=>{
    let drawing=false;
    return circle.map(point=>{
      const p=project(point);
      if(p.depth<0){drawing=false;return '';}
      const command=drawing?'L':'M';
      drawing=true;
      return command+(p.x*radius).toFixed(1)+' '+(p.y*radius).toFixed(1);
    }).join(' ');
  });
  // On an axial view the far pole sits behind the near pole. Give the near
  // label priority wherever their screen footprints would coincide.
  const visible:typeof axes=[];
  for(const axis of axes){
    if(visible.every(other=>Math.hypot(axis.x-other.x,axis.y-other.y)*radius>13))visible.push(axis);
  }
  const description='方向球，朝向'+axes.filter(a=>a.depth>.28).map(a=>a.meaning).join('、');
  return <svg className="orientation-globe" viewBox="-43 -43 86 86" role="img" aria-label={description}>
    <title>{description}</title>
    <circle r={radius} className="globe-surface"/>
    <path className="globe-grid" d={paths.join(' ')}/>
    {visible.slice().reverse().map(axis=><g key={axis.label} data-pole={axis.label}
      data-facing={axis.depth>=0?'near':'far'} transform={`translate(${axis.x*radius} ${axis.y*radius})`}>
      <title>{axis.label} · {axis.meaning}</title>
      <circle r="7.3"/><text textAnchor="middle" dominantBaseline="central">{axis.label}</text>
    </g>)}
  </svg>;
}
