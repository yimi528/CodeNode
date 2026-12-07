import { WorkbenchViewSwitcher } from './GoalOverview';
import { projectSaveLabels, useProjectSaveStore } from '../store/projectSaveStore';
import { useProjectStore } from '../store/projectStore';
import { selectConversationOpen, useUiStore } from '../store/uiStore';
import { CanvasIcon } from './CanvasIcons';

const saveIndicators = {
  saved: 'circleCheck',
  idle: 'edit',
  dirty: 'edit',
  saving: 'clock',
  error: 'warning',
} as const;

export default function Toolbar() {
  const projectRoot = useProjectStore(s => s.root);
  const conversationOpen=useUiStore(selectConversationOpen);
  const toggleConversation=useUiStore(s=>s.toggleConversation);
  const saveState=useProjectSaveStore();
  const autoSave=useUiStore(s=>s.preferences.autoSaveEnabled);
  const replay = useUiStore(s => !!projectRoot && s.stageReplayOpen && s.sideTab !== 'project');
  const label = projectSaveLabels[saveState.status];
  const saveHint = saveState.error || (autoSave ? '自动保存已开启' : '自动保存已关闭');

  return (
    <header className="toolbar">
      {projectRoot && (
        <span className={'toolbar-save-state state-' + saveState.status} role="status" title={label + ' · ' + saveHint}>
          <CanvasIcon name={saveIndicators[saveState.status]} />
          <span className="save-state-label">{label}</span>
        </span>
      )}

      <WorkbenchViewSwitcher hasProject={!!projectRoot} />
      {!replay && <div className="toolbar-group toolbar-spacer">
        <button className="conversation-toggle" title={conversationOpen?'隐藏对话栏':'显示对话栏'} aria-label={conversationOpen?'隐藏对话栏':'显示对话栏'} aria-expanded={conversationOpen} aria-controls="conversation-panel" onClick={toggleConversation}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 3V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10M7 13h7"/></svg>
        </button>
      </div>}
    </header>
  );
}
