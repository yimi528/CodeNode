import { useState } from 'react';
import type { SessionMsg } from '../../types';
import { messageFileChanges } from '../../lib/fileChanges';
import { useProjectStore } from '../../store/projectStore';
import { useUiStore } from '../../store/uiStore';
import CodeVerificationCard from './CodeVerificationCard';

export default function FileChangesCard({ message, showVerification = true }: { message: SessionMsg; showVerification?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const openFile = useProjectStore(state => state.openFile);
  const files = messageFileChanges(message);
  if (!files.length) return null;
  const single = files.length === 1 ? files[0] : undefined;
  const hasDiff = Boolean(message.backendDiff) || files.some(file => file.reviews.length);
  const expandable = !single || hasDiff;
  const kinds = new Map(message.backendChanges?.files.map(file => [file.path, file.kind]));
  const verb = (path: string) => ({ deleted: '已删除', added: '已新增' }[kinds.get(path) || ''] || '已修改');
  const label = single ? verb(single.path) + ' ' + single.path : '已编辑 ' + files.length + ' 个文件';
  const open = async (path: string) => {
    await openFile(path);
    if (useProjectStore.getState().selected?.relPath === path) useUiStore.getState().openDock('editor');
  };
  const deleted = single && kinds.get(single.path) === 'deleted';
  return <section className="file-changes-card" aria-label="文件变更">
    {deleted && !expandable ? <div className="file-changes-summary"><strong>{label}</strong></div> :
      <button className="file-changes-summary" aria-expanded={expandable ? expanded : undefined}
        onClick={() => expandable ? setExpanded(!expanded) : single && void open(single.path)}>
        <strong title={label}>{label}</strong>
        <span>{expandable ? (expanded ? '收起' : hasDiff ? '查看变更' : '查看文件') : '打开文件'}</span>
      </button>}
    {showVerification && message.codeVerification && <CodeVerificationCard report={message.codeVerification} compact />}
    {expanded && expandable && <div className="file-changes-list">
      {message.backendDiff && <pre className="file-changes-patch">{message.backendDiff}</pre>}
      {files.map(file => <div className="file-changes-item" key={file.path}>
        {!single && <div className="file-changes-path">
          {kinds.get(file.path) === 'deleted' ? <small>已删除 {file.path}</small> :
            <button onClick={() => void open(file.path)} title="打开文件">{file.path}</button>}
        </div>}
        {file.reviews.map((review, index) => {
          const patch = <pre>{review.diff.split('\n').map((line, number) => <span className={line.startsWith('+') ? 'is-add' : line.startsWith('-') ? 'is-remove' : ''} key={number}>{line}{'\n'}</span>)}{review.truncated && '… 已截断'}</pre>;
          return single && file.reviews.length === 1 ? <div key={index}>{patch}</div> :
            <details key={index}><summary>{file.reviews.length > 1 ? `第 ${index + 1} 次修改` : '查看差异'}</summary>{patch}</details>;
        })}
      </div>)}
    </div>}
  </section>;
}
