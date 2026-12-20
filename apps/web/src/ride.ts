import type { JourneyLeg, LegMode, LngLat } from '@moveau/shared-types';
import { bearing, cumulative, metresBetween, snapToLine, type Point } from './nav';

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
  /** The trip's destination, named, for the last leg when the planner gave it no end name. */
  destination: string | null;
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
export function buildRide(legs: JourneyLeg[], from: LngLat, to: LngLat, destination: string | null = null): Ride {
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
  return { segments, totalMetres: metres, totalSeconds: seconds, stops: unique, destination };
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
  return alongSegment(segment, fraction);
}

/** Where the traveller is a given number of metres into the ride. */
export function rideAtMetres(ride: Ride, metres: number): RidePosition | null {
  if (!ride.segments.length) return null;
  const at = Math.max(0, Math.min(ride.totalMetres, metres));
  const segment = ride.segments.find((item) => at < item.endMetres) ?? ride.segments[ride.segments.length - 1]!;
  const length = segment.endMetres - segment.startMetres;
  return alongSegment(segment, length > 0 ? Math.max(0, Math.min(1, (at - segment.startMetres) / length)) : 1);
}

function alongSegment(segment: RideSegment, fraction: number): RidePosition {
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

/** The whole ride as one line, with the metres from its start at each point, for snapping the phone onto it. */
export interface RideLine {
  points: Point[];
  along: number[];
}

export function rideLine(ride: Ride): RideLine {
  const points: Point[] = [];
  const along: number[] = [];
  for (const segment of ride.segments) {
    const distances = cumulative(segment.points);
    segment.points.forEach((point, i) => {
      // Consecutive segments share their joining point; keep it once.
      if (points.length && i === 0 && metresBetween(points[points.length - 1]!, point) < 1) return;
      points.push(point);
      along.push(segment.startMetres + distances[i]!);
    });
  }
  return { points, along };
}

/** A position fix from the phone, the parts the ride needs. */
export interface RideFix {
  lng: number;
  lat: number;
  /** Metres, as the phone reports it. */
  accuracy: number;
  /** Degrees clockwise from north while moving, else null. */
  heading: number | null;
  /** Metres a second, or null. */
  speed: number | null;
}

export interface LiveRide {
  /** Where the ride shows the traveller: on the line when they are on it, else where the phone says. */
  point: Point;
  bearing: number;
  segment: RideSegment;
  metresAlong: number;
  metresFromLine: number;
  /** True when the phone is further from the line than its accuracy allows for. */
  offRoute: boolean;
  /** The next stop ahead on the ride, and how far, or null at the end. */
  next: { name: string; platform: string | null; metres: number } | null;
  metresLeft: number;
  /** True within the last 40 metres of the ride. */
  arrived: boolean;
}

/** How far from the line a phone may be and still count as on it: a train's drawn path is often a track or two off. */
export function offRouteMetres(mode: LegMode, accuracy: number): number {
  const base = mode === 'walk' || mode === 'cycle' ? 40 : mode === 'ferry' ? 250 : 90;
  return Math.max(base, accuracy * 2.5);
}

/**
 * The live ride: the phone's position snapped onto the ride's line, the
 * camera facing the way the line goes there, and the next stop ahead. The
 * search starts a little before where the traveller last was, so a route that
 * passes the same place twice is not confused, but a wrong early snap can
 * still be corrected. Off the line, the traveller is shown where the phone
 * says, facing the phone's heading, and the ride says so.
 */
export function liveRide(ride: Ride, line: RideLine, fix: RideFix, previousAlong: number | null): LiveRide | null {
  if (!ride.segments.length || line.points.length < 2) return null;
  const here: Point = [fix.lng, fix.lat];
  let fromIndex = 0;
  if (previousAlong !== null) {
    const back = Math.max(0, previousAlong - 300);
    while (fromIndex < line.along.length - 1 && line.along[fromIndex + 1]! < back) fromIndex++;
  }
  let snap = snapToLine(line.points, line.along, here, fromIndex);
  // If the snap ahead is poor, look at the whole line: the traveller may have gone back.
  if (snap.metresFromLine > 150 && fromIndex > 0) {
    const whole = snapToLine(line.points, line.along, here, 0);
    if (whole.metresFromLine < snap.metresFromLine / 2) snap = whole;
  }
  const along = rideAtMetres(ride, snap.metresAlong)!;
  const offRoute = snap.metresFromLine > offRouteMetres(along.segment.mode, fix.accuracy);
  const metresLeft = Math.max(0, ride.totalMetres - snap.metresAlong);
  const nextStop = nextStopAfter(ride, snap.metresAlong);
  const heading = offRoute && fix.heading !== null ? fix.heading : along.bearing;
  return {
    point: offRoute ? here : along.point,
    bearing: heading,
    segment: along.segment,
    metresAlong: snap.metresAlong,
    metresFromLine: snap.metresFromLine,
    offRoute,
    next: nextStop,
    metresLeft,
    arrived: metresLeft < 40 && !offRoute,
  };
}

function nextStopAfter(ride: Ride, metresAlong: number): LiveRide['next'] {
  // Stops sit at segment ends; the next is the first segment end still ahead (by 20 m, so a stop just passed is not kept).
  for (const segment of ride.segments) {
    if (segment.endMetres > metresAlong + 20) {
      const stop = ride.stops.find((item) => metresBetween(item.at, segment.points[segment.points.length - 1]!) < 50);
      const last = segment === ride.segments[ride.segments.length - 1];
      return { name: stop?.name ?? segment.leg.to ?? (last ? ride.destination : null) ?? 'the end of this leg', platform: stop?.platform ?? segment.leg.toPlatform ?? null, metres: segment.endMetres - metresAlong };
    }
  }
  return null;
}

/** Minutes to the next stop at the speed the phone reports, or at the leg's own pace; null when neither is known. */
export function minutesTo(metres: number, speed: number | null, segment: RideSegment): number | null {
  const pace = speed !== null && speed > 1 ? speed : segment.leg.durationMinutes > 0 && segment.endMetres > segment.startMetres ? (segment.endMetres - segment.startMetres) / (segment.leg.durationMinutes * 60) : null;
  if (pace === null || pace <= 0) return null;
  return Math.max(0, Math.round(metres / pace / 60));
}
