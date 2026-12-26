import { goalAttention } from './goalAttention';
import { taskPriorityRank } from './goalTaskPriority';

type Applicability = 'valid' | 'unknown' | 'missing' | 'stale';
type Coverage = {status: Applicability; valid: number; total: number; missing: string};
export type InboxProof = {
  criterion: string; status: string; checkedAt: number; runId: string | null;
  current: Applicability;
};
type Report = { status: string; checks: number; failed: number; current?: 'matched'|'changed'|'unknown' };
export type InboxRun = {
  runId: string; goalId: string | null; taskId: string | null; backend: string | null; state: string;
  startedAt: number; updatedAt: number; partial: boolean; rolledBack: boolean;
  sourceChanged: boolean; callCount: number; failedCalls: number;
  activity: {kind: string; status: string; name: string | null; path: string | null} | null;
  files: {path: string; kind: string}[]; fileCount: number;
  verification: Report | null; acceptance: Report | null;
  repeated: number; interventions: number; today:number; waiting: 'question' | 'approval' | null;
};
type Task = {
  id: string; title: string; owner: string; priority: string; status: string;
  executionStatus: string | null; updatedAt: number; runId: string | null;
  summary: string; settledAt: number; dependsOn: string[]; criteria: string[]; evidence: InboxProof[];
  coverage: Coverage; writeScope: string[] | null;
  waitCondition: {description: string; user: boolean; manual: boolean; nextCheckAt: number; since:number} | null;
};
type Decision = { id: string; question: string; status: string; taskIds: string[]; updatedAt: number; options:string[]; optionCount:number };
type Goal = {
  id: string; title: string; status: string; updatedAt: number; tasks: Task[]; evidence: InboxProof[];
  criteria: string[]; decisions: Decision[]; interventions: number; today:number; coverage: Coverage;
  budget: {maxTokens: number | null; tokenUnknown: boolean; maxCostUsd: number | null;
    costUnknown: boolean; exhausted: boolean; overLimit: boolean};
  execution: {id: string; status: string; currentTaskId: string | null; reason: string; actionRequired: boolean} | null;
};
export type InboxSnapshot = {goals: Goal[]; runs: InboxRun[]; issues: string[]; group?:string};
export type InboxProject = {key: string; name: string; root?: string; file?: string; capturedAt?: number; source?:'codex'};
export type Category = 'decision' | 'blocked' | 'review' | 'watch' | 'normal';
export type Filter = Category | 'all' | 'attention' | 'running';
type Signal = { category: Category; label: string; reason: string };
export type InboxRow = Signal & {
  key: string; project: InboxProject; title: string; updatedAt: number; goal?: Goal; task?: Task;
  decision?: Decision; run?: InboxRun; interventions: number | null; notes: string[];
  downstream?: number; waitingSince?: number;
  codex?: import('./codexInbox').CodexThread; running?:boolean;
  external?: {outcome: string; evidence: string[]; acceptance: string};
};
export type ProjectInbox = {project: InboxProject; rows: InboxRow[]; issues: string[]; interventions: number | null; today?:number; group?:string};

const STALL_MS = 15 * 60_000;
const RECENT_MS = 7 * 24 * 60 * 60_000;
const taskLabels: Record<string, string> = {
  todo:'待开始', ready:'已就绪', in_progress:'进行中', waiting:'等待中', blocked:'已阻塞',
  completed:'已完成', failed:'执行失败', cancelled:'已取消', unknown:'状态未知',
};
const categoryRank: Record<Category, number> = {decision:0, blocked:1, review:2, watch:3, normal:4};
const signal = (category: Category, label: string, reason: string): Signal => ({category, label, reason});
const inactive = (ts: number, now: number) => ts > 0 && now - ts >= STALL_MS;
const quiet = () => signal('watch', '疑似停滞', '至少 15 分钟没有新的运行记录。请先核对进程和最近输出，长耗时操作也可能没有更新。');
const interrupted = () => signal('blocked', '结果未知', '运行中断或结算不完整。请先核对已发生的操作和文件差异，再决定是否重试。');
const linked = (run: InboxRun, goal: Goal, task: Task) => run.goalId === goal.id && run.taskId === task.id;
const badCheck = (s?: string) => s === 'failed' || s === 'timed_out' || s === 'stale';

function runSignal(run: InboxRun, now: number, live: boolean): Signal {
  if (run.sourceChanged) return signal('watch', '记录不一致', '运行日志与已保存的摘要不匹配，只能查看当时的摘要。');
  switch (run.state) {
    case 'CANCELLED': return signal('normal', '已取消', '本次运行已取消。');
    case 'SUPERSEDED': return signal('normal', '已重试', '本轮已有后续尝试。');
    case 'INTERRUPTED': return interrupted();
    case 'FAILED': return signal('blocked', '执行失败', '查看失败前的最后一次操作，核对已有结果后再决定如何恢复。');
    case 'LIMIT_REACHED': return signal('blocked', '达到上限', '核对预算和已完成的步骤，再决定是否继续。');
    case 'UNFINISHED':
      if (live && run.waiting) return signal('decision', run.waiting === 'approval' ? '等待审批' : '等待答复', '回到当前工作台，核对 Agent 发来的请求。');
      if (live && inactive(run.updatedAt, now)) return signal('normal','进行中','仍有活动请求，但至少 15 分钟未写入新日志。');
      if (inactive(run.updatedAt, now)) return quiet();
      return signal('normal', live ? '进行中' : '尚未结束', live ? 'Agent 正在执行。' : '尚无结束记录，当前进程状态未确认。');
    case 'COMPLETED': break;
    default: return interrupted();
  }
  if (run.rolledBack) return signal('normal', '已回滚', '已回滚部分或全部变更，原验收结论不再适用。');
  if (run.acceptance?.current === 'changed')
    return signal('review','需重新核验','验收输入已变化，请针对当前版本重新核验。');
  if (badCheck(run.acceptance?.status) || badCheck(run.verification?.status))
    return signal('review', '检查未通过', '查看未通过或失效的检查，确认哪些需求仍未满足。');
  if (run.fileCount && run.acceptance?.status !== 'passed') {
    if (run.updatedAt && now - run.updatedAt > RECENT_MS && (!run.acceptance || run.acceptance.status === 'unconfigured'))
      return signal('normal', '历史变更', '这次独立运行已超过 7 天，未配置需求验收。可在此核对当时的改动。');
    return signal('review', '待验收', '已记录文件变更，尚无通过需求验收的记录。');
  }
  return signal('normal', '运行结束', run.fileCount ? '查看当时的交付与检查结果。' : '本轮没有记录到文件变更。');
}

function recheck(coverage: Coverage): Signal {
  const why = coverage.status === 'unknown' ? '未能完整核对当前文件' :
    coverage.status === 'stale' ? '原证据已失效' : '缺少通过记录';
  return signal('review', '需重新核验', '“' + coverage.missing + '”' + why + '，请核对当前版本。');
}

function taskSignal(goal: Goal, task: Task, run: InboxRun | undefined, now: number, live: boolean): Signal {
  const wait = task.waitCondition;
  if (goal.status === 'stopped' || goal.status === 'paused')
    return signal('normal', goal.status === 'paused' ? '已暂停' : '已停止', '所属目标暂不推进。');
  if (task.executionStatus === 'unknown') return interrupted();
  if (task.status === 'cancelled') return signal('normal', '已取消', '任务已取消。');
  if (task.status === 'waiting') {
    if (wait?.user) return signal('decision', '等待答复', wait.description || '请在目标中补充信息。');
    if (wait?.manual && wait.nextCheckAt && wait.nextCheckAt <= now)
      return signal('watch', '已到检查时间', wait.description || '请核对等待条件。');
    return signal('normal', '等待中', wait?.description || '等待外部条件满足。');
  }
  if (task.status === 'in_progress') {
    if (run && run.state !== 'COMPLETED') return runSignal(run, now, live);
    if (inactive(Math.max(task.updatedAt, run?.updatedAt || 0), now)) return quiet();
  }
  if (task.status === 'failed' || task.status === 'blocked' && task.executionStatus !== 'completed')
    return signal('blocked', taskLabels[task.status], '核对阻塞原因与已有证据，解决后可在目标中重新排队。');
  if (task.executionStatus === 'completed' && task.status === 'blocked')
    return signal('review', '待验收', '执行已经结束，仍需补齐阶段或验收条件的有效证据。');
  if (task.status === 'completed') {
    if (task.coverage.status !== 'valid') return recheck(task.coverage);
    if (run?.rolledBack || run?.acceptance?.current === 'changed')
      return signal('review', '需重新核验', '检测到回滚或验收输入变化，请在项目中重新核对。');
  }
  const dependencies = goal.tasks.filter(t => task.dependsOn.includes(t.id) && t.status !== 'completed');
  return signal('normal', taskLabels[task.status] || '状态未知',
    dependencies.length ? '等待前置任务完成 · ' + dependencies.map(t => t.title).join('、') :
      task.status === 'completed' ? '查看任务成果与历史证据。' : '目前没有需要你处理的事项。');
}

function repetition(run: InboxRun | undefined, duplicate: boolean) {
  const notes: string[] = [];
  if (run?.repeated) notes.push('检测到连续 ' + run.repeated + ' 次工具调用的参数和结果摘要相同。请核对是否为计划内复测。');
  if (duplicate) notes.push('另有同名任务，写入范围重叠或均未指定，且没有前后依赖。请核对分工。');
  return notes;
}

function overlapping(a:Task, b:Task) {
  const left = a.writeScope, right = b.writeScope;
  if (!left || !right) return false;
  if (!left.length || !right.length) return !left.length && !right.length;
  return left.some(x => right.some(y => x === y || x.startsWith(y + '/') || y.startsWith(x + '/')));
}

function taskGraph(tasks: Task[]) {
  const children = new Map<string, string[]>(), cache = new Map<string,Set<string>>();
  for (const t of tasks) for (const dep of t.dependsOn) {
    if (!children.has(dep)) children.set(dep,[]);
    children.get(dep)!.push(t.id);
  }
  return (id:string) => {
    const hit = cache.get(id);
    if (hit) return hit;
    const todo = [id], ids = new Set(todo);
    while (todo.length) {
      for (const child of children.get(todo.pop()!) || []) {
        if (!ids.has(child)) { ids.add(child); todo.push(child); }
      }
    }
    ids.delete(id);
    cache.set(id,ids);
    return ids;
  };
}

/** A task owns its run and a shared business decision is surfaced once.
 * A changing project list never changes the identity of another project's row. */
export function projectInbox(project: InboxProject, data: InboxSnapshot, now: number, live = new Set<string>()): ProjectInbox {
  const rows: InboxRow[] = [];
  const key = (...ids: string[]) => JSON.stringify([project.key, ...ids]);
  const totals = data.runs.reduce((sum, r) => sum + r.interventions, 0);
  const open = (g: Goal, t: Task) => g.status === 'active' && ['todo','ready','in_progress','blocked'].includes(t.status);
  const names = new Map<string, Task[]>();
  const normalized = (title: string) => title.trim().toLowerCase().replace(/\s+/g, ' ');
  for (const g of data.goals) for (const t of g.tasks) {
    const name = normalized(t.title);
    if (open(g,t) && name.length >= 6 && !name.endsWith('…')) names.set(name, [...names.get(name) || [], t]);
  }
  for (const goal of data.goals) {
    const editable = goal.status === 'active';
    const descendants = taskGraph(goal.tasks);
    const pending = goal.tasks.filter(t=>!['completed','cancelled'].includes(t.status));
    const handled = new Set<string>();
    const base = {project, goal, updatedAt:goal.updatedAt, notes:[], interventions:goal.interventions};
    for (const task of goal.tasks) {
      const history = data.runs.filter(r => linked(r,goal,task));
      const run = task.runId ? history.find(r => r.runId === task.runId) : history[0];
      const decision = editable && task.status !== 'cancelled'
        ? goal.decisions.find(d => d.taskIds.includes(task.id) && !handled.has(d.id)) : undefined;
      const active = !!run && live.has(run.runId);
      const duplicate = open(goal,task) && !!names.get(normalized(task.title))?.some(other =>
        other.id !== task.id && overlapping(task,other) &&
        !descendants(task.id).has(other.id) && !descendants(other.id).has(task.id));
      const notes = repetition(run, duplicate);
      let action = taskSignal(goal, task, run, now, active);
      if (decision) {
        handled.add(decision.id);
        if (action.category !== 'normal') notes.push(action.reason);
        action = signal('decision', '待决定', decision.question);
      } else if (action.category === 'normal' && notes.length && open(goal,task)) {
        action = signal('watch', '疑似重复', notes.shift()!);
      }
      const downstream = action.category === 'normal' ? 0 : pending.filter(t => descendants(task.id).has(t.id)).length;
      rows.push({...base, ...action, key:key('task',goal.id,task.id), title:task.title, task, run, decision, notes, downstream,
        running:editable && task.status === 'in_progress' && action.category === 'normal' && (!run || active),
        waitingSince:decision?.updatedAt || task.waitCondition?.since || task.updatedAt,
        updatedAt:Math.max(task.updatedAt, task.settledAt, decision?.updatedAt || 0, run?.updatedAt || 0),
        interventions:history.reduce((sum,r) => sum + r.interventions, 0)});
    }
    const queue = goalAttention([goal]).filter(item => !item.taskId || ['review-execution','continue-goal'].includes(item.action));
    const goalActions: InboxRow[] = [];
    if (editable) for (const item of queue) {
      if (handled.has(item.id)) continue;
      const decision = goal.decisions.find(d => d.id === item.id);
      const category = decision || item.action === 'continue-goal' ? 'decision' : 'blocked';
      goalActions.push({...base, key:key('goal', goal.id, item.key), title:goal.title,
        ...signal(category, item.label, item.text), decision, updatedAt:decision?.updatedAt || goal.updatedAt});
    }
    if (editable && goal.budget.exhausted && !queue.some(i => i.action.startsWith('reconcile-')))
      goalActions.push({...base, key:key('budget', goal.id), title:goal.title, ...signal('blocked', '预算已达上限', '请在项目目标中核对预算和剩余任务。')});
    const taskRecheck = goal.tasks.some(t => t.status === 'completed' && t.coverage.status !== 'valid');
    if (!taskRecheck && goal.status === 'completed' && goal.coverage.status !== 'valid')
      goalActions.push({...base, key:key('recheck',goal.id), title:goal.title, ...recheck(goal.coverage)});
    if (!taskRecheck && !goalActions.length && editable && goal.tasks.length && goal.tasks.every(t => t.status === 'completed'))
      goalActions.push({...base, key:key('accept', goal.id), title:goal.title, ...signal('review', '目标待验收', '任务已完成，请核对目标的必需条件和证据。')});
    if (!goal.tasks.length && !goalActions.length)
      goalActions.push({...base, key:key('goal', goal.id), title:goal.title,
        ...signal('normal', ({active:'待规划',paused:'已暂停',stopped:'已停止',completed:'已完成'} as Record<string,string>)[goal.status] || '状态未知', '查看目标和验收条件。')});
    rows.push(...goalActions);
  }
  for (const run of data.runs) {
    // Goal runs, including archived goals and old attempts, must never be
    // resurrected as unrelated standalone requests.
    if (run.goalId || run.taskId) continue;
    const notes = repetition(run, false);
    let action = runSignal(run, now, live.has(run.runId));
    if (run.state === 'UNFINISHED' && action.category === 'normal' && notes.length)
      action = signal('watch', '疑似重复', notes.shift()!);
    const subject = run.activity?.path || run.activity?.name;
    const title = run.files[0] ? run.files[0].path + (run.fileCount > 1 ? ' 等 ' + run.fileCount + ' 个文件' : '')
      : (run.backend === 'builtin' ? '内置 Agent' : run.backend || 'Agent') + ' · ' + (subject || run.runId);
    rows.push({key:key('run',run.runId), project, run, ...action, title, updatedAt:run.updatedAt,
      running:run.state === 'UNFINISHED' && live.has(run.runId) && !run.waiting,
      interventions:run.interventions, notes});
  }
  return {project, rows, issues:data.issues,group:data.group,
    today:data.runs.reduce((sum,r)=>sum+(r.today || 0),0) + data.goals.reduce((sum,g)=>sum+(g.today || 0),0),
    interventions:totals + data.goals.reduce((sum,g) => sum + g.interventions, 0)};
}

export function waitingHours(row:InboxRow, now:number) {
  const since = row.waitingSince || row.updatedAt;
  return since ? Math.max(0, Math.floor((now - since) / 3_600_000)) : 0;
}

// Compare actionable items across categories. Cap impact and ageing so
// a backlog of routine questions cannot push an urgent failure off screen.
export function priorityScore(row:InboxRow, now:number) {
  if (row.category === 'normal') return row.running ? -150 : -200;
  if (row.category === 'watch') return -100;
  const priority = [120, 55, 0, -12][taskPriorityRank(row.task?.priority)] || 0;
  const impact = Math.min(45,(row.downstream || 0) * 9);
  const waiting = Math.min(36, waitingHours(row,now) * 2);
  const category = [12,8,0][categoryRank[row.category]] || 0;
  const direct = row.category === 'decision' && (row.run?.waiting || row.codex) ? 40 : 0;
  return priority + impact + waiting + category + direct;
}

export function compareInboxRows(a: InboxRow, b: InboxRow, now = Date.now()) {
  const since = (r: InboxRow) => r.waitingSince || r.updatedAt || Infinity;
  return priorityScore(b,now) - priorityScore(a,now) ||
    (a.category === 'normal' ? b.updatedAt - a.updatedAt : since(a) - since(b)) || a.key.localeCompare(b.key);
}

export function matches(row: InboxRow, filter: Filter) {
  if (filter === 'all') return true;
  if (filter === 'running') return row.running === true;
  if (filter === 'attention') return row.category !== 'normal' && row.category !== 'watch';
  return row.category === filter;
}
