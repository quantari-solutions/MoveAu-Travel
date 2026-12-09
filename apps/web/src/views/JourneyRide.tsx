import { useEffect, useRef, useState } from 'react';
import { AttributionControl, Map as MapLibreMap, Marker, setWorkerUrl, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { JourneyLeg, LngLat } from '@moveau/shared-types';
import { legLine } from '../board';
import { Icon } from '../components';
import { recordProblem } from '../diagnostics';
import { clock } from '../format';
import { basemapChoices } from '../mapStyle';
import { tap } from '../native';
import { buildingSource } from '../parking3d';
import { buildRide, RIDE_COLOURS, rideAt, rideZoom, turn, type Ride, type RideSegment } from '../ride';
import { RIDE_LABELS } from '../ways';

setWorkerUrl(workerUrl);

export interface RideRequest {
  title: string;
  from: { name: string; location: LngLat };
  to: { name: string; location: LngLat };
  legs: JourneyLeg[];
  departAt: number | null;
  arriveAt: number | null;
}

const SPEEDS = [1, 2, 4] as const;
const PITCH = 62;

/**
 * The 3D ride-along: the journey replayed on the street map, tilted, with the
 * buildings raised, the camera riding along the line the planner gave and
 * turning with it, as if the traveller were on board. Play, pause, speed and
 * a scrubber; the caption names the leg, the line and the stops as they come.
 * Nothing is simulated beyond moving along the planner's own path at the
 * planner's own times.
 */
export function JourneyRide({ request, theme, onClose }: { request: RideRequest; theme: 'dark' | 'light'; onClose: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const rideRef = useRef<Ride>(buildRide(request.legs, request.from.location, request.to.location));
  const ride = rideRef.current;
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [seconds, setSeconds] = useState(0);
  const [segment, setSegment] = useState<RideSegment | null>(ride.segments[0] ?? null);
  const playingRef = useRef(playing);
  const speedRef = useRef(speed);
  const secondsRef = useRef(0);
  const bearingRef = useRef<number | null>(null);
  const vehicle = useRef<Marker | null>(null);
  playingRef.current = playing;
  speedRef.current = speed;

  // ── The map ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!container.current) return;
    const first = rideAt(ride, 0);
    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container: container.current,
        style: { version: 8, sources: {}, layers: [] },
        center: first?.point ?? [request.from.location.lng, request.from.location.lat],
        zoom: first ? rideZoom(first.segment.mode) : 15,
        pitch: PITCH,
        bearing: first?.bearing ?? 0,
        maxPitch: 70,
        minZoom: 9,
        maxZoom: 19,
        renderWorldCopies: false,
        attributionControl: false,
        interactive: true,
      });
    } catch (error) {
      recordProblem('ride', `The 3D ride could not start: ${(error as Error).message}`, { report: true });
      setFailed('The 3D map could not start on this device.');
      return;
    }
    mapRef.current = map;
    map.addControl(new AttributionControl({ compact: true, customAttribution: 'MoveAU by Quantari Solutions' }), 'bottom-left');
    const choices = basemapChoices(theme);
    let index = 0;
    let loaded = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const apply = () => {
      loaded = false;
      if (timer) clearTimeout(timer);
      if (index < choices.length - 1) timer = setTimeout(() => fallBack('timed out'), 12_000);
      map.setStyle(choices[index]!, { diff: false });
    };
    const fallBack = (why: string) => {
      if (loaded || index >= choices.length - 1) return;
      recordProblem('ride basemap', `${typeof choices[index] === 'string' ? (choices[index] as string).replace(/^https?:\/\//, '') : 'schematic'}: ${why}`, { report: true });
      index += 1;
      apply();
    };
    map.on('error', (event) => {
      const error = (event as { error?: { message?: string; status?: number } }).error;
      if (!loaded) fallBack(error?.status ? `HTTP ${error.status}` : (error?.message ?? 'failed'));
    });
    map.on('style.load', () => {
      loaded = true;
      if (timer) clearTimeout(timer);
      const style = map.getStyle() as StyleSpecification;
      // The buildings around the line, raised to their mapped heights (OpenStreetMap data in the basemap).
      const source = buildingSource(style);
      if (source && !map.getLayer('ride-buildings')) {
        map.addLayer({
          id: 'ride-buildings',
          type: 'fill-extrusion',
          source: source.source,
          'source-layer': source.sourceLayer,
          minzoom: 14,
          paint: {
            'fill-extrusion-color': theme === 'dark' ? '#3a3f4b' : '#d9d4c7',
            'fill-extrusion-height': ['coalesce', ['get', 'render_height'], ['get', 'height'], 6],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0],
            'fill-extrusion-opacity': 0.75,
          },
        });
      }
      // The ride's line, one feature a leg, in the line's colour; walks dashed.
      const features = ride.segments.map((item) => ({
        type: 'Feature' as const,
        properties: { colour: RIDE_COLOURS[item.mode] ?? '#9aa3b2', walk: item.mode === 'walk' || item.mode === 'cycle' ? 1 : 0 },
        geometry: { type: 'LineString' as const, coordinates: item.points },
      }));
      map.addSource('ride-line', { type: 'geojson', data: { type: 'FeatureCollection', features } });
      map.addLayer({ id: 'ride-line-casing', type: 'line', source: 'ride-line', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': theme === 'dark' ? '#0b0d12' : '#ffffff', 'line-width': 10, 'line-opacity': 0.8 } });
      map.addLayer({ id: 'ride-line', type: 'line', source: 'ride-line', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'colour'], 'line-width': 6, 'line-dasharray': ['case', ['==', ['get', 'walk'], 1], ['literal', [1, 1.6]], ['literal', [1, 0]]] } });
      setReady(true);
    });
    apply();

    // Stops along the way, and the traveller.
    const markers: Marker[] = [];
    for (const stop of ride.stops) {
      const element = document.createElement('div');
      element.className = 'ride-stop';
      element.innerHTML = `<span class="ride-stop-dot" style="background:${RIDE_COLOURS[stop.mode] ?? '#9aa3b2'}"></span><span class="ride-stop-name">${stop.name.replace(/[<>&]/g, '')}${stop.platform ? `<small>${stop.platform.replace(/[<>&]/g, '')}</small>` : ''}</span>`;
      markers.push(new Marker({ element, anchor: 'left', offset: [10, 0] }).setLngLat(stop.at).addTo(map));
    }
    const me = document.createElement('div');
    me.className = 'ride-me';
    me.innerHTML = '<span class="ride-me-dot"></span>';
    vehicle.current = new Marker({ element: me, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(first?.point ?? [request.from.location.lng, request.from.location.lat]).addTo(map);
    return () => {
      if (timer) clearTimeout(timer);
      markers.forEach((marker) => marker.remove());
      vehicle.current?.remove();
      map.remove();
      mapRef.current = null;
    };
    // The map is built once for a ride; the theme is fixed while it is open.
  }, []);

  // ── Playback ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!ready) return;
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const map = mapRef.current;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (playingRef.current) {
        secondsRef.current = Math.min(ride.totalSeconds, secondsRef.current + dt * speedRef.current);
        if (secondsRef.current >= ride.totalSeconds) setPlaying(false);
      }
      const at = rideAt(ride, secondsRef.current);
      if (map && at) {
        const target = at.bearing;
        const current = bearingRef.current ?? target;
        // The camera turns smoothly towards the way the line goes.
        const next = current + turn(current, target) * Math.min(1, dt * 3);
        bearingRef.current = next;
        const height = map.getContainer().clientHeight || 600;
        map.jumpTo({ center: at.point, bearing: next, pitch: PITCH, zoom: rideZoom(at.segment.mode), padding: { top: 0, bottom: Math.round(height * 0.4), left: 0, right: 0 } });
        vehicle.current?.setLngLat(at.point).setRotation(0);
        setSegment((previous) => (previous === at.segment ? previous : at.segment));
      }
      setSeconds((previous) => (Math.abs(previous - secondsRef.current) < 0.05 ? previous : secondsRef.current));
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [ready, ride]);

  const leg = segment?.leg ?? null;
  const caption = leg ? legLine(leg) : request.title;
  const ends = leg && (leg.from || leg.to) ? `${leg.from ?? request.from.name} → ${leg.to ?? request.to.name}` : `${request.from.name} → ${request.to.name}`;
  const times = leg?.startAt && leg.endAt ? `${clock(leg.startAt)} → ${clock(leg.endAt)}` : request.departAt && request.arriveAt ? `${clock(request.departAt)} → ${clock(request.arriveAt)}` : null;
  const straight = segment?.straight ? 'The planner gave no path for this leg, so the ride runs straight between its ends.' : null;
  const seek = (value: number) => {
    secondsRef.current = value;
    setSeconds(value);
    if (value < ride.totalSeconds && !playingRef.current) setPlaying(false);
  };

  return (
    <div className="ride" role="dialog" aria-label={`3D ride: ${request.title}`}>
      <div ref={container} className="ride-map" />
      {failed ? <p className="ride-failed">{failed}</p> : null}
      {!ready && !failed ? <p className="ride-loading">Loading the 3D map…</p> : null}
      <div className="ride-top">
        <button type="button" className="fab glass" aria-label="Close the 3D ride" onClick={() => { tap(); onClose(); }}>
          <Icon name="close" />
        </button>
        <div className="ride-title glass">
          <strong>{request.from.name} → {request.to.name}</strong>
          <span className="faint">{request.title}</span>
        </div>
      </div>
      <div className="ride-panel glass">
        <div className="ride-caption">
          <span className="ride-mode" style={{ background: RIDE_COLOURS[segment?.mode ?? 'walk'] ?? '#9aa3b2' }}>{segment ? (RIDE_LABELS[segment.mode] ?? segment.mode) : ''}</span>
          <div>
            <strong>{caption}</strong>
            <span className="faint">{ends}{times ? ` · ${times}` : ''}</span>
            {straight ? <span className="faint ride-note">{straight}</span> : null}
          </div>
        </div>
        <div className="ride-controls">
          <button type="button" className="icon-btn" aria-label={playing ? 'Pause' : 'Play'} onClick={() => { tap(); if (secondsRef.current >= ride.totalSeconds) seek(0); setPlaying((value) => !value); }}>
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <input type="range" min={0} max={ride.totalSeconds} step={0.1} value={seconds} aria-label="Where you are in the journey" onChange={(event) => seek(Number(event.target.value))} />
          <button type="button" className="ride-speed" aria-label={`Speed ${speed} times`} onClick={() => { tap(); setSpeed((value) => SPEEDS[(SPEEDS.indexOf(value) + 1) % SPEEDS.length]!); }}>{speed}×</button>
        </div>
        <ol className="ride-legs" aria-label="Legs of the journey">
          {ride.segments.map((item) => (
            <li key={item.index} className={item === segment ? 'current' : ''}>
              <button type="button" onClick={() => { tap(); seek(item.startSeconds); }}>
                <span className="ride-leg-dot" style={{ background: RIDE_COLOURS[item.mode] ?? '#9aa3b2' }} />
                <span>{legLine(item.leg)}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

const PlayIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
);
const PauseIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zm6 0h4v14h-4z" /></svg>
);
