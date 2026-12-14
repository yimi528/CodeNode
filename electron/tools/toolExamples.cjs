'use strict';

// Synthetic examples only. Validate both the visible schema and the exact
// action route on this registry before returning an example to a model.
const { validateInput } = require('./registry.cjs');
const examples = {
  file_ops: [
    {kind:'read',path:'src/App.tsx',offset:0,maxLines:60},
    {kind:'edit',path:'src/title.ts',oldText:'const title = "Draft";',newText:'const title = "Ready";'},
  ],
  symbol_nav: [
    {kind:'definition',symbol:'loadRoot',path:'src/store/projectStore.ts'},
    {kind:'references',symbol:'loadRoot',maxResults:30,offset:0},
  ],
  workbench_edit: [
    {kind:'edit',operations:[{action:'create',type:'task',id:'check',name:'验证保存流程'}]},
    {kind:'save_project'},
  ],
  terminal: [
    {kind:'run',mode:'argv',program:'npm',args:['test'],cwd:'.'},
    {kind:'poll',jobId:'example-job',waitSeconds:2},
  ],
  delegate: [
    {kind:'single',role:'explorer',objective:'分别定位项目保存和加载入口，列出相应测试。'},
    {kind:'batch',tasks:[{taskId:'inspect',role:'explorer',objective:'定位保存流程并追踪字段转换。'},
      {taskId:'review',role:'reviewer',objective:'审查现有回归测试及边界场景。'}]},
  ],
  update_plan: [
    {items:[{id:'inspect',step:'定位保存入口并检查序列化',acceptanceCriteria:'指出函数与文件位置',status:'in_progress'},
      {id:'test',step:'运行保存回归',acceptanceCriteria:'记录检查输出和退出码',status:'pending'}]},
  ],
  find_related_runs: [{file:'src/App.tsx',limit:3}],
  get_decisions: [{goalId:'example-goal',taskId:'example-task'}],
  run_read_pipeline: [
    {steps:[{id:'refs',op:'read',tool:'find_references',args:{symbol:'loadRoot'}},
      {id:'ui',op:'filter',from:'refs',field:'extension',match:'eq',value:'.tsx'},
      {id:'groups',op:'count_by',from:'ui',field:'directory'}],output:'groups'},
  ],
};

function forTool(registry,name) {
  if (!Object.hasOwn(examples,name)) return [];
  const exposed=registry.exposedExecutorNames();
  const spec=registry.modelSpec(name,exposed);
  if (!spec || !registry.isExposed(name)) return [];
  const out=[];
  for (const entry of examples[name]) {
    const sample=structuredClone(entry);
    if (validateInput(sample,spec.inputSchema)) continue;
    const call=registry.resolveCall(name,structuredClone(sample));
    if (call.error || !exposed.includes(call.name)) continue;
    const d=registry.descriptorOf(call.name);
    if (!d || validateInput(call.args,d.inputSchema)) continue;
    if (name==='run_read_pipeline') {
      try { require('./readPipeline.cjs').compile(registry,sample); } catch { continue; }
    }
    out.push(sample);
  }
  return out;
}
function guidance(registry,name) {
  const entries=forTool(registry,name);
  return entries.length ? '\n'+name+' 参数示例（示意值，按当前任务替换）：'+entries.map(x=>JSON.stringify(x)).join('；') : '';
}
module.exports={forTool,guidance};
