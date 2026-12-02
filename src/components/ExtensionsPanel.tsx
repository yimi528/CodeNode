import { useEffect, useMemo, useState } from 'react';
import { useProjectStore } from '../store/projectStore';
import './ProjectTools.css';
import MarketIcon from './MarketIcon';
import { openProject } from '../lib/projectActions';
import PluginMarketplace from './PluginMarketplace';
import { useUiStore } from '../store/uiStore';
import GithubSkillInstall from './GithubSkillInstall';
import ExtensionConnectForm from './ExtensionConnectForm';
import viewConfig from '../../config/ui.extensions.json';

const categoriesByKind = new Map(viewConfig.categories.flatMap(category =>
  category.kinds.map(kind => [kind.toLowerCase(), category] as const)));
function categoryOf(item: ProjectExtensionDto) {
  return categoriesByKind.get(item.kind.toLowerCase());
}
function summaryOf(text: string): string {
  const first = text.split(/[。；\n]/)[0].trim();
  return first.length > viewConfig.summaryLength ? first.slice(0,viewConfig.summaryLength) + '…' : first;
}
const displayNames = new Map(Object.entries(viewConfig.displayNames));
const summaries = new Map(Object.entries(viewConfig.summaries));
const toolIcons = new Map(Object.entries({
  get_workbench_model: 'grid', workbench_edit: 'pen', project_overview: 'folder', file_ops: 'file',
  list_files: 'folder', search_files: 'search', symbol_nav: 'branch', terminal: 'terminal',
  ask_user: 'message', web: 'globe', retrieve_context: 'search', memory: 'history',
  update_plan: 'check', read_skill: 'book', worktree: 'branch',
} as const));
export default function ExtensionsPanel({view='all',selectedName='',onItemsChange}:{view?:'all'|'plugins'|'skills'|'market';selectedName?:string;onItemsChange?:(items:ProjectExtensionDto[])=>void}) {
  const root = useProjectStore(state => state.root);
  const skills = view === 'skills';
  const [items,setItems] = useState<ProjectExtensionDto[]>([]);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [revision,setRevision] = useState(0);
  const [query,setQuery] = useState('');
  const [connecting,setConnecting]=useState(false);
  const [notice,setNotice]=useState('');
  useEffect(()=>{setConnecting(false);setNotice('');setQuery('')},[root,view]);
  useEffect(()=>{onItemsChange?.(items)},[items,onItemsChange]);
  useEffect(()=>{setQuery(view === 'skills' ? '' : selectedName)},[selectedName,view]);
  useEffect(() => {
    let alive = true;
    setLoading(true);setError('');setItems([]);
    const load = async () => {
      try {
        if (!window.codenode?.listExtensions) throw new Error('当前环境无法读取项目扩展');
        const result = await window.codenode.listExtensions(root);
        if (!result.ok) throw new Error(result.error || '读取扩展失败');
        if (alive) setItems(result.extensions || []);
      } catch (error) { if (alive) setError(error instanceof Error ? error.message : String(error)); }
      finally { if (alive) setLoading(false); }
    };
    void load(); return () => { alive = false; };
  }, [root,revision]);
  const catalogItems=useMemo(()=>items.filter(item=>view==='skills'?categoryOf(item)?.id==='skill':view==='plugins'?categoryOf(item)?.id!=='skill':true),[items,view]);
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return catalogItems;
    return catalogItems.filter(item => [
      item.name, item.description, item.kind, categoryOf(item)?.label, item.source,
      displayNames.get(item.name), summaries.get(item.name),
    ].some(value => value?.toLowerCase().includes(term)));
  }, [catalogItems, query]);
  if (view === 'market') return <PluginMarketplace key={root} root={root} items={items} loading={loading} error={error}
    refresh={() => setRevision(value => value + 1)} manage={() => useUiStore.getState().setPluginView('project')}/>;
  return <section className={skills ? 'extensions-panel skills-panel' : 'extensions-panel project-tools'} aria-label={skills ? '技能' : '插件与工具'}>
    {skills ? <>
      <header className="extensions-heading"><h2>技能</h2></header>
      {root ? <GithubSkillInstall root={root} onInstalled={() => setRevision(value => value + 1)}/> :
        <button className="skill-primary" type="button" onClick={() => void openProject().catch(cause => setNotice(cause instanceof Error ? cause.message : '打开项目失败'))}>
          <MarketIcon name="folder"/>打开项目
        </button>}
    </> :
    <header className="extensions-heading">
      <span className="project-tools-mark"><MarketIcon name="tools"/></span>
      <div><h2>项目工具</h2><p>查看 Agent 的内置工具，或为当前项目接入外部工具。</p></div>
      {!connecting && <div className="project-tools-search">
        <label className="extensions-search"><MarketIcon name="search"/>
          <input type="search" aria-label="搜索扩展与工具" placeholder="搜索工具" value={query} onChange={event => setQuery(event.target.value)}/>
        </label>
        <button type="button" className="extensions-refresh" title="刷新插件与工具" aria-label="刷新插件与工具"
          disabled={loading} onClick={() => setRevision(value => value + 1)}><MarketIcon name="retry"/></button>
        <button type="button" className="extensions-add" disabled={!root}
        title={root ? undefined : '打开项目后即可添加工具'} onClick={() => {
          setConnecting(true); setNotice('');
        }}><MarketIcon name="plus"/>添加工具</button>
      </div>}
    </header>}
    {notice && <p className="extensions-notice" role="status">{notice}</p>}
    {!skills && connecting && root ? <ExtensionConnectForm root={root} onCancel={()=>setConnecting(false)} onSaved={message=>{setConnecting(false);setNotice(message);setQuery('');setRevision(value=>value+1)}}/> : <>
    {skills && filtered.length > 0 && <div className="skills-list-heading"><h3>已安装</h3><span>{filtered.length}</span></div>}
    {!skills && (loading || !!query.trim()) && <div className="extensions-result-count" aria-live="polite">{loading ? '正在读取…' : error ? '读取失败' : '共 ' + filtered.length + ' 项'}</div>}
    {error ? <div className="extensions-empty" role="alert"><strong>无法读取扩展</strong><p>{error}</p><button type="button" onClick={() => setRevision(value => value+1)}>重试</button></div> : !loading && !filtered.length ?
      skills ? null :
      <div className="extensions-empty"><strong>{query.trim() ? '没有匹配的工具或扩展' : '当前项目还没有登记工具或扩展'}</strong><p>{query.trim() ? '试试工具名称、类型或用途。' : '接入后会显示在这里。'}</p>{query.trim() && <button type="button" onClick={() => setQuery('')}>查看全部</button>}</div> :
      <div className="extensions-catalog">{[{id:'installed',title:'已接入',groupItems:filtered.filter(item=>categoryOf(item)?.id!=='builtin')},{id:'builtin',title:'内置工具',groupItems:filtered.filter(item=>categoryOf(item)?.id==='builtin')}].map(({id,title,groupItems})=> {
        if(!groupItems.length)return null;
        const grid=<div className="extensions-list extensions-grid">{groupItems.map(item => <details className="extension-entry" open={item.name===selectedName||undefined} key={item.kind+'-'+item.source+'-'+item.name}>
        <summary>
          <span className="extension-item-icon" data-icon={toolIcons.get(item.name)} aria-hidden="true">
            <MarketIcon name={skills ? 'skills' : toolIcons.get(item.name) || 'tools'}/>
          </span>
          <span className="extension-item-copy"><strong>{displayNames.get(item.name) || item.name}</strong>
            <span className="extension-summary">{summaries.get(item.name) || summaryOf(item.description || '暂无用途说明')}</span>
          </span>
          {(id !== 'builtin' || item.enabled === false) && <span className="extension-item-meta">
            <span className="extension-kind">{categoryOf(item)?.label || item.kind}</span><span className="extension-state">{item.enabled === false ? '已停用' : '已登记'}</span>
          </span>}
          <span className="extension-chevron" aria-hidden="true"><MarketIcon name="chevron"/></span>
        </summary>
        <div className="extension-detail"><h3>用途与说明</h3><code className="extension-tool-id">{item.name}</code><p>{item.description || '暂无说明'}</p><dl><div><dt>来源</dt><dd>{item.source || '未提供'}</dd></div>{item.contract && <><div><dt>文件权限</dt><dd>{item.contract.readOnly ? '只读' : '可写'}</dd></div><div><dt>输出格式</dt><dd>{item.contract.outputSchema ? '已声明输出契约' : '未声明输出契约'}</dd></div>{item.contract.timeoutMs != null && <div><dt>超时时间</dt><dd>{item.contract.timeoutMs === 0 ? '未设置限制' : item.contract.timeoutMs + ' ms'}</dd></div>}</>}</dl></div>
      </details>)}</div>;
        return <section className={id === 'builtin' ? 'extensions-builtin-group' : 'extensions-installed'} key={id}>
          {!skills && <h3>{title}<span>{groupItems.length}</span></h3>}{grid}
        </section>;
      })}</div>}
    </> }
  </section>;
}
