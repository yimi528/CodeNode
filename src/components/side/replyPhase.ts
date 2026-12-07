import type { SessionMsg, ToolRecord } from '../../types';

export type ReplyPhase = {
  kind: 'thinking' | 'output' | 'read' | 'edit' | 'command' | 'waiting' | 'tool';
  label: string;
  shortLabel?: string;
};

const actions: Record<string, ReplyPhase> = {
  read_file: { kind: 'read', label: '正在读取文件', shortLabel: '读取中' },
  view_image: { kind: 'read', label: '正在查看图片', shortLabel: '查看图片' },
  web_search: { kind: 'read', label: '正在搜索网页', shortLabel: '搜索中' },
  find_files: { kind: 'read', label: '正在查找文件', shortLabel: '查找中' },
  search_files: { kind: 'read', label: '正在搜索文件', shortLabel: '搜索中' },
  list_files: { kind: 'read', label: '正在浏览文件', shortLabel: '浏览中' },
  retrieve_context: { kind: 'read', label: '正在检索上下文', shortLabel: '检索中' },
  symbol_nav: { kind: 'read', label: '正在查找代码符号', shortLabel: '查找符号' },
  write_file: { kind: 'edit', label: '正在写入文件', shortLabel: '写入中' },
  edit_file: { kind: 'edit', label: '正在编辑文件', shortLabel: '编辑中' },
  workbench_edit: { kind: 'edit', label: '正在编辑画布', shortLabel: '编辑中' },
  execute_shell: { kind: 'command', label: '正在运行命令', shortLabel: '运行命令' },
  run_tests: { kind: 'command', label: '正在运行测试', shortLabel: '运行测试' },
};

const aliases: Record<string, string> = {
  terminal: 'execute_shell', list_directory: 'list_files',
  read: 'read_file', search: 'search_files', edit: 'edit_file', execute: 'execute_shell',
};

export function toolPhase(tool: ToolRecord): ReplyPhase {
  let key = tool.name;
  let args = tool.args;
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { /* Arguments may still be streaming. */ }
  }
  if (key === 'file_ops') {
    const kind = args && typeof args === 'object' && 'kind' in args ? args.kind : undefined;
    if (kind === 'read' || kind === 'write' || kind === 'edit') key = kind + '_file';
    if (kind === 'image') key = 'view_image';
  }
  const category = tool.kind || key;
  const action = Object.prototype.hasOwnProperty.call(actions, key) ? actions[key] : Object.prototype.hasOwnProperty.call(aliases, category) ? actions[aliases[category]] : undefined;
  if (action) {
    const path = args && typeof args === 'object' && 'path' in args ? args.path : undefined;
    if ((action.kind === 'read' || action.kind === 'edit') && typeof path === 'string' && path.trim()) {
      return { ...action, label: action.label + ' ' + path.trim() };
    }
    return action;
  }
  return { kind: 'tool', label: '正在调用 ' + tool.name, shortLabel: '调用工具' };
}

export function runningPhase(msg: SessionMsg, request?: 'ask' | 'confirm'): ReplyPhase {
  const tool = msg.tools?.find(t => t.ok == null && t.result == null);
  if (request || msg.run?.state === 'WAITING_USER') {
    const asking = request ? request === 'ask' : msg.run?.reason === 'ask_user';
    return { kind: 'waiting', label: asking ? '等待回答' : '等待确认' };
  } else if (tool) {
    return toolPhase(tool);
  } else if (msg.content) {
    return { kind: 'output', label: '正在整理答复', shortLabel: '整理答复' };
  } else {
    return { kind: 'thinking', label: '思考中' };
  }
}
