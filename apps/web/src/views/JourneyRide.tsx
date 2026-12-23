import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AttributionControl, Map as MapLibreMap, Marker, setWorkerUrl, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { JourneyLeg, LngLat } from '@moveau/shared-types';
import { legLine } from '../board';
import { Icon } from '../components';
import { recordProblem } from '../diagnostics';
import { clock } from '../format';
import { setGuiding, startLocation, useLocation } from '../location';
import { basemapChoices } from '../mapStyle';
import { shortDistance } from '../nav';
import { tap } from '../native';
import { buildingSource } from '../parking3d';
import { buildRide, liveRide, minutesTo, RIDE_COLOURS, rideAt, rideLine, rideZoom, turn, type LiveRide, type Ride, type RideSegment } from '../ride';
import { RIDE_LABELS } from '../ways';
import { addFix, finishRecording, logTrip, rideMode, startRecording, type TripRecorder, mainVehicle } from '../tripLog';

setWorkerUrl(workerUrl);

export interface RideRequest {
  title: string;
  from: { name: string; location: LngLat };
  to: { name: string; location: LngLat };
  legs: JourneyLeg[];
  departAt: number | null;
  arriveAt: number | null;
  /** The Opal fare for the journey in cents, for the trip log; null or absent when not known. */
  fareCents?: number | null;
}

const SPEEDS = [1, 2, 4] as const;
const PITCH = 62;
/** Fixes vaguer than this say nothing about being on board (the trip log leaves them out too). */
const CLEAR_FIX_METRES = 75;
/** How far along the journey's services the phone must have moved, on the route, before the ride counts as taken. */
const RIDDEN_METRES = 300;

/** Metres between two points of the ride that are on a service, not on foot, by bike or by car. */
function metresOnServices(ride: Ride, from: number, to: number): number {
  return ride.segments
    .filter((item) => !['walk', 'cycle', 'drive', 'wait', 'park'].includes(item.mode))
    .reduce((total, item) => total + Math.max(0, Math.min(to, item.endMetres) - Math.max(from, item.startMetres)), 0);
}

type RideMode = 'live' | 'preview';

/**
 * The 3D ride-along: the journey on the street map, tilted, with the
 * buildings raised, the camera on the line the planner gave and turning with
 * it, as if the traveller were on board. **Live** (the default) follows the
 * phone: each position fix is snapped onto the journey's line, the camera
 * moves with the train, bus, ferry or walk as it really goes, and the panel
 * names the leg and the next stop with how far it is. Off the line, the
 * traveller is shown where the phone says and the panel says so. **Preview**
 * replays the route at the planner's times with play, pause, speed and a
 * scrubber. Nothing is simulated in Live: the view moves only when the phone
 * does.
 */
export function JourneyRide({ request, theme, onClose }: { request: RideRequest; theme: 'dark' | 'light'; onClose: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const rideRef = useRef<Ride>(buildRide(request.legs, request.from.location, request.to.location, request.to.name));
  const ride = rideRef.current;
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const location = useLocation();
  const canFollow = location.status !== 'denied' && location.status !== 'unsupported';
  const [mode, setMode] = useState<RideMode>(canFollow ? 'live' : 'preview');
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [seconds, setSeconds] = useState(0);
  const [segment, setSegment] = useState<RideSegment | null>(ride.segments[0] ?? null);
  const [live, setLive] = useState<LiveRide | null>(null);
  const playingRef = useRef(playing);
  const speedRef = useRef(speed);
  const secondsRef = useRef(0);
  const bearingRef = useRef<number | null>(null);
  const alongRef = useRef<number | null>(null);
  const lineRef = useRef(rideLine(ride));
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

  // ── The trip log (on this phone only): a ride followed in Live is a trip ──
  const recorder = useRef<TripRecorder | null>(null);
  /** Set on arrival: one ride is one trip, however long the phone stays open after. */
  const rideDone = useRef(false);
  const plannedSeconds = useRef(request.departAt !== null && request.arriveAt !== null && request.arriveAt > request.departAt ? (request.arriveAt - request.departAt) / 1000 : null);
  /** Where the present unbroken stretch on the route began, and the furthest ridden on services in one stretch. */
  const onRouteFrom = useRef<number | null>(null);
  const ridden = useRef(0);
  const finishTrip = (reached: boolean) => {
    const current = recorder.current;
    recorder.current = null;
    // Nothing shows a service was ridden (only the walk to the stop, say): its fare and kind are not known.
    if (current && ridden.current < RIDDEN_METRES) {
      current.fareCents = null;
      current.vehicle = null;
    }
    onRouteFrom.current = null;
    ridden.current = 0;
    const trip = current ? finishRecording(current, reached) : null;
    if (trip) logTrip(trip);
  };
  const finishRef = useRef(finishTrip);
  finishRef.current = finishTrip;
  useEffect(() => () => finishRef.current(false), []);
  useEffect(() => {
    if (mode === 'live' || !recorder.current) return;
    finishRef.current(false);
  }, [mode]);

  // ── Live: the phone's position, snapped onto the journey ─────────────────
  useEffect(() => {
    if (mode !== 'live') return;
    void startLocation();
    // The live ride carries on with the app in the background, in the installed app.
    setGuiding(true);
    return () => setGuiding(false);
  }, [mode]);
  useEffect(() => {
    if (!ready || mode !== 'live') return;
    const map = mapRef.current;
    const fix = location.fix;
    if (!map || !fix) return;
    const next = liveRide(ride, lineRef.current, fix, alongRef.current);
    if (!next) return;
    // Recorded only while on the journey's route: the ride view open during another trip is not this journey.
    if (next.offRoute) {
      onRouteFrom.current = null;
      if (recorder.current) recorder.current.last = null;
    } else if (fix.accuracy <= CLEAR_FIX_METRES && !rideDone.current) {
      recorder.current ??= startRecording({ mode: rideMode(request.legs.map((leg) => leg.mode)), plannedSeconds: plannedSeconds.current, fareCents: request.fareCents ?? null, vehicle: mainVehicle(request.legs) });
      addFix(recorder.current, fix);
      onRouteFrom.current = Math.min(onRouteFrom.current ?? next.metresAlong, next.metresAlong);
      ridden.current = Math.max(ridden.current, metresOnServices(ride, onRouteFrom.current, next.metresAlong));
    }
    if (next.arrived && recorder.current) {
      rideDone.current = true;
      finishRef.current(true);
    }
    if (!next.offRoute) alongRef.current = next.metresAlong;
    setLive(next);
    setSegment((previous) => (previous === next.segment ? previous : next.segment));
    const current = bearingRef.current ?? next.bearing;
    const heading = current + turn(current, next.bearing) * 0.6;
    bearingRef.current = heading;
    const height = map.getContainer().clientHeight || 600;
    // The camera glides to each new fix over about the time until the next one, so the ride moves as the vehicle does.
    map.easeTo({ center: next.point, bearing: heading, pitch: PITCH, zoom: next.offRoute ? 16 : rideZoom(next.segment.mode), padding: { top: 0, bottom: Math.round(height * 0.4), left: 0, right: 0 }, duration: 900, easing: (t) => t, essential: true });
    vehicle.current?.setLngLat(next.point);
    vehicle.current?.getElement().classList.toggle('off-route', next.offRoute);
  }, [ready, mode, location.fix, ride]);

  // ── Preview: the journey replayed at the planner's times ─────────────────
  useEffect(() => {
    if (!ready || mode !== 'preview') return;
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
  }, [ready, mode, ride]);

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
  const switchMode = (next: RideMode) => {
    tap();
    bearingRef.current = null;
    if (next === 'preview') {
      setPlaying(true);
      seek(0);
    } else {
      setPlaying(false);
      alongRef.current = null;
    }
    setMode(next);
  };
  // What Live says under the leg: following, waiting, refused, off the line, or arrived.
  let status: { text: string; tone: 'good' | 'warn' | 'faint' } | null = null;
  if (mode === 'live') {
    if (location.status === 'denied') status = { text: 'Location is off for MoveAU, so the ride cannot follow you. Allow it in the phone\'s settings, or watch the preview.', tone: 'warn' };
    else if (location.status === 'unsupported') status = { text: 'This device gives no location, so the ride cannot follow you.', tone: 'warn' };
    else if (!live) status = { text: 'Waiting for your location…', tone: 'faint' };
    else if (live.arrived) status = { text: `You have arrived at ${request.to.name}.`, tone: 'good' };
    else if (live.offRoute) status = { text: `You are ${shortDistance(Math.round(live.metresFromLine))} from this journey's route. The view follows your phone.`, tone: 'warn' };
    else if (live.next) {
      const minutes = minutesTo(live.next.metres, location.fix?.speed ?? null, live.segment);
      status = { text: `Next: ${live.next.name}${live.next.platform ? ` ${live.next.platform}` : ''} · ${shortDistance(Math.round(live.next.metres))}${minutes !== null ? ` · about ${minutes} min` : ''}`, tone: 'good' };
    } else status = { text: 'Following your phone.', tone: 'good' };
  }

  // Escape closes, as the cross does.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  // Pulling the panel's handle down closes the ride, like a sheet.
  const dragStart = useRef<number | null>(null);
  const onHandleStart = (y: number) => {
    dragStart.current = y;
  };
  const onHandleEnd = (y: number) => {
    if (dragStart.current !== null && y - dragStart.current > 60) {
      tap();
      onClose();
    }
    dragStart.current = null;
  };

  // Drawn on the body, above the app's top bar and tab bar, whatever screen opened it.
  return createPortal(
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
        <div
          className="ride-handle"
          role="button"
          tabIndex={0}
          aria-label="Pull down to close the 3D ride"
          onTouchStart={(event) => onHandleStart(event.touches[0]?.clientY ?? 0)}
          onTouchEnd={(event) => onHandleEnd(event.changedTouches[0]?.clientY ?? 0)}
          onPointerDown={(event) => { if (event.pointerType !== 'touch') onHandleStart(event.clientY); }}
          onPointerUp={(event) => { if (event.pointerType !== 'touch') onHandleEnd(event.clientY); }}
          onClick={() => { tap(); onClose(); }}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onClose(); }}
        >
          <span />
        </div>
        <div className="ride-caption">
          <span className="ride-mode" style={{ background: RIDE_COLOURS[segment?.mode ?? 'walk'] ?? '#9aa3b2' }}>{segment ? (RIDE_LABELS[segment.mode] ?? segment.mode) : ''}</span>
          <div>
            <strong>{caption}</strong>
            <span className="faint">{ends}{times ? ` · ${times}` : ''}</span>
            {straight ? <span className="faint ride-note">{straight}</span> : null}
          </div>
        </div>
        {status ? <p className={`ride-status ${status.tone}`} aria-live="polite">{status.text}</p> : null}
        <div className="ride-controls">
          <button type="button" className="icon-btn ride-close" aria-label="Close the 3D ride" onClick={() => { tap(); onClose(); }}>
            <Icon name="close" />
          </button>
          <div className="ride-switch" role="tablist" aria-label="Live or preview">
            <button type="button" role="tab" aria-selected={mode === 'live'} className={mode === 'live' ? 'on' : ''} onClick={() => mode !== 'live' && switchMode('live')}><span className="ride-live-dot" />Live</button>
            <button type="button" role="tab" aria-selected={mode === 'preview'} className={mode === 'preview' ? 'on' : ''} onClick={() => mode !== 'preview' && switchMode('preview')}>Preview</button>
          </div>
          {mode === 'preview' ? (
            <>
              <button type="button" className="icon-btn" aria-label={playing ? 'Pause' : 'Play'} onClick={() => { tap(); if (secondsRef.current >= ride.totalSeconds) seek(0); setPlaying((value) => !value); }}>
                {playing ? <PauseIcon /> : <PlayIcon />}
              </button>
              <input type="range" min={0} max={ride.totalSeconds} step={0.1} value={seconds} aria-label="Where you are in the journey" onChange={(event) => seek(Number(event.target.value))} />
              <button type="button" className="ride-speed" aria-label={`Speed ${speed} times`} onClick={() => { tap(); setSpeed((value) => SPEEDS[(SPEEDS.indexOf(value) + 1) % SPEEDS.length]!); }}>{speed}×</button>
            </>
          ) : null}
        </div>
        <ol className="ride-legs" aria-label="Legs of the journey">
          {ride.segments.map((item) => (
            <li key={item.index} className={item === segment ? 'current' : ''}>
              <button type="button" disabled={mode === 'live'} onClick={() => { tap(); seek(item.startSeconds); }}>
                <span className="ride-leg-dot" style={{ background: RIDE_COLOURS[item.mode] ?? '#9aa3b2' }} />
                <span>{legLine(item.leg)}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>,
    document.body,
  );
}

const PlayIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
);
const PauseIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zm6 0h4v14h-4z" /></svg>
);
