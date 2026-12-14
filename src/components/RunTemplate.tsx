import { useState } from 'react';
import { draftSteps, workflowDraft, type DraftStep } from '../lib/runTemplate';
import type { Execution } from '../lib/execution';
import { useProjectStore } from '../store/projectStore';
import './RunTemplate.css';

export default function RunTemplate({record,root,back}:{record:Execution;root:string;back:()=>void}) {
  const [steps,update]=useState(()=>draftSteps(record));
  const [confirmed,confirm]=useState(false);
  const [saving,busy]=useState(false);
  const [notice,report]=useState('');
  const [limit,show]=useState(30);
  const selected=steps.filter(s=>s.include);
  function change(id:string,patch:Partial<DraftStep>) {
    update(items=>items.map(step=>step.id===id ? {...step,...patch} : patch.include===false
      ? {...step,dependsOn:step.dependsOn.filter(from=>from!==id)} : step));
    confirm(false);
    report('');
  }
  const save=async()=>{
    if(!confirmed || saving || useProjectStore.getState().root!==root)return;
    busy(true);
    try {
      const payload=workflowDraft(steps);
      const result=await window.codenode!.saveGraph(payload);
      report(result.ok ? '模板已保存，可在运行面板中导入。' : result.error || '已取消保存');
    } catch(e){ report(e instanceof Error ? e.message : '模板保存失败'); }
    finally { busy(false); }
  };
  return <>
    <div className="rt-editor">
      <h3>另存为工作流模板</h3>
      <p>从成功的调用中选择步骤。按需修改任务和依赖，原始命令、输出、对话和审批均不复制。保存不会改动当前画布。</p>
      {(record.partial || record.rolledBack || record.state!=='COMPLETED') && <p role="status">来源运行有缺口、被回滚或未完成，请逐项核实。</p>}
      {!steps.length && <p>这次运行没有可复用的成功步骤。</p>}
      <fieldset disabled={saving}>{steps.slice(0,limit).map((step,i)=>{
        const earlier=steps.slice(0,i).filter(s=>s.include);
        return <article key={step.id}>
          <label className="rt-select"><input type="checkbox" checked={step.include} disabled={!step.include && selected.length>=20}
            onChange={e=>change(step.id,{include:e.target.checked})}/>
            {i+1} · {step.label}{step.count>1 && ' × '+step.count}</label>
          {step.include && <div className="rt-fields">
            <label>步骤名称<input maxLength={80} value={step.label} onChange={e=>change(step.id,{label:e.target.value})}/></label>
            <label>任务说明<textarea rows={2} maxLength={1600} value={step.prompt} onChange={e=>change(step.id,{prompt:e.target.value})}/></label>
            <label>验收条件<textarea rows={2} maxLength={600} value={step.acceptance} onChange={e=>change(step.id,{acceptance:e.target.value})}/></label>
            <label>所需工具<input value={step.tools.join(',')} readOnly/></label>
            {step.paths.length>0 && <details><summary>选用原有文件路径</summary>
              {step.paths.map(p=><label key={p}><input type="checkbox" checked={step.chosenPaths.includes(p)}
                onChange={e=>change(step.id,{chosenPaths:e.target.checked?[...step.chosenPaths,p]:step.chosenPaths.filter(x=>x!==p)})}/>{p}</label>)}
            </details>}
            {earlier.length>0 && <div>前置步骤（留空表示独立）
              {earlier.map(prev=><label key={prev.id}><input type="checkbox" checked={step.dependsOn.includes(prev.id)}
                onChange={e=>change(step.id,{dependsOn:e.target.checked?[...step.dependsOn,prev.id]:step.dependsOn.filter(x=>x!==prev.id)})}/>
                {prev.id} · {prev.label}</label>)}</div>}
          </div>}
        </article>;
      })}</fieldset>
      {steps.length>limit && <button type="button" onClick={()=>show(limit+30)}>显示更多步骤</button>}
      {!!selected.length && <label className="rt-select"><input type="checkbox" checked={confirmed} disabled={saving} onChange={e=>confirm(e.target.checked)}/>
        已核对 {selected.length} 个步骤的输入和依赖。运行时重新检查权限。</label>}
      {notice && <p role="status">{notice}</p>}
    </div>
    <footer><button type="button" className="eh-replay" disabled={saving} onClick={back}>返回记录</button>
      <button type="button" className="eh-replay rt-save" disabled={!confirmed||saving} onClick={()=>void save()}>另存 .cnode 模板</button>
    </footer>
  </>;
}
