import { useEffect, useMemo, useState } from 'react';
import { useProjectList } from '../components/ProjectListProvider';
import { recentPathKey } from '../lib/recentProjects';
import { projectInbox, type InboxProject, type InboxSnapshot, type ProjectInbox } from '../lib/taskInbox';
import { useSessionStore } from '../store/sessionStore';
import { useToolStore } from '../store/toolStore';
import { useUiStore } from '../store/uiStore';

const read = async (root: string): Promise<InboxSnapshot | null> => {
  let timer: number | undefined;
  try {
    return await Promise.race([
      window.codenode?.projectInbox(root) ?? null,
      new Promise<null>(resolve => { timer = window.setTimeout(() => resolve(null), 12_000); }),
    ]);
  } catch { return null; }
  finally { window.clearTimeout(timer); }
};

export function useTaskInbox(hidden: boolean) {
  const {projects} = useProjectList();
  const ready = useUiStore(s => s.booted);
  const liveIds = useSessionStore(s => hidden || !s.streaming ? '' :
    s.messages.filter(m => m.status === 'running' && m.run?.id).map(m => m.run!.id).join('\n'));
  const request = useToolStore(s => s.current?.requestId);
  const signature = JSON.stringify(projects.map(p => p.root));
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const [updated, setUpdated] = useState(0);
  const [data, setData] = useState(new Map<string, InboxSnapshot | null>());

  useEffect(() => {
    if (hidden || !ready) return;
    let disposed = false, busy = false;
    const roots: string[] = JSON.parse(signature);
    const refresh = async () => {
      if (busy || document.visibilityState === 'hidden') return;
      busy = true;
      setLoading(true);
      const next = new Map<string, InboxSnapshot | null>();
      // Only the short project list is queried. Never enumerate sibling directories.
      for (let i = 0; i < roots.length && !disposed; i += 3) {
        await Promise.all(roots.slice(i, i + 3).map(async root => next.set(root, await read(root))));
      }
      if (disposed) return;
      setData(next);
      setUpdated(Date.now());
      setLoading(false);
      busy = false;
    };
    void refresh();
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [signature, revision, ready, hidden, request, liveIds]);

  const sources = useMemo<ProjectInbox[]>(() => hidden ? [] : projects.map(entry => {
    const project: InboxProject = {...entry, key:recentPathKey(entry.root)};
    const record = data.get(entry.root);
    if (!record) return {project, rows:[], interventions:null, issues:record === null ? ['项目不可用，请检查目录或重新打开项目。'] : []};
    const live = entry.current ? new Set([...liveIds.split('\n'), request || ''].filter(Boolean)) : undefined;
    return projectInbox(project, record, updated, live);
  }), [projects, data, hidden, updated, liveIds, request]);

  return {sources, loading:loading || !ready, updated, refresh:() => setRevision(v => v + 1)};
}
