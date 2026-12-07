import { currentConversation, currentChatSession } from '../lib/conversationThreads';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import backendConfig from '../../config/agent.backends.json';
import uiDefaults from '../../config/ui.defaults.json';
import type { AgentBackendSettings } from '../types';
import { useProjectStore } from '../store/projectStore';
import { useSessionStore } from '../store/sessionStore';
import { useUiStore } from '../store/uiStore';
import { useBackendSwitchStore } from '../store/backendSwitchStore';
import { useSending } from '../lib/useSending';

import { agentLabel } from '../lib/agentLabel';

type Backend = AgentBackendSettings['backend'];
const labels = backendConfig.labels as Record<Backend, string>;
export default function AgentSwitcher() {
  const root = useProjectStore(s => s.root);
  const sessionId = useSessionStore(currentChatSession);
  const conversationId=useSessionStore(currentConversation);
  const streaming = useSessionStore(s => s.streaming);
  const sending = useSending();
  const switching = useBackendSwitchStore(s => s.switching);
  const theme = useUiStore(s => s.theme);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Backend>('builtin');
  const [target, setTarget] = useState<Backend>('builtin');
  const [profiles, setProfiles] = useState<Partial<Record<Backend, AgentBackendSettings>>>({});
  const [availability,setAvailability]=useState<Partial<Record<Backend,{installed:boolean;reason?:string}>>>({});
  const [error, setError] = useState('');
  const [position, setPosition] = useState({left:0,top:0});
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const busy = streaming || sending || switching;
  useEffect(() => {
    let alive = true;
    setOpen(false); setLoading(true); setError('');
    const refresh = () => void window.codenode?.agentConfig(root, sessionId,conversationId).then(result => {
      if (!alive) return;
      const current = result.backend?.sessionSettings || result.backend?.settings;
      setSelected(current?.backend || 'builtin'); setTarget(current?.backend || 'builtin');
      setAvailability(result.backend?.availability||{});
      setProfiles({...result.backend?.profiles,...(current?{[current.backend]:current}:{})});
    }).catch(() => { if(alive)setError('读取 Agent 配置失败，请在设置中检查连接。'); }).finally(() => {if(alive)setLoading(false);});
    refresh(); window.addEventListener('codenode-backend-settings',refresh);
    return () => {alive=false;window.removeEventListener('codenode-backend-settings',refresh);};
  }, [root,sessionId,conversationId]);
  useEffect(() => {if(busy)setOpen(false);},[busy]);
  useLayoutEffect(() => {
    if(!open)return;
    const place=()=>{const r=trigger.current?.getBoundingClientRect();if(r)setPosition({left:Math.max(8,Math.min(r.right-218,innerWidth-226)),top:r.bottom+8});};
    place();window.addEventListener('resize',place);return()=>window.removeEventListener('resize',place);
  },[open]);
  useEffect(() => {
    if(!open)return;
    const dismiss=(event:Event)=>{
      if(event instanceof KeyboardEvent){if(event.key==='Escape'){setOpen(false);trigger.current?.focus();}return;}
      const node=event.target as HTMLElement | null;if(!menu.current?.contains(node)&&!trigger.current?.contains(node))setOpen(false);
    };
    document.addEventListener('pointerdown',dismiss);document.addEventListener('keydown',dismiss);
    return()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',dismiss);};
  },[open]);
  const configured = availability[target]?.installed!==false && (target !== 'acp' || !!profiles.acp?.executable);
  const apply = async () => {
    const api=window.codenode;
    if(!api||busy||loading||target===selected||!configured)return;
    if(useProjectStore.getState().root!==root)return;
    useBackendSwitchStore.setState({switching:true});setError('');
    try {
      const next=profiles[target]||{...backendConfig.defaults,backend:target,executable:(backendConfig.commands as Record<Backend,string>)[target],args:(backendConfig.defaultArgs as Partial<Record<Backend,string[]>>)[target]||[]};
      const result=await api.backendSave(root,root?'project':'machine',next as AgentBackendSettings,root?{conversationId}:undefined);
      if(!result.ok)throw new Error(result.error||'切换失败');
      if(useProjectStore.getState().root!==root)return;
      setSelected(target);setOpen(false);window.dispatchEvent(new Event('codenode-backend-settings'));
      useUiStore.getState().setToast(`已切换到 ${labels[target]}，下条消息生效`);
    } catch(e) {setOpen(true);setError(e instanceof Error?e.message:String(e));}
    finally{useBackendSwitchStore.setState({switching:false});}
  };
  return <div className="agent-switcher">
    <button ref={trigger} className="agent-switch-trigger" aria-label="选择 Agent" aria-haspopup="dialog" aria-expanded={open} disabled={busy||loading} title={busy?'任务运行或切换期间不能更换 Agent':'选择执行任务的 Agent'} onClick={()=>{setTarget(selected);setError('');setOpen(!open);}}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M11 7l2-3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        <circle cx="13.5" cy="3.5" r="1.5" fill="currentColor" />
        <rect x="2.75" y="7.25" width="18.5" height="13" rx="5" stroke="currentColor" strokeWidth="1.7" />
        <path fill="currentColor" fillRule="evenodd" d="M9 10h6a3.75 3.75 0 0 1 0 7.5H9a3.75 3.75 0 0 1 0-7.5Zm0 2.25a.85.85 0 0 0-.85.85v1.3a.85.85 0 0 0 1.7 0v-1.3a.85.85 0 0 0-.85-.85Zm6 0a.85.85 0 0 0-.85.85v1.3a.85.85 0 0 0 1.7 0v-1.3a.85.85 0 0 0-.85-.85Z" />
      </svg>
      <span className="agent-switch-caption">Chat</span>
      <span className="agent-switch-name">{agentLabel(selected)}</span>
      <span aria-hidden="true">⌄</span>
    </button>
    {error&&!open&&<span className="agent-switch-error" role="status">{error}</span>}
    {open&&createPortal(<div className={`glass-theme theme-${theme} agent-switch-layer`}><div ref={menu} className="agent-switch-menu" role="dialog" aria-label="切换 Agent" style={{...position,maxHeight:`min(${uiDefaults.agentMenuMaxHeight}px, calc(100vh - ${position.top+12}px))`}}>

      <div className="agent-switch-list" role="radiogroup" aria-label="可用 Agent" onKeyDown={event=>{
          if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
          event.preventDefault();const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
          const at=buttons.indexOf(document.activeElement as HTMLButtonElement),index=event.key==='Home'?0:event.key==='End'?buttons.length-1:(at+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
          setTarget(buttons[index]?.dataset.backend as Backend);buttons[index]?.focus();
        }}>
        {backendConfig.backends.map(name=>{const backend=name as Backend,unavailable=availability[backend]?.installed===false;return <button key={backend} data-backend={backend} role="radio" aria-checked={selected===backend} disabled={unavailable} title={availability[backend]?.reason} className={target===backend&&target!==selected?'is-selected':''} onClick={()=>setTarget(backend)}><span>{agentLabel(backend)}{unavailable&&<span className="agent-unavailable"> · {availability[backend]?.reason || '未找到启动命令'}</span>}</span><span aria-hidden="true">{selected===backend?'✓':''}</span></button>;})}
      </div>
      {target!==selected&&<div className="agent-switch-confirm">
        <p>{!configured?'请先在高级设置中填写 ACP 命令和参数。':'保留当前对话和草稿，下条消息由新 Agent 接手。'}</p>
        {error&&<p role="status">{error}</p>}
        <button className="agent-switch-apply" disabled={target===selected||busy||!configured} onClick={()=>void apply()}>确认切换</button>
      </div>}
    </div></div>,document.body)}
  </div>;
}
