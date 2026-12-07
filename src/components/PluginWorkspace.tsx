import { useState, type CSSProperties } from 'react';
import { useUiStore } from '../store/uiStore';
import { useProjectStore } from '../store/projectStore';
import MarketIcon from './MarketIcon';
import ExtensionsPanel from './ExtensionsPanel';
import './PluginWorkspace.css';
const navigationItems = [
  { view: 'plugins', icon: 'market', label: '插件市场' },
  { view: 'skills', icon: 'skills', label: '技能' },
  { view: 'project', icon: 'tools', label: '项目工具' },
] as const;

export default function PluginWorkspace() {
  const {navigationOpen,navigationWidth,pluginView,setPluginView}=useUiStore();
  const root = useProjectStore(state => state.root);
  const [items,setItems]=useState<ProjectExtensionDto[]>([]);
  const [selected,setSelected]=useState('');
  const installed=items.filter(item=>item.kind!=='内置工具');
  return <section className="plugin-workspace" aria-label="插件工作区">
    {navigationOpen&&<aside className="plugin-navigation" aria-label="自定义导航" style={{'--navigation-width':navigationWidth+'px'} as CSSProperties}>
      <h2>自定义</h2>
      <nav aria-label="自定义分类">
        {navigationItems.map(({view, icon, label}) => (
          <button key={view} aria-pressed={pluginView === view} onClick={() => {setSelected(''); setPluginView(view);}}>
            <MarketIcon name={icon}/>{label}
          </button>
        ))}
      </nav>
      {installed.length > 0 && (
        <nav className="plugin-installed-navigation" aria-label="项目扩展">
          {installed.map(item => {
            const isSkill = /^(skill|skills)$/i.test(item.kind);
            return (
              <button key={item.kind+'-'+item.name} aria-current={selected===item.name?'true':undefined} title={item.name}
                onClick={() => { setPluginView(isSkill ? 'skills' : 'project'); setSelected(item.name); }}>
                <MarketIcon name={isSkill ? 'skills' : 'tools'}/><span>{item.name}</span>
              </button>
            );
          })}
        </nav>
      )}
    </aside>}
    <main className="plugin-page" aria-label={pluginView==='skills'?'技能页面':'插件页面'}><div className="plugin-page-content"><ExtensionsPanel key={root} view={pluginView==='plugins'?'market':pluginView==='project'?'plugins':'skills'} selectedName={selected} onItemsChange={setItems}/></div></main>
  </section>;
}
