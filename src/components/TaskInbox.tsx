import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTaskInbox } from '../hooks/useTaskInbox';
import { useCodexInbox } from '../hooks/useCodexInbox';
import { duration, useInboxClock, useInboxReview } from '../hooks/useInboxReview';
import { managementStats } from '../lib/inboxHandoff';
import { mergeSources } from '../lib/codexInbox';
import { compareInboxRows, matches, type Filter, type InboxRow, type ProjectInbox } from '../lib/taskInbox';
import { parseInboxSnapshot, SNAPSHOT_BYTES } from '../lib/inboxSnapshot';
import { relativeTime } from '../lib/recentProjects';
import { useUiStore } from '../store/uiStore';
import { CanvasIcon, type CanvasIconName } from './CanvasIcons';
import InboxDetail, { categoryIcons } from './InboxDetail';
import './TaskInbox.css';

const filters: {id:Filter; label:string; icon:CanvasIconName}[] = [
  {id:'attention',label:'待我处理',icon:'inbox'}, {id:'running',label:'进行中',icon:'flow'},
  {id:'watch',label:'需留意',icon:'clock'}, {id:'all',label:'全部任务',icon:'list'},
  {id:'decision',label:'待决定',icon:'question'}, {id:'blocked',label:'受阻与异常',icon:'warning'},
  {id:'review',label:'待验收',icon:'circleCheck'},
];
const needsAttention = (id:Filter) => ['attention','decision','blocked','review'].includes(id);
const revision = (row: InboxRow) => JSON.stringify([row.key, row.updatedAt, row.label, row.run?.runId]);
const projectLabel = (source: ProjectInbox) => source.project.name +
  (source.project.root ? '' : source.project.source === 'codex' ? '（Codex）' : '（快照）');
const timeLabel = (ts: number) => new Date(ts).toLocaleTimeString('zh-CN', {hour:'2-digit',minute:'2-digit',hour12:false});

function Statistics({sources, review, visible, onClose}: {
  sources:ProjectInbox[]; review:ReturnType<typeof useInboxReview>; visible:boolean; onClose:()=>void;
}) {
  const clock = useInboxClock(visible);
  const stats = managementStats(sources,Date.now());
  return <dialog className="inbox-statistics" aria-label="工作统计" onClose={onClose}>
    <header><h2>工作统计</h2><button aria-label="关闭统计" onClick={event=>event.currentTarget.closest('dialog')?.close()}><CanvasIcon name="close"/></button></header>
    <dl>
      <dt>今日人工介入</dt><dd>{stats.today !== null ? stats.today + ' 次' : '暂无记录'}</dd>
      <dt>今日收件箱前台用时</dt><dd>{duration(clock.today)}</dd>
      <dt>回顾用时中位数</dt><dd>{review.median ? duration(review.median) : '暂无样本'}</dd>
      <dt>累计人工介入</dt><dd>{stats.interventions === null ? '暂无记录' : stats.interventions + ' 次'}</dd>
      <dt>等待超过 24 小时</dt><dd>{stats.overdue} 项</dd>
      <dt>证据有效的交付</dt><dd>{stats.deliveries ? stats.valid + ' / ' + stats.deliveries + ' 项' : '暂无交付'}</dd>
    </dl>
    <details>
      <summary>统计口径</summary>
      <p>按选中的项目统计，含已收起提醒。人工介入只计 CodeNode 已配对的答复、审批、决定和复核。历史记录缺失时可能少计。</p>
      <p>等待时长按记录估算，不含外部快照。交付包括已完成的 CodeNode 任务和有产物或验收的独立运行，证据有效表示当前版本与检查记录相符。</p>
      <p>前台用时按本机所有项目累计，离开窗口或 60 秒无操作后暂停。回顾用时从打开详情到点击“已理清上下文”，按最近 {review.count} 次计算，超过 30 分钟不计，最多保留 100 条。</p>
      <button onClick={() => { if (window.confirm('清除本机收件箱的前台与回顾用时？项目和运行记录不受影响。')) { review.clear(); clock.reset(); } }}>清除用时记录</button>
    </details>
  </dialog>;
}

function taskPreview(row:InboxRow) {
  if (row.category === 'decision' || row.label === '需重新核验' || row.category === 'watch') return row.reason;
  if (row.task?.summary) return row.task.summary;
  if (row.external) return row.external.outcome || row.reason;
  if (row.codex) {
    const turn = row.codex.evidence;
    if (turn?.files.length) return turn.files.slice(0,2).join('、');
    if (row.category !== 'normal') return row.reason;
    if (turn?.commands) return '最近执行了 ' + turn.commands + ' 条命令';
    return 'Codex 会话';
  }
  if (row.run && row.category === 'review' && !row.goal && row.run.acceptance?.current !== 'changed') {
    if (row.run.verification?.status === 'passed' && row.run.acceptance?.status !== 'passed') return '代码校验已通过，等待核对交付内容';
  }
  return row.task?.waitCondition?.description || (row.task && row.goal?.title) || row.reason;
}

export default function TaskInbox({hidden}: {hidden:boolean}) {
  const navigation = useUiStore(s => s.navigationOpen);
  const covered = useUiStore(s => s.settingsOpen || s.tutorialOpen || s.modelManagerOpen);
  const {sources, loading, updated, refresh} = useTaskInbox(hidden);
  const codex = useCodexInbox(hidden);
  const [codexOnly,setCodexOnly] = useState(false);
  const [external, setExternal] = useState<ProjectInbox[]>([]);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('attention');
  const [project, setProject] = useState('');
  const [search, setSearch] = useState('');
  const [searching,setSearching] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const statsTrigger = useRef<HTMLButtonElement | null>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const [selected, select] = useState('');
  const [read, setRead] = useState(new Set<string>());
  const [compact, setCompact] = useState(() => window.innerWidth <= 800);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const selectedButton = useRef<HTMLButtonElement | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const importId = useRef(0);
  useEffect(() => {
    const view = matchMedia('(max-width: 800px)');
    const change = () => setCompact(view.matches);
    view.addEventListener('change', change);
    return () => view.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    if (hidden) {
      menu.current?.hidePopover();
      panel.current?.querySelector<HTMLDialogElement>('dialog[open]')?.close();
      return;
    }
    const keyboard = (e:KeyboardEvent) => {
      if (document.querySelector('dialog[open], :popover-open, .tool-dialog, .global-settings, .mm-dialog') || e.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        showSearch();
      }
      if (e.key === 'Escape') {
        if (selected) {
          select('');
          requestAnimationFrame(() => selectedButton.current?.focus({preventScroll:true}));
        }
        else if (searching) clearSearch();
        else useUiStore.getState().setAppPage('workbench');
      }
    };
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [hidden, selected, compact, searching]);

  const allSources = useMemo(() => codexOnly && codex.enabled ? codex.projects :
    [...mergeSources(sources,codex.projects), ...external], [sources,external,codex.projects,codexOnly,codex.enabled]);
  const scoped = allSources.find(s => s.project.key === project);
  const scope = scoped ? [scoped] : allSources;
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const inSearch = (row:InboxRow) => {
    if (!words.length) return true;
    const content = [row.project.name, row.title, row.task?.owner, row.task?.summary, row.goal?.title,
      row.codex && 'Codex',row.codex?.evidence?.files.join(' '),
      row.label, row.reason, row.run?.runId, row.run?.backend, row.run?.activity?.path, row.run?.files.map(f=>f.path).join(' '),
      row.external?.outcome, row.external?.evidence.join(' ')].join(' ').toLowerCase();
    return words.every(word => content.includes(word));
  };
  const rows = scope.flatMap(s => s.rows).filter(inSearch);
  const visible = (row: InboxRow, kind: Filter) => matches(row, kind) && (kind === 'all' || !read.has(revision(row)));
  const now = Date.now();
  const filtered = rows.filter(row => visible(row, filter)).sort((a,b) => compareInboxRows(a,b,now));
  const current = filtered.find(row => row.key === selected);
  const active = current && !hidden ? revision(current) : undefined;
  useLayoutEffect(() => {
    if (hidden || !current) return;
    preview.current?.scrollTo(0,0);
    if (compact) preview.current?.querySelector<HTMLButtonElement>('.inbox-back')?.focus({preventScroll:true});
  }, [current?.key, compact, hidden]);
  const review = useInboxReview(active && current && !covered ? JSON.stringify([
    current.key,current.run?.runId,current.decision?.id,current.codex?.evidence?.startedAt,current.category,
  ]) : undefined);
  const heading = filters.find(entry => entry.id === filter)!.label;
  const warnings = scope.flatMap(s => s.issues.map(issue => s.project.name + ' · ' + issue));
  if (codex.result?.ok && (!scoped || scope.some(s=>s.rows.some(row=>row.codex)))) {
    if (codex.result.limited) warnings.push('Codex 只显示最近 100 条会话。');
    if (codex.result.missing) warnings.push(codex.result.missing + ' 条 Codex 会话缺少轮次记录。');
  }
  const choose = (kind:Filter, scope = project) => {
    setFilter(kind); setProject(scope); select('');
    list.current?.scrollTo(0,0);
  };
  const reset = () => { setSearching(false); setSearch(''); setCodexOnly(false); choose('all', ''); };
  const replaceSnapshot = (data: ProjectInbox[]) => {
    // A replacement can reuse an export timestamp, project and row number.
    // Acknowledgements from the old file must not hide a different question.
    const old = new Set(external.flatMap(s => s.rows.map(revision)));
    setRead(previous => new Set([...previous].filter(key => !old.has(key))));
    setExternal(data);
    setError('');
  };
  const importFile = async (file?: File) => {
    if (!file) return;
    const ticket = ++importId.current;
    try {
      if (file.size > SNAPSHOT_BYTES) throw Error('快照不能超过 512 KB。');
      const data = parseInboxSnapshot(await file.text());
      if (ticket !== importId.current) return;
      replaceSnapshot(data); reset();
    } catch (cause) {
      if (ticket === importId.current) setError(cause instanceof Error ? cause.message : '无法读取所选快照。');
    }
  };
  const back = () => {
    select('');
    requestAnimationFrame(() => selectedButton.current?.focus({preventScroll:true}));
  };
  const projectCounts = (source: ProjectInbox) => source.rows.filter(r => visible(r,filter) && inSearch(r)).length;
  const counts = filters.map(f => ({...f, count:rows.filter(r => visible(r,f.id)).length}));
  const attention = needsAttention(filter);
  const expanded = !!current;
  const busy = loading || codex.loading;
  const menuClose = () => menu.current?.hidePopover();
  const showStats = (event:React.MouseEvent<HTMLButtonElement>) => {
    statsTrigger.current = menu.current?.contains(event.currentTarget) ? menuButton.current : event.currentTarget;
    menuClose();
    panel.current?.querySelector<HTMLDialogElement>('.inbox-statistics')?.showModal();
  };
  const showSearch = () => {
    setSearching(true);
    if (compact) select('');
    requestAnimationFrame(()=>input.current?.focus());
  };
  const clearSearch = () => {
    setSearch(''); setSearching(false);
    requestAnimationFrame(()=>searchButton.current?.focus());
  };
  const selection = current ? filtered.indexOf(current) : -1;
  const jump = (index:number) => {
    if (!filtered[index]) return;
    const target = list.current?.querySelectorAll<HTMLButtonElement>('.inbox-row')[index];
    if (!target) return;
    selectedButton.current = target;
    select(filtered[index].key);
    if (!compact) target.scrollIntoView({block:'nearest'});
  };

  return <section ref={panel} className="task-inbox" aria-label="跨项目任务收件箱" hidden={hidden} inert={hidden}
    data-navigation={navigation} data-expanded={expanded}>
    <aside className="inbox-sidebar" hidden={!navigation}>
      <h1>收件箱</h1>
      <nav aria-label="任务视图">
        {counts.slice(0,4).map(item => <button key={item.id}
          aria-pressed={item.id === 'attention' ? attention : filter === item.id} data-filter={item.id}
          onClick={() => choose(item.id)}>
          <CanvasIcon name={item.icon}/><span>{item.label}</span>{item.count > 0 && <b>{item.count}</b>}
        </button>)}
      </nav>
      {!!allSources.length && <>
        <div className="inbox-project-heading">项目</div>
        <nav className="inbox-projects" aria-label="按项目筛选">
          <button aria-pressed={!scoped} onClick={() => choose(filter,'')}>
            <CanvasIcon name="arrange"/><span>所有项目</span>
          </button>
          {allSources.map(source => {
            const count = projectCounts(source);
            return <button key={source.project.key} aria-pressed={source === scoped}
              title={source.project.root || projectLabel(source)} onClick={() => choose(filter,source.project.key)}>
              <CanvasIcon name={source.issues.length ? 'warning' : 'folder'}/>
              <span>{source.project.name}</span>
              {count > 0 && <b>{count}</b>}
            </button>;
          })}
        </nav>
      </>}
      <button className="inbox-stats-trigger" onClick={showStats}><CanvasIcon name="chart"/>工作统计</button>
    </aside>

    <main className="inbox-main" aria-label="任务清单">
      <div className="inbox-head">
        <header className="inbox-toolbar">
          <h2 hidden={searching} title={scoped?.project.name}>{scoped?.project.name || (attention ? '待我处理' : heading)}</h2>
          <label className="inbox-view-picker" hidden={searching}>
            <select aria-label="筛选状态" value={attention ? 'attention' : filter} onChange={e=>choose(e.target.value as Filter)}>
              {counts.slice(0,4).map(f=><option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
            <CanvasIcon name="chevron"/>
          </label>
          <label className="inbox-search" hidden={!searching}>
            <CanvasIcon name="search"/>
            <input type="search" ref={input} placeholder="搜索任务、项目或文件" aria-label="搜索收件箱"
              value={search} onChange={event=>{ setSearch(event.target.value); select(''); list.current?.scrollTo(0,0); }}/>
            <button aria-label="退出搜索" title="退出搜索 (Esc)" onClick={clearSearch}><CanvasIcon name="close"/></button>
          </label>
          <div className="inbox-tools">
            <div className="inbox-codex" hidden={searching}>
              {codex.enabled ?
                <button aria-pressed={codexOnly} onClick={()=>{setCodexOnly(!codexOnly);setSearch('');choose('all','');}}
                  title={codexOnly ? '显示所有来源' : '仅显示本机 Codex 会话'}>
                  <span className="inbox-presence" data-ok={codex.result?.ok}/>Codex
                  {codexOnly && <CanvasIcon name="close"/>}
                </button> :
                <button onClick={()=>{codex.toggle(true); setSearch('');choose('all','');}}
                  title="只读同步当前账号的会话标题、状态与活动证据，可随时断开" aria-label="连接本机 Codex">
                  <CanvasIcon name="links"/>连接 Codex
                </button>}
            </div>
            <button hidden={searching} ref={searchButton} onClick={showSearch} aria-label="搜索任务" title="搜索任务 (⌘F)"><CanvasIcon name="search"/></button>
            <button onClick={()=>{refresh(); if (codex.enabled) codex.refresh();}} disabled={busy}
              aria-label="刷新收件箱" title={busy ? '正在更新' : updated ? '刷新 · 上次更新于 ' + timeLabel(updated) : '刷新'}>
              <CanvasIcon name="refresh"/>
            </button>
            <button ref={menuButton} className="inbox-more" aria-label="更多操作" title="更多操作" popoverTarget="inbox-options"><CanvasIcon name="more"/></button>
            <input hidden ref={picker} type="file" accept=".json,application/json" aria-label="外部任务快照" onChange={event=>{
              void importFile(event.currentTarget.files?.[0]);event.currentTarget.value='';
            }}/>
            <div className="inbox-options" id="inbox-options" ref={menu} popover="auto" aria-label="收件箱操作">
              <button onClick={()=>{menuClose();picker.current?.click();}}><CanvasIcon name="import"/>导入快照</button>
              <button onClick={showStats}><CanvasIcon name="chart"/>工作统计</button>
              {codex.enabled && <button onClick={()=>{menuClose();codex.toggle(false);setCodexOnly(false);choose(filter,'');}}><CanvasIcon name="links"/>断开 Codex</button>}
              <small>{updated ? '更新于 ' + timeLabel(updated) : '正在读取项目'}</small>
              {codex.result?.ok && <small>Codex · {codex.result.rows.length} 条会话 · {timeLabel(codex.result.updatedAt)}</small>}
            </div>
          </div>
        </header>
        <div className="inbox-filter-line">
          {attention && <nav className="inbox-tabs" aria-label="待处理类型">
            {counts.filter(f=>needsAttention(f.id)).map(f=>
              <button key={f.id} data-filter={f.id === 'attention' ? 'pending' : f.id}
                aria-pressed={filter===f.id} onClick={()=>choose(f.id)}>
                {f.id === 'attention' ? '全部' : f.id === 'blocked' ? '受阻' : f.label}
                {f.count>0 && <span>{f.count}</span>}
              </button>)}
          </nav>}
          {!!allSources.length && <label className="inbox-project-picker">
            <select aria-label="筛选项目" value={scoped?.project.key || ''} onChange={e=>choose(filter,e.target.value)}>
              <option value="">所有项目</option>
              {allSources.map(s=><option key={s.project.key} value={s.project.key}>{projectLabel(s)}</option>)}
            </select>
            <CanvasIcon name="chevron"/>
          </label>}
        </div>
        {codex.result && !codex.result.ok && <p className="inbox-connection-error" role="alert">{codex.result.error}</p>}
        {!!external.length && <div className="inbox-banner">
          <span>{external.reduce((n,s)=>n+s.rows.length,0)} 项快照 · 仅本窗口</span>
          <button onClick={()=>{++importId.current;replaceSnapshot([]);setError('');choose(filter,'');}}>移除快照</button>
        </div>}
        {error && <div className="inbox-banner" role="alert">{error}<button onClick={()=>setError('')}>关闭</button></div>}
        {!!warnings.length && <details className="inbox-warnings">
          <summary><CanvasIcon name="warning"/>部分记录不完整（{warnings.length}）</summary>
          {warnings.map((warning,index)=><p key={index}>{warning}</p>)}
        </details>}
      </div>
      <div className="inbox-list" aria-label="任务列表" ref={list}>
        {filtered.map((row,index)=><button key={row.key} className="inbox-row" data-category={row.category}
          aria-current={current===row ? 'true' : undefined} aria-expanded={current===row}
          onClick={event=>{selectedButton.current=event.currentTarget;select(current===row?'':row.key);}}
          onKeyDown={e=>{
            if (!['ArrowUp','ArrowDown'].includes(e.key)) return;
            e.preventDefault();
            const delta=e.key==='ArrowDown'?1:-1;
            const next=delta===1?e.currentTarget.nextElementSibling:e.currentTarget.previousElementSibling;
            if(next instanceof HTMLButtonElement) {next.focus();if(!compact) jump(index+delta);}
          }}>
          <span className="inbox-subject">
            <span className="inbox-title"><b>{row.title}</b>
              {row.task?.priority === 'urgent' && <em title="紧急优先级">紧急</em>}
              {!!row.downstream && <em>影响 {row.downstream} 项</em>}
            </span>
            <span className="inbox-hint">{taskPreview(row)}</span>
          </span>
          <span className="inbox-project" title={row.project.name}>{row.project.name}
            {(row.external || row.codex) && <small>{row.external?'快照':'Codex'}</small>}
          </span>
          <span className="inbox-state">
            <CanvasIcon name={categoryIcons[row.category]}/>{read.has(revision(row)) ? '已收起' : row.label}
          </span>
          <time title={dateTime(row.updatedAt)}>{relativeTime(row.updatedAt)}</time>
        </button>)}
        {!filtered.length && <div className="inbox-empty" role="status">
          <CanvasIcon name={search ? 'search' : 'inbox'}/>
          <h3>{busy ? '正在读取项目…' : search ? '没有匹配的任务' : warnings.length ? '可读记录中暂无匹配项' :
            filter === 'attention' ? '暂无待处理事项' : '这里还没有任务'}</h3>
          {!busy && (scoped || search || allSources.some(s=>s.rows.length)) && <button onClick={reset}>查看全部任务</button>}
          {!busy && !search && !allSources.some(s=>s.rows.length) && <p>
            {codexOnly ? '当前账号没有可见的本机会话。' : '打开项目、连接 Codex，或从更多操作导入外部快照。'}</p>}
        </div>}
      </div>
    </main>
    {current && active && <div className="inbox-preview" ref={preview}>
      <InboxDetail key={current.key} row={current} back={back} confirm={review.confirm} navigate={delta=>jump(selection+delta)}
        first={selection===0} last={selection===filtered.length-1} notice={review.notice} read={read.has(active)}
        toggleRead={()=>setRead(previous=>{
          const next=new Set(previous);
          if(next.has(active)) next.delete(active);else next.add(active);
          return next;
        })}/>
    </div>}
    <Statistics sources={scope} review={review} visible={!hidden && !covered} onClose={()=>statsTrigger.current?.focus()}/>
  </section>;
}

function dateTime(ts:number) {
  return ts ? new Date(ts).toLocaleString('zh-CN',{hour12:false}) : '';
}
