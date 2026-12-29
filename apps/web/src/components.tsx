import { useRef, type CSSProperties, type ReactNode } from 'react';
import type { TransportMode } from '@moveau/shared-types';
import type { DataState, Indicator } from './api';
import { useNow } from './clock';
import { agoWords, STARTED_AT, useDataMode } from './dataMode';
import { stateLabel } from './format';
import { tap } from './native';
import { refreshAll, useRefresh } from './refresh';
import { placeIcon, stopMode } from './places';
import { modeColour } from './transitLines';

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

/** A titled group of content, laid out like a grouped list in a phone app. */
export function Card({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`group ${className}`}>
      {title || action ? (
        <div className="group-head">
          {typeof title === 'string' ? <h2 className="group-title">{title}</h2> : title}
          {action}
        </div>
      ) : null}
      <div className="card">{children}</div>
    </section>
  );
}

/** "Live. Updated 12 sec ago": when the screen's figures were last fetched, and whether they are live or sample data. */
export function LiveLine() {
  const mode = useDataMode();
  const { doneAt, refreshing } = useRefresh();
  const now = useNow(5_000);
  const words = mode === null ? 'Connecting to live data…' : refreshing ? 'Updating…' : `${mode === 'live' ? 'Live' : 'Sample data'}. Updated ${agoWords(doneAt ?? STARTED_AT, now)}`;
  return <p className="live-line faint" role="status">{words}</p>;
}

/** Opens Ask MoveAU, wherever its bar lives. */
export const openAsk = (): void => void dispatchEvent(new Event('moveau:ask'));

/**
 * The top of a screen: a small line above (the greeting), the large title,
 * and on the right the Ask MoveAU and Refresh buttons, then the "Live.
 * Updated…" line. Three quick taps on the title call `onTripleTap`.
 */
export function ScreenTitle({ title, sub, eyebrow, children, tools = true, onTripleTap }: { title: ReactNode; sub?: ReactNode; eyebrow?: ReactNode; children?: ReactNode; tools?: boolean; onTripleTap?: () => void }) {
  const refresh = useRefresh();
  const taps = useRef<number[]>([]);
  const onTitle = () => {
    if (!onTripleTap) return;
    const at = Date.now();
    taps.current = [...taps.current.filter((t) => at - t < 1200), at];
    if (taps.current.length >= 3) {
      taps.current = [];
      onTripleTap();
    }
  };
  return (
    <header className="screen-head">
      {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
      <div className="screen-row">
        <h1 className="large-title" onClick={onTripleTap ? onTitle : undefined}>{title}</h1>
        {tools ? (
          <div className="screen-tools">
            <button type="button" className="ask-open-btn" onClick={() => { tap(); openAsk(); }} aria-label="Ask MoveAU">
              <Icon name="chat" /> <span className="ask-open-word">Ask</span>
            </button>
            <button
              type="button"
              className={`icon-btn refresh-btn${refresh.refreshing ? ' spinning' : ''}`}
              aria-label={refresh.refreshing ? 'Refreshing' : 'Refresh: update everything for where you are now'}
              aria-busy={refresh.refreshing}
              onClick={() => { tap(); void refreshAll(); }}
            >
              <Icon name="refresh" />
            </button>
          </div>
        ) : null}
      </div>
      {tools ? <LiveLine /> : null}
      {sub ? <p className="muted screen-sub">{sub}</p> : null}
      {children}
    </header>
  );
}

export function Loading({ what }: { what: string }) {
  return <div className="empty" aria-busy="true">Loading {what}…</div>;
}

/**
 * Said calmly when live data has not arrived: it is tried again by itself, and
 * the failure is recorded so "Send report" can tell the developer.
 */
export function ErrorNote({ message }: { message: string }) {
  return (
    <div className="notice calm" role="status">
      {/^Can't reach the MoveAU server/.test(message) ? 'Connecting to live data. The server may take up to a minute to wake up; this updates by itself.' : `Couldn't update this just now (${message.replace(/\.$/, '')}). Trying again by itself.`}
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

/** A search result's icon: a stop wears its mode's icon in the mode's colour (train, Metro, light rail, ferry, bus, coach); other places a pin, fuel, food or parking. */
export function PlaceIcon({ place }: { place: { kind: string | null; modes?: string[] | null; name?: string } }) {
  const mode = stopMode(place);
  return (
    <span className={`cell-icon${mode ? ' stop' : ''}`} style={mode ? ({ '--stop': modeColour(mode as TransportMode) } as CSSProperties) : undefined} data-mode={mode ?? undefined}>
      <Icon name={placeIcon(place)} />
    </span>
  );
}

const ICONS: Record<string, ReactNode> = {
  chat: <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.6 3.6c-.6.5-1.4 0-1.4-.7V5.5z" />,
  clock: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-14v5l3 2" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  home: <path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z" />,
  map: <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14" />,
  layers: <path d="m12 3 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 16l9 5 9-5" />,
  trips: <path d="M5 17h2m10 0h2M4 13l2-6h12l2 6v5H4zM4 13h16M8 21v-3M16 21v-3" />,
  edit: <path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />,
  extras: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />,
  chart: <path d="M4 20h16M7 16v-5M12 16V6M17 16v-8" />,
  saved: <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />,
  profile: <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 9a8 8 0 0 1 16 0" />,
  accessible: <path d="M12 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM10.5 8v6h6l3 5M10.5 10.5h5M9 11.5a5 5 0 1 0 6.5 6.5" />,
  sun: <path d="M12 4V2m0 20v-2m8-8h2M2 12h2m13.7-5.7 1.4-1.4M4.9 19.1l1.4-1.4m11.4 0 1.4 1.4M4.9 4.9l1.4 1.4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z" />,
  moon: <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />,
  mic: <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3zm-6-3a6 6 0 0 0 12 0M12 18v3m-3 0h6" />,
  send: <path d="M5 12h13m-5-6 6 6-6 6" />,
  share: <path d="M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4" />,
  spark: <path d="M12 3v4m0 10v4M3 12h4m10 0h4M6.3 6.3l2.5 2.5m6.4 6.4 2.5 2.5m0-11.4-2.5 2.5m-6.4 6.4-2.5 2.5" />,
  speaker: <path d="M4 9v6h4l5 4V5L8 9zm12.5-1a5 5 0 0 1 0 8M19 5a9 9 0 0 1 0 14" />,
  stop: <path d="M7 7h10v10H7z" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  pin: <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11zm0-8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />,
  drive: <path d="M5 17h2m10 0h2M4 13l2-6h12l2 6v5H4zM4 13h16M8 21v-3M16 21v-3" />,
  public_transport: <path d="M7 3h10a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zM4 11h16M8 15h.01M16 15h.01M7 21l2-3m8 3-2-3" />,
  // One sign per kind of service, so a traveller can tell a train from a metro, bus, ferry, light rail or coach at a glance.
  train: <path d="M6 4h12a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V6a2 2 0 0 1 2-2zM4 11h16M8 14.5h.01M16 14.5h.01M8 21l1.5-3M16 21l-1.5-3M9 4V2h6v2" />,
  metro: <path d="M4 20V8l4 7 4-7 4 7 4-7v12M4 11h16" />,
  bus: <path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 10h18M7 14.5h.01M17 14.5h.01M6 18v3M18 18v3" />,
  coach: <path d="M3 7h16a2 2 0 0 1 2 2v7H3zM3 12h18M7 16v3M17 16v3M6 7V5h10v2" />,
  ferry: <path d="M4 17c2 2 4 2 6 0s4-2 6 0 4 2 4 0M6 15l-1-5h14l-1 5M9 10V6h6v4M12 3v3" />,
  light_rail: <path d="M7 5h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM5 11h14M9 14h.01M15 14h.01M8 20l1-3M16 20l-1-3M10 5l2-3 2 3" />,
  park_and_ride: <path d="M4 4h16v16H4zM9 17V7h4a3 3 0 0 1 0 6H9" />,
  // A taxi: a car with its roof sign.
  ride_to_station: <path d="M5 17h2m10 0h2M4 13l2-5h12l2 5v5H4zM4 13h16M8 21v-3M16 21v-3M9 8V5h6v3" />,
  walk: <path d="M13 4a1.5 1.5 0 1 0 0-.01M10 21l2-6 3 3v3m-5-9 1-4 4 3 3 1M11 8l-3 2-1 4" />,
  cycle: <path d="M6 18a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm12 0a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM6 14.5 9 8h5l4 6.5M9 8 12 14.5h-6M14 5h2" />,
  // A lightning bolt: electric charging.
  ev: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
  fuel: <path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10M14 8l3 3v6a1.5 1.5 0 0 0 3 0V8l-3-3" />,
  food: <path d="M7 3v8a2 2 0 0 0 4 0V3M9 11v10M17 21V3c-2 1-3 4-3 7s1 4 3 4" />,
  parking: <path d="M4 4h16v16H4zM9 17V7h4a3 3 0 0 1 0 6H9" />,
  alert: <path d="M12 4 2.5 20h19zM12 10v4m0 3h.01" />,
  camera: <path d="M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  swap: <path d="M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0-3 3m3-3 3 3" />,
  locate: <path d="M12 2v3m0 14v3M2 12h3m14 0h3M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zm0-3.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />,
  compass: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm3.5-12.5-2 5-5 2 2-5z" />,
  directions: <path d="M12 2.5 21.5 12 12 21.5 2.5 12zM9 14v-2.5a1.5 1.5 0 0 1 1.5-1.5H15m-2-2 2 2-2 2" />,
  search: <path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm5-2 5 5" />,
  report: <path d="M5 21V4h11l-1.5 4L16 12H5" />,
  update: <path d="M12 3v12m0 0-4-4m4 4 4-4M5 21h14" />,
  refresh: <path d="M20 11a8 8 0 0 0-14.6-4.5M4 4v3h3M4 13a8 8 0 0 0 14.6 4.5M20 20v-3h-3" />,
  volume: <path d="M4 9v6h4l5 4V5L8 9zm12.5-1a5 5 0 0 1 0 8" />,
  mute: <path d="M4 9v6h4l5 4V5L8 9zm11 0 5 6m0-6-5 6" />,
  ride: <path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />,
  nearby: <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11zm0-8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />,
  history: <path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3.5 2" />,
};

export function Icon({ name }: { name: keyof typeof ICONS | string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}
