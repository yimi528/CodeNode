import type { PipelineEvidence } from '../lib/execution';

const operations: Record<string,string> = {
  read:'查询',filter:'筛选',project:'选取字段',distinct:'去重',count_by:'分组计数',sort:'排序',limit:'限量',union:'合并',
};
export default function PipelineSteps({data}:{data:PipelineEvidence}) {
  return <section aria-label="本地只读编排">
    <h3>本地只读编排 · {data.steps.length} 步</h3>
    {(data.partial || data.truncated) && <p className="eh-note" role="status">
      {data.partial && '部分查询不完整或失败。'}{data.truncated && '返回行数已截断。'}请核对统计范围。
    </p>}
    {data.steps.map((step,i)=><div key={i} className="eh-call">
      <div>{i+1} · {operations[step.op] || '步骤'}{step.from.length>0 && '　来自第 '+step.from.join('、')+' 步'}</div>
      <div>{step.failed ? '未完成' : step.count==null ? '数量未知' : step.count+' 行'}
        {step.total!=null && ' / 共 '+step.total+' 行'}{step.approximate && ' · 静态候选'}
        {step.partial && ' · 范围不完整'}{data.output===i+1 && ' · 选定输出'}</div>
    </div>)}
  </section>;
}
