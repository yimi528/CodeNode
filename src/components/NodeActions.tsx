import { useReactFlow, useStore } from '@xyflow/react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { shallow } from 'zustand/shallow';
import { NodeIcon } from '../nodes/NodeIcon';
import { nodePresentation } from '../nodes/presentation';
import { isWorkflowStage } from '../lib/workflowRunState';
import { saveProject } from '../lib/projectActions';
import { projectSaveLabels, useProjectSaveStore } from '../store/projectSaveStore';
import { CANVAS_ACTIONS } from '../lib/uiPreferences';
import { useGraphStore } from '../store/graphStore';
import { useChatStore } from '../store/chatStore';
import ReplyActivity from './side/ReplyActivity';
import { runningPhase } from './side/replyPhase';
import { useToolStore } from '../store/toolStore';
import { useSending } from '../lib/useSending';
import { useSessionStore } from '../store/sessionStore';
import { useUiStore } from '../store/uiStore';
import { CanvasIcon, type CanvasIconName } from './CanvasIcons';

const commands = CANVAS_ACTIONS.filter(action => ['duplicate', 'delete'].includes(action.id));

function editorField(type?: string) {
  if (isWorkflowStage(type)) return { key: 'prompt', label: '任务指令' };
  switch (type) {
    case 'file': return { key: 'content', label: '文件内容' };
    case 'image': return { key: 'imagePath', label: '图片路径' };
    case 'object': return { key: 'objectName', label: '对象名称' };
    case 'scope': return { key: 'goal', label: '分组说明' };
    default: return { key: 'label', label: '节点名称' };
  }
}

export default function NodeActions({ canvas }: { canvas: RefObject<HTMLDivElement | null> }) {
  const id = useGraphStore(s => s.selectedId);
  const node = useGraphStore(s => s.nodes.find(item => item.id === id));
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const sending = useSending();
  const messages = useSessionStore(s => s.messages);
  const nodeReplies = messages.filter(message => message.nodeId === id && message.role === 'assistant');
  const reply = nodeReplies[nodeReplies.length - 1];
  const streaming = useSessionStore(s => s.streaming);
  const working = streaming && reply?.status === 'running' && messages[messages.length - 1] === reply;
  const request = useToolStore(s => working ? s.current?.type : undefined);
  const flow = useReactFlow();
  const framed = useRef<string | null>(null);
  const saveStatus = useProjectSaveStore(s => s.status);
  const visible = useUiStore(s => s.preferences.visibleActions);
  const actions = commands.filter(action => visible.includes(action.id));
  const position = useStore(s => {
    const n = id ? s.nodeLookup.get(id) : undefined;
    if (!n || n.hidden || n.dragging) return null;
    const [dx, dy, zoom] = s.transform;
    const left = n.internals.positionAbsolute.x * zoom + dx;
    const top = n.internals.positionAbsolute.y * zoom + dy;
    const right = left + (n.measured.width ?? 0) * zoom;
    if (right < 0 || left > s.width || top > s.height || top + (n.measured.height ?? 0) * zoom < 0) return null;
    return { center: (left + right) / 2, top, bottom: top + (n.measured.height ?? 0) * zoom,
      height: s.height, width: s.width, zoom, nodeWidth: right - left };

  }, shallow);
  const anchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = canvas.current;
    if (!host) return;
    const context = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent && !(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return;
      const el = e.target instanceof Element ? e.target : null;
      const nodeId = el?.closest<HTMLElement>('.react-flow__node')?.dataset.id;
      if (!nodeId || e.ctrlKey || el?.closest('.vs-scope,input,textarea,[contenteditable="true"]')) return;
      e.preventDefault();
      useGraphStore.getState().setSelectedIds([nodeId]);
      requestAnimationFrame(() => anchor.current?.querySelector('button')?.focus({ preventScroll: true }));
    };
    host.addEventListener('contextmenu', context);
    host.addEventListener('keydown', context);
    return () => { host.removeEventListener('contextmenu', context); host.removeEventListener('keydown', context); };
  }, [canvas]);
  const expanded = !!id && expandedId === id;
  const canvasWidth = position?.width ?? 0;
  const canvasHeight = position?.height ?? 0;
  const nodeWidth = position?.nodeWidth ?? 0;
  const width = Math.max(0, Math.min(canvasWidth - 16,
    expanded ? 720 : Math.max(328, Math.min(600, nodeWidth + 32))));
  const height = Math.min(canvasHeight * (expanded ? 0.52 : 0.38),
    expanded ? 310 : Math.max(164, Math.min(218, width * 0.45)));
  useEffect(() => {
    if (!id) { framed.current = null; return; }
    if (!position) return;
    const frame = JSON.stringify([id, expanded, canvasWidth, canvasHeight, position.zoom, height]);
    if (framed.current === frame) return;
    // Wait for an animated zoom or resize to settle before adjusting the camera.
    const timer = window.setTimeout(() => {
      framed.current = frame;
      const bottomSpace = position.height - position.bottom;
      const shift = Math.min(0, bottomSpace - height - 16);
      if (shift) {
        const viewport = flow.getViewport();
        void flow.setViewport({ ...viewport, y: viewport.y + shift });
      }
    }, 100);
    return () => window.clearTimeout(timer);
  }, [id, expanded, canvasWidth, canvasHeight, height, position, flow]);
  if (!id || !node || !position) return null;
  const field = editorField(node.type);
  const value = String(node.data[field.key] ?? '');
  const center = Math.max(width / 2 + 6, Math.min(position.center, position.width - width / 2 - 6));
  const editorTop = Math.max(4, position.bottom + 8);
  const invoke = (action: string) => {
    if (action === 'properties') useUiStore.getState().setSideTab('node');
    if (action === 'duplicate') useGraphStore.getState().duplicateNode(id);
    if (action === 'delete') useGraphStore.getState().deleteNodes([id]);
  };
  const reference = () => {
    useUiStore.getState().updatePreferences({ conversationOpen: true });
    const title = String(node.data.label || nodePresentation(node.type).label);
    const detail = [node.data.filePath, field.key === 'label' ? '' : value].filter(Boolean).join('\n');
    const text = '@' + title + ' (' + id + ')' + (detail ? '\n' + detail : '');
    window.dispatchEvent(new CustomEvent('codenode-reference-node', { detail: text }));
  };
  return <>
    <div className="node-actions node-action-list" role="group" aria-label="节点操作" ref={anchor}
      style={{ top: 0,
        transform: `translateX(clamp(8px, calc(${position.center}px - 50%), calc(${position.width - 8}px - 100%))) translateY(max(4px, calc(${position.top - 23 * position.zoom - 8}px - 100%)))` }}
      onKeyDown={event => {
        if (event.key === 'Escape') canvas.current?.querySelector<HTMLElement>('.react-flow__node.selected')?.focus();
      }}>
      <button type="button" onClick={reference} aria-label="引用到对话"><span aria-hidden="true">@</span>引用到对话</button>
      {visible.includes('properties') && <button type="button" onClick={() => invoke('properties')} aria-label="编辑节点"><CanvasIcon name="properties" />编辑</button>}
      {actions.map(action => <button type="button" key={action.id} data-action={action.id} aria-label={action.label}
        onClick={() => invoke(action.id)}><CanvasIcon name={action.id as CanvasIconName} />{action.id === 'duplicate' ? '复制' : '删除'}</button>)}
    </div>
    <section key={id} className="node-editor" aria-label="节点输入框" style={{ left: center, top: editorTop, width, height }}>
      <textarea aria-label={field.label} placeholder={'输入' + field.label + '…'} value={value} onFocus={() => useGraphStore.getState().commit()}
        onChange={event => useGraphStore.getState().updateNodeData(id, { [field.key]: event.target.value,
          ...(field.key === 'imagePath' ? { dataUrl: undefined } : {}) })} />
      <button className="node-editor-expand" type="button" aria-label={expanded ? '收起输入框' : '展开输入框'}
        aria-expanded={expanded} onClick={() => setExpandedId(expanded ? null : id)}><CanvasIcon name="fit" /></button>
      {reply && <div className="node-reply">
        {working && <ReplyActivity phase={runningPhase(reply, request)} />}
        {!working && <div>{reply.content}</div>}
      </div>}
      <footer><span><NodeIcon type={node.type} />{field.label}</span>
        <small role="status">{projectSaveLabels[saveStatus]}</small>
        {saveStatus === 'error' && <button type="button" aria-label="重试保存项目"
          onClick={() => void saveProject()}>重试</button>}
        <button type="button" aria-label="发送节点指令" title="发送节点指令" disabled={sending || !value.trim()}
          onClick={() => void useChatStore.getState().send(value, { nodeId: id })}><CanvasIcon name="send" /></button>
      </footer>
    </section>
  </>;
}
