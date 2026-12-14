import type { ArchitectureModule } from './architecture';

export const cityAngle = .68;
type Lot = {x:number; z:number};

// Reserve the centre for the busiest module. Outer lots extend the same
// neighbourhood without moving existing buildings when a snapshot changes.
const lots = [
  [0,-45],[-150,105],[150,105],[-150,-195],[150,-195],[-300,-45],[300,-45],[0,255],
  [-300,255],[300,255],[0,-195],[-300,-195],[300,-195],
  [-150,255],[150,255],[-150,-45],[150,-45],[-300,105],[300,105],[0,105],
].map(([u,v])=>({
  x:u*Math.cos(cityAngle)-v*Math.sin(cityAngle),
  z:u*Math.sin(cityAngle)+v*Math.cos(cityAngle),
}));

export function cityLayout(nodes:ArchitectureModule[],degree:Map<string,number>,prior?:Map<string,Lot>) {
  const result=new Map<string,Lot>();
  const free=new Set(lots);
  for(const n of nodes){
    const lot=prior?.get(n.id);
    if(lot && free.delete(lot)) result.set(n.id,lot);
  }
  const ranked=nodes.slice().sort((a,b)=>Number(a.kind!=='module')-Number(b.kind!=='module')
    || (degree.get(b.id)||0)-(degree.get(a.id)||0));
  for(const [kind,lot] of [['project',lots[4]],['unresolved',lots[7]]] as const){
    const first=ranked.find(n=>n.kind===kind);
    if(first&&!result.has(first.id)&&free.delete(lot))result.set(first.id,lot);
  }
  for(const n of ranked){
    if(result.has(n.id)) continue;
    const lot=free.values().next().value;
    if(lot){result.set(n.id,lot);free.delete(lot);}
  }
  return result;
}

export function cityOverview(nodes:ArchitectureModule[],degree:Map<string,number>,priority?:Set<string>){
  const resolved=nodes.filter(n=>n.kind!=='unresolved');
  const pool=nodes.length-resolved.length>1&&resolved.length?resolved:nodes;
  return pool.slice().sort((a,b)=>Number(!!priority?.has(b.id))-Number(!!priority?.has(a.id))
    || (degree.get(b.id)||0)-(degree.get(a.id)||0)).slice(0,7);
}
