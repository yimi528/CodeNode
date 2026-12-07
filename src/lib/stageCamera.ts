import { initialStageView } from './stageSceneRenderer';

type View = typeof initialStageView;
export function orbit(view:View, horizontal:number, vertical:number, minPitch=.08):View {
  return {...view, azimuth:(view.azimuth+horizontal)%(Math.PI*2),
    elevation:Math.max(minPitch, Math.min(1.52,view.elevation+vertical))};
}

export function wheelView(view:View, event:WheelEvent, height:number, minPitch=.08):View {
  const unit=event.deltaMode===1?16:event.deltaMode===2?height:1;
  // Chromium represents a trackpad pinch as a Ctrl-modified wheel gesture.
  if(event.ctrlKey || event.deltaMode!==0){
    return {...view, zoom:Math.max(.4,Math.min(3,view.zoom*Math.exp(-event.deltaY*unit*(event.ctrlKey ? .01 : .002))))};
  }
  return orbit(view,event.deltaX*.006,-event.deltaY*.005,minPitch);
}
