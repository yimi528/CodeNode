import { useEffect, useState, type RefObject } from 'react';

const BARS = 80;

// A raised cosine keeps opposite bars equal and the highest pair in the center.
const spindle = Float32Array.from({ length: BARS }, (_, i) =>
  (1 - Math.cos(2 * Math.PI * (i + 0.5) / BARS)) / 2);

function spindlePath(level: number) {
  return Array.from(spindle, (value, index) => {
    const height = Math.max(0.35, value * level * 14);
    return `M${index * 3 + 1.5} ${(16 - height).toFixed(2)}v${(2 * height).toFixed(2)}`;
  }).join('');
}

type CapturableAudio = HTMLMediaElement & { captureStream(): MediaStream };

export function AudioWaveform({ playing, media }: {
  playing: boolean; media: RefObject<HTMLMediaElement | null>;
}) {
  const [livePath, setLivePath] = useState('');
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(preference.matches);
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!playing || reducedMotion || !media.current) return;
    let stream: MediaStream | undefined;
    let context: AudioContext;
    try {
      stream = (media.current as CapturableAudio).captureStream();
      context = new AudioContext();
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      return;
    }
    setLivePath('');
    const analyser = context.createAnalyser();
    analyser.fftSize = 4096;
    const samples = new Float32Array(analyser.fftSize);
    let level = 0;
    let source: MediaStreamAudioSourceNode | undefined;
    const timer = window.setInterval(() => {
      if (!stream.getAudioTracks().length) return;
      if (!source) {
        source = context.createMediaStreamSource(stream);
        source.connect(analyser);
      }
      analyser.getFloatTimeDomainData(samples);
      let energy = 0;
      for (const sample of samples) energy += sample * sample;
      const rms = Math.sqrt(energy / samples.length);
      // Compress the dynamic range and let peaks fall away smoothly between beats.
      level = Math.max(Math.sqrt(Math.min(1, 2 * rms)), level * 0.75);
      setLivePath(spindlePath(level));
    }, 40);
    void context.resume().catch(() => {});
    return () => {
      window.clearInterval(timer);
      source?.disconnect();
      stream.getTracks().forEach(track => track.stop());
      void context.close();
    };
  }, [playing, reducedMotion, media]);

  const live = playing && !reducedMotion && Boolean(livePath);
  return <svg className="wf-waveform" role="img" aria-label={live ? '实时音频波形' : '音频波形'}
    viewBox="0 0 240 32" preserveAspectRatio="none">
    <path d={live ? livePath : 'M1 16H239'} />
  </svg>;
}
