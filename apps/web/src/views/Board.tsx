import { useNow } from '../clock';
import { useState } from 'react';
import { OPAL_CARD_LABELS } from '@moveau/shared-types';
import type { TransitOption, TripBriefing, TripMode } from '../api';
import type { JourneyLeg } from '@moveau/shared-types';
import { boardAlerts, boardOptions, hasLeft, isRide, journeyCountdown, lateNotice, journeySteps, leavesNow, legStatus, otherWays, smartLabels, stillToLeave, stopPatterns, stopText, type Step } from '../board';
import { requestDirections } from '../mapFocus';
import { Icon } from '../components';
import { clock, duration, money } from '../format';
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


/** One sign per ride, in order: the kind of service (icon) and its line number, as the Opal app shows them; the full words are read out. */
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
          {item.line ? <span className="jl-line-no">{item.line}</span> : <span className="jl-line-mode">{RIDE_LABELS[item.mode]}</span>}
        </span>
      ))}
      {items.length > 4 ? <span className="jl-line more">+{items.length - 4}</span> : null}
    </span>
  );
}

/** "3:00 pm – 3:41 pm" and how long, under the line signs. */
function Times({ option }: { option: TransitOption }) {
  return (
    <span className="jl-times">
      <strong>{clock(option.departAt)} – {clock(option.arriveAt)}</strong>
      <span className="faint">{duration(option.totalMinutes)}</span>
    </span>
  );
}

/** A leg's own fare beside it, when the planner prices the ride on its own. */
const legFare = (leg: JourneyLeg): string | null => (typeof leg.fareCents === 'number' ? money(leg.fareCents) : null);

/**
 * A ride, as the Opal app writes it: the line and its fare; the time, "On time" or how late when it is tracked, the
 * stop and platform, and where the service is heading; "Show stops"; then the time and stop to get off at.
 */
function RideStep({ step }: { step: Step }) {
  const leg = step.leg;
  const [showStops, setShowStops] = useState(false);
  const state = legStatus(leg);
  const tracked = leg.state === 'LIVE' || (leg.lateMinutes ?? null) !== null;
  const towards = leg.towards ?? (leg.label.includes('(towards ') ? leg.label.slice(leg.label.indexOf('(towards ') + 9, -1) : null);
  const stops = leg.stops ?? [];
  const fare = legFare(leg);
  return (
    <li className={`os-ride ${leg.mode}`}>
      <div className="os-ride-head">
        <span className={`jl-line ${leg.mode}`}><Icon name={leg.mode} />{leg.line ? <span className="jl-line-no">{leg.line}</span> : <span className="jl-line-mode">{RIDE_LABELS[leg.mode]}</span>}</span>
        {step.pattern ? <span className={`tag ${step.pattern === 'Limited stops' ? 'good' : 'neutral'}`}>{step.pattern}</span> : null}
        {fare ? <span className="os-fare">{fare}</span> : null}
      </div>
      <div className="os-stop board">
        <p className="os-when">{leg.startAt ? <strong className="os-time">{clock(leg.startAt)}</strong> : null}{tracked ? <span className={`jl-status ${state.tone}`}><span className="jl-dot" aria-hidden="true" /> {state.text}</span> : null}</p>
        <p className="os-name">{leg.from ? stopText(leg.from, leg.fromPlatform) : 'Board here'}</p>
        {towards ? <p className="os-towards">{towards}</p> : null}
        {stops.length > 2 ? (
          <button type="button" className="link-btn os-stops-btn" aria-expanded={showStops} onClick={() => { tap(); setShowStops((value) => !value); }}>
            {showStops ? 'Hide stops' : 'Show stops'}
          </button>
        ) : null}
        {showStops ? (
          <ol className="js-stops" aria-label={`Stops on the ${leg.line ?? RIDE_LABELS[leg.mode]}`}>
            {stops.map((stop, index) => (
              <li key={`${stop.name}:${index}`} className={`js-stop${index === 0 || index === stops.length - 1 ? ' end' : ''}`}>
                <span className="js-stop-dot" aria-hidden="true" />
                <span className="js-stop-name">{stop.name}{stop.platform ? <span className="faint"> · {stop.platform}</span> : null}</span>
                <span className={`js-stop-time${stop.live ? ' live' : ''}`}>{stop.at ? clock(stop.at) : ''}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
      <div className="os-stop alight">
        <p className="os-when">{leg.endAt ? <strong className="os-time">{clock(leg.endAt)}</strong> : null}</p>
        <p className="os-name">{leg.to ? stopText(leg.to, leg.toPlatform) : 'Get off here'}</p>
      </div>
    </li>
  );
}

/** The journey as the Opal app lists it: a line for each walk, a card for each ride. Waits are in the times. */
function Steps({ option, patterns }: { option: TransitOption; patterns: Array<'Limited stops' | 'All stops' | null> }) {
  return (
    <ol className="os-steps" aria-label="Step by step">
      {journeySteps(option, patterns).map((step, index) => {
        if (step.kind === 'wait') return null;
        if (step.kind === 'ride') return <RideStep key={index} step={step} />;
        return (
          <li key={index} className={`os-walk ${step.leg.mode}`}>
            <span className="os-walk-mark" aria-hidden="true"><Icon name={step.kind === 'walk' ? (step.leg.mode === 'cycle' ? 'cycle' : 'walk') : step.leg.mode === 'drive' ? 'drive' : 'walk'} /></span>
            <span>{step.text}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** The next journey: leave in how long; its lines, times and fare; then the steps. */
function NextCard({ option, now, labels, patterns, open, toggle, onRide }: { option: TransitOption; now: number; labels: string[]; patterns: Array<'Limited stops' | 'All stops' | null>; open: boolean; toggle: () => void; onRide?: (option: TransitOption) => void }) {
  const gone = hasLeft(option, now);
  // Past the time to set off, but the service is still at the stop or on its way there.
  const setOff = !gone && option.departAt < now - 30_000;
  const picks = labels.filter((label) => label !== 'All tracked');
  return (
    <section className={`jl-next${gone ? ' gone' : ''}`} aria-label="Next journey">
      <div className="jl-head">
        <div className="jl-leavein">
          <span className="jl-label">{gone ? 'Left at' : setOff ? 'Leaves stop in' : 'Leave in'}</span>
          <span className="jl-countdown">{gone ? clock(option.departAt) : journeyCountdown(option, now)}</span>
        </div>
        <div className="jl-sum">
          <Lines option={option} />
          <Times option={option} />
        </div>
        <span className="jl-total">{fareText(option)}</span>
      </div>
      {picks.length ? <div className="jl-tags">{picks.map((label) => <span key={label} className={`tag ${label === 'Trackwork' ? 'bad' : label === 'Avoids trackwork' ? 'good' : 'neutral'}`}>{label}</span>)}</div> : null}
      {open ? <Steps option={option} patterns={patterns} /> : null}
      <div className="jl-actions">
        <button type="button" className="link-btn jl-more" aria-expanded={open} onClick={() => { tap(); toggle(); }}>{open ? 'Hide the steps' : 'Show the steps'}</button>
        {onRide ? <button type="button" className="jl-ride" onClick={() => { tap(); onRide(option); }}><Icon name="ride" /> Ride it in 3D</button> : null}
      </div>
      {open && option.disruptions.length ? <ul className="cells inset">{option.disruptions.map((item) => <DisruptionItem key={item.id} item={item} />)}</ul> : null}
    </section>
  );
}

/** A later journey, one row: when it leaves, its lines, times and fare. Tap for the steps. */
function LaterRow({ option, now, labels, patterns, open, toggle, onRide }: { option: TransitOption; now: number; labels: string[]; patterns: Array<'Limited stops' | 'All stops' | null>; open: boolean; toggle: () => void; onRide?: (option: TransitOption) => void }) {
  const picks = labels.filter((label) => label !== 'All tracked');
  return (
    <li className={`jl-row${open ? ' open' : ''}`}>
      <button type="button" className="jl-row-head" aria-expanded={open} onClick={() => { tap(); toggle(); }}>
        <span className="jl-row-when">
          <span className="jl-label">Leave in</span>
          <strong>{journeyCountdown(option, now)}</strong>
        </span>
        <span className="jl-row-main">
          <Lines option={option} />
          <Times option={option} />
          {picks.length ? <span className="jl-row-why">{picks.map((label) => <span key={label} className={`tag ${label === 'Trackwork' ? 'bad' : label === 'Avoids trackwork' ? 'good' : 'neutral'}`}>{label}</span>)}</span> : null}
        </span>
        <span className="jl-total">{fareText(option)}</span>
      </button>
      {open ? (
        <div className="jl-row-body">
          <Steps option={option} patterns={patterns} />
          {onRide ? <button type="button" className="jl-ride" onClick={() => { tap(); onRide(option); }}><Icon name="ride" /> Ride it in 3D</button> : null}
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
  // Services that have left drop off a board left open. Stops are compared across them all, so a train keeps its "Limited stops".
  const patterns = stopPatterns(options);
  const coming = stillToLeave(transit, options, now);
  const allLeft = options.length > 0 && !coming.length;
  // When every one has left, the last stays, marked as gone, with a line saying what to do.
  const shown = allLeft ? [options.reduce((last, option, index) => (option.departAt > options[last]!.departAt ? index : last), 0)] : coming;
  const labels = smartLabels(shown.map((index) => options[index]!));
  // The next journey opens step by step at once: what to do first is the first thing to see. Later ones by their place in the planner's list.
  const [open, setOpen] = useState<number | 'next' | null>('next');
  const drive = briefing.modes.find((mode) => mode.kind === 'drive' && mode.available && mode.journey) ?? null;
  const driveKm = drive?.journey ? Math.round(drive.journey.legs.reduce((sum, leg) => sum + (leg.distanceKm ?? 0), 0) * 10) / 10 : 0;
  const [showAlerts, setShowAlerts] = useState(false);
  const others = otherWays(briefing);
  const nextIndex = shown[0] ?? -1;
  const next = options[nextIndex] ?? null;
  const nextOpen = open === 'next' || open === nextIndex;
  const later = shown.slice(1);
  const late = lateNotice(next, now, drive?.journey?.totalMinutes ?? null, leavesNow(briefing, now));
  return (
    <div className={`jl${loading ? ' is-stale' : ''}`}>
      <div className="trip-head">
        <h2>{briefing.from.name} <span className="accent">→</span> {briefing.to.name}</h2>
      </div>
      {drive?.journey ? (
        <button type="button" className="jl-drive" onClick={() => { tap(); requestDirections({ name: briefing.to.name, address: '', location: briefing.to.location, kind: 'place' }); }}>
          <span className="jl-line drive"><Icon name="drive" /><span className="jl-line-mode">Drive</span></span>
          <span className="jl-drive-main"><strong>{duration(drive.journey.totalMinutes)}</strong> by car{driveKm ? <span className="faint"> · {driveKm} km</span> : null}</span>
          <span className="jl-drive-go">Directions <Icon name="chevron" /></span>
        </button>
      ) : null}
      {late ? <p className="notice calm" role="status">{late}</p> : null}
      {allLeft ? <p className="notice calm" role="status">Every service found for this trip has left. Plan it again for the next ones.</p> : null}
      {shown.length && !allLeft ? <h3 className="group-title">By public transport: {shown.length} {shown.length === 1 ? 'way' : 'ways'}</h3> : null}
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
        <NextCard option={next} now={now} labels={labels[0] ?? []} patterns={patterns[nextIndex] ?? []} open={nextOpen} toggle={() => setOpen(nextOpen ? null : 'next')} onRide={onRide} />
      ) : (
        <p className="notice calm" role="status">{transit?.reason ?? 'Public transport could not be planned for this trip.'}</p>
      )}
      {later.length ? (
        <section className="group">
          <h3 className="group-title">More ways</h3>
          <ol className="jl-rows" aria-label="Later journeys">
            {later.map((index, row) => (
              <LaterRow key={`${options[index]!.departAt}:${index}`} option={options[index]!} now={now} labels={labels[row + 1] ?? []} patterns={patterns[index] ?? []} open={open === index} toggle={() => setOpen(open === index ? null : index)} onRide={onRide} />
            ))}
          </ol>
        </section>
      ) : null}
      {next ? (
        <p className="group-foot">Times and fares from Transport for NSW, for your {OPAL_CARD_LABELS[settings.opalCard]} Opal card. Tap on with your Opal or contactless card.</p>
      ) : null}
      {others.length ? <TripView briefing={briefing} hide={['drive', 'public_transport']} waysTitle="Other ways to go" head={false} compact onRide={onRideMode} /> : null}
    </div>
  );
}
