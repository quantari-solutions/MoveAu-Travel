import type { Coordinate, Geometry, Preferences, Source, TransitMode } from './model.ts';
import { addDate, gtfsDayAnchor, gtfsElapsed, localDate, MINUTE, SECOND } from './time.ts';

export interface Stop {
  id: string;
  name: string;
  coordinate: Coordinate;
  platform: string | null;
  parent: string | null;
  accessible: boolean | null;
}

export interface StopTime {
  stopId: string;
  sequence: number;
  arrival: string;
  departure: string;
  canBoard: boolean;
  canAlight: boolean;
}

export interface Service {
  start: string;
  end: string;
  weekdays: boolean[]; // Sunday first
  exceptions: Record<string, boolean>;
}

export interface TimetableTrip {
  id: string;
  routeId: string;
  line: string;
  direction: string;
  mode: TransitMode;
  serviceId: string;
  fareCents: number | null;
  accessible: boolean | null;
  stops: StopTime[];
  geometry?: Geometry;
}

export interface Timetable {
  timeZone: string;
  stops: Record<string, Stop>;
  services: Record<string, Service>;
  trips: TimetableTrip[];
}

interface StopUpdate {
  stopId: string;
  sequence: number;
  relationship?: 'scheduled' | 'skipped' | 'no data';
  arrivalSeconds?: number;
  departureSeconds?: number;
  arrivalAt?: number; // milliseconds since epoch
  departureAt?: number;
  assignedStopId?: string;
}

export interface TripUpdate {
  tripId: string;
  routeId: string;
  serviceDate: string;
  observedAt: number;
  cancelled?: boolean;
  delaySeconds?: number;
  stops?: StopUpdate[];
}

export interface Access {
  stopId: string;
  label: string;
  kind: 'walk' | 'park and ride';
  seconds: number;
  walkSeconds: number;
  accessible: boolean | null;
  geometry: Geometry;
  driveMetres?: number;
  tollCents?: number | null;
  parkingCents?: number | null;
}

export interface TransitInventory {
  table: Timetable;
  access: Record<string, Access[]>;
  transfers: Array<{ fromStopId: string; toStopId: string; seconds: number; accessible: boolean | null }>;
  updates: TripUpdate[];
  realtimeSource: Source | null;
  alerts: Array<{ text: string; source: Source }>;
}

export interface Visit {
  stop: Stop;
  sequence: number;
  scheduledArrival: number;
  scheduledDeparture: number;
  arrival: number;
  departure: number;
  estimatedArrival: boolean;
  estimatedDeparture: boolean;
  platformStatus: 'scheduled' | 'reported' | 'unknown';
  skipped: boolean;
  canBoard: boolean;
  canAlight: boolean;
}

interface Run {
  trip: TimetableTrip;
  serviceDate: string;
  visits: Visit[];
  updated: boolean;
}

export interface TransitLeg {
  tripId: string;
  serviceDate: string;
  line: string;
  routeId: string;
  direction: string;
  mode: TransitMode;
  visits: Visit[];
  geometry: Geometry;
}

export interface TransitJourney {
  id: string;
  access: Access;
  egress: Access;
  legs: TransitLeg[];
  leaveAt: number;
  arrivalAt: number;
  connectionSeconds: number | null;
  connectionWalkSeconds: number;
  fareCents: number | null;
  updated: boolean;
}

export function serviceRuns(service: Service, date: string): boolean {
  if (Object.hasOwn(service.exceptions, date)) return service.exceptions[date];
  return date >= service.start && date <= service.end && service.weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()];
}

export function currentUpdates(inventory: TransitInventory, now: number): TripUpdate[] {
  const source = inventory.realtimeSource;
  if (!source || source.observedAt === null || source.observedAt > now ||
      now - source.observedAt > 90 * SECOND || (source.expiresAt !== null && now >= source.expiresAt)) return [];
  return inventory.updates.filter(update => update.observedAt <= now && now - update.observedAt <= 90 * SECOND);
}

function sameStation(a: Stop, b: Stop) {
  return a.id === b.id || (a.parent ?? a.id) === (b.parent ?? b.id);
}

function visitTimes(table: Timetable, trip: TimetableTrip, anchor: number, update?: TripUpdate): Visit[] {
  const updates = new Map((update?.stops ?? []).map(stop => [`${stop.sequence}/${stop.stopId}`, stop]));
  let previousDelay = update?.delaySeconds;
  return trip.stops.map(item => {
    const scheduledArrival = anchor + gtfsElapsed(item.arrival);
    const scheduledDeparture = anchor + gtfsElapsed(item.departure);
    const entry = updates.get(`${item.sequence}/${item.stopId}`);
    if (entry?.relationship === 'no data') previousDelay = undefined;
    const applicable = entry?.relationship === 'no data' || entry?.relationship === 'skipped' ? undefined : entry;
    const arriveDelay = applicable?.arrivalAt !== undefined ? (applicable.arrivalAt - scheduledArrival) / SECOND
      : applicable?.arrivalSeconds;
    const leaveDelay = applicable?.departureAt !== undefined ? (applicable.departureAt - scheduledDeparture) / SECOND
      : applicable?.departureSeconds;
    const estimatedArrival = (arriveDelay ?? previousDelay) !== undefined;
    const estimatedDeparture = (leaveDelay ?? arriveDelay ?? previousDelay) !== undefined;
    const arrival = scheduledArrival + (arriveDelay ?? previousDelay ?? 0) * SECOND;
    const departure = Math.max(arrival, scheduledDeparture + (leaveDelay ?? arriveDelay ?? previousDelay ?? 0) * SECOND);
    previousDelay = leaveDelay ?? arriveDelay ?? previousDelay;
    const scheduledStop = table.stops[item.stopId];
    const assigned = applicable?.assignedStopId ? table.stops[applicable.assignedStopId] : undefined;
    const reported = assigned && sameStation(assigned, scheduledStop) ? assigned : null;
    const stop = reported ?? scheduledStop;
    return {
      stop, sequence: item.sequence, scheduledArrival, scheduledDeparture, arrival, departure, estimatedArrival,
      estimatedDeparture, platformStatus: stop.platform ? (reported ? 'reported' : 'scheduled') : 'unknown',
      skipped: entry?.relationship === 'skipped', canBoard: item.canBoard, canAlight: item.canAlight,
    };
  });
}

function runs(inventory: TransitInventory, dates: string[], now: number, prefs: Preferences): Run[] {
  const updates = new Map<string, TripUpdate>();
  for (const update of currentUpdates(inventory, now)) {
    const key = JSON.stringify([update.routeId, update.tripId, update.serviceDate]);
    if ((updates.get(key)?.observedAt ?? -1) <= update.observedAt) updates.set(key, update);
  }
  const result: Run[] = [];
  const anchors = new Map(dates.map(date => [date, gtfsDayAnchor(date, inventory.table.timeZone)]));
  for (const trip of inventory.table.trips) {
    if (prefs.accessible && trip.accessible !== true) continue;
    if (prefs.mode && prefs.mode !== 'drive' && prefs.mode !== 'transit' && trip.mode !== prefs.mode) continue;
    const service = inventory.table.services[trip.serviceId];
    for (const date of dates) {
      if (!service || !serviceRuns(service, date)) continue;
      const update = updates.get(JSON.stringify([trip.routeId, trip.id, date]));
      if (update?.cancelled) continue;
      const visits = visitTimes(inventory.table, trip, anchors.get(date)!, update);
      if (visits.some((visit, i) => i > 0 && visit.arrival < visits[i - 1].departure)) continue;
      result.push({ trip, serviceDate: date, visits, updated: update !== undefined });
    }
  }
  return result;
}

function leg(run: Run, board: number, alight: number): TransitLeg {
  const visits = run.visits.slice(board, alight + 1);
  // A full trip shape would include sections before boarding and beyond alighting.
  const geometry = board === 0 && alight === run.visits.length - 1 ? run.trip.geometry ?? [] : [];
  return {
    tripId: run.trip.id, serviceDate: run.serviceDate, line: run.trip.line, routeId: run.trip.routeId,
    direction: run.trip.direction, mode: run.trip.mode, visits, geometry,
  };
}

interface Search {
  fromId: string;
  toId: string;
  now: number;
  at: number;
  kind: 'arrive' | 'depart';
  prefs: Preferences;
  permitParkAndRide: boolean;
  onlyBoardServiceDate?: string;
}

export function searchTransit(inventory: TransitInventory, query: Search): TransitJourney[] {
  const { table, transfers } = inventory;
  const { prefs, now, at, kind } = query;
  const date = localDate(at, table.timeZone);
  const dates = [addDate(date, -1), date, addDate(date, 1)];
  const tripRuns = runs(inventory, dates, now, prefs);
  const usable = (access: Access) => (!prefs.accessible || access.accessible === true);
  const origins = (inventory.access[query.fromId] ?? []).filter(access => usable(access)
    && (query.permitParkAndRide || access.kind === 'walk')
    && (prefs.parking !== 'park and ride' || access.kind === 'park and ride'));
  const ends = (inventory.access[query.toId] ?? []).filter(access => usable(access) && access.kind === 'walk');
  const matches = (link: Access, visit: Visit) => !visit.skipped && table.stops[link.stopId]
    && sameStation(table.stops[link.stopId], visit.stop) && (!prefs.accessible || visit.stop.accessible === true);
  const walkLimit = prefs.maxWalkMinutes * 60;
  const results: TransitJourney[] = [];
  for (const run of tripRuns) {
    if (query.onlyBoardServiceDate && query.onlyBoardServiceDate !== run.serviceDate) continue;
    for (const [boardIndex, board] of run.visits.entries()) {
      if (!board.canBoard || board.skipped) continue;
      for (const access of origins.filter(item => matches(item, board))) {
        const leaveAt = board.departure - access.seconds * SECOND;
        if (leaveAt < now || (kind === 'depart' && leaveAt < at)) continue;
        const finish = (lastRun: Run, getOn: number, exit: number, transfer?: { alight: number; waitSeconds: number; walkSeconds: number }) => {
          const visit = lastRun.visits[exit];
          if (!visit.canAlight || visit.skipped) return;
          for (const egress of ends.filter(item => matches(item, visit))) {
            if (access.walkSeconds + egress.walkSeconds + (transfer?.walkSeconds ?? 0) > walkLimit) continue;
            const arrivalAt = visit.arrival + egress.seconds * SECOND;
            if (kind === 'arrive' && arrivalAt > at - prefs.bufferMinutes * MINUTE) continue;
            const legs = transfer ? [leg(run, boardIndex, transfer.alight), leg(lastRun, getOn, exit)] : [leg(run, boardIndex, exit)];
            results.push({
              id: JSON.stringify([run.serviceDate, access.label, ...legs.map(item => [item.tripId, item.visits[0].sequence]), egress.label]),
              access, egress, legs, leaveAt, arrivalAt, connectionSeconds: transfer?.waitSeconds ?? null,
              connectionWalkSeconds: transfer?.walkSeconds ?? 0, fareCents: transfer ? null : run.trip.fareCents,
              updated: run.updated || lastRun.updated,
            });
          }
        };
        for (let exit = boardIndex + 1; exit < run.visits.length; exit++) {
          const arrival = run.visits[exit];
          finish(run, boardIndex, exit);
          if (!arrival.canAlight || arrival.skipped) continue;
          const connections = transfers.filter(item => item.fromStopId === arrival.stop.id && (!prefs.accessible || item.accessible === true));
          if (!connections.length) continue;
          for (const nextRun of tripRuns.filter(item => item !== run)) {
            for (const [nextIndex, next] of nextRun.visits.entries()) {
              if (!next.canBoard || next.skipped || (prefs.accessible && next.stop.accessible !== true)) continue;
              const waitSeconds = (next.departure - arrival.arrival) / SECOND;
              const link = connections.find(item => item.toStopId === next.stop.id && waitSeconds >= item.seconds && waitSeconds <= 45 * 60);
              if (!link) continue;
              for (let end = nextIndex + 1; end < nextRun.visits.length; end++) {
                finish(nextRun, nextIndex, end, { alight: exit, waitSeconds, walkSeconds: link.seconds });
              }
            }
          }
        }
      }
    }
  }
  const order = kind === 'arrive' ? (a: TransitJourney, b: TransitJourney) => b.leaveAt - a.leaveAt || a.arrivalAt - b.arrivalAt
    : (a: TransitJourney, b: TransitJourney) => a.arrivalAt - b.arrivalAt || a.leaveAt - b.leaveAt;
  return results.sort(order);
}
