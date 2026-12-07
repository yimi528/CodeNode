import { wheelView } from '../../lib/stageCamera';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { sceneAtStage, type StageRecord } from '../../lib/stageScene';
import { drawStageScene, initialStageView, stageProjection } from '../../lib/stageSceneRenderer';
import { useUiStore } from '../../store/uiStore';
import { CanvasIconButton } from '../CanvasIcons';
import OrientationGlobe from '../OrientationGlobe';
import './StageScene.css';

function StageOrientation({ view, onReset }: { view: typeof initialStageView; onReset: () => void }) {
  const project = stageProjection(view);
  const pitch = Math.round(view.elevation * 180 / Math.PI);
  const direction = Math.abs(pitch) <= 2 ? '平视地面' : pitch > 0 ? '俯视地面' : '仰视地面';
  return <aside className="stage-orientation" aria-label="场景方向" onDoubleClick={event => event.stopPropagation()}>
    <OrientationGlobe project={project}/>
    <div><span className="stage-view-direction">{direction}</span>
      <CanvasIconButton icon="fit" label="复位视角" onClick={onReset} />
    </div>
  </aside>;
}

export default function StageScene({ open, selectedId, timeline, onStep }: {
  open: boolean;
  selectedId: string;
  timeline: StageRecord[];
  onStep: (direction: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState(initialStageView);
  const theme = useUiStore(state => state.theme);
  const frameRef = useRef({view, theme});
  const pointer = useRef<{ id: number; x: number; y: number } | null>(null);
  const renderRef = useRef<() => void>(() => {});
  const animationId = useRef<string | undefined>(undefined);
  const components = useMemo(() => open ? sceneAtStage(timeline, selectedId) : [], [open, timeline, selectedId]);
  const attemptId = timeline.find(stage => stage.nodeId === selectedId)?.evidence.attemptId;

  useLayoutEffect(() => {
    frameRef.current = {view, theme};
    renderRef.current();
  }, [view, theme]);

  const zoomBy = useCallback((factor: number) => {
    setView(current => ({ ...current, zoom: Math.max(.4, Math.min(3, current.zoom * factor)) }));
  }, []);

  const reset = () => {
    setView(initialStageView);
    canvasRef.current?.focus({preventScroll: true});
  };

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.focus({ preventScroll: true });
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      setView(current => wheelView(current,event,canvas.clientHeight,-.85));
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, [open]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const animate = attemptId && animationId.current !== attemptId && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    animationId.current = attemptId;
    const start = performance.now();
    let frame = 0;
    let width = 0, height = 0;
    function schedule() {
      if (!frame) frame = requestAnimationFrame(draw);
    }
    function draw(now: number) {
      frame = 0;
      if (width < 1 || height < 1 || !ctx) return;
      const progress = animate ? Math.max(0, Math.min(1, (now - start) / 390)) : 1;
      drawStageScene(ctx, width, height, frameRef.current.view, components, 1 - (1 - progress) ** 3, frameRef.current.theme);
      if (progress < 1) schedule();
    }
    const resize = () => {
      const nextWidth = canvas.clientWidth;
      const nextHeight = canvas.clientHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = nextWidth;
      height = nextHeight;
      const pixelWidth = Math.round(width * ratio);
      const pixelHeight = Math.round(height * ratio);
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      schedule();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    renderRef.current = schedule;
    resize();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      renderRef.current = () => {};
    };
  }, [components, attemptId, open]);

  const turn = (horizontal: number, vertical = 0) => {
    setView(current => ({
      ...current, azimuth: (current.azimuth + horizontal) % (2 * Math.PI),
      elevation: Math.max(-.85, Math.min(1.42, current.elevation + vertical)),
    }));
  };
  const drag = (event: PointerEvent<HTMLCanvasElement>) => {
    const previous = pointer.current;
    if (previous?.id !== event.pointerId) return;
    turn((event.clientX - previous.x) * .012, (event.clientY - previous.y) * .009);
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };

  if (!open) return null;
  return <><canvas ref={canvasRef} className="stage-scene-canvas" role="img" tabIndex={0}
    aria-label={components.map(item => item.label).join('、') || '暂无已记录的组件'}
    aria-description="双指滑动、拖动或使用方向键旋转。触控板捏合或加减键缩放，0 恢复原始大小，Home 复位视角。网格为地面，Y 轴正方向向上。Page Up 和 Page Down 切换阶段，按 Escape 或双击返回。"
    onKeyDown={event => {
      const step = Math.PI / 18;
      switch (event.key) {
        case 'ArrowLeft': turn(-step); break;
        case 'ArrowRight': turn(step); break;
        case 'ArrowUp': turn(0, step); break;
        case 'ArrowDown': turn(0, -step); break;
        case '+':
        case '=': zoomBy(1.2); break;
        case '-': zoomBy(1 / 1.2); break;
        case '0': setView(current => ({...current, zoom: initialStageView.zoom})); break;
        case 'Home': reset(); break;
        case 'PageUp': onStep(-1); break;
        case 'PageDown': onStep(1); break;
        default: return;
      }
      event.preventDefault();
    }}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.focus({ preventScroll: true });
      pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={drag}
    onLostPointerCapture={event => {
      if (pointer.current?.id === event.pointerId) pointer.current = null;
    }} />
    <StageOrientation view={view} onReset={reset}/>
  </>;
}
