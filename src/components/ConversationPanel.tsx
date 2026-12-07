import { useEffect, useRef, type CSSProperties, type Ref } from 'react';
import { selectConversationOpen, useUiStore } from '../store/uiStore';
import { useSessionStore } from '../store/sessionStore';
import AgentPanel from './side/AgentPanel';
import ConversationThreads from './ConversationThreads';
import {GoalBinding} from './GoalManager';

export default function ConversationPanel({ requestHostRef }: { requestHostRef: Ref<HTMLDivElement> }) {
  const drafting = useSessionStore(s => s.pendingThread?.id === s.threadId);
  const open = useUiStore(selectConversationOpen);
  const width = useUiStore(state => state.conversationWidth);
  const setWidth = useUiStore(state => state.setConversationWidth);
  const panel = useRef<HTMLElement>(null);
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), []);
  const resize = (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault(); cleanup.current();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    try { if (pointerId) handle.setPointerCapture(pointerId); } catch {}
    const right = panel.current?.getBoundingClientRect().right || innerWidth;
    const move = (pointer: PointerEvent) => setWidth(right - pointer.clientX);
    const finish = () => { document.body.classList.remove('is-resizing-side'); try { if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId); } catch {} window.removeEventListener('blur',finish); window.removeEventListener('pointermove',move); window.removeEventListener('pointerup',finish); window.removeEventListener('pointercancel',finish); };
    cleanup.current = finish; document.body.classList.add('is-resizing-side');
    window.addEventListener('blur',finish); window.addEventListener('pointermove',move); window.addEventListener('pointerup',finish); window.addEventListener('pointercancel',finish);
  };
  return <aside ref={panel} id="conversation-panel" data-drafting={drafting && open || undefined} className="conversation-workspace conversation-right" hidden={!open} aria-label="对话" style={{'--conversation-width': width+'px'} as CSSProperties}>
    <div className="conversation-resize" role="separator" aria-label="调整对话栏宽度" aria-orientation="vertical" aria-valuemin={320} aria-valuemax={640} aria-valuenow={width} tabIndex={0} onPointerDown={resize} onDoubleClick={()=>setWidth(400)} onKeyDown={event => { if(event.key==='ArrowLeft'||event.key==='ArrowRight') { event.preventDefault(); setWidth(width+(event.key==='ArrowLeft'?16:-16)); } }} />
    <ConversationThreads />
    <GoalBinding/>
    <AgentPanel requestHostRef={requestHostRef} />
  </aside>;
}
