import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useUiStore } from '../../store/uiStore';

import { CanvasIcon } from '../CanvasIcons';

const ModelManager = lazy(() => import('../ModelManager'));

export default function ModelConnectionControl({ label, backendName, busy, children, onOpen }: {
  label: string;
  backendName?: string;
  onOpen?: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const managerOpen = useUiStore(s => s.modelManagerOpen);
  useEffect(() => { if (managerOpen) setHost(null); }, [managerOpen]);
  const close = () => { setHost(null); trigger.current?.focus(); };
  return <div className="composer-model-control">
    <button ref={trigger} type="button" className="model-connection-trigger" aria-label={backendName ? `选择 ${backendName} 模型` : '配置模型连接'}
      aria-haspopup="dialog" aria-expanded={!!host} disabled={busy} title={`${backendName || '配置模型连接'} · ${label || '选择模型'}`}
      onClick={event => {
        if (host) host.querySelector<HTMLButtonElement>('.composer-model-box .mm-close')?.click();
        else { setHost(event.currentTarget.closest<HTMLElement>('.composer-dock')); onOpen?.(); }
      }}>
      {backendName && label ? <span className="model-picker-label">{label}</span> : <CanvasIcon name="box" />}
    </button>
    {host && createPortal(<Suspense fallback={null}><ModelManager inline={{
      picker: children, close, trigger: trigger.current,
      backendName,
    }} /></Suspense>, host)}
  </div>;
}
