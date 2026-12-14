'use strict';

// The program is data. Each operation has a closed set of fields, and all
// inputs/edges are validated before the first nested tool invocation.
const path = require('node:path');
const { validateInput } = require('./registry.cjs');
const { validateOutput } = require('./outputSchema.cjs');
const { AgentToolResult } = require('./result.cjs');
const { safePath } = require('../executionTimeline.cjs');

const READERS = ['find_files','search_files','find_definition','find_references','get_callers','get_callees'];
const OPS = ['read','filter','project','distinct','count_by','sort','limit','union'];
const FIELDS = ['path','directory','extension','symbol','line','kind','resolution','count'];
const str = {type:'string', minLength:1, maxLength:64};
const field = {type:'string', enum:FIELDS};
const inputs = { type:'object', additionalProperties:false, required:['steps','output'], properties:{
  steps:{ type:'array', minItems:1, maxItems:16, items:{ type:'object', additionalProperties:false,
    required:['id','op'], properties:{
      id:str, op:{enum:OPS}, tool:{enum:READERS}, args:{type:'object'},
      from:str, with:str, field, fields:{type:'array',items:field,minItems:1,maxItems:FIELDS.length},
      match:{enum:['eq','prefix','suffix']}, value:{anyOf:[{type:'string',maxLength:512},{type:'integer'}]},
      order:{enum:['asc','desc']}, take:{type:'integer',minimum:1,maximum:200},
    }}},
  output:str,
}};
const keys = {
  read:['tool','args'], filter:['from','field','match','value'], project:['from','fields'],
  distinct:['from','fields'], count_by:['from','field'], sort:['from','field','order'],
  limit:['from','take'], union:['from','with'],
};
const bad = message => { throw Error(message); };
const has = (object,key) => Object.prototype.hasOwnProperty.call(object,key);
const signature = columns => [...columns].sort().join(',');
const refs = step => step.op==='read' ? [] : step.op==='union' ? [step.from,step.with] : [step.from];

function checkReader(registry,step) {
  const tool = registry.tools.get(step.tool);
  const d = tool?.descriptor;
  const call = registry.resolveCall(step.tool,step.args);
  if (!READERS.includes(step.tool) || !tool || call.error || call.name!==step.tool ||
      !d.readOnly || !d.idempotent || d.mutatesWorkspace || d.requiresConfirmation ||
      d.requiredCapability!=='workspace.read' || !d.outputSchema) bad('查询未获授权或缺少只读输出契约');
  if (Object.keys(step.args).some(k=>!has(d.inputSchema.properties,k)) ||
      validateInput(step.args,d.inputSchema) || step.args.maxResults>100 ||
      Object.values(step.args).some(v=>typeof v==='string' && v.length>512)) bad('查询参数无效，每次最多读取 100 条');
  if (step.args.path && !safePath(step.args.path)) bad('仅允许项目内的非敏感路径');
  return d;
}

function compile(registry, input) {
  const issue=validateInput(input,inputs);
  if (issue || Buffer.byteLength(JSON.stringify(input))>16384) bad('请核对步骤结构和参数大小');
  const columns=new Map(), reads=[];
  for (const s of input.steps) {
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(s.id) || columns.has(s.id)) bad('步骤编号重复或格式无效');
    const permitted=keys[s.op];
    if (Object.keys(s).some(k=>!['id','op',...permitted].includes(k)) ||
        !permitted.every(k=>has(s,k))) bad('步骤 '+s.id+' 参数不完整或多余');
    if (refs(s).some(id=>!columns.has(id))) bad('只能引用前面已经声明的步骤');
    let fields=columns.get(s.from);
    if (s.op==='read') {
      checkReader(registry,s);
      reads.push(s);
      fields=['path','directory','extension'];
      if (s.tool!=='find_files') fields.push('line');
      if (!['find_files','search_files'].includes(s.tool)) fields.push('symbol','kind','resolution');
    } else {
      if ((s.field && !fields.includes(s.field)) || s.fields?.some(k=>!fields.includes(k)) ||
          s.fields && new Set(s.fields).size!==s.fields.length) bad('步骤 '+s.id+' 引用了未声明或重复的字段');
      if (s.op==='union' && signature(fields)!==signature(columns.get(s.with))) bad('合并的字段不一致');
      if (s.op==='project') fields=s.fields;
      if (s.op==='count_by') {
        if (s.field==='count') bad('计数字段不能用作分组键');
        fields=[s.field,'count'];
      }
    }
    columns.set(s.id,fields);
  }
  if (!columns.has(input.output) || !reads.length || reads.length>6) bad('必须指定有效输出，并包含 1 至 6 次查询');
  return reads;
}

function rowsFor(name,data) {
  const raw = name==='find_files' ? data.files.map(file=>({path:file})) :
    name==='search_files' ? (data.matches || []).map(line=>{
      const m=/^(.+?):(\d+):/.exec(line);
      return m ? {path:m[1],startLine:Number(m[2])} : null;
    }) : data.results;
  const rows=[];
  for (const entry of raw.slice(0,100)) {
    const file=safePath(entry?.path);
    if (!file) continue;
    const row={path:file,directory:path.posix.dirname(file),extension:path.posix.extname(file)};
    if (name!=='find_files') row.line=entry.startLine;
    if (!['find_files','search_files'].includes(name)) {
      row.kind=entry.kind || '';
      row.symbol=entry.symbol || entry.name || '';
      row.resolution=entry.resolution || '';
    }
    rows.push(row);
  }
  return { rows, total:data.count, offset:data.offset, nextOffset:data.nextOffset ?? null,
    approximate:!!data.approximate,
    partial:rows.length!==raw.length || rows.length<data.count || !!data.offset || !!data.definitionsTruncated ||
      !!data.index?.truncated || !!data.index?.skippedFiles || !!data.index?.parseErrorFiles };
}

function transform(s,source,other) {
  const seen=new Set(), counts=new Map();
  switch(s.op) {
    case 'filter':return source.filter(row=>{
      const v=row[s.field];
      if (s.match==='eq') return v===s.value;
      if (typeof v!=='string' || typeof s.value!=='string') bad('前缀或后缀筛选仅支持文本');
      return s.match==='prefix'? v.startsWith(s.value) : v.endsWith(s.value);
    });
    case 'project':return source.map(row=>Object.fromEntries(s.fields.map(k=>[k,row[k]])));
    case 'distinct':return source.filter(row=>{
      const key=JSON.stringify(s.fields.map(k=>row[k]));
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    case 'count_by':
      for (const row of source) counts.set(row[s.field],1+(counts.get(row[s.field])||0));
      return [...counts].map(([key,count])=>({[s.field]:key,count}));
    case 'sort':return [...source].sort((a,b)=>{
      const x=a[s.field],y=b[s.field];
      return (x<y?-1:x>y?1:0)*(s.order==='desc'?-1:1);
    });
    case 'limit':return source.slice(0,s.take);
    case 'union':return source.concat(other);
    default: throw Error('未知操作');
  }
}

async function execute(registry,context,input) {
  let reads;
  try { reads=compile(registry,input); }
  catch(e){ return AgentToolResult.error(e.message,{code:'INVALID_PIPELINE'}); }
  const budget=context.pipelineBudget;
  if (!budget?.reserve(reads.length)) return AgentToolResult.error('本轮剩余工具调用额度不足',{code:'BUDGET_EXCEEDED'});
  const parent=context.signal();
  const deadline=AbortSignal.timeout(15000);
  const pipelineSignal=parent ? AbortSignal.any([parent,deadline]) : deadline;
  const cancelled=()=>context.cancelled() || pipelineSignal.aborted;
  const table=new Map(), reports=new Map();
  let bytes=0, cursor=0;
  const keep=(s,rows,meta)=>{
    if (rows.length>1000 || (bytes+=Buffer.byteLength(JSON.stringify(rows)))>1024*1024) bad('内存额度不足');
    table.set(s.id,rows);
    reports.set(s.id,{id:s.id,op:s.op,from:refs(s),count:rows.length,...meta});
  };
  const fail=(s,code)=>reports.set(s.id,{id:s.id,op:s.op,from:refs(s),error:code});
  const worker=async()=>{
    while (cursor<reads.length && !cancelled()) {
      const step=reads[cursor++];
      const ordinal=budget.start(step);
      let ok=false;
      try {
        const descriptor=checkReader(registry,step);
        const result=await registry.execute(step.tool,step.args,context,{
          pipelineSignal,turnId:context.exec.turnId,toolCallId:context.exec.toolCallId+'.'+step.id,traceContext:context.traceContext(),
        });
        if (!result.ok) { fail(step,'READ_FAILED'); continue; }
        if (cancelled()) { fail(step,'CANCELLED'); continue; }
        if (validateOutput(result.data,descriptor.outputSchema)) { fail(step,'INVALID_OUTPUT'); continue; }
        const {rows,...coverage}=rowsFor(step.tool,result.data);
        keep(step,rows,{tool:step.tool,ordinal,...coverage});
        ok=true;
      } catch { fail(step,'READ_FAILED'); }
      finally { budget.finish(ordinal,step,ok); }
    }
  };
  await Promise.all(Array.from({length:Math.min(2,reads.length)},worker));
  for (const step of input.steps) {
    if (cancelled()) return AgentToolResult.failure(deadline.aborted?'TIMEOUT':'CANCELLED','本地编排已停止');
    if (step.op==='read') continue;
    if (refs(step).some(id=>!table.has(id))) { fail(step,'DEPENDENCY_FAILED'); continue; }
    try {
      const source=table.get(step.from);
      const rows=transform(step,source,table.get(step.with));
      keep(step,rows,{input:source.length+(table.get(step.with)?.length||0)});
    } catch { fail(step,'TRANSFORM_FAILED'); }
  }
  const steps=input.steps.map(s=>reports.get(s.id));
  const errors=steps.filter(s=>s.error);
  const rows=table.get(input.output);
  const out={output:input.output,steps,partial:steps.some(s=>s.partial || s.error),truncated:false,rows:/** @type {any[]} */ ([])};
  if (rows) {
    for (const row of rows) {
      if (out.rows.length>=100 || Buffer.byteLength(JSON.stringify([...out.rows,row]))>8192) {out.truncated=true;break;}
      out.rows.push(row);
    }
  }
  const text=JSON.stringify(out);
  if (!rows) return AgentToolResult.failure('SYSTEM_ERROR','所选输出不可用',out,{modelContent:text});
  if (errors.length) return AgentToolResult.partial(text,out,errors.map(s=>({unit:s.id,failure:{code:s.error}})),{modelContent:text});
  return AgentToolResult.ok(text,out,{modelContent:text});
}

function register(registry) {
  if (registry.contains('run_read_pipeline')) return;
  const available=READERS.filter(name=>registry.contains(name) && registry.permitsTool(name));
  if (!available.length) return;
  const schema=structuredClone(inputs);
  schema.properties.steps.items.properties.tool.enum=available;
  registry.registerDescriptor({
    name:'run_read_pipeline',version:'1',inputSchema:schema,
    description:'只读本地编排。read 取工具结果，from 引用前序 id。字段 path/directory/extension，符号结果另有 line/symbol/kind/resolution。只返回 output 的行和每步计数。count_by 按 field 计数为 count；union 用 from 和 with。最多 6 次查询，每次 100 行，partial 时不能当作全量。可用 discover_tools 按全名查询参数示例。',
    readOnly:true,idempotent:true,mutatesWorkspace:false,requiresConfirmation:false,requiredCapability:'workspace.read',
    timeoutMs:20000,cachePolicy:{mode:'none'},concurrencyPolicy:{parallelSafe:false},
  },(context,input)=>execute(registry,context,input));
}
module.exports={register,compile,inputs};
