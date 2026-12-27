'use strict';
// Deterministic ACP peer with real stdio, permission, cancellation and persisted session effects.
const fs=require('fs'),path=require('path'),readline=require('readline');
const {execFile}=require('node:child_process');
const dir=path.join(process.cwd(),'.codenode');fs.mkdirSync(dir,{recursive:true});
const file=path.join(dir,'fixture-acp.json');let state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{sessionId:'acp-workflow',active:false};
const modes={currentModeId:'read-only',availableModes:[{id:'read-only',name:'Read only'},{id:'workspace-write',name:'Workspace write'},{id:'agent',name:'Auto review'}]};
let prompt=null,text='',loadedTools=null;
const send=m=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...m})+'\n');
const persist=()=>fs.writeFileSync(file,JSON.stringify(state));
const update=value=>send({method:'session/update',params:{sessionId:state.sessionId,update:value}});
// Desktop recovery retains workspace access, but cannot approve a new,
// opaque ACP escalation. Use the host-provided MCP relay for a reviewed edit.
async function reviewedEdit(server) {
 const relay=path.resolve(__dirname,'../../electron/backends/acpMcpRelay.cjs');
 if(!server || server.command!==process.execPath || server.args?.[0]!==relay || modes.currentModeId!=='workspace-write')
   throw Error('Missing project tool relay or workspace permission after session/load');
 const env=Object.fromEntries(server.env.map(({name,value})=>[name,value]));
 const request={jsonrpc:'2.0',id:1,method:'tools/call',params:{
   name:'write_file',arguments:{path:'math.cjs',content:'module.exports = (a,b) => a + b;\n',backup:false},
 }};
 const output=await new Promise((resolve,reject)=>{
   const child=execFile(process.execPath,[relay],{env:{...process.env,...env},encoding:'utf8',timeout:15000,windowsHide:true},
     (error,stdout)=>error?reject(error):resolve(stdout));
   child.stdin.on('error',reject);
   child.stdin.end(JSON.stringify(request)+'\n');
 });
 const reply=JSON.parse(output);
 if(reply.id!==1 || reply.result?.isError!==false) throw Error('Project write was not approved or failed');
}
readline.createInterface({input:process.stdin}).on('line',async line=>{
 const m=JSON.parse(line);
 // The per-run bearer capability must never enter the fixture transcript.
 fs.appendFileSync(path.join(dir,'fixture-rpc.jsonl'),JSON.stringify(m,(key,value)=>key==='mcpServers'?undefined:value)+'\n');
 const answer=result=>send({id:m.id,result});
 if(m.method==='initialize')answer({protocolVersion:1,agentInfo:{name:'fixture',version:'1'},agentCapabilities:{loadSession:true}});
 else if(m.method==='session/new'){state.active=false;persist();answer({sessionId:state.sessionId,modes});}
 else if(m.method==='session/load'){
  if(state.active)send({id:m.id,error:{code:-32000,message:'原执行仍在运行'}});
  else if(m.params.sessionId!==state.sessionId)send({id:m.id,error:{code:-32000,message:'会话标识不匹配'}});
  else {loadedTools=m.params.mcpServers?.find(s=>s.name==='codenode');answer({modes});}
 }
 else if(m.method==='session/set_mode'){modes.currentModeId=m.params.modeId;answer({});}
 else if(m.method==='session/prompt'){
  prompt=m.id;text=m.params.prompt.map(p=>p.text||'').join('');state.active=true;persist();
  if(text.includes('disconnect-test')){setTimeout(()=>process.exit(1),20);return;}
  if(text.includes('resume-reviewed-write')){
   try {
    await reviewedEdit(loadedTools);
    update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'修改完成'}});
    answer({stopReason:'end_turn'});
   } catch(error) { send({id:m.id,error:{code:-32603,message:error.message}}); }
   finally {state.active=false;persist();prompt=null;}
   return;
  }
  send({id:'permission-1',method:'session/request_permission',params:{sessionId:state.sessionId,title:text.includes('resume-edit')?'Edit math.cjs':'Run command',toolCall:{toolCallId:'tool-1',kind:text.includes('resume-edit')?'edit':'execute'},options:[{optionId:'allow',kind:'allow_once'},{optionId:'deny',kind:'reject_once'}]}});
 }else if(m.method==='session/cancel'){state.active=false;persist();if(prompt!=null)send({id:prompt,result:{stopReason:'cancelled'}});prompt=null;}
 else if(m.id==='permission-1'&&m.result){
  if(m.result.outcome?.optionId==='allow'){if(text.includes('resume-edit'))fs.writeFileSync('math.cjs','module.exports = (a,b) => a + b;\n');else fs.writeFileSync('denied.txt','unexpected');}
  update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:text.includes('resume-edit')?'修改完成':'操作已拒绝'}});
  update({sessionUpdate:'usage_update',inputTokens:10,outputTokens:3,total_tokens:13});
  if(!text.includes('interrupt-test')){state.active=false;persist();send({id:prompt,result:{stopReason:'end_turn'}});prompt=null;}
 }
});
