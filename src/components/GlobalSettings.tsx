import { flushSync } from 'react-dom';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useUiStore } from '../store/uiStore';
import { useProjectStore } from '../store/projectStore';
import { CanvasIcon } from './CanvasIcons';
import ArchivedChatsSettings from './ArchivedChatsSettings';
import RagSettingsPanel from './RagSettingsPanel';
import EditingSettingsPanel from './EditingSettingsPanel';
import BackendSettingsPanel from './BackendSettingsPanel';
import CostSettingsPanel, { TaskUsagePanel } from './CostSettingsPanel';
import ProjectIntegrationSettings from './ProjectIntegrationSettings';
import WebSearchSettingsPanel from './WebSearchSettingsPanel';
import DisplayPreferences from './DisplayPreferences';
import { THEMES, THEME_LABELS, type Theme } from '../lib/theme';
import './GlobalSettings.css';

const titles = {
  preferences: '更多偏好', help: '帮助与教程', archived: '已归档聊天',
  agents: 'Agent 连接', execution: '执行与预算', usage: '任务用量',
  rag: '项目检索', web: '联网搜索', editing: '安全编辑与校验',
};
type Page = keyof typeof titles;
type Tab = ReturnType<typeof useUiStore.getState>['settingsTab'];
const categories = [['general', '常规与界面'], ['costs', '模型与执行'], ['project', '项目与工具']] as const;

function General() {
  const { theme, setTheme, preferences, updatePreferences } = useUiStore();
  function chooseTheme(next: Theme) {
    if (theme === next) return;
    if (document.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.startViewTransition(() => flushSync(() => setTheme(next)));
    } else setTheme(next);
  }
  return <section className="settings-group">
    <div className="settings-row"><span id="settings-theme-label">主题</span>
      <div className="theme-switch" role="group" aria-labelledby="settings-theme-label">
        {THEMES.map(id => <button key={id} type="button" data-theme-choice={id}
          aria-label={THEME_LABELS[id]} title={THEME_LABELS[id]} aria-pressed={theme === id} onClick={() => chooseTheme(id)}>
          <CanvasIcon name={id === 'light' ? 'sun' : 'moon'} />
        </button>)}
      </div>
    </div>
    <label className="settings-row"><span>自动保存</span><input aria-label="自动保存项目" type="checkbox"
      checked={preferences.autoSaveEnabled} onChange={e => updatePreferences({autoSaveEnabled:e.target.checked})} /></label>
  </section>;
}

function Help() {
  const open = useUiStore(s => s.openTutorial);
  return <div className="settings-help">
    <button type="button" className="settings-link" onClick={() => open('create')}>打开使用教程</button>
    <button type="button" className="settings-link" onClick={() => open('shortcuts')}>打开快捷键速查</button>
  </div>;
}

function SettingsDialog({ tab }: { tab: Tab }) {
  const { closeSettings: close, openSettings, openModelManager } = useUiStore();
  const root = useProjectStore(s => s.root);
  const category = ['agents','execution','costs'].includes(tab) ? 'costs'
    : ['project','rag','web','editing'].includes(tab) ? 'project' : 'general';
  const initial = tab === 'layout' ? 'preferences' : tab in titles ? tab as Page : null;
  const [page, setPage] = useState<Page | null>(initial);
  // Mount a panel only on first use, then keep unfinished forms until the dialog closes.
  const [visited, setVisited] = useState(() => new Set<Page>(initial ? [initial] : []));
  const dialog = useRef<HTMLElement>(null);
  const lastPage = useRef<Page | null>(null);
  const back = () => setPage(null);

  useLayoutEffect(() => {
    const el = dialog.current!;
    const returnTarget = lastPage.current && el.querySelector<HTMLElement>('[data-settings-page="' + lastPage.current + '"]');
    const target = page ? el.querySelector<HTMLElement>('.settings-back') : returnTarget || el.querySelector<HTMLElement>('.settings-close');
    const content = el.querySelector<HTMLElement>('.settings-content');
    if (content) content.scrollTop = 0;
    target?.focus({ preventScroll: true });
    lastPage.current = page;
  }, [page]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (useUiStore.getState().modelManagerOpen || event.isComposing || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (page) back(); else close();
      }
      if (event.key !== 'Tab') return;
      const controls = Array.from(dialog.current!.querySelectorAll<HTMLElement>(
        'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary'
      )).filter(el => el.tabIndex >= 0 && el.getClientRects().length);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [page, close]);

  const entry = (id: Page, content: ReactNode) => <>
    <button type="button" data-settings-page={id} hidden={!!page} className="settings-link"
      onClick={() => {
        setVisited(current => new Set(current).add(id));
        setPage(id);
      }}>{titles[id]}</button>
    {visited.has(id) && <section key={root} className="settings-detail" hidden={page !== id} aria-label={titles[id]}>{content}</section>}
  </>;

  return <div className="settings-mask" onClick={close}>
    <section ref={dialog} className="global-settings" role="dialog" aria-modal="true" aria-labelledby="settings-title" onClick={e=>e.stopPropagation()}>
      <header>
        {page && <button type="button" className="settings-back" aria-label="返回设置" title="返回设置 (Esc)" onClick={back}><CanvasIcon name="chevron" /></button>}
        <strong id="settings-title">{page ? titles[page] : '设置'}</strong>
        <button type="button" className="settings-close" aria-label={page === 'archived' ? '关闭归档聊天' : '关闭设置'} onClick={close}>×</button>
      </header>
      <div className="settings-layout">
        <nav aria-label="设置分类" hidden={!!page}>{categories.map(([id,label]) =>
          <button type="button" key={id} aria-pressed={category === id} onClick={() => openSettings(id)}>{label}</button>)}</nav>
        <div className="settings-content">
          {category === 'general' && <>
            {!page && <General />}
            {entry('preferences', <DisplayPreferences layout={tab === 'layout'} />)}
            {entry('help', <Help />)}
            {!page && <div className="settings-row settings-archive">
              <button data-settings-page="archived" onClick={() => setPage('archived')}>查看归档</button>
            </div>}
            {page === 'archived' && <ArchivedChatsSettings />}
          </>}
          {category === 'costs' && <>
            {!page && <div className="settings-row"><span>对话模型</span><button onClick={() => openModelManager()}>管理模型</button></div>}
            {entry('agents', <BackendSettingsPanel />)}
            {entry('execution', <CostSettingsPanel />)}
            {entry('usage', <TaskUsagePanel />)}
          </>}
          {category === 'project' && <>
            <div hidden={!!page}><ProjectIntegrationSettings /></div>
            {entry('rag', <RagSettingsPanel />)}
            {entry('web', <WebSearchSettingsPanel />)}
            {entry('editing', <EditingSettingsPanel />)}
          </>}
        </div>
      </div>
    </section>
  </div>;
}

export default function GlobalSettings() {
  const tab = useUiStore(s => s.settingsTab);
  const [trigger] = useState(() => document.activeElement as HTMLElement | null);
  useLayoutEffect(() => () => trigger?.focus({ preventScroll: true }), [trigger]);
  return <SettingsDialog key={tab} tab={tab} />;
}
