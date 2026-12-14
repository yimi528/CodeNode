import ProjectHistory from './ProjectHistory';
import ExecutionCanvas from './ExecutionCanvas';
import ExecutionHistory from "./ExecutionHistory";
import { MiniMap, useReactFlow, useStore, type Node as FlowNode } from '@xyflow/react';
import { useMemo } from 'react';
import { workflowReadiness } from '../lib/workflowRunState';
import { CANVAS_ACTIONS } from '../lib/uiPreferences';
import { shortcutLabel } from '../lib/tutorialContent';
import { useGraphStore } from '../store/graphStore';
import { useUiStore } from '../store/uiStore';
import { CanvasIcon, CanvasIconButton } from './CanvasIcons';

const mac = /Mac/i.test(navigator.platform);
const arrange = CANVAS_ACTIONS.find(action => action.id === 'arrange');
const fit = CANVAS_ACTIONS.find(action => action.id === 'fit');
function minimapNodeColor(node: FlowNode) {
  return node.selected ? 'var(--glass-accent)' : 'var(--glass-muted)';
}

type ViewControls = {
  minimap: boolean;
  links: boolean;
  snap: boolean;
  hasPlanNodes: boolean;
  toggleMinimap: () => void;
  toggleLinks: () => void;
  toggleSnap: () => void;
};

export default function CanvasActions({ minimap, links, snap, hasPlanNodes, toggleMinimap, toggleLinks, toggleSnap }: ViewControls) {
  const canUndo = useGraphStore(s => s.past.length > 0);
  const canRedo = useGraphStore(s => s.future.length > 0);
  const nodes = useGraphStore(s => s.nodes);
  const edges = useGraphStore(s => s.edges);
  const workflow = useMemo(() => workflowReadiness(nodes, edges), [nodes, edges]);
  const preferences = useUiStore(s => s.preferences);
  const zoomPercent = useStore(s => Math.round(s.transform[2] * 100));
  const atMinZoom = useStore(s => s.transform[2] <= s.minZoom);
  const atMaxZoom = useStore(s => s.transform[2] >= s.maxZoom);
  const { fitView, zoomIn, zoomOut } = useReactFlow();

  const canArrange = nodes.length > 0;
  const canFit = canArrange || hasPlanNodes;

  function hint(label: string, shortcut?: string) {
    return shortcut && preferences.showShortcuts ? `${label} · ${shortcutLabel(shortcut, mac)}` : label;
  }

  return (
    <div className="canvas-actions" aria-label="画布工具栏">
      <div className="canvas-view-strip" role="group" aria-label="画布视图">
        <ExecutionCanvas />
        <ExecutionHistory />
        <ProjectHistory />
        {workflow.ready && preferences.visibleActions.includes('workflow') &&
          <button type="button" className="canvas-run-trigger" data-action="workflow" aria-label="运行工作流" data-tip-heading="运行工作流"
            aria-description="先查看执行范围，再选择开始执行。" onClick={() => useUiStore.getState().openDock('runs')}>
            <CanvasIcon name="workflow" />运行…
          </button>}
        <div className="canvas-history-controls">
          <CanvasIconButton icon="undo" description={canUndo ? '撤回上一次画布编辑。' : '暂无可撤销的画布编辑。'} label="撤销" title={hint('撤销', 'Mod + Z')} disabled={!canUndo} onClick={() => useGraphStore.getState().undo()} />
          <CanvasIconButton icon="redo" description={canRedo ? '重新应用刚撤销的画布编辑。' : '先撤销一次画布编辑，才能重做。'} label="重做" title={hint('重做', mac ? 'Mod + Shift + Z' : 'Mod + Y')} disabled={!canRedo} onClick={() => useGraphStore.getState().redo()} />
        </div>
        <div className="canvas-zoom-controls">
          <CanvasIconButton icon="minus" description={atMinZoom ? '已达到最小缩放倍率。' : '缩小视图，看到更大范围的画布。'} label="缩小画布" disabled={atMinZoom} onClick={() => void zoomOut()} />
          <span aria-label="画布缩放倍率">{zoomPercent}%</span>
          <CanvasIconButton icon="plus" description={atMaxZoom ? '已达到最大缩放倍率。' : '放大视图，查看节点细节。'} label="放大画布" disabled={atMaxZoom} onClick={() => void zoomIn()} />
        </div>
        {fit && (canFit || !preferences.hideDisabledActions) && preferences.visibleActions.includes('fit') &&
          <CanvasIconButton icon="fit" label="适应画布" title={hint(fit.label, fit.shortcut)} description={fit.description} data-action="fit" disabled={!canFit} onClick={() => void fitView({ padding: 0.2 })} />}
        <div className="canvas-display-controls" role="group" aria-label="布局与显示">
          {arrange && (canArrange || !preferences.hideDisabledActions) && preferences.visibleActions.includes('arrange') &&
            <CanvasIconButton icon="arrange" label={arrange.label} title={hint(arrange.label, arrange.shortcut?.replace('Ctrl', 'Mod'))}
              description={canArrange ? arrange.description : `${arrange.description} 请先添加节点。`} data-action="arrange" disabled={!canArrange}
              onClick={() => {
                useGraphStore.getState().arrangeNodes();
                useUiStore.getState().setToast('已自动整理：按依赖分层、分支并列');
              }} />}
          <CanvasIconButton icon="links" label="显示连线" description="显示或隐藏节点之间的连线，连接关系会保留。" data-action="links" aria-pressed={links} onClick={toggleLinks} />
          <CanvasIconButton icon="snap" label="吸附网格" description="拖动节点时自动对齐网格。" data-action="snap" aria-pressed={snap} onClick={toggleSnap} />
          <CanvasIconButton icon="minimap" label="小地图" description="查看画布缩略图，快速平移或缩放。" data-action="minimap" aria-pressed={minimap} onClick={toggleMinimap} />
        </div>
      </div>
      {minimap && <MiniMap className="canvas-minimap" position="top-right" ariaLabel="画布小地图"
        nodeColor={minimapNodeColor} pannable zoomable />}
    </div>
  );
}
