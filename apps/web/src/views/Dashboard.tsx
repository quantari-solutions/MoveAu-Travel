import { useEffect, useState, type ReactNode } from 'react';
import { Card, Icon } from '../components';
import { headlines, lastWeekToDate, pickTip, relevantSections, type Headline, type Tip, type TipAction } from '../insights';
import { planLine, useMorningPlan } from '../morning';
import { requestProfile } from '../profileNav';
import { DEFAULT_DASHBOARD, dashboardLayout, type DashboardLayout, type DashSection, type Settings } from '../settings';
import { isGuiding, useLocation } from '../location';
import { costPerKm, forecastWeek, hourWords, leaveInsight, type WeekForecast } from '../forecast';
import { arcPath, axisTop, recentWeeks, ringSegments, type WeekOf } from '../charts';
import { useLiveShare } from '../liveShare';
import { ShareSheet } from './ShareSheet';
import { tap } from '../native';
import {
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
  rideIcon,
  spendIcon,
} from '../tripLog';

/** Stacking and legend order; each way of travel keeps its colour everywhere (see .mode-* in styles.css). */
const MODES: TripMode[] = ['drive', 'transit', 'walk', 'cycle'];
const MODE_WORDS: Record<TripMode, string> = { drive: 'Driving', transit: 'Public transport', walk: 'Walking', cycle: 'Cycling' };
const MODE_ICON: Record<TripMode, string> = { drive: 'drive', transit: 'public_transport', walk: 'walk', cycle: 'cycle' };
/** Round a ring the last part meets the first, so cycling's orange is kept away from driving's yellow. */
const RING_MODES: TripMode[] = ['drive', 'transit', 'cycle', 'walk'];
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

// ── Ring charts: a whole and its parts, tapped to read one part ─────────

interface RingPart {
  key: string;
  label: string;
  value: number;
  /** Colours the arc: a stroke class from styles.css. */
  stroke: string;
}

/**
 * A ring of up to a handful of parts. Tapping a part (or its line in the list
 * beside it) picks it: the arc thickens and the middle reads that part. The
 * middle is given by the caller, so the words stay in text colours. The arcs
 * sweep in when first drawn, unless the phone asks for less motion.
 */
function Ring({ parts, picked, onPick, label, children }: { parts: RingPart[]; picked: string | null; onPick: (key: string | null) => void; label: string; children: ReactNode }) {
  const size = 148;
  const radius = 58;
  const segments = ringSegments(parts.map((part) => part.value));
  return (
    <div className="ring">
      <svg viewBox={`0 0 ${size} ${size}`} className="ring-svg" role="group" aria-label={label}>
        <defs>
          <pattern id="ring-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" className="ring-hatch-ground" />
            <rect width="3" height="6" className="ring-hatch-line" />
          </pattern>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={radius} className="ring-track" />
        {parts.map((part, index) => {
          const segment = segments[index]!;
          if (segment.share <= 0) return null;
          const d = arcPath(size / 2, size / 2, radius, segment.start, segment.end);
          const on = picked === part.key;
          const pick = () => { tap(); onPick(on ? null : part.key); };
          return (
            <g key={part.key} className={`ring-part${on ? ' picked' : picked ? ' dimmed' : ''}`}>
              <path d={d} pathLength={1} className={`ring-arc ${part.stroke}`} style={{ animationDelay: `${index * 90}ms` }} />
              <path
                d={d}
                className="ring-hit"
                role="button"
                tabIndex={0}
                aria-pressed={on}
                aria-label={`${part.label}: ${Math.round(segment.share * 100)} percent`}
                onClick={pick}
                onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(); } }}
              />
            </g>
          );
        })}
      </svg>
      <div className="ring-middle" aria-live="polite">{children}</div>
    </div>
  );
}

// ── How you travelled: a ring, and a line each ──────────────────────────

function ModeRing({ week, title }: { week: WeekSummary; title: string | null }) {
  const [picked, setPicked] = useState<string | null>(null);
  const used = RING_MODES.filter((mode) => week.byMode[mode].seconds > 0);
  if (!used.length || week.seconds <= 0) return <p className="faint ring-none">No trips were recorded{title ? ` in ${title}` : ' this week'}.</p>;
  const share = (mode: TripMode) => Math.round((week.byMode[mode].seconds / week.seconds) * 100);
  const chosen = used.find((mode) => mode === picked) ?? null;
  return (
    <section className="ring-block" aria-label={`How you travelled${title ? ` in ${title}` : ' this week'}`}>
      <Ring parts={used.map((mode) => ({ key: mode, label: MODE_WORDS[mode], value: week.byMode[mode].seconds, stroke: `mode-stroke ${mode}` }))} picked={chosen} onPick={setPicked} label="Share of your travelling time by way of travel">
        {chosen ? (
          <>
            <strong>{share(chosen)}%</strong>
            <span>{MODE_WORDS[chosen]}</span>
            <small>{durationWords(week.byMode[chosen].seconds)}</small>
          </>
        ) : (
          <>
            <strong>{durationWords(week.seconds)}</strong>
            <span>travelling</span>
            <small>{trips(week.trips)}</small>
          </>
        )}
      </Ring>
      <ul className="mode-bar-list ring-list">
        {used.map((mode) => (
          <li key={mode} className={chosen === mode ? 'picked' : ''}>
            <button type="button" className="ring-row" aria-pressed={chosen === mode} onClick={() => { tap(); setPicked(chosen === mode ? null : mode); }}>
              <span className={`mode-badge ${mode}`} aria-hidden="true"><Icon name={mode === 'transit' ? rideIcon(week) : MODE_ICON[mode]} /></span>
              <span className="mode-bar-name">{MODE_WORDS[mode]}</span>
              <span className="mode-bar-share">{share(mode)}%</span>
              <span className="mode-bar-figures">{trips(week.byMode[mode].trips)} · {durationWords(week.byMode[mode].seconds)} · {distanceWords(week.byMode[mode].metres)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ── Six weeks: tap a week to look at it ─────────────────────────────────

const weekName = (week: WeekOf) => (week.current ? 'This week' : `Week of ${new Date(week.from).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}`);

function Trend({ weeks, picked, onPick }: { weeks: WeekOf[]; picked: number; onPick: (index: number) => void }) {
  const width = 320;
  const height = 150;
  const base = 122;
  const plot = 100;
  const slot = width / weeks.length;
  const bar = 26;
  const top = axisTop(Math.max(...weeks.map((week) => week.summary.seconds)), 60 * 60);
  const scale = (seconds: number) => (seconds / top) * plot;
  const chosen = weeks[picked] ?? weeks[weeks.length - 1]!;
  return (
    <section className="week-chart trend" aria-label="Time travelling in each of the last six weeks">
      <svg viewBox={`0 0 ${width} ${height}`} className="week-chart-svg" role="group" aria-label="Six weeks of travelling time. Pick a week to look at it.">
        <line x1="0" x2={width} y1={base - plot} y2={base - plot} className="chart-grid" />
        <line x1="0" x2={width} y1={base - plot / 2} y2={base - plot / 2} className="chart-grid" />
        <text x="2" y={base - plot - 4} className="chart-axis">{durationWords(top)}</text>
        <line x1="0" x2={width} y1={base} y2={base} className="chart-base" />
        {weeks.map((week, index) => {
          const x = index * slot + (slot - bar) / 2;
          const parts = MODES.filter((mode) => week.summary.byMode[mode].seconds > 0);
          let y = base;
          const pick = () => { tap(); onPick(index); };
          return (
            <g
              key={week.from}
              className={`week-col${index === picked ? ' picked' : ''}${week.current ? ' today' : ''}`}
              role="button"
              tabIndex={0}
              aria-pressed={index === picked}
              aria-label={`${weekName(week)}: ${week.summary.trips ? `${trips(week.summary.trips)}, ${durationWords(week.summary.seconds)}` : 'no trips'}`}
              onClick={pick}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(); } }}
            >
              <rect x={index * slot} y="0" width={slot} height={height} className="chart-hit" />
              {parts.map((mode, part) => {
                const h = Math.max(scale(week.summary.byMode[mode].seconds) - (part ? 2 : 0), 2);
                y -= h + (part ? 2 : 0);
                const last = part === parts.length - 1;
                return last ? <path key={mode} d={roundedTop(x, y, bar, h, 4)} className={`mode-fill ${mode} grow`} style={{ animationDelay: `${index * 60}ms` }} /> : <rect key={mode} x={x} y={y} width={bar} height={h} className={`mode-fill ${mode} grow`} style={{ animationDelay: `${index * 60}ms` }} />;
              })}
              {!parts.length ? <rect x={x} y={base - 2} width={bar} height="2" rx="1" className="chart-empty" /> : null}
              <text x={index * slot + slot / 2} y={height - 6} textAnchor="middle" className="chart-day">{week.current ? 'Now' : new Date(week.from).toLocaleDateString('en-AU', { day: 'numeric', month: 'numeric' })}</text>
            </g>
          );
        })}
      </svg>
      <p className="week-chart-detail" aria-live="polite">
        <strong>{weekName(chosen)}</strong>
        {chosen.summary.trips ? ` · ${trips(chosen.summary.trips)} · ${durationWords(chosen.summary.seconds)} · ${distanceWords(chosen.summary.metres)}${chosen.summary.spendCents !== null ? ` · ${dollarsWords(chosen.summary.spendCents)}` : ''}` : ' · no trips'}
      </p>
      <ul className="chart-legend" aria-hidden="true">
        {MODES.filter((mode) => weeks.some((week) => week.summary.byMode[mode].seconds > 0)).map((mode) => (
          <li key={mode}><span className={`chart-key mode-fill ${mode}`} />{MODE_WORDS[mode]}</li>
        ))}
      </ul>
      <table className="sr-only">
        <caption>Trips in each of the last six weeks</caption>
        <thead><tr><th>Week</th><th>Trips</th><th>Time</th><th>Distance</th></tr></thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week.from}><td>{weekName(week)}</td><td>{week.summary.trips}</td><td>{durationWords(week.summary.seconds)}</td><td>{distanceWords(week.summary.metres)}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// ── The week ahead: an estimate from the traveller's own past weeks ─────

const range = (figure: { low: number; high: number }, words: (value: number) => string) => (words(figure.low) === words(figure.high) ? null : `usually ${words(figure.low)} to ${words(figure.high)}`);

function ForecastChart({ forecast }: { forecast: WeekForecast }) {
  const [picked, setPicked] = useState(() => Math.max(0, forecast.days.findIndex((day) => day.when === 'today')));
  const width = 320;
  const height = 132;
  const base = 106;
  const plot = 86;
  const slot = width / 7;
  const bar = 22;
  const top = axisTop(Math.max(...forecast.days.map((day) => day.seconds + day.expectedSeconds)));
  const scale = (seconds: number) => (seconds / top) * plot;
  const chosen = forecast.days[picked] ?? forecast.days[0]!;
  const words = (day: WeekForecast['days'][number]) =>
    day.when === 'past'
      ? day.seconds ? durationWords(day.seconds) : 'no trips'
      : `${day.seconds ? `${durationWords(day.seconds)} so far` : 'nothing yet'}${day.expectedSeconds >= 60 ? `, about ${durationWords(day.expectedSeconds)} ${day.seconds ? 'more ' : ''}expected` : ', nothing more expected'}`;
  return (
    <section className="week-chart forecast-chart" aria-label="This week: what has happened and what is expected">
      <svg viewBox={`0 0 ${width} ${height}`} className="week-chart-svg" role="group" aria-label="Time travelling each day: done, and expected. Pick a day to read it.">
        <line x1="0" x2={width} y1={base - plot} y2={base - plot} className="chart-grid" />
        <text x="2" y={base - plot - 4} className="chart-axis">{durationWords(top)}</text>
        <line x1="0" x2={width} y1={base} y2={base} className="chart-base" />
        {forecast.days.map((day, index) => {
          const x = index * slot + (slot - bar) / 2;
          const done = day.seconds > 0 ? Math.max(scale(day.seconds), 2) : 0;
          const more = day.expectedSeconds >= 60 ? Math.max(scale(day.expectedSeconds) - (done ? 2 : 0), 3) : 0;
          const pick = () => { tap(); setPicked(index); };
          return (
            <g key={day.start} className={`week-col${index === picked ? ' picked' : ''}${day.when === 'today' ? ' today' : ''}`} role="button" tabIndex={0} aria-pressed={index === picked} aria-label={`${dayName(day.start)}: ${words(day)}`} onClick={pick} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(); } }}>
              <rect x={index * slot} y="0" width={slot} height={height} className="chart-hit" />
              {done ? (more ? <rect x={x} y={base - done} width={bar} height={done} className="forecast-done" /> : <path d={roundedTop(x, base - done, bar, done, 4)} className="forecast-done" />) : null}
              {more ? <path d={roundedTop(x + 0.75, base - done - (done ? 2 : 0) - more, bar - 1.5, more, 4)} className="forecast-more" /> : null}
              {!done && !more ? <rect x={x} y={base - 2} width={bar} height="2" rx="1" className="chart-empty" /> : null}
              <text x={index * slot + slot / 2} y={height - 8} textAnchor="middle" className="chart-day">{DAY_LETTERS[index]}</text>
            </g>
          );
        })}
      </svg>
      <p className="week-chart-detail" aria-live="polite"><strong>{chosen.when === 'today' ? 'Today' : dayName(chosen.start)}</strong> · {words(chosen)}</p>
      <ul className="chart-legend" aria-hidden="true">
        <li><span className="chart-key forecast-done-key" />Done</li>
        <li><span className="chart-key forecast-more-key" />Expected</li>
      </ul>
      <table className="sr-only">
        <caption>This week, day by day: done and expected</caption>
        <thead><tr><th>Day</th><th>Done</th><th>Still expected</th></tr></thead>
        <tbody>{forecast.days.map((day) => <tr key={day.start}><td>{dayName(day.start)}</td><td>{durationWords(day.seconds)}</td><td>{day.when === 'past' ? 'None' : durationWords(day.expectedSeconds)}</td></tr>)}</tbody>
      </table>
    </section>
  );
}

/**
 * The week ahead. Everything here is an estimate from the traveller's own
 * past weeks, and says so; nothing is shown until there are two to go on.
 */
function WeekAhead({ log, budget }: { log: LoggedTrip[]; budget: number | null }) {
  const now = Date.now();
  const forecast = forecastWeek(log, now);
  if (!forecast.ready) {
    return <p className="faint forecast-wait">Your forecast starts after {forecast.needed === 1 ? 'one more full week' : 'two full weeks'} of recorded trips. It is worked out on this phone from your own weeks, and nothing is sent anywhere.</p>;
  }
  const leave = leaveInsight(log, now);
  const perKm = costPerKm(log, now);
  const overBudget = forecast.cents && budget !== null && budget > 0 ? forecast.cents.likely - Math.round(budget * 100) : null;
  const timeRange = range(forecast.seconds, durationWords);
  const centsRange = forecast.cents ? range(forecast.cents, dollarsWords) : null;
  const drive = perKm.find((item) => item.mode === 'drive');
  const ride = perKm.find((item) => item.mode === 'transit');
  return (
    <div className="forecast">
      <ul className="kpis forecast-kpis">
        <li className="kpi">
          <span className="kpi-label"><span className="kpi-icon" aria-hidden="true"><Icon name="history" /></span>By Sunday, about</span>
          <span className="kpi-value">{durationWords(forecast.seconds.likely)}</span>
          <span className="kpi-change neutral">{timeRange ?? `${distanceWords(forecast.metres.likely)} travelled`}</span>
        </li>
        {forecast.cents ? (
          <li className="kpi">
            <span className="kpi-label"><span className="kpi-icon" aria-hidden="true"><Icon name="fuel" /></span>Likely spend</span>
            <span className="kpi-value">{dollarsWords(forecast.cents.likely)}</span>
            <span className={`kpi-change ${overBudget === null ? 'neutral' : overBudget > 0 ? 'bad' : 'good'}`}>
              {overBudget === null ? (centsRange ?? 'from the costs that were known') : overBudget > 0 ? `▲ ${dollarsWords(overBudget)} over your budget` : `✓ ${dollarsWords(-overBudget)} inside your budget`}
            </span>
          </li>
        ) : null}
      </ul>
      <ForecastChart forecast={forecast} />
      <ul className="forecast-notes">
        {forecast.busiest ? (
          <li><span className="forecast-note-icon" aria-hidden="true"><Icon name="trips" /></span><span><strong>{new Date(forecast.busiest.start).toLocaleDateString('en-AU', { weekday: 'long' })} looks like your biggest day still to come</strong>, at about {durationWords(forecast.busiest.seconds)} of travel.</span></li>
        ) : null}
        {leave ? (
          <li><span className="forecast-note-icon" aria-hidden="true"><Icon name="drive" /></span><span><strong>Setting off around {hourWords(leave.betterHour)} has cost you less time.</strong> Your weekday drives that began in the hour from {hourWords(leave.usualHour)} lost about {durationWords(leave.usualDelaySeconds)} each to traffic; those from {hourWords(leave.betterHour)} lost about {leave.betterDelaySeconds < 60 ? 'none' : durationWords(leave.betterDelaySeconds)}. That is from {leave.usualDrives + leave.betterDrives} of your own drives.</span></li>
        ) : null}
        {drive || ride ? (
          <li><span className="forecast-note-icon" aria-hidden="true"><Icon name="chart" /></span><span><strong>What a kilometre costs you:</strong> {[drive ? `${drive.centsPerKm}c by car (fuel and tolls, ${drive.trips} drives)` : null, ride ? `${ride.centsPerKm}c by public transport (${ride.trips} rides)` : null].filter(Boolean).join(', ')}.{drive && ride && Math.abs(drive.centsPerKm - ride.centsPerKm) >= 1 ? ` ${drive.centsPerKm > ride.centsPerKm ? 'Public transport' : 'The car'} has been the cheaper way for you, by ${Math.round(Math.abs(drive.centsPerKm - ride.centsPerKm))}c a kilometre.` : ''}</span></li>
        ) : null}
        {forecast.usualWeek.seconds >= 30 * 60 ? (
          <li><span className="forecast-note-icon" aria-hidden="true"><Icon name="history" /></span><span><strong>Over a year at this pace:</strong> about {Math.round((forecast.usualWeek.seconds * 52) / 3600)} hours travelling{forecast.usualWeek.cents ? ` and about $${Math.round((forecast.usualWeek.cents * 52) / 100).toLocaleString('en-AU')} in known costs` : ''}.</span></li>
        ) : null}
      </ul>
      <p className="faint forecast-basis">An estimate from your last {forecast.weeks} full weeks, worked out on this phone. It is not a promise, and nothing is sent anywhere.</p>
    </div>
  );
}

// ── Live: what is happening now ─────────────────────────────────────────

/** A line that moves with the traveller: their speed while moving, a trip under way, or today so far. */
function LiveStrip({ log }: { log: LoggedTrip[] }) {
  const { fix } = useLocation();
  // The clock ticks so "today" rolls over and the line never goes stale while the tab is open.
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const today = log.filter((trip) => trip.startedAt >= midnight.getTime());
  const metres = today.reduce((sum, trip) => sum + trip.metres, 0);
  const moving = fix && fix.speed !== null && fix.speed >= 1 && Date.now() - fix.at < 15_000 ? Math.round(fix.speed * 3.6) : null;
  const words = isGuiding()
    ? 'Trip under way. It is added here when you finish.'
    : moving !== null
      ? `On the move at ${moving} km/h`
      : today.length
        ? `Today: ${trips(today.length)}, ${distanceWords(metres)}`
        : 'No trips yet today';
  return (
    <p className={`live-strip${moving !== null || isGuiding() ? ' moving' : ''}`} role="status">
      <span className="live-dot" aria-hidden="true" />
      <strong>Live</strong>
      <span>{words}</span>
    </p>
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
  const driveSeconds = thisWeek.byMode.drive.seconds;
  return (
    <ul className="dash-tiles">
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
      icon: rideIcon(thisWeek),
      now: thisWeek.fareCents,
      before: lastWeek.fareCents,
      note: thisWeek.fareCents === null ? 'The fares were not known' : `${thisWeek.fareKnown === thisWeek.rides ? (thisWeek.rides === 1 ? 'Your ride' : `All ${thisWeek.rides} rides`) : `${thisWeek.fareKnown} of ${thisWeek.rides} rides`}, Opal fare as planned (before any daily or weekly cap)`,
    });
  }
  return parts;
}

function Spend({ thisWeek, lastWeek, electric }: { thisWeek: WeekSummary; lastWeek: WeekSummary; electric: boolean }) {
  const [picked, setPicked] = useState<string | null>(null);
  const parts = spendParts(thisWeek, lastWeek, electric);
  if (!parts.length) return null;
  const known = parts.filter((part) => part.now !== null && part.now > 0);
  const total = thisWeek.spendCents;
  const chosen = known.find((part) => part.key === picked) ?? null;
  return (
    <section className="spend" aria-label="What you spent this week">
      <div className="spend-head">
        <span className="dash-tile-head"><span className="dash-tile-icon" aria-hidden="true"><Icon name={spendIcon(thisWeek)} /></span>Spent this week</span>
        <span className="spend-total">{total === null ? 'Not known' : dollarsWords(total)}</span>
        {total !== null && lastWeek.spendCents !== null ? (
          <span className={`spend-change ${total < lastWeek.spendCents ? 'good' : total > lastWeek.spendCents ? 'bad' : ''}`}>
            {total === lastWeek.spendCents ? 'Same as this time last week' : `${total > lastWeek.spendCents ? '▲' : '▼'} ${dollarsWords(Math.abs(total - lastWeek.spendCents))} vs this time last week (${dollarsWords(lastWeek.spendCents)})`}
          </span>
        ) : null}
      </div>
      {known.length > 1 && total ? (
        <Ring parts={known.map((part) => ({ key: part.key, label: part.label, value: part.now ?? 0, stroke: `spend-stroke ${part.key}` }))} picked={chosen?.key ?? null} onPick={setPicked} label="What your spending went on">
          {chosen ? (
            <>
              <strong>{dollarsWords(chosen.now ?? 0)}</strong>
              <span>{chosen.label}</span>
              <small>{Math.round(((chosen.now ?? 0) / total) * 100)}% of the total</small>
            </>
          ) : (
            <>
              <strong>{dollarsWords(total)}</strong>
              <span>this week</span>
            </>
          )}
        </Ring>
      ) : null}
      <ul className="spend-list">
        {parts.map((part) => (
          <li key={part.key} className={chosen?.key === part.key ? 'picked' : ''} onClick={() => { if (part.now) { tap(); setPicked(chosen?.key === part.key ? null : part.key); } }}>
            <span className={`spend-swatch ${part.key}`} aria-hidden="true"><Icon name={part.icon} /></span>
            <span className="spend-main">
              <span className="spend-name">{part.label}</span>
              <span className="spend-note">{part.note}</span>
            </span>
            <span className="spend-figures">
              <strong>{part.now === null ? 'Not known' : dollarsWords(part.now)}</strong>
              {part.before !== null ? <span>by now last week {dollarsWords(part.before)}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      {thisWeek.unpriced ? <p className="faint spend-unpriced">{thisWeek.unpriced === 1 ? '1 trip has' : `${thisWeek.unpriced} trips have`} a cost that was not known, so the total may be low.</p> : null}
    </section>
  );
}

// ── Safety ───────────────────────────────────────────────────────────────

/** Help in an emergency: two big buttons, and where you are to read out. */
function SafetyActions() {
  const { fix } = useLocation();
  const share = useLiveShare();
  const [sharing, setSharing] = useState(false);
  const where = fix ? `${Math.abs(fix.lat).toFixed(5)}° ${fix.lat < 0 ? 'S' : 'N'}, ${Math.abs(fix.lng).toFixed(5)}° ${fix.lng < 0 ? 'W' : 'E'}` : null;
  return (
    <>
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
          <span>You are at <strong>{where}</strong>{fix && fix.accuracy > 50 ? ` (within about ${Math.round(fix.accuracy)} m)` : ''}</span>
        </p>
      ) : null}
      {sharing ? <ShareSheet share={share} fix={fix} onClose={() => setSharing(false)} /> : null}
    </>
  );
}

function SafetyStats({ week }: { week: WeekSummary }) {
  return (
    <>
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
      <p className="faint">While driving, MoveAU says when you are 10 km/h or more over the limit, and reminds you to take a 15-minute break every 2 hours.</p>
    </>
  );
}

// ── The Dashboard ────────────────────────────────────────────────────────

const SECTION_WORDS: Record<DashSection, string> = {
  today: 'Today',
  numbers: 'This week',
  forecast: 'Your week ahead',
  tip: 'For you',
  modes: 'How you travelled',
  safety: 'Safety',
  details: 'Details',
  nearby: 'Near you now',
  places: 'Saved places',
};

function Numbers({ list }: { list: Headline[] }) {
  return (
    <ul className="kpis">
      {list.map((item) => (
        <li key={item.key} className="kpi">
          <span className="kpi-label"><span className="kpi-icon" aria-hidden="true"><Icon name={item.icon} /></span>{item.label}</span>
          <span className="kpi-value">{item.value}</span>
          {item.change ? <span className={`kpi-change ${item.change.tone}`}>{item.change.text}</span> : <span className="kpi-change neutral">This week</span>}
        </li>
      ))}
    </ul>
  );
}

function TipCard({ tip, onAction }: { tip: Tip; onAction: (to: TipAction) => void }) {
  return (
    <div className={`tip ${tip.tone}`}>
      <span className="tip-icon" aria-hidden="true"><Icon name={tip.icon} /></span>
      <div className="tip-main">
        <strong>{tip.title}</strong>
        <span>{tip.body}</span>
      </div>
      {tip.action ? (
        <button type="button" className="btn-primary small" onClick={() => { tap(); onAction(tip.action!.to); }}>{tip.action.label}</button>
      ) : null}
    </div>
  );
}

function Today({ line, warning, onOpen }: { line: string; warning: string | null; onOpen: () => void }) {
  return (
    <button type="button" className="today" onClick={() => { tap(); onOpen(); }}>
      <span className="today-icon" aria-hidden="true"><Icon name="history" /></span>
      <span className="today-main">
        <strong>{line}</strong>
        {warning ? <span className="today-alert"><Icon name="alert" /> {warning}</span> : null}
      </span>
      <span className="today-go" aria-hidden="true"><Icon name="chevron" /></span>
    </button>
  );
}

/** The deeper figures, folded away until asked for; one group open at a time is enough to read. */
function Details({ log, thisWeek, lastWeek, from, electric }: { log: LoggedTrip[]; thisWeek: WeekSummary; lastWeek: WeekSummary; from: number; electric: boolean }) {
  const [open, setOpen] = useState(false);
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const hasSpend = spendParts(thisWeek, lastWeek, electric).length > 0;
  const hasDriving = thisWeek.drives > 0 || thisWeek.overPlanSeconds !== null;
  if (!open) {
    return (
      <button type="button" className="view-details" onClick={() => { tap(); setOpen(true); }}>
        View details <Icon name="chevron" />
      </button>
    );
  }
  return (
    <div className="details">
      <details className="fold" open>
        <summary>Day by day</summary>
        <WeekChart days={daysOfWeek(log, from)} today={midnight.getTime()} />
      </details>
      {hasSpend ? (
        <details className="fold">
          <summary>Spending</summary>
          <Spend thisWeek={thisWeek} lastWeek={lastWeek} electric={electric} />
        </details>
      ) : null}
      {hasDriving ? (
        <details className="fold">
          <summary>Traffic and timing</summary>
          <Tiles thisWeek={thisWeek} lastWeek={lastWeek} />
        </details>
      ) : null}
      {thisWeek.drives ? (
        <details className="fold">
          <summary>Safety on the road</summary>
          <SafetyStats week={thisWeek} />
        </details>
      ) : null}
      <button type="button" className="view-details" onClick={() => { tap(); setOpen(false); }}>Hide details</button>
    </div>
  );
}

/** Reorder the sections and switch any of them off; remembered on this phone. */
function Customise({ layout, empty, onChange, onDone }: { layout: DashboardLayout; empty: DashSection[]; onChange: (layout: DashboardLayout) => void; onDone: () => void }) {
  const move = (index: number, by: number) => {
    const order = [...layout.order];
    const [section] = order.splice(index, 1);
    order.splice(index + by, 0, section!);
    onChange({ ...layout, order });
  };
  const toggle = (section: DashSection) => onChange({ ...layout, hidden: layout.hidden.includes(section) ? layout.hidden.filter((item) => item !== section) : [...layout.hidden, section] });
  return (
    <Card title="Customise your Dashboard" action={<button type="button" className="btn-primary small" onClick={() => { tap(); onDone(); }}>Done</button>}>
      <ul className="customise">
        {layout.order.map((section, index) => (
          <li key={section}>
            <label className="customise-name">
              <input type="checkbox" role="switch" className="switch" checked={!layout.hidden.includes(section)} onChange={() => { tap(); toggle(section); }} />
              <span>
                {SECTION_WORDS[section]}
                {empty.includes(section) && !layout.hidden.includes(section) ? <small>Shows once there is something to show</small> : null}
              </span>
            </label>
            <span className="customise-move">
              <button type="button" className="icon-btn" disabled={index === 0} aria-label={`Move ${SECTION_WORDS[section]} up`} onClick={() => { tap(); move(index, -1); }}>▲</button>
              <button type="button" className="icon-btn" disabled={index === layout.order.length - 1} aria-label={`Move ${SECTION_WORDS[section]} down`} onClick={() => { tap(); move(index, 1); }}>▼</button>
            </span>
          </li>
        ))}
      </ul>
      <button type="button" className="btn-outline small" style={{ marginTop: 12 }} onClick={() => { tap(); onChange(DEFAULT_DASHBOARD); }}>Reset to the usual order</button>
    </Card>
  );
}

/**
 * The Dashboard tab: a few big numbers, one suggestion, today's commute and how
 * you travelled, with the detail folded away. Worked out on this phone from the
 * trip log; nothing here is sent anywhere. Sections with nothing to show are
 * left out, and the traveller chooses the order.
 */
export function DashboardSections({ settings, update, go, nearby, places }: { settings: Settings; update: (patch: Partial<Settings>) => void; go: (tab: string) => void; nearby: ReactNode; places: ReactNode | null }) {
  const log = useTripLog();
  const plan = useMorningPlan();
  const [customising, setCustomising] = useState(false);
  const now = Date.now();
  // Six weeks to look back over; the one tapped in the trend is the one the ring shows.
  const weeks = recentWeeks(log, now);
  const [week, setWeek] = useState(weeks.length - 1);
  const shownWeek = weeks[week] ?? weeks[weeks.length - 1]!;
  const { thisWeek, lastWeek, from } = thisAndLastWeek(log, now);
  // Last week up to this same day and time: a part week is only ever compared with the same part of the one before.
  const toDate = lastWeekToDate(log, now);
  const layout = dashboardLayout(settings.dashboard);
  const line = planLine(plan, now);
  const relevant = relevantSections({ thisWeek, hasLog: log.length > 0, hasPlan: line !== null });
  const tip = pickTip({ thisWeek, lastWeek, toDate, routine: settings.routine, weeklyBudget: settings.weeklyBudget, vehicleKind: settings.vehicleKind, travelStyle: settings.travelStyle, hasCar: settings.car.trim() !== '' });
  const empty: DashSection[] = [
    ...(relevant.today ? [] : (['today'] as DashSection[])),
    ...(thisWeek.trips ? [] : (['numbers'] as DashSection[])),
    ...(log.length ? [] : (['forecast'] as DashSection[])),
    ...(tip ? [] : (['tip'] as DashSection[])),
    // The trend looks back six weeks, so it shows whenever any of them had a trip.
    ...(weeks.some((item) => item.summary.trips > 0) ? [] : (['modes'] as DashSection[])),
    ...(relevant.details ? [] : (['details'] as DashSection[])),
    ...(places ? [] : (['places'] as DashSection[])),
  ];
  const act = (to: TipAction) => {
    if (to === 'where') return go('go');
    requestProfile(to);
    go('profile');
  };
  const body: Record<DashSection, ReactNode> = {
    today: line ? <Today line={line} warning={plan?.warnings[0] ?? null} onOpen={() => act('routine')} /> : null,
    numbers: <Numbers list={headlines(thisWeek, lastWeek, settings.weeklyBudget, toDate)} />,
    forecast: <WeekAhead log={log} budget={settings.weeklyBudget} />,
    tip: tip ? <TipCard tip={tip} onAction={act} /> : null,
    modes: (
      <>
        <Trend weeks={weeks} picked={week} onPick={setWeek} />
        <ModeRing key={shownWeek.from} week={shownWeek.summary} title={shownWeek.current ? null : weekName(shownWeek).replace('Week', 'the week')} />
      </>
    ),
    safety: <SafetyActions />,
    details: <Details log={log} thisWeek={thisWeek} lastWeek={toDate} from={from} electric={settings.vehicleKind === 'electric'} />,
    nearby,
    places,
  };
  const shown = layout.order.filter((section) => !layout.hidden.includes(section) && !empty.includes(section));
  return (
    <>
      <div className="dash-top">
        <span className="faint">{thisWeek.trips ? 'Your week so far' : lastWeek.trips ? `Last week: ${trips(lastWeek.trips)}, ${distanceWords(lastWeek.metres)}` : 'Kept on this phone only'}</span>
        <button type="button" className="btn-outline small" aria-expanded={customising} onClick={() => { tap(); setCustomising((open) => !open); }}>
          <Icon name="edit" /> Customise
        </button>
      </div>
      <LiveStrip log={log} />
      {customising ? <Customise layout={layout} empty={empty} onChange={(dashboard) => update({ dashboard })} onDone={() => setCustomising(false)} /> : null}
      {shown.map((section) =>
        section === 'nearby' || section === 'places' ? (
          <div key={section}>{body[section]}</div>
        ) : (
          <Card key={section} title={SECTION_WORDS[section]} className={`dash-section dash-${section}`}>{body[section]}</Card>
        ),
      )}
    </>
  );
}
