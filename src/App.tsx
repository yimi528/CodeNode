import { currentConversation } from './lib/conversationThreads';
import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react';
import { themeTokens } from './lib/theme';
import { useReactFlow } from '@xyflow/react';
import { useProjectAutoSave } from './lib/useProjectAutoSave';
import StartupSplash from './components/StartupSplash';
import ActivityBar from './components/ActivityBar';
import SidePanel from './components/side/SidePanel';
import './components/side/nodeInspectorDock.css';
import ProjectNavigation from './components/ProjectNavigation';
import ConversationPanel from './components/ConversationPanel';
import AddMenu from './components/AddMenu';
import StatusBar from './components/StatusBar';
import { useGraphStore } from './store/graphStore';
import { selectConversationOpen, useUiStore } from './store/uiStore';
import { useSessionStore } from './store/sessionStore';
import { useProjectStore } from './store/projectStore';
import { useTrellisStore } from './store/trellisStore';
import { openProject, saveProject, restoreLastProject } from './lib/projectActions';
import { installToolListener } from './lib/toolUi';
import ToolDialog from './components/ToolDialog';
import GoalAutoAdvanceManager from './components/GoalAutoAdvanceManager';
import { useVectorPlugin, useVectorPluginLifecycle } from './plugins/vectorEditor';

const GlobalSettings = lazy(() => import('./components/GlobalSettings'));
const ModelManager = lazy(() => import('./components/ModelManager'));
const WorkbenchDock = lazy(() => import('./components/WorkbenchDock'));
const PluginWorkspace = lazy(() => import('./components/PluginWorkspace'));
const TaskWorkspace = lazy(() => import('./components/TaskWorkspace'));
const TaskInbox = lazy(() => import('./components/TaskInbox'));
const FileWorkspace = lazy(() => import('./components/FileWorkspace'));
const Canvas = lazy(() => import('./components/Canvas'));
const StageReplayWorkspace = lazy(() => import('./components/StageReplayWorkspace'));
const GoalOverview = lazy(() => import('./components/GoalOverview'));
const Toolbar = lazy(() => import('./components/Toolbar'));
const TutorialPage = lazy(() => import('./components/TutorialPage'));

function DialogLoading() {
  return <div className="settings-mask"><section className="global-settings settings-loading" role="status">正在加载设置…</section></div>;
}

function isTypingTarget(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
}

/** 焦点在画布节点（矢量画布）内部时，工作台快捷键让位给节点自身。 */
function isVectorNodeFocus(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return Boolean(el?.closest?.('.vs-scope'));
}

/** 是否正在进行真正的“文字编辑”，此时 Delete/Backspace 应留给控件。
 *
 *  只按“焦点是不是 input/textarea”判断会误伤：点选节点时焦点常常落在节点内的
 *  非文本控件上（如画布节点的模式按钮 .wf-vector-mode、面板里的 range/checkbox），
 *  用户并没有在编辑文字，Delete 应该删除节点而不是被吞掉。
 *  因此这里做白名单：只认真正的文本录入控件（textarea / 文本类 input / contentEditable）。 */
const TEXT_INPUT_TYPES = ['text', 'search', 'url', 'email', 'password', 'tel', 'number'];

function isTextEditingNow(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') return true;
  if (tag === 'input') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return TEXT_INPUT_TYPES.includes(type);
  }
  return el.isContentEditable === true;
}

export default function App() {
  useVectorPluginLifecycle();
  const undo = useGraphStore((s) => s.undo);
  const redo = useGraphStore((s) => s.redo);
  const duplicateNode = useGraphStore((s) => s.duplicateNode);
  const selectedId = useGraphStore((s) => s.selectedId);
  const deleteNodes = useGraphStore((s) => s.deleteNodes);
  const arrangeNodes = useGraphStore((s) => s.arrangeNodes);
  const createScopeFromSelection = useGraphStore((s) => s.createScopeFromSelection);
  useProjectAutoSave();
  const requestedPage = useUiStore(s => s.appPage);
  const projectRoot = useProjectStore(s => s.root);
  const conversation = useSessionStore(currentConversation);
  const streaming = useSessionStore(s => s.streaming);
  const trellisReady = useTrellisStore(s => s.root === projectRoot && s.project?.detected === true);
  const trellisUnavailable = useTrellisStore(s => s.root === projectRoot && !s.loading && (s.project?.detected === false || !s.project && !!s.error));
  const refreshTrellis = useTrellisStore(s => s.refresh);
  const appPage = requestedPage === 'tasks' && !trellisReady ? 'workbench' : requestedPage;
  useEffect(() => window.codenode?.onWorkbenchMenuCommand?.(command => {
    const ui = useUiStore.getState();
    if (!useProjectStore.getState().root) {
      ui.setToast('请先打开或新建项目');
      return;
    }
    if (command === 'save-project') {
      void saveProject();
    } else {
      ui.setAppPage('workbench');
      ui.openDock(command);
    }
  }), []);
  useEffect(() => {
    if (projectRoot && window.codenode?.trellisProject) void refreshTrellis(projectRoot, conversation);
  }, [projectRoot, conversation, streaming, refreshTrellis]);
  useEffect(() => {
    if (requestedPage === 'tasks' && (!projectRoot || trellisUnavailable)) useUiStore.getState().setAppPage('workbench');
  }, [requestedPage, projectRoot, trellisUnavailable]);
  const [loadedPages, setLoadedPages] = useState(() => ({ tasks: appPage === 'tasks', plugins: appPage === 'plugins', inbox: appPage === 'inbox' }));
  useEffect(() => {
    if (appPage !== 'workbench') setLoadedPages(current => current[appPage] ? current : { ...current, [appPage]: true });
  }, [appPage]);
  const sideOpen = useUiStore((s) => s.sideOpen);
  const sideTab = useUiStore(s => s.sideTab);
  const workflowId = useSessionStore(s => s.activeId) || 'canvas';
  const replayOpen = useUiStore(s => s.stageReplayOpen);
  const replayVisible = !!projectRoot && appPage === 'workbench' && replayOpen && sideTab !== 'project';
  const [replayLoaded, setReplayLoaded] = useState(false);
  useEffect(() => {
    if (replayVisible) setReplayLoaded(true);
  }, [replayVisible]);
  const workbenchView=useUiStore(s=>s.preferences.workbenchView);
  const overview = !!projectRoot && !replayVisible && workbenchView === 'overview' && sideTab !== 'project';
  const canvasVisible = appPage === 'workbench' && !overview && !replayVisible && sideTab !== 'project';
  useEffect(() => {
    if (!canvasVisible) useUiStore.getState().closeAddMenu();
  }, [canvasVisible]);
  const theme = useUiStore((s) => s.theme);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme; root.style.colorScheme = theme;
    for (const [name,value] of Object.entries(themeTokens(theme))) root.style.setProperty(name,value);
  }, [theme]);
  const dockOpen = useUiStore((s) => s.dockOpen);
  const settingsOpen = useUiStore((s) => s.settingsOpen);
  const tutorialOpen = useUiStore(s => s.tutorialOpen);
  const modelManagerOpen = useUiStore((s) => s.modelManagerOpen);
  const conversationOpen = useUiStore(selectConversationOpen);
  const [toolRequestHost, setToolRequestHost] = useState<HTMLDivElement | null>(null);
  const showRequestInConversation = conversationOpen && appPage === 'workbench' &&
    !overview && !replayVisible && !tutorialOpen && !settingsOpen && !modelManagerOpen;
  const [starting, setStarting] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const { fitView } = useReactFlow();

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => useUiStore.getState().setLastMouse(e.clientX, e.clientY);
    window.addEventListener('mousemove', onMouseMove);
    return () => window.removeEventListener('mousemove', onMouseMove);
  }, []);

  useEffect(() => {
    void restoreLastProject();
    const uninstall = installToolListener();
    return uninstall;
  }, []);

  // 窄窗口优先保留画布与 Prompt：侧栏改为浮层，过窄时默认收起。
  useEffect(() => {
    let wasNarrow = window.innerWidth <= 860;
    let navigationCompact = window.innerWidth <= 600;
    if (navigationCompact && useUiStore.getState().preferences.autoCollapseSidebars) useUiStore.setState({ navigationOpen: false, navigationAutoHidden: true });
    if (wasNarrow && useUiStore.getState().preferences.autoCollapseSidebars && useUiStore.getState().sideOpen) useUiStore.getState().setSideOpen(false);
    const onResize = () => {
      const isNarrow = window.innerWidth <= 860;
      const nextNavigationCompact = window.innerWidth <= 600;
      if (useUiStore.getState().preferences.autoCollapseSidebars && nextNavigationCompact && !navigationCompact && useUiStore.getState().navigationOpen) useUiStore.setState({ navigationOpen: false, navigationAutoHidden: true });
      if (!nextNavigationCompact && navigationCompact && useUiStore.getState().navigationAutoHidden) useUiStore.setState({ navigationOpen: true, navigationAutoHidden: false });
      navigationCompact = nextNavigationCompact;
      if (useUiStore.getState().preferences.autoCollapseSidebars && isNarrow && !wasNarrow && useUiStore.getState().sideOpen) {
        useUiStore.getState().setSideOpen(false);
      }
      wasNarrow = isNarrow;
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const filesVisible = sideTab === 'project';
  useEffect(() => {
    const workspace = document.querySelector('.workspace-main');
    if (!workspace || filesVisible) return;
    let wasCompact: boolean | null = null;
    const adapt = () => {
      const ui = useUiStore.getState();
      if (ui.sideTab === 'project') return;
      const compact = workspace.getBoundingClientRect().width <= 660;
      if (compact === wasCompact) return;
      wasCompact = compact;
      if (compact && ui.conversationOpen && !useSessionStore.getState().streaming && !ui.modelManagerOpen && !document.activeElement?.closest('.conversation-right, .hermes-picker-layer')) {
        useUiStore.setState({ conversationOpen: false, conversationAutoHidden: true });
      } else if (!compact && ui.conversationAutoHidden) {
        useUiStore.setState({ conversationOpen: true, conversationAutoHidden: false });
      }
    };
    const observer = new ResizeObserver(adapt); observer.observe(workspace); adapt();
    return () => observer.disconnect();
  }, [projectRoot, filesVisible]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (starting) return;
      if (document.activeElement?.closest('.tool-dialog') || document.querySelector('dialog.execution-history[open],dialog.arch-changes[open],dialog.branches-panel[open]')) return;
      if (useUiStore.getState().tutorialOpen || useUiStore.getState().appPage !== 'workbench') return;
      if (useUiStore.getState().settingsOpen || useUiStore.getState().modelManagerOpen) return;
      if (e.key === 'Escape' && useUiStore.getState().stageReplayOpen) {
        e.preventDefault();
        useUiStore.getState().closeStageReplay();
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'p' && useProjectStore.getState().root) {
        e.preventDefault();
        useUiStore.getState().setSideTab('project');
        window.setTimeout(() => document.querySelector<HTMLInputElement>('.files-workspace .pm-search input')?.focus(), 0);
        return;
      }
      const ui = useUiStore.getState();
      const replay = ui.stageReplayOpen && ui.sideTab !== 'project';

      // 未打开工程时保留新建/打开快捷键，避免对空工作区执行工程操作。
      if (!useProjectStore.getState().root) {
        if (mod && e.key.toLowerCase() === 'n') {
          e.preventDefault();
          void openProject();
        } else if (mod && e.key.toLowerCase() === 'o') {
          e.preventDefault();
          void openProject();
        }
        return;
      }
      const overview = !replay && ui.preferences.workbenchView === 'overview' && ui.sideTab !== 'project';
      if (overview && !(mod && key === 's')) return;

      // The execution layer is read-only. Never forward its shortcuts to the hidden graph.
      if (!replay && ui.sideTab !== 'project' && document.querySelector('.ec-view') &&
          !(mod && ['s','n','o'].includes(key))) return;

      // 删除选中节点。
      // 与画布节点的分工：焦点落在画布节点内部（.vs-scope）时让位——由画布节点自己的快捷键删图形，
      // 而不是把整个画布节点删掉；焦点不在里面（例如点的是节点标题栏）才删节点本身。
      // 这条规则的两端分别是「选中画布节点后删不掉」和「在画布节点里按 Delete 把节点整个删了」。
      // 画布节点会在指针按下时把焦点收回 .vs-scope（VectorNode.tsx 的 focusBodyOnPointerDown），
      // 所以这里判断焦点归属是可靠的。
      if (!replay && ui.sideTab !== 'project' && !mod && (e.key === 'Delete' || e.key === 'Backspace' || key === 'x')) {
        const focused=document.activeElement as HTMLElement|null;
        if(focused&&focused!==document.body&&!focused.closest('.canvas-wrap'))return;
        if (!isTextEditingNow() && !isVectorNodeFocus()) {
          const st = useGraphStore.getState();
          const ids = st.selectedIds.length ? st.selectedIds : st.selectedId ? [st.selectedId] : [];
          const edgeIds=st.edges.filter(edge=>edge.selected).map(edge=>edge.id);
          if (ids.length||edgeIds.length) {
            e.preventDefault();
            if(ids.length)deleteNodes(ids);
            const remaining=new Set(useGraphStore.getState().edges.map(edge=>edge.id));
            if(edgeIds.some(id=>remaining.has(id)))st.onEdgesChange(edgeIds.filter(id=>remaining.has(id)).map(id=>({id,type:'remove'})));
            return;
          }
        }
      }

      // 选中的是画布节点 / 焦点在矢量画布内时，快捷键交给画布节点处理
      const activeVector = !overview && !replay && ui.sideTab !== 'project' && ui.preferences.vectorEditorEnabled ? useVectorPlugin.getState().plugin?.getActiveVectorNode() : null;
      if (activeVector && activeVector === selectedId) return;
      if (isVectorNodeFocus()) return;

      // 全局保存/打开/新建：即使在输入框中也生效
      if (mod && e.key.toLowerCase() === 's') {
        if (document.activeElement?.closest('.dock-code-editor')) return;
        e.preventDefault();
        const state = useProjectStore.getState();
        if (ui.sideTab === 'project' && state.selected && !/\.cnode$/i.test(state.selected.relPath)) { if (state.dirty) void state.saveSelected(); }
        else void saveProject();
        return;
      }
      if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void openProject();
        return;
      }
      if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void openProject();
        return;
      }

      if (isTypingTarget()) return;

      // Ctrl+B：开合右侧侧栏（对齐 VS Code 的习惯）
      if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        useUiStore.getState().toggleNavigation();
        return;
      }

      if (replay || ui.sideTab === 'project') return;
      if (e.code === 'KeyA' && e.shiftKey && !mod && !e.altKey) {
        e.preventDefault();
        const m = useUiStore.getState().lastMouse;
        useUiStore.getState().openAddMenu(m.x, m.y);
        return;
      }

      if (e.key === 'Home' || (!mod && e.key.toLowerCase() === 'z')) {
        e.preventDefault();
        fitView({ padding: 0.2 });
        return;
      }

      // 删除选中节点已在上方（矢量画布让位之前）统一处理

      if (mod && e.key.toLowerCase() === 'j') {
        // Blender 风格：Ctrl+J 把选中的节点“加入”为一个新的范围节点
        e.preventDefault();
        createScopeFromSelection();
      } else if (mod && (key === 'l' || (e.shiftKey && key === 'a'))) {
        e.preventDefault();
        arrangeNodes();
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        if (selectedId) duplicateNode(selectedId);
      }
    };
    // 用捕获阶段监听：节点内部（如矢量画布面板的按钮 / 输入控件）会在冒泡阶段
    // stopPropagation，一旦焦点落在这些元素上，冒泡阶段的工作台快捷键（含删除）
    // 就会被吞掉 —— 表现就是「选中画布节点后 Delete 没反应」。
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [starting, undo, redo, duplicateNode, selectedId, deleteNodes, fitView, arrangeNodes, createScopeFromSelection]);

  return (
    <>
    {starting && <StartupSplash onFinish={() => setStarting(false)} />}
    <div className={`app ui-clean glass-theme theme-${theme}`} inert={starting}>
      <div className="app-shell">
        <ActivityBar showTasks={trellisReady} />
        <div className="app-shell-main">
          <div inert={tutorialOpen} className={`app-body side-left${dockOpen && appPage === 'workbench' ? ' has-dock' : ''}`}>
            <Suspense fallback={null}>
              {loadedPages.plugins && <div hidden={appPage !== 'plugins'} inert={appPage !== 'plugins'} className="app-plugin-layer"><PluginWorkspace /></div>}
              {loadedPages.tasks && <TaskWorkspace hidden={appPage !== 'tasks'} />}
              {loadedPages.inbox && <TaskInbox hidden={appPage !== 'inbox'} />}
            </Suspense>
            <div className="app-workbench-layer" data-inactive={appPage !== 'workbench'} aria-hidden={appPage !== 'workbench'} inert={appPage !== 'workbench'}>
              <div className="app-project-navigation"><ProjectNavigation /></div>
              <main className={`workspace-main workspace-${sideTab}`} aria-label="工作区">
                <div className="app-workbench-toolbar" hidden={appPage !== 'workbench'}>
                  <Suspense fallback={null}><Toolbar /></Suspense>
                </div>
                <div className="workspace-views">
                  {projectRoot && <div className="workspace-overview-layer" hidden={!overview}>
                    <Suspense fallback={null}><GoalOverview /></Suspense>
                  </div>}
                  <div className={`workspace-content${replayVisible ? ' is-replay-covered' : ''}`} hidden={overview}
                    aria-hidden={overview || replayVisible} inert={overview || replayVisible}>
                    {projectRoot && sideTab === 'project' && <Suspense fallback={null}><FileWorkspace /></Suspense>}
                    {sideTab === 'node' && sideOpen && <div className="node-inspector-dock"><SidePanel /></div>}
                    <div className="workspace-canvas" hidden={sideTab === 'project'} inert={sideTab === 'project'}><Suspense fallback={null}><Canvas /></Suspense></div>
                    <ConversationPanel requestHostRef={setToolRequestHost} />
                  </div>
                  {(replayVisible || replayLoaded) && <section className="workspace-stage-replay" hidden={!replayVisible} inert={!replayVisible} aria-label="阶段 3D 回放"
                    onDoubleClick={() => useUiStore.getState().closeStageReplay()}>
                    <Suspense fallback={null}>
                      <StageReplayWorkspace key={JSON.stringify([projectRoot, workflowId])} root={projectRoot} workflowId={workflowId} active={replayVisible} />
                    </Suspense>
                  </section>}
                </div>
              </main>
              <div className="app-workbench-overlays" hidden={appPage !== 'workbench'}>
                {canvasVisible && <AddMenu />}
                <Suspense fallback={null}>{dockOpen && <WorkbenchDock />}</Suspense>
              </div>
            </div>
          </div>
          <div hidden={appPage !== 'workbench'} className="app-workbench-status" data-canvas={canvasVisible} data-replay={replayVisible}>
            <StatusBar showCanvasStatus={canvasVisible} />
          </div>
        </div>
      </div>
      {tutorialOpen && <Suspense fallback={null}><TutorialPage /></Suspense>}
      <ToolDialog host={showRequestInConversation ? toolRequestHost : null} />
      <GoalAutoAdvanceManager />
      <Suspense fallback={(settingsOpen || modelManagerOpen) ? <DialogLoading /> : null}>
        {settingsOpen && <GlobalSettings />}
        {modelManagerOpen && <ModelManager />}
      </Suspense>
    </div>
    </>
  );
}
