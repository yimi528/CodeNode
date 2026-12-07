import { NodeIcon } from './NodeIcon';
import { memo, type CSSProperties } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { CanvasMedia } from './CanvasMedia';
import { canvasMediaKind } from '../lib/canvasMedia';
import type { FileData } from '../types';

function FileNode({ data, selected }: NodeProps) {
  const d = data as unknown as FileData;
  const status = d.status || 'pending';
  const name = d.filePath ? d.filePath.split('/').pop() : d.label;
  const kind = canvasMediaKind(d.filePath);
  const accent = d.accent || '#f97316';

  if (kind && d.filePath) return (
    <div className="wf-media-surface wf-media-file" aria-label={d.label || name}>
      <Handle type="target" position={Position.Left} className="wf-handle" />
      <CanvasMedia file={d.filePath} kind={kind} />
      <Handle type="source" position={Position.Right} className="wf-handle" />
    </div>
  );

  return (
    <div className={`wf-node wf-file wf-node-file wf-status-${status} ${selected ? 'is-selected' : ''}`} style={{ borderColor: `${accent}b8`, '--wf-accent': accent } as CSSProperties}>
      <Handle type="target" position={Position.Left} className="wf-handle" />
      <div className="wf-node-title">
        <NodeIcon type="file" />
        <span className="wf-node-label">{name}</span>
        {d.memberBadge ? <span className="wf-member-badge" title="所属范围">{d.memberBadge}</span> : null}
      </div>
      <div className="wf-node-sub" title={d.filePath || ''}>
        {d.filePath || (d.content !== undefined ? '已导入文件' : '未选择文件')}
      </div>
      <div className="wf-node-footer">
        <span className="wf-status-text">{status}</span>
        {d.content ? <span className="wf-file-loaded">已读取</span> : null}
      </div>
      <Handle type="source" position={Position.Right} className="wf-handle" />
    </div>
  );
}

export default memo(FileNode);
