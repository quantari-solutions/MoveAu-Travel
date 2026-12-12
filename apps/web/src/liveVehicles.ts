import type { TransportMode } from '@moveau/shared-types';
import type { VehiclePosition } from './api';

/**
 * Live services drawn as moving bodies, not dots. Transport for NSW reports
 * each position every 15 to 30 seconds; between reports a service is moved
 * on from its last reported spot at its reported speed and heading (dead
 * reckoning), for at most a minute and a half, so a train glides along the
 * line instead of jumping. When the next report arrives the drawn position
 * eases to it. A service without a heading or speed, or with an estimated
 * position, stays where the feed put it and is drawn faded.
 *
 * At close zooms each service also gets a body the size and shape of its
 * kind (an eight-car train is about 160 m, a bus 12.5 m), lifted a few metres
 * so it stands up when the map is tilted. Sizes are typical for the kind,
 * not read from the feed: the feed does not say how many cars a train has.
 */

export interface LngLat {
  lng: number;
  lat: number;
}

/** Metres per degree of latitude; longitude shrinks with the cosine of the latitude. */
const METRES_PER_DEGREE = 111_320;
/** No report is trusted to keep moving the service for longer than this. */
export const RECKON_MAX_MS = 90_000;
/** And never further than this from the reported spot. */
const RECKON_MAX_METRES = 2_500;

/** Typical length, width and height of each kind, in metres. */
export const BODY: Record<TransportMode, { length: number; width: number; height: number; bow?: boolean }> = {
  train: { length: 160, width: 3.1, height: 4.3 },
  metro: { length: 130, width: 3.0, height: 4.0 },
  light_rail: { length: 33, width: 2.7, height: 3.6 },
  bus: { length: 12.5, width: 2.5, height: 3.3 },
  coach: { length: 13.5, width: 2.5, height: 3.6 },
  replacement_bus: { length: 12.5, width: 2.5, height: 3.3 },
  ferry: { length: 35, width: 9, height: 6, bow: true },
};

/** A point `metres` from `from` along `bearing` (degrees clockwise from north). */
export function moveAlong(from: LngLat, bearing: number, metres: number): LngLat {
  const rad = (bearing * Math.PI) / 180;
  const dLat = (metres * Math.cos(rad)) / METRES_PER_DEGREE;
  const dLng = (metres * Math.sin(rad)) / (METRES_PER_DEGREE * Math.cos((from.lat * Math.PI) / 180));
  return { lng: from.lng + dLng, lat: from.lat + dLat };
}

export function metresApart(a: LngLat, b: LngLat): number {
  const dLat = (b.lat - a.lat) * METRES_PER_DEGREE;
  const dLng = (b.lng - a.lng) * METRES_PER_DEGREE * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(dLat, dLng);
}

/** Where a service most likely is now, moved on from its last report; the reported spot when it cannot be reckoned. */
export function reckon(vehicle: VehiclePosition, now: number): LngLat {
  const observedAt = vehicle.source.observedAt ? Date.parse(vehicle.source.observedAt) : NaN;
  if (Number.isNaN(observedAt) || vehicle.bearing === null || vehicle.speedMetresPerSecond === null || vehicle.speedMetresPerSecond <= 0) return vehicle.location;
  if (vehicle.positionSource === 'ESTIMATED' || vehicle.state !== 'LIVE') return vehicle.location;
  const elapsed = Math.min(RECKON_MAX_MS, Math.max(0, now - observedAt));
  const metres = Math.min(RECKON_MAX_METRES, vehicle.speedMetresPerSecond * (elapsed / 1000));
  return metres < 0.5 ? vehicle.location : moveAlong(vehicle.location, vehicle.bearing, metres);
}

/** The outline of a service's body on the ground, centred on `at` and pointing along `bearing`. */
export function bodyRing(at: LngLat, bearing: number | null, mode: TransportMode): Array<[number, number]> {
  const { length, width, bow } = BODY[mode];
  const heading = bearing ?? 0;
  const half = length / 2;
  const side = width / 2;
  // Corners as (forward, right) offsets in metres, then turned to the heading.
  const corners: Array<[number, number]> = bow
    ? [[half, 0], [half * 0.6, side], [-half, side], [-half, -side], [half * 0.6, -side]]
    : [[half, side], [-half, side], [-half, -side], [half, -side]];
  const ring = corners.map(([forward, right]) => {
    const point = moveAlong(moveAlong(at, heading, forward), heading + 90, right);
    return [point.lng, point.lat] as [number, number];
  });
  ring.push(ring[0]!);
  return ring;
}

export interface Drawn {
  key: string;
  at: LngLat;
}

/**
 * Where each service is drawn this frame: eased from where it was drawn last
 * frame towards where it is reckoned to be now. A big jump (a fresh report
 * far from the last, a service newly in view) is taken at once.
 */
export function stepDrawn(previous: Map<string, LngLat>, vehicles: Array<{ key: string; vehicle: VehiclePosition }>, now: number, frameMs: number): Map<string, LngLat> {
  const next = new Map<string, LngLat>();
  const share = Math.min(1, frameMs / 700);
  for (const { key, vehicle } of vehicles) {
    const target = reckon(vehicle, now);
    const was = previous.get(key);
    if (!was || metresApart(was, target) > 800) {
      next.set(key, target);
      continue;
    }
    next.set(key, { lng: was.lng + (target.lng - was.lng) * share, lat: was.lat + (target.lat - was.lat) * share });
  }
  return next;
}
