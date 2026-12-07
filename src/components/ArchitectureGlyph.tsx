import type { ArchitectureModule } from '../lib/architecture';

// The same materials light every miniature from the upper left. SVG paint
// servers are shared by the stage so rotating or selecting a node stays cheap.
export function ArchitectureMaterials() {
  return <>
    {[
      ['nickel', '#c9d6d9', '#788d99', '#465a66'],
      ['edge', '#758b98', '#3e505e', '#263540'],
      ['glass', '#304e61', '#182f40', '#101f2b'],
      ['jade', '#c4e5d9', '#7da79a', '#416f65'],
    ].map(([name,light,mid,dark])=><linearGradient key={name} id={'material-'+name} x2=".8" y2="1">
      <stop stopColor={light}/><stop offset=".46" stopColor={mid}/><stop offset="1" stopColor={dark}/>
    </linearGradient>)}
    <radialGradient id="module-shadow"><stop stopColor="#060a0d" stopOpacity=".52"/><stop offset="1" stopColor="#060a0d" stopOpacity="0"/></radialGradient>
    <radialGradient id="architecture-deck" cx=".36" cy=".26" r=".83">
      <stop stopColor="var(--arch-deck-light)"/><stop offset="1" stopColor="var(--arch-deck-dark)"/>
    </radialGradient>
    <pattern id="architecture-grid" width="24" height="24" patternUnits="userSpaceOnUse">
      <path d="M0 24V0h24" fill="none" stroke="var(--arch-grid)" strokeWidth=".5"/>
    </pattern>
  </>;
}

function RackUnit({y}:{y:number}) {
  return <g transform={`translate(0 ${y})`}>
    <path className="metal-face" d="m-24-4 7-5 39 3-7 5Z"/>
    <path className="metal-wall" d="m15-1 7-5v9l-7 5Z"/>
    <path className="rack-front" d="m-24-4 39 3v9l-39-3Z"/>
    <path className="engraving" d="m-19-1 11 .9m-11 2 11 .9m4-2.6 3 .2m0 2.8-3-.2"/>
    <circle className="status-lamp" cx="10" cy="3" r="1.35"/>
  </g>;
}

function Wafer({x,y}:{x:number;y:number}) {
  return <g transform={`translate(${x} ${y})`}>
    <path className="metal-wall" d="m-12-2 12 6 12-6v8L0 12l-12-6Z"/>
    <path className="metal-face" d="M-12-2 0-8l12 6L0 4Z"/>
    <path className="bevel" d="M-11-2 0 3.4 11-2"/>
  </g>;
}

export function ArchitectureGlyph({node,flat}:{node:ArchitectureModule;flat:boolean}) {
  const name=node.name.toLowerCase().split('/').pop() || '';
  if(node.kind==='unresolved') return <g className="miniature">
    <path className="amber-socket" d="m0-19 18 9.5v19L0 19l-18-9.5v-19Z"/>
    <path className="socket-seam" d="m0-14 13 7v14L0 14l-13-7V-7Z"/>
    <path className="socket-contact" d="M-5-4c0-7 12-7 12 0 0 4-6 4-6 8m0 4v1"/>
  </g>;
  if(node.kind==='project') return <g className="miniature">
    {[-1,-7,-13].map((y,i)=><g key={y} transform={`translate(0 ${y+9})`}>
      <path className="jade-wall" d="m-23-1 23 10 23-10v4L0 14-23 3Z"/>
      <path className="jade-face" d="M-23-1 0-11 23-1 0 9Z"/>
      {i===2&&<path className="inlay" d="m-9-1 9-4 9 4-9 4Z"/>}
    </g>)}
  </g>;
  if(/^(pages?|views?|screens?|frontend|ui)$/.test(name)) return <g className="miniature">
    {!flat&&<><path className="metal-wall" d="m-6 8 10 1v7l7 3-4 2-18-2 7-4Z"/><path className="bevel" d="m-10 18 18 2 4-1"/></>}
    <g transform="matrix(1 .08 0 1 -1 -2)">
      <rect className="metal-face" x="-22" y="-16" width="44" height="31" rx="3.1"/>
      <rect className="screen" x="-19.7" y="-13.5" width="39.4" height="25" rx="1.4"/>
      <path className="screen-toolbar" d="M-18-8h36"/>
      <path className="screen-content" d="M-15-4h6V7h-6Zm10 0h18v3H-5Zm0 6H7v1H-5Zm0 4h9v1h-9Z"/>
      <circle className="status-lamp" cx="-16" cy="-11" r=".95"/>
    </g>
  </g>;
  if(/^(api|apis|services?|routes?|handlers?|controllers?)$/.test(name)) return <g className="miniature">
    <RackUnit y={10}/><RackUnit y={0}/><RackUnit y={-10}/>
  </g>;
  if(/^(electron|runtime|core|kernel)$/.test(name)) return <g className="miniature" transform="matrix(.98 .12 -.18 .94 0 0)">
    <path className="pin-bank" d={[-10,-5,0,5,10].map(n=>`M${n}-20v5 M${n} 15v5 M-22 ${n}h6 M16 ${n}h6`).join(' ')}/>
    <rect className="metal-wall" x="-17" y="-15" width="34" height="32" rx="3"/>
    <rect className="metal-face" x="-16" y="-16" width="32" height="29" rx="3"/>
    <rect className="screen" x="-9" y="-10" width="18" height="17" rx="1.5"/>
    <path className="die-traces" d="M-6-6h8v8h-5v-5h8M-6 4h3"/>
    <circle className="status-lamp" cx="12" cy="9" r="1"/>
  </g>;
  if(/^(components?|widgets?|controls?)$/.test(name)) return <g className="miniature">
    <Wafer x={-11} y={-4}/><Wafer x={11} y={-4}/><Wafer x={0} y={5}/>
  </g>;
  const hash=Array.from(node.id).reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,7);
  const sides=4+hash%4, rx=15+(hash>>>5)%8, ry=10+(hash>>>9)%6;
  const points=(dy:number)=>Array.from({length:sides},(_,i)=>{
    const angle=i*2*Math.PI/sides;return [Math.cos(angle)*rx,Math.sin(angle)*ry+dy].join(',');
  }).join(' ');
  return <g className="miniature"><polygon className="metal-wall" points={points(flat?0:6)}/><polygon className="metal-face" points={points(flat?0:-3)}/>
    <path className="engraving" d={['M-6-2h12','M-5 2l5-7 5 7','M-4-6v7m7-7v7','M-6 0l6-6 6 6'][hash%4]}/></g>;
}
