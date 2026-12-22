import { api } from '../api';
import { Card, Icon, Pin } from '../components';
import { useLocation } from '../location';
import { cheapestFirst, evPriceText, FAST_KW, priceIsStale, priceTiers, showsChargers, showsFuel, suitsCar } from '../ev';
import { useMapLayers } from '../mapLayers';
import { showOnMap } from '../mapFocus';
import { tap } from '../native';
import type { Settings } from '../settings';
import { useApi } from '../settings';

const km = (metres: number | null) => (metres === null ? null : metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`);

/**
 * Near you now, on the Dashboard tab: what is near you for the layers switched on on the Drive map
 * (car parks, fuel, traffic). A tap opens it on the Drive map.
 */
export function MapExtras({ settings, go }: { settings: Settings; go: (tab: string) => void }) {
  const layers = useMapLayers();
  const bays = layers.bays ?? (settings.accessibleParking ? 'accessible' : 'standard');
  const { fix } = useLocation();
  const near = fix ? { lng: Number(fix.lng.toFixed(3)), lat: Number(fix.lat.toFixed(3)) } : null;
  const key = near ? `${near.lng},${near.lat}` : '';
  const parking = useApi(() => (layers.parking && bays === 'standard' && near ? api.parkingNearby(near.lng, near.lat, 3000) : Promise.resolve(null)), [layers.parking, bays, key], 60_000);
  const wantFuel = layers.fuel && showsFuel(settings.vehicleKind);
  const wantChargers = layers.fuel && showsChargers(settings.vehicleKind);
  const chargers = useApi(() => (wantChargers && near ? api.evChargers(near.lng, near.lat, 10_000) : Promise.resolve(null)), [wantChargers, key], 900_000);
  const fuel = useApi(() => (wantFuel && near ? api.cheapest(near.lng, near.lat, settings.fuelType, settings.litres, settings.consumption, 10_000) : Promise.resolve(null)), [wantFuel, key, settings.fuelType], 300_000);
  const box = near ? [near.lng - 0.12, near.lat - 0.1, near.lng + 0.12, near.lat + 0.1].map((value) => value.toFixed(3)).join(',') : '';
  const incidents = useApi(() => (layers.traffic && near ? api.incidents(box) : Promise.resolve(null)), [layers.traffic, key], 120_000);

  const distance = (location: { lng: number; lat: number }) => (near ? Math.hypot((location.lng - near.lng) * 92_000, (location.lat - near.lat) * 111_000) : 0);
  const nearbyParking = (parking.data?.data ?? []).slice(0, 4);
  const cheapest = (fuel.data?.data.stations ?? []).slice(0, 3);
  const suited = cheapestFirst((chargers.data?.data.chargers ?? []).filter((charger) => suitsCar(charger, settings.ev)));
  const tiers = priceTiers(suited);
  const cheapestChargers = suited.slice(0, 5);
  const nearbyIncidents = [...(incidents.data?.data ?? [])].sort((a, b) => distance(a.location) - distance(b.location)).slice(0, 4);

  return (
    <>
      {!layers.parking && !layers.fuel && !layers.traffic ? (
        <Card title="Near you now">
          <p className="faint">Switch on Parking, Fuel or Traffic on the Drive map to see what is near you here.</p>
          <button type="button" className="btn-outline small extras-open" onClick={() => { tap(); go('map'); }}>
            <Icon name="map" /> Open the Drive map
          </button>
        </Card>
      ) : (
        <Card title="Near you now">
          {!near ? <p className="faint">Finding where you are…</p> : null}
          {near && layers.parking && bays === 'standard' ? (
            <section className="extras-section" aria-label="Car parks near you">
              <h3 className="group-title"><Icon name="parking" /> Car parks</h3>
              {parking.error && !parking.data ? <p className="faint">Car park spaces aren't answering just now.</p> : null}
              {parking.data && !nearbyParking.length ? <p className="faint">No car parks with live spaces within 3 km.</p> : null}
              <ul className="cells">
                {nearbyParking.map((item) => (
                  <li key={item.facility.id}>
                    <button type="button" className="cell" onClick={() => { tap(); showOnMap({ kind: 'parking', id: item.facility.id, location: item.facility.location }); }}>
                      <Pin indicator={item.indicator} compact />
                      <span className="cell-main">
                        <span className="cell-title">{item.facility.name}</span>
                        <span className="cell-sub">{[item.indicator.description.replace(/\.$/, ''), km(item.distanceMetres)].filter(Boolean).join(' · ')}</span>
                      </span>
                      <Icon name="chevron" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {near && layers.parking && bays === 'accessible' ? <p className="faint">Accessible bays show on the Drive map, as OpenStreetMap maps them (no live count).</p> : null}
          {near && wantFuel ? (
            <section className="extras-section" aria-label="Cheapest fuel near you">
              <h3 className="group-title"><Icon name="fuel" /> Cheapest {settings.fuelType} near you</h3>
              {fuel.error && !fuel.data ? <p className="faint">Fuel prices aren't answering just now.</p> : null}
              {fuel.data && !cheapest.length ? <p className="faint">No {settings.fuelType} prices within 10 km.</p> : null}
              <ul className="cells">
                {cheapest.map((station) => (
                  <li key={station.stationId}>
                    <button type="button" className="cell" onClick={() => { tap(); showOnMap({ kind: 'fuel', id: station.stationId, location: station.location }); }}>
                      <span className="cell-icon good"><Icon name="fuel" /></span>
                      <span className="cell-main">
                        <span className="cell-title">{station.name}</span>
                        <span className="cell-sub">{station.centsPerLitre.toFixed(1)} ¢/L · {station.detourKm.toFixed(1)} km detour</span>
                      </span>
                      <Icon name="chevron" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {near && wantChargers ? (
            <section className="extras-section" aria-label="Charging near you, cheapest first">
              <h3 className="group-title"><Icon name="ev" /> Charging near you, cheapest first</h3>
              {chargers.error && !chargers.data ? <p className="faint">EV chargers aren't answering just now.</p> : null}
              {chargers.data && !cheapestChargers.length ? <p className="faint">No chargers within 10 km suit your car. Your plug, power and price are set in Profile.</p> : null}
              <ul className="cells">
                {cheapestChargers.map((charger) => (
                  <li key={charger.id}>
                    <button type="button" className="cell" onClick={() => { tap(); showOnMap({ kind: 'ev', id: charger.id, location: charger.location }); }}>
                      <span className={`cell-icon ev-tier ${tiers.get(charger.id) ?? 'unknown'}`}><Icon name="ev" /></span>
                      <span className="cell-main">
                        <span className="cell-title">{charger.name}</span>
                        <span className="cell-sub">{[priceIsStale(charger) ? 'Price not confirmed' : evPriceText(charger.price), charger.maxKw !== null ? `${Math.round(charger.maxKw)} kW${charger.maxKw >= FAST_KW ? ' fast' : ''}` : null, km(charger.distanceMetres)].filter(Boolean).join(' · ')}</span>
                      </span>
                      <Icon name="chevron" />
                    </button>
                  </li>
                ))}
              </ul>
              {chargers.data ? <p className="faint">Prices as operators list them on Open Charge Map; check the charger or its app before you plug in.</p> : null}
            </section>
          ) : null}
          {near && layers.traffic ? (
            <section className="extras-section" aria-label="Traffic near you">
              <h3 className="group-title"><Icon name="alert" /> Traffic</h3>
              {incidents.error && !incidents.data ? <p className="faint">Traffic reports aren't answering just now.</p> : null}
              {incidents.data && !nearbyIncidents.length ? <p className="faint">No crashes, roadworks or closures reported near you.</p> : null}
              <ul className="cells">
                {nearbyIncidents.map((incident) => (
                  <li key={incident.id}>
                    <button type="button" className="cell" onClick={() => { tap(); showOnMap({ kind: 'incident', id: incident.id, location: incident.location }); }}>
                      <span className={`cell-icon${incident.isClosure || incident.severity === 'major' ? ' bad' : ' warn'}`}><Icon name="alert" /></span>
                      <span className="cell-main">
                        <span className="cell-title">{incident.title}</span>
                        <span className="cell-sub">{[incident.roads.slice(0, 2).join(', '), km(distance(incident.location))].filter(Boolean).join(' · ')}</span>
                      </span>
                      <Icon name="chevron" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <p className="faint">These follow the Parking, Fuel and Traffic buttons on the Drive map.</p>
        </Card>
      )}
    </>
  );
}
