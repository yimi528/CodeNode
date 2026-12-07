type Point = {x:number; y:number};
export type WireObstacle = Point & {labelWidth:number};

function at(a:Point,c:Point,b:Point,t:number) {
  const u=1-t;
  return {x:u*u*a.x+2*u*t*c.x+t*t*b.x,y:u*u*a.y+2*u*t*c.y+t*t*b.y};
}

// Try shallow curves first, reserving space for the glyph and its caption.
// Route in the resting view, then keep this control point attached to the plane.
export function wireControl(a:WireObstacle,b:WireObstacle, obstacles:WireObstacle[],lane=0) {
  const dx=b.x-a.x,dy=b.y-a.y,length=Math.max(1,Math.hypot(dx,dy));
  let bestScore=Infinity, control={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
  for(const offset of [14,-18,48,-52,88,-92,144,-148,208,-212]){
    const bend=offset+lane;
    const c={x:(a.x+b.x)/2-dy/length*bend,y:(a.y+b.y)/2+dx/length*bend};
    let score=Math.abs(offset);
    for(let step=1;step<32;step++){
      const p=at(a,c,b,step/32);
      for(const node of obstacles){
        const x=Math.abs(p.x-node.x), y=p.y-node.y;
        if(node!==a && node!==b && x<34 && y>-30 && y<25) score+=350;
        if(x<node.labelWidth/2+5 && y>19 && y<44) score+=250;
      }
    }
    if(score<bestScore){bestScore=score;control=c;}
    if(score===14) break;
  }
  return control;
}

export function projectWire(a:Point,b:Point,control:Point) {
  // Clip the curve at the glyph boundaries. The arrowhead and the gap marker
  // share this curve so neither can drift onto a nearby module.
  function outside(p:Point,node:Point){
    return Math.abs(p.x-node.x)>27 || Math.abs(p.y-node.y)>22;
  }
  let start=0,end=1;
  while(start<.48 && !outside(at(a,control,b,start),a)) start+=.01;
  while(end>.52 && !outside(at(a,control,b,end),b)) end-=.01;
  const first=at(a,control,b,start),last=at(a,control,b,end);
  const tangent={x:(1-start)*(control.x-a.x)+start*(b.x-control.x),y:(1-start)*(control.y-a.y)+start*(b.y-control.y)};
  const c={x:first.x+(end-start)*tangent.x,y:first.y+(end-start)*tangent.y};
  const endSpeed=2*Math.hypot(last.x-c.x,last.y-c.y);
  const gapPosition=1-Math.min(.38,18/Math.max(1,endSpeed));
  return {d:`M${first.x} ${first.y} Q${c.x} ${c.y} ${last.x} ${last.y}`,gap:at(first,c,last,gapPosition)};
}
