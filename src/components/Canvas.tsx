import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  useReactFlow,
  SelectionMode,
  type NodeChange,
  type EdgeChange,
  type Connection,
  type Dimensions,
  type Node,
  type Edge,
} from '@xyflow/react';
import { useGraphStore } from '../store/graphStore';
import { useProjectStore } from '../store/projectStore';
import { useUiStore } from '../store/uiStore';
import { useSessionStore } from '../store/sessionStore';
import { projectPlanOnCanvas } from '../lib/planCanvas';
import { useCanvasPlan } from '../lib/useCanvasPlan';
import { readMaterial } from '../lib/materialFile';
import { newNodeId } from '../lib/nodePlacement';
import { NodeCaptions } from '../nodes/NodeCaptions';
import { nodeTypes } from '../nodes';
import { edgeTypes } from '../edges';
import { childIdsOf, computeChildren, parentIdOf, isDescendantOf } from '../lib/flow';
import { useSpacePan } from '../hooks/useSpacePan';
import { isWorkflowStage } from '../lib/workflowRunState';
import WorkflowCanvasLayer, { CANVAS_GRID_SIZE } from './WorkflowCanvasLayer';
import CanvasTooltip from './CanvasTooltip';
import NodeActions from './NodeActions';
import CanvasActions from './CanvasActions';
import CanvasQuickActions from './CanvasQuickActions';
import './canvasControls.css';

const snapGrid: [number, number] = [CANVAS_GRID_SIZE, CANVAS_GRID_SIZE];

function collectHiddenIds(nodes: Node[]): Set<string> {
  const hidden = new Set<string>();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const visit = (id: string) => {
    const node = byId.get(id);
    if (!node) return;
    for (const cid of childIdsOf(node)) {
      hidden.add(cid);
      visit(cid);
    }
  };
  for (const n of nodes) {
    if (n.type === 'scope' && (n.data as { collapsed?: boolean })?.collapsed) visit(n.id);
  }
  return hidden;
}

type Pt = { x: number; y: number };
type BoundaryDirection = 'in' | 'out';

function segIntersect(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const rX = b.x - a.x;
  const rY = b.y - a.y;
  const sX = d.x - c.x;
  const sY = d.y - c.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((c.x - a.x) * sY - (c.y - a.y) * sX) / denom;
  const u = ((c.x - a.x) * rY - (c.y - a.y) * rX) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: a.x + t * rX, y: a.y + t * rY };
}

function scopeBoundaryId(
  nodeId: string,
  direction: BoundaryDirection,
  byId: Map<string, Node>,
  edges: Edge[],
  visited = new Set<string>(),
): string {
  const node = byId.get(nodeId);
  if (!node || node.type !== 'scope' || visited.has(nodeId)) return nodeId;
  if ((node.data as { collapsed?: boolean } | undefined)?.collapsed) return nodeId;

  const members = computeChildren(node, [...byId.values()]);
  if (!members.length) return nodeId;
  const memberIds = new Set(members.map((member) => member.id));
  const boundary = members.filter((member) => {
    const connectedInside = edges.some((edge) =>
      direction === 'in'
        ? edge.target === member.id && memberIds.has(edge.source)
        : edge.source === member.id && memberIds.has(edge.target)
    );
    return !connectedInside;
  });
  const candidates = boundary.length ? boundary : members;
  candidates.sort((a, b) => {
    const xDelta = a.position.x - b.position.x;
    if (xDelta !== 0) return direction === 'in' ? xDelta : -xDelta;
    const yDelta = a.position.y - b.position.y;
    return direction === 'in' ? yDelta : -yDelta;
  });

  const nextVisited = new Set(visited);
  nextVisited.add(nodeId);
  return scopeBoundaryId(candidates[0].id, direction, byId, edges, nextVisited);
}

function visualEdgeNodeIds(edge: Edge, byId: Map<string, Node>, edges: Edge[]) {
  return {
    source: scopeBoundaryId(edge.source, 'out', byId, edges),
    target: scopeBoundaryId(edge.target, 'in', byId, edges),
  };
}

function edgePoints(edge: Edge, byId: Map<string, Node>, edges: Edge[]): Pt[] {
  const ids = visualEdgeNodeIds(edge, byId, edges);
  const s = byId.get(ids.source);
  const t = byId.get(ids.target);
  if (!s || !t) return [];
  const sw = (s.measured?.width as number) || 88;
  const sh = (s.measured?.height as number) || 64;
  const tw = (t.measured?.width as number) || 88;
  const th = (t.measured?.height as number) || 64;
  const pts: Pt[] = [
    { x: s.position.x + sw, y: s.position.y + sh / 2 },
    { x: t.position.x, y: t.position.y + th / 2 },
  ];
  const wp = ((edge.data as { waypoints?: Pt[] } | undefined)?.waypoints) || [];
  if (wp.length) {
    return [pts[0], ...wp, pts[1]];
  }
  return pts;
}

function lineHitsEdge(dragPts: Pt[], edgePts: Pt[]): Pt | null {
  if (dragPts.length < 2 || edgePts.length < 2) return null;
  for (let i = 0; i + 1 < dragPts.length; i++) {
    for (let j = 0; j + 1 < edgePts.length; j++) {
      const hit = segIntersect(dragPts[i], dragPts[i + 1], edgePts[j], edgePts[j + 1]);
      if (hit) return hit;
    }
  }
  return null;
}

export default function Canvas() {
  const rasterSupported = typeof document !== 'undefined' && !!document.createElement('canvas').getContext('2d');
  const { spacePressed } = useSpacePan();
  const [hand, setHand] = useState(false);
  const [minimap, setMinimap] = useState(false);
  const [links, setLinks] = useState(true);
  const [snap, setSnap] = useState(false);
  const singleSelection = useGraphStore(s => s.selectedIds.length === 1);
  const panning = spacePressed || hand;
  const nodes = useGraphStore((s) => s.nodes);
  const edges = useGraphStore((s) => s.edges);
  const { plan, sourceId } = useCanvasPlan();
  const [planMeasurements, setPlanMeasurements] = useState<{ sourceId: string | null; sizes: Record<string, Dimensions> }>();
  const planSizes = planMeasurements?.sourceId === sourceId ? planMeasurements?.sizes : undefined;
  const planCanvas = useMemo(() => projectPlanOnCanvas(plan, sourceId, nodes, edges, planSizes), [plan, sourceId, nodes, edges, planSizes]);
  const hasPlanNodes = planCanvas.previewIds.size > 0;
  const onNodesChange = useGraphStore((s) => s.onNodesChange);
  const onEdgesChange = useGraphStore((s) => s.onEdgesChange);
  const onConnect = useGraphStore((s) => s.onConnect);
  const commit = useGraphStore((s) => s.commit);
  const deleteNodes = useGraphStore((s) => s.deleteNodes);
  const setSelectedIds = useGraphStore((s) => s.setSelectedIds);
  const setAltDrag = useGraphStore((s) => s.setAltDrag);
  const setDragging = useGraphStore((s) => s.setDragging);
  const closeAddMenu = useUiStore((s) => s.closeAddMenu);
  const sideOpen = useUiStore((s) => s.sideOpen);
  const sideWidth = useUiStore((s) => s.sideWidth);
  const dockOpen = useUiStore((s) => s.dockOpen);
  const setViewport = useUiStore((s) => s.setViewport);
  const pendingViewport = useUiStore((s) => s.pendingViewport);
  const applyPendingViewport = useUiStore((s) => s.applyPendingViewport);
  const progress = useSessionStore((s) => s.progress);
  const { fitView, getViewport, setViewport: rfSetViewport, screenToFlowPosition } = useReactFlow();
  const canvasRef = useRef<HTMLDivElement | null>(null);

  const dragState = useRef<{
    id: string;
    startTime: number;
    startX: number;
    startY: number;
    parentId: string | null;
    ids: string[];
  } | null>(null);
  const hoverScope = useRef<string | null>(null);
  const lineEdit = useRef<{ mode: 'cut' | 'waypoint'; points: Pt[]; screenPts: Pt[]; hits: Map<string, Pt> } | null>(null);
  const [cutLine, setCutLine] = useState<Pt[]>([]);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);

  useEffect(() => {
    const v = applyPendingViewport();
    if (v) rfSetViewport(v, { duration: 300 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingViewport]);

  // 面板开合、侧栏宽度或底部 dock 变化后，让 React Flow 重新计算可视区域。
  // 这里做轻微防抖，避免拖动侧栏分隔条时不断跳动视口。
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let timer: number | null = null;
    const refit = () => {
      if (timer != null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!el.querySelector('.ec-view') && el.clientWidth && el.clientHeight && (useGraphStore.getState().nodes.length > 0 || hasPlanNodes)) {
          fitView({ padding: 0.2, duration: 220 });
        }
      }, 180);
    };
    const observer = new ResizeObserver(refit);
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timer != null) window.clearTimeout(timer);
    };
  }, [fitView, sideOpen, sideWidth, dockOpen, hasPlanNodes]);

  // Agent 进度扫描：沿画布连线逐条推进高亮
  useEffect(() => {
    const p = useSessionStore.getState().progress;
    if (!p || !p.running) return;
    const t = setTimeout(() => useSessionStore.getState().setProgressIndex(p.index + 1), 380);
    return () => clearTimeout(t);
  }, [progress?.index, progress?.running]);

  const hiddenIds = collectHiddenIds(nodes);
  const visibleNodes = planCanvas.nodes.filter((n) => !hiddenIds.has(n.id));
  const visibleEdges = planCanvas.edges.filter((e) => !hiddenIds.has(e.source) && !hiddenIds.has(e.target));
  const byId = new Map(planCanvas.nodes.map((n) => [n.id, n]));
  const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));
  const renderableEdges = links ? visibleEdges.filter((edge) => {
    const endpointIds = visualEdgeNodeIds(edge, byId, visibleEdges);
    const source = byId.get(endpointIds.source);
    const target = byId.get(endpointIds.target);
    // scope 是纯 Frame，没有 socket；只有成功映射到可见成员节点的边才绘制。
    return (
      visibleNodeIds.has(endpointIds.source) &&
      visibleNodeIds.has(endpointIds.target) &&
      source?.type !== 'scope' &&
      target?.type !== 'scope'
    );
  }) : [];

  const displayEdges = renderableEdges.map((e) => {
    const base = {
      ...e,
      ...visualEdgeNodeIds(e, byId, visibleEdges),
      type: 'waypoint',
      animated: false,
      markerEnd: undefined,
    };
    if (!progress || !progress.edgeIds.length) return base;
    const idx = progress.edgeIds.indexOf(e.id);
    if (idx < 0) return base;
    if (idx === progress.index) return { ...base, animated: true, style: { ...e.style, strokeWidth: 3.2, stroke: '#66d9ff' } };
    if (idx < progress.index) return { ...base, style: { ...e.style, stroke: '#69a7c4', strokeOpacity: 0.78 } };
    return { ...base, style: { ...e.style, strokeOpacity: 0.2 } };
  });

  const findHoverScope = (node: Node): string | null => {
    const st = useGraphStore.getState();
    const w = (node.measured?.width as number) || 88;
    const h = (node.measured?.height as number) || 64;
    const cx = node.position.x + w / 2;
    const cy = node.position.y + h / 2;
    const candidates: { id: string; area: number }[] = [];
    for (const sc of st.nodes) {
      if (sc.type !== 'scope' || sc.id === node.id) continue;
      if ((sc.data as { collapsed?: boolean })?.collapsed) continue;
      if (node.type === 'scope' && isDescendantOf(sc.id, node.id, st.nodes)) continue;
      const d = sc.data as { width?: number; height?: number };
      const sw = d.width || 320;
      const sh = d.height || 220;
      const sx0 = sc.position.x;
      const sy0 = sc.position.y;
      const sx1 = sc.position.x + sw;
      const sy1 = sc.position.y + sh;
      // 用“包围盒相交/接近”判定，而不是只取中心点，避免快速拖放时来不及包裹就松手
      if (cx >= sx0 && cx <= sx1 && cy >= sy0 && cy <= sy1) candidates.push({ id: sc.id, area: sw * sh });
    }
    candidates.sort((a, b) => a.area - b.area);
    return candidates[0]?.id || null;
  };

  return (
    <div
      ref={canvasRef}
      className={`canvas-wrap${rasterSupported ? ' canvas-raster-mode' : ''}`}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
      onDrop={async event => {
        const files = Array.from(event.dataTransfer.files);
        if (!files.length || event.defaultPrevented) return;
        event.preventDefault();
        if (!useProjectStore.getState().root) {
          useUiStore.getState().setToast('请先打开或新建项目');
          return;
        }
        const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
        const sessions = useSessionStore.getState();
        if (!sessions.current()) sessions.newCanvas();
        const owner = useSessionStore.getState().activeId;
        for (const [i, file] of files.entries()) {
          try {
            const material = await readMaterial(file, useProjectStore.getState().root);
            if (owner !== useSessionStore.getState().activeId) return;
            useGraphStore.getState().addNode({ id: newNodeId(material.type), type: material.type,
              position: { x: position.x + 28 * i, y: position.y + 40 * i }, data: { status: 'pending', ...material.data } });
          } catch (error) { useUiStore.getState().setToast(String(error)); }
        }
      }}
      data-single-selection={singleSelection || undefined}
      data-pan-tool={panning || undefined}
      onMouseDown={(e) => {
        if (!panning && links && e.button === 2 && e.ctrlKey && !(e.target instanceof Element && e.target.closest('.canvas-actions, .canvas-quick-actions, .canvas-minimap'))) {
          const rect = e.currentTarget.getBoundingClientRect();
          const flowPos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
          const screenPos = { x: e.clientX - rect.left, y: e.clientY - rect.top };
          lineEdit.current = {
            mode: e.shiftKey ? 'waypoint' : 'cut',
            points: [flowPos],
            screenPts: [screenPos],
            hits: new Map(),
          };
          setCutLine([screenPos]);
        }
      }}
      onMouseMove={(e) => {
        const le = lineEdit.current;
        if (!le) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const flowPos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
        const screenPos = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        le.points.push(flowPos);
        le.screenPts.push(screenPos);
        setCutLine([...le.screenPts]);
        const st = useGraphStore.getState();
        const byId = new Map(st.nodes.map((n) => [n.id, n]));
        for (const edge of renderableEdges) {
          if (le.hits.has(edge.id)) continue;
          const hit = lineHitsEdge(le.points, edgePoints(edge, byId, visibleEdges));
          if (hit) le.hits.set(edge.id, hit);
        }
      }}
      onMouseUp={(e) => {
        const le = lineEdit.current;
        if (!le) return;
        const st = useGraphStore.getState();
        if (le.mode === 'cut') {
          const ids = [...le.hits.keys()];
          if (ids.length) {
            st.onEdgesChange(ids.map((id) => ({ id, type: 'remove' })));
          }
        } else {
          for (const [edgeId, pt] of le.hits) {
            const edge = st.edges.find((x) => x.id === edgeId);
            if (!edge) continue;
            const wp = ((edge.data as { waypoints?: Pt[] })?.waypoints) || [];
            st.updateEdgeData(edgeId, { waypoints: [...wp, { x: Math.round(pt.x), y: Math.round(pt.y) }] });
          }
        }
        lineEdit.current = null;
        setCutLine([]);
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {rasterSupported && <WorkflowCanvasLayer nodes={visibleNodes} edges={displayEdges} hoveredEdgeId={hoveredEdgeId} cutLine={cutLine} />}
      <ReactFlow
        nodes={visibleNodes}
        edges={displayEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={(changes: NodeChange[]) => {
          const graphChanges = [];
          const previewSizes: Record<string, Dimensions> = {};
          for (const change of changes) {
            if (!('id' in change) || !planCanvas.previewIds.has(change.id)) graphChanges.push(change);
            else if (change.type === 'dimensions' && change.dimensions) previewSizes[change.id] = change.dimensions;
          }
          if (graphChanges.length) onNodesChange(graphChanges);
          if (Object.keys(previewSizes).length) setPlanMeasurements((current) => ({
            sourceId,
            sizes: { ...(current?.sourceId === sourceId ? current?.sizes : {}), ...previewSizes },
          }));
        }}
        onEdgesChange={onEdgesChange as (changes: EdgeChange[]) => void}
        onConnect={onConnect as (conn: Connection) => void}
        panOnDrag={panning ? true : [1]}
        panOnScroll
        panOnScrollSpeed={1}
        panActivationKeyCode={null}
        selectionOnDrag={!panning}
        selectionKeyCode={panning ? null : 'Shift'}
        nodesDraggable={!panning}
        nodesConnectable={!panning}
        elementsSelectable={!panning}
        snapToGrid={snap}
        snapGrid={snapGrid}
        selectionMode={SelectionMode.Full}
        multiSelectionKeyCode="Control"
        deleteKeyCode={null}
        onMoveEnd={() => setViewport(getViewport())}
        onNodeDragStart={(e, node) => {
          commit();
          const st = useGraphStore.getState();
          const ids = node.type === 'scope'
            ? [node.id]
            : st.selectedIds.includes(node.id)
              ? st.selectedIds
              : [node.id];
          dragState.current = {
            id: node.id,
            startTime: Date.now(),
            startX: node.position.x,
            startY: node.position.y,
            parentId: parentIdOf(node),
            ids,
          };
          const initialHover = findHoverScope(node);
          hoverScope.current = initialHover;
          useUiStore.getState().setHoverScopeId(initialHover);
          setDragging(ids);
        }}
        onNodeDrag={(e, node) => {
          if (!dragState.current || dragState.current.id !== node.id) return;
          const next = findHoverScope(node);
          if (next !== hoverScope.current) {
            hoverScope.current = next;
            useUiStore.getState().setHoverScopeId(next);
          }
        }}
        onNodeDragStop={(e, node) => {
          const ds = dragState.current;
          const st = useGraphStore.getState();
          const target = findHoverScope(node) ?? hoverScope.current;
          const oldParent = ds?.parentId ?? null;
          // 状态机：松手时根据“是否处于 scope 候选区/是否已有父级”决定放入/移出，
          // 不再依赖按住时长，避免快速操作时来不及包裹导致节点脱离范围。
          if (ds?.ids && ds.ids.length > 0) {
            // Ctrl + 拖出范围：从原 scope 中移出
            for (const id of ds.ids) {
              const current = st.nodes.find((n) => n.id === id);
              if (current && (e.altKey || !target)) st.removeFromScope(id);
              else if (current && target && target !== parentIdOf(current) && target !== id) st.addToScope(id, target);
            }
          } else if (target && target !== oldParent) {
            st.addToScope(node.id, target);
          } else if (!target && oldParent) {
            st.removeFromScope(node.id);
          }
          setDragging([]);
          setAltDrag([]);
          useUiStore.getState().setHoverScopeId(null);
          dragState.current = null;
          hoverScope.current = null;
        }}
        onEdgeContextMenu={(e, edge: Edge) => {
          e.preventDefault();
          if (panning) return;
          const st = useGraphStore.getState();
          if (e.ctrlKey && e.shiftKey) {
            // Ctrl+Shift+右键：在连线上创建纯几何中转点
            const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
            const wp = ((edge.data as { waypoints?: { x: number; y: number }[] })?.waypoints) || [];
            st.updateEdgeData(edge.id, { waypoints: [...wp, { x: Math.round(pos.x), y: Math.round(pos.y) }] });
          } else if (e.ctrlKey) {
            // Ctrl+右键：断开当前连线
            st.onEdgesChange([{ id: edge.id, type: 'remove' }]);
          }
        }}
        onEdgeMouseEnter={(_, edge) => setHoveredEdgeId(edge.id)}
        onEdgeMouseLeave={() => setHoveredEdgeId(null)}
        onEdgeClick={(e, edge: Edge) => {
          // Ctrl+Shift 点击连线：新增纯几何中转点
          if (!panning && e.ctrlKey && e.shiftKey) {
            const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
            const wp = ((edge.data as { waypoints?: { x: number; y: number }[] })?.waypoints) || [];
            useGraphStore.getState().updateEdgeData(edge.id, { waypoints: [...wp, { x: Math.round(pos.x), y: Math.round(pos.y) }] });
          }
        }}
        onNodesDelete={(deleted) => deleteNodes(deleted.map((n) => n.id))}
        // 选择态由 store 驱动 nodes 的 selected 标志（受控）。
        // 这里不再回写 store：React Flow 会在自己的渲染过程中回调本函数，
        // 在其中 setState 会触发 React error #185（整个工作台被打崩），
        // 而且它会与「写回 selected 标志」形成 [] → [x] → [] 的往复更新环。
        // 选中改由 onNodeClick / onPaneClick（事件期，非渲染期）同步。
        onNodeClick={(e, node: Node) => {
          if (spacePressed || planCanvas.previewIds.has(node.id)) return;
          const target=e.target as HTMLElement;
          // Inner editing has its own selection and key handler; Ctrl-click must not deselect its owner.
          if(target.closest?.('.vs-scope'))return;
          if(!target.closest?.('input,textarea,select,button,a[href],[contenteditable="true"]')){
            const owner=target.closest<HTMLElement>('.react-flow__node');
            if(owner){if(!owner.hasAttribute('tabindex'))owner.tabIndex=0;owner.focus({preventScroll:true});}
          }
          if (e.altKey) {
            // Alt+左键：取消该节点选中
            const st = useGraphStore.getState();
            st.setSelectedIds(st.selectedIds.filter((id) => id !== node.id));
          } else if (e.shiftKey || e.ctrlKey || e.metaKey) {
            // 加选 / 减选
            const st = useGraphStore.getState();
            const cur = st.selectedIds;
            st.setSelectedIds(cur.includes(node.id) ? cur.filter((id) => id !== node.id) : [...cur, node.id]);
          } else {
            useGraphStore.getState().setSelectedIds([node.id]);
            // 草图标题负责选择和拖动。抢焦点到下方输入框会让 Delete 变成编辑文字。
            if (!target.closest?.('.wf-vector-title,input,textarea,select,button,a[href],.react-flow__handle,[contenteditable="true"]')) {
              requestAnimationFrame(() => {
                if (useGraphStore.getState().selectedId === node.id)
                  canvasRef.current?.querySelector<HTMLTextAreaElement>('.node-editor textarea')?.focus({ preventScroll: true });
              });
            }
          }
        }}
        onNodeDoubleClick={(event, node) => {
          if (panning || planCanvas.previewIds.has(node.id)) return;
          const ui = useUiStore.getState();
          if (event.altKey || event.shiftKey || event.ctrlKey || event.metaKey || !isWorkflowStage(node.type)) return;
          useGraphStore.getState().setSelectedIds([node.id]);
          ui.setSideTab('node');
        }}
        onPaneClick={() => {
          closeAddMenu();
          if (!spacePressed) useGraphStore.getState().setSelectedIds([]);
        }}
        fitView
        // React Flow 默认 minZoom=0.5。现在画布左右被一级侧栏与对话面板占掉，稍宽的流程
        // （例如仓库自带示例工程再加一个节点）在「显示全部节点」时缩不到合适倍率，结果是被迫
        // 裁掉两侧节点 —— 被裁掉的往往正是 Agent 刚加的那个。与 GoalTaskGraph 保持一致，允许缩到 25%。
        minZoom={0.25}
        proOptions={{ hideAttribution: true }}
        defaultEdgeOptions={{
          type: 'waypoint',
          animated: false,
        }}
      >
        <NodeCaptions nodes={visibleNodes} />
      </ReactFlow>
      <CanvasActions minimap={minimap} links={links} snap={snap} hasPlanNodes={hasPlanNodes}
        toggleMinimap={() => setMinimap(active => !active)}
        toggleLinks={() => setLinks(active => !active)}
        toggleSnap={() => setSnap(active => !active)} />
      <NodeActions canvas={canvasRef} />
      <CanvasTooltip canvas={canvasRef} />
      <CanvasQuickActions hand={hand} setHand={setHand} />
      {!rasterSupported && cutLine.length > 1 && <svg className="wf-cut-line" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 1000 }}>
        <polyline points={cutLine.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#f43f5e" strokeWidth={2} strokeDasharray="6 4" />
      </svg>}
    </div>
  );
}
