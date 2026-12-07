import type { ReplyPhase } from './replyPhase';
import './replyPhase.css';

export default function ReplyActivity({ phase }: { phase: ReplyPhase }) {
  return (
    <div className="cs-reply-phase reply-inline" data-phase={phase.kind} role="status" title={phase.label}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"
        fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <g className="phase-thinking">
          <path d="M8 3.2C7.3.9 4.2 1 3.8 3.6 1.9 3.9 1.3 5.9 2.2 7.4.5 9 .9 11.4 3 12c.3 2.7 3.8 3.2 5 1.1 1.2 2.1 4.7 1.6 5-1.1 2.1-.6 2.5-3 .8-4.6.9-1.5.3-3.5-1.6-3.8C11.8 1 8.7.9 8 3.2Zm0 0v9.9" />
          <path d="M3.2 8.1c1.4 0 2.3-.7 2.4-2" />
          <path className="phase-brain-fold" d="M10.4 8.4c.1 1.4 1 2 2.3 2" />
        </g>
        <g className="phase-edit">
          <path d="M6.8 2H2.6c-.6 0-1 .4-1 1v10.3c0 .6.4 1 1 1h9.2c.6 0 1-.4 1-1V9" />
          <path className="phase-ink-line" pathLength="1" d="M4 10.5h3" />
          <path className="phase-pencil" d="m4 10.5.6-2.6 5.8-5.8a.7.7 0 0 1 1 0l1 1a.7.7 0 0 1 0 1l-5.8 5.8Z" />
        </g>
        <g className="phase-waiting">
          <path className="phase-hand" d="M6.2 8.7V3a1.3 1.3 0 0 1 2.6 0v3.6l3.4.6c1.1.2 1.8 1 1.7 2.2l-.3 2.8c-.1 1.5-1.2 2.5-2.7 2.5H8.5c-1.1 0-1.9-.5-2.6-1.4L2.8 9.1a1.2 1.2 0 0 1 1.8-1.6Z" />
        </g>
        <g className="phase-read">
          <circle cx="6.7" cy="6.7" r="4.65" />
          <path d="m10.1 10.1 3.55 3.55" strokeWidth="1.65" />
          <path d="M4.15 6.3a2.65 2.65 0 0 1 2.2-2.18" opacity=".72" />
        </g>
        <g className="phase-command">
          <path d="m2.25 4.5 3.8 3.35a.2.2 0 0 1 0 .3l-3.8 3.35" strokeWidth="1.5" />
          <path className="phase-cursor" d="M8.75 11.5h4.5" strokeWidth="1.5" />
        </g>
        <g className="phase-tool" transform="translate(1.65 .75) scale(.87)" strokeWidth="1.4">
          <path className="phase-wrench" d="M13.95 4.75 11.65 7 9.25 6.4 8.6 4l2.25-2.25a3.85 3.85 0 0 0-4.65 4.9l-4.4 4.4a1.65 1.65 0 0 0 2.35 2.35l4.4-4.4a3.85 3.85 0 0 0 5.4-4.25Z" />
        </g>
        <g className="phase-output">
          <path d="M4.5 2.25h7a2.65 2.65 0 0 1 2.65 2.65v4.35a2.65 2.65 0 0 1-2.65 2.65H7.2l-3.55 2v-2.12a2.65 2.65 0 0 1-1.8-2.53V4.9A2.65 2.65 0 0 1 4.5 2.25Z" />
          <path d="M5 5.65h6" />
          <path className="phase-last-line" pathLength="1" d="M5 8.55h3.8" />
        </g>
      </svg>
      <span>{phase.shortLabel ?? phase.label}</span>
    </div>
  );
}
