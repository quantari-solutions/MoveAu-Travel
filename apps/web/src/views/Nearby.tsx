import { useState } from 'react';
import { CUISINE_LABELS, DIET_LABELS, type ServiceAlert } from '@moveau/shared-types';
import { api } from '../api';
import { Card, ErrorNote, Icon, Loading, Pin, ScreenTitle } from '../components';
import { age, dayTime, distance, greeting, money } from '../format';
import { useNow } from '../clock';
import { retryLocation, useLocation } from '../location';
import { requestDirections, showOnMap } from '../mapFocus';
import { tap } from '../native';
import { foodProfileText, foodToSend, type Settings } from '../settings';
import { useApi } from '../settings';
import { FoodItem } from '../TripView';
import { lineName, modeName } from '../transitLines';
import { SavingsCalculator } from './Trips';

/** About 15 km around the traveller, for disruptions near them. */
const AROUND = 0.14;

/**
 * Nearby: live parking, fuel and disruptions around where the traveller is
 * now. Everything here comes from live sources; nothing is a sample.
 */
export function Nearby({ settings, go }: { settings: Settings; go: (tab: string) => void }) {
  const { status, fix } = useLocation();
  // Rounded to about 1 km, so walking around does not reload everything.
  const here = fix ? { lng: Number(fix.lng.toFixed(2)), lat: Number(fix.lat.toFixed(2)) } : null;
  const key = here ? `${here.lng},${here.lat}` : null;
  // Standard bays (live counts) or accessible bays (where they are, from OpenStreetMap): opens on the kind chosen in Profile.
  const [bays, setBays] = useState<'standard' | 'accessible'>(settings.accessibleParking ? 'accessible' : 'standard');
  const parking = useApi(() => (here && bays === 'standard' ? api.parkingNearby(here.lng, here.lat, 4_000) : Promise.resolve(null)), [key, bays], 30_000);
  const accessible = useApi(() => (here && bays === 'accessible' ? api.accessibleParking(here.lng, here.lat, 4_000) : Promise.resolve(null)), [key, bays], 600_000);
  const fuel = useApi(() => (here ? api.cheapest(here.lng, here.lat, settings.fuelType, settings.litres, settings.consumption, 10_000) : Promise.resolve(null)), [key, settings.fuelType, settings.litres, settings.consumption], 300_000);
  const bbox = here ? [here.lng - AROUND, here.lat - AROUND, here.lng + AROUND, here.lat + AROUND].map((value) => value.toFixed(3)).join(',') : null;
  const incidents = useApi(() => (bbox ? api.incidents(bbox) : Promise.resolve(null)), [bbox], 60_000);
  const alerts = useApi(() => api.alerts(), [], 120_000);
  // Places to eat within a short walk: a finer position (about 100 m) than the other cards, so the distances are right.
  const spot = fix ? { lng: Number(fix.lng.toFixed(3)), lat: Number(fix.lat.toFixed(3)) } : null;
  const spotKey = spot ? `${spot.lng},${spot.lat}` : null;
  const foodWanted = settings.suggestFood;
  const food = useApi(
    () => (spot && foodWanted ? api.foodSuggest({ near: spot, minutes: 1, ...(foodToSend(settings) ? { food: foodToSend(settings)! } : {}) }) : Promise.resolve(null)),
    [spotKey, foodWanted, settings.food, settings.favouriteCuisine],
    600_000,
  );
  // The greeting follows the live clock: it turns from morning to afternoon to evening while the screen is open.
  const now = useNow();
  const profileFood = foodProfileText(settings, { cuisine: CUISINE_LABELS, diet: DIET_LABELS });

  const nearbyIncidents = (incidents.data?.data ?? []).filter((incident) => !incident.ended);
  const severeAlerts = (alerts.data?.data ?? []).filter((alert) => alert.severity !== 'info').slice(0, 5);

  return (
    <div className="page">
      <ScreenTitle title={settings.name.trim() ? `${greeting(now)}, ${settings.name.trim()}` : greeting(now)} sub="Live parking, fuel, places to eat and disruptions around you." />

      <button type="button" className="where-to" onClick={() => { tap(); requestDirections(); }}>
        <span className="cell-icon accent"><Icon name="directions" /></span>
        <span className="where-to-text">
          <strong>Where to?</strong>
          <span className="faint">Turn-by-turn directions, with live incidents on your route</span>
        </span>
        <span className="chev" aria-hidden="true"><Icon name="chevron" /></span>
      </button>

      {!fix ? (
        <div className="notice calm" role="status">
          {status === 'denied' ? (
            <>
              Location is off for MoveAU, so it can't show what's near you.{' '}
              <button type="button" className="link-btn" onClick={() => void retryLocation()}>Try again</button> or allow location for MoveAU in the phone's Settings.
            </>
          ) : status === 'unsupported' ? (
            "This device can't share its location. Use the map to look around."
          ) : (
            'Finding your location…'
          )}
        </div>
      ) : null}

      {fix ? (
        <div className="grid-2">
          <Card title="Parking near you" action={<button type="button" className="group-action" onClick={() => go('map')}>Drive</button>}>
            <div className="segmented bays-switch" role="radiogroup" aria-label="Which parking bays">
              <button type="button" role="radio" aria-checked={bays === 'standard'} aria-pressed={bays === 'standard'} onClick={() => { tap(); setBays('standard'); }}>Standard</button>
              <button type="button" role="radio" aria-checked={bays === 'accessible'} aria-pressed={bays === 'accessible'} onClick={() => { tap(); setBays('accessible'); }}><Icon name="accessible" /> Accessible</button>
            </div>
            {bays === 'standard' ? (
              <>
                {parking.error && !parking.data ? <ErrorNote message={parking.error} /> : null}
                {!parking.data?.data ? (
                  parking.error ? null : <Loading what="car parks" />
                ) : parking.data.data.length === 0 ? (
                  <div className="empty">No car parks with live information within 4 km.</div>
                ) : (
                  <div className="list">
                    {parking.data.data.slice(0, 6).map((item) => (
                      <button key={item.facility.id} type="button" className="row" onClick={() => showOnMap({ kind: 'parking', id: item.facility.id, location: item.facility.location })}>
                        <Pin indicator={item.indicator} compact />
                        <div className="row-main">
                          <div className="row-title">{item.facility.name}</div>
                          <div className="faint">
                            {distance(item.distanceMetres)} away · updated {age(item.occupancy?.source.observedAt, now)}
                          </div>
                        </div>
                      </button>
                    ))}
                    <p className="faint">"~" marks counts the source estimates. Unknown is shown as "P ?", never as empty. Live counts cover standard bays only.</p>
                  </div>
                )}
              </>
            ) : (
              <>
                {accessible.error && !accessible.data ? <ErrorNote message={accessible.error} /> : null}
                {!accessible.data?.data ? (
                  accessible.error ? null : <Loading what="accessible bays" />
                ) : accessible.data.data.length === 0 ? (
                  <div className="empty">No accessible bays are mapped on OpenStreetMap within 4 km.</div>
                ) : (
                  <div className="list" aria-label="Accessible bays near you">
                    {accessible.data.data.slice(0, 8).map((spot) => (
                      <button key={spot.id} type="button" className="row" onClick={() => requestDirections({ name: spot.name, address: '', location: spot.location, kind: 'parking' })}>
                        <span className="pin accessible solid" role="img" aria-label={spot.bays === null ? 'accessible bays, number not mapped' : `${spot.bays} accessible bays`}><Icon name="accessible" /> {spot.bays === null ? '?' : spot.bays}</span>
                        <div className="row-main">
                          <div className="row-title">{spot.name}</div>
                          <div className="faint">
                            {distance(spot.distanceMetres)} away · {spot.bays === null ? 'accessible bays, number not mapped' : `${spot.bays} accessible ${spot.bays === 1 ? 'bay' : 'bays'}`}{spot.kind === 'car_park' && spot.totalSpaces !== null ? ` of ${spot.totalSpaces}` : ''}{spot.fee === false ? ' · free' : spot.fee === true ? ' · fee' : ''} · tap for directions
                          </div>
                        </div>
                      </button>
                    ))}
                    <p className="faint">Where the bays are, from OpenStreetMap (© OpenStreetMap contributors). Nobody counts whether accessible bays are free, so no live count is shown.</p>
                  </div>
                )}
              </>
            )}
          </Card>

          <Card title={`Cheapest ${settings.fuelType} near you`} action={<button type="button" className="group-action" onClick={() => go('profile')}>Your car</button>}>
            {fuel.error && !fuel.data ? <ErrorNote message={fuel.error} /> : null}
            {!fuel.data?.data ? (
              fuel.error ? null : <Loading what="fuel prices" />
            ) : fuel.data.data.stations.length === 0 ? (
              <div className="empty">No current {settings.fuelType} prices within 10 km.</div>
            ) : (
              <div className="list">
                {fuel.data.data.stations.slice(0, 4).map((station, index) => (
                  <button key={station.stationId} type="button" className="row" onClick={() => showOnMap({ kind: 'fuel', id: station.stationId, location: station.location })}>
                    <span className={`tag ${index === 0 ? 'good' : 'neutral'}`}>#{index + 1}</span>
                    <div className="row-main">
                      <div className="row-title">{station.name}</div>
                      <div className="faint">
                        {station.centsPerLitre.toFixed(1)} c/L · {station.detourKm} km detour · full {settings.litres} L tank {money(station.effectiveCostCents)}
                      </div>
                    </div>
                    <span className={`mono ${station.savingsVersusNearestCents > 0 ? 'accent' : 'faint'}`}>{station.savingsVersusNearestCents > 0 ? `save ${money(station.savingsVersusNearestCents)}` : ''}</span>
                  </button>
                ))}
                <p className="faint">From your profile: {settings.car.trim() ? `your ${settings.car.trim()}, ` : ''}a {settings.litres} L tank of {settings.fuelType} at {settings.consumption} L/100 km. Ranked by the cost of a full tank plus the fuel burnt on the detour.</p>
              </div>
            )}
            <details className="fold">
              <summary className="fold-summary">Is a cheaper servo worth the drive? Work it out</summary>
              <SavingsCalculator settings={settings} />
            </details>
          </Card>
        </div>
      ) : null}

      {fix && foodWanted ? (
        <Card title="Something to eat near you" action={<button type="button" className="group-action" onClick={() => go('profile')}>Preferences</button>}>
          <p className="faint" style={{ marginBottom: 10 }}>{profileFood ? `From your profile: ${profileFood}.` : 'No food preferences saved yet: set a first choice, cuisines, diet and budget in Profile and this follows them.'}</p>
          {food.error && !food.data ? <ErrorNote message={food.error} /> : null}
          {!food.data?.data ? (
            food.error ? null : <Loading what="places to eat" />
          ) : food.data.data.nearDestination.length ? (
            <>
              <ul className="cells inset">
                {food.data.data.nearDestination.slice(0, 3).map((pick) => (
                  <FoodItem key={pick.place.id} pick={pick} />
                ))}
              </ul>
              <p className="faint">{food.data.data.note ? `${food.data.data.note} ` : ''}{food.data.data.attribution ?? 'Places to eat: © OpenStreetMap contributors. No ratings or prices.'}</p>
            </>
          ) : (
            <div className="empty">{food.data.data.note ?? 'Nothing suitable is open within a short walk right now.'}</div>
          )}
        </Card>
      ) : null}

      <Card title={fix ? 'Disruptions near you' : 'Transport disruptions'}>
        <div className="list">
          {nearbyIncidents.slice(0, 8).map((incident) => (
            <button key={incident.id} type="button" className="row" onClick={() => showOnMap({ kind: 'incident', id: incident.id, location: incident.location })}>
              <span className={`tag ${incident.isClosure ? 'bad' : 'neutral'}`}>{incident.isClosure ? 'closure' : incident.category.replace('_', ' ')}</span>
              <div className="row-main">
                <div className="row-title">{incident.title}</div>
                <div className="faint">Updated {age(incident.lastUpdatedAt, now)}</div>
              </div>
            </button>
          ))}
          {severeAlerts.map((alert) => (
            <AlertRow key={alert.id} alert={alert} now={now} />
          ))}
          {(incidents.data || !fix) && alerts.data && nearbyIncidents.length + severeAlerts.length === 0 ? <div className="empty">No reported disruptions{fix ? ' near you' : ''}.</div> : null}
          {(incidents.error && !incidents.data) || (alerts.error && !alerts.data) ? <ErrorNote message={incidents.error ?? alerts.error ?? ''} /> : null}
        </div>
      </Card>
    </div>
  );
}

/** A transport alert: the headline, and when tapped, everything Transport for NSW said about it. */
function AlertRow({ alert, now }: { alert: ServiceAlert; now: number }) {
  const [open, setOpen] = useState(false);
  const lines = [...new Set(alert.routeIds.map((routeId) => alert.modes.map((mode) => lineName(mode, routeId)).find(Boolean) ?? routeId))];
  const modes = [...new Set(alert.modes.map(modeName))];
  return (
    <div className={`row alert-row${open ? ' open' : ''}`}>
      <button
        type="button"
        className="row-open"
        aria-expanded={open}
        onClick={() => {
          tap();
          setOpen((value) => !value);
        }}
      >
        <span className={`tag ${alert.severity === 'severe' ? 'bad' : ''}`}>{alert.severity === 'severe' ? 'severe' : 'warning'}</span>
        <div className="row-main">
          <div className="row-title">{alert.title}</div>
          {!open ? <div className="row-hint">Tap for details</div> : null}
        </div>
        <span className={`chev${open ? ' up' : ''}`} aria-hidden="true"><Icon name="chevron" /></span>
      </button>
      {open ? (
        <div className="alert-details">
          {alert.description ? <p>{alert.description}</p> : <p className="faint">Transport for NSW gave no more detail than the headline.</p>}
          <dl className="facts">
            {modes.length ? (<><dt>Affects</dt><dd>{modes.join(', ')}</dd></>) : null}
            {lines.length ? (<><dt>Lines</dt><dd>{lines.slice(0, 8).join(', ')}{lines.length > 8 ? ` and ${lines.length - 8} more` : ''}</dd></>) : null}
            {alert.stopIds.length ? (<><dt>Stops</dt><dd>{alert.stopIds.length} {alert.stopIds.length === 1 ? 'stop' : 'stops'}</dd></>) : null}
            <dt>From</dt>
            <dd>{alert.activeFrom ? dayTime(alert.activeFrom) : 'Not given'}</dd>
            <dt>Until</dt>
            <dd>{alert.activeUntil ? dayTime(alert.activeUntil) : 'Until further notice'}</dd>
          </dl>
          <p className="faint">Updated {age(alert.source.observedAt ?? alert.source.ingestedAt, now)} · Source: {alert.source.providerName}</p>
        </div>
      ) : null}
    </div>
  );
}
