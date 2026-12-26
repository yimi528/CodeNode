import type { InboxRow, ProjectInbox } from './taskInbox';

type TurnEvidence = {
  state:string; startedAt:number; finishedAt:number; lastActivity:number;
  answered:boolean; commands:number; succeeded:number; failed:number; changes:number; files:string[];
};
export type CodexThread = {
  id:string; title:string; project:string; group:string; updatedAt:number;
  state:'approval'|'input'|'active'|'inProgress'|'failed'|'interrupted'|'idle'|'sleeping'|'completed'|'unknown';
  evidence:TurnEvidence|null;
};
export type CodexResponse = {ok:true;rows:CodexThread[];limited:boolean;missing:number;updatedAt:number}
  | {ok:false;error:string};

function signal(t:CodexThread, now:number): Pick<InboxRow,'category'|'label'|'reason'|'running'> {
  const age = t.updatedAt ? now - t.updatedAt : Infinity;
  switch (t.state) {
    case 'input': return {category:'decision',label:'等待答复',reason:'Codex 正在等待你补充信息。回到原会话查看完整问题。'};
    case 'approval': return {category:'decision',label:'等待审批',reason:'请在 Codex 中检查操作内容、影响范围与授权请求。'};
    case 'failed': return {category:'blocked',label:'运行失败',reason:'最近一轮失败，请核对最后一次操作和仍保留的成果。'};
    case 'interrupted': return {category:'watch',label:'会话中断',reason:'最近一轮被中断，可能是主动停止。回到原会话核对是否还需继续。'};
    case 'active': return {category:'normal',label:'进行中',reason:'Codex 确认该会话仍在运行。',running:true};
    case 'inProgress':
      if (age >= 15 * 60_000) return {category:'watch',label:'状态待确认',reason:'最近一轮没有结束记录，超过 15 分钟没有更新。请回到 Codex 核对。',running:true};
      return {category:'normal',label:'进行中',reason:'本机最近一轮仍标为进行中，尚未收到结束记录。',running:true};
    case 'sleeping': return {category:'normal',label:'等待中',reason:'最近一轮记录为等待，暂时无需干预。'};
    case 'completed':
      if (t.evidence?.changes && age <= 7 * 86400_000)
        return {category:'review',label:'待验收',reason:'本轮包含文件修改。请在原会话核对最终差异和测试结果。'};
      return {category:'normal',label:'本轮结束',reason:'最近一轮已结束，交付是否满足要求仍需参考原会话。'};
    case 'idle': return {category:'normal',label:'空闲',reason:'当前没有活动请求，未确认交付。'};
    default: return {category:'normal',label:'状态未确认',reason:'只读到了会话信息，无法确认最近一轮是否完成。'};
  }
}

export function codexProjects(result: Extract<CodexResponse,{ok:true}>): ProjectInbox[] {
  const groups = new Map<string, ProjectInbox>();
  for (const thread of result.rows) {
    const key = 'codex/' + thread.group;
    if (!groups.has(key)) groups.set(key,{project:{key,name:thread.project,source:'codex'},rows:[],issues:[],interventions:null,group:thread.group});
    const group = groups.get(key)!;
    group.rows.push({
      project:group.project, key:'codex/' + thread.id, title:thread.title, codex:thread,
      updatedAt:thread.updatedAt, interventions:null, notes:[], ...signal(thread,result.updatedAt),
    });
  }
  return [...groups.values()];
}

// Only exact local directory matches share a navigation entry. A display
// name, imported path or thread ID never confers workspace permissions.
export function mergeSources(local: ProjectInbox[], codex: ProjectInbox[]) {
  const remaining = new Map(codex.map(p=>[p.group,p]));
  const merged = local.map(source=>{
    const sibling = source.group && remaining.get(source.group);
    if (!sibling) return source;
    remaining.delete(source.group);
    const rows = sibling.rows.map(row=>({...row,project:{...row.project,name:source.project.name}}));
    return {...source,rows:[...source.rows,...rows]};
  });
  return [...merged,...remaining.values()];
}
