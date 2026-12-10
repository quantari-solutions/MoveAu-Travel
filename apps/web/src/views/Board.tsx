import { useEffect, useState } from 'react';
import { OPAL_CARD_LABELS } from '@moveau/shared-types';
import type { TransitOption, TripBriefing, TripMode } from '../api';
import { boardAlerts, boardEnds, boardOptions, boardStatus, changesOf, countdown, isRide, journeySegments, leaveBy, legLine, legStatus, otherWays, smartLabels, stopText, versusNext, walkMinutes } from '../board';
import { Icon } from '../components';
import { clock, duration } from '../format';
import { tap } from '../native';
import type { Settings } from '../settings';
import { DisruptionItem, TripView } from '../TripView';
import { fareText, RIDE_LABELS } from '../ways';

/**
 * The Trips tab's answer. Not a timetable: the next journey is one big card
 * with a countdown and when to set off, and the later ones are compact rows
 * drawn as a strip (how much walking, waiting and riding) with labels that
 * help choose: Quickest, Cheapest, Direct, Least walking, All tracked, and
 * why a later one might still be the better pick. Everything comes from the
 * planner's answer; when it says nothing about a platform or a service's
 * tracking, the screen says so rather than guessing.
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

/** One sign per ride, in order: the kind of service (icon and word) and its line, so "Metro M1" and "Bus 732" are never mistaken for each other. */
function Lines({ option }: { option: TransitOption }) {
  const rides = option.legs.filter(isRide);
  const items = rides.length
    ? rides.map((leg) => ({ mode: leg.mode, line: leg.line ?? leg.label.match(/^(\S+)\s+(?:from|to|metro|train)\b/i)?.[1]?.replace(/^(bus|service)$/i, '') ?? null }))
    : option.modes.map((mode, index) => ({ mode, line: option.lines[index] ?? null }));
  const label = items.map((item) => [RIDE_LABELS[item.mode], item.line].filter(Boolean).join(' ')).join(', ');
  return (
    <span className="jl-lines" aria-label={label || undefined}>
      {items.slice(0, 4).map((item, index) => (
        <span key={`${item.mode}:${item.line}:${index}`} className={`jl-line ${item.mode}`}>
          <Icon name={item.mode} />
          <span className="jl-line-mode">{RIDE_LABELS[item.mode]}</span>
          {item.line ? <span className="jl-line-no">{item.line}</span> : null}
        </span>
      ))}
      {items.length > 4 ? <span className="jl-line more">+{items.length - 4}</span> : null}
    </span>
  );
}

/** The journey as a strip: walks grey, waits hollow, rides in their colour, each as wide as its share of the time. */
function Strip({ option }: { option: TransitOption }) {
  return (
    <span className="jl-strip" aria-hidden="true">
      {journeySegments(option).map((segment, index) => (
        <span key={index} className={`jl-seg ${segment.mode}`} style={{ flexGrow: Math.max(segment.share, 0.04) }}>{segment.line && segment.share > 0.18 ? segment.line : ''}</span>
      ))}
    </span>
  );
}

function Status({ option }: { option: Pick<TransitOption, 'legs' | 'live'> }) {
  const status = boardStatus(option);
  return <span className={`jl-status ${status.tone}`}><span className="jl-dot" aria-hidden="true" /> {status.text}</span>;
}

/** Every leg in order, as a timeline: platforms, times, line, direction and status for rides; walks and waits in between. */
function Legs({ option }: { option: TransitOption }) {
  return (
    <ol className="jl-legs">
      {option.legs.map((leg, index) => {
        const ride = isRide(leg);
        const state = ride ? legStatus(leg) : null;
        const towards = leg.label.includes('(towards ') ? leg.label.slice(leg.label.indexOf('(towards ') + 1, -1) : null;
        return (
          <li key={index} className={`jl-leg ${leg.mode}`}>
            <span className={`jl-leg-mark ${leg.mode}`} aria-hidden="true" />
            <span className="jl-leg-main">
              {ride ? (
                <>
                  <span className="jl-leg-row"><strong>{leg.from ? stopText(leg.from, leg.fromPlatform) : 'Board'}</strong>{leg.startAt ? <span className="jl-leg-time">{clock(leg.startAt)}</span> : null}</span>
                  <span className="jl-leg-sub">
                    {leg.line ? <span className={`jl-line ${leg.mode}`}>{leg.line}</span> : null}
                    <span>{RIDE_LABELS[leg.mode]}{towards ? ` ${towards}` : ''} · {duration(leg.durationMinutes)}</span>
                    {state ? <span className={`jl-status ${state.tone}`}>{state.text}</span> : null}
                  </span>
                  <span className="jl-leg-row"><span>{leg.to ? stopText(leg.to, leg.toPlatform) : 'Get off'}</span>{leg.endAt ? <span className="jl-leg-time faint">{clock(leg.endAt)}</span> : null}</span>
                </>
              ) : (
                <span className="jl-leg-row faint"><span>{legLine(leg)}</span></span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The next journey, large: the countdown, when to set off, the ends and platforms, the status and the lines. */
function NextCard({ option, from, to, now, labels, open, toggle, onRide }: { option: TransitOption; from: string; to: string; now: number; labels: string[]; open: boolean; toggle: () => void; onRide?: (option: TransitOption) => void }) {
  const ends = boardEnds(option, from, to);
  const go = leaveBy(option);
  const gone = option.departAt < now - 60_000;
  const first = go.first;
  return (
    <section className={`jl-next${gone ? ' gone' : ''}`} aria-label="Next journey">
      <div className="jl-next-head">
        <div>
          <p className="section-label">{gone ? 'Just left' : 'Next'}</p>
          <p className="jl-countdown">{gone ? clock(option.departAt) : countdown(option.departAt, now)}</p>
          <p className="jl-leave">
            {go.walk > 0 && first ? `Leave by ${clock(go.at)}: ${go.walk} min walk to ${stopText(first.from ?? ends.from.name, first.fromPlatform)}` : first ? `${RIDE_LABELS[first.mode]} ${first.line ?? ''} leaves ${clock(go.at)} from ${stopText(ends.from.name, ends.from.platform)}` : `Leave at ${clock(go.at)}`}
          </p>
        </div>
        <Lines option={option} />
      </div>
      <Strip option={option} />
      <div className="jl-next-ends">
        <span><strong>{clock(ends.from.at)}</strong> {stopText(ends.from.name, ends.from.platform)}</span>
        <span className="jl-arrow" aria-hidden="true">→</span>
        <span><strong>{clock(ends.to.at)}</strong> {stopText(ends.to.name, ends.to.platform)}</span>
      </div>
      <div className="jl-facts">
        <Status option={option} />
        <span>{duration(option.totalMinutes)}</span>
        <span>{changesOf(option) === 0 ? 'Direct' : `${changesOf(option)} ${changesOf(option) === 1 ? 'change' : 'changes'}`}</span>
        <span>{walkMinutes(option)} min walking</span>
        <span className="jl-fare">{fareText(option)}</span>
      </div>
      {labels.length ? <div className="jl-tags">{labels.map((label) => <span key={label} className={`tag ${label === 'Trackwork' ? 'bad' : label === 'All tracked' || label === 'Avoids trackwork' ? 'good' : 'neutral'}`}>{label}</span>)}</div> : null}
      <div className="jl-actions">
        <button type="button" className="link-btn jl-more" aria-expanded={open} onClick={() => { tap(); toggle(); }}>{open ? 'Hide the legs' : 'Every leg, platform and time'}</button>
        {onRide ? <button type="button" className="jl-ride" onClick={() => { tap(); onRide(option); }}><Icon name="ride" /> Ride it in 3D</button> : null}
      </div>
      {open ? <Legs option={option} /> : null}
      {open ? <p className="faint jl-note">{option.fare.label}: {fareText(option)}. {option.fare.explanation}</p> : null}
      {open && option.disruptions.length ? <ul className="cells inset">{option.disruptions.map((item) => <DisruptionItem key={item.id} item={item} />)}</ul> : null}
    </section>
  );
}

/** A later journey, compact: when, the strip, how long, what it costs, and why it might beat the next one. */
function LaterRow({ option, next, now, labels, open, toggle, onRide }: { option: TransitOption; next: TransitOption; now: number; labels: string[]; open: boolean; toggle: () => void; onRide?: (option: TransitOption) => void }) {
  const why = versusNext(option, next);
  const picks = labels.filter((label) => label !== 'All tracked');
  return (
    <li className={`jl-row${open ? ' open' : ''}`}>
      <button type="button" className="jl-row-head" aria-expanded={open} onClick={() => { tap(); toggle(); }}>
        <span className="jl-row-when">
          <strong>{clock(option.departAt)}</strong>
          <span className="faint">{countdown(option.departAt, now)}</span>
        </span>
        <span className="jl-row-main">
          <Strip option={option} />
          <span className="jl-row-sub">
            <span>arrives <strong>{clock(option.arriveAt)}</strong> · {duration(option.totalMinutes)} · {changesOf(option) === 0 ? 'direct' : `${changesOf(option)} ${changesOf(option) === 1 ? 'change' : 'changes'}`}</span>
            <span className="jl-fare">{fareText(option)}</span>
          </span>
          {why.length || picks.length ? (
            <span className="jl-row-why">
              {picks.map((label) => <span key={label} className={`tag ${label === 'Trackwork' ? 'bad' : label === 'Avoids trackwork' ? 'good' : 'neutral'}`}>{label}</span>)}
              {why.length ? <span className="jl-why">{why.join(', ')}</span> : null}
            </span>
          ) : null}
        </span>
        <span className="jl-row-side">
          <Lines option={option} />
          <Status option={option} />
        </span>
      </button>
      {open ? (
        <div className="jl-row-body">
          {onRide ? <button type="button" className="jl-ride" onClick={() => { tap(); onRide(option); }}><Icon name="ride" /> Ride it in 3D</button> : null}
          <Legs option={option} />
          <p className="faint jl-note">{option.fare.label}: {fareText(option)}. {option.fare.explanation}</p>
          {option.disruptions.length ? <ul className="cells inset">{option.disruptions.map((item) => <DisruptionItem key={item.id} item={item} />)}</ul> : null}
        </div>
      ) : null}
    </li>
  );
}

export function Board({ briefing, settings, loading, onRide, onRideMode }: { briefing: TripBriefing; settings: Settings; loading: boolean; onRide?: (option: TransitOption) => void; onRideMode?: (mode: TripMode) => void }) {
  const now = useNow();
  const transit: TripMode | null = briefing.modes.find((mode) => mode.kind === 'public_transport') ?? null;
  const options = boardOptions(transit);
  const alerts = boardAlerts(briefing, transit, options);
  const labels = smartLabels(options);
  const [open, setOpen] = useState<number | null>(null);
  const [showAlerts, setShowAlerts] = useState(false);
  const others = otherWays(briefing);
  const next = options[0] ?? null;
  const later = options.slice(1);
  return (
    <div className={`jl${loading ? ' is-stale' : ''}`}>
      <div className="trip-head">
        <h2>{briefing.from.name} <span className="accent">→</span> {briefing.to.name}</h2>
      </div>
      {alerts.length ? (
        <div className="jl-alerts">
          <button type="button" className={`jl-alert-bar${showAlerts ? ' open' : ''}`} aria-expanded={showAlerts} onClick={() => { tap(); setShowAlerts((value) => !value); }}>
            <Icon name="alert" />
            <span>{alerts.length} {alerts.length === 1 ? 'alert' : 'alerts'} on this trip</span>
            <span className="chev" aria-hidden="true"><Icon name="chevron" /></span>
          </button>
          {showAlerts ? <ul className="cells">{alerts.map((item) => <DisruptionItem key={item.id} item={item} />)}</ul> : null}
        </div>
      ) : null}
      {next ? (
        <NextCard option={next} from={briefing.from.name} to={briefing.to.name} now={now} labels={labels[0] ?? []} open={open === 0} toggle={() => setOpen(open === 0 ? null : 0)} onRide={onRide} />
      ) : (
        <p className="notice calm" role="status">{transit?.reason ?? 'Public transport could not be planned for this trip.'}</p>
      )}
      {later.length ? (
        <section className="group">
          <h3 className="group-title">Later, and why you might wait</h3>
          <ol className="jl-rows" aria-label="Later journeys">
            {later.map((option, index) => (
              <LaterRow key={`${option.departAt}:${index}`} option={option} next={next!} now={now} labels={labels[index + 1] ?? []} open={open === index + 1} toggle={() => setOpen(open === index + 1 ? null : index + 1)} onRide={onRide} />
            ))}
          </ol>
        </section>
      ) : null}
      {next ? (
        <p className="group-foot">
          Times are from the Transport for NSW Trip Planner. "On time" and lateness come from its real-time tracking; a service it does not track says so. Fares are for your {OPAL_CARD_LABELS[settings.opalCard]} Opal card from TfNSW's published fares (change the card in Profile). MoveAU is not a ticket: tap on with your Opal or contactless card.
        </p>
      ) : null}
      {others.length ? <TripView briefing={briefing} hide={['drive', 'public_transport']} waysTitle="Other ways to go" head={false} compact onRide={onRideMode} /> : null}
    </div>
  );
}
