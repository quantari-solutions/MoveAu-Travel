import type { JourneyLeg, LegMode, LngLat } from '@moveau/shared-types';
import { bearing, cumulative, metresBetween, type Point } from './nav';

/**
 * The 3D ride-along on the Trips tab: a journey replayed on the map as if
 * the traveller were sitting in the train, bus, ferry or light rail, or
 * walking or cycling it. Everything here is geometry and timing worked out
 * from the planner's legs; nothing is guessed about the service itself. When
 * the planner gave a leg no path, the ride follows a straight line between
 * the leg's ends, and says so.
 */

export interface RideSegment {
  leg: JourneyLeg;
  index: number;
  mode: LegMode;
  /** The line followed, lng/lat pairs, at least two points. */
  points: Point[];
  /** Metres from the start of the ride at the first and last point. */
  startMetres: number;
  endMetres: number;
  /** Seconds of playback from the start of the ride at which this segment starts and ends. */
  startSeconds: number;
  endSeconds: number;
  /** True when the planner gave no path and the segment is a straight line. */
  straight: boolean;
}

export interface Ride {
  segments: RideSegment[];
  totalMetres: number;
  totalSeconds: number;
  /** The leg ends to mark: stations, stops, and where walks start and end. */
  stops: Array<{ name: string; at: Point; platform: string | null; mode: LegMode }>;
}

/** Seconds of playback for one minute of the journey, and for a wait, whatever its length. */
export const PLAY_SECONDS_PER_MINUTE = 1.5;
export const WAIT_PLAY_SECONDS = 1.5;

const pt = (location: LngLat): Point => [location.lng, location.lat];

/**
 * The ride from a journey's legs. Rides and walks become segments along their
 * path (or a straight line between their ends); waits become pauses at the
 * stop. A leg with no position at all is skipped, and the ride then runs
 * between the trip's own ends when nothing else is known.
 */
export function buildRide(legs: JourneyLeg[], from: LngLat, to: LngLat): Ride {
  const segments: RideSegment[] = [];
  const stops: Ride['stops'] = [];
  let cursor: Point = pt(from);
  let metres = 0;
  let seconds = 0;
  const moving = legs.filter((leg) => leg.mode !== 'wait' && leg.mode !== 'park');
  moving.forEach((leg, index) => {
    const path = leg.path && leg.path.length >= 2 ? leg.path.map(pt) : null;
    const start = leg.fromLocation ? pt(leg.fromLocation) : cursor;
    // The last moving leg ends at the trip's destination when the planner gave no end.
    const end = leg.toLocation ? pt(leg.toLocation) : index === moving.length - 1 ? pt(to) : null;
    let points: Point[];
    if (path) points = path;
    else if (end) points = [start, end];
    else return;
    if (points.length < 2 || metresBetween(points[0]!, points[points.length - 1]!) < 1 && points.length === 2) {
      cursor = points[points.length - 1] ?? cursor;
      return;
    }
    const distances = cumulative(points);
    const length = distances[distances.length - 1]!;
    const playSeconds = Math.max(2, leg.durationMinutes * PLAY_SECONDS_PER_MINUTE);
    segments.push({ leg, index, mode: leg.mode, points, startMetres: metres, endMetres: metres + length, startSeconds: seconds, endSeconds: seconds + playSeconds, straight: !path });
    if (leg.from) stops.push({ name: leg.from, at: points[0]!, platform: leg.fromPlatform ?? null, mode: leg.mode });
    if (leg.to) stops.push({ name: leg.to, at: points[points.length - 1]!, platform: leg.toPlatform ?? null, mode: leg.mode });
    metres += length;
    seconds += playSeconds;
    cursor = points[points.length - 1]!;
  });
  if (!segments.length) {
    const points: Point[] = [pt(from), pt(to)];
    const length = metresBetween(points[0]!, points[1]!);
    if (length >= 1) segments.push({ leg: { mode: 'walk', label: 'Trip', durationMinutes: 1, distanceKm: null, state: 'ESTIMATED' }, index: 0, mode: 'walk', points, startMetres: 0, endMetres: length, startSeconds: 0, endSeconds: 10, straight: true });
    metres = length;
    seconds = 10;
  }
  // The same stop at both ends of consecutive legs is marked once.
  const unique = stops.filter((stop, index) => !stops.slice(0, index).some((other) => other.name === stop.name && metresBetween(other.at, stop.at) < 50));
  return { segments, totalMetres: metres, totalSeconds: seconds, stops: unique };
}

export interface RidePosition {
  point: Point;
  /** Compass bearing of travel, degrees. */
  bearing: number;
  segment: RideSegment;
  /** 0 at the start of the segment, 1 at its end. */
  fraction: number;
}

/** Where the traveller is at a moment of playback: along the segment's path by the share of its time elapsed. */
export function rideAt(ride: Ride, seconds: number): RidePosition | null {
  if (!ride.segments.length) return null;
  const at = Math.max(0, Math.min(ride.totalSeconds, seconds));
  const segment = ride.segments.find((item) => at < item.endSeconds) ?? ride.segments[ride.segments.length - 1]!;
  const fraction = segment.endSeconds > segment.startSeconds ? Math.max(0, Math.min(1, (at - segment.startSeconds) / (segment.endSeconds - segment.startSeconds))) : 1;
  const distances = cumulative(segment.points);
  const length = distances[distances.length - 1]!;
  const target = fraction * length;
  let i = 1;
  while (i < distances.length - 1 && distances[i]! < target) i++;
  const a = segment.points[i - 1]!;
  const b = segment.points[i]!;
  const span = distances[i]! - distances[i - 1]!;
  const t = span > 0 ? (target - distances[i - 1]!) / span : 0;
  const point: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  // The bearing looks a little way ahead so the camera does not twitch at every vertex.
  const aheadIndex = Math.min(segment.points.length - 1, i + 1);
  const ahead = segment.points[aheadIndex]!;
  const look = metresBetween(point, ahead) > 5 ? ahead : b;
  return { point, bearing: metresBetween(point, look) > 1 ? bearing(point, look) : bearing(a, b), segment, fraction };
}

/** The shortest turn from one bearing to another, in degrees (-180 to 180). */
export function turn(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

/** How close the camera sits: a walk is seen from nearer than a train. */
export function rideZoom(mode: LegMode): number {
  if (mode === 'walk') return 17.6;
  if (mode === 'cycle' || mode === 'bus' || mode === 'light_rail') return 16.8;
  if (mode === 'ferry') return 15.4;
  return 16.1;
}

export const RIDE_COLOURS: Record<string, string> = {
  train: '#f6891f',
  metro: '#168388',
  bus: '#00b5ef',
  coach: '#732a82',
  ferry: '#5ab031',
  light_rail: '#ee343f',
  walk: '#9aa3b2',
  cycle: '#7bd389',
  drive: '#e8b84a',
};
