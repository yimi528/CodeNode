import { useState, type FormEvent } from 'react';
import MarketIcon from './MarketIcon';

export default function GithubSkillInstall({root, onInstalled}: {root: string; onInstalled: () => void}) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function install(event: FormEvent) {
    event.preventDefault();
    if (busy || !link.trim()) return;
    setBusy(true);
    setError('');
    setMessage('正在安装…');
    try {
      const result = await window.codenode!.installGithubSkill(root, link.trim());
      if (!result.ok) throw Error(result.error || '安装失败');
      const names = result.names || [];
      let summary = '该链接中的技能已安装';
      if (names.length === 1) summary = '已安装「' + names[0] + '」';
      if (names.length > 1) summary = '已安装 ' + names.length + ' 个技能';
      setMessage(summary);
      setLink('');
      onInstalled();
    } catch (cause) {
      setMessage('');
      setError(cause instanceof Error ? cause.message : '安装失败，请重试');
    } finally { setBusy(false); }
  }

  return <form className="skill-install" aria-label="从 GitHub 安装技能" onSubmit={install}>
    <div className="skill-install-row">
      <input type="url" required aria-label="GitHub 技能链接" placeholder="粘贴 GitHub 技能链接" value={link}
        disabled={busy} onChange={event => {setLink(event.target.value); setError(''); setMessage('');}}/>
      <button type="submit" className="skill-primary" disabled={busy || !link.trim()}><MarketIcon name="install"/>安装</button>
    </div>
    {message && <p role="status">{message}</p>}
    {error && <p className="extension-connect-error" role="alert">{error}</p>}
  </form>;
}
