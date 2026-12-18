import { api } from '../api';
import { Card, Icon, Pin } from '../components';
import { useLocation } from '../location';
import { LAYER_ICONS, LAYER_KEYS, LAYER_LABELS, setLayers, toggleLayer, useMapLayers } from '../mapLayers';
import { showOnMap } from '../mapFocus';
import { tap } from '../native';
import type { Settings } from '../settings';
import { useApi } from '../settings';
import { MAP_MODES } from '../transitLines';

const km = (metres: number | null) => (metres === null ? null : metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`);

/**
 * Extras: what the Drive map shows besides the road (car parks, fuel, traffic,
 * live public transport), switched here, with what is near you now. A tap
 * opens it on the Drive map.
 */
export function MapExtras({ settings, update, go }: { settings: Settings; update: (patch: Partial<Settings>) => void; go: (tab: string) => void }) {
  const layers = useMapLayers();
  const bays = layers.bays ?? (settings.accessibleParking ? 'accessible' : 'standard');
  const { fix } = useLocation();
  const near = fix ? { lng: Number(fix.lng.toFixed(3)), lat: Number(fix.lat.toFixed(3)) } : null;
  const key = near ? `${near.lng},${near.lat}` : '';
  const parking = useApi(() => (layers.parking && bays === 'standard' && near ? api.parkingNearby(near.lng, near.lat, 3000) : Promise.resolve(null)), [layers.parking, bays, key], 60_000);
  const fuel = useApi(() => (layers.fuel && near ? api.cheapest(near.lng, near.lat, settings.fuelType, settings.litres, settings.consumption, 10_000) : Promise.resolve(null)), [layers.fuel, key, settings.fuelType], 300_000);
  const box = near ? [near.lng - 0.12, near.lat - 0.1, near.lng + 0.12, near.lat + 0.1].map((value) => value.toFixed(3)).join(',') : '';
  const incidents = useApi(() => (layers.traffic && near ? api.incidents(box) : Promise.resolve(null)), [layers.traffic, key], 120_000);
  const toggleMode = (mode: (typeof MAP_MODES)[number]['mode']) => {
    tap();
    const on = settings.transitModes.includes(mode);
    update({ transitModes: on ? settings.transitModes.filter((entry) => entry !== mode) : [...settings.transitModes, mode] });
  };
  const distance = (location: { lng: number; lat: number }) => (near ? Math.hypot((location.lng - near.lng) * 92_000, (location.lat - near.lat) * 111_000) : 0);
  const nearbyParking = (parking.data?.data ?? []).slice(0, 4);
  const cheapest = (fuel.data?.data.stations ?? []).slice(0, 3);
  const nearbyIncidents = [...(incidents.data?.data ?? [])].sort((a, b) => distance(a.location) - distance(b.location)).slice(0, 4);

  return (
    <>
      <Card title="On the Drive map">
        <div className="map-chips extras-chips" role="toolbar" aria-label="Show on the Drive map">
          {LAYER_KEYS.map((layer) => (
            <button key={layer} type="button" className="chip glass" aria-pressed={layers[layer]} onClick={() => { tap(); toggleLayer(layer); }}>
              <Icon name={LAYER_ICONS[layer]} />
              {LAYER_LABELS[layer]}
            </button>
          ))}
        </div>
        {layers.parking ? (
          <div className="map-chips mode-chips extras-chips" role="radiogroup" aria-label="Which parking bays to show">
            <button type="button" className="chip glass small" role="radio" aria-checked={bays === 'standard'} aria-pressed={bays === 'standard'} onClick={() => { tap(); setLayers({ bays: 'standard' }); }}>
              <Icon name="parking" /> Standard bays
            </button>
            <button type="button" className="chip glass small" role="radio" aria-checked={bays === 'accessible'} aria-pressed={bays === 'accessible'} onClick={() => { tap(); setLayers({ bays: 'accessible' }); }}>
              <Icon name="accessible" /> Accessible bays
            </button>
          </div>
        ) : null}
        {layers.transport ? (
          <div className="map-chips mode-chips extras-chips" role="toolbar" aria-label="Kinds of transport to show">
            {MAP_MODES.map((entry) => (
              <button key={entry.mode} type="button" className="chip glass small" aria-pressed={settings.transitModes.includes(entry.mode)} onClick={() => toggleMode(entry.mode)}>
                <span className="mode-dot" style={{ background: entry.colour }} aria-hidden="true" />
                {entry.label}
              </button>
            ))}
          </div>
        ) : null}
        <button type="button" className="btn-outline small extras-open" onClick={() => { tap(); go('map'); }}>
          <Icon name="map" /> Open the Drive map
        </button>
      </Card>

      {LAYER_KEYS.some((layer) => layers[layer]) ? (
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
          {near && layers.fuel ? (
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
          {layers.transport ? <p className="faint">Live trains, metros, buses, ferries and light rail show moving on the Drive map.</p> : null}
        </Card>
      ) : null}
    </>
  );
}
