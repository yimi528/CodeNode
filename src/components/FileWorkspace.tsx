import { useProjectStore } from '../store/projectStore';
import EditorPanel from './EditorPanel';
import ProjectPanel from './side/ProjectPanel';
import PreviewPanel from './side/PreviewPanel';

export default function FileWorkspace() {
  const selected = useProjectStore(state => state.selected);
  const editable = selected && !selected.preview && !selected.relPath.toLowerCase().endsWith('.cnode');
  return <section className="files-workspace" aria-label="项目文件"><div className="files-layout">
    <div className="files-explorer"><header><strong>文件</strong></header><ProjectPanel /></div>
    <div className="files-document">{editable ? <EditorPanel /> : <PreviewPanel />}</div>
  </div></section>;
}
