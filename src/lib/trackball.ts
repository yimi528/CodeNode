// Right-handed view coordinates: right, up, toward the viewer. Compose in
// view space so a gesture still follows the hand after crossing either pole.
type Vector = [number, number, number];
type Quaternion = [number, number, number, number];
export type TrackballView = { rotation: Quaternion; zoom: number };

function compose(a:Quaternion,b:Quaternion):Quaternion {
  const [x,y,z,w]=a, [i,j,k,s]=b;
  const q:Quaternion=[w*i+x*s+y*k-z*j,w*j-x*k+y*s+z*i,w*k+x*j-y*i+z*s,w*s-x*i-y*j-z*k];
  const n=Math.hypot(...q);
  return [q[0]/n,q[1]/n,q[2]/n,q[3]/n];
}

export function initialTrackball(azimuth:number,elevation:number):TrackballView {
  return {zoom:1,rotation:compose([Math.sin(elevation/2),0,0,Math.cos(elevation/2)],
    [0,-Math.sin(azimuth/2),0,Math.cos(azimuth/2)])};
}

export function turnTrackball(view:TrackballView,dx:number,dy:number):TrackballView {
  const angle=Math.hypot(dx,dy);
  if(!angle)return view;
  const scale=Math.sin(angle/2)/angle;
  return {...view,rotation:compose([dy*scale,dx*scale,0,Math.cos(angle/2)],view.rotation)};
}

export function dragTrackball(view:TrackballView,from:Vector,to:Vector):TrackballView {
  const [x,y,z]=from, [i,j,k]=to;
  return {...view,rotation:compose([y*k-z*j,z*i-x*k,x*j-y*i,1+x*i+y*j+z*k],view.rotation)};
}

export function ballPoint(x:number,y:number,rect:DOMRect):Vector {
  const radius=Math.max(1,Math.min(rect.width,rect.height)*.43);
  const u=(x-rect.left-rect.width/2)/radius, v=(rect.top+rect.height/2-y)/radius;
  const d=u*u+v*v;
  const w=d<.5?Math.sqrt(1-d):.5/Math.sqrt(d);
  const n=Math.hypot(u,v,w);
  return [u/n,v/n,w/n];
}

export function trackballProjection({rotation:[x,y,z,w]}:TrackballView) {
  const right=[1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y)];
  const up=[2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x)];
  const near=[2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)];
  return ([a,b,c]:Vector)=>({
    x:right[0]*a+right[1]*b+right[2]*c,
    y:-(up[0]*a+up[1]*b+up[2]*c),
    depth:near[0]*a+near[1]*b+near[2]*c,
  });
}
