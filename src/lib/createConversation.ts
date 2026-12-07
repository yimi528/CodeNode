import { create } from 'zustand';
import { useProjectStore } from '../store/projectStore';
import { useSessionStore } from '../store/sessionStore';
import { useGraphStore } from '../store/graphStore';
import { useUsageStore } from '../store/usageStore';
import { useUiStore } from '../store/uiStore';
import { belongsTo, blankCard, getThread } from './conversationThreads';

export const useHandoffStatus = create<Record<string, 'loading' | 'failed' | undefined>>(() => ({}));

export function showConversation(id: string) {
  useSessionStore.setState({ threadId: id });
  const ui = useUiStore.getState();
  ui.setSideTab('agent');
  ui.updatePreferences({ workbenchView: 'conversation', conversationOpen: true });
  if (window.innerWidth <= 600) useUiStore.setState({ navigationOpen: false });
}

export async function createConversation(carry: boolean) {
  const root = useProjectStore.getState().root!;
  useSessionStore.getState().newCanvas();
  const source = useSessionStore.getState();
  if (!carry && source.pendingThread && !source.pendingThread.card) {
    showConversation(source.pendingThread.id);
    return;
  }
  const id = crypto.randomUUID();
  const card = carry ? blankCard() : undefined;
  useSessionStore.setState({ threadId: id, pendingThread: { id, title: '新聊天', card } });
  showConversation(id);
  if (!card) return;
  useHandoffStatus.setState({ [id]: 'loading' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const messages = source.messages.filter(m => belongsTo(m, source.threadId) && !m.compacted);
    const excerpts = messages.length > 60 ? [...messages.slice(0, 10), ...messages.slice(-50)] : messages;
    const notes = {
      card: getThread(source, source.threadId)?.card,
      history: excerpts.map(m => ({
        role: m.role, text: m.content.slice(0, 1600), files: m.editedFiles?.slice(0, 12),
      })),
      nodes: useGraphStore.getState().nodes.slice(0, 100).map(n => [n.id, n.data.label]),
    };
    const result = await Promise.race([
      window.codenode!.conversationHandoff(root!, notes, useUsageStore.getState().modelId),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('摘要生成超时')), 22000); }),
    ]);
    if (!result.ok || !result.value) throw Error('未生成摘要');
    const verified = messages.flatMap(m => m.codeVerification?.verified === true
      ? m.codeVerification.checks.filter(c => c.exitCode === 0).map(c => [c.command || c.path || c.kind, m.run?.id].filter(Boolean).join(' · '))
      : []);
    const state = useSessionStore.getState();
    // A manual edit wins even if the model finishes after the user switches away.
    const existing = getThread(state, id)?.card;
    if (existing === card) {
      state.patchThread(id, { card: { ...result.value, verified: [...new Set(verified)].join('\n').slice(0,4000) } });
    }
  } catch {
    useHandoffStatus.setState({ [id]: 'failed' });
  } finally {
    clearTimeout(timer);
    if (useHandoffStatus.getState()[id] === 'loading') {
      useHandoffStatus.setState({ [id]: undefined });
    }
  }
}
