import { useEffect, useMemo, useState } from 'react';
import { codexProjects, type CodexResponse } from '../lib/codexInbox';

const preference = 'codenode.inbox.codex.enabled.v1';
function enabledBefore() {
  try { return localStorage.getItem(preference) === 'true'; } catch { return false; }
}

// Only the user's opt-in survives a reload. Account-scoped metadata and
// navigation grants expire on disconnect, leaving the inbox, or read failure.
export function useCodexInbox(hidden:boolean) {
  const [enabled, setEnabled] = useState(enabledBefore);
  const [revision, setRevision] = useState(0);
  const [result,setResult] = useState<CodexResponse|null>(null);
  const [loading,setLoading] = useState(false);
  const toggle = (value:boolean) => {
    try { localStorage.setItem(preference,String(value)); } catch { /* session only */ }
    setEnabled(value);
  };
  useEffect(() => {
    if (hidden || !enabled) {
      setResult(null);
      setLoading(false);
      return;
    }
    let disposed = false, busy = false;
    const refresh = async () => {
      if (busy || disposed || document.visibilityState === 'hidden') return;
      busy = true;
      setLoading(true);
      try {
        const response = await window.codenode?.listCodexInbox();
        if (!disposed) setResult(response || {ok:false,error:'无法连接本机 Codex。'});
      } catch {
        if (!disposed) setResult({ok:false,error:'未能读取 Codex 会话，请检查本机 CLI 后刷新。'});
      } finally { busy = false; if (!disposed) setLoading(false); }
    };
    const suspend = () => {
      if (document.visibilityState === 'hidden') setResult(null);
      else void refresh();
    };
    void refresh();
    const timer = window.setInterval(refresh,30_000);
    document.addEventListener('visibilitychange',suspend);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',suspend);
      void window.codenode?.disconnectCodexInbox?.().catch(()=>{});
    };
  },[hidden,enabled,revision]);
  const projects = useMemo(()=>result?.ok && !hidden && enabled ? codexProjects(result) : [],[result,hidden,enabled]);
  return {projects,enabled,toggle,result,loading,refresh:()=>setRevision(r=>r+1)};
}
