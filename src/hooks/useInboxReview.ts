import { useEffect, useRef, useState } from 'react';

const SAMPLE_KEY = 'codenode.inbox.reviewTimes.v1';
const FOREGROUND_KEY = 'codenode.inbox.foreground.v1';
const MAX_MS = 30 * 60_000;
function readTimes(): number[] {
  try {
    const records = JSON.parse(localStorage.getItem(SAMPLE_KEY) || '[]');
    if (Array.isArray(records)) return records.filter(n => Number.isFinite(n) && n > 0 && n <= MAX_MS).slice(-100);
  } catch { /* Local statistics are optional. */ }
  return [];
}

export function duration(ms: number) {
  if (ms <= 0) return '0 秒';
  if (ms < 1000) return '不到 1 秒';
  const seconds = Math.round(ms / 1000);
  if (seconds >= 3600) return Math.floor(seconds / 3600) + ' 小时 ' + Math.floor(seconds % 3600 / 60) + ' 分';
  return seconds < 60 ? seconds + ' 秒' : Math.floor(seconds / 60) + ' 分 ' + (seconds % 60) + ' 秒';
}

function readToday() {
  const day = new Date().toDateString();
  try {
    const saved = JSON.parse(localStorage.getItem(FOREGROUND_KEY) || 'null');
    if (saved?.day === day && Number.isFinite(saved.ms) && saved.ms >= 0) return {day,ms:Number(saved.ms)};
  } catch { /* Storage may be unavailable. */ }
  return {day,ms:0};
}

export function useInboxClock(visible:boolean) {
  const [today,setToday] = useState(readToday);
  const total = useRef(today);
  const reset = () => {
    total.current = {day:new Date().toDateString(),ms:0};
    setToday(total.current);
    try { localStorage.removeItem(FOREGROUND_KEY); } catch {}
  };
  useEffect(()=>{
    if (!visible) return;
    let last = Date.now(), activity = last;
    const foreground = () => document.visibilityState !== 'hidden' && document.hasFocus();
    let focused = foreground();
    const tick = () => {
      const now = Date.now();
      const day = new Date(now).toDateString();
      const midnight = new Date(now).setHours(0,0,0,0);
      const elapsed = focused ? Math.max(0,Math.min(now,activity+60_000)-Math.max(last,midnight)) : 0;
      last = now;
      if (!elapsed && day === total.current.day) return;
      const ms = (day === total.current.day ? total.current.ms : 0) + elapsed;
      total.current = {day,ms};
      setToday(total.current);
      try { localStorage.setItem(FOREGROUND_KEY,JSON.stringify(total.current)); } catch {}
    };
    const change = () => {
      tick();
      focused = foreground();
      if (focused) activity = last;
    };
    const interact = () => {
      const now = Date.now();
      if (now-activity >= 60_000) tick();
      activity = now;
    };
    const blur = () => { tick(); focused=false; };
    const events = ['pointerdown','keydown','wheel','touchstart'];
    events.forEach(name=>window.addEventListener(name,interact,{passive:true,capture:true}));
    window.addEventListener('focus',change);
    window.addEventListener('blur',blur);
    window.addEventListener('pagehide',blur);
    document.addEventListener('visibilitychange',change);
    const interval = window.setInterval(tick,5000);
    tick();
    return ()=>{
      window.clearInterval(interval);
      events.forEach(name=>window.removeEventListener(name,interact,true));
      window.removeEventListener('focus',change);
      window.removeEventListener('blur',blur);
      window.removeEventListener('pagehide',blur);
      document.removeEventListener('visibilitychange',change);
      tick();
    };
  },[visible]);
  return {today:today.ms,reset};
}

/** Explicitly confirmed foreground review time, not time spent waiting for an Agent.
 * Persist only the last 100 durations, without project, task or conversation IDs. */
export function useInboxReview(key?: string) {
  const [records, setRecords] = useState(readTimes);
  const [notice, setNotice] = useState('');
  const sample = useRef({elapsed:0, start:0, done:false});
  useEffect(() => {
    setNotice('');
    const timer = {elapsed:0, start:0, done:false};
    sample.current = timer;
    if (!key) return;
    const pause = () => {
      if (timer.start) timer.elapsed += performance.now() - timer.start;
      timer.start = 0;
    };
    const resume = () => {
      if (document.visibilityState === 'hidden' || !document.hasFocus()) pause();
      else if (!timer.start) timer.start = performance.now();
    };
    resume();
    window.addEventListener('focus', resume);
    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('focus', resume);
      window.removeEventListener('blur', pause);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [key]);
  const store = (times: number[]) => {
    setRecords(times);
    try { localStorage.setItem(SAMPLE_KEY, JSON.stringify(times)); }
    catch { setNotice('本次统计仅在当前窗口有效'); }
  };
  const confirm = () => {
    const timer = sample.current;
    if (timer.done || !key) return;
    const elapsed = Math.round(timer.elapsed + (timer.start ? performance.now() - timer.start : 0));
    if (elapsed <= 0) return;
    timer.done = true;
    if (elapsed > MAX_MS) { setNotice('回顾超过 30 分钟，本次不计入'); return; }
    setNotice('已记录 ' + duration(elapsed));
    store([...records, elapsed].slice(-100));
  };
  const sorted = [...records].sort((a,b) => a - b);
  const n = sorted.length;
  const median = n ? (sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)]) / 2 : null;
  return {confirm, notice, count:n, median, clear:() => {
    sample.current = {elapsed:0,start:document.hasFocus() ? performance.now() : 0,done:false};
    setNotice(''); store([]);
  }};
}
