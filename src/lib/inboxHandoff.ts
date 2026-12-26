import type { InboxRow, ProjectInbox } from './taskInbox';

export const prompts = ['已有进展','现有证据','为何需要我','下一步'] as const;
const brief = (value:string, limit=130) => value.length <= limit ? value : value.slice(0,limit) + '…';
const checks:Record<string,string> = {
  passed:'当时通过', failed:'失败', stale:'已失效', timed_out:'超时', unconfigured:'未配置',
  not_run:'未执行', cancelled:'已取消', disabled:'已关闭', partial:'部分完成',
};
function progress(row:InboxRow) {
  const {goal, task, run, codex, external} = row;
  if (external) return external.outcome ? brief(external.outcome) : '这份快照没有提供成果说明。';
  if (codex) {
    const info = codex.evidence;
    if (!info) return '已取得会话标题和状态，未取得本轮活动记录。';
    const result = codex.state === 'completed' ? (info.answered ? '本轮已给出答复' : '本轮已结束') :
      codex.state === 'failed' ? '本轮失败' : codex.state === 'interrupted' ? '本轮中断' :
      codex.state === 'sleeping' ? '正在等待' : '本轮尚未结束';
    return result + (info.changes ? '，记录到 ' + info.changes + ' 次文件修改。' : '，最近活动未记录到文件修改。');
  }
  if (task?.summary) return '上次执行摘要 · ' + brief(task.summary);
  if (run?.rolledBack) return '这次运行的变更已部分或全部回滚。';
  if (run) {
    const state:Record<string,string> = {COMPLETED:'执行已结束',UNFINISHED:'还没有结束记录',CANCELLED:'已取消',
      SUPERSEDED:'已有后续尝试',FAILED:'执行失败',LIMIT_REACHED:'执行达到上限',INTERRUPTED:'执行中断'};
    return (state[run.state] || '执行结果待确认') + (run.fileCount ? '，记录到 ' + run.fileCount + ' 个文件变更。' : '。');
  }
  if (goal) {
    const done = goal.tasks.filter(t=>t.status === 'completed').length;
    const summary = goal.tasks.length ? '目标中有 ' + done + ' / ' + goal.tasks.length + ' 项任务标为完成。' : '已记录目标，尚未拆分任务。';
    if (!task) return summary;
    if (task.executionStatus === 'completed') return '执行已结束。' + summary;
    if (task.status === 'waiting') return '任务正在等待条件满足。' + summary;
    return summary;
  }
  return '尚无交付记录。';
}

function evidence(row:InboxRow) {
  const {task,goal,run,codex,external} = row;
  if (external) return external.evidence.length ? '快照提供 · ' + brief(external.evidence.join('、')) : '快照没有附证据，无法独立核验。';
  const lines:string[] = [];
  if (codex) {
    const info = codex.evidence;
    if (info?.files.length) lines.push(info.files.slice(0,2).join('、'));
    if (info?.commands) lines.push(info.succeeded + ' / ' + info.commands + ' 条命令退出码为 0');
    if (info?.failed) lines.push(info.failed + ' 条命令异常');
    return lines.length ? brief(lines.join('，')) : '仅有会话状态，未取得可复核的文件或命令记录。';
  }
  if (run?.files.length) lines.push(run.files.slice(0,2).map(f=>f.path).join('、'));
  if (run?.verification) lines.push('代码校验' + (checks[run.verification.status] || '未确认'));
  if (run?.acceptance) lines.push('需求验收' + (checks[run.acceptance.status] || '未确认'));
  if (run?.acceptance?.current === 'changed') lines.push('验收输入已变化');
  if (run?.acceptance?.current === 'unknown') lines.push('当前版本未确认');
  const coverage = (task || goal)?.coverage;
  if (coverage) lines.push(coverage.valid + ' / ' + coverage.total + ' 项条件有当前有效证据');
  if (run?.failedCalls) lines.push(run.failedCalls + ' 项活动异常');
  if (run?.partial) lines.push('运行证据不完整');
  return lines.length ? brief(lines.join('，'),190) : '尚未找到可核对的产物或检查结果。';
}

function reason(row:InboxRow) {
  if (row.category === 'normal') return '暂时无需介入。';
  if (row.decision) return brief(row.decision.question);
  if (row.codex?.state === 'approval') return 'Codex 正在等你批准或拒绝一项操作。';
  if (row.codex?.state === 'input') return 'Codex 需要你补充信息才能继续。';
  if (row.run?.state === 'FAILED' || row.task?.status === 'failed') return '执行失败，已产生的副作用和剩余工作需要复核。';
  if (row.run?.state === 'LIMIT_REACHED') return '达到本轮执行上限，继续前需要核对预算。';
  if (row.category === 'review' && row.codex) return '有文件修改记录，尚未独立确认交付。';
  return brief(row.reason);
}

function nextStep(row:InboxRow) {
  const {decision, codex, external, task, goal} = row;
  if (external) return row.category === 'normal' ? '需要更新时，重新导入源项目快照。' : '在源项目核对后处理，再导入新快照。';
  if (codex) {
    if (codex.state === 'approval') return '回到原会话，核对操作范围和风险后再决定是否批准。';
    if (codex.state === 'input') return '回到原会话，查看完整问题后答复。';
    if (row.category === 'review') return '回到 Codex，对照交付要求检查最终差异和测试覆盖。';
    if (row.category === 'blocked' || row.category === 'watch') return '先查看最后一条进展，确认已有产物和操作，再决定是否继续。';
    return row.running ? '等待本轮返回，出现明确请求时再处理。' : '如需核对结论，可回到原会话查看。';
  }
  if (decision) return decision.options.length
    ? '在原目标查看选项并保存决定。可选 ' + brief(decision.options.join(' / '),90) + (decision.optionCount > decision.options.length ? ' 等。' : '。')
    : '在原目标核对问题并保存决定。';
  if (row.category === 'normal') return row.running ? '等待执行结束，再核对结果。' : '有新进展时再查看。';
  if (task?.waitCondition?.user) return '在原任务补充所需信息，确认等待条件是否已经满足。';
  if (row.category === 'review') {
    const missing = (task || goal)?.coverage.missing;
    if (missing) return '核对“' + brief(missing,70) + '”，按需补做独立验收。';
    return goal ? '对照必需条件复核当前证据，确认是否可以交付。' : '打开运行证据，对照文件差异和未通过的检查复核。';
  }
  if (goal?.budget.exhausted && !task) return '核对已用额度和剩余预算，再决定是否继续。';
  if (row.label === '疑似重复') return '对比分工和已产出的结果，确认是否为必要的重复验证。';
  if (row.category === 'watch') return '先核对最近进展和进程状态，避免重复执行。';
  return '查看最后一次操作与文件差异，复核后再决定是否重试。';
}

/** Deterministic, local and evidence-bound. Never infer approvals or send a message. */
export function handoff(row:InboxRow, excerpt = '') {
  const values = [row.codex && excerpt ? 'Codex 自述 · ' + brief(excerpt,160) : progress(row), evidence(row), reason(row), nextStep(row)];
  const source = row.codex ? 'codex://threads/' + row.codex.id :
    row.run ? '运行 ' + row.run.runId : row.task ? '任务 ' + row.task.id : row.goal ? '目标 ' + row.goal.id : '导入快照';
  const text = [row.project.name + ' · ' + row.title, ...prompts.map((label,index)=>label + '　' + values[index]),
    '来源　' + source + (row.updatedAt ? ' · ' + new Date(row.updatedAt).toLocaleString('zh-CN',{hour12:false}) : ''),
    '交接仅供核对，执行与审批仍需在原项目确认。'].join('\n');
  return {values,text};
}

export function managementStats(sources:ProjectInbox[], now:number) {
  const native = sources.filter(s=>s.project.root && s.interventions != null);
  const all = sources.flatMap(s=>s.rows);
  const actionable = all.filter(r=>['decision','blocked','review'].includes(r.category));
  const overdue = actionable.filter(r=>{
    const since = r.waitingSince || r.updatedAt;
    return !r.external && since > 0 && now - since >= 24 * 3600_000;
  });
  const deliveries = native.flatMap(s=>s.rows).filter(r=> r.task ? r.task.status === 'completed' :
    !r.goal && r.run?.state === 'COMPLETED' && (r.run.fileCount || r.run.acceptance?.status === 'passed'));
  const valid = deliveries.filter(r=>!r.run?.rolledBack && !r.run?.sourceChanged && r.run?.acceptance?.current !== 'changed' &&
    (r.task ? r.task.coverage.status === 'valid' : r.run?.acceptance?.current === 'matched'));
  return {
    interventions:native.length ? native.reduce((n,s)=>n+(s.interventions || 0),0) : null,
    today:native.length ? native.reduce((n,s)=>n+(s.today || 0),0) : null,
    overdue:overdue.length, pending:actionable.length, valid:valid.length, deliveries:deliveries.length,
  };
}
