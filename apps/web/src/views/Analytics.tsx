import { useEffect, useState } from 'react';
import { Card } from '../components';
import { tap } from '../native';
import {
  changeWords,
  clearTripLog,
  distanceWords,
  dollarsWords,
  durationWords,
  onTripLogChange,
  readTripLog,
  thisAndLastWeek,
  type LoggedTrip,
  type TripMode,
  type WeekSummary,
} from '../tripLog';

const MODE_WORDS: Record<TripMode, string> = { drive: 'Driving', transit: 'Public transport', walk: 'Walking', cycle: 'Cycling' };
const MODE_ORDER: TripMode[] = ['drive', 'transit', 'walk', 'cycle'];

/** The trip log, kept fresh while the tab is open. */
function useTripLog(): LoggedTrip[] {
  const [log, setLog] = useState(readTripLog);
  useEffect(() => onTripLogChange(() => setLog(readTripLog())), []);
  return log;
}

interface TileProps {
  label: string;
  value: string;
  sub?: string | null;
  change?: { text: string; tone: 'good' | 'bad' | 'neutral' } | null;
}

function Tile({ label, value, sub, change }: TileProps) {
  return (
    <li className="stat-tile">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {change ? <span className={`stat-change ${change.tone}`}>{change.text}</span> : null}
      {sub ? <span className="stat-sub">{sub}</span> : null}
    </li>
  );
}

/** "+4 min", "−2 min", "On time". */
function overPlanWords(seconds: number): string {
  if (Math.abs(seconds) < 60) return 'On time';
  return `${seconds > 0 ? '+' : '−'}${durationWords(seconds)}`;
}

/** "Your drive", "Both drives", "All 4 drives", "3 of 4 drives". */
function drivesWords(known: number, drives: number): string {
  if (known < drives) return `${known} of ${drives} drives`;
  return drives === 1 ? 'Your drive' : drives === 2 ? 'Both drives' : `All ${drives} drives`;
}

export function weekTiles(thisWeek: WeekSummary, lastWeek: WeekSummary): TileProps[] {
  const tiles: TileProps[] = [
    { label: 'Trips', value: String(thisWeek.trips), change: changeWords(thisWeek.trips, lastWeek.trips, String) },
    { label: 'Time travelling', value: durationWords(thisWeek.seconds), change: changeWords(thisWeek.seconds, lastWeek.seconds, durationWords) },
    { label: 'Distance', value: distanceWords(thisWeek.metres), change: changeWords(thisWeek.metres, lastWeek.metres, distanceWords) },
  ];
  if (thisWeek.drives) {
    tiles.push(
      thisWeek.trafficDelaySeconds === null
        ? { label: 'Lost to traffic', value: 'Not known', sub: 'The routes this week gave no traffic delay.' }
        : {
            label: 'Lost to traffic',
            value: durationWords(thisWeek.trafficDelaySeconds),
            sub: `${drivesWords(thisWeek.trafficKnown, thisWeek.drives)}, as the traffic was when you set off`,
            change: lastWeek.trafficDelaySeconds === null ? null : changeWords(thisWeek.trafficDelaySeconds, lastWeek.trafficDelaySeconds, durationWords, true),
          },
    );
    tiles.push(
      thisWeek.fuelCents === null
        ? { label: 'Fuel', value: 'Not known', sub: 'No fuel price was showing when these drives began.' }
        : {
            label: 'Fuel',
            value: dollarsWords(thisWeek.fuelCents),
            sub: `Estimated for ${drivesWords(thisWeek.fuelKnown, thisWeek.drives).replace(/^./, (c) => c.toLowerCase())}, at your car's use and the price shown then`,
            change: lastWeek.fuelCents === null ? null : changeWords(thisWeek.fuelCents, lastWeek.fuelCents, dollarsWords, true),
          },
    );
  }
  if (thisWeek.overPlanSeconds !== null) {
    tiles.push({
      label: 'Against the plan',
      value: overPlanWords(thisWeek.overPlanSeconds),
      sub: `On average, over ${thisWeek.planKnown === 1 ? '1 trip' : `${thisWeek.planKnown} trips`} you finished`,
    });
  }
  return tiles;
}

/** Time this week by way of travel: a bar with each mode's share, and the same in words beside it. */
function ModeSplit({ week }: { week: WeekSummary }) {
  const modes = MODE_ORDER.filter((mode) => week.byMode[mode].trips > 0);
  if (!modes.length || week.seconds <= 0) return null;
  return (
    <section className="mode-split" aria-label="Time this week by way of travel">
      <div className="mode-bar" aria-hidden="true">
        {modes.map((mode) => (
          <span key={mode} className={`mode-bar-part ${mode}`} style={{ flexGrow: Math.max(week.byMode[mode].seconds, 1) }} />
        ))}
      </div>
      <ul className="mode-list">
        {modes.map((mode) => (
          <li key={mode}>
            <span className={`mode-swatch ${mode}`} aria-hidden="true" />
            <span className="mode-name">{MODE_WORDS[mode]}</span>
            <span className="mode-figures">
              {week.byMode[mode].trips === 1 ? '1 trip' : `${week.byMode[mode].trips} trips`} · {durationWords(week.byMode[mode].seconds)} · {distanceWords(week.byMode[mode].metres)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The top of the Analytics tab: this week's travel in tiles, against last
 * week, worked out on this phone from the trip log.
 */
export function WeekAnalytics() {
  const log = useTripLog();
  const [confirming, setConfirming] = useState(false);
  const { thisWeek, lastWeek, from } = thisAndLastWeek(log);
  const since = new Date(from).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'short' });

  if (!log.length) {
    return (
      <Card title="This week">
        <p className="faint">
          No trips recorded yet. A trip is recorded when you tap Start on driving, walking or cycling directions, or follow a public transport journey in Live, and travel at least 200 m.
        </p>
        <p className="faint">Your trips stay on this phone. No places or positions are kept, only when, how, how far and how long.</p>
      </Card>
    );
  }

  return (
    <Card title="This week" className="analytics-card">
      <p className="faint analytics-since">Since {since}</p>
      {thisWeek.trips ? (
        <>
          <ul className="stat-tiles">
            {weekTiles(thisWeek, lastWeek).map((tile) => (
              <Tile key={tile.label} {...tile} />
            ))}
          </ul>
          <ModeSplit week={thisWeek} />
        </>
      ) : (
        <p className="faint">
          No trips yet this week.
          {lastWeek.trips ? ` Last week: ${lastWeek.trips === 1 ? '1 trip' : `${lastWeek.trips} trips`}, ${durationWords(lastWeek.seconds)}, ${distanceWords(lastWeek.metres)}.` : ''}
        </p>
      )}
      <p className="faint">Kept on this phone only: no places or positions, only when, how, how far and how long.</p>
      {confirming ? (
        <div className="analytics-clear">
          <span>Delete every recorded trip?</span>
          <button type="button" className="btn-outline small" onClick={() => { tap(); clearTripLog(); setConfirming(false); }}>Delete</button>
          <button type="button" className="btn-outline small" onClick={() => setConfirming(false)}>Keep</button>
        </div>
      ) : (
        <button type="button" className="btn-outline small analytics-clear-open" onClick={() => setConfirming(true)}>Clear trip log</button>
      )}
    </Card>
  );
}
