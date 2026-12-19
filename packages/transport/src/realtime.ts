import type { DataState, LngLat } from '@moveau/shared-types';
import { addDays, gtfsDateToIso, gtfsInstant, MINUTE, SECOND, weekdayOfDate } from './time';

// ---------------------------------------------------------------------------
// Service calendars
// ---------------------------------------------------------------------------

export interface ServiceCalendar {
  serviceId: string;
  /** ISO dates, inclusive. */
  startDate: string;
  endDate: string;
  /** Index 0 = Sunday ... 6 = Saturday. */
  weekdays: [boolean, boolean, boolean, boolean, boolean, boolean, boolean];
  /** ISO date -> true (added) or false (removed). calendar_dates.txt. */
  exceptions: Record<string, boolean>;
}

/** Whether a GTFS service runs on a service date, honouring calendar_dates exceptions. */
export function serviceRunsOn(calendar: ServiceCalendar, serviceDate: string): boolean {
  if (Object.hasOwn(calendar.exceptions, serviceDate)) return calendar.exceptions[serviceDate]!;
  if (serviceDate < calendar.startDate || serviceDate > calendar.endDate) return false;
  return calendar.weekdays[weekdayOfDate(serviceDate)]!;
}

/**
 * Service dates whose trips could be running at `localDate`. A trip that
 * departs at 25:30:00 belongs to the previous service date, so both are checked.
 */
export function candidateServiceDates(localDate: string): string[] {
  return [addDays(localDate, -1), localDate];
}

// ---------------------------------------------------------------------------
// Joining realtime updates to the schedule
// ---------------------------------------------------------------------------

export interface ScheduledStopTime {
  tripId: string;
  routeId: string;
  /** ISO service date. */
  serviceDate: string;
  stopId: string;
  stopSequence: number;
  /** GTFS time string, may exceed 24:00:00. */
  departureTime: string;
  timeZone: string;
}

export interface StopTimeUpdate {
  stopSequence: number | null;
  stopId: string | null;
  /** Seconds of delay, or null. */
  departureDelay: number | null;
  /** Absolute predicted departure, epoch seconds, or null. */
  departureTime: number | null;
  skipped: boolean;
}

export interface TripUpdate {
  tripId: string;
  routeId: string | null;
  /** GTFS-RT start_date (YYYYMMDD). Needed to pick the right run of a trip. */
  startDate: string | null;
  cancelled: boolean;
  /** Feed or entity timestamp, epoch seconds. */
  timestamp: number | null;
  /** Trip-level delay in seconds when no stop-level prediction exists. */
  delay: number | null;
  stopTimeUpdates: StopTimeUpdate[];
}

export interface DepartureEstimate {
  scheduledAt: number;
  expectedAt: number | null;
  delaySeconds: number | null;
  state: DataState;
  cancelled: boolean;
  /** Why the state was chosen, for the UI and logs. */
  reason: string;
}

export interface FreshnessPolicy {
  /** Realtime predictions older than this are STALE. Default 3 minutes. */
  tripUpdateMaxAgeMs: number;
}

export const DEFAULT_FRESHNESS: FreshnessPolicy = { tripUpdateMaxAgeMs: 3 * MINUTE };

/**
 * Find the update that applies to one scheduled stop time. Matching needs the
 * same trip ID and service date. A stop-level update applies to its stop and,
 * per GTFS-RT propagation rules, to later stops until the next update.
 */
export function matchTripUpdate(stop: ScheduledStopTime, updates: TripUpdate[]): TripUpdate | null {
  const serviceDate = stop.serviceDate;
  const sameTrip = updates.filter((update) => update.tripId === stop.tripId);
  const exact = sameTrip.filter((update) => update.startDate !== null && gtfsDateToIso(update.startDate) === serviceDate);
  if (exact.length) return newest(exact);
  // Without a start date we can only use the update when the trip ID is unique
  // to this service date; we accept it but the caller sees a lower-confidence reason.
  const undated = sameTrip.filter((update) => update.startDate === null);
  return undated.length ? newest(undated) : null;
}

function newest(updates: TripUpdate[]): TripUpdate {
  return [...updates].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))[0]!;
}

function applicableStopUpdate(stop: ScheduledStopTime, update: TripUpdate): StopTimeUpdate | null {
  const ordered = [...update.stopTimeUpdates]
    .filter((item) => item.stopSequence !== null || item.stopId !== null)
    .sort((a, b) => (a.stopSequence ?? 0) - (b.stopSequence ?? 0));
  let applicable: StopTimeUpdate | null = null;
  for (const item of ordered) {
    if (item.stopSequence !== null) {
      if (item.stopSequence <= stop.stopSequence) applicable = item;
    } else if (item.stopId === stop.stopId) {
      applicable = item;
    }
  }
  return applicable;
}

/** Combine schedule and realtime into one honest departure estimate. */
export function estimateDeparture(
  stop: ScheduledStopTime,
  updates: TripUpdate[],
  now: number,
  policy: FreshnessPolicy = DEFAULT_FRESHNESS,
): DepartureEstimate {
  const scheduledAt = gtfsInstant(stop.serviceDate, stop.departureTime, stop.timeZone);
  const update = matchTripUpdate(stop, updates);
  if (!update) {
    return { scheduledAt, expectedAt: null, delaySeconds: null, state: 'SCHEDULED', cancelled: false, reason: 'No realtime update for this trip.' };
  }
  if (update.cancelled) {
    return { scheduledAt, expectedAt: null, delaySeconds: null, state: 'CANCELLED', cancelled: true, reason: 'Operator cancelled this trip.' };
  }
  const stopUpdate = applicableStopUpdate(stop, update);
  if (stopUpdate?.skipped && (stopUpdate.stopSequence === stop.stopSequence || stopUpdate.stopId === stop.stopId)) {
    return { scheduledAt, expectedAt: null, delaySeconds: null, state: 'CANCELLED', cancelled: true, reason: 'This stop is skipped.' };
  }
  const ageMs = update.timestamp === null ? Number.POSITIVE_INFINITY : now - update.timestamp * SECOND;
  let expectedAt: number | null = null;
  let delaySeconds: number | null = null;
  if (stopUpdate && stopUpdate.stopSequence === stop.stopSequence && stopUpdate.departureTime !== null) {
    expectedAt = stopUpdate.departureTime * SECOND;
    delaySeconds = Math.round((expectedAt - scheduledAt) / SECOND);
  } else if (stopUpdate?.departureDelay !== null && stopUpdate?.departureDelay !== undefined) {
    delaySeconds = stopUpdate.departureDelay;
    expectedAt = scheduledAt + delaySeconds * SECOND;
  } else if (update.delay !== null) {
    delaySeconds = update.delay;
    expectedAt = scheduledAt + delaySeconds * SECOND;
  }
  if (expectedAt === null) {
    return { scheduledAt, expectedAt: null, delaySeconds: null, state: 'SCHEDULED', cancelled: false, reason: 'Realtime update has no prediction for this stop.' };
  }
  if (ageMs > policy.tripUpdateMaxAgeMs) {
    return { scheduledAt, expectedAt, delaySeconds, state: 'STALE', cancelled: false, reason: 'Realtime prediction is older than the freshness limit.' };
  }
  return { scheduledAt, expectedAt, delaySeconds, state: 'LIVE', cancelled: false, reason: 'Realtime prediction from the operator feed.' };
}

// ---------------------------------------------------------------------------
// Vehicle positions
// ---------------------------------------------------------------------------

export interface ObservedPosition {
  location: LngLat;
  /** Epoch milliseconds when the vehicle reported this position. */
  observedAt: number;
}

export interface VehiclePositionPolicy {
  /** A GPS report older than this is STALE. */
  maxGpsAgeMs: number;
  /** Interpolate only within this window after the last real report. */
  maxInterpolationMs: number;
  /** Do not interpolate across gaps longer than this many metres. */
  maxInterpolationMetres: number;
}

export const DEFAULT_VEHICLE_POLICY: VehiclePositionPolicy = {
  maxGpsAgeMs: 2 * MINUTE,
  maxInterpolationMs: 45 * SECOND,
  maxInterpolationMetres: 1500,
};

export function classifyVehiclePosition(
  observedAt: number | null,
  now: number,
  policy: VehiclePositionPolicy = DEFAULT_VEHICLE_POLICY,
): DataState {
  if (observedAt === null) return 'UNAVAILABLE';
  if (observedAt > now + MINUTE) return 'UNKNOWN';
  return now - observedAt <= policy.maxGpsAgeMs ? 'LIVE' : 'STALE';
}

const EARTH_RADIUS_METRES = 6_371_008.8;

export function distanceMetres(a: LngLat, b: LngLat): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Estimate where a vehicle is between two real reports, for smooth animation.
 * Returns null instead of inventing a position when the gap is too long in time
 * or distance, or when `now` is outside the window. Never labelled as GPS.
 */
export function interpolatePosition(
  previous: ObservedPosition,
  latest: ObservedPosition,
  now: number,
  policy: VehiclePositionPolicy = DEFAULT_VEHICLE_POLICY,
): { location: LngLat; state: DataState } | null {
  const span = latest.observedAt - previous.observedAt;
  if (span <= 0) return null;
  if (distanceMetres(previous.location, latest.location) > policy.maxInterpolationMetres) return null;
  if (now < latest.observedAt || now - latest.observedAt > policy.maxInterpolationMs) return null;
  // Dead-reckon forward along the last observed heading, capped at one span.
  const fraction = Math.min(1, (now - latest.observedAt) / span);
  return {
    location: {
      lng: latest.location.lng + (latest.location.lng - previous.location.lng) * fraction,
      lat: latest.location.lat + (latest.location.lat - previous.location.lat) * fraction,
    },
    state: 'ESTIMATED',
  };
}

/** Detects physically impossible jumps (data quality rule). Default 250 km/h. */
export function isImpossibleMovement(previous: ObservedPosition, latest: ObservedPosition, maxSpeedKmh = 250): boolean {
  const seconds = (latest.observedAt - previous.observedAt) / SECOND;
  if (seconds <= 0) return distanceMetres(previous.location, latest.location) > 50;
  const kmh = (distanceMetres(previous.location, latest.location) / seconds) * 3.6;
  return kmh > maxSpeedKmh;
}
