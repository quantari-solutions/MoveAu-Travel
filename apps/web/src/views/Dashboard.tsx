import { useEffect, useState, type ReactNode } from 'react';
import { Card, Icon } from '../components';
import { useLocation } from '../location';
import { useLiveShare } from '../liveShare';
import { ShareSheet } from './ShareSheet';
import { tap } from '../native';
import {
  clearTripLog,
  daysOfWeek,
  distanceWords,
  dollarsWords,
  durationWords,
  onTripLogChange,
  readTripLog,
  thisAndLastWeek,
  type DaySummary,
  type LoggedTrip,
  type TripMode,
  type WeekSummary,
} from '../tripLog';

/** Stacking and legend order; each way of travel keeps its colour everywhere (see .mode-* in styles.css). */
const MODES: TripMode[] = ['drive', 'transit', 'walk', 'cycle'];
const MODE_WORDS: Record<TripMode, string> = { drive: 'Driving', transit: 'Public transport', walk: 'Walking', cycle: 'Cycling' };
const MODE_ICON: Record<TripMode, string> = { drive: 'drive', transit: 'public_transport', walk: 'walk', cycle: 'cycle' };
const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** The trip log, kept fresh while the tab is open. */
function useTripLog(): LoggedTrip[] {
  const [log, setLog] = useState(readTripLog);
  useEffect(() => onTripLogChange(() => setLog(readTripLog())), []);
  return log;
}

const dayName = (start: number) => new Date(start).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'short' });
const trips = (count: number) => (count === 1 ? '1 trip' : `${count} trips`);

// ── The week, day by day ─────────────────────────────────────────────────

/** A bar segment with its top corners rounded. */
function roundedTop(x: number, y: number, width: number, height: number, radius: number): string {
  const r = Math.min(radius, height, width / 2);
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

/** Hours on the chart's top line: the next whole half hour above the busiest day. */
function chartTop(seconds: number): number {
  const half = 30 * 60;
  return Math.max(half, Math.ceil(seconds / half) * half);
}

function WeekChart({ days, today }: { days: DaySummary[]; today: number }) {
  const [picked, setPicked] = useState(() => Math.max(0, days.findIndex((day) => day.start === today)));
  const width = 320;
  const height = 150;
  const base = 124;
  const plot = 104;
  const slot = width / 7;
  const bar = 22;
  const top = chartTop(Math.max(...days.map((day) => day.seconds)));
  const scale = (seconds: number) => (seconds / top) * plot;
  const chosen = days[picked] ?? days[0]!;

  return (
    <section className="week-chart" aria-label="Time travelling each day this week">
      <svg viewBox={`0 0 ${width} ${height}`} className="week-chart-svg" role="img" aria-label={days.map((day) => `${dayName(day.start)}: ${day.trips ? `${trips(day.trips)}, ${durationWords(day.seconds)}` : 'no trips'}`).join('; ')}>
        <line x1="0" x2={width} y1={base - plot} y2={base - plot} className="chart-grid" />
        <line x1="0" x2={width} y1={base - plot / 2} y2={base - plot / 2} className="chart-grid" />
        <text x="2" y={base - plot - 4} className="chart-axis">{durationWords(top)}</text>
        <line x1="0" x2={width} y1={base} y2={base} className="chart-base" />
        {days.map((day, index) => {
          const x = index * slot + (slot - bar) / 2;
          const parts = MODES.filter((mode) => day.byMode[mode].seconds > 0);
          let y = base;
          return (
            <g key={day.start} className={`week-col${index === picked ? ' picked' : ''}${day.start === today ? ' today' : ''}`} onClick={() => { tap(); setPicked(index); }}>
              <rect x={index * slot} y="0" width={slot} height={height} className="chart-hit" />
              {parts.map((mode, part) => {
                const h = Math.max(scale(day.byMode[mode].seconds) - (part ? 2 : 0), 2);
                y -= h + (part ? 2 : 0);
                const last = part === parts.length - 1;
                return last ? <path key={mode} d={roundedTop(x, y, bar, h, 4)} className={`mode-fill ${mode}`} /> : <rect key={mode} x={x} y={y} width={bar} height={h} className={`mode-fill ${mode}`} />;
              })}
              {!parts.length ? <rect x={x} y={base - 2} width={bar} height="2" rx="1" className="chart-empty" /> : null}
              <text x={index * slot + slot / 2} y={height - 6} textAnchor="middle" className="chart-day">{DAY_LETTERS[index]}</text>
            </g>
          );
        })}
      </svg>
      <p className="week-chart-detail" aria-live="polite">
        <strong>{chosen.start === today ? 'Today' : dayName(chosen.start)}</strong>
        {chosen.trips ? ` · ${trips(chosen.trips)} · ${durationWords(chosen.seconds)} · ${distanceWords(chosen.metres)}` : ' · no trips'}
      </p>
      <table className="sr-only">
        <caption>Trips each day this week</caption>
        <thead><tr><th>Day</th><th>Trips</th><th>Time</th><th>Distance</th></tr></thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.start}><td>{dayName(day.start)}</td><td>{day.trips}</td><td>{durationWords(day.seconds)}</td><td>{distanceWords(day.metres)}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// ── How you travelled: a ring with the legend beside it ──────────────────

function ModeRing({ week }: { week: WeekSummary }) {
  const used = MODES.filter((mode) => week.byMode[mode].seconds > 0);
  if (!used.length || week.seconds <= 0) return null;
  const radius = 42;
  const around = 2 * Math.PI * radius;
  const gap = used.length > 1 ? 2.5 : 0;
  let offset = 0;
  return (
    <section className="mode-ring" aria-label="How you travelled this week">
      <svg viewBox="0 0 110 110" className="mode-ring-svg" aria-hidden="true">
        <circle cx="55" cy="55" r={radius} className="ring-track" />
        {used.map((mode) => {
          const length = (week.byMode[mode].seconds / week.seconds) * around;
          const arc = (
            <circle
              key={mode}
              cx="55"
              cy="55"
              r={radius}
              className={`ring-part mode-stroke ${mode}`}
              strokeDasharray={`${Math.max(length - gap, 1)} ${around}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 55 55)"
            />
          );
          offset += length;
          return arc;
        })}
        <text x="55" y="53" textAnchor="middle" className="ring-value">{durationWords(week.seconds)}</text>
        <text x="55" y="68" textAnchor="middle" className="ring-label">travelling</text>
      </svg>
      <ul className="mode-legend">
        {used.map((mode) => (
          <li key={mode}>
            <span className={`mode-badge ${mode}`} aria-hidden="true"><Icon name={MODE_ICON[mode]} /></span>
            <span className="mode-legend-main">
              <span className="mode-legend-name">{MODE_WORDS[mode]} · {Math.round((week.byMode[mode].seconds / week.seconds) * 100)}%</span>
              <span className="mode-legend-figures">{trips(week.byMode[mode].trips)} · {durationWords(week.byMode[mode].seconds)} · {distanceWords(week.byMode[mode].metres)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ── Tiles: this week against last week ───────────────────────────────────

/** Two thin bars, this week over last week, on one scale. */
function Versus({ now, before, format, lowerIsBetter = false }: { now: number; before: number | null; format: (value: number) => string; lowerIsBetter?: boolean }) {
  if (before === null) return null;
  const most = Math.max(now, before, 1);
  const better = lowerIsBetter && before > 0 ? (now < before ? 'good' : now > before ? 'bad' : '') : '';
  return (
    <div className="versus">
      <div className="versus-row">
        <span className="versus-label">This week</span>
        <span className="versus-track"><span className={`versus-bar now ${better}`} style={{ width: `${(now / most) * 100}%` }} /></span>
      </div>
      <div className="versus-row">
        <span className="versus-label">Last week</span>
        <span className="versus-track"><span className="versus-bar before" style={{ width: `${(before / most) * 100}%` }} /></span>
        <span className="versus-value">{format(before)}</span>
      </div>
    </div>
  );
}

function Tile({ icon, label, value, children, wide = false }: { icon: string; label: string; value: string; children?: ReactNode; wide?: boolean }) {
  return (
    <li className={`dash-tile${wide ? ' wide' : ''}`}>
      <span className="dash-tile-head"><span className="dash-tile-icon" aria-hidden="true"><Icon name={icon} /></span>{label}</span>
      <span className="dash-tile-value">{value}</span>
      {children}
    </li>
  );
}

/** "Your drive", "Both drives", "All 4 drives", "3 of 4 drives". */
export function drivesWords(known: number, drives: number): string {
  if (known < drives) return `${known} of ${drives} drives`;
  return drives === 1 ? 'Your drive' : drives === 2 ? 'Both drives' : `All ${drives} drives`;
}

function Tiles({ thisWeek, lastWeek }: { thisWeek: WeekSummary; lastWeek: WeekSummary }) {
  const hasLast = lastWeek.trips > 0;
  const driveSeconds = thisWeek.byMode.drive.seconds;
  return (
    <ul className="dash-tiles">
      <Tile icon="directions" label="Trips" value={String(thisWeek.trips)}>
        <Versus now={thisWeek.trips} before={hasLast ? lastWeek.trips : null} format={String} />
      </Tile>
      <Tile icon="pin" label="Distance" value={distanceWords(thisWeek.metres)}>
        <Versus now={thisWeek.metres} before={hasLast ? lastWeek.metres : null} format={distanceWords} />
      </Tile>
      {thisWeek.drives ? (
        <Tile icon="alert" label="Lost to traffic" value={thisWeek.trafficDelaySeconds === null ? 'Not known' : durationWords(thisWeek.trafficDelaySeconds)} wide>
          {thisWeek.trafficDelaySeconds !== null && driveSeconds > 0 ? (
            <>
              <span className="traffic-meter" aria-hidden="true">
                <span className="traffic-meter-moving" style={{ flexGrow: Math.max(driveSeconds - thisWeek.trafficDelaySeconds, 0) }} />
                <span className="traffic-meter-lost" style={{ flexGrow: Math.min(thisWeek.trafficDelaySeconds, driveSeconds) }} />
              </span>
              <span className="dash-tile-sub">
                {durationWords(thisWeek.trafficDelaySeconds)} of {durationWords(driveSeconds)} driving · {drivesWords(thisWeek.trafficKnown, thisWeek.drives).toLowerCase()}, as the traffic was when you set off
              </span>
              <Versus now={thisWeek.trafficDelaySeconds} before={lastWeek.trafficDelaySeconds} format={durationWords} lowerIsBetter />
            </>
          ) : (
            <span className="dash-tile-sub">The routes this week gave no traffic delay.</span>
          )}
        </Tile>
      ) : null}
      {thisWeek.overPlanSeconds !== null ? (
        <Tile icon="history" label="Against the plan" value={Math.abs(thisWeek.overPlanSeconds) < 60 ? 'On time' : `${thisWeek.overPlanSeconds > 0 ? '+' : '−'}${durationWords(thisWeek.overPlanSeconds)}`}>
          <span className={`plan-chip ${Math.abs(thisWeek.overPlanSeconds) < 60 ? 'good' : thisWeek.overPlanSeconds > 0 ? 'late' : 'good'}`}>
            {Math.abs(thisWeek.overPlanSeconds) < 60 ? '✓ As planned' : thisWeek.overPlanSeconds > 0 ? '▲ Slower' : '▼ Quicker'}
          </span>
          <span className="dash-tile-sub">Average over {trips(thisWeek.planKnown)} you finished</span>
        </Tile>
      ) : null}
    </ul>
  );
}

// ── Spend: fuel, fares and tolls ─────────────────────────────────────────

interface SpendPart {
  key: 'fuel' | 'fare' | 'toll';
  label: string;
  icon: string;
  now: number | null;
  before: number | null;
  /** What it counts, or why it is not known. */
  note: string;
}

export function spendParts(thisWeek: WeekSummary, lastWeek: WeekSummary, electric: boolean): SpendPart[] {
  const parts: SpendPart[] = [];
  if (thisWeek.drives) {
    parts.push({
      key: 'fuel',
      label: 'Petrol',
      icon: 'fuel',
      now: thisWeek.fuelCents,
      before: lastWeek.fuelCents,
      note: electric ? 'Charging costs are not counted yet' : thisWeek.fuelCents === null ? 'No fuel price was showing when these drives began' : `${drivesWords(thisWeek.fuelKnown, thisWeek.drives)}, at your car's use and the price then`,
    });
    parts.push({
      key: 'toll',
      label: 'Tolls',
      icon: 'drive',
      now: thisWeek.tollCents,
      before: lastWeek.tollCents,
      note: thisWeek.tollCents === null ? 'The routes did not say what their tolls cost' : `${drivesWords(thisWeek.tollKnown, thisWeek.drives)}, as the route was when you set off`,
    });
  }
  if (thisWeek.rides) {
    parts.push({
      key: 'fare',
      label: 'Public transport',
      icon: 'public_transport',
      now: thisWeek.fareCents,
      before: lastWeek.fareCents,
      note: thisWeek.fareCents === null ? 'The fares were not known' : `${thisWeek.fareKnown === thisWeek.rides ? (thisWeek.rides === 1 ? 'Your ride' : `All ${thisWeek.rides} rides`) : `${thisWeek.fareKnown} of ${thisWeek.rides} rides`}, Opal fare as planned (before any daily or weekly cap)`,
    });
  }
  return parts;
}

function Spend({ thisWeek, lastWeek, electric }: { thisWeek: WeekSummary; lastWeek: WeekSummary; electric: boolean }) {
  const parts = spendParts(thisWeek, lastWeek, electric);
  if (!parts.length) return null;
  const known = parts.filter((part) => part.now !== null && part.now > 0);
  const total = thisWeek.spendCents;
  return (
    <section className="spend" aria-label="What you spent this week">
      <div className="spend-head">
        <span className="dash-tile-head"><span className="dash-tile-icon" aria-hidden="true"><Icon name="fuel" /></span>Spent this week</span>
        <span className="spend-total">{total === null ? 'Not known' : dollarsWords(total)}</span>
        {total !== null && lastWeek.spendCents !== null ? (
          <span className={`spend-change ${total < lastWeek.spendCents ? 'good' : total > lastWeek.spendCents ? 'bad' : ''}`}>
            {total === lastWeek.spendCents ? 'Same as last week' : `${total > lastWeek.spendCents ? '▲' : '▼'} ${dollarsWords(Math.abs(total - lastWeek.spendCents))} vs last week (${dollarsWords(lastWeek.spendCents)})`}
          </span>
        ) : null}
      </div>
      {known.length && total ? (
        <div className="spend-bar" aria-hidden="true">
          {known.map((part) => (
            <span key={part.key} className={`spend-part ${part.key}`} style={{ flexGrow: part.now ?? 0 }} />
          ))}
        </div>
      ) : null}
      <ul className="spend-list">
        {parts.map((part) => (
          <li key={part.key}>
            <span className={`spend-swatch ${part.key}`} aria-hidden="true"><Icon name={part.icon} /></span>
            <span className="spend-main">
              <span className="spend-name">{part.label}</span>
              <span className="spend-note">{part.note}</span>
            </span>
            <span className="spend-figures">
              <strong>{part.now === null ? 'Not known' : dollarsWords(part.now)}</strong>
              {part.before !== null ? <span>last week {dollarsWords(part.before)}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      {thisWeek.unpriced ? <p className="faint spend-unpriced">{thisWeek.unpriced === 1 ? '1 trip has' : `${thisWeek.unpriced} trips have`} a cost that was not known, so the total may be low.</p> : null}
    </section>
  );
}

// ── Safety ───────────────────────────────────────────────────────────────

/** Help in an emergency, and how safely this week's driving went. */
export function SafetyCard({ week }: { week: WeekSummary | null }) {
  const { fix } = useLocation();
  const share = useLiveShare(fix);
  const [sharing, setSharing] = useState(false);
  const where = fix ? `${Math.abs(fix.lat).toFixed(5)}° ${fix.lat < 0 ? 'S' : 'N'}, ${Math.abs(fix.lng).toFixed(5)}° ${fix.lng < 0 ? 'W' : 'E'}` : null;
  return (
    <Card title="Safety" className="safety-card">
      <div className="safety-actions">
        <a className="sos-btn" href="tel:000" onClick={() => tap()}>
          <span className="sos-icon" aria-hidden="true"><Icon name="alert" /></span>
          <span><strong>Call 000</strong><small>Police, fire, ambulance</small></span>
        </a>
        <button type="button" className={`safety-share${share ? ' on' : ''}`} onClick={() => { tap(); setSharing((open) => !open); }}>
          <span className="sos-icon" aria-hidden="true"><Icon name="share" /></span>
          <span><strong>{share ? 'Sharing your location' : 'Share my location'}</strong><small>{share ? 'Tap to send or stop' : 'Send a live map link'}</small></span>
        </button>
      </div>
      {where ? (
        <p className="safety-where">
          <Icon name="pin" />
          <span>
            You are at <strong>{where}</strong>
            {fix && fix.accuracy > 50 ? ` (within about ${Math.round(fix.accuracy)} m)` : ''}. Read this out if asked where you are.
          </span>
        </p>
      ) : (
        <p className="faint">Your position shows here once the phone has a fix, ready to read out in an emergency.</p>
      )}
      {sharing ? <ShareSheet share={share} fix={fix} onClose={() => setSharing(false)} /> : null}
      {week && week.drives ? (
        <ul className="safety-stats">
          <li className={week.speedWarnings ? 'warn' : 'good'}>
            <span className="safety-stat-value">{week.speedWarnings ? String(week.speedWarnings) : '✓'}</span>
            <span className="safety-stat-label">{week.speedWarnings ? (week.speedWarnings === 1 ? 'speed warning this week' : 'speed warnings this week') : 'No speed warnings this week'}</span>
          </li>
          <li className={week.longestStintSeconds >= 2 * 3600 ? 'warn' : 'good'}>
            <span className="safety-stat-value">{week.longestStintSeconds >= 60 ? durationWords(week.longestStintSeconds) : '—'}</span>
            <span className="safety-stat-label">longest at the wheel without a break{week.longestStintSeconds >= 2 * 3600 ? ' (over 2 hours)' : ''}</span>
          </li>
          <li className={week.breakReminders ? 'warn' : 'good'}>
            <span className="safety-stat-value">{week.breakReminders ? String(week.breakReminders) : '✓'}</span>
            <span className="safety-stat-label">{week.breakReminders ? (week.breakReminders === 1 ? 'break reminder' : 'break reminders') : 'No break reminders needed'}</span>
          </li>
        </ul>
      ) : null}
      <p className="faint">While driving, MoveAU says when you are 10 km/h or more over the limit, and reminds you to take a 15-minute break every 2 hours. Your position is only sent if you choose to share it.</p>
    </Card>
  );
}

/**
 * The top of the Dashboard tab: this week's travel as pictures, worked out on
 * this phone from the trip log. Nothing here is sent anywhere.
 */
export function WeekDashboard({ electric = false }: { electric?: boolean }) {
  const log = useTripLog();
  const [confirming, setConfirming] = useState(false);
  const now = Date.now();
  const { thisWeek, lastWeek, from } = thisAndLastWeek(log, now);
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);

  if (!log.length) {
    return (
      <Card title="Your week" className="dash-card">
        <div className="dash-empty">
          <span className="dash-empty-icons" aria-hidden="true">
            {MODES.map((mode) => (
              <span key={mode} className={`mode-badge ${mode}`}><Icon name={MODE_ICON[mode]} /></span>
            ))}
          </span>
          <p><strong>Your travel will show here.</strong></p>
          <p className="faint">Tap Start on directions, or Live on a public transport journey. Each trip of 200 m or more fills in this week's charts.</p>
          <p className="faint">Kept on this phone only. No places or positions are kept.</p>
        </div>
      </Card>
    );
  }

  return (
    <Card title="Your week" className="dash-card">
      <WeekChart days={daysOfWeek(log, from)} today={midnight.getTime()} />
      {thisWeek.trips ? (
        <>
          <ModeRing week={thisWeek} />
          <Spend thisWeek={thisWeek} lastWeek={lastWeek} electric={electric} />
          <Tiles thisWeek={thisWeek} lastWeek={lastWeek} />
        </>
      ) : (
        <p className="faint">
          No trips yet this week.
          {lastWeek.trips ? ` Last week: ${trips(lastWeek.trips)}, ${durationWords(lastWeek.seconds)}, ${distanceWords(lastWeek.metres)}.` : ''}
        </p>
      )}
      <div className="dash-foot">
        <span className="faint">Kept on this phone only: no places or positions.</span>
        {confirming ? (
          <span className="dash-clear">
            <span>Delete every trip?</span>
            <button type="button" className="btn-outline small" onClick={() => { tap(); clearTripLog(); setConfirming(false); }}>Delete</button>
            <button type="button" className="btn-outline small" onClick={() => setConfirming(false)}>Keep</button>
          </span>
        ) : (
          <button type="button" className="btn-outline small" onClick={() => setConfirming(true)}>Clear trips</button>
        )}
      </div>
    </Card>
  );
}
