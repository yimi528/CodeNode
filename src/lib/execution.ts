export type PipelineEvidence = {
  output: number; partial:boolean; truncated:boolean;
  steps: {op:string; from:number[]; count:number|null; total:number|null; nextOffset:number|null;
    partial:boolean; approximate:boolean; failed:boolean}[];
};

export type Call = {
  pipeline?: PipelineEvidence;
  seq?: number;
  end?: number;
  path?: string;
  name: string | null;
  kind: 'inspect' | 'edit' | 'command' | 'approval' | 'input' | 'other' | 'unknown';
  status: 'passed' | 'failed' | 'conflict' | 'waiting' | 'resolved' | 'denied' | 'running' | 'unknown';
  ref: number | null;
  item: number | null;
};
type Report = {
  current?: 'changed' | 'unknown' | 'matched';
  status: string;
  checks: { kind: string | null; status: string; phase: string; path: string | null; exitCode: number | null }[];
};

export type ExecutionCursor = { offset: number; digest: string };
export type Execution = {
  digest?: string;
  total?: number;
  through?: number;
  next?: ExecutionCursor | null;
  runId: string;
  resumedFrom: string | null;
  historySources?: string[];
  backend: string | null;
  finishedAt: string | null;
  state: string;
  partial: boolean;
  sourceAvailable: boolean;
  saved: boolean;
  removed?: boolean;
  rolledBack: boolean;
  goalId: string | null;
  taskId: string | null;
  decisions: { id: string; revision: number; currentRevision: number | null }[];
  snapshot: 'complete' | 'partial' | 'observed' | 'unknown';
  calls: Call[];
  files: { path: string; kind: string; current: 'matched' | 'changed' | 'unknown' }[];
  verification: Report | null;
  acceptance: Report | null;
};

export function groupCalls(calls: Call[]) {
  const groups: Call[][] = [];
  for (const call of calls) {
    const last = groups[groups.length - 1];
    if (call.kind === 'inspect' && call.status === 'passed' && last?.[0].kind === 'inspect' && last[0].status === 'passed') {
      last.push(call);
    } else groups.push([call]);
  }
  return groups;
}

type Verdict = { tone: 'neutral' | 'good' | 'warn' | 'bad'; title: string; note: string };

// A completed turn does not establish acceptance. Prefer conditions that
// invalidate the evidence over the historical pass/fail values below it.
export function executionVerdict(record: Execution, running: boolean, rolledBack: boolean): Verdict {
  const changed = record.files.filter(file => file.current === 'changed').length;
  if (rolledBack) return { tone: 'warn', title: '文件已回滚', note: '原有证据已失效，请针对当前版本重新验证。' };
  if (!record.finishedAt) return running
    ? { tone: 'neutral', title: '正在执行', note: '执行记录会随进度更新。' }
    : { tone: 'warn', title: '缺少结束记录', note: '请先确认上次操作的结果，再决定是否继续。' };
  if (changed) return { tone: 'warn', title: changed + ' 个文件已变化', note: '下方结果只适用于当时的版本，请重新验证。' };
  if (record.acceptance?.current === 'changed') return { tone: 'warn', title: '验收输入已变化', note: '原验收只适用于当时的版本，请重新验证。' };
  if (record.acceptance?.current === 'unknown') return { tone: 'warn', title: '验收输入版本未知', note: '无法确认历史验收是否仍适用于当前版本。' };
  if (record.acceptance?.status === 'failed') return { tone: 'bad', title: '需求验收未通过', note: '展开失败的验收项，核对当时的输出。' };
  if (record.verification?.status === 'failed') return { tone: 'bad', title: '代码校验失败', note: '请先处理未通过的检查，再确认交付。' };
  if (record.state !== 'COMPLETED') {
    const title = ({ FAILED: '运行失败', CANCELLED: '运行已取消', INTERRUPTED: '运行中断', LIMIT_REACHED: '已达到运行上限' } as Record<string, string>)[record.state];
    return { tone: record.state === 'FAILED' ? 'bad' : 'warn', title: title || '运行结果待核对',
      note: '请核对已发生的操作，可在「运行与恢复」中查看详情。' };
  }
  if ([record.acceptance, record.verification].some(r => r?.status === 'stale'))
    return { tone: 'warn', title: '检查结果已失效', note: '请重新运行相关检查。' };
  if (record.decisions?.some(d => d.currentRevision !== d.revision))
    return { tone: 'warn', title: '项目决定需要复核', note: '请确认下方引用的决定是否仍然适用。' };
  if (record.partial || !record.sourceAvailable || record.snapshot === 'partial')
    return { tone: 'warn', title: '证据不完整', note: '只能核对已保留的记录。' };
  if (record.files.length && (!record.acceptance || record.acceptance.status === 'unconfigured'))
    return { tone: 'neutral', title: '文件已变更', note: record.verification?.status === 'passed'
      ? '代码校验已通过，请核对变更内容。' : '请核对变更内容。' };
  if (record.files.length && record.acceptance?.status !== 'passed')
    return { tone: 'warn', title: '需求未验收', note: record.verification?.status === 'passed'
      ? '代码校验已通过，仍需确认改动是否满足需求。' : '请核对文件变更，并补充所需的验收检查。' };
  if (record.acceptance?.status === 'passed')
    return { tone: 'good', title: '本轮验收通过', note: '运行结束时，已配置的验收规则全部通过。' };
  return { tone: 'neutral', title: '运行已结束', note: record.snapshot === 'complete'
    ? '工作区快照未发现文件变化。' : '本轮没有记录到文件变更。' };
}

// Only the start/end interval of an actual invocation establishes overlap.
// The diagram uses a dashed timeline. No dependency is inferred from adjacency.
export function executionRows(groups: Call[][]) {
  const rows: number[][] = [];
  let end = 0;
  groups.forEach((group, index) => {
    const first = group[0];
    const start = first.seq || 0;
    const last = group[group.length - 1];
    const until = last.end || (last.status === 'running' ? Infinity : last.seq || 0);
    const waiting = first.kind === 'input' || first.kind === 'approval';
    if (!waiting && start && start < end && rows.length) {
      rows[rows.length - 1].push(index);
      end = Math.max(end, until);
    } else {
      rows.push([index]);
      end = waiting ? 0 : until;
    }
  });
  return rows;
}

export function activityKey(call: Call) {
  return [call.seq ?? call.ref, call.item ?? 0].join('/');
}
