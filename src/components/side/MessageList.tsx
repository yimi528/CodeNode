import { lazy, memo, Suspense, useState } from 'react';
import type { SessionMsg } from '../../types';
import DeliveryCard from './DeliveryCard';
import FileChangesCard from './FileChangesCard';
import { CanvasIconButton } from '../CanvasIcons';
import { useSessionStore } from '../../store/sessionStore';
import { useUiStore } from '../../store/uiStore';
import { useTextReveal } from '../../hooks/useTextReveal';

import ReplyActivity from './ReplyActivity';
import type { ReplyPhase } from './replyPhase';

const MessageMarkdown = lazy(() => import('./MessageMarkdown'));

function InlineMessageEditor({message,cancel,submit}:{message:SessionMsg;cancel:()=>void;submit:(text:string)=>void}) {
  const [value,setValue]=useState(message.content);
  return <form className="cs-inline-edit" onSubmit={e=>{e.preventDefault();if(value.trim()||message.attachments?.length)submit(value);}}>
    <textarea autoFocus aria-label="编辑原消息" value={value} rows={Math.min(12,Math.max(2,value.split('\n').length))}
      onChange={e=>setValue(e.target.value)} onKeyDown={e=>{
        if(e.nativeEvent.isComposing||e.keyCode===229)return;
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel();}
        else if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();e.currentTarget.form?.requestSubmit();}
      }}/>
    <div><button type="button" onClick={cancel}>取消</button>
      <button type="submit" disabled={!value.trim()&&!message.attachments?.length}>重新发送</button></div>
  </form>;
}

/** 对话正文与简洁文件变更；工具和推理记录保留在运行数据中。 */
export function MessageView({ msg, isLatest = true, isStreaming = false, phase, onEdit,editing,onCancelEdit,onSubmitEdit }: {
  msg: SessionMsg;
  isLatest?: boolean;
  isStreaming?: boolean;
  phase?: ReplyPhase;
  editing?:boolean;
  onCancelEdit?:()=>void;
  onSubmitEdit?:(message:SessionMsg,text:string)=>void;
  onEdit?: (message: SessionMsg) => void;
}) {
  const grounding = msg.grounding;
  const safeAbstention = grounding?.status === 'valid' && grounding.semantic?.status === 'abstained' && grounding.semantic.safeForDelivery === true;
  const semanticFailed = grounding?.semantic?.supported === false && !safeAbstention;
  const sessionId = useSessionStore((state) => state.activeId);
  const enabled = useUiStore(state => state.preferences.typewriterEnabled);
  const speed = useUiStore(state => state.preferences.typewriterCharsPerSecond);
  const running = isStreaming && msg.status === 'running';
  const display = useTextReveal(running ? '' : msg.content, { enabled: enabled && isLatest && msg.role === 'assistant' && !msg.compaction,
    speed, revision: msg.contentRevision || 0, scope: sessionId || '', status: msg.status });
  const copy = async () => {
    try {
      const result = await window.codenode!.copyMessage(msg.content);
      if (!result.ok) throw new Error(result.error || '复制失败');
      useUiStore.getState().setToast('已复制');
    } catch (error) {
      useUiStore.getState().setToast(error instanceof Error ? error.message : String(error));
    }
  };
  // 上下文压缩卡（照 Codex CLI）：不是对话轮次，而是「更早的对话已被这份交接摘要取代」的标记。
  // 正文（content）是发给模型的信封原文；给人看的是折叠区里的摘要。
  if (msg.compaction) {
    const meta = msg.compactionMeta || {};
    return (
      <div className="cs-msg cs-msg-compaction" title="更早的对话已被一份交接摘要取代（同 Codex 的上下文压缩）；后续请求只发送摘要与本条之后的新消息">
        <span className="cs-msg-label">上下文已压缩</span>
        <div className="cs-msg-compaction-hint">
          更早的对话已换成一份交接摘要
          {meta.windowNumber ? ` · 第 ${meta.windowNumber} 次` : ''}
          {typeof meta.tokensBefore === 'number' ? ` · ${meta.tokensBefore} → ${meta.tokensAfter ?? 0} tokens` : ''}
          {meta.keptUserTurns ? ` · 保留 ${meta.keptUserTurns} 轮你的指令` : ''}
        </div>
        <details className="cs-msg-compaction-detail">
          <summary>查看交接摘要</summary>
          <div className="cs-msg-text">{meta.summary || msg.content}</div>
        </details>
      </div>
    );
  }

  if (msg.role === 'user') {
    return (
      <div className="cs-msg cs-msg-user">
        <span className="cs-msg-label">你</span>
        {msg.attachments && msg.attachments.length > 0 && (
          <div className="cs-msg-images">
            {msg.attachments.map((a, i) => (
              <a
                key={i}
                className="cs-msg-image"
                href={a.dataUrl}
                target="_blank"
                rel="noreferrer"
                title={`${a.name || '图片'}${a.bytes ? '（' + Math.round(a.bytes / 1024) + 'KB）' : ''} · 点击查看原图`}
              >
                {a.mime.startsWith('image/') ? <img src={a.dataUrl} alt={a.name || '图片'} /> : a.mime.startsWith('audio/') ? <audio controls src={a.dataUrl} /> : <span>{a.name || '资源附件'}</span>}
              </a>
            ))}
          </div>
        )}
        {editing && onCancelEdit && onSubmitEdit ? <InlineMessageEditor message={msg} cancel={onCancelEdit} submit={value=>onSubmitEdit(msg,value)}/> : <>
        <div className="cs-msg-text">{msg.content}</div>
        <div className="cs-msg-feedback">
          {msg.content && <CanvasIconButton icon="duplicate" label="复制消息" onClick={copy} />}
          {onEdit && <CanvasIconButton icon="edit" label="编辑消息" onClick={() => onEdit(msg)} />}
        </div></>}
      </div>
    );
  }

  return (
    <div className="cs-msg cs-msg-agent">
      <div className={`cs-msg-label ${msg.status === 'running' ? 'cs-running' : ''}`}>
        <strong className="cs-msg-agent-name">CodeNode</strong>
        {phase && <ReplyActivity phase={phase} />}
      </div>
      {/* #25(b)：关键状态不能只靠颜色/图标表达 —— 读屏与键盘用户需要文本层的
          「已停止 / 已截断 / 失败」，这也让「点停止后界面像没反应」当场可见。 */}
      {msg.status === 'stopped' ? <div className="cs-msg-state" role="status">已停止（本轮回答可能不完整）</div> : null}
      {msg.status === 'truncated' ? <div className="cs-msg-state cs-msg-state-warn" role="status">已截断（触到模型长度上限，回复「继续」可接着写）</div> : null}
      {msg.status === 'failed' ? <div className="cs-msg-state cs-msg-state-error" role="status">本轮失败（详见下方错误说明）</div> : null}
      {!running && <div className="cs-msg-text cs-msg-markdown" data-revealing={display.revealing ? 'true' : 'false'}>
        {display.text && <Suspense fallback={display.text}><MessageMarkdown text={display.text} /></Suspense>}
        {display.revealing && <span className="cs-typewriter-cursor" aria-hidden="true" />}
      </div>}
      {msg.status !== 'running' && (msg.codeVerification || (msg.taskAcceptance && msg.taskAcceptance.status !== 'unconfigured')) ?
        <DeliveryCard key={msg.run?.id} message={msg} isLatest={isLatest} /> :
        <FileChangesCard message={msg} />}
      {msg.content && msg.status !== 'running' && !display.revealing ? (
        <div className="cs-msg-feedback">
          <CanvasIconButton icon="duplicate" label="复制回答" onClick={copy} />
        </div>
      ) : null}
      {grounding && (safeAbstention || semanticFailed || grounding.status === 'missing' || grounding.status === 'invalid') ? (
        <div
          className={`rag-grounding rag-grounding-${safeAbstention ? 'missing' : semanticFailed ? 'invalid' : grounding.status}`}
          title={grounding.invalid.length ? `无效引用：${grounding.invalid.join(', ')}` : safeAbstention ? '答复限定于已检查的证据范围，未证明项目存在或不存在所问机制' : semanticFailed ? '事实支持性未通过；证据不足或校验失败不等同于已证明结论错误' : '仅核对引用位置是否在本轮读过的来源内，未验证结论是否得到支持'}
        >
          {safeAbstention ? '△ 证据不足，已限定范围拒答' : semanticFailed ? '! 事实支持性未通过' : grounding.status === 'valid'
            ? grounding.used.length
              ? `✓ 引用位置可追溯（${grounding.used.length} 处）`
              : '✓ 本轮无需文件引用'
            : grounding.status === 'missing'
              ? '△ 回答缺少来源引用'
              : `! 发现 ${grounding.invalid.length} 个无效引用`}
        </div>
      ) : null}
    </div>
  );
}

export const MessageViewMemo = memo(MessageView);
