import type { ReactNode } from 'react';
import type { ArchitectureModule } from '../lib/architecture';
import type { stageProjection } from '../lib/stageSceneRenderer';

type Point = [number, number, number];
type Project = ReturnType<typeof stageProjection>;
type Face = { depth: number; element: ReactNode };
type Finish = { lid?: string; wall?: string; front?: ReactNode; top?: ReactNode; back?: ReactNode };

// Project each face and its printed details together. Labels remain in screen space.
export function OrbitMiniature({node,project}:{node:ArchitectureModule;project:Project}) {
  const faces: Face[] = [];
  function face(corners:Point[],material:string,art?:ReactNode) {
    const screen=corners.map(project);
    const [a,b,c]=screen;
    if ((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)>=0) return;
    faces.push({
      depth:screen.reduce((sum,p)=>sum+p.depth,0)/screen.length,
      element:<g key={faces.length}><polygon className={material} points={screen.map(p=>p.x+','+p.y).join(' ')}/>{art}</g>,
    });
  }
  function print(origin:Point,right:Point,down:Point,art?:ReactNode) {
    if(!art)return null;
    const a=project(origin), b=project(right), c=project(down);
    return <g transform={`matrix(${b.x-a.x} ${b.y-a.y} ${c.x-a.x} ${c.y-a.y} ${a.x} ${a.y})`}>{art}</g>;
  }
  function prism(rim:[number,number][],bottom:number,top:number,finish:Finish={}) {
    const low:Point[]=rim.map(([x,z])=>[x,bottom,z]);
    const high:Point[]=rim.map(([x,z])=>[x,top,z]);
    const [x,,z]=high[0];
    face(high.slice().reverse(),finish.lid||'metal-face',print([x,top,z],[x+1,top,z],[x,top,z+1],finish.top));
    face(low,finish.wall||'metal-wall');
    for(let i=0;i<rim.length;i++){
      const next=(i+1)%rim.length;
      const [ox,,oz]=high[next];
      const art=i===2?finish.front:i===0?finish.back:undefined;
      face([low[i],high[i],high[next],low[next]],finish.wall||'metal-wall',
        print([ox,top,oz],[ox+(i===0?-1:1),top,oz],[ox,top-1,oz],art));
    }
  }
  function box(x:number,y:number,z:number,w:number,h:number,d:number,finish:Finish={}) {
    const l=x-w/2,r=x+w/2,b=z-d/2,f=z+d/2;
    prism([[l,b],[r,b],[r,f],[l,f]],y,y+h,finish);
  }
  const name=node.name.toLowerCase().split('/').pop()||'';
  if(node.kind==='unresolved'){
    const rim:[number,number][]=Array.from({length:6},(_,i)=>[19*Math.cos(i*Math.PI/3),19*Math.sin(i*Math.PI/3)]);
    // Place the question mark in the centre of the horizontal cap.
    prism(rim,-7,5,{lid:'amber-socket',wall:'amber-socket',top:<path transform="translate(-20 0)" className="socket-contact" d="M-5-4c0-7 12-7 12 0 0 4-6 4-6 8m0 4v1"/>});
  } else if(node.kind==='project'){
    for(const y of [-11,-4,3]) box(0,y,0,32,4,29,{lid:'jade-face',wall:'jade-wall',top:y===3?<rect className="inlay" x="8" y="7" width="16" height="15"/>:null});
  } else if(/^(pages?|views?|screens?|frontend|ui)$/.test(name)){
    box(0,-18,0,22,2,12);box(0,-16,0,5,10,4);
    box(0,-8,0,42,27,4,{front:<>
      <rect className="screen" x="1.6" y="1.6" width="38.8" height="23" rx="1"/>
      <path className="screen-toolbar" d="M3 7h36"/><path className="screen-content" d="M6 10h6v11H6Zm10 0h18v3H16Zm0 6H28v1H16Z"/>
    </>,back:<path className="engraving" d="M15 15h12m-12 2h12m-12 2h12"/>});
  } else if(/^(api|apis|services?|routes?|handlers?|controllers?)$/.test(name)){
    for(const y of [-13,-4,5]) box(0,y,0,38,7,21,{
      front:<><path className="engraving" d="M4 2h12M4 4h12"/><circle className="status-lamp" cx="32" cy="3.5" r="1.3"/></>,
      back:<path className="engraving" d="M4 2h6v3H4Zm10 0h3v3h-3Zm12 0h8m-8 2h8"/>,
    });
  } else if(/^(electron|runtime|core|kernel)$/.test(name)){
    for(const n of [-10,-5,0,5,10]){
      box(n,-4,0,1.8,2,37);box(0,-4,n,39,2,1.8);
    }
    box(0,-3,0,32,8,29,{top:<><rect className="screen" x="7" y="6" width="18" height="16" rx="1.5"/>
      <path className="die-traces" d="M10 10h8v8h-5v-5h8"/></>});
  } else if(/^(components?|widgets?|controls?)$/.test(name)){
    box(-11,-5,-6,17,10,14);box(10,-4,-6,16,12,14);box(0,-6,10,16,9,14);
  } else {
    const hash=Array.from(node.id).reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,7);
    const sides=4+hash%4;
    prism(Array.from({length:sides},(_,i)=>[19*Math.cos(i*2*Math.PI/sides),15*Math.sin(i*2*Math.PI/sides)]),-7,6);
  }
  return <g className="miniature orbit-miniature">{faces.sort((a,b)=>a.depth-b.depth).map(f=>f.element)}</g>;
}
