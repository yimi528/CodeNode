import { buildTree, useProjectStore } from '../store/projectStore';
import { useGraphStore } from '../store/graphStore';
import { useUiStore } from '../store/uiStore';
import { useSessionStore } from '../store/sessionStore';
import { useCheckpointStore, type Checkpoint } from '../store/checkpointStore';
import { useProjectSaveStore } from '../store/projectSaveStore';
import { isSending } from '../store/chatStore';
import { forgetRecentProject, loadRecentProjects, readProjectNavigation, rememberRecentProject, sameRecentProject } from './recentProjects';
import type { Graph, SessionCanvas, SessionDoc, SessionMsg } from '../types';

const LAST_ROOT_KEY = 'codenode.lastProjectRoot';
const LAST_FILE_KEY = 'codenode.lastProjectFile';

interface SessionPayload {
  messages?: SessionMsg[];
  memoryConversationId?: string;
  archived?: boolean;
  id?: string;
  label?: string;
  prompt?: string;
  status?: string;
  createdAt?: number;
  nodeCount?: number;
  summary?: string;
  root?: { nodes?: unknown[]; edges?: unknown[] };
}

function dirOf(filePath: string): string {
  const separator = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  if (separator < 0) return '';
  if (separator === 0 || /^[a-z]:$/i.test(filePath.slice(0, separator))) return filePath.slice(0, separator + 1);
  return filePath.slice(0, separator);
}

function nameOf(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || filePath;
}

function buildPayload() {
  const ss = useSessionStore.getState();
  const active = ss.current();
  const liveGraph=useGraphStore.getState().getDocument();
  const sessions = ss.order
    .map((id) => ss.sessions[id])
    .filter(Boolean)
    .map((s) => ({
      id: s.id,
      label: s.label,
      prompt: s.prompt,
      status: s.status,
      createdAt: s.createdAt,
      nodeCount: s.id===ss.activeId?liveGraph.nodes.length:s.nodeCount,
      archived: !!s.archived,
      messages: s.id===ss.activeId?ss.messages:s.messages,
      memoryConversationId: s.memoryConversationId,
      summary: s.summary || '',
      root: s.id===ss.activeId?liveGraph:s.doc.root,
    }));
  return {
    graph: active ? liveGraph : { nodes: [], edges: [] },
    canvases: {
      sessions, threads: ss.threads, threadId: ss.threadId,
      ...(ss.pendingThread ? { pendingThread: ss.pendingThread } : {}),
      ...(ss.legacySessions.length ? { legacySessions: ss.legacySessions } : {}),
      messages: ss.messages,
      memoryConversationId: ss.memoryConversationId,
      memoryTaskEpoch: ss.memoryTaskEpoch,
    },
    workspace: { viewport: useUiStore.getState().viewport },
    manifest: useProjectStore.getState().doc,
    checkpoints: useCheckpointStore.getState().items,
  };
}

async function fetchSoul(root: string | null): Promise<{ raw: string; greeting: string }> {
  try {
    const api = window.codenode;
    if (!api) return { raw: '', greeting: '' };
    const cfg = await api.agentConfig(root);
    const raw = cfg?.soul?.raw || '';
    const greeting = cfg?.soul?.greeting || '';
    return { raw, greeting };
  } catch {
    return { raw: '', greeting: '' };
  }
}

function applyLoaded(
  _root: string,
  data?: {
    graph?: { nodes?: unknown[]; edges?: unknown[] };
    canvases?: {
      threads?: import('./conversationThreads').ConversationThread[];
      pendingThread?: import('./conversationThreads').ConversationThread;
      threadId?: string;
      sessions?: unknown[];
      legacySessions?: unknown[];
      messages?: unknown[];
      memoryConversationId?: string;
      memoryTaskEpoch?: number;
    };
    workspace?: { viewport?: { x: number; y: number; zoom: number } };
    manifest?: { documentId?: string; createdAt?: string; name?: string };
    checkpoints?: unknown[];
  },
): void {
  useProjectStore.getState().setDoc(data?.manifest || {});
  useCheckpointStore.getState().setProjectRoot(_root, (data?.checkpoints || []) as Checkpoint[]);
  if (data?.workspace?.viewport) {
    useUiStore.getState().setPendingViewport(data.workspace.viewport);
  }

  const sessData = data?.canvases?.sessions as SessionPayload[] | undefined;
  const messages = data?.canvases?.messages as SessionMsg[] | undefined;
  const memoryConversationId = data?.canvases?.memoryConversationId ||
    (data?.manifest?.documentId ? 'memory-' + data.manifest.documentId : undefined);
  const memoryTaskEpoch = data?.canvases?.memoryTaskEpoch;
  const ss = useSessionStore.getState();

  if (sessData && sessData.length) {
    const list: SessionCanvas[] = sessData.map((sd) => ({
      id: sd.id || 'canvas-' + Math.random().toString(36).slice(2, 8),
      label: sd.label || '画布',
      prompt: sd.prompt || '',
      status: sd.status === 'active' || sd.status === 'completed' ? (sd.status as 'active' | 'completed') : 'active',
      createdAt: sd.createdAt || Date.now(),
      nodeCount: sd.nodeCount || 0,
      archived: !!sd.archived,
      messages: sd.messages,
      memoryConversationId: sd.memoryConversationId,
      summary: sd.summary || '',
      doc: {
        root: { nodes: (sd.root?.nodes as never[]) || [], edges: (sd.root?.edges as never[]) || [] } as Graph,
      } as SessionDoc,
    }));
    // Older files contain one snapshot per turn. graph.json is the saved project canvas.
    const matching = [...list].reverse().find(canvas => !canvas.archived &&
      JSON.stringify(canvas.doc.root.nodes) === JSON.stringify(data?.graph?.nodes) &&
      JSON.stringify(canvas.doc.root.edges) === JSON.stringify(data?.graph?.edges));
    const selected = matching || list.find(canvas => !canvas.archived && canvas.status === 'active') || list[0];
    const canonical = { ...selected, archived: false };
    if (!matching && data?.graph?.nodes && data.graph.edges) {
      canonical.doc = { root: data.graph as Graph };
      canonical.nodeCount = canonical.doc.root.nodes.length;
    }
    ss.restoreSessions([canonical], messages, canonical.id, memoryConversationId, memoryTaskEpoch);
    useSessionStore.setState({ contextUsed: null, legacySessions: [
      ...(data?.canvases?.legacySessions || []),
      ...sessData.filter((_, index) => list[index] !== selected || (!matching && list.length > 1)),
    ] });
  } else {
    // 旧版单画布：把加载到的图作为首个会话（忽略其中的组节点与组图）
    const doc: SessionDoc = {
      root: {
        nodes: ((data?.graph?.nodes as never[]) || []).filter((n) => {
          const t = (n as { type?: string } | null)?.type;
          return t !== 'group' && t !== 'group-input' && t !== 'group-output';
        }) as never[],
        edges: ((data?.graph?.edges as never[]) || []) as never[],
      },
    };
    ss.initProject();
    const canvas = useSessionStore.getState().current()!;
    ss.restoreSessions([{ ...canvas, doc, nodeCount: doc.root.nodes.length }], messages, canvas.id, memoryConversationId, memoryTaskEpoch);
  }
  const saved = data?.canvases;
  if (Array.isArray(saved?.threads) && saved.threads.length) {
    const threads = saved.threads.filter(t => t && typeof t.id === 'string' && typeof t.title === 'string');
    const pendingThread = saved.pendingThread && typeof saved.pendingThread.id === 'string' && !threads.some(t => t.id === saved.pendingThread!.id) ? saved.pendingThread : null;
    if (threads.length) useSessionStore.setState({ threads, pendingThread, threadId: pendingThread && saved.threadId === pendingThread.id ? pendingThread.id : threads.find(t => t.id === saved.threadId)?.id || threads[0].id });
  }
}

let switchingProject = false;

function isSessionRunning(): boolean {
  if (!useSessionStore.getState().streaming) return false;
  useUiStore.getState().setToast('Agent 正在运行，请先停止或等待完成后切换项目');
  return true;
}

async function runProjectSwitch(action: () => Promise<boolean>): Promise<boolean> {
  if (switchingProject || isSessionRunning()) return false;
  switchingProject = true;
  try {
    return await action();
  } catch (error) {
    useUiStore.getState().setToast(error instanceof Error ? error.message : String(error));
    return false;
  } finally {
    switchingProject = false;
  }
}

type ConfirmedDraft = Pick<ReturnType<typeof useProjectStore.getState>, 'selected' | 'draft'>;

async function canLeaveProject(confirmedDraft?: ConfirmedDraft): Promise<boolean> {
  if (isSessionRunning()) return false;
  const project = useProjectStore.getState();
  const alreadyConfirmed = confirmedDraft?.selected === project.selected && confirmedDraft?.draft === project.draft;
  if (project.dirty && !alreadyConfirmed && !window.confirm('当前文件有未保存修改，是否放弃修改并切换项目？')) return false;
  if (!project.root) return true;
  const snapshot = captureProjectSnapshot();
  const saved = useProjectSaveStore.getState();
  if (!project.projectFile || saved.key !== snapshot.key || saved.savedFingerprint !== snapshot.fingerprint || saved.status === 'saving' || saved.status === 'error') {
    if (!await saveProject()) throw Error('当前项目未能保存，无法切换项目。');
  }
  const latest = useProjectStore.getState();
  if (latest.dirty && (latest.selected !== project.selected || latest.draft !== project.draft)) {
    throw Error('切换期间文件又有修改，请重新确认后再切换。');
  }
  const latestSnapshot = captureProjectSnapshot();
  if (useProjectSaveStore.getState().savedFingerprint !== latestSnapshot.fingerprint) {
    throw Error('切换期间项目又有修改，请重新切换。');
  }
  return !isSessionRunning();
}

type LoadedProject = Parameters<typeof applyLoaded>[1];

async function enterProject(root: string, file: string | null, data?: LoadedProject, confirmedDraft?: ConfirmedDraft): Promise<boolean> {
  const api = window.codenode;
  if (!api) return false;

  const current = useProjectStore.getState();
  if (sameRecentProject({ root, file: file || undefined }, { root: current.root || '', file: current.projectFile || undefined })) {
    return true;
  }

  const [listing, soul] = await Promise.all([api.listProject(root), data ? null : fetchSoul(root)]);
  if (!listing.ok || !listing.files) throw Error('无法打开项目目录：' + (listing.error || root));
  if (!await canLeaveProject(confirmedDraft)) return false;

  void useProjectStore.getState().loadRoot(root, file, buildTree(listing.files));
  if (data) {
    applyLoaded(root, data);
  } else {
    useProjectStore.getState().setDoc({});
    useCheckpointStore.getState().setProjectRoot(root, []);
    useGraphStore.getState().clear();
    useSessionStore.getState().initProject(soul?.greeting || soul?.raw || '', soul?.raw || '');
  }

  localStorage.setItem(LAST_ROOT_KEY, root);
  if (file) localStorage.setItem(LAST_FILE_KEY, file);
  else localStorage.removeItem(LAST_FILE_KEY);
  rememberRecentProject({ root, file });
  return true;
}

export async function removeSidebarProject(project: { root: string; file?: string }): Promise<boolean> {
  const root = useProjectStore.getState().root;
  if (root && sameRecentProject(project, { root })) {
    return runProjectSwitch(async () => {
      if (isSending() || !await canLeaveProject() || isSending()) return false;

      // Detach the save target before clearing the stores watched by autosave.
      useProjectStore.setState(useProjectStore.getInitialState());
      useSessionStore.setState(useSessionStore.getInitialState());
      useGraphStore.setState(useGraphStore.getInitialState());
      useCheckpointStore.setState({ projectRoot: null, items: [] });
      const viewport = useUiStore.getInitialState().viewport;
      useUiStore.setState({
        sideTab: 'agent', sideOpen: false, dockOpen: false, editorTarget: null,
        stageReplayOpen: false, stageReplayTarget: null, addMenu: null,
        hoverScopeId: null, resumePlanNotice: null, viewport, pendingViewport: viewport,
      });
      localStorage.removeItem(LAST_FILE_KEY);
      localStorage.removeItem(LAST_ROOT_KEY);
      forgetRecentProject(project);
      return true;
    });
  }
  forgetRecentProject(project);
  return true;
}

export function startCanvasDraft(): Promise<boolean> {
  return runProjectSwitch(async () => {
    const api = window.codenode;
    if (!api || !await canLeaveProject()) return false;
    const unsaved = !useProjectStore.getState().root ? buildPayload() : undefined;
    const draft = await api.createDraftProject();
    return enterProject(draft.root, draft.filePath, unsaved);
  });
}

export function openProject(): Promise<boolean> {
  return runProjectSwitch(async () => {
    const api = window.codenode;
    if (!api) return false;
    const selected = await api.chooseProject();
    if (!selected.ok || !selected.root) return false;
    const root = selected.root;
    const loaded = await api.loadProject(root);
    if (!loaded.ok) throw Error('打开工作区失败：' + (loaded.error || root));
    if (!await enterProject(root, loaded.filePath || null, loaded.data)) return false;
    const warn = loaded.data?.warnings?.length ? '（' + loaded.data.warnings.join('；') + '）' : '';
    useUiStore.getState().setToast('已打开工作区：' + root + warn);
    return true;
  });
}

export function captureProjectSnapshot() {
  const project=useProjectStore.getState();
  const fingerprint=JSON.stringify(buildPayload());
  const payload=JSON.parse(fingerprint) as ReturnType<typeof buildPayload>;
  return {root:project.root,file:project.projectFile,target:project.projectFile||project.root,key:project.root+'|'+project.projectFile,payload,fingerprint};
}
export type ProjectSnapshot=ReturnType<typeof captureProjectSnapshot>;
const saveQueues=new Map<string,Promise<boolean>>();
export function persistProjectSnapshot(snapshot:ProjectSnapshot,automatic=false):Promise<boolean> {
  const previous=saveQueues.get(snapshot.key)||Promise.resolve(true);
  const run=previous.catch(()=>false).then(async()=>{
    const store=useProjectSaveStore;
    const current=()=>snapshot.key===useProjectStore.getState().root+'|'+useProjectStore.getState().projectFile;
    if(automatic&&current()&&captureProjectSnapshot().fingerprint!==snapshot.fingerprint)return false;
    if(current()) store.setState({key:snapshot.key,status:'saving',error:''});
    try {
      const api=window.codenode;if(!api)throw Error('需要 Electron 环境');
      if(automatic&&!snapshot.file) return false;
      const result=snapshot.target?await api.saveProject(snapshot.target,snapshot.payload):await api.saveGraph(snapshot.payload);
      if(!result.ok||!result.filePath)throw Error(result.error||'已取消保存');
      if(current()) {
        if(snapshot.file!==result.filePath)useProjectStore.getState().setProjectFile(result.filePath);
        try {localStorage.setItem(LAST_FILE_KEY,result.filePath);localStorage.setItem(LAST_ROOT_KEY,dirOf(result.filePath));rememberRecentProject({root:dirOf(result.filePath),file:result.filePath});}catch{}
        if(!snapshot.target) await useProjectStore.getState().loadRoot(dirOf(result.filePath),result.filePath);
        const latest=captureProjectSnapshot();
        store.setState({key:latest.key,savedFingerprint:snapshot.fingerprint,status:latest.fingerprint===snapshot.fingerprint?'saved':'dirty',error:''});
        if(!automatic)useUiStore.getState().setToast('项目已保存');
      }
      return true;
    }catch(error) {
      if(current()) {
        const message=error instanceof Error?error.message:String(error);
        store.setState({key:snapshot.key,status:'error',error:message});
        if(!automatic)useUiStore.getState().setToast('保存失败：'+message);
      }
      return false;
    }
  });
  saveQueues.set(snapshot.key,run);
  void run.finally(()=>{if(saveQueues.get(snapshot.key)===run)saveQueues.delete(snapshot.key)});
  return run;
}
export async function saveProject():Promise<boolean> {
  try{return await persistProjectSnapshot(captureProjectSnapshot());}
  catch(error){useProjectSaveStore.setState({status:'error',error:String(error)});useUiStore.getState().setToast('保存失败：'+String(error));return false;}
}

let startupRestore: Promise<void> | undefined;

export function restoreLastProject(): Promise<void> {
  return startupRestore ??= (async () => {
    try {
      if (!window.codenode) return;
      const [recent] = await loadRecentProjects();
      if (recent && !readProjectNavigation()[recent.file || recent.root]?.hidden && !useProjectStore.getState().root) await openRecentProject(recent);
    } catch (error) {
      console.error('[CodeNode] 恢复最近工程失败:', error);
    } finally {
      useUiStore.getState().setBooted(true);
    }
  })();
}

/**
 * 打开一条「最近打开」记录：按目录解析其持久绑定。
 */
export function openRecentProject(entry: { root: string; file?: string; name?: string }): Promise<boolean> {
  return runProjectSwitch(async () => {
    const api = window.codenode;
    const target = entry.root;
    if (!api || !target) return false;
    const previous = useProjectStore.getState();
    if (previous.root && sameRecentProject(entry, {root:previous.root})) return true;
    // Loading may create a workspace binding and listing changes the history
    // scope in main. Let a cancelled switch leave both projects untouched.
    const draft = previous.dirty ? {selected:previous.selected, draft:previous.draft} : undefined;
    if (isSending() || !await canLeaveProject() || isSending()) return false;
    const loaded = await api.loadProject(target);
    if (!loaded.ok) throw Error('打开工作区失败：' + (loaded.error || target));
    const file = loaded.filePath || null;
    // Revalidate changes made while the target was loading.
    if (!await enterProject(entry.root, file, loaded.data, draft)) return false;
    useUiStore.getState().setToast(file ? '已打开最近工程：' + nameOf(file) : '已打开最近工程目录：' + entry.root);
    return true;
  });
}
