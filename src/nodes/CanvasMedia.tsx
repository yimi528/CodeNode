import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { AudioWaveform } from './AudioWaveform';
import { useProjectStore } from '../store/projectStore';
import type { canvasMediaKind } from '../lib/canvasMedia';

type Kind = NonNullable<ReturnType<typeof canvasMediaKind>>;

function clock(seconds: number) {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}

function Player({ src, kind, name }: { src: string; kind: 'audio' | 'video'; name: string }) {
  const media = useRef<HTMLMediaElement | null>(null);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const Element = kind === 'video' ? 'video' : 'audio';
  const toggle = () => {
    const el = media.current;
    if (!el) return;
    if (el.paused) void el.play().catch(reason => {
      if (reason.name !== 'AbortError') setError('无法播放此媒体，请检查文件格式');
    });
    else el.pause();
  };
  return <div className={`wf-media-player wf-media-${kind}`}>
    <Element crossOrigin={kind === 'audio' ? 'anonymous' : undefined} src={src} ref={el => { media.current = el; }} preload="metadata" playsInline
      aria-label={name} onClick={event => { event.stopPropagation(); toggle(); }}
      onDurationChange={e => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
      onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
      onError={() => setError('无法播放此媒体，请检查文件或编码格式')} />
    {kind === 'audio' && !error && <AudioWaveform key={src} playing={playing} media={media} />}
    {error ? <small role="status">{error}</small> : <div className="wf-media-controls nodrag nopan nowheel"
      onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
      onKeyDown={e => e.stopPropagation()}>
      <button type="button" onClick={toggle} aria-label={playing ? '暂停' : '播放'}><svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        {playing ? <path d="M4 4h4v12H4zm8 0h4v12h-4z" /> : <path d="M6 3.5a.8.8 0 0 1 1.2-.7l10 6.5a.8.8 0 0 1 0 1.4l-10 6.5a.8.8 0 0 1-1.2-.7z" />}
      </svg></button>
      <input type="range" style={{ '--played': (duration ? 100 * time / duration : 0) + '%' } as CSSProperties}
        min="0" max={duration} step="0.01" value={time} disabled={!duration}
        aria-label="播放进度" aria-valuetext={clock(time) + ' / ' + clock(duration)}
        onChange={e => {
          if (!media.current) return;
          media.current.currentTime = e.currentTarget.valueAsNumber;
          setTime(media.current.currentTime);
        }} />
      <small>{clock(time)} / {clock(duration)}</small>
    </div>}
  </div>;
}

function Source({ root, file, kind }: { root: string; file: string; kind: Kind }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let grant = '';
    const api = window.codenode;
    async function load() {
      if (!api) throw new Error('无法读取工程媒体');
      if (kind === 'image') {
        const result = await api.readProjectFile(root, file, { preview: true });
        if (!result.dataUrl) throw new Error(result.preview?.kind === 'image' && result.preview.message || '图片读取失败');
        if (active) setSrc(result.dataUrl);
      } else {
        grant = await api.openCanvasMedia(root, file);
        if (active) setSrc(grant);
        else api.releaseCanvasMedia(grant);
      }
    }
    void load().catch(reason => {
      if (active) setError(kind === 'image' ? reason.message : '无法读取媒体，请检查工程文件路径或格式');
    });
    return () => { active = false; if (grant) api?.releaseCanvasMedia(grant); };
  }, [root, file, kind]);
  if (!src || error) return <small role="status">{error || '正在加载媒体…'}</small>;
  if (kind === 'image') return <img className="wf-media-image" src={src} alt={file} draggable={false} onError={() => setError('图片解码失败')} />;
  return <Player src={src} kind={kind} name={file} />;
}

export function CanvasMedia({ file, kind }: { file: string; kind: Kind }) {
  const root = useProjectStore(s => s.root);
  return root ? <Source key={JSON.stringify([root, file])} root={root} file={file} kind={kind} /> : <small>请打开媒体所在工程</small>;
}
