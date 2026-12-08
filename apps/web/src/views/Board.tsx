import { useEffect, useState } from 'react';
import { OPAL_CARD_LABELS } from '@moveau/shared-types';
import type { TransitOption, TripBriefing, TripMode } from '../api';
import { bandMode, boardAlerts, boardEnds, boardOptions, boardStatus, countdown, isRide, legLine, legStatus, otherWays, stopText } from '../board';
import { Icon } from '../components';
import { clock, duration } from '../format';
import { tap } from '../native';
import type { Settings } from '../settings';
import { DisruptionItem, TripView } from '../TripView';
import { fareText, RIDE_LABELS, trackworkLabels } from '../ways';

/**
 * The Trips tab's answer, in the style of a train departures app: a service
 * information banner, then every public transport journey as a departure with
 * the minutes to go in a band coloured for the kind of service, the platform
 * and time at each end, its real-time status and the lines ridden; tapping one
 * unfolds its legs with the waits between them. Under the board, the other
 * ways that are not driving: Park&Ride, walking and cycling, with their costs.
 */

/** The clock the countdowns follow, ticking every half minute while the board is shown. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function LineBadges({ lines, modes }: { lines: string[]; modes: TransitOption['modes'] }) {
  if (!lines.length) return <span className="board-lines">{modes.map((mode, index) => <span key={index} className={`board-line ${mode}`}>{RIDE_LABELS[mode]}</span>)}</span>;
  return (
    <span className="board-lines" aria-label={`Lines ${lines.join(', ')}`}>
      {lines.slice(0, 3).map((line, index) => (
        <span key={`${line}:${index}`} className={`board-line ${modes[Math.min(index, modes.length - 1)] ?? 'train'}`}>{line}</span>
      ))}
      {lines.length > 3 ? <span className="board-line more">+{lines.length - 3}</span> : null}
    </span>
  );
}

function Departure({ option, from, to, now, trackwork, open, toggle }: { option: TransitOption; from: string; to: string; now: number; trackwork: string; open: boolean; toggle: () => void }) {
  const ends = boardEnds(option, from, to);
  const status = boardStatus(option);
  const band = bandMode(option);
  const gone = option.departAt < now - 60_000;
  return (
    <li className={`departure${open ? ' open' : ''}${gone ? ' gone' : ''}`}>
      <button type="button" className="departure-head" aria-expanded={open} onClick={() => { tap(); toggle(); }}>
        <span className={`board-band ${band}`} aria-label={`Leaves in ${countdown(option.departAt, now)}`}>
          <span className="board-when">{countdown(option.departAt, now)}</span>
        </span>
        <span className="departure-main">
          <span className="departure-row">
            <span className="departure-stop">{stopText(ends.from.name, ends.from.platform)}</span>
            <span className="departure-time">{clock(ends.from.at)}</span>
          </span>
          <span className="departure-row">
            <span className="departure-stop faint">{stopText(ends.to.name, ends.to.platform)}</span>
            <span className="departure-time faint">{clock(ends.to.at)}</span>
          </span>
          <span className="departure-row departure-status">
            <span className={`board-status ${status.tone}`}><span className="board-dot" aria-hidden="true" /> {status.text}</span>
            <span className="faint">{duration(option.totalMinutes)} · {fareText(option)}{trackwork ? ` · ${trackwork}` : ''}</span>
          </span>
        </span>
        <LineBadges lines={option.lines} modes={option.modes} />
      </button>
      {open ? (
        <div className="departure-body">
          <ol className="board-legs">
            {option.legs.map((leg, index) => {
              const ride = isRide(leg);
              const state = ride ? legStatus(leg) : null;
              return (
                <li key={index} className={`board-leg ${leg.mode}`}>
                  <span className={`board-leg-mark ${leg.mode}`} aria-hidden="true" />
                  <span className="board-leg-main">
                    <span className="board-leg-text">{legLine(leg)}</span>
                    {ride ? (
                      <span className="board-leg-sub">
                        {leg.line ? <span className={`board-line ${leg.mode}`}>{leg.line}</span> : null}
                        <span>{RIDE_LABELS[leg.mode]}{leg.label.includes('(towards ') ? ` ${leg.label.slice(leg.label.indexOf('(towards '))}` : ''}</span>
                        {state ? <span className={`board-status ${state.tone}`}>{state.text}</span> : null}
                      </span>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ol>
          <p className="faint board-note">{option.fare.label}: {fareText(option)}. {option.fare.explanation}</p>
          {option.disruptions.length ? <ul className="cells inset">{option.disruptions.map((item) => <DisruptionItem key={item.id} item={item} />)}</ul> : null}
        </div>
      ) : null}
    </li>
  );
}

export function Board({ briefing, settings, loading }: { briefing: TripBriefing; settings: Settings; loading: boolean }) {
  const now = useNow();
  const transit: TripMode | null = briefing.modes.find((mode) => mode.kind === 'public_transport') ?? null;
  const options = boardOptions(transit);
  const alerts = boardAlerts(briefing, transit, options);
  const trackwork = trackworkLabels(options);
  const [open, setOpen] = useState<number | null>(null);
  const [showAlerts, setShowAlerts] = useState(false);
  const others = otherWays(briefing);
  return (
    <div className={`board${loading ? ' is-stale' : ''}`}>
      <div className="trip-head">
        <h2>{briefing.from.name} <span className="accent">→</span> {briefing.to.name}</h2>
      </div>
      {alerts.length ? (
        <div className="board-alerts">
          <button type="button" className={`board-alert-bar${showAlerts ? ' open' : ''}`} aria-expanded={showAlerts} onClick={() => { tap(); setShowAlerts((value) => !value); }}>
            <Icon name="alert" />
            <span><strong>Service information:</strong> {alerts.length} {alerts.length === 1 ? 'alert' : 'alerts'}. {showAlerts ? 'Tap to hide.' : 'Tap for details.'}</span>
            <span className="chev" aria-hidden="true"><Icon name="chevron" /></span>
          </button>
          {showAlerts ? <ul className="cells">{alerts.map((item) => <DisruptionItem key={item.id} item={item} />)}</ul> : null}
        </div>
      ) : null}
      <section className="group">
        <h3 className="group-title">Departures</h3>
        {options.length ? (
          <ol className="departures" aria-label="Public transport departures">
            {options.map((option, index) => (
              <Departure key={`${option.departAt}:${index}`} option={option} from={briefing.from.name} to={briefing.to.name} now={now} trackwork={trackwork[index] ?? ''} open={open === index} toggle={() => setOpen(open === index ? null : index)} />
            ))}
          </ol>
        ) : (
          <p className="group-empty">{transit?.reason ?? 'Public transport could not be planned for this trip.'}</p>
        )}
        <p className="group-foot">
          Times are from the Transport for NSW Trip Planner; "On time" and lateness are its real-time tracking, and a service it does not track says so. Fares are for your {OPAL_CARD_LABELS[settings.opalCard]} Opal card from TfNSW's published fares (change the card in Profile). MoveAU is not a ticket: tap on with your Opal or contactless card.
        </p>
      </section>
      {others.length ? <TripView briefing={briefing} hide={['drive', 'public_transport']} waysTitle="Other ways to go" head={false} compact /> : null}
    </div>
  );
}
