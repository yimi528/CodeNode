'use strict';

const { AgentToolResult } = require('../result.cjs');
const property = description => ({type:'string', description});
const runId = property('运行编号');
const goalId = property('目标编号');
const taskId = property('任务编号，限定适用的决定');
const decisionId = property('决定编号');
const revision = { type:'integer', minimum:1, description:'仅在明确回查旧决定时指定历史版本' };
const limit = { type:'integer', minimum:1, maximum:10 };
const file = property('项目内相对文件路径');
const moduleName = property('架构模块名，如 src/components');
const specs = [
  ['find_related_runs', '按文件、模块、任务或决定查找相关运行及历史验收概况。区分实际变更、写入通知和只读查看。', {
    query: property('文件名、模块名、运行编号或后端名'), file, module:moduleName, goalId, taskId, decisionId, revision, limit,
    offset:{type:'integer',minimum:0},
  }, []],
  ['get_verification_evidence','按运行编号查询代码校验、需求验收和文件是否变化。返回历史证据，不执行检查。',{runId},['runId']],
  ['get_decisions','按目标与任务范围查询已确认的项目决定。默认只返回当前版本，历史版本不可当作当前约束。',{goalId,taskId,decisionId,revision,limit},['goalId']],
  ['query_architecture','查询已保存的本项目架构快照、模块和依赖。省略 indexId 取最近写入的快照，未核对工作区新鲜度。',{
    indexId:property('架构快照编号'), module:moduleName, file, limit,
  },[]],
];

async function architecture(root, userData, args) {
  const {safePath} = require('../../executionTimeline.cjs');
  const snapshot = await require('../../architectureService.cjs').localModules(root,userData,args.indexId);
  const rows = snapshot.modules.filter(n=>(!args.module || n.name===args.module) &&
    (!args.file || n.files.some(site=>site.file===args.file)) && safePath(n.name));
  const modules = rows.slice(0,args.limit).map(m=>{
    const edges = snapshot.links.filter(e=>e.from===m.id || e.to===m.id);
    return { name:m.name, files:m.files.map(site=>safePath(site.file)).filter(Boolean).slice(0,8),
      links:edges.slice(0,10).map(e=>({from:e.from,to:e.to,kind:e.kind})),
      truncated:edges.length>10 || m.files.length>8 };
  });
  return {indexId:snapshot.indexId, modules, truncated:modules.length<rows.length, freshness:'unknown'};
}

function register(registry, userData) {
  for (const [name,description,properties,required] of specs) {
    if (registry.contains(name)) continue;
    registry.registerDescriptor({
      name, description, version:'1', inputSchema:{ type:'object', properties, required },
      readOnly:true, idempotent:true, mutatesWorkspace:false, requiresConfirmation:false,
      requiredCapability:'workspace.read', cachePolicy:{mode:'none'}, timeoutMs:12000,
      concurrencyPolicy:{parallelSafe:true},
    },async (context,input)=>{
      const root = context.projectRoot?.();
      if (!root) return AgentToolResult.error('请先选择项目');
      try {
        const history = require('../../projectHistory.cjs');
        const args = { ...input, limit:Math.max(1,Math.min(10,input.limit || 5)) };
        const data = name==='find_related_runs' ? await history.query(root,{...args,scope:undefined}) :
          name==='get_verification_evidence' ? await history.evidence(root,args.runId) :
          name==='get_decisions' ? history.decisions(root,args) : await architecture(root,userData,args);
        // Keep complete JSON and preserve continuation information instead of
        // clipping through a decision or a file path.
        for (const field of ['rows','modules','files']) {
          while (data[field]?.length>1 && JSON.stringify(data).length>7000) {
            data[field].pop();
            data.truncated=true;
            if (field==='rows' && name==='find_related_runs') data.next=(args.offset||0)+data.rows.length;
          }
        }
        const body=JSON.stringify(data);
        return AgentToolResult.ok(body,data,{modelContent:body});
      } catch {
        return AgentToolResult.error('该项目缺少可用记录或筛选参数无效，请核对范围和版本。');
      }
    });
  }
}
module.exports = {register};
