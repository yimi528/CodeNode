import ReplyActivity from './side/ReplyActivity';
import AgentSwitcher from './AgentSwitcher';
import { useHandoffStatus } from '../lib/createConversation';
import { getThread, cardFields, type Handoff } from '../lib/conversationThreads';
import { useSessionStore } from '../store/sessionStore';
import { useProjectStore } from '../store/projectStore';
import './conversationThreads.css';

export default function ConversationThreads() {
  const threadId = useSessionStore(s => s.threadId);
  const root = useProjectStore(s => s.root);
  const current = useSessionStore(s => getThread(s, threadId));
  const status = useHandoffStatus(s => s[threadId]);
  return <>
    <header className="conversation-head"><div className="conversation-head-actions"><AgentSwitcher /></div></header>
    {root && current?.card && <details key={threadId} open className="handoff-card">
      <summary>交接摘要</summary>
      {status === 'loading' && <ReplyActivity phase={{ kind: 'thinking', label: '正在生成摘要…' }} />}
      {status === 'failed' && <small role="status">摘要生成失败，可以直接填写。</small>}
      {(Object.keys(cardFields) as (keyof Handoff)[]).map(key => <label key={key}>{cardFields[key]}
        <textarea rows={1} placeholder="点击填写" maxLength={4000} value={current.card![key]} onChange={e =>
          useSessionStore.getState().patchThread(threadId, { card: { ...current.card!, [key]: e.target.value } })} />
      </label>)}
    </details>}
  </>;
}
