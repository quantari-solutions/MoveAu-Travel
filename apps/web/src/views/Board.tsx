import { useNow } from '../clock';
import { useState } from 'react';
import { OPAL_CARD_LABELS } from '@moveau/shared-types';
import type { TransitOption, TripBriefing, TripMode } from '../api';
import type { JourneyLeg } from '@moveau/shared-types';
import { boardAlerts, boardEnds, boardOptions, boardStatus, changesOf, dayClock, hasLeft, isRide, journeyCountdown, journeyLine, lateNotice, journeySegments, journeySteps, leaveBy, leavesNow, legStatus, otherWays, ridePosition, smartLabels, stillToLeave, stopPatterns, stopText, versusNext, walkMinutes, type Step } from '../board';
import { requestDirections } from '../mapFocus';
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

/** Where the service is now, from its stop times: real-time when the planner tracks it, else the timetable (and it says so). */
function Position({ leg, now }: { leg: JourneyLeg; now: number }) {
  const position = ridePosition(leg, now);
  const stops = leg.stops ?? [];
  const live = stops.some((stop) => stop.live) || leg.state === 'LIVE';
  const by = live ? 'live' : 'by the timetable';
  if (position.kind === 'before') return <span className="js-pos">{position.minutes <= 0 ? 'Due now' : `Leaves in ${position.minutes} min`}</span>;
  if (position.kind === 'at') return <span className="js-pos on">Now at {stops[position.index]!.name} <span className="faint">({by})</span></span>;
  if (position.kind === 'between') return <span className="js-pos on">Now between {stops[position.index]!.name} and {stops[position.index + 1]?.name ?? 'the next stop'} <span className="faint">({by})</span></span>;
  if (position.kind === 'arrived') return <span className="js-pos faint">Arrived</span>;
  return null;
}

/** A ride: what to catch and where from, where it is now, every stop it calls at, and where to get off. */
function RideStep({ step, now }: { step: Step; now: number }) {
  const leg = step.leg;
  const [showStops, setShowStops] = useState(false);
  const state = legStatus(leg);
  const towards = leg.towards ?? (leg.label.includes('(towards ') ? leg.label.slice(leg.label.indexOf('(towards ') + 9, -1) : null);
  const stops = leg.stops ?? [];
  const position = ridePosition(leg, now);
  const here = position.kind === 'at' || position.kind === 'between' ? position.index : -1;
  return (
    <li className={`js-step ride ${leg.mode}`}>
      <span className={`js-mark ${leg.mode}`} aria-hidden="true"><Icon name={leg.mode} /></span>
      <div className="js-body">
        <p className="js-title">
          <span className={`jl-line ${leg.mode}`}><Icon name={leg.mode} /><span className="jl-line-mode">{RIDE_LABELS[leg.mode]}</span>{leg.line ? <span className="jl-line-no">{leg.line}</span> : null}</span>
          {towards ? <span>towards <strong>{towards}</strong></span> : null}
          {step.pattern ? <span className={`tag ${step.pattern === 'Limited stops' ? 'good' : 'neutral'}`}>{step.pattern}</span> : null}
        </p>
        <p className="js-row">
          <span>Board at <strong>{leg.from ? stopText(leg.from, null) : 'the stop'}</strong>{leg.fromPlatform ? <> · <strong className="js-platform">{leg.fromPlatform}</strong></> : null}</span>
          {leg.startAt ? <span className="js-time">{clock(leg.startAt)}</span> : null}
        </p>
        <p className="js-row js-status">
          <span className={`jl-status ${state.tone}`}><span className="jl-dot" aria-hidden="true" /> {state.text}</span>
          <Position leg={leg} now={now} />
        </p>
        {stops.length > 2 ? (
          <>
            <button type="button" className="link-btn js-stops-btn" aria-expanded={showStops} onClick={() => { tap(); setShowStops((value) => !value); }}>
              {showStops ? 'Hide the stops' : `${stops.length - 1} stops · ${duration(leg.durationMinutes)} · show every stop`}
            </button>
            {showStops ? (
              <ol className="js-stops" aria-label={`Stops on the ${leg.line ?? RIDE_LABELS[leg.mode]}`}>
                {stops.map((stop, index) => (
                  <li key={`${stop.name}:${index}`} className={`js-stop${index === here ? ' here' : ''}${index < here ? ' passed' : ''}${index === 0 || index === stops.length - 1 ? ' end' : ''}`}>
                    <span className="js-stop-dot" aria-hidden="true" />
                    <span className="js-stop-name">{stop.name}{stop.platform ? <span className="faint"> · {stop.platform}</span> : null}{index === here ? <span className="js-here"> ← {position.kind === 'between' ? 'just left' : 'here now'}</span> : null}</span>
                    <span className={`js-stop-time${stop.live ? ' live' : ''}`}>{stop.at ? clock(stop.at) : ''}</span>
                  </li>
                ))}
              </ol>
            ) : null}
          </>
        ) : null}
        <p className="js-row">
          <span>Get off at <strong>{leg.to ? stopText(leg.to, null) : 'your stop'}</strong>{leg.toPlatform ? <> · {leg.toPlatform}</> : null}</span>
          {leg.endAt ? <span className="js-time">{clock(leg.endAt)}</span> : null}
        </p>
      </div>
    </li>
  );
}

/** The journey as steps to follow: walk here, catch this from that platform, get off there, walk on. */
function Steps({ option, patterns, now }: { option: TransitOption; patterns: Array<'Limited stops' | 'All stops' | null>; now: number }) {
  return (
    <ol className="js-steps" aria-label="Step by step">
      {journeySteps(option, patterns).map((step, index) =>
        step.kind === 'ride' ? (
          <RideStep key={index} step={step} now={now} />
        ) : (
          <li key={index} className={`js-step ${step.kind}`}>
            <span className={`js-mark ${step.leg.mode}`} aria-hidden="true"><Icon name={step.kind === 'walk' ? (step.leg.mode === 'cycle' ? 'cycle' : 'walk') : 'history'} /></span>
            <div className="js-body"><p className="js-row"><span>{step.text}</span>{step.leg.startAt && step.kind === 'walk' ? <span className="js-time faint">{clock(step.leg.startAt)}</span> : null}</p></div>
          </li>
        ),
      )}
    </ol>
  );
}

/** The next journey, large: the countdown, when to set off, the ends and platforms, the status and the lines. */
function NextCard({ option, from, to, now, labels, patterns, open, toggle, onRide }: { option: TransitOption; from: string; to: string; now: number; labels: string[]; patterns: Array<'Limited stops' | 'All stops' | null>; open: boolean; toggle: () => void; onRide?: (option: TransitOption) => void }) {
  const ends = boardEnds(option, from, to);
  const go = leaveBy(option);
  const gone = hasLeft(option, now);
  // Past the time to set off, but the service is still at the stop or on its way there.
  const setOff = !gone && option.departAt < now - 30_000;
  const first = go.first;
  return (
    <section className={`jl-next${gone ? ' gone' : ''}`} aria-label="Next journey">
      <div className="jl-next-head">
        <div>
          <p className="section-label">{gone ? 'Already left' : setOff && first ? 'Next · leaves the stop in' : 'Next'}</p>
          <p className="jl-countdown">{gone ? clock(option.departAt) : journeyCountdown(option, now)}</p>
          <p className="jl-leave">
            {go.walk > 0 && first ? `Leave by ${dayClock(go.at, now)}: ${go.walk} min walk to ${stopText(first.from ?? ends.from.name, first.fromPlatform)}` : first ? `${RIDE_LABELS[first.mode]} ${first.line ?? ''} leaves ${clock(go.at)} from ${stopText(ends.from.name, ends.from.platform)}` : `Leave at ${clock(go.at)}`}
          </p>
        </div>
        <Lines option={option} />
      </div>
      <Strip option={option} />
      <p className="jl-row-plain">{journeyLine(option)}</p>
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
        <button type="button" className="link-btn jl-more" aria-expanded={open} onClick={() => { tap(); toggle(); }}>{open ? 'Hide the steps' : 'Step by step: platforms, stops and times'}</button>
        {onRide ? <button type="button" className="jl-ride" onClick={() => { tap(); onRide(option); }}><Icon name="ride" /> Ride it in 3D</button> : null}
      </div>
      {open ? <Steps option={option} patterns={patterns} now={now} /> : null}
      {open ? <p className="faint jl-note">{option.fare.label}: {fareText(option)}. {option.fare.explanation}</p> : null}
      {open && option.disruptions.length ? <ul className="cells inset">{option.disruptions.map((item) => <DisruptionItem key={item.id} item={item} />)}</ul> : null}
    </section>
  );
}

/** A later journey, compact: when, the strip, how long, what it costs, and why it might beat the next one. */
function LaterRow({ option, next, now, labels, patterns, open, toggle, onRide }: { option: TransitOption; next: TransitOption; now: number; labels: string[]; patterns: Array<'Limited stops' | 'All stops' | null>; open: boolean; toggle: () => void; onRide?: (option: TransitOption) => void }) {
  const why = versusNext(option, next);
  const picks = labels.filter((label) => label !== 'All tracked');
  return (
    <li className={`jl-row${open ? ' open' : ''}`}>
      <button type="button" className="jl-row-head" aria-expanded={open} onClick={() => { tap(); toggle(); }}>
        <span className="jl-row-when">
          <strong>{dayClock(option.departAt, now)}</strong>
          <span className="faint">{journeyCountdown(option, now)}</span>
        </span>
        <span className="jl-row-main">
          <Strip option={option} />
          <span className="jl-row-plain">{journeyLine(option)}{patterns.some(Boolean) ? ` · ${patterns.filter(Boolean).join(', ')}` : ''}</span>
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
          <Steps option={option} patterns={patterns} now={now} />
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
        <NextCard option={next} from={briefing.from.name} to={briefing.to.name} now={now} labels={labels[0] ?? []} patterns={patterns[nextIndex] ?? []} open={nextOpen} toggle={() => setOpen(nextOpen ? null : 'next')} onRide={onRide} />
      ) : (
        <p className="notice calm" role="status">{transit?.reason ?? 'Public transport could not be planned for this trip.'}</p>
      )}
      {later.length ? (
        <section className="group">
          <h3 className="group-title">More options, and why you might pick one</h3>
          <ol className="jl-rows" aria-label="Later journeys">
            {later.map((index, row) => (
              <LaterRow key={`${options[index]!.departAt}:${index}`} option={options[index]!} next={next!} now={now} labels={labels[row + 1] ?? []} patterns={patterns[index] ?? []} open={open === index} toggle={() => setOpen(open === index ? null : index)} onRide={onRide} />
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
