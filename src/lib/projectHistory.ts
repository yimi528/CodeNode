export interface HistoryQuery {
  query?: string;
  module?: string;
  file?: string;
  goalId?: string;
  decisionId?: string;
  revision?: number;
  runId?: string;
  indexId?: string;
  moduleId?: string;
  neighbors?: boolean;
  offset?: number;
  limit?: number;
}
export interface HistoryHit {
  runId: string;
  finishedAt: string;
  state: string;
  backend: string | null;
  goalId: string | null;
  taskId: string | null;
  resumedFrom: string | null;
  verification: string | null;
  acceptance: string | null;
  partial: boolean;
  truncated: boolean;
  matchCount: number;
  fileCount: number;
  files: { path: string; module: string; relation: 'read' | 'observed' | 'change'; adjacent: boolean }[];
  decisions: { id: string; revision: number }[];
}
export type ProjectHistoryPage = { rows: HistoryHit[]; omitted: number; count: number; next: number | null };
export type HandoffPreview = { text: string; runId: string; review: string[]; changed: string[] };
export type DecisionVersion = { action?:string; successorId?:string; successorRevision?:number; changeReason?:string; id:string; revision:number; value:string; question:string; reason:string; current:boolean; replacedBy:number|null; resolvedAt:string; truncated:boolean };
