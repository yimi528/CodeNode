import { ViewportPortal, type Node } from '@xyflow/react';
import { canvasMediaKind } from '../lib/canvasMedia';
import { NodeIcon } from './NodeIcon';
import { nodePresentation } from './presentation';

function caption(node: Node) {
  const data = node.data;
  const type = (node.type === 'file' && canvasMediaKind(data.filePath)) || node.type || 'task';
  const typeName = nodePresentation(type).label;
  const label = typeof data.label === 'string' ? data.label.trim() : '';
  const path = node.type === 'image' ? data.imagePath : data.filePath;
  const filename = typeof path === 'string' ? path.split(/[\\/]/).pop() : '';
  const defaultName = label === nodePresentation(node.type).label || (node.type === 'file' && label === '项目文件');
  const name = (!defaultName && label) || filename || String(data.objectName || '') || '未命名';
  return <div key={node.id} className="wf-node-caption" data-caption-for={node.id}
    style={{ left: node.position.x, top: node.position.y, maxWidth: node.measured?.width || node.width || undefined }}>
    <NodeIcon type={type} /><strong>{typeName}</strong><span> · </span><span className="wf-caption-name">{name}</span>
  </div>;
}

export function NodeCaptions({ nodes }: { nodes: Node[] }) {
  return <ViewportPortal>{nodes.filter(node => !node.hidden).map(caption)}</ViewportPortal>;
}
