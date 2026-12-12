import { useState } from 'react';
import type { FoodPick, FuelPick, ParkingPick, TripBriefing, TripDisruption, TripMode, TripModeKind } from './api';
import { DemoTag, Icon, Notices } from './components';
import { clock, distance, duration, money, priceText } from './format';
import { requestDirections, showOnMap } from './mapFocus';
import { tap } from './native';
import { wayCostText as costText } from './ways';

/** A trip briefing: every way to go, what might delay it, and fuel, food and parking for the trip. */

const SEVERITY_TEXT: Record<TripDisruption['severity'], string> = { info: 'Info', warning: 'Warning', minor: 'Minor', moderate: 'Moderate', major: 'Major', severe: 'Severe', unknown: 'Severity unknown' };
const serious = (item: TripDisruption) => item.isClosure || item.severity === 'major' || item.severity === 'severe';

export function DisruptionItem({ item }: { item: TripDisruption }) {
  return (
    <li className="cell">
      <span className={`cell-icon ${serious(item) ? 'bad' : 'warn'}`}><Icon name="alert" /></span>
      <div className="cell-main">
        <div className="cell-title">{item.title.replace(/^\[Demo\] /, '')} {item.synthetic ? <DemoTag /> : null}</div>
        <div className="cell-sub">
          {item.isClosure ? 'Closed · ' : `${SEVERITY_TEXT[item.severity]} · `}
          {item.kind === 'service_alert' ? 'Service alert' : item.kind === 'congestion' ? 'Traffic' : 'Road incident'}
          {item.detail ? ` · ${item.detail}` : ''}
          {item.expectedClearanceAt ? ` · until ${clock(item.expectedClearanceAt)}` : ''}
        </div>
      </div>
      {item.location ? (
        <button type="button" className="cell-action" aria-label={`Show ${item.title} on the map`} onClick={() => showOnMap({ kind: 'incident', id: item.id, location: item.location! })}>
          <Icon name="map" />
        </button>
      ) : null}
    </li>
  );
}

function ModeItem({ mode, briefing, open, toggle, onRide }: { mode: TripMode; briefing: TripBriefing; open: boolean; toggle: () => void; onRide?: (mode: TripMode) => void }) {
  if (!mode.available || !mode.journey) {
    return (
      <li className="cell mode unavailable">
        <span className="cell-icon"><Icon name={mode.kind} /></span>
        <div className="cell-main">
          <div className="cell-title">{mode.title}</div>
          <div className="cell-sub">{mode.reason}</div>
        </div>
      </li>
    );
  }
  const journey = mode.journey;
  const badges = [
    briefing.recommended === mode.kind ? 'Best' : null,
    briefing.fastest === mode.kind && briefing.recommended !== mode.kind ? 'Fastest' : null,
    briefing.cheapest === mode.kind ? 'Cheapest' : null,
  ].filter(Boolean);
  return (
    <li className={`mode${open ? ' open' : ''}${briefing.recommended === mode.kind ? ' best' : ''}`}>
      <button type="button" className="cell mode-head" aria-expanded={open} onClick={() => { tap(); toggle(); }}>
        <span className="cell-icon accent"><Icon name={mode.kind} /></span>
        <div className="cell-main">
          <div className="cell-title">
            {mode.title} {mode.synthetic ? <DemoTag /> : null}
          </div>
          <div className="cell-sub">
            {clock(journey.departAt)} → {clock(journey.arriveAt)} · {costText(mode)}
            {mode.parkAndRide ? ` · ${mode.parkAndRide.availableSpaces === null ? 'spaces unknown' : `~${mode.parkAndRide.availableSpaces} spaces`}` : ''}
          </div>
          {badges.length || mode.disruptions.length ? (
            <div className="cell-badges">
              {badges.map((badge) => <span key={badge} className="tag">{badge}</span>)}
              {mode.disruptions.length ? <span className={`tag ${mode.disruptions.some(serious) ? 'bad' : 'warn'}`}>{mode.disruptions.length} {mode.disruptions.length === 1 ? 'disruption' : 'disruptions'}</span> : null}
            </div>
          ) : null}
        </div>
        <div className="mode-time">{duration(journey.totalMinutes)}</div>
        <span className="chev" aria-hidden="true"><Icon name="chevron" /></span>
      </button>
      {open ? (
        <div className="mode-body">
          <ol className="steps">
            {journey.legs.map((leg, index) => (
              <li key={index} className={`step ${leg.mode}`}>
                <span>{leg.label}</span>
                <span className="faint">{duration(leg.durationMinutes)}</span>
              </li>
            ))}
          </ol>
          {mode.disruptions.length ? <ul className="cells inset">{mode.disruptions.map((item) => <DisruptionItem key={item.id} item={item} />)}</ul> : null}
          <div className="costs">
            {journey.cost.items.map((item) => (
              <div key={item.label} className="cost-line">
                <span>{item.label}<span className="faint"> · {item.explanation}</span></span>
                <span className="mono">{priceText(item)}</span>
              </div>
            ))}
          </div>
          <p className="faint">{mode.basis}</p>
          {onRide && mode.kind !== 'drive' && mode.kind !== 'park_and_ride' && mode.kind !== 'ride_to_station' ? <button type="button" className="jl-ride" onClick={() => { tap(); onRide(mode); }}><Icon name="ride" /> Ride it in 3D</button> : null}
        </div>
      ) : null}
    </li>
  );
}

function FuelItem({ pick, best }: { pick: FuelPick; best: boolean }) {
  return (
    <li className="cell">
      <span className={`cell-icon ${best ? 'good' : ''}`}><Icon name="fuel" /></span>
      <div className="cell-main">
        <div className="cell-title">{pick.name} {pick.synthetic ? <DemoTag /> : null}</div>
        <div className="cell-sub">
          {pick.centsPerLitre.toFixed(1)} c/L · {pick.detourKm < 0.2 ? 'on the way' : `${pick.detourKm} km extra`} · fill {money(pick.effectiveCostCents)}
          {pick.savingsVersusNearestCents > 0 ? ` · saves ${money(pick.savingsVersusNearestCents)}` : ''}
        </div>
      </div>
      <button type="button" className="cell-action" aria-label={`Show ${pick.name} on the map`} onClick={() => showOnMap({ kind: 'fuel', id: pick.stationId, location: pick.location })}>
        <Icon name="map" />
      </button>
    </li>
  );
}

export function FoodItem({ pick }: { pick: FoodPick }) {
  return (
    <li className="cell">
      <span className={`cell-icon ${pick.liked ? 'good' : ''}`}><Icon name="food" /></span>
      <div className="cell-main">
        <div className="cell-title">{pick.place.name} {pick.place.source.synthetic ? <DemoTag /> : null}</div>
        <div className="cell-sub">
          {pick.why.join(' · ')}
          {pick.passAt ? ` · you pass about ${clock(pick.passAt)}` : ` · ${distance(pick.distanceMetres)} away`}
          {pick.open === 'open' ? (pick.closesAt ? ` · open until ${pick.closesAt}` : ' · open') : ' · hours unknown, check before you go'}
        </div>
      </div>
      <button
        type="button"
        className="cell-action"
        aria-label={`Directions to ${pick.place.name}`}
        onClick={() => {
          tap();
          requestDirections({ name: pick.place.name, address: '', location: pick.place.location, kind: 'food' });
        }}
      >
        <Icon name="directions" />
      </button>
    </li>
  );
}

function ParkingItem({ pick, label }: { pick: ParkingPick; label: string }) {
  return (
    <li className="cell">
      <span className="cell-icon accent"><Icon name="parking" /></span>
      <div className="cell-main">
        <div className="cell-title"><span className="cell-kicker">{label}</span> {pick.name} {pick.synthetic ? <DemoTag /> : null}</div>
        <div className="cell-sub">
          {pick.availableSpaces === null ? 'Spaces unknown' : `~${pick.availableSpaces} spaces free`} · {duration(pick.walkingMinutes)} walk · {pick.dayCostCents === null ? pick.priceBasis : `${money(pick.dayCostCents)} (${pick.priceBasis.toLowerCase()})`}
        </div>
      </div>
      <button type="button" className="cell-action" aria-label={`Show ${pick.name} on the map`} onClick={() => showOnMap({ kind: 'parking', id: pick.facilityId, location: pick.location })}>
        <Icon name="map" />
      </button>
    </li>
  );
}

/**
 * `hide` leaves ways out (the Trips tab shows public transport on its own
 * board and never driving); the fuel, parking and food sections then follow
 * the ways that remain.
 */
export function TripView({ briefing, compact = false, hide = [], waysTitle = 'Ways to go', head = !compact, onRide }: { briefing: TripBriefing; compact?: boolean; hide?: TripModeKind[]; waysTitle?: string; head?: boolean; onRide?: (mode: TripMode) => void }) {
  const modes = briefing.modes.filter((mode) => !hide.includes(mode.kind));
  const [open, setOpen] = useState<string | null>(compact ? null : modes.some((mode) => mode.kind === briefing.recommended) ? briefing.recommended : null);
  const driving = modes.some((mode) => mode.available && (mode.kind === 'drive' || mode.kind === 'park_and_ride'));
  const transit = modes.some((mode) => mode.available && (mode.kind === 'public_transport' || mode.kind === 'park_and_ride' || mode.kind === 'ride_to_station'));
  const { parking, fuel, food } = briefing;
  return (
    <div className="trip">
      {head ? (
        <div className="trip-head">
          <h2>{briefing.from.name} <span className="accent">→</span> {briefing.to.name}</h2>
          <p className="muted">{briefing.recommendation}</p>
        </div>
      ) : null}

      <section className="group">
        <h3 className="group-title">{waysTitle}</h3>
        <ul className="cells">
          {modes.map((mode) => (
            <ModeItem key={mode.kind} mode={mode} briefing={briefing} open={open === mode.kind} toggle={() => setOpen(open === mode.kind ? null : mode.kind)} onRide={onRide} />
          ))}
        </ul>
      </section>

      {!hide.includes('drive') ? (
      <section className="group">
        <h3 className="group-title">Delays on the way</h3>
        {briefing.disruptions.length ? (
          <ul className="cells">{briefing.disruptions.map((item) => <DisruptionItem key={item.id} item={item} />)}</ul>
        ) : (
          <p className="group-empty">No track, Metro or road incidents are reported on these routes right now.</p>
        )}
      </section>
      ) : null}

      {fuel && driving ? (
        <section className="group">
          <h3 className="group-title">Cheapest {fuel.fuelType} on the way</h3>
          {fuel.picks.length ? <ul className="cells">{fuel.picks.map((pick, index) => <FuelItem key={pick.stationId} pick={pick} best={index === 0} />)}</ul> : null}
          <p className="group-foot">{fuel.note}</p>
        </section>
      ) : null}

      {food ? (
        <section className="group">
          <h3 className="group-title">Something to eat</h3>
          {driving && food.onTheWay.length ? (
            <>
              <p className="group-sub">On the way, if you drive</p>
              <ul className="cells">{food.onTheWay.map((pick) => <FoodItem key={pick.place.id} pick={pick} />)}</ul>
            </>
          ) : null}
          {transit && food.nearDestination.length ? (
            <>
              <p className="group-sub">Near {briefing.to.name}, if you take public transport</p>
              <ul className="cells">{food.nearDestination.map((pick) => <FoodItem key={pick.place.id} pick={pick} />)}</ul>
            </>
          ) : null}
          {!food.onTheWay.length && !food.nearDestination.length ? <p className="group-empty">Nothing suitable is open on the way or near the destination.</p> : null}
          {food.note ? <p className="group-foot">{food.note}</p> : null}
        </section>
      ) : null}

      {driving ? (
        <section className="group">
          <h3 className="group-title">Parking near {briefing.to.name}</h3>
          {parking.closest || parking.cheapest ? (
            <ul className="cells">
              {parking.closest ? <ParkingItem pick={parking.closest} label="Closest with spaces" /> : null}
              {parking.cheapest && parking.cheapest.facilityId !== parking.closest?.facilityId ? <ParkingItem pick={parking.cheapest} label="Cheapest" /> : null}
              {!compact
                ? parking.options
                    .filter((pick) => pick.facilityId !== parking.closest?.facilityId && pick.facilityId !== parking.cheapest?.facilityId)
                    .slice(0, 3)
                    .map((pick) => <ParkingItem key={pick.facilityId} pick={pick} label="Also near" />)
                : null}
            </ul>
          ) : null}
          {parking.note ? <p className="group-foot">{parking.note}</p> : null}
        </section>
      ) : null}

      {!compact ? <Notices notices={briefing.notices} /> : null}
    </div>
  );
}
