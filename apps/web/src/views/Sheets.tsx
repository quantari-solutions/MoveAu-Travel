import { useEffect, useRef, useState } from 'react';
import { api, type AccessibleSpot, type CongestionLevel, type EvCharger, type FuelItem, type ParkingItem, type ParkingZone, type Prediction, type PredictionLive, type TrafficIncident, type TrafficSegment, type VehiclePosition } from '../api';
import { DemoTag, ErrorNote, Icon, Loading, Pin, StateTag } from '../components';
import { accessibleBaysText, age, centsPerLitre, clock, distance, money, parkingStateText } from '../format';
import { chargeCost, evPriceText, FAST_KW, PLUG_LABELS, type PriceTier, listingAge, priceIsStale } from '../ev';
import { headFor } from '../parkingLevels';
import type { EvNeeds } from '../settings';
import { onRefresh, trackRefresh } from '../refresh';
import { useApi } from '../settings';
import { headingText, lineName, modeColour, modeName, occupancyText, speedKmh } from '../transitLines';
import { FUEL_TYPES, type FuelType } from '@moveau/shared-types';
import type { Fix } from '../location';

function Close({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" className="icon-btn" onClick={onClose} aria-label="Close details">
      ×
    </button>
  );
}

function SaveButton({ saved, onToggle }: { saved: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={saved ? 'btn-primary' : 'btn-outline'} onClick={onToggle} aria-pressed={saved}>
      {saved ? '★ Saved' : '☆ Save'}
    </button>
  );
}

function DirectionsButton({ onClick, label = 'Directions' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="btn-primary" onClick={onClick}>
      <Icon name="directions" /> {label}
    </button>
  );
}

/** Where the spaces are: one row per level, deck or area, as the provider counts them. */
export function Levels({ zones, compact = false }: { zones: ParkingZone[]; compact?: boolean }) {
  return (
    <div className={`levels${compact ? ' compact' : ''}`} role="list" aria-label="Spaces by level">
      {zones.map((zone) => {
        const share = zone.capacity && zone.available !== null ? Math.max(0, Math.min(1, zone.available / zone.capacity)) : null;
        const tone = share === null ? 'neutral' : share < 0.05 ? 'bad' : share < 0.2 ? 'warn' : 'good';
        return (
          <div key={zone.id} className={`level-row ${tone}`} role="listitem">
            <span className="level-name">{zone.name}</span>
            <span className="level-bar" aria-hidden="true">
              <span className="level-fill" style={{ width: `${Math.round((share ?? 0) * 100)}%` }} />
            </span>
            <span className="level-count mono">{zone.available === null ? '?' : zone.available}{zone.capacity ? ` / ${zone.capacity}` : ''}</span>
          </div>
        );
      })}
      {!compact ? <p className="faint">Free spaces per level or area, as Transport for NSW counts them. The source does not count single bays, so the app can't point to one bay.</p> : null}
    </div>
  );
}

/** Next quarter hour, at least 30 minutes ahead, as a local datetime-input value. */
function defaultArrival(now: number): string {
  const at = new Date(Math.ceil((now + 30 * 60_000) / 900_000) * 900_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

function Sparkline({ readings, capacity }: { readings: Array<{ observedAt: string; available: number }>; capacity: number | null }) {
  if (readings.length < 2) return <p className="faint">Not enough readings for a chart yet.</p>;
  const width = 320;
  const height = 64;
  const max = Math.max(capacity ?? 0, ...readings.map((r) => r.available), 1);
  const t0 = Date.parse(readings[0]!.observedAt);
  const t1 = Date.parse(readings.at(-1)!.observedAt);
  const points = readings.map((r) => `${(((Date.parse(r.observedAt) - t0) / Math.max(1, t1 - t0)) * width).toFixed(1)},${(height - (r.available / max) * height).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} role="img" aria-label={`Free spaces over the last 24 hours, from ${readings[0]!.available} to ${readings.at(-1)!.available}`}>
      <polyline points={points} fill="none" stroke="#f0c44c" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      <line x1="0" x2={width} y1={height - 0.5} y2={height - 0.5} stroke="currentColor" strokeOpacity="0.2" />
    </svg>
  );
}

export function FacilitySheet({ id, onClose, saved, onToggleSave, onDirections, on3D }: { id: string; onClose: () => void; saved: boolean; onToggleSave: (item: ParkingItem) => void; onDirections?: (item: ParkingItem) => void; on3D?: (item: ParkingItem) => void }) {
  const facility = useApi(() => api.facility(id), [id], 30_000);
  const history = useApi(() => api.history(id, 24), [id]);
  const [arrival, setArrival] = useState(() => defaultArrival(Date.now()));
  const [prediction, setPrediction] = useState<{ result: Prediction; at: string; live: PredictionLive | null; note: string | null } | null>(null);
  const [predictError, setPredictError] = useState<string | null>(null);
  const [predicting, setPredicting] = useState(false);
  const arrivalRef = useRef(arrival);
  arrivalRef.current = arrival;
  const shown = useRef(false);
  shown.current = prediction !== null;

  const predict = async () => {
    setPredictError(null);
    setPredicting(true);
    try {
      // An arrival time that has passed (the sheet was left open) moves to the next sensible one.
      let when = arrivalRef.current;
      if (!(Date.parse(new Date(when).toISOString()) > Date.now() - 4 * 60_000)) {
        when = defaultArrival(Date.now());
        setArrival(when);
      }
      const iso = new Date(when).toISOString();
      const response = await api.prediction(id, iso);
      setPrediction({ result: response.data.prediction, at: iso, live: response.data.live ?? null, note: response.data.note ?? null });
    } catch (error) {
      setPredictError((error as Error).message);
    } finally {
      setPredicting(false);
    }
  };
  const predictRef = useRef(predict);
  predictRef.current = predict;
  // Refresh (top bar) estimates again, with the latest live count, if an estimate is open.
  useEffect(() => onRefresh(() => void (shown.current ? trackRefresh(predictRef.current()) : null)), []);
  // A different car park starts without the last one's estimate.
  useEffect(() => setPrediction(null), [id]);

  if (facility.error && !facility.data) return <ErrorNote message={facility.error} />;
  if (!facility.data) return <Loading what="car park" />;
  const item = facility.data.data;
  const { facility: f, occupancy: o } = item;
  const prices = f.prices;
  const priceText = prices.confirmedFree
    ? 'Free (confirmed by source)'
    : [prices.hourlyCents !== null ? `${money(prices.hourlyCents)}/h` : null, prices.earlyBirdCents !== null ? `early bird ${money(prices.earlyBirdCents)}` : null, prices.dailyMaxCents !== null ? `daily max ${money(prices.dailyMaxCents)}` : null]
        .filter(Boolean)
        .join(' · ') || 'Price unknown';

  return (
    <div className="list">
      <div className="card-title" style={{ marginBottom: 0 }}>
        <div>
          <p className="section-label">{f.category.replaceAll('_', ' ')}</p>
          <h2 style={{ fontSize: 19 }}>{f.name}</h2>
        </div>
        <Close onClose={onClose} />
      </div>
      <div className="legs">
        <Pin indicator={item.indicator} />
        {o ? <span className={`tag ${o.state === 'STALE' ? 'bad' : o.state.startsWith('CONFIRMED') ? 'good' : 'neutral'}`}>{parkingStateText(o.state)}</span> : null}
        {f.source.synthetic ? <DemoTag /> : null}
      </div>
      <p className="muted">{item.indicator.description}</p>
      {o && o.available !== null ? (
        <div className="kpis">
          <div className="kpi">
            <div className="kpi-value">{o.approximate ? '~' : ''}{o.available}</div>
            <div className="kpi-label">free of {o.capacity ?? '?'}</div>
          </div>
          <div className="kpi">
            <div className="kpi-value">{o.occupancyPercent ?? '?'}%</div>
            <div className="kpi-label">occupied</div>
          </div>
        </div>
      ) : null}
      {o?.zones?.length ? (
        <>
          <p className="section-label">Where the spaces are</p>
          {headFor(o.zones, o.approximate) ? <p className="head-for"><Icon name="parking" /> {headFor(o.zones, o.approximate)}</p> : null}
          <Levels zones={o.zones} />
        </>
      ) : null}
      <p className="faint">
        Updated {age(o?.source.observedAt ?? null, Date.now())} · Source: {f.source.providerName}
        {o?.approximate ? ' · counts are estimates' : ''}
      </p>
      <p className="access-line">
        <Icon name="accessible" /> {accessibleBaysText(item.accessible ?? null, f.accessibleSpaces)}
      </p>
      {history.data ? <Sparkline readings={history.data.data.readings} capacity={o?.capacity ?? f.totalSpaces} /> : null}
      <div className="notice" style={{ fontSize: 13 }}>
        <strong>Price:</strong> {priceText}
        {f.eligibility ? <><br /><strong>Eligibility:</strong> {f.eligibility}</> : null}
        {f.restrictions ? <><br /><strong>Restrictions:</strong> {f.restrictions}</> : null}
        {f.maxHeightMetres ? <><br /><strong>Max height:</strong> {f.maxHeightMetres} m</> : null}
      </div>
      <div className="list">
        <label className="field">
          Arriving at
          <input type="datetime-local" value={arrival} onChange={(event) => setArrival(event.target.value)} />
        </label>
        <button type="button" className="btn-outline" onClick={() => void predict()} disabled={predicting} aria-busy={predicting}>
          {predicting ? 'Estimating…' : 'Estimate spaces on arrival'}
        </button>
        {predictError ? <p className="error">{predictError}</p> : null}
        {prediction ? (
          <div className="notice">
            {prediction.live && prediction.live.available !== null ? (
              <>
                <strong>Live now:</strong> {prediction.live.approximate ? '~' : ''}
                {prediction.live.available} free{prediction.live.capacity !== null ? ` of ${prediction.live.capacity}` : ''} · {parkingStateText(prediction.live.state)} · updated {age(prediction.live.observedAt, Date.now())}
                <br />
              </>
            ) : (
              <>
                <strong>Live now:</strong> no live count from the source at the moment.
                <br />
              </>
            )}
            {prediction.result.status === 'OK' ? (
              <>
                <strong>At {clock(prediction.at)}:</strong> about <strong>{prediction.result.expectedAvailable}</strong> spaces (likely range {prediction.result.lowerAvailable}–{prediction.result.upperAvailable}). Chance of at least one space:{' '}
                {Math.round(prediction.result.probabilityAtLeastOne * 100)}%. Confidence {prediction.result.confidence}.<br />
                <span className="faint">
                  {prediction.result.method} Estimate, not a live count.{prediction.note ? ` ${prediction.note}` : ''}
                </span>
              </>
            ) : (
              <>
                <strong>At {clock(prediction.at)}:</strong> no estimate yet ({prediction.result.sampleSize} past readings for that day and time).<br />
                <span className="faint">{prediction.note ?? prediction.result.message}</span>
              </>
            )}
          </div>
        ) : null}
      </div>
      <div className="sheet-actions">
        {onDirections ? <DirectionsButton onClick={() => onDirections(item)} /> : null}
        {on3D ? (
          <button type="button" className="btn-outline" onClick={() => on3D(item)}>
            <Icon name="map" /> 3D view
          </button>
        ) : null}
        <SaveButton saved={saved} onToggle={() => onToggleSave(item)} />
      </div>
    </div>
  );
}

/** An accessible (disabled) parking spot from OpenStreetMap: where it is and how many bays, never whether one is free. */
export function AccessibleSheet({ spot, onClose, onDirections }: { spot: AccessibleSpot; onClose: () => void; onDirections: () => void }) {
  const bays = spot.bays === null ? 'Accessible bays: some, number not mapped' : spot.bays === 1 ? '1 accessible bay' : `${spot.bays} accessible bays`;
  return (
    <div className="list">
      <div className="card-title" style={{ marginBottom: 0 }}>
        <div>
          <p className="section-label">{spot.kind === 'car_park' ? 'Car park with accessible bays' : 'Accessible parking'}</p>
          <h2 style={{ fontSize: 19 }}>{spot.name}</h2>
          <p className="faint">{distance(spot.distanceMetres)} from the middle of the map{spot.operator ? ` · ${spot.operator}` : ''}</p>
        </div>
        <Close onClose={onClose} />
      </div>
      <div className="legs">
        <span className="pin accessible solid"><Icon name="accessible" /> {spot.bays === null ? '?' : spot.bays}</span>
        <span className="tag neutral">no live count</span>
      </div>
      <p className="muted">
        {bays}
        {spot.kind === 'car_park' && spot.totalSpaces !== null ? ` of ${spot.totalSpaces} in the car park` : ''}.
        {spot.fee === true ? ' A fee applies.' : spot.fee === false ? ' Free parking.' : ''}
      </p>
      <p className="faint">Where the bays are, from OpenStreetMap. Nobody counts whether accessible bays are free, so none is shown. A Mobility Parking Scheme permit must be displayed.</p>
      <div className="sheet-actions">
        <DirectionsButton onClick={onDirections} />
      </div>
      <p className="faint">© OpenStreetMap contributors (ODbL).</p>
    </div>
  );
}

const TIER_WORDS: Record<PriceTier, string> = { cheap: 'Among the cheapest here', mid: 'Middling price here', dear: 'Among the dearest here', unknown: 'Price not listed' };

/** An EV charger: what it costs (as the operator lists it), what a 10–80% top-up would cost the traveller's car, and its plugs. */
export function EvSheet({ item, needs, tier, onClose, onDirections, directionsLabel }: { item: EvCharger; needs: EvNeeds; tier: PriceTier; onClose: () => void; onDirections?: () => void; directionsLabel?: string }) {
  const now = Date.now();
  const stale = priceIsStale(item, now);
  // No cost is worked out from a price too old to rely on.
  const cost = stale ? null : chargeCost(item.price, needs.batteryKwh);
  const plugs = [...item.plugs].sort((a, b) => (b.kw ?? 0) - (a.kw ?? 0));
  return (
    <div className="list">
      <div className="card-title" style={{ marginBottom: 0 }}>
        <div>
          <p className="section-label">EV charger{item.operator ? ` · ${item.operator}` : ''}</p>
          <h2 style={{ fontSize: 19 }}>{item.name}</h2>
          <p className="faint">{item.address}</p>
        </div>
        <Close onClose={onClose} />
      </div>
      <div className={`ev-price ${stale ? 'unknown' : tier}`}>
        <strong>{stale ? 'Price not confirmed' : evPriceText(item.price)}</strong>
        <span>{stale ? `Last listed as ${evPriceText(item.price)}, ${listingAge(item.updatedAt!, now)}. It has probably changed: check the price in the operator’s app or at the charger.` : TIER_WORDS[tier]}</span>
        {cost ? <span>10–80% of your {needs.batteryKwh} kWh battery ({cost.kwh} kWh): {cost.min === cost.max ? `$${cost.min.toFixed(2)}` : `$${cost.min.toFixed(2)}–${cost.max.toFixed(2)}`}</span> : null}
      </div>
      {item.priceText && !stale ? <p className="faint">Listed on Open Charge Map: “{item.priceText}”</p> : null}
      {plugs.length ? (
        <table className="fuel-table">
          <thead>
            <tr><th>Plug</th><th>Power</th><th>How many</th></tr>
          </thead>
          <tbody>
            {plugs.map((plug, index) => (
              <tr key={`${plug.name}-${index}`} className={needs.plug === plug.kind ? 'mine' : ''}>
                <td>{plug.kind === 'other' ? plug.name : PLUG_LABELS[plug.kind]}{needs.plug === plug.kind ? <small className="faint"> your plug</small> : null}</td>
                <td className="mono">{plug.kw !== null ? `${Math.round(plug.kw)} kW` : '—'}{plug.kw !== null && plug.kw >= FAST_KW ? <small className="ev-fast"> ⚡ fast</small> : null}</td>
                <td className="mono">{plug.count || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="faint">Plugs not listed.</p>}
      <p className="faint">
        {[
          item.operational === true ? 'Listed as working' : item.operational === false ? 'Listed as not working' : null,
          item.membership ? 'Needs a membership or the operator’s app' : null,
          item.updatedAt ? `details updated ${age(item.updatedAt, now)}` : null,
          'no live availability',
          'Source: Open Charge Map',
        ].filter(Boolean).join(' · ')}
      </p>
      <div className="sheet-actions">
        {onDirections ? <DirectionsButton onClick={onDirections} {...(directionsLabel ? { label: directionsLabel } : {})} /> : null}
      </div>
    </div>
  );
}

export function FuelSheet({ item, fuelType, onClose, saved, onToggleSave, onDirections, directionsLabel }: { item: FuelItem; fuelType?: FuelType; onClose: () => void; saved: boolean; onToggleSave: () => void; onDirections?: () => void; directionsLabel?: string }) {
  const now = Date.now();
  // Every fuel the station sells, the traveller's own fuel first, then in the usual order (unleaded, premium, diesel, LPG).
  const order = (type: FuelType) => (type === fuelType ? -1 : FUEL_TYPES.indexOf(type));
  const prices = [...item.prices].sort((a, b) => order(a.fuelType) - order(b.fuelType));
  return (
    <div className="list">
      <div className="card-title" style={{ marginBottom: 0 }}>
        <div>
          <p className="section-label">Fuel station</p>
          <h2 style={{ fontSize: 19 }}>{item.station.name}</h2>
          <p className="faint">{item.station.address}</p>
        </div>
        <Close onClose={onClose} />
      </div>
      {item.station.source.synthetic ? <div><DemoTag /></div> : null}
      <table className="fuel-table">
        <thead>
          <tr><th>Fuel</th><th>Now</th><th>Next</th><th>Reported</th></tr>
        </thead>
        <tbody>
          {prices.map((price) => (
            <tr key={price.fuelType} className={price.fuelType === fuelType ? 'mine' : ''}>
              <td>{price.label}{price.fuelType === fuelType ? <small className="faint"> your fuel</small> : null}</td>
              <td className="mono">{centsPerLitre(price.current?.centsPerLitre)}</td>
              <td className="mono">{price.upcoming ? `${centsPerLitre(price.upcoming.centsPerLitre)} from ${clock(price.upcoming.effectiveFrom)}` : '—'}</td>
              <td>{price.current ? <>{age(price.current.reportedAt ?? null, now)}{price.current.state !== 'REPORTED' ? <> <StateTag state={price.current.state} /></> : null}</> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="faint">{prices.length ? `${prices.length} fuel${prices.length === 1 ? '' : 's'} as the station reported them` : 'No prices reported'} · Source: {item.station.source.providerName}</p>
      <div className="sheet-actions">
        {onDirections ? <DirectionsButton onClick={onDirections} {...(directionsLabel ? { label: directionsLabel } : {})} /> : null}
        <SaveButton saved={saved} onToggle={onToggleSave} />
      </div>
    </div>
  );
}

export function IncidentSheet({ incident, onClose }: { incident: TrafficIncident; onClose: () => void }) {
  const now = Date.now();
  return (
    <div className="list">
      <div className="card-title" style={{ marginBottom: 0 }}>
        <div>
          <p className="section-label">{incident.isClosure ? 'Road closure' : incident.category.replaceAll('_', ' ')}</p>
          <h2 style={{ fontSize: 18 }}>{incident.title}</h2>
        </div>
        <Close onClose={onClose} />
      </div>
      <div className="legs">
        <span className={`tag ${incident.severity === 'major' ? 'bad' : ''}`}>{incident.severity}</span>
        {incident.sources.some((s) => s.synthetic) ? <DemoTag /> : null}
      </div>
      {incident.description ? <p className="muted">{incident.description}</p> : null}
      <p className="faint">Roads: {incident.roads.join(', ') || 'not given'}</p>
      <p className="faint">
        Started {age(incident.startedAt, now)} · updated {age(incident.lastUpdatedAt, now)}
      </p>
      <p className="notice">Expected clearance: {incident.expectedClearanceAt ? clock(incident.expectedClearanceAt) : 'not provided by the source. MoveAU does not guess.'}</p>
      <p className="faint">Sources: {[...new Set(incident.sources.map((s) => s.providerName))].join(', ')}</p>
    </div>
  );
}

/** A live train or Metro on the map: which line, where it is heading, how fast, how full, and how fresh the position is. */
export function VehicleSheet({ vehicle, following, onFollow, onClose }: { vehicle: VehiclePosition | null; following: boolean; onFollow: () => void; onClose: () => void }) {
  const now = Date.now();
  if (!vehicle) {
    return (
      <div className="list">
        <div className="card-title" style={{ marginBottom: 0 }}>
          <div>
            <p className="section-label">Live service</p>
            <h2 style={{ fontSize: 18 }}>No longer in the live feed</h2>
          </div>
          <Close onClose={onClose} />
        </div>
        <p className="muted">This service is no longer in Transport for NSW's live positions for this part of the map. It has usually finished its trip or moved off screen. Tap another dot to see it.</p>
      </div>
    );
  }
  const operator = vehicle.operator ?? null;
  const line = lineName(vehicle.mode, vehicle.routeId, operator);
  // The feed's trip description, such as "16:48 Cronulla Station to Bondi Junction Station".
  const trip = vehicle.label?.trim() || null;
  const heading = headingText(vehicle.bearing);
  const speed = speedKmh(vehicle.speedMetresPerSecond);
  const full = occupancyText(vehicle.occupancy);
  const estimated = vehicle.positionSource === 'ESTIMATED';
  const positionText = estimated
    ? 'Estimated position, not GPS'
    : vehicle.state === 'LIVE'
      ? 'Live GPS position'
      : vehicle.state === 'STALE'
        ? 'Last known position: the vehicle has not reported for a while'
        : 'Position from the feed, time not confirmed';
  const moving = speed === null ? null : speed < 2 ? 'Stopped or nearly stopped' : `Moving at about ${speed} km/h`;
  return (
    <div className="list">
      <div className="card-title" style={{ marginBottom: 0 }}>
        <div>
          <p className="section-label">
            <span className="mode-dot inline" style={{ background: modeColour(vehicle.mode) }} aria-hidden="true" /> {modeName(vehicle.mode)}{operator ? ` · ${operator}` : ''}
          </p>
          <h2 style={{ fontSize: 18 }}>{line ?? trip ?? `${modeName(vehicle.mode)} service`}</h2>
        </div>
        <Close onClose={onClose} />
      </div>
      <div className="legs">
        <span className={`tag ${vehicle.state === 'LIVE' && !estimated ? 'good' : vehicle.state === 'STALE' ? 'bad' : 'neutral'}`}>{vehicle.state === 'LIVE' && !estimated ? 'LIVE' : vehicle.state === 'STALE' ? 'OUT OF DATE' : 'ESTIMATED'}</span>
        {vehicle.source.synthetic ? <DemoTag /> : null}
      </div>
      <dl className="facts">
        {line && trip ? (
          <>
            <dt>Trip</dt>
            <dd>{trip}</dd>
          </>
        ) : null}
        <dt>Moving</dt>
        <dd>{[moving, heading].filter(Boolean).join(', ') || 'Speed and direction not reported'}</dd>
        <dt>How full</dt>
        <dd>{full ?? 'Not reported for this service'}</dd>
        <dt>Position</dt>
        <dd>{positionText} · updated {age(vehicle.source.observedAt, now)}</dd>
        {vehicle.routeId ? (
          <>
            <dt>Route code</dt>
            <dd className="mono">{vehicle.routeId}</dd>
          </>
        ) : null}
      </dl>
      <p className="faint">
        Source: {vehicle.source.providerName}. {vehicle.mode === 'train' && operator === 'NSW TrainLink' ? 'NSW TrainLink positions refresh every few minutes.' : vehicle.mode === 'train' || vehicle.mode === 'metro' ? 'Positions refresh every 15 seconds while the Transport layer is on.' : 'Positions refresh every 30 seconds to a few minutes, depending on the network.'}
      </p>
      <div className="sheet-actions">
        <button type="button" className={following ? 'btn-primary' : 'btn-outline'} aria-pressed={following} onClick={onFollow}>
          {following ? 'Following this service' : 'Follow on the map'}
        </button>
      </div>
    </div>
  );
}

const LEVEL_WORDS: Record<CongestionLevel, string> = {
  FREE_FLOW: 'Moving freely',
  MODERATE: 'Moderate traffic',
  SLOW: 'Slow traffic',
  HEAVY: 'Heavy traffic',
  SEVERE: 'Very slow or stopped',
  UNKNOWN: 'Speed not known',
};

/** A coloured traffic line on the map: the road, how fast traffic is moving and how that compares with normal. */
export function SegmentSheet({ segment, legendLabel, onClose }: { segment: TrafficSegment | null; legendLabel: string | null; onClose: () => void }) {
  const now = Date.now();
  if (!segment) {
    return (
      <div className="list">
        <div className="card-title" style={{ marginBottom: 0 }}>
          <div>
            <p className="section-label">Traffic</p>
            <h2 style={{ fontSize: 18 }}>No longer reported</h2>
          </div>
          <Close onClose={onClose} />
        </div>
        <p className="muted">This stretch of road has dropped out of the latest traffic data.</p>
      </div>
    );
  }
  const current = segment.currentSpeedKmh;
  const usual = segment.freeFlowSpeedKmh;
  const ratio = current !== null && usual ? Math.round((current / usual) * 100) : null;
  return (
    <div className="list">
      <div className="card-title" style={{ marginBottom: 0 }}>
        <div>
          <p className="section-label">Traffic</p>
          <h2 style={{ fontSize: 18 }}>{segment.roadName ?? 'Unnamed road'}</h2>
        </div>
        <Close onClose={onClose} />
      </div>
      <div className="legs">
        <span className={`tag ${segment.level === 'FREE_FLOW' ? 'good' : segment.level === 'HEAVY' || segment.level === 'SEVERE' ? 'bad' : 'neutral'}`}>{legendLabel ?? LEVEL_WORDS[segment.level] ?? segment.level}</span>
        {segment.source.synthetic ? <DemoTag /> : null}
      </div>
      <dl className="facts">
        <dt>Speed now</dt>
        <dd>{current !== null ? `About ${Math.round(current)} km/h` : 'Not reported'}</dd>
        <dt>Usual speed</dt>
        <dd>{usual !== null ? `About ${Math.round(usual)} km/h when the road is clear` : 'Not reported'}</dd>
        {ratio !== null ? (
          <>
            <dt>Compared with usual</dt>
            <dd>{ratio >= 95 ? 'As fast as usual' : `${ratio}% of the usual speed`}</dd>
          </>
        ) : null}
      </dl>
      <p className="faint">
        Updated {age(segment.source.observedAt, now)} · Source: {segment.source.providerName}
      </p>
    </div>
  );
}

/** The blue dot: how sure the phone is of the position, and what MoveAU does with it. */
export function MeSheet({ fix, onClose, onNearby, onShare }: { fix: Fix | null; onClose: () => void; onNearby: () => void; onShare: () => void }) {
  const now = Date.now();
  const speed = fix ? speedKmh(fix.speed) : null;
  return (
    <div className="list">
      <div className="card-title" style={{ marginBottom: 0 }}>
        <div>
          <p className="section-label">You</p>
          <h2 style={{ fontSize: 18 }}>Your location</h2>
        </div>
        <Close onClose={onClose} />
      </div>
      {fix ? (
        <dl className="facts">
          <dt>Accuracy</dt>
          <dd>Within about {Math.max(1, Math.round(fix.accuracy))} m (the light blue circle)</dd>
          <dt>Moving</dt>
          <dd>{speed === null || speed < 2 ? 'Standing still or walking slowly' : `About ${speed} km/h${fix.heading !== null ? `, ${headingText(fix.heading)}` : ''}`}</dd>
          <dt>Updated</dt>
          <dd>{age(new Date(fix.at).toISOString(), now)}</dd>
        </dl>
      ) : (
        <p className="muted">The phone hasn't found its position yet.</p>
      )}
      <p className="faint">Your position stays on this phone. It is sent to MoveAU's server only to find what is near you, plan a route, or while you share your live location, and isn't stored.</p>
      <div className="sheet-actions">
        <button type="button" className="btn-primary" onClick={onShare}>
          Share live location
        </button>
        <button type="button" className="btn-outline" onClick={onNearby}>
          My history
        </button>
      </div>
    </div>
  );
}

