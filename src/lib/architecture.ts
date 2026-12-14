export type ArchitectureSite = { project?: string; file: string; line: number; column: number; digest: string };
export type ArchitectureModule = { id:string; name:string; kind:'module' | 'project' | 'unresolved'; root?:string; files:ArchitectureSite[] };
export type ArchitectureLink = { id:string; from:string; to:string; kind:'ipc'|'ipc-gap'|'import'|'http'|'manual'|'unresolved'; relations:{ detail:string; evidence:ArchitectureSite[]; bindingKey?:string }[] };
export type ArchitectureResult = {
  ok: boolean;
  error?: string;
  indexId?: string | null;
  commit?: string | null;
  text?: string;
  workspace?: {modules:ArchitectureModule[]; links:ArchitectureLink[]};
  replay?: {
    issue: string | null;
    stop: number | null;
    channel: string | null;
    relationCount: number;
    sections: ArchitectureSite[][];
  } | null;
};

export type ArchitectureVersions = { rows: {id:string;savedAt:number}[]; truncated:boolean };
export type ArchitectureChanges = {
  beforeId:string; afterId:string; count:number; truncated:boolean;
  rows:{from:string;to:string;kind:string;before:number;after:number;change:'added'|'removed'|'count'}[];
};
