import { cityLayout, cityOverview } from './cityLayout';
import type { ArchitectureResult, ArchitectureModule, ArchitectureLink } from './architecture';

type Network = NonNullable<ArchitectureResult['workspace']>;
export type PlaybackFrame = ReturnType<typeof nextFrame>;
type Slots = Map<string, {x:number; z:number}>;

function compare<T extends {id:string}>(before:T[] | undefined, after:T[], fingerprint:(item:T)=>string) {
  const remaining = new Map((before ?? after).map(item => [item.id,item]));
  const added = new Set<string>(), modified = new Set<string>();
  for (const item of after) {
    const old = remaining.get(item.id);
    if (!old) added.add(item.id);
    else if (old !== item && fingerprint(old) !== fingerprint(item)) modified.add(item.id);
    remaining.delete(item.id);
  }
  return {added,modified,removed:[...remaining.values()]};
}

const moduleKey = (node:ArchitectureModule) => JSON.stringify([node.name,node.files.map(f=>[f.file,f.digest]).sort()]);
const linkKey = (link:ArchitectureLink) => JSON.stringify(link.relations.map(r=>JSON.stringify([
  r.detail,r.evidence.map(s=>[s.project,s.file])
])).sort());

export function nextFrame(data:ArchitectureResult, previous?:{data:ArchitectureResult; slots:Slots; city:Slots}) {
  const net:Network = data.workspace!;
  const before = previous?.data.workspace;
  const nodes = compare(before?.modules,net.modules,moduleKey);
  const wires = compare(before?.links,net.links,linkKey);
  const slots:Slots = new Map();
  const degree = new Map<string,number>();
  for (const e of net.links) for (const id of [e.from,e.to]) degree.set(id,(degree.get(id)||0)+e.relations.length);
  // Keep surviving positions. Fill the widest gaps first, even when seeking backwards.
  for (const outer of [false,true]) {
    const count = outer ? 8 : 12;
    const radius = outer ? 285 : 165;
    const candidates = Array.from({length:count},(_,i)=>{
      const phi = 2*Math.PI*i/count-.5;
      return {x:Math.cos(phi)*radius,z:Math.sin(phi)*radius};
    });
    const group = net.modules.filter(n=>(n.kind!=='module')===outer);
    const placed: {x:number;z:number}[] = [];
    for (const n of group) {
      const p = previous?.slots.get(n.id);
      if (p) { slots.set(n.id,p); placed.push(p); }
    }
    const distance = (p:typeof candidates[number]) => Math.min(...placed.map(q=>Math.hypot(q.x-p.x,q.z-p.z)));
    group.sort((a,b)=>(degree.get(b.id)||0)-(degree.get(a.id)||0));
    for (const node of group) {
      if (placed.length===count) break;
      if (slots.has(node.id)) continue;
      const best = candidates.reduce((p,q)=>distance(q)>distance(p)?q:p);
      slots.set(node.id,best);
      placed.push(best);
    }
  }
  const city=cityLayout(cityOverview(net.modules,degree,new Set([...nodes.added,...nodes.modified])),degree,previous?.city);
  return {data,city,priorCity:previous?.city,slots,prior:previous?.slots,nodes,wires};
}
