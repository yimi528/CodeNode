'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { atomicWriteFile } = require('../atomicFile.cjs');

function register({ ipcMain, userDataDir }) {
  const folder = () => path.join(userDataDir(), 'archived_sessions');
  const file = key => {
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw Error('归档编号无效');
    return path.join(folder(), key + '.json');
  };
  const read = key => JSON.parse(fs.readFileSync(file(key), 'utf8'));
  const summary = ({ key, root, projectFile, title, archivedAt }) => ({ key, root, projectFile, title, archivedAt });
  ipcMain.handle('chat-archive:save', (_, record) => {
    if (!record?.thread?.id || !Array.isArray(record.messages) || !path.isAbsolute(record.root) ||
        !path.isAbsolute(record.projectFile) || path.dirname(record.projectFile) !== record.root) throw Error('缺少原项目或聊天记录');
    const key = createHash('sha256').update(JSON.stringify(record)).digest('hex');
    const data = { ...record, key, archivedAt: new Date().toISOString() };
    atomicWriteFile(file(key), JSON.stringify(data));
    return summary(data);
  });
  ipcMain.handle('chat-archive:list', () => {
    if (!fs.existsSync(folder())) return [];
    return fs.readdirSync(folder()).filter(name => /^[a-f0-9]{64}\.json$/.test(name))
      .map(name => summary(read(name.slice(0,-5)))).sort((a,b) => b.archivedAt.localeCompare(a.archivedAt));
  });
  ipcMain.handle('chat-archive:read', (_, key) => {
    const data = read(key);
    if (!fs.existsSync(data.projectFile)) throw Error('原项目文件已移动或不可用，聊天仍保存在归档中');
    return data;
  });
  ipcMain.handle('chat-archive:restored', (_, key, archivedAt) => {
    if (read(key).archivedAt !== archivedAt) throw Error('归档已更新，请刷新列表');
    fs.unlinkSync(file(key));
  });
}
module.exports = { register };
