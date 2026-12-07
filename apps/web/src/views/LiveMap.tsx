import { useEffect, useMemo, useRef, useState } from 'react';
import { AttributionControl, Map as MapLibreMap, Marker, NavigationControl, ScaleControl, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl';
// MapLibre v6 finds its worker next to its own module; once bundled it must be told where Vite put it.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { FeatureCollection } from 'geojson';
import { api, type CongestionLevel, type FuelItem, type ParkingItem, type TrafficIncident } from '../api';
import { useMapFocus } from '../mapFocus';
import { onBack } from '../native';
import { BASEMAP_STYLE_URL, schematicStyle } from '../mapStyle';
import type { Settings } from '../settings';
import { useApi } from '../settings';
import { FacilitySheet, FuelSheet, IncidentSheet } from './Sheets';

type LayerKey = 'parking' | 'traffic' | 'incidents' | 'vehicles' | 'fuel';
type Selection = { kind: 'parking'; id: string } | { kind: 'fuel'; item: FuelItem } | { kind: 'incident'; item: TrafficIncident } | null;

setWorkerUrl(workerUrl);

const CENTRE = { lng: 150.99, lat: -33.745 };
const LEVELS: CongestionLevel[] = ['FREE_FLOW', 'MODERATE', 'SLOW', 'HEAVY', 'SEVERE', 'UNKNOWN'];
const LAYER_LABELS: Record<LayerKey, string> = { parking: 'Parking', traffic: 'Traffic', incidents: 'Incidents', vehicles: 'Vehicles', fuel: 'Fuel' };
const INCIDENT_SYMBOL: Record<string, string> = { crash: '!', breakdown: '!', hazard: '!', roadworks: 'RW', closure: 'X', flooding: '~', fire: 'F', major_event: 'E', weather: 'W', other: '?' };

function button(className: string, label: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = `marker-btn ${className}`;
  element.setAttribute('aria-label', label);
  element.title = label;
  element.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return element;
}

export function LiveMap({ settings, theme, savedToggle, isSaved }: { settings: Settings; theme: 'dark' | 'light'; savedToggle: (item: { id: string; kind: 'car_park' | 'fuel_station'; name: string }) => void; isSaved: (id: string) => boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markers = useRef<Record<'parking' | 'fuel' | 'incidents', Marker[]>>({ parking: [], fuel: [], incidents: [] });
  const [ready, setReady] = useState(0);
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({ parking: true, traffic: true, incidents: true, vehicles: true, fuel: false });
  const [selected, setSelected] = useState<Selection>(null);
  // The map needs WebGL2. Without it the rest of the app keeps working and this view says why.
  const [mapUnavailable, setMapUnavailable] = useState(false);
  // The legend starts folded on phones so it does not cover the map.
  const [legendOpen, setLegendOpen] = useState(() => typeof window === 'undefined' || !window.matchMedia('(max-width: 640px)').matches);

  const parking = useApi(() => api.parkingNearby(CENTRE.lng, CENTRE.lat, 50_000), [], 30_000);
  const fuel = useApi(() => api.cheapest(CENTRE.lng, CENTRE.lat, settings.fuelType, settings.litres, settings.consumption, 50_000), [settings.fuelType, settings.litres, settings.consumption], 300_000);
  const fuelStations = useApi(() => api.fuelStations(CENTRE.lng, CENTRE.lat, 50_000, settings.fuelType), [settings.fuelType], 300_000);
  const incidents = useApi(() => api.incidents(), [], 60_000);
  const flow = useApi(() => api.flow(), [], 60_000);
  const vehicles = useApi(() => api.vehicles(), [], 15_000);
  const stops = useApi(() => api.stops(CENTRE.lng, CENTRE.lat, 20_000), []);

  // Create the map once.
  useEffect(() => {
    if (!container.current) return;
    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container: container.current,
        style: BASEMAP_STYLE_URL ?? schematicStyle(theme),
        center: [CENTRE.lng, CENTRE.lat],
        zoom: 11.2,
        minZoom: 8,
        maxZoom: 18,
        attributionControl: false,
      });
    } catch (error) {
      console.warn('Map unavailable:', error);
      setMapUnavailable(true);
      return;
    }
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-right');
    map.addControl(new AttributionControl({ compact: true, customAttribution: 'Schematic map · MoveAU by Quantari Solutions' }), 'bottom-right');
    map.on('style.load', () => setReady((value) => value + 1));
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // The map is created once; theme changes swap the style below.
  }, []);

  const styledTheme = useRef(theme);
  useEffect(() => {
    if (BASEMAP_STYLE_URL || styledTheme.current === theme) return;
    styledTheme.current = theme;
    mapRef.current?.setStyle(schematicStyle(theme));
  }, [theme]);

  // Line and circle layers (re-added after every style load).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || ready === 0) return;
    const legend = flow.data?.data.legend;
    const ensure = (id: string, data: FeatureCollection) => {
      const source = map.getSource(id) as GeoJSONSource | undefined;
      if (source) source.setData(data);
      else map.addSource(id, { type: 'geojson', data });
    };
    ensure('flow', {
      type: 'FeatureCollection',
      features: (flow.data?.data.segments ?? []).map((segment) => ({ type: 'Feature', properties: { level: segment.level, road: segment.roadName }, geometry: { type: 'LineString', coordinates: segment.geometry.map((p) => [p.lng, p.lat]) } })),
    });
    ensure('stops', {
      type: 'FeatureCollection',
      features: (stops.data?.data ?? []).map((stop) => ({ type: 'Feature', properties: { name: stop.name }, geometry: { type: 'Point', coordinates: [stop.location.lng, stop.location.lat] } })),
    });
    ensure('vehicles', {
      type: 'FeatureCollection',
      features: (vehicles.data?.data ?? []).map((vehicle) => ({ type: 'Feature', properties: { estimated: vehicle.positionSource === 'ESTIMATED' || vehicle.state !== 'LIVE', label: vehicle.label }, geometry: { type: 'Point', coordinates: [vehicle.location.lng, vehicle.location.lat] } })),
    });
    if (!map.getLayer('flow-casing')) {
      map.addLayer({ id: 'flow-casing', type: 'line', source: 'flow', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': theme === 'dark' ? '#000' : '#fff', 'line-width': 9, 'line-opacity': 0.6 } });
    }
    if (!map.getLayer('stops')) {
      map.addLayer({ id: 'stops', type: 'circle', source: 'stops', paint: { 'circle-radius': 5, 'circle-color': theme === 'dark' ? '#050508' : '#fff', 'circle-stroke-color': '#d4a017', 'circle-stroke-width': 2.5 } });
    }
    if (!map.getLayer('vehicles')) {
      map.addLayer({
        id: 'vehicles', type: 'circle', source: 'vehicles',
        paint: { 'circle-radius': 6, 'circle-color': '#f0c44c', 'circle-stroke-color': theme === 'dark' ? '#050508' : '#14120a', 'circle-stroke-width': 2, 'circle-opacity': ['case', ['get', 'estimated'], 0.45, 1] },
      });
    }
    // Congestion lines use the API legend: colour, dash and symbol per level.
    if (legend && !map.getLayer('flow-FREE_FLOW')) {
      for (const level of LEVELS) {
        const style = legend[level];
        map.addLayer(
          {
            id: `flow-${level}`, type: 'line', source: 'flow', filter: ['==', ['get', 'level'], level],
            layout: { 'line-cap': 'butt', 'line-join': 'round' },
            paint: { 'line-color': style.colour, 'line-width': 5, ...(style.dash.length ? { 'line-dasharray': style.dash } : {}) },
          },
          'stops',
        );
      }
    }
    const visible = (on: boolean) => (on ? 'visible' : 'none');
    for (const id of ['flow-casing', ...LEVELS.map((level) => `flow-${level}`)]) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible(layers.traffic));
    map.setLayoutProperty('vehicles', 'visibility', visible(layers.vehicles));
  }, [ready, flow.data, stops.data, vehicles.data, layers.traffic, layers.vehicles, theme]);

  // HTML markers: accessible buttons, with text and pattern as well as colour.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const marker of markers.current.parking) marker.remove();
    markers.current.parking = [];
    if (!layers.parking) return;
    for (const item of parking.data?.data ?? []) {
      const element = button(`pin ${item.indicator.tone} ${item.indicator.pattern}`, `${item.facility.name}: ${item.indicator.description}`, () => setSelected({ kind: 'parking', id: item.facility.id }));
      element.textContent = item.indicator.label;
      markers.current.parking.push(new Marker({ element, anchor: 'bottom' }).setLngLat([item.facility.location.lng, item.facility.location.lat]).addTo(map));
    }
  }, [parking.data, layers.parking, ready]);

  const cheapestIds = useMemo(() => new Set((fuel.data?.data.stations ?? []).slice(0, 3).map((station) => station.stationId)), [fuel.data]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const marker of markers.current.fuel) marker.remove();
    markers.current.fuel = [];
    if (!layers.fuel) return;
    for (const item of fuelStations.data?.data ?? []) {
      const price = item.prices.find((entry) => entry.fuelType === settings.fuelType)?.current;
      if (!price) continue;
      const cheap = cheapestIds.has(item.station.id);
      const element = button(`fuel-pin${cheap ? ' cheap' : ''}`, `${item.station.name}: ${settings.fuelType} ${price.centsPerLitre} cents per litre${cheap ? ', among the cheapest after detour' : ''}`, () => setSelected({ kind: 'fuel', item }));
      const small = document.createElement('small');
      small.textContent = cheap ? `${settings.fuelType} ★` : settings.fuelType;
      element.append(small, document.createTextNode(price.centsPerLitre.toFixed(1)));
      markers.current.fuel.push(new Marker({ element, anchor: 'bottom' }).setLngLat([item.station.location.lng, item.station.location.lat]).addTo(map));
    }
  }, [fuelStations.data, layers.fuel, settings.fuelType, cheapestIds, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const marker of markers.current.incidents) marker.remove();
    markers.current.incidents = [];
    if (!layers.incidents) return;
    for (const incident of incidents.data?.data ?? []) {
      const kind = incident.isClosure ? 'closure' : incident.category === 'roadworks' ? 'roadworks' : '';
      const element = button(`incident-pin ${kind}`, incident.title, () => setSelected({ kind: 'incident', item: incident }));
      const span = document.createElement('span');
      span.textContent = incident.isClosure ? 'X' : (INCIDENT_SYMBOL[incident.category] ?? '!');
      element.append(span);
      markers.current.incidents.push(new Marker({ element }).setLngLat([incident.location.lng, incident.location.lat]).addTo(map));
    }
  }, [incidents.data, layers.incidents, ready]);

  // A place picked in Ask MoveAU: fly there, make sure its layer is on, and open its details once the data is in.
  const [focus, clearFocus] = useMapFocus();
  useEffect(() => {
    if (!focus) return;
    const map = mapRef.current;
    const layer: LayerKey = focus.kind === 'incident' ? 'incidents' : focus.kind;
    if (!layers[layer]) setLayers((current) => ({ ...current, [layer]: true }));
    if (focus.kind === 'parking') {
      setSelected({ kind: 'parking', id: focus.id });
    } else if (focus.kind === 'fuel') {
      if (!fuelStations.data) return;
      const item = fuelStations.data.data.find((entry) => entry.station.id === focus.id);
      if (item) setSelected({ kind: 'fuel', item });
    } else {
      if (!incidents.data) return;
      const item = incidents.data.data.find((entry) => entry.id === focus.id);
      if (item) setSelected({ kind: 'incident', item });
    }
    map?.flyTo({ center: [focus.location.lng, focus.location.lat], zoom: Math.max(map.getZoom(), 14.5), essential: true });
    clearFocus();
  }, [focus, ready, fuelStations.data, incidents.data, layers, clearFocus]);

  // The Android back button closes the details sheet first.
  useEffect(() => (selected ? onBack(() => setSelected(null)) : undefined), [selected]);

  const legend = flow.data?.data.legend;
  const errors = [parking.error, incidents.error, flow.error, vehicles.error].filter(Boolean);

  return (
    <div className="map-page">
      <div ref={container} className="map" role="region" aria-label="Live map of parking, traffic, incidents and vehicles" />
      {mapUnavailable ? (
        <div className="map-unavailable">
          <div className="card" role="alert">
            <p className="section-label">Live map</p>
            <h2 style={{ fontSize: 19, margin: '4px 0 8px' }}>This browser cannot draw the map</h2>
            <p className="muted">The map needs WebGL2, which is switched off or not supported here. Parking near your station, fuel prices and trip comparisons still work on Home and Trips.</p>
            <a className="btn-outline" href="#home" style={{ display: 'inline-block', marginTop: 12 }}>
              Go to Home
            </a>
          </div>
        </div>
      ) : null}
      <div className="map-chips" role="toolbar" aria-label="Map layers">
        {(Object.keys(LAYER_LABELS) as LayerKey[]).map((key) => (
          <button key={key} type="button" className="chip glass" aria-pressed={layers[key]} onClick={() => setLayers((current) => ({ ...current, [key]: !current[key] }))}>
            {LAYER_LABELS[key]}
          </button>
        ))}
        {errors.length ? <span className="chip glass error" role="alert">Some layers failed to load</span> : null}
      </div>

      <aside className="legend glass" aria-label="Map legend">
        <button type="button" className="section-label" onClick={() => setLegendOpen((open) => !open)} aria-expanded={legendOpen}>
          Legend {legendOpen ? '−' : '+'}
        </button>
        {legendOpen ? (
          <div>
            <div className="legend-row"><span className="pin available solid">P 124</span> spaces reported free</div>
            <div className="legend-row"><span className="pin limited solid">P ~20</span> almost full (under 10%)</div>
            <div className="legend-row"><span className="pin full solid">P FULL</span> reported full</div>
            <div className="legend-row"><span className="pin predicted striped">P ~40</span> forecast, not live</div>
            <div className="legend-row"><span className="pin unknown outline">P ?</span> unknown <span className="pin unknown dotted">P ?</span> out of date</div>
            {legend
              ? LEVELS.map((level) => (
                  <div className="legend-row" key={level}>
                    <span className="swatch" style={{ borderColor: legend[level].colour, borderTopStyle: legend[level].dash.length ? 'dashed' : 'solid' }} />
                    <span aria-hidden="true">{legend[level].symbol}</span> {legend[level].label}
                  </div>
                ))
              : null}
            <div className="legend-row"><span style={{ width: 12, height: 12, borderRadius: 99, background: '#f0c44c', border: '2px solid #050508' }} /> vehicle (faded = estimated or out-of-date position)</div>
            <p className="faint" style={{ marginTop: 6, maxWidth: 300 }}>Schematic view: no basemap tiles are loaded, so no third-party map requests. Stations are gold rings.</p>
          </div>
        ) : null}
      </aside>

      {selected ? (
        <div className="sheet glass" role="dialog" aria-label="Details">
          <span className="grabber" aria-hidden="true" />
          {selected.kind === 'parking' ? (
            <FacilitySheet id={selected.id} onClose={() => setSelected(null)} saved={isSaved(selected.id)} onToggleSave={(item: ParkingItem) => savedToggle({ id: item.facility.id, kind: 'car_park', name: item.facility.name })} />
          ) : selected.kind === 'fuel' ? (
            <FuelSheet item={selected.item} onClose={() => setSelected(null)} saved={isSaved(selected.item.station.id)} onToggleSave={() => savedToggle({ id: selected.item.station.id, kind: 'fuel_station', name: selected.item.station.name })} />
          ) : (
            <IncidentSheet incident={selected.item} onClose={() => setSelected(null)} />
          )}
        </div>
      ) : null}
    </div>
  );
}
