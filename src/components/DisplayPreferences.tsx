import { useState } from 'react';
import outputUi from '../../config/ui.output.json';
import { CANVAS_ACTIONS } from '../lib/uiPreferences';
import { useUiStore } from '../store/uiStore';
import VectorPluginCard from '../plugins/VectorPluginCard';
import SettingsTabs from './SettingsTabs';

function SidebarSettings() {
  const { preferences, updatePreferences, navigationWidth, setNavigationWidth, conversationWidth, setConversationWidth } = useUiStore();
  const [bar, setBar] = useState('icons');
  const sizing = bar === 'icons'
    ? { label:'主导航图标栏宽度', min:40, max:64, value:preferences.activityBarWidth, set:(width: number) => updatePreferences({activityBarWidth:width}) }
    : bar === 'projects'
      ? { label:'左侧栏宽度', min:180, max:400, value:navigationWidth, set:setNavigationWidth }
      : { label:'对话栏宽度', min:320, max:640, value:conversationWidth, set:setConversationWidth };
  const visibility = bar === 'projects' ? 'navigationOpen' : 'conversationOpen';
  return <>
    <label className="settings-row"><span>调整侧栏</span>
      <select aria-label="调整侧栏" value={bar} onChange={e => setBar(e.target.value)}>
        <option value="icons">导航栏</option><option value="projects">项目栏</option><option value="chat">对话栏</option>
      </select>
    </label>
    {bar !== 'icons' && <label className="settings-row"><span>显示{bar === 'projects' ? '项目栏' : '对话栏'}</span>
      <input type="checkbox" checked={preferences[visibility]} onChange={e => updatePreferences({[visibility]:e.target.checked})} />
    </label>}
    <label className="settings-row"><span>宽度</span>
      <input aria-label={sizing.label} type="range" min={sizing.min} max={sizing.max} value={sizing.value} onChange={e => sizing.set(Number(e.target.value))} />
      <output>{sizing.value} px</output>
    </label>
    <label className="settings-row"><span>窄窗口自动收起侧栏</span>
      <input type="checkbox" checked={preferences.autoCollapseSidebars} onChange={e => updatePreferences({autoCollapseSidebars:e.target.checked})} />
    </label>
  </>;
}

function CanvasSettings() {
  const { preferences, updatePreferences } = useUiStore();
  const [part, setPart] = useState('display');
  return <>
    <label className="settings-row"><span>调整画布</span>
      <select aria-label="调整画布" value={part} onChange={e => setPart(e.target.value)}>
        <option value="display">显示</option><option value="actions">工具栏</option><option value="vector">矢量编辑器</option>
      </select>
    </label>
    {part === 'display' && ([
      ['autoExecutionCanvas','空闲时显示本轮执行'], ['showShortcuts','显示快捷键提示'], ['hideDisabledActions','隐藏不可用操作'],
    ] as const).map(([key, label]) => <label className="settings-row" key={key}><span>{label}</span>
      <input type="checkbox" checked={preferences[key]} onChange={e => updatePreferences({[key]:e.target.checked})} />
    </label>)}
    {part === 'actions' && <fieldset className="settings-menu-actions">
      <legend>显示的操作</legend>
      {CANVAS_ACTIONS.map(action => <label key={action.id}>
        <input type="checkbox" checked={preferences.visibleActions.includes(action.id)}
          onChange={e => updatePreferences({visibleActions:e.target.checked
            ? [...preferences.visibleActions,action.id] : preferences.visibleActions.filter(id => id !== action.id)})} />
        {action.label}
      </label>)}
    </fieldset>}
    {part === 'vector' && <VectorPluginCard />}
  </>;
}

export default function DisplayPreferences({ layout }: { layout: boolean }) {
  const { preferences, updatePreferences, resetPreferences } = useUiStore();
  const [part, setPart] = useState(layout ? '侧栏' : '常用');
  const speed = outputUi.charactersPerSecond;
  return <>
    <SettingsTabs label="偏好分类" items={['常用','侧栏','画布']} value={part} onChange={setPart} />
    <div hidden={part !== '常用'}>
      <label className="settings-row"><span>默认工作台</span>
        <select aria-label="工作台页面" value={preferences.workbenchView}
          onChange={e => updatePreferences({workbenchView:e.target.value === 'overview' ? 'overview' : 'conversation'})}>
          <option value="overview">项目目标</option><option value="conversation">对话</option>
        </select>
      </label>
      {preferences.autoSaveEnabled && <label className="settings-row settings-delay"><span>自动保存间隔</span>
        <input aria-label="自动保存延迟" type="range" min="500" max="5000" step="100" value={preferences.autoSaveDelayMs}
          onChange={e => updatePreferences({autoSaveDelayMs:Number(e.target.value)})} />
        <output>{(preferences.autoSaveDelayMs / 1000).toFixed(1)} 秒</output>
      </label>}
      <div className="settings-row">
        <span>逐字显示回复</span>
        {preferences.typewriterEnabled && <>
          <input aria-label="回复显示速度" type="range" min={speed.min} max={speed.max} step="10" value={preferences.typewriterCharsPerSecond}
            onChange={e => updatePreferences({typewriterCharsPerSecond:Number(e.target.value)})} />
          <output>{preferences.typewriterCharsPerSecond} 字/秒</output>
        </>}
        <input aria-label="逐字显示 Agent 回复" type="checkbox" checked={preferences.typewriterEnabled}
          onChange={e => updatePreferences({typewriterEnabled:e.target.checked})} />
      </div>
    </div>
    <div hidden={part !== '侧栏'}><SidebarSettings /></div>
    <div hidden={part !== '画布'}><CanvasSettings /></div>
    <div className="settings-reset">
      <button onClick={() => { if (window.confirm('恢复默认界面偏好？此操作会重置自动保存、回复显示和画布设置。')) resetPreferences(); }}>恢复默认偏好</button>
    </div>
  </>;
}
