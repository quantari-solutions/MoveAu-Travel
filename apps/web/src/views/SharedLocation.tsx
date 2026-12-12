import { useEffect, useRef, useState } from 'react';
import { Map as MapLibreMap, Marker, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { apiUrl } from '../apiBase';
import { basemapChoices } from '../mapStyle';

setWorkerUrl(workerUrl);

/** How often the page asks for the latest position. */
const POLL_MS = 5_000;

interface Shared {
  position: { lng: number; lat: number; accuracy: number | null; heading: number | null; speed: number | null; at: string } | null;
  live: boolean;
  endsAt: string;
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
const ago = (iso: string, now: number) => {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min ago` : `at ${clock(iso)}`;
};

/**
 * The page someone opens from a shared live location link: a map with the
 * sharer's dot, how long ago it moved, and when sharing ends. It asks for the
 * latest position every few seconds and says so plainly when sharing has
 * ended. It sends nothing about the person looking.
 */
export function SharedLocation({ id }: { id: string }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const [shared, setShared] = useState<Shared | null>(null);
  const [ended, setEnded] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!container.current) return;
    const choices = basemapChoices('light');
    let at = 0;
    const created = new MapLibreMap({ container: container.current, style: choices[0]!, center: [151.2093, -33.8688], zoom: 10, attributionControl: false });
    created.on('error', () => {
      if (!created.isStyleLoaded() && at < choices.length - 1) created.setStyle(choices[++at]!);
    });
    map.current = created;
    return () => created.remove();
  }, []);

  useEffect(() => {
    let stop = false;
    let first = true;
    const read = async () => {
      try {
        const response = await fetch(apiUrl(`/share/${id}`), { headers: { Accept: 'application/json' }, cache: 'no-store' });
        if (stop) return;
        if (response.status === 404) {
          // Ended or stopped: the last position is taken off the map too.
          marker.current?.remove();
          marker.current = null;
          setEnded(true);
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = (await response.json()) as { data: Shared };
        setShared(body.data);
        setProblem(null);
        const position = body.data.position;
        if (position && map.current) {
          if (!marker.current) {
            const element = document.createElement('div');
            element.className = 'me-dot shared';
            element.innerHTML = '<span class="me-core"></span>';
            marker.current = new Marker({ element }).setLngLat([position.lng, position.lat]).addTo(map.current);
          } else marker.current.setLngLat([position.lng, position.lat]);
          if (first) map.current.jumpTo({ center: [position.lng, position.lat], zoom: 15 });
          else map.current.easeTo({ center: [position.lng, position.lat], duration: 800 });
          first = false;
        }
      } catch {
        if (!stop) setProblem("Can't reach MoveAU right now. Trying again…");
      }
    };
    void read();
    const timer = setInterval(() => {
      setNow(Date.now());
      void read();
    }, POLL_MS);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [id]);

  const position = shared?.position ?? null;
  return (
    <div className="shared-page">
      <div ref={container} className="shared-map" />
      <div className="shared-card glass" role="status">
        <p className="section-label">MoveAU · Live location</p>
        {ended ? (
          <>
            <h1>Sharing has ended</h1>
            <p className="muted">This live location was stopped or its time ran out, so it no longer shows where they are.</p>
          </>
        ) : !shared ? (
          <h1>Finding their location…</h1>
        ) : !position ? (
          <>
            <h1>Waiting for their phone</h1>
            <p className="muted">Sharing has started; their position shows here as soon as their phone sends it. Sharing ends at {clock(shared.endsAt)}.</p>
          </>
        ) : (
          <>
            <h1>{shared.live ? 'Live now' : `Last seen ${ago(position.at, now)}`}</h1>
            <p className="muted">
              Updated {ago(position.at, now)}
              {position.accuracy !== null ? ` · within about ${Math.max(1, Math.round(position.accuracy))} m` : ''}
              {position.speed !== null && position.speed * 3.6 >= 2 ? ` · ${Math.round(position.speed * 3.6)} km/h` : ''}
              {` · until ${clock(shared.endsAt)}`}
            </p>
            {!shared.live ? <p className="faint">Their phone hasn't sent a position for a little while: MoveAU may be closed or the phone locked.</p> : null}
          </>
        )}
        {problem ? <p className="faint">{problem}</p> : null}
        <p className="faint">Map data © OpenStreetMap contributors.</p>
      </div>
    </div>
  );
}
