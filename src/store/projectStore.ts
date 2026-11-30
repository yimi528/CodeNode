import { create } from 'zustand';

export type FileNode = {
  name: string;
  relPath: string;
  type: 'file' | 'dir';
  size: number;
  children?: FileNode[];
};

export type ProjectFilePreview =
  | { kind: 'image'; dataUrl?: string; message?: string }
  | { kind: 'document'; message?: string }
  | { kind: 'unsupported' };

export type SelectedFile = {
  relPath: string;
  content: string;
  truncated: boolean;
  mtimeMs?: number;
  preview?: ProjectFilePreview;
};

export type SearchMatch = {
  path: string;
  line: number;
  text: string;
};
export type FileConflict = { content: string; mtimeMs?: number };

export type DocMeta = {
  documentId?: string;
  createdAt?: string;
  name?: string;
};

interface ProjectState {
  root: string | null;
  projectFile: string | null;
  tree: FileNode[];
  loading: boolean;
  selected: SelectedFile | null;
  draft: string;
  dirty: boolean;
  conflict: FileConflict | null;
  fileFilter: string;
  searchMatches: SearchMatch[];
  searching: boolean;
  error: string | null;
  doc: DocMeta;

  choose: () => Promise<void>;
  refresh: () => Promise<void>;
  openFile: (relPath: string) => Promise<void>;
  updateDraft: (content: string) => void;
  saveSelected: () => Promise<boolean>;
  forceSaveSelected: () => Promise<boolean>;
  acceptExternalFile: () => void;
  mergeExternalFile: () => void;
  revertDraft: () => void;
  setFileFilter: (value: string) => void;
  searchProject: (query: string) => Promise<void>;
  loadRoot: (root: string, projectFile?: string | null, preparedTree?: FileNode[]) => Promise<void>;
  setDoc: (doc: DocMeta) => void;
  setProjectFile: (filePath: string | null) => void;
}

export function buildTree(files: { relPath: string; size: number }[]): FileNode[] {
  const root: FileNode[] = [];
  const map = new Map<string, FileNode>();

  for (const f of files) {
    const parts = f.relPath.split('/');
    let cur = root;
    let curPath = '';
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      curPath = curPath ? `${curPath}/${seg}` : seg;
      let node = map.get(curPath);
      if (!node) {
        const isFile = i === parts.length - 1;
        node = {
          name: seg,
          relPath: curPath,
          type: isFile ? 'file' : 'dir',
          size: isFile ? f.size : 0,
          children: isFile ? undefined : [],
        };
        map.set(curPath, node);
        cur.push(node);
      }
      if (node.type === 'dir' && node.children) cur = node.children;
      else break;
    }
  }

  const sortNode = (n: FileNode) => {
    if (n.children) {
      n.children.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      n.children.forEach(sortNode);
    }
  };
  root.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  root.forEach(sortNode);
  return root;
}

let fileReadRequest = 0;

export const useProjectStore = create<ProjectState>((set, get) => ({
  root: null,
  projectFile: null,
  tree: [],
  loading: false,
  selected: null,
  draft: '',
  dirty: false,
  conflict: null,
  fileFilter: '',
  searchMatches: [],
  searching: false,
  error: null,
  doc: {},

  setDoc: (doc) => set({ doc }),
  setProjectFile: (filePath) => set({ projectFile: filePath }),

  choose: async () => {
    if (!window.codenode) {
      set({ error: '需要 Electron 环境' });
      return;
    }
    const res = await window.codenode.chooseProject();
    if (res.ok && res.root) await get().loadRoot(res.root);
  },

  loadRoot: async (root, projectFile = null, preparedTree) => {
    fileReadRequest++;
    // 新建/直接打开 .cnode 时调用方已经知道工程文件。root 与 projectFile 必须在同一次
    // store 更新中公开，避免更快的按需 UI 观察到「目录已打开但工程文件仍是 null」。
    set({ root, projectFile, loading: !preparedTree, ...(preparedTree ? { tree: preparedTree } : {}), selected: null, draft: '', dirty: false, conflict: null, searchMatches: [], error: null });
    if (preparedTree) return;
    if (!window.codenode) {
      set({ tree: [], loading: false, error: '需要 Electron 环境' });
      return;
    }
    try {
      const res = await window.codenode.listProject(root);
      if (res.ok && res.files) {
        set({ tree: buildTree(res.files), loading: false });
      } else {
        set({ tree: [], loading: false, error: res.error || '读取失败' });
      }
    } catch (e) {
      set({ tree: [], loading: false, error: String(e) });
    }
  },

  refresh: async () => {
    const { root } = get();
    const api = window.codenode;
    if (!root || !api) return;
    set({ loading: true, error: null });
    try {
      const result = await api.listProject(root);
      if (get().root !== root) return;
      if (!result.ok || !result.files) throw Error(result.error || '读取失败');
      set({ tree: buildTree(result.files), loading: false });
    } catch (error) {
      if (get().root === root) {
        set({ loading: false, error: String(error) });
      }
    }
  },

  openFile: async (relPath) => {
    const { root, projectFile, selected, draft, dirty } = get();
    if (!root || !window.codenode || (dirty && selected?.relPath === relPath)) return;
    if (dirty && !window.confirm('当前文件有未保存修改，确定放弃并打开其他文件吗？')) return;
    const request = ++fileReadRequest;
    const res = await window.codenode.readProjectFile(root, relPath, { preview: true });
    const current = get();
    if (request !== fileReadRequest || current.root !== root || current.projectFile !== projectFile || current.selected !== selected || current.draft !== draft) return;
    if (res.ok) {
      const content = res.content || '';
      set({ selected: { relPath, content, truncated: !!res.truncated, mtimeMs: res.mtimeMs, ...(res.preview ? { preview: res.preview } : {}) }, draft: res.preview ? '' : content, dirty: false, conflict: null, error: null });
    } else {
      set({ error: res.error || '读取失败' });
    }
  },

  updateDraft: (content) => set((s) => s.selected?.preview ? s : { draft: content, dirty: !!s.selected && content !== s.selected.content }),

  saveSelected: async () => {
    const { root, selected, draft } = get();
    if (!root || !selected || !window.codenode?.writeProjectFile) return false;
    if (selected.preview) return false;
    if (/\.cnode$/i.test(selected.relPath)) { set({error:'工程文件通过工作台修改，不能以文本保存'}); return false; }
    const res = await window.codenode.writeProjectFile(root, selected.relPath, draft, true, selected.mtimeMs);
    if (!res.ok) {
      set({ conflict: res.conflict ? { content: res.currentContent || '', mtimeMs: res.currentMtimeMs } : null, error: res.conflict ? '文件已被外部修改' : res.error || '保存文件失败' });
      return false;
    }
    set({ selected: { ...selected, content: draft, truncated: false, mtimeMs: res.mtimeMs }, dirty: false, conflict: null, error: null });
    return true;
  },

  forceSaveSelected: async () => {
    const { root, selected, draft } = get();
    if (!root || !selected || !window.codenode?.writeProjectFile) return false;
    if (selected.preview) return false;
    if (/\.cnode$/i.test(selected.relPath)) { set({error:'工程文件通过工作台修改，不能以文本保存'}); return false; }
    const res = await window.codenode.writeProjectFile(root, selected.relPath, draft, true);
    if (!res.ok) { set({ error: res.error || '强制保存失败' }); return false; }
    set({ selected: { ...selected, content: draft, truncated: false, mtimeMs: res.mtimeMs }, dirty: false, conflict: null, error: null });
    return true;
  },

  acceptExternalFile: () => set((s) => s.conflict ? ({ selected: s.selected ? { ...s.selected, content: s.conflict.content, mtimeMs: s.conflict.mtimeMs } : s.selected, draft: s.conflict.content, dirty: false, conflict: null, error: null }) : s),
  mergeExternalFile: () => set((s) => {
    if (!s.conflict || !s.selected) return s;
    const base = s.selected.content.split(/\r?\n/);
    const local = s.draft.split(/\r?\n/);
    const external = s.conflict.content.split(/\r?\n/);
    const merged: string[] = [];
    for (let i = 0; i < Math.max(base.length, local.length, external.length); i++) {
      const b = base[i] ?? '';
      const l = local[i] ?? '';
      const e = external[i] ?? '';
      if (l === e) merged.push(l);
      else if (l === b) merged.push(e);
      else if (e === b) merged.push(l);
      else merged.push('<<<<<<< 当前草稿', l, '=======', e, '>>>>>>> 外部版本');
    }
    return { draft: merged.join('\n'), dirty: true, error: null };
  }),

  revertDraft: () => set((s) => ({ draft: s.selected?.content || '', dirty: false, conflict: null })),

  setFileFilter: (value) => set({ fileFilter: value }),

  searchProject: async (query) => {
    const root = get().root;
    if (!root || !query.trim() || !window.codenode?.searchProject) {
      set({ searchMatches: [] });
      return;
    }
    set({ searching: true });
    try {
      const res = await window.codenode.searchProject(root, query.trim(), 80);
      set({ searchMatches: res.ok ? res.matches || [] : [], searching: false, error: res.ok ? null : res.error || '搜索失败' });
    } catch (e) {
      set({ searchMatches: [], searching: false, error: String(e) });
    }
  },
}));
