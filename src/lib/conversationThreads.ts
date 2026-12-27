import type { SessionMsg } from '../types';

export const mainThread = 'main';
export const cardFields = {
  rules: '已确认的约定',
  changes: '已完成的改动',
  verified: '已验证的结果',
  next: '待办与相关节点',
};
export type Handoff = Record<keyof typeof cardFields, string>;
export type ConversationThread = { id: string; title: string; card?: Handoff; draft?: string; historySources?: string[]; archiveKey?: string };
export type ThreadSnapshot = { threads?: ConversationThread[]; threadId?: string; pendingThread?: ConversationThread };

/** 工程和方案均可能来自尚未区分聊天线程的旧版，缺少数据时保留新建的主聊天。 */
export function restoredThreads(saved?: ThreadSnapshot) {
  if (!Array.isArray(saved?.threads)) return null;
  const threads = saved.threads.filter(t => t && typeof t.id === 'string' && typeof t.title === 'string');
  if (!threads.length) return null;
  const pending = saved.pendingThread;
  const pendingThread = pending && typeof pending.id === 'string' && !threads.some(t => t.id === pending.id) ? pending : null;
  const threadId = pendingThread && saved.threadId === pendingThread.id
    ? pendingThread.id : threads.find(t => t.id === saved.threadId)?.id || threads[0].id;
  return { threads, pendingThread, threadId };
}

export const blankCard = (): Handoff => ({ rules: '', changes: '', verified: '', next: '' });
export const firstThread = (): ConversationThread => ({ id: mainThread, title: '新聊天' });

export function belongsTo(message: SessionMsg, thread: string, nodeId?: string) {
  return message.nodeId === nodeId && (!!nodeId || (message.threadId || mainThread) === thread);
}

export function cardText(card?: Handoff) {
  if (!card) return '';
  return (Object.keys(cardFields) as (keyof Handoff)[]).filter(key => card[key]?.trim())
    .map(key => cardFields[key] + '\n' + card[key]).join('\n\n');
}

export function currentConversation(state: { threadId: string; memoryConversationId: string }) {
  return state.threadId === mainThread ? state.memoryConversationId : state.threadId;
}
export function currentChatSession(state: { threadId: string; activeId: string | null }) {
  return state.threadId === mainThread ? state.activeId : state.threadId;
}

export function conversationTitle(thread: ConversationThread, messages: SessionMsg[]) {
  if (thread.title !== '新聊天' && !/^对话 \d+$/.test(thread.title)) return thread.title;
  const first = messages.find(m => m.role === 'user' && belongsTo(m, thread.id) && m.content.trim());
  return first?.content.trim().replace(/\s+/g, ' ').slice(0, 64) || '新聊天';
}

export function getThread(state: { threads: ConversationThread[]; pendingThread: ConversationThread | null }, id: string) {
  return state.pendingThread?.id === id ? state.pendingThread : state.threads.find(t => t.id === id);
}
