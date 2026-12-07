import type { ReactNode } from 'react';
import type { DataState, Indicator } from './api';
import { stateLabel } from './format';

export function Pin({ indicator, compact = false }: { indicator: Indicator; compact?: boolean }) {
  return (
    <span className={`pin ${indicator.tone} ${indicator.pattern}`} role="img" aria-label={indicator.description} title={indicator.description}>
      {indicator.label}
      {!compact && indicator.almostFull ? <small>almost full</small> : null}
    </span>
  );
}

export function StateTag({ state }: { state: DataState }) {
  const { label, tone } = stateLabel(state);
  return <span className={`tag ${tone === 'accent' ? '' : tone}`}>{label}</span>;
}

export function DemoTag() {
  return <span className="tag" title="Synthetic demonstration data. Not live.">DEMO</span>;
}

export function Card({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {title || action ? (
        <div className="card-title">
          {typeof title === 'string' ? <h2>{title}</h2> : title}
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Loading({ what }: { what: string }) {
  return <div className="empty" aria-busy="true">Loading {what}…</div>;
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <div className="notice error" role="alert">
      {message} Check that the MoveAU API is running.
    </div>
  );
}

export function Notices({ notices }: { notices: string[] }) {
  const shown = notices.filter((notice) => !notice.startsWith('Demonstration data.'));
  if (shown.length === 0) return null;
  return (
    <div className="list">
      {shown.map((notice) => (
        <p key={notice} className="notice">
          {notice}
        </p>
      ))}
    </div>
  );
}

const ICONS: Record<string, ReactNode> = {
  home: <path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z" />,
  map: <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14" />,
  trips: <path d="M5 17h2m10 0h2M4 13l2-6h12l2 6v5H4zM4 13h16M8 21v-3M16 21v-3" />,
  saved: <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />,
  profile: <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 9a8 8 0 0 1 16 0" />,
  sun: <path d="M12 4V2m0 20v-2m8-8h2M2 12h2m13.7-5.7 1.4-1.4M4.9 19.1l1.4-1.4m11.4 0 1.4 1.4M4.9 4.9l1.4 1.4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z" />,
  moon: <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />,
  mic: <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3zm-6-3a6 6 0 0 0 12 0M12 18v3m-3 0h6" />,
  send: <path d="M5 12h13m-5-6 6 6-6 6" />,
  spark: <path d="M12 3v4m0 10v4M3 12h4m10 0h4M6.3 6.3l2.5 2.5m6.4 6.4 2.5 2.5m0-11.4-2.5 2.5m-6.4 6.4-2.5 2.5" />,
  speaker: <path d="M4 9v6h4l5 4V5L8 9zm12.5-1a5 5 0 0 1 0 8M19 5a9 9 0 0 1 0 14" />,
  stop: <path d="M7 7h10v10H7z" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  pin: <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11zm0-8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />,
};

export function Icon({ name }: { name: keyof typeof ICONS | string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}
