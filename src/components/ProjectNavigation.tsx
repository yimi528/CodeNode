import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useProjectStore } from '../store/projectStore';
import { useSessionStore } from '../store/sessionStore';
import { useUiStore } from '../store/uiStore';
import { CanvasIcon } from './CanvasIcons';
import { openProject, openRecentProject, removeSidebarProject } from '../lib/projectActions';
import { archiveConversation } from '../lib/chatArchive';
import { useSending } from '../lib/useSending';
import { createConversation, showConversation } from '../lib/createConversation';
import { conversationTitle } from '../lib/conversationThreads';
import { useProjectList } from './ProjectListProvider';

const BranchPanel = lazy(() => import('./BranchPanel'));

function ProjectChats() {
  const sending = useSending();
  const [busy, setBusy] = useState(false);
  const archive = async (id: string) => {
    setBusy(true);
    try {
      await archiveConversation(id);
      useUiStore.getState().setToast('已归档，可在设置的「已归档聊天」中恢复');
    } catch (error) { useUiStore.getState().setToast(String(error)); }
    finally { setBusy(false); }
  };
  const threads = useSessionStore(s => s.threads);
  const selected = useSessionStore(s => s.threadId);
  const messages = useSessionStore(s => s.messages);
  return <nav className="project-chat-list" aria-label="当前项目的聊天">
    {threads.filter(t => !t.archiveKey && (messages.some(m => m.role === 'user' && !m.nodeId && (m.threadId || 'main') === t.id) || t.draft || t.card)).reverse().map(t => {
      const title = conversationTitle(t, messages);
      return <div className="project-chat-row" key={t.id}><button type="button" data-thread-id={t.id} title={title}
        aria-current={selected === t.id ? 'page' : undefined} onClick={() => showConversation(t.id)}>{title}</button>
        <button className="chat-archive-action" disabled={busy || sending} title="归档聊天" aria-label={'归档聊天：' + title} onClick={() => void archive(t.id)}>归档</button>
      </div>;
    })}
  </nav>;
}

export default function ProjectNavigation() {
  const appPage = useUiStore(s => s.appPage);
  const booted = useUiStore(s => s.booted);
  const root = useProjectStore(s => s.root);
  const projectError = useProjectStore(s => s.error);
  const streaming = useSessionStore(s => s.streaming);
  const sending = useSending();
  const open = useUiStore(s => s.navigationOpen);
  const width = useUiStore(s => s.navigationWidth);
  const setWidth = useUiStore(s => s.setNavigationWidth);
  const panel = useRef<HTMLElement>(null);
  const resizeCleanup = useRef<() => void>(() => {});
  useEffect(() => () => resizeCleanup.current(), []);
  const startResize = (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault(); resizeCleanup.current();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    try { if (pointerId) handle.setPointerCapture(pointerId); } catch {}
    const left = panel.current?.getBoundingClientRect().left || 0;
    const move = (pointer: PointerEvent) => setWidth(pointer.clientX - left);
    const finish = () => { document.body.classList.remove('is-resizing-side'); try { if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId); } catch {} window.removeEventListener('blur',finish); window.removeEventListener('pointermove',move); window.removeEventListener('pointerup',finish); window.removeEventListener('pointercancel',finish); };
    resizeCleanup.current = finish; document.body.classList.add('is-resizing-side');
    window.addEventListener('blur',finish); window.addEventListener('pointermove',move); window.addEventListener('pointerup',finish); window.addEventListener('pointercancel',finish);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [branchesOpen, setBranchesOpen] = useState(false);
  const { projects, changeMeta } = useProjectList();
  useEffect(() => {
    const dismiss = (event: Event) => document.querySelectorAll<HTMLDetailsElement>('.project-row-menu[open]').forEach(menu => { if (event instanceof KeyboardEvent ? event.key === 'Escape' : !menu.contains(event.target as Node)) menu.open = false; });
    document.addEventListener('pointerdown', dismiss); document.addEventListener('keydown', dismiss);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', dismiss); };
  }, []);
  const act = async (operation: () => Promise<boolean>) => {
    if (busy || useSessionStore.getState().streaming) return;
    setBusy(true);
    setError('');
    try {
      if (await operation()) {
        const state = useProjectStore.getState();
        changeMeta(state.projectFile || state.root || '', { hidden: false });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '打开项目失败');
    } finally {
      setBusy(false);
    }
  };
  const showCanvas = () => {
    const ui = useUiStore.getState();
    ui.closeStageReplay();
    ui.setSideTab('agent');
    ui.updatePreferences({ workbenchView: 'conversation' });
    useUiStore.setState({...(window.innerWidth<=600?{navigationOpen:false}:{})});
  };
  if (!open || appPage !== 'workbench') return null;
  return <><aside ref={panel} className="project-navigation" aria-label="项目列表" style={{'--navigation-width':width+'px'} as CSSProperties}>
    <div className="navigation-resize" role="separator" aria-label="调整项目栏宽度" aria-orientation="vertical" aria-valuemin={180} aria-valuemax={400} aria-valuenow={width} tabIndex={0} onPointerDown={startResize} onDoubleClick={()=>setWidth(216)} onKeyDown={event => { if(event.key==='ArrowLeft'||event.key==='ArrowRight') { event.preventDefault(); setWidth(width+(event.key==='ArrowRight'?16:-16)); } }} />
    <div className="project-nav-head"><strong>CodeNode</strong></div>
    <div className="project-chat-actions">
      <button type="button" className="thread-create" disabled={busy} onClick={() => void createConversation(false)}><CanvasIcon name="edit" />新聊天</button>
      {root && <button type="button" className="thread-options-trigger" title="更多新建方式" aria-label="更多新建方式" popoverTarget="conversation-create-options"><CanvasIcon name="chevron" /></button>}
      <div id="conversation-create-options" popover="auto" className="thread-create-options">
        <button type="button" onClick={e => { e.currentTarget.parentElement?.hidePopover(); void createConversation(true); }}>带摘要新建</button>
      </div>
    </div>
    <div className="project-nav-title">
      <span><CanvasIcon name="layout" />工作区</span>
      <button type="button" className="workspace-open-folder" title="打开文件夹" aria-label="打开文件夹"
        disabled={streaming || busy} onClick={() => void act(async () => {
          if (!await openProject()) return false;
          useUiStore.getState().openStageReplay();
          return true;
        })}>
        <CanvasIcon name="plus" />
      </button>
    </div>
    <div className="project-nav-scroll">
      {projects.map(project => {
        const key = project.file || project.root;
        const { current, name, pinned } = project;
        return <section className="project-group" key={key} data-project-path={key}>
          <div className="project-group-row">
            <button className="project-group-name" aria-current={current ? 'page' : undefined}
              title={project.root} disabled={busy || (streaming && !current)} onClick={() => {
                if (current) showCanvas();
                else void act(async () => {
                  if (!await openRecentProject(project)) return false;
                  showCanvas();
                  return true;
                });
              }}><CanvasIcon name="folder" /><span>{name}</span>{pinned && <small>置顶</small>}</button>
            <details className="project-row-menu"><summary aria-label={`${name} 项目菜单`} title="更多项目操作"><CanvasIcon name="more" /></summary><div onClick={event => event.currentTarget.parentElement?.removeAttribute('open')}>
              <button onClick={() => changeMeta(key, { pinned: !pinned })}>{pinned ? '取消置顶' : '置顶'}</button>
              <button onClick={() => setRenaming(key)}>重命名</button>
              {current && <button type="button" className="branch-panel-trigger" aria-haspopup="dialog"
                disabled={busy || sending || streaming} title="保存检查点，比较和采用不同代码方案"
                onClick={() => setBranchesOpen(true)}>代码方案</button>}
              <button disabled={busy || (current && (sending || streaming))} onClick={() => void removeSidebarProject(project)}>从侧栏移除</button>
            </div></details>
          </div>
          {current && <ProjectChats />}
          {renaming === key && <input className="project-rename" aria-label="项目显示名称" autoFocus defaultValue={name} onKeyDown={event => { if(event.key === 'Enter') { changeMeta(key, { name: event.currentTarget.value.trim() || project.name }); setRenaming(null); } if(event.key === 'Escape') setRenaming(null); }} onBlur={event => { changeMeta(key, { name: event.currentTarget.value.trim() || project.name }); setRenaming(null); }} />}
        </section>;
      })}
      {booted && !projects.length && <p className="project-nav-empty">还没有项目</p>}
    </div>
{(error || projectError) && <div className="project-nav-error" role="alert">{error || projectError}</div>}
  </aside>
  {/* 切换工作树会替换项目行，方案面板需在行外保留。 */}
  {branchesOpen && root && <Suspense fallback={null}>
    <BranchPanel close={() => {
      setBranchesOpen(false);
      panel.current?.querySelector<HTMLElement>('.project-group-name[aria-current="page"] + .project-row-menu summary')?.focus();
    }} />
  </Suspense>}</>;
}
