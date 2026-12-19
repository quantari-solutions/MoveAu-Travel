import { estimateDrive, estimateWalk, straightMetres } from '@moveau/journey-planner';
import type { LngLat } from '@moveau/shared-types';
import { bestLiveJourney, type LiveParkAndRide, type LiveRideToStation, type LiveTransitJourney, type ParkingRecordLike, type RoadTime, type TripData } from '@moveau/trips';
import { routeFromTrip, USER_AGENT, valhallaRequest, type TravelMode, type ValhallaResponse } from './routing';
import type { GoogleRoutes } from './google-routes';
import type { RailDistances } from './opal-fares';
import { journeysFromTrip, LONGER_WALK_MINUTES, shapeOf, TfnswError, tripParams, type TfnswClient, type TripEnd } from './tfnsw';

/**
 * Gathers the live parts of a trip briefing: public transport and Park&Ride
 * journeys from the Transport for NSW Trip Planner, and road routes for
 * driving, walking and cycling. Each part is optional; a part that fails
 * leaves the briefing to say so (or, for roads, to use a distance estimate).
 */

export interface LiveTripDeps {
  fetch: typeof fetch;
  /** Null when no TfNSW key is set or the Trip Planner is switched off. */
  tfnsw: TfnswClient | null;
  /** Null when routing is switched off. */
  valhallaUrl: string | null;
  /** Google's directions, when switched on and paid for; null otherwise. Asked first. */
  google?: Pick<GoogleRoutes, 'routes'> | null;
  log: (event: Record<string, unknown>) => void;
  /** TfNSW's station track distances for Opal fares, once the server has them. */
  rail?: () => RailDistances | null;
}

export interface LiveTripInput {
  from: TripEnd;
  to: TripEnd;
  /** The names the traveller gave the ends, for keeping station-to-station journeys to those stations. */
  fromName?: string;
  toName?: string;
  at: number;
  timeKind: 'depart' | 'arrive';
  /** Park&Ride car parks near the start. */
  parkAndRide: ParkingRecordLike[];
}

const PARKING_MINUTES = 2;

/** What the traveller is told when the Trip Planner can't answer. */
export function plannerGap(error: unknown): string {
  if (error instanceof TfnswError) {
    if (error.failure === 'not_subscribed') return "MoveAU's Transport for NSW key isn't subscribed to the Trip Planner APIs yet, so public transport can't be planned.";
    if (error.failure === 'daily_cap') return 'MoveAU has used its Transport for NSW trip requests for today. Public transport planning is back tomorrow.';
  }
  return "Transport for NSW's Trip Planner didn't answer just now. Plan the trip again in a minute.";
}

const ROAD_TIME_MS = 5 * 60_000;
const googleRoadTimes = new Map<string, { at: number; routes: ReturnType<NonNullable<LiveTripDeps['google']>['routes']> }>();

/** A road route's time and distance from Valhalla, or null when it can't be had. */
export async function roadTime(deps: LiveTripDeps, from: LngLat, to: LngLat, mode: TravelMode): Promise<RoadTime | null> {
  // Google's directions first when they are switched on; the free OpenStreetMap router after. One trip briefing asks
  // for the same road time several times at once (drive, taxi, drive to a station): one Google call answers them all,
  // and the answer is kept five minutes, so the Google daily allowance is not spent on repeats.
  if (deps.google) {
    try {
      const key = `${from.lng.toFixed(4)},${from.lat.toFixed(4)}>${to.lng.toFixed(4)},${to.lat.toFixed(4)}|${mode}`;
      const now = Date.now();
      for (const [old, entry] of googleRoadTimes) if (now - entry.at > ROAD_TIME_MS) googleRoadTimes.delete(old);
      let entry = googleRoadTimes.get(key);
      if (!entry) {
        entry = { at: now, routes: deps.google.routes(from, to, mode, 0) };
        googleRoadTimes.set(key, entry);
        entry.routes.catch(() => googleRoadTimes.delete(key));
      }
      const route = (await entry.routes)[0];
      if (route && route.distanceMetres > 0 && route.durationSeconds > 0) return { km: Math.round(route.distanceMetres / 100) / 10, minutes: Math.max(1, Math.round(route.durationSeconds / 60)), source: 'route' };
    } catch {
      // Falls through to the free router.
    }
  }
  if (!deps.valhallaUrl) return null;
  try {
    const url = `${deps.valhallaUrl.replace(/\/$/, '')}/route?json=${encodeURIComponent(JSON.stringify(valhallaRequest(from, to, mode, 0)))}`;
    const response = await deps.fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
    if (!response.ok) return null;
    const body = (await response.json()) as ValhallaResponse;
    if (!body.trip) return null;
    const route = routeFromTrip(body.trip, mode);
    if (!(route.distanceMetres > 0) || !(route.durationSeconds > 0)) return null;
    return { km: Math.round(route.distanceMetres / 100) / 10, minutes: Math.max(1, Math.round(route.durationSeconds / 60)), source: 'route' };
  } catch {
    return null;
  }
}

/** The stop's name as the planner's legs name it: "Tallawong Station, Platform 1" and "Tallawong Station" are the same stop. */
const sameStop = (legName: string | null | undefined, wanted: string): boolean => {
  const clean = (text: string) => text.toLowerCase().replace(/,.*$/, '').replace(/\s+(platform|stand|wharf)\s+\S+$/i, '').trim();
  return !!legName && clean(legName) === clean(wanted);
};

/**
 * Station to station means exactly that: journeys that board at the stop
 * asked for and alight at the stop asked for, with no detour through another
 * stop. When a direct service runs, only direct services are kept; the next
 * three by departure are shown.
 */
export function stopToStop(journeys: LiveTransitJourney[], fromName: string, toName: string, keep = 3): LiveTransitJourney[] {
  const rides = (journey: LiveTransitJourney) => journey.legs.filter((leg) => leg.mode !== 'walk' && leg.mode !== 'wait' && leg.mode !== 'cycle');
  const exact = journeys.filter((journey) => {
    const legs = rides(journey);
    const first = legs[0];
    const last = legs[legs.length - 1];
    return !!first && !!last && sameStop(first.from, fromName) && sameStop(last.to, toName);
  });
  const direct = exact.filter((journey) => rides(journey).length === 1);
  const chosen = (direct.length ? direct : exact).sort((a, b) => a.departAt - b.departAt);
  return chosen.slice(0, keep);
}

/** A first departure this long after the time asked for means the nearby stops have finished for now. */
export const LATE_FIRST_MS = 90 * 60_000;

/** Whether a longer walk is worth asking for: nothing found, or nothing until much later (a stop's last bus has gone). */
export function wantsLongerWalk(journeys: Array<{ departAt: number }>, at: number, timeKind: 'depart' | 'arrive', from: TripEnd, to: TripEnd): boolean {
  if (timeKind !== 'depart' || (from.stopId && to.stopId)) return false;
  const first = Math.min(...journeys.map((journey) => journey.departAt));
  return !journeys.length || first - at > LATE_FIRST_MS;
}

async function planTransit(deps: LiveTripDeps, from: TripEnd, to: TripEnd, at: number, timeKind: 'depart' | 'arrive', purpose: string): Promise<LiveTransitJourney[]> {
  const journeys = await askPlanner(deps, from, to, at, timeKind, purpose);
  if (!wantsLongerWalk(journeys, at, timeKind, from, to)) return journeys;
  // The nearest stops have nothing soon: ask again letting the walk reach a station further away.
  const further = await askPlanner(deps, from, to, at, timeKind, `${purpose}-longer-walk`, LONGER_WALK_MINUTES).catch(() => []);
  const firstOf = (list: LiveTransitJourney[]) => Math.min(...list.map((journey) => journey.departAt));
  return further.length && (!journeys.length || firstOf(further) < firstOf(journeys)) ? further : journeys;
}

async function askPlanner(deps: LiveTripDeps, from: TripEnd, to: TripEnd, at: number, timeKind: 'depart' | 'arrive', purpose: string, walkMinutes?: number): Promise<LiveTransitJourney[]> {
  const started = Date.now();
  try {
    const body = await deps.tfnsw!.get('/v1/tp/trip', tripParams(from, to, at, timeKind, walkMinutes));
    const { journeys, skipped } = journeysFromTrip(body, { rail: deps.rail?.() ?? null });
    // Counts only: no places or times in the log.
    // When nothing could be read, the answer's field names (never its values) show what TfNSW sent.
    deps.log({ event: 'trip-planner', purpose, ok: true, journeys: journeys.length, skipped, ms: Date.now() - started, ...(journeys.length || Object.keys(skipped).length ? {} : { shape: shapeOf(body) }) });
    return journeys;
  } catch (error) {
    deps.log({ event: 'trip-planner', purpose, ok: false, failure: error instanceof TfnswError ? error.failure : 'error', status: error instanceof TfnswError ? error.status : null, code: error instanceof TfnswError ? error.cause_code : null, ms: Date.now() - started });
    throw error;
  }
}

/** Park&Ride car parks worth trying: on the way, not full, and far enough from the start to be worth driving to. */
export function parkAndRideCandidates(from: LngLat, to: LngLat, records: ParkingRecordLike[], limit = 2): ParkingRecordLike[] {
  const direct = straightMetres(from, to);
  return records
    .filter((record) => record.facility.category === 'park_and_ride' && record.occupancy?.available !== 0)
    .map((record) => {
      const toCarPark = straightMetres(from, record.facility.location);
      const onward = straightMetres(record.facility.location, to);
      return { record, toCarPark, onward, detour: (toCarPark + onward) / direct };
    })
    .filter((site) => site.toCarPark > 1_200 && site.toCarPark < 20_000 && site.onward < direct - 1_000 && site.detour <= 1.35)
    .sort((a, b) => a.detour - b.detour)
    .slice(0, limit)
    .map((site) => site.record);
}

const RAIL_MODES = new Set(['train', 'metro', 'light_rail', 'ferry']);
const TAXI_MINUTES = 4;

/**
 * Stations worth a taxi, rideshare or a lift: where the journeys found first
 * board a train, metro, light rail or ferry after a walk or bus of eight
 * minutes or more, and the stations of Park&Ride car parks on the way (a
 * taxi needs no space). Each is at least 1.2 km from the start, on the way,
 * and listed once, nearest first.
 */
export function rideToStationCandidates(from: LngLat, to: LngLat, journeys: LiveTransitJourney[], parkAndRide: ParkingRecordLike[], limit = 3): Array<{ name: string; location: LngLat }> {
  const direct = straightMetres(from, to);
  const found: Array<{ name: string; location: LngLat; metres: number }> = [];
  const add = (name: string | null | undefined, location: LngLat | null | undefined) => {
    if (!name || !location) return;
    const metres = straightMetres(from, location);
    const onward = straightMetres(location, to);
    if (metres < 1_200 || metres > 25_000 || onward >= direct - 1_000 || (metres + onward) / direct > 1.35) return;
    if (found.some((item) => straightMetres(item.location, location) < 300)) return;
    found.push({ name: name.replace(/^Park&Ride – /, ''), location, metres });
  };
  for (const journey of journeys) {
    const board = journey.legs.findIndex((item) => RAIL_MODES.has(item.mode));
    if (board <= 0) continue;
    const access = journey.legs.slice(0, board);
    const accessMinutes = (access[access.length - 1]!.endAt - access[0]!.startAt) / 60_000;
    if (accessMinutes < 8) continue;
    const first = journey.legs[board]!;
    add(first.from, first.fromLocation);
  }
  for (const record of parkAndRide) if (record.facility.category === 'park_and_ride') add(record.facility.name, record.facility.location);
  return found.sort((a, b) => a.metres - b.metres).slice(0, limit).map(({ name, location }) => ({ name, location }));
}

export async function gatherLiveTrip(deps: LiveTripDeps, input: LiveTripInput): Promise<{ live: TripData['live']; roads: NonNullable<TripData['roads']> }> {
  const { from, to, at, timeKind } = input;
  const direct = straightMetres(from, to);

  // Road routes, all at once. Walking and cycling only where they could make sense.
  const walkGuess = estimateWalk(from, to).km;
  const roadsPromise = Promise.all([
    roadTime(deps, from, to, 'drive'),
    walkGuess <= 10 ? roadTime(deps, from, to, 'walk') : Promise.resolve(null),
    walkGuess <= 35 ? roadTime(deps, from, to, 'cycle') : Promise.resolve(null),
  ]);

  if (!deps.tfnsw) {
    const [drive, walk, cycle] = await roadsPromise;
    return { live: null, roads: { ...(drive ? { drive } : {}), ...(walk ? { walk } : {}), ...(cycle ? { cycle } : {}) } };
  }

  // Public transport for the whole trip.
  const stopsOnly = !!from.stopId && !!to.stopId && !!input.fromName && !!input.toName;
  const transitPromise = planTransit(deps, from, to, at, timeKind, 'public_transport').then(
    (found) => {
      const journeys = stopsOnly ? stopToStop(found, input.fromName!, input.toName!) : found;
      return { journeys, gap: journeys.length ? null : found.length ? `Transport for NSW found no service from ${input.fromName} to ${input.toName} at this time, only journeys through other stops.` : 'Transport for NSW found no public transport for this trip at this time.' };
    },
    (error: unknown) => ({ journeys: [] as LiveTransitJourney[], gap: plannerGap(error) }),
  );

  // Park&Ride: drive to a car park on the way, then public transport from it.
  const parkAndRidePromise = (async (): Promise<{ site: LiveParkAndRide | null; gap: string | null }> => {
    if (direct < 3_000) return { site: null, gap: 'A short trip: driving to a Park&Ride car park would not help.' };
    const candidates = parkAndRideCandidates(from, to, input.parkAndRide);
    if (!candidates.length) {
      return { site: null, gap: input.parkAndRide.length ? 'No Park&Ride car park with spaces lies on the way.' : 'MoveAU knows no Transport Park&Ride car park near your start.' };
    }
    const tried = await Promise.all(
      candidates.map(async (record) => {
        const drive = (await roadTime(deps, from, record.facility.location, 'drive')) ?? { ...estimateDrive(from, record.facility.location, at), source: 'estimate' as const };
        const transitAt = timeKind === 'arrive' ? at : at + (drive.minutes + PARKING_MINUTES) * 60_000;
        try {
          const journeys = await planTransit(deps, record.facility.location, to, transitAt, timeKind, 'park_and_ride');
          const journey = bestLiveJourney(journeys, timeKind, transitAt);
          return journey ? { record, drive, journey } : null;
        } catch {
          return null;
        }
      }),
    );
    const found = tried.filter((item): item is NonNullable<typeof item> => item !== null);
    if (!found.length) return { site: null, gap: 'Transport for NSW found no public transport from the Park&Ride car parks on the way.' };
    // Arrive soonest; for "arrive by", leave home latest.
    const leaveHome = (item: (typeof found)[number]) => item.journey.departAt - (item.drive.minutes + PARKING_MINUTES) * 60_000;
    const best = [...found].sort((a, b) => (timeKind === 'arrive' ? leaveHome(b) - leaveHome(a) : a.journey.arriveAt - b.journey.arriveAt))[0]!;
    const occupancy = best.record.occupancy;
    const spaces = occupancy && occupancy.state !== 'STALE' && typeof occupancy.available === 'number' ? occupancy.available : null;
    return {
      site: {
        facilityId: best.record.facility.id,
        name: best.record.facility.name,
        location: best.record.facility.location,
        availableSpaces: spaces,
        state: spaces === null ? 'UNKNOWN' : 'ESTIMATED',
        drive: { km: best.drive.km, minutes: best.drive.minutes, source: best.drive.source },
        journey: best.journey,
      },
      gap: null,
    };
  })();

  // Taxi, rideshare or a lift to a station on the way, then public transport: the stations come from the journeys found, so it waits for them.
  const rideToStationPromise = transitPromise.then(async (transit): Promise<{ site: LiveRideToStation | null; gap: string | null }> => {
    if (direct < 3_000) return { site: null, gap: 'A short trip: a taxi to a station would not help.' };
    const candidates = rideToStationCandidates(from, to, transit.journeys, input.parkAndRide);
    if (!candidates.length) return { site: null, gap: 'No station worth a taxi or lift lies on the way: the journeys found start with a short walk, or no station is between here and there.' };
    const tried = await Promise.all(
      candidates.map(async (station) => {
        const drive = (await roadTime(deps, from, station.location, 'drive')) ?? { ...estimateDrive(from, station.location, at), source: 'estimate' as const };
        const transitAt = timeKind === 'arrive' ? at : at + (drive.minutes + TAXI_MINUTES) * 60_000;
        try {
          const journeys = await planTransit(deps, station.location, to, transitAt, timeKind, 'ride_to_station');
          const journey = bestLiveJourney(journeys, timeKind, transitAt);
          return journey ? { station, drive, journey } : null;
        } catch {
          return null;
        }
      }),
    );
    const found = tried.filter((item): item is NonNullable<typeof item> => item !== null);
    if (!found.length) return { site: null, gap: 'Transport for NSW found no public transport from the stations on the way.' };
    const leaveHome = (item: (typeof found)[number]) => item.journey.departAt - (item.drive.minutes + TAXI_MINUTES) * 60_000;
    const best = [...found].sort((a, b) => (timeKind === 'arrive' ? leaveHome(b) - leaveHome(a) : a.journey.arriveAt - b.journey.arriveAt))[0]!;
    return { site: { name: best.station.name, location: best.station.location, drive: { km: best.drive.km, minutes: best.drive.minutes, source: best.drive.source }, journey: best.journey }, gap: null };
  });

  const [[drive, walk, cycle], transit, parkAndRide, rideToStation] = await Promise.all([roadsPromise, transitPromise, parkAndRidePromise, rideToStationPromise]);
  return {
    live: { transit, parkAndRide: parkAndRide.site, parkAndRideGap: parkAndRide.gap, rideToStation: rideToStation.site, rideToStationGap: rideToStation.gap },
    roads: { ...(drive ? { drive } : {}), ...(walk ? { walk } : {}), ...(cycle ? { cycle } : {}) },
  };
}
