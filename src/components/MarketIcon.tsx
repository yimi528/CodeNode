const shapes = {
  plus: <path d="M12 5v14M5 12h14"/>,
  folder: <path d="M3 8V6a2 2 0 0 1 2-2h4l2.4 2.5h7.1a2 2 0 0 1 2 2v1M3 8.5h17.5a1 1 0 0 1 1 1.2l-1.6 8.5a2 2 0 0 1-2 1.6H5a2 2 0 0 1-2-2Z"/>,
  book: <><path d="M12 6.5C9.7 4.8 6.2 4.1 3 4.6v13.3c3.4-.4 6.6.3 9 2 2.4-1.7 5.6-2.4 9-2V4.6c-3.2-.5-6.7.2-9 1.9Z" fill="currentColor" fillOpacity=".09"/><path d="M12 6.5v13M6 8.4l3 .7m-3 2.6 3 .7m6-3.3 3-.7"/></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 4.8 4.8"/></>,
  market: <><path fill="currentColor" fillOpacity=".14" d="m3 9 2-5h14l2 5v1a3 3 0 0 1-4.5 2.6 3 3 0 0 1-4.5 0 3 3 0 0 1-4.5 0A3 3 0 0 1 3 10Z"/><path d="M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5M9 20v-4h5v4"/></>,
  skills: <><path fill="currentColor" fillOpacity=".14" d="m5 19 2.2-6.2L16 4a2.8 2.8 0 0 1 4 4l-8.8 8.8Z"/><path d="m13.5 6.5 4 4M4 5v4M2 7h4m10 12h5"/></>,
  tools: <><rect x="3" y="7" width="18" height="13" rx="3" fill="currentColor" fillOpacity=".1"/><path d="M8 7V5.5A1.5 1.5 0 0 1 9.5 4h5A1.5 1.5 0 0 1 16 5.5V7M3.5 12.5q8.5 3 17 0M10 13v2h4v-2"/></>,
  grid: <><rect x="4" y="4" width="6" height="6" rx="1.6" fill="currentColor" fillOpacity=".22"/><rect x="14" y="4" width="6" height="6" rx="1.6"/><rect x="4" y="14" width="6" height="6" rx="1.6"/><rect x="14" y="14" width="6" height="6" rx="1.6"/></>,
  pen: <><path fill="currentColor" fillOpacity=".12" d="m3.5 20.5 2.8-10.8 7-3 4 4-3 7Z"/><path d="m14 6 2-2a1.5 1.5 0 0 1 2 0l2 2a1.5 1.5 0 0 1 0 2l-2 2M4 20l5-5"/><circle cx="10.5" cy="13.5" r="1.5"/></>,
  branch: <><path d="M7 7.5v9M7 15c0-5 10-1.5 10-8"/><circle cx="7" cy="5" r="2.4"/><circle cx="17" cy="5" r="2.4" fill="currentColor" fillOpacity=".22"/><circle cx="7" cy="19" r="2.4" fill="currentColor" fillOpacity=".22"/></>,
  history: <><path d="M5.2 7.6A8 8 0 1 1 4.4 15M3 4.5v4.2h4.2"/><path d="M12 7.8V12l3.5 2" /></>,
  file: <><path d="M8.5 3.5h6.7L20 8.3V18a2 2 0 0 1-2 2H8.5a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2Z" fill="currentColor" fillOpacity=".1"/><path d="M14.7 3.7v4.8h4.9M10 12h6m-6 3h4M3.5 8v11a3.5 3.5 0 0 0 3.5 3.5"/></>,
  terminal: <><rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="m6.5 9 3 3-3 3m6 0h4"/></>,
  message: <path d="M5 4.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8L5 21v-3.5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z"/>,
  globe: <><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></>,
  chevron: <path d="m7.5 10 4.5 4.5 4.5-4.5"/>,
  install: <path d="M12 3.5v11m-4-4 4 4 4-4M4.5 15v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3"/>,
  pause: <><rect x="6" y="5" width="3" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="15" y="5" width="3" height="14" rx="1" fill="currentColor" stroke="none"/></>,
  play: <path d="M7 5.8c0-1 .9-1.5 1.7-1l10 6.2a1.2 1.2 0 0 1 0 2l-10 6.2c-.8.5-1.7 0-1.7-1Z" fill="currentColor" fillOpacity=".22"/>,
  check: <path d="m4.5 12 5 5 10-10"/>,
  retry: <path d="M4 10a8 8 0 1 1 .7 6M4 4.5V10h5.5"/>,
};

export default function MarketIcon({ name }: { name: keyof typeof shapes }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shapes[name]}</svg>;
}
