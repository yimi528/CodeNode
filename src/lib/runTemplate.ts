import type { Graph } from '../types';
import { groupCalls, type Execution } from './execution';
import { prepareTemplate } from './workflowTemplate';

export type DraftStep = {
  id: string; label: string; prompt: string; acceptance: string; tools: string[]; paths: string[];
  chosenPaths:string[]; dependsOn: string[]; include: boolean; count: number;
};

const actions = {
  inspect: ['查找与读取', '定位相关定义、引用与测试，核对实现。', '列出可复核的文件和对应位置。'],
  edit: ['修改实现', '根据当前需求修改相关文件，保留已有工作。', '列出实际差异和仍需核对的行为。'],
  command: ['执行检查', '先核对本项目声明的检查方式，再执行相关检查。', '记录检查范围、退出码和未覆盖的行为。'],
  other: ['核对信息', '收集当前任务所需的依据。', '给出可复核的来源与局限。'],
};

// History supplies the typed action and safe paths only. Free-form tool inputs,
// output, approvals and original chat instructions never become template data.
export function draftSteps(record: Execution): DraftStep[] {
  if (!record.finishedAt) return [];
  const steps: DraftStep[] = [];
  for (const group of groupCalls(record.calls)) {
    const first = group[0];
    if (first.status !== 'passed' || !Object.prototype.hasOwnProperty.call(actions,first.kind)) continue;
    const [label, prompt, acceptance] = actions[first.kind as keyof typeof actions];
    const paths = [...new Set(group.map(c=>c.path).filter((p):p is string=>!!p && p.length<=240 && !p.includes(',')))];
    const tools = [...new Set(group.map(c=>c.name).filter((name):name is string=>!!name && /^[\w.-]+$/.test(name)))];
    steps.push({
      id: 'step-'+(steps.length+1), label, prompt, acceptance, tools,
      paths, chosenPaths:[], dependsOn: [], include: false, count:group.length,
    });
  }
  return steps;
}

export function workflowDraft(steps: DraftStep[]) {
  const picked = steps.filter(s=>s.include);
  if (!picked.length || picked.length>20) throw Error('请选择 1 至 20 个步骤');
  const nodes: Graph['nodes'] = [], edges: Graph['edges'] = [];
  const levels = new Map<string,number>(), heights = new Map<number,number>();
  for (const s of picked) {
    if (!s.label.trim() || !s.prompt.trim() || !s.acceptance.trim()) throw Error('请填写每个步骤的名称、任务说明和验收条件');
    if (levels.has(s.id) || s.dependsOn.some(id=>!levels.has(id))) throw Error('只能依赖前面已选中的步骤');
    const level = Math.max(0,...s.dependsOn.map(id=>levels.get(id)!+1));
    const row = heights.get(level)||0;
    levels.set(s.id,level);
    heights.set(level,row+1);
    nodes.push({id:s.id,type:'task',position:{x:70+level*300,y:70+row*240},data:{
      label:s.label.trim(),prompt:s.prompt.trim(),completionCondition:s.acceptance.trim(),
      requiredTools:s.tools.join(', '),requiredPaths:s.chosenPaths.join(', '),status:'pending',
    }});
    for (const from of new Set(s.dependsOn)) edges.push({id:from+':'+s.id,source:from,target:s.id,type:'waypoint'});
  }
  const portable = prepareTemplate({nodes,edges},null);
  if (portable.deps.paths.length > 100 || portable.deps.tools.length > 100) throw Error('依赖过多，请减少选择的文件或工具');
  return { graph: {revision:1, ...portable.graph}, manifest:{name:'CodeNode 工作流模板',template:portable.deps} };
}
