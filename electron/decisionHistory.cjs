'use strict';

// A confirmed answer is immutable at a given revision. Only an explicit user
// action can retire a clause or reopen an answer. Never infer this from text.
function archive(data, item, now, change) {
  data.decisionHistory ||= [];
  data.decisionHistory.push({
    id:item.id, goalId:item.goalId, taskIds:item.taskIds || [], revision:item.revision || 1,
    question:item.question, value:item.value, reason:item.reason, resolvedAt:item.resolvedAt,
    replacedAt:now, replacedBy:(item.revision || 1)+1, ...change,
  });
}
function scope(item) {
  return JSON.stringify([item.goalId,[...new Set(item.taskIds || [])].sort()]);
}
function checked(data, id, revision) {
  const item=data.decisions.find(d=>d.id===id);
  if (!item || item.status!=='resolved' || revision!==(item.revision || 1))
    throw Error('决定已变更，请刷新后重新核对。');
  return item;
}
function successors(data, id) {
  const visited=new Set();
  const pending=[id];
  const links=new Map();
  for (const version of data.decisionHistory || []) {
    if (version.action!=='supersede' || !version.successorId) continue;
    if (!links.has(version.id)) links.set(version.id,[]);
    links.get(version.id).push(version.successorId);
  }
  while (pending.length) {
    const key=pending.pop();
    if (visited.has(key)) continue;
    visited.add(key);
    for (const next of links.get(key) || []) pending.push(next);
  }
  return [...visited];
}

function apply(data,input) {
  const { action, id, revision, otherId, otherRevision }=input;
  if (!['supersede','withdraw','conflict'].includes(action)) throw Error('未知决定操作');
  const reason=typeof input.reason==='string'?input.reason.trim():'';
  if (!reason || reason.length>1000) throw Error('请填写 1 至 1000 字的变更原因');
  const item=checked(data,id,revision);
  const goal=data.goals.find(g=>g.id===item.goalId);
  if (!goal || ['stopped','completed','archived'].includes(goal.status)) throw Error('请在可编辑的目标中变更决定');
  if (data.admissions.some(a=>a.goalId===item.goalId && !a.settledAt)) throw Error('目标有正在运行的任务，请先等待结束');
  const other=action==='withdraw'?null:checked(data,otherId,otherRevision);
  if (other && (item===other || scope(item)!==scope(other))) throw Error('请选择同一目标且适用任务完全相同的另一条决定');
  const now=new Date().toISOString();
  const change={action,changeReason:reason,source:'user-confirmed'};
  if (action==='supersede') {
    if (successors(data,other.id).includes(item.id)) throw Error('决定之间不能循环替代');
    const clause=input.clause;
    const start=typeof clause==='string' && clause.trim()?item.value.indexOf(clause):-1;
    if (start<0 || item.value.lastIndexOf(clause)!==start) throw Error('被替代的原文必须明确且唯一');
    const retained=(item.value.slice(0,start)+item.value.slice(start+clause.length)).trim();
    if (retained!==input.retained) throw Error('保留内容与当前版本不符，请重新核对');
    archive(data,item,now,{...change,clause,successorId:other.id,successorRevision:other.revision || 1});
    item.value=retained || null;
    item.status=retained?'resolved':'superseded';
    item.reason=reason;
    item.resolvedAt=now;
    item.revision=revision+1;
    item.lastChange={...change,at:now,successorId:other.id,successorRevision:other.revision || 1};
  } else {
    // Requiring an answer again also restores the existing execution gate.
    for (const target of other?[item,other]:[item]) {
      archive(data,target,now,{...change,conflictWith:other ? (target===item?other.id:item.id):null});
      target.revision=(target.revision || 1)+1;
      target.status='open';
      target.value=null;
      target.resolvedAt=null;
      target.reason=null;
      target.lastChange={...change,at:now};
    }
  }
  goal.updatedAt=now;
  return {id:item.id, revision:item.revision, status:item.status};
}
module.exports={archive,apply,successors};
