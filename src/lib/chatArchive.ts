import { useSessionStore } from '../store/sessionStore';
import { useProjectStore } from '../store/projectStore';
import { showConversation } from './createConversation';
import { isSending } from '../store/chatStore';
import { belongsTo, conversationTitle } from './conversationThreads';
import { openRecentProject, saveProject } from './projectActions';

let changing = false;
async function change(operation: () => Promise<void>) {
  if (changing || isSending() || useSessionStore.getState().streaming) throw Error('请等待当前操作结束');
  changing = true;
  try { await operation(); } finally { changing = false; }
}

export function archiveConversation(id: string) {
  return change(async () => {
    const api = window.codenode!;
    const { root, projectFile } = useProjectStore.getState();
    const state = useSessionStore.getState();
    const thread = state.threads.find(t => t.id === id);
    if (!root || !projectFile || !thread || thread.archiveKey) throw Error('请先保存当前工程');
    const messages = state.messages.filter(m => belongsTo(m,id));
    const title = conversationTitle(thread,state.messages);
    const entry = await api.archiveChat({root,projectFile,thread,messages,title});
    const live = useSessionStore.getState();
    const latest = live.messages.filter(m => belongsTo(m,id));
    if (useProjectStore.getState().projectFile !== projectFile || isSending() ||
        live.threads.find(t=>t.id===id) !== thread || latest.length !== messages.length ||
        latest.some((m,i)=>m !== messages[i])) throw Error('聊天已变化，已保留原记录，请重试');
    const others = live.threads.filter(t => t.id !== id && !t.archiveKey);
    const pending = live.pendingThread || { id:crypto.randomUUID(), title:'新聊天' };
    useSessionStore.setState({
      threads: live.threads.map(t => t.id === id ? {id,title,archiveKey:entry.key} : t),
      messages: live.messages.filter(m => !belongsTo(m,id)),
      ...(live.threadId === id ? {threadId: others[others.length - 1]?.id || pending.id, pendingThread: live.pendingThread || (!others.length ? pending : null)} : {}),
    });
    if (!await saveProject()) throw Error('归档副本已保存，项目更改尚未写入磁盘');
  });
}

export function restoreConversation(key: string) {
  return change(async () => {
    const api = window.codenode!;
    const archive = await api.readChatArchive(key);
    if (useProjectStore.getState().projectFile !== archive.projectFile &&
        !await openRecentProject({root:archive.root,file:archive.projectFile})) throw Error('未能打开原项目');
    if (useProjectStore.getState().projectFile !== archive.projectFile || isSending()) throw Error('原项目不可用或正在运行');
    const state = useSessionStore.getState();
    const existing = state.threads.find(t => t.id === archive.thread.id);
    // A previous restore may already have saved the project before the archive was removed.
    if (!existing || existing.archiveKey === key) {
      useSessionStore.setState({
        threads: [...state.threads.filter(t => t.id !== archive.thread.id),archive.thread],
        messages: [...state.messages.filter(m => !belongsTo(m,archive.thread.id)),...archive.messages],
        threadId: archive.thread.id,
      });
    } else {
      const active = state.messages.filter(m => belongsTo(m,archive.thread.id));
      if (active.length < archive.messages.length || archive.messages.some((m,i) => JSON.stringify(m) !== JSON.stringify(active[i]))) {
        throw Error('项目中已有不同内容的同编号聊天，归档已保留');
      }
    }
    if (!await saveProject()) throw Error('恢复未能保存，归档仍可找回');
    await api.finishChatRestore(key,archive.archivedAt);
    if (useProjectStore.getState().projectFile === archive.projectFile) showConversation(archive.thread.id);
  });
}
