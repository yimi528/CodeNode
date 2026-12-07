import type { NodeTypes } from '@xyflow/react';
import type { WorkflowNodeData, ScopeData, VectorData } from '../types';
import { nodePresentation } from './presentation';
import WorkflowNode from './WorkflowNode';
import ScopeNode from './ScopeNode';
import FileNode from './FileNode';
import ImageNode from './ImageNode';
import VectorNode from '../plugins/VectorPluginNode';
import { workflowNodeAccent } from '../lib/workflowNodeAppearance';

export const nodeTypes: NodeTypes = {
  task: WorkflowNode,
  stage: WorkflowNode,
  tool: WorkflowNode,
  start: WorkflowNode,
  end: WorkflowNode,
  scope: ScopeNode,
  file: FileNode,
  image: ImageNode,
  object: WorkflowNode,
  vector: VectorNode,
};

export function isWorkflowCard(type?: string): boolean {
  return !!type && nodeTypes[type] === WorkflowNode;
}

export const NODE_TEMPLATES = {
  start: { label: nodePresentation('start').label, status: 'pending', accent: workflowNodeAccent('start') },
  end: { label: nodePresentation('end').label, status: 'pending', accent: workflowNodeAccent('end') },
  task: { label: nodePresentation('task').label, status: 'pending', prompt: '', accent: workflowNodeAccent('task') },
  tool: { label: nodePresentation('tool').label, status: 'pending', prompt: '', accent: workflowNodeAccent('tool') },
  stage: { label: nodePresentation('stage').label, status: 'pending', prompt: '', accent: workflowNodeAccent('stage') },
  file: { label: nodePresentation('file').label, status: 'pending', accent: workflowNodeAccent('file') },
  image: { label: nodePresentation('image').label, status: 'pending', accent: workflowNodeAccent('image') },
  object: { label: nodePresentation('object').label, status: 'pending', objectName: '', accent: workflowNodeAccent('object') },
  scope: {
    label: nodePresentation('scope').label, status: 'pending', accent: workflowNodeAccent('scope'),
    width: 320, height: 220, fill: '#3b2f6b', opacity: 0.16, shrink: false,
  } satisfies ScopeData,
  vector: {
    label: nodePresentation('vector').label,
    status: 'pending',
    accent: workflowNodeAccent('vector'),
    width: 1040,
    height: 640,
    mode: 'design',
    dockOpen: true,
  } satisfies VectorData,
} satisfies Record<string, WorkflowNodeData>;
