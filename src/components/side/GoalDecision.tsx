import { useState } from 'react';
import './GoalDecision.css';

type Decision = {
  id:string; question:string; options:string[]; taskIds:string[];
  status:string; value:string|null; revision?:number;
  lastChange?: { action:string; changeReason:string; successorId?:string };
};
type Change = Parameters<NonNullable<Window['codenode']>['goalDecisionChange']>[1];
type Props = {
  item:Decision; decisions:Decision[]; tasks:{id:string;title:string}[]; disabled:boolean;
  resolve:(answer:string)=>void; submit:(input:Change)=>void;
};

export default function GoalDecision({item,decisions,tasks,disabled,resolve,submit}:Props) {
  const [answer,setAnswer]=useState('');
  const [action,setAction]=useState<Change['action']>('withdraw');
  const [selected,select]=useState('');
  const [clause,setClause]=useState(item.value || '');
  const [reason,explain]=useState('');
  const [confirmed,confirm]=useState(false);
  const scope=(d:Decision)=> JSON.stringify([...new Set(d.taskIds || [])].sort());
  const options=decisions.filter(d=>d.id!==item.id && d.status==='resolved' && scope(item)===scope(d));
  const other=options.find(d=>d.id+'@'+(d.revision||1)===selected);
  const value=item.value || '';
  const validClause=!!clause.trim() && value.includes(clause) && value.indexOf(clause)===value.lastIndexOf(clause);
  const retained=validClause ? value.replace(clause,'').trim() : '';
  const valid=!!reason.trim() && (action==='withdraw' || !!other) && (action!=='supersede' || validClause);
  const version=item.revision || 1;
  const change=item.lastChange;
  return <div className="goal-item goal-decision" data-decision-id={item.id}>
    <span>{item.status==='open'?'待决定':item.status==='superseded'?'已被替代':'已决定'} · {item.question}</span>
    <small>第 {version} 版 · {item.taskIds?.length ? '指定任务 · '+item.taskIds.map(id=>tasks.find(t=>t.id===id)?.title || id).join('、') : '整个目标'}</small>
    {change && <small>{change.action==='withdraw'?'已撤回':change.action==='conflict'?'存在冲突':'替代决定 '+(decisions.find(d=>d.id===change.successorId)?.question || change.successorId)} · {change.changeReason}</small>}
    {item.status==='open' && <>
      <small>{item.options.join(' / ')}</small>
      <div>
        <input aria-label={'决定 '+item.question} value={answer} onChange={e=>setAnswer(e.target.value)} placeholder="填写决定"/>
        <button type="button" disabled={disabled||!answer.trim()} onClick={()=>resolve(answer.trim())}>保存决定</button>
      </div>
    </>}
    {item.status==='resolved' && <>
      <p>{value}</p>
      <details><summary>变更决定</summary>
        <fieldset className="goal-form" disabled={disabled}>
          <label>处理方式
            <select value={action} onChange={e=>{setAction(e.target.value as Change['action']);confirm(false);}}>
              <option value="withdraw">撤回并重新确认</option>
              <option value="supersede">用另一条决定替代</option>
              <option value="conflict">标记两条决定冲突</option>
            </select>
          </label>
          {action!=='withdraw' && <label>相同范围的已确认决定
            <select value={selected} onChange={e=>{select(e.target.value);confirm(false);}}>
              <option value="">{options.length?'选择另一条决定':'没有同范围的已确认决定'}</option>
              {options.map(d=><option key={d.id} value={d.id+'@'+(d.revision||1)}>{d.question} · 第 {d.revision||1} 版</option>)}
            </select>
          </label>}
          {other && action!=='withdraw' && <p>{other.value}</p>}
          {action==='supersede' ? <>
            <label>要替代的原文
              <textarea value={clause} rows={3} onChange={e=>{setClause(e.target.value);confirm(false);}}/>
            </label>
            {validClause ? <p>保留内容　{retained || '无，整条替代'}</p> : <small role="alert">请填写原决定中只出现一次的完整片段。</small>}
          </> : <p>{action==='conflict'?'两条决定均会暂停生效':'本条决定会暂停生效'}，相关任务需重新确认后才能继续。</p>}
          <label>变更原因
            <textarea rows={2} maxLength={1000} value={reason} onChange={e=>{explain(e.target.value);confirm(false);}}/>
          </label>
          <label><input type="checkbox" checked={confirmed} disabled={!valid} onChange={e=>confirm(e.target.checked)}/> 已核对变更范围和内容</label>
          <button type="button" disabled={!valid || !confirmed} onClick={()=>submit({
            id:item.id,revision:version,action,reason:reason.trim(),
            ...(action!=='withdraw' && other ? {otherId:other.id,otherRevision:other.revision||1}:{}),
            ...(action==='supersede'?{clause,retained}:{}),
          })}>确认变更</button>
        </fieldset>
      </details>
    </>}
  </div>;
}
