import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useProjectStore } from '../store/projectStore';
import { useUiStore } from '../store/uiStore';
import { projectNameOf, readRecentProjects, recentPathKey, sameRecentProject, type RecentProject } from '../lib/recentProjects';

type Metadata = { name?: string; pinned?: boolean; hidden?: boolean };
type Entry = Pick<RecentProject, 'root' | 'file' | 'name'> & { current: boolean; pinned: boolean };

const ProjectList = createContext<{
  projects: Entry[];
  changeMeta: (key: string, patch: Metadata) => void;
} | null>(null);

function readStored<T,>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; }
  catch { return fallback; }
}

export function ProjectListProvider({ children }: { children: ReactNode }) {
  const root = useProjectStore(s => s.root);
  const file = useProjectStore(s => s.projectFile);
  const booted = useUiStore(s => s.booted);
  const [meta, setMeta] = useState(() => readStored<Record<string, Metadata>>('codenode.projectNavigation', {}));
  const [order, setOrder] = useState(() => {
    const stored = readStored<unknown>('codenode.projectOrder', []);
    return Array.isArray(stored) ? stored.filter((k): k is string => typeof k === 'string') : [];
  });
  const [, refresh] = useState(0);
  useEffect(() => {
    const onRecentChange = () => refresh(revision => revision + 1);
    window.addEventListener('codenode:recent-projects', onRecentChange);
    return () => window.removeEventListener('codenode:recent-projects', onRecentChange);
  }, []);
  const current = root ? { root, file: file || undefined, name: projectNameOf(file || root) } : null;
  const recent = booted ? readRecentProjects() : [];
  const entries = [...(current ? [current] : []), ...recent.filter(entry => !current || !sameRecentProject(entry, current))];
  const projects: Entry[] = entries.filter(entry => !meta[entry.file || entry.root]?.hidden).map(entry => {
    const settings = meta[entry.file || entry.root];
    return { ...entry, name: settings?.name || (projectNameOf(entry.file || '') === 'workflow.cnode' ? projectNameOf(entry.root) : entry.name.replace(/\.cnode$/i, '')),
      pinned: !!settings?.pinned, current: entry === current };
  });

  const keys = projects.map(entry => recentPathKey(entry.file || entry.root));
  const signature = JSON.stringify(keys);
  useEffect(() => {
    const candidates: string[] = JSON.parse(signature);
    setOrder(previous => {
      const additions = candidates.filter(key => !previous.includes(key));
      if (!additions.length) return previous;
      const next = [...previous, ...additions];
      localStorage.setItem('codenode.projectOrder', JSON.stringify(next));
      return next;
    });
  }, [signature]);
  const rank = (entry: Entry) => {
    const key = recentPathKey(entry.file || entry.root);
    const index = order.indexOf(key);
    const legacy = order.indexOf(recentPathKey(entry.root).toLowerCase());
    return Math.min(index < 0 ? order.length + keys.indexOf(key) : index, legacy < 0 ? Infinity : legacy);
  };
  projects.sort((a, b) => Number(b.pinned) - Number(a.pinned) || rank(a) - rank(b) ||
    order.indexOf(recentPathKey(a.file || a.root)) - order.indexOf(recentPathKey(b.file || b.root)));

  const changeMeta = (key: string, patch: Metadata) => setMeta(previous => {
    const next = { ...previous, [key]: { ...previous[key], ...patch } };
    localStorage.setItem('codenode.projectNavigation', JSON.stringify(next));
    return next;
  });
  return <ProjectList.Provider value={{ projects, changeMeta }}>{children}</ProjectList.Provider>;
}

export function useProjectList() {
  const value = useContext(ProjectList);
  if (!value) throw new Error('ProjectListProvider is required');
  return value;
}
