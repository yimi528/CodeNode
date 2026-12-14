import { useEffect, useState } from 'react';
import type { Execution } from '../lib/execution';

// Subscribe before taking a snapshot. Event bursts only invalidate the current
// snapshot; the log and the stream never contribute two copies of one call.
export function useExecution(root: string, id: string, running: boolean) {
  const [record, setRecord] = useState<Execution | null>();
  useEffect(() => {
    let alive = true, busy = false, dirty = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const api = window.codenode;
    const schedule = (ms = 75) => {
      if (!alive) return;
      if (busy) { dirty = true; return; }
      if (timer && !ms) clearTimeout(timer);
      else if (timer && dirty) return;
      else if (timer) clearTimeout(timer);
      dirty = true;
      timer = setTimeout(refresh, ms);
    };
    async function refresh() {
      if (!api || !alive || busy) return;
      timer = undefined;
      busy = true;
      dirty = false;
      try {
        const first = await api.readExecution(root, id);
        if (!alive) return;
        if (!first || first.runId !== id) throw Error('missing');
        let cursor = first.next;
        const calls = [...first.calls];
        while (cursor && alive) {
          const next = await api.readExecution(root, id, cursor);
          if (!next || next.runId !== id || next.digest !== first.digest ||
              (next.next && next.next.offset <= cursor.offset)) throw Error('changed');
          calls.push(...next.calls);
          cursor = next.next;
        }
        if (alive) setRecord({ ...first, calls, next: null });
      } catch {
        if (alive) setRecord(prev => prev && prev.runId === id ? { ...prev, partial: true } : null);
      } finally {
        busy = false;
        if (dirty) schedule();
        else if (running && alive) timer = setTimeout(refresh, 1800);
      }
    }
    const unsubscribe = running && api?.onAgentDelta?.(event => {
      if (event.requestId !== id || ['content','reasoning'].includes(event.kind || '')) return;
      schedule();
    });
    const focus = () => schedule(0);
    window.addEventListener('focus', focus);
    void refresh();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      if (typeof unsubscribe === 'function') unsubscribe();
      window.removeEventListener('focus', focus);
    };
  }, [root, id, running]);
  return record?.runId && record.runId !== id ? undefined : record;
}
