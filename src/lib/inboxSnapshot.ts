import type { Category, InboxRow, ProjectInbox } from './taskInbox';

export const SNAPSHOT_BYTES = 512 * 1024;
const states: Record<string, [Category, string]> = {
  decision: ['decision', '待决定'], blocked: ['blocked', '已阻塞'], failed: ['blocked', '执行失败'],
  review: ['review', '待验收'], running: ['normal', '进行中'], waiting: ['normal', '等待中'],
  done: ['normal', '已完成'], cancelled: ['normal', '已取消'],
};

function field(value: unknown, max: number, optional = false): string {
  if (value == null && optional) return '';
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim()))
    throw Error('字段缺失或过长');
  return value.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
}

// Explicit, ephemeral snapshots. An external task cannot address a workspace,
// navigate to a file/URL, supply a run ID or claim to be verified by CodeNode.
export function parseInboxSnapshot(raw: string): ProjectInbox[] {
  if (raw.length > SNAPSHOT_BYTES) throw Error('快照不能超过 512 KB');
  let data;
  try { data = JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch { throw Error('无法解析快照，请选择有效的 JSON 文件。'); }
  const capturedAt = typeof data?.capturedAt === 'string' ? Date.parse(data.capturedAt) : NaN;
  if (data?.version !== 1 || !Number.isFinite(capturedAt) || !Array.isArray(data.tasks) ||
      !data.tasks.length || data.tasks.length > 500) throw Error('快照需要版本 1、采集时间和 1 至 500 个任务。');
  const sources = new Map<string, ProjectInbox>();
  for (const [index, task] of data.tasks.entries()) {
    try {
      if (!task || typeof task !== 'object' || Array.isArray(task)) throw Error('需要任务对象');
      const name = field(task.project, 100);
      const title = field(task.title, 240);
      const state = field(task.state, 16);
      if (!Object.prototype.hasOwnProperty.call(states, state)) throw Error('任务状态无效');
      const [category, label] = states[state];
      const reason = field(task.next, 600, category === 'normal');
      const proof = task.evidence ?? [];
      if (!Array.isArray(proof) || proof.length > 12) throw Error('证据需要是最多 12 条的文字列表');
      const acceptance = task.acceptance ?? 'unknown';
      if (!['unknown','passed','failed','stale'].includes(acceptance)) throw Error('验收状态无效');
      const key = 'snapshot/' + name;
      if (!sources.has(key)) sources.set(key, {project:{key, name, capturedAt}, rows:[], issues:[], interventions:null});
      const target = sources.get(key)!;
      const row: InboxRow = {
        key:JSON.stringify([key, capturedAt, index]), project:target.project, title,
        category, label, reason:reason || '快照中未指定下一步。', updatedAt:capturedAt, notes:[], interventions:null,
        running:state === 'running',
        external:{outcome:field(task.outcome, 800, true), evidence:proof.map(line => field(line, 300)), acceptance},
      };
      target.rows.push(row);
    } catch (error) {
      throw Error('快照中第 ' + (index + 1) + ' 项有误，' + (error instanceof Error ? error.message : '请检查格式'));
    }
  }
  return [...sources.values()];
}
