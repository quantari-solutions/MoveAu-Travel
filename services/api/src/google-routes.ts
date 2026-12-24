/**
 * Driving, walking and cycling routes from Google's Routes API (computeRoutes),
 * the same routing Google Maps uses. It is the first router whenever its key,
 * ENABLE_GOOGLE_ROUTES, ENABLE_PAID_APIS and a budget are set, and a monthly
 * cap on requests bounds the spend; the free OpenStreetMap router (Valhalla)
 * answers when Google is off, out of allowance or not answering. Only the
 * start, the stops and the end go to Google, never who asked.
 *
 * Google's answer is turned into the app's own route: one line for the whole
 * route, and one step per manoeuvre with the index range of the line it
 * covers, the same shape the Valhalla routes have, so turn-by-turn guidance,
 * cameras, incidents and food on the way work unchanged.
 *
 * Pricing as Google published it in 2025 (check the current page before
 * relying on it): Compute Routes "Essentials" (no live traffic, up to 10
 * stops) has 10,000 calls a month free, then about USD 5 per 1,000. The
 * request below stays in Essentials: no traffic-aware routing, no extra
 * computations, no more than 10 stops.
 */
import type { LngLat } from '@moveau/shared-types';
import { decodePolyline, nearestOnLine, type Route, type RouteLeg, type RouteOptions, type RouteStep, type RouteToll, type TravelMode } from './routing';

export type GoogleRoute = Omit<Route, 'incidents' | 'cameras' | 'cameraRoads' | 'speedZones'>;

const TRAVEL_MODE: Record<TravelMode, string> = { drive: 'DRIVE', walk: 'WALK', cycle: 'BICYCLE' };

/**
 * Google's manoeuvres as the Valhalla manoeuvre numbers the app's arrows and
 * guidance already understand (1 start, 4 destination, 8 continue, 9–11 right,
 * 14–16 left, 12/13 U-turn, 18/19 ramp, 23/24 keep, 25 merge, 26 roundabout).
 */
const MANEUVER_TYPE: Record<string, number> = {
  DEPART: 1,
  STRAIGHT: 8,
  NAME_CHANGE: 8,
  TURN_SLIGHT_RIGHT: 9,
  TURN_RIGHT: 10,
  TURN_SHARP_RIGHT: 11,
  UTURN_RIGHT: 12,
  UTURN_LEFT: 13,
  TURN_SHARP_LEFT: 14,
  TURN_LEFT: 15,
  TURN_SLIGHT_LEFT: 16,
  RAMP_RIGHT: 18,
  RAMP_LEFT: 19,
  FORK_RIGHT: 23,
  FORK_LEFT: 24,
  MERGE: 25,
  ROUNDABOUT_RIGHT: 26,
  ROUNDABOUT_LEFT: 26,
  FERRY: 28,
  FERRY_TRAIN: 28,
};

export const maneuverType = (maneuver: string | undefined): number => (maneuver ? (MANEUVER_TYPE[maneuver] ?? 8) : 8);

interface GoogleStep {
  distanceMeters?: number;
  staticDuration?: string;
  polyline?: { encodedPolyline?: string };
  navigationInstruction?: { maneuver?: string; instructions?: string };
}

interface GoogleLeg {
  distanceMeters?: number;
  duration?: string;
  steps?: GoogleStep[];
}

interface GoogleMoney {
  currencyCode?: string;
  units?: string | number;
  nanos?: number;
}

interface GoogleRouteBody {
  distanceMeters?: number;
  duration?: string;
  /** The time on the same roads without traffic. */
  staticDuration?: string;
  polyline?: { encodedPolyline?: string };
  legs?: GoogleLeg[];
  /** Present when TOLLS were computed and the route has a toll; estimatedPrice when Google could price it. */
  travelAdvisory?: { tollInfo?: { estimatedPrice?: GoogleMoney[] } };
}

/** Australian toll tags Google knows: with one named, its prices are the tag prices, as drivers here pay. */
export const AU_TOLL_PASSES = ['AU_ETOLL_TAG', 'AU_EWAY_TAG', 'AU_LINKT'];

export interface GoogleRoutesResponse {
  routes?: GoogleRouteBody[];
}

/** "123s" as seconds; 0 when absent or unreadable. */
export const seconds = (value: string | undefined): number => {
  const parsed = value ? Number.parseFloat(value.replace(/s$/, '')) : Number.NaN;
  return Number.isFinite(parsed) ? Math.round(parsed) : 0;
};

/** Google's instruction on one line: "Turn right onto Aerodrome Dr\nDestination will be on the left" becomes two sentences. */
export const oneLine = (text: string | undefined): string =>
  (text ?? '')
    .split('\n')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (/[.!?]$/.test(part) ? part : `${part}.`))
    .join(' ');

/** The street a step turns onto, when its instruction names one: "Turn right onto Aerodrome Dr." gives "Aerodrome Dr". */
export const streetOf = (instruction: string): string[] => {
  const match = /\b(?:onto|on|toward|towards)\s+([^.,]+?)(?:\.|,|$)/i.exec(instruction);
  return match?.[1] ? [match[1].trim()] : [];
};

/** The computeRoutes request. Stops go in as intermediates; Essentials allows up to 10. */
export function googleRoutesRequest(from: LngLat, to: LngLat, mode: TravelMode, alternates: number, options: RouteOptions = {}, now = Date.now()): Record<string, unknown> {
  const point = (at: LngLat) => ({ location: { latLng: { latitude: at.lat, longitude: at.lng } } });
  const via = (options.via ?? []).slice(0, 10);
  // The way the car is facing, so a route from a moving car does not start with a U-turn.
  const heading = options.heading !== undefined && Number.isFinite(options.heading) ? Math.round(((options.heading % 360) + 360) % 360) : undefined;
  const origin = heading !== undefined ? { location: { ...point(from).location, heading } } : point(from);
  const modifiers = {
    ...(mode === 'drive' && options.tolls === 'avoid' ? { avoidTolls: true } : {}),
    ...(mode === 'drive' && options.tolls !== 'avoid' && options.tollPrices ? { tollPasses: AU_TOLL_PASSES } : {}),
    ...(mode === 'drive' && options.avoidHighways ? { avoidHighways: true } : {}),
  };
  return {
    origin,
    destination: point(to),
    ...(via.length ? { intermediates: via.map(point) } : {}),
    travelMode: TRAVEL_MODE[mode],
    // Live traffic and the closures Google knows (the Advanced tier) make the times the times for leaving now, as Google Maps shows.
    // Leaving now sends no time: Google then uses the moment it gets the request. A "now" stamped here reaches Google a
    // moment later, already in the past, and Google refuses it ("Timestamp must be set to a future time").
    ...(mode === 'drive' ? (options.liveTraffic ? { routingPreference: 'TRAFFIC_AWARE_OPTIMAL', ...(options.departAt && options.departAt.getTime() > now + 60_000 ? { departureTime: options.departAt.toISOString() } : {}) } : { routingPreference: 'TRAFFIC_UNAWARE' }) : {}),
    // Tolls: kept off when asked; otherwise priced (Google's Advanced tier) for a car with an Australian tag.
    ...(Object.keys(modifiers).length ? { routeModifiers: modifiers } : {}),
    ...(mode === 'drive' && options.tolls !== 'avoid' && options.tollPrices ? { extraComputations: ['TOLLS'] } : {}),
    // "Shortest" asks for the alternatives too, and the shortest of them is put first.
    computeAlternativeRoutes: (alternates > 0 || options.preference === 'shortest') && !via.length,
    languageCode: 'en-AU',
    regionCode: 'au',
    units: 'METRIC',
  };
}

/** The response fields asked for: the line, the legs and the steps with their instructions. Nothing billed beyond Essentials. */
export const GOOGLE_ROUTES_FIELDS = [
  'routes.distanceMeters',
  'routes.duration',
  'routes.staticDuration',
  'routes.polyline.encodedPolyline',
  'routes.legs.distanceMeters',
  'routes.legs.duration',
  'routes.legs.steps.distanceMeters',
  'routes.legs.steps.staticDuration',
  'routes.legs.steps.polyline.encodedPolyline',
  'routes.legs.steps.navigationInstruction',
  'routes.travelAdvisory.tollInfo',
].join(',');

/** Google's money as dollars: units plus nanos. Null when it is not in Australian dollars or unreadable. */
export function audOf(money: GoogleMoney | undefined): number | null {
  if (!money || (money.currencyCode && money.currencyCode !== 'AUD')) return null;
  const units = Number(money.units ?? 0);
  const nanos = Number(money.nanos ?? 0);
  if (!Number.isFinite(units) || !Number.isFinite(nanos)) return null;
  return Math.round((units + nanos / 1e9) * 100) / 100;
}

/**
 * The tolls on a priced route: Google's estimate, 'tolled' when it names a toll it could not price, 'none'
 * when it priced the route and found no toll road. Undefined when tolls were not computed, so nothing is claimed.
 */
export function tollOf(body: GoogleRouteBody, priced: boolean): RouteToll | undefined {
  if (!priced) return undefined;
  const info = body.travelAdvisory?.tollInfo;
  if (!info) return { kind: 'none' };
  const aud = (info.estimatedPrice ?? []).map(audOf).filter((value): value is number => value !== null);
  return aud.length ? { kind: 'estimated', aud: Math.round(aud.reduce((sum, value) => sum + value, 0) * 100) / 100 } : { kind: 'tolled' };
}

/** One Google route as the app's route: the steps' lines joined into one, each step knowing its stretch of it. */
export function routeFromGoogle(body: GoogleRouteBody, mode: TravelMode, priced = false): GoogleRoute | null {
  const geometry: Array<[number, number]> = [];
  const steps: RouteStep[] = [];
  const legs: RouteLeg[] = [];
  const legList = body.legs ?? [];
  let travelled = 0;
  legList.forEach((leg, legIndex) => {
    const last = legIndex === legList.length - 1;
    for (const step of leg.steps ?? []) {
      const points = step.polyline?.encodedPolyline ? decodePolyline(step.polyline.encodedPolyline, 5) : [];
      if (!points.length) continue;
      const startIndex = geometry.length === 0 ? 0 : geometry.length - 1;
      geometry.push(...(geometry.length === 0 ? points : points.slice(1)));
      const instruction = oneLine(step.navigationInstruction?.instructions) || 'Continue.';
      steps.push({
        instruction,
        spokenBefore: instruction,
        spokenAlert: instruction,
        spokenAfter: null,
        type: maneuverType(step.navigationInstruction?.maneuver),
        streetNames: streetOf(instruction),
        distanceMetres: Math.round(step.distanceMeters ?? 0),
        durationSeconds: seconds(step.staticDuration),
        startIndex,
        endIndex: geometry.length - 1,
      });
    }
    // Each leg ends at a stop, or at the destination: a step of its own, as the Valhalla routes have.
    const end = Math.max(0, geometry.length - 1);
    steps.push({
      instruction: last ? 'You have arrived at your destination.' : 'Arrive at your stop.',
      spokenBefore: last ? 'You have arrived at your destination.' : 'You have reached your stop.',
      spokenAlert: null,
      spokenAfter: null,
      type: 4,
      streetNames: [],
      distanceMetres: 0,
      durationSeconds: 0,
      startIndex: end,
      endIndex: end,
    });
    const distanceMetres = Math.round(leg.distanceMeters ?? 0);
    travelled += distanceMetres;
    legs.push({ distanceMetres, durationSeconds: seconds(leg.duration), endMetres: travelled });
  });
  // The whole route's line, if the steps had none.
  if (geometry.length < 2 && body.polyline?.encodedPolyline) geometry.splice(0, geometry.length, ...decodePolyline(body.polyline.encodedPolyline, 5));
  if (geometry.length < 2) return null;
  const toll = tollOf(body, priced && mode === 'drive');
  const durationSeconds = seconds(body.duration);
  // Live traffic's share of the time: only when Google gave both times (drivers on live traffic).
  const clear = seconds(body.staticDuration);
  const trafficDelaySeconds = mode === 'drive' && body.duration && body.staticDuration && clear > 0 ? Math.max(0, durationSeconds - clear) : undefined;
  return {
    mode,
    ...(toll ? { toll } : {}),
    ...(trafficDelaySeconds !== undefined ? { trafficDelaySeconds } : {}),
    distanceMetres: Math.round(body.distanceMeters ?? travelled),
    durationSeconds,
    geometry,
    steps,
    ...(legs.length > 1 ? { legs } : {}),
  };
}

/** Google's routes as the app's, shortest first when asked for, at most three. */
export function routesFromGoogle(response: GoogleRoutesResponse, mode: TravelMode, preference: RouteOptions['preference'] = 'fastest', priced = false): GoogleRoute[] {
  const routes = (response.routes ?? []).map((route) => routeFromGoogle(route, mode, priced)).filter((route): route is GoogleRoute => route !== null);
  if (preference === 'shortest') routes.sort((a, b) => a.distanceMetres - b.distanceMetres);
  return routes.slice(0, 3);
}

/** Live traffic adding this much, or a sixth of the clear-road time (and at least two minutes), counts as a jam. */
export const JAM_SECONDS = 300;
export const JAM_SHARE = 0.15;

/** Whether live traffic is holding this route up enough that a local would look for a way round it. */
export function jammed(route: Pick<Route, 'durationSeconds' | 'trafficDelaySeconds'>): boolean {
  const delay = route.trafficDelaySeconds;
  if (delay === undefined) return false;
  const clear = Math.max(1, route.durationSeconds - delay);
  return delay >= JAM_SECONDS || (delay >= 120 && delay >= JAM_SHARE * clear);
}

/** The share (0–1) of the candidate's line that runs within `within` metres of the other line, sampled about every 200 m. */
export function sharedShare(line: Array<[number, number]>, candidate: Array<[number, number]>, within = 40): number {
  if (line.length < 2 || candidate.length < 2) return 0;
  const step = Math.max(1, Math.floor(candidate.length / 60));
  let near = 0;
  let total = 0;
  for (let i = 0; i < candidate.length; i += step) {
    total += 1;
    if (nearestOnLine(line, candidate[i]!).metresFromLine <= within) near += 1;
  }
  return total ? near / total : 0;
}

/**
 * Whether the back-streets route is worth showing next to the others: it takes other roads (no more than 85% of it on any
 * route already shown) and costs at most five minutes, or a tenth of the trip, more than the fastest. Keeping moving on
 * side streets for about the same time is what most drivers choose over sitting in a jam.
 */
export function backStreetsWorth(candidate: Pick<Route, 'durationSeconds' | 'geometry'>, shown: Array<Pick<Route, 'durationSeconds' | 'geometry'>>): boolean {
  if (!shown.length) return false;
  const fastest = Math.min(...shown.map((route) => route.durationSeconds));
  if (candidate.durationSeconds > fastest + Math.max(JAM_SECONDS, 0.1 * fastest)) return false;
  return shown.every((route) => sharedShare(route.geometry, candidate.geometry) < 0.85);
}

export class GoogleRoutesError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * When to ask Google again after it answered "quota exceeded". A per-day quota resets at midnight Pacific Time, so
 * nothing is asked until then; any other quota (per minute) is given a minute.
 */
export function quotaResumesAt(googleMessage: string | undefined, now: number): number {
  if (!/per day/i.test(googleMessage ?? '')) return now + 60_000;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(now));
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
  const sinceMidnight = ((part('hour') % 24) * 3600 + part('minute') * 60 + part('second')) * 1000;
  // A minute past midnight, so the first request is not the one that finds the old day still counting.
  return now + (24 * 3_600_000 - sinceMidnight) + 60_000;
}

export interface GoogleRoutesOptions {
  apiKey: string;
  /** Requests per calendar month (UTC); 0 stops it. */
  monthlyRequests: number;
  fetch: typeof fetch;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
}

export class GoogleRoutes {
  private month = '';
  private requestsThisMonth = 0;
  /** Google is not asked again before this time, after it said the project's quota is used up. */
  private pausedUntil = 0;

  constructor(private readonly options: GoogleRoutesOptions) {}

  usage(): { month: string; requests: number; limit: number } {
    this.rollMonth();
    return { month: this.month, requests: this.requestsThisMonth, limit: this.options.monthlyRequests };
  }

  private rollMonth(): void {
    const month = new Date((this.options.now ?? Date.now)()).toISOString().slice(0, 7);
    if (month !== this.month) {
      this.month = month;
      this.requestsThisMonth = 0;
    }
  }

  /** Routes from A to B (through any stops), or an error saying why Google could not give them. */
  async routes(from: LngLat, to: LngLat, mode: TravelMode, alternates: number, options: RouteOptions = {}): Promise<GoogleRoute[]> {
    this.rollMonth();
    if (this.requestsThisMonth >= this.options.monthlyRequests) throw new GoogleRoutesError(503, 'MonthlyCapReached', 'This month’s allowance for Google directions is used up.');
    // Google said the quota is used up: the other routers answer until it is due to reset, with no call made meanwhile.
    if ((this.options.now ?? Date.now)() < this.pausedUntil) throw new GoogleRoutesError(503, 'QuotaPaused', 'Google directions are paused until the quota resets.');
    const started = (this.options.now ?? Date.now)();
    const elapsed = () => (this.options.now ?? Date.now)() - started;
    let response: Response;
    try {
      response = await this.options.fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': this.options.apiKey.trim(), 'X-Goog-FieldMask': GOOGLE_ROUTES_FIELDS },
        body: JSON.stringify(googleRoutesRequest(from, to, mode, alternates, options, (this.options.now ?? Date.now)())),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      this.options.log?.({ event: 'google-routes', ok: false, code: 'Unreachable', ms: elapsed() });
      throw new GoogleRoutesError(502, 'Unreachable', 'Google directions did not answer.');
    }
    // A call that reached Google is billed whatever it answered.
    this.requestsThisMonth += 1;
    if (!response.ok) {
      // Google's status and reason, safe to log: never the key, never the places asked about.
      let reason: string | undefined;
      let googleStatus: string | undefined;
      let googleMessage: string | undefined;
      try {
        const error = ((await response.json()) as { error?: { status?: string; message?: string; details?: Array<{ reason?: string }> } }).error;
        googleStatus = error?.status;
        reason = error?.details?.find((detail) => typeof detail.reason === 'string')?.reason;
        // Google's own words say which setting refuses (API not enabled, key restricted, billing). Anything that looks like a key is removed.
        googleMessage = typeof error?.message === 'string' ? error.message.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[key]').slice(0, 300) : undefined;
      } catch {
        // No readable reason.
      }
      if (response.status === 429) {
        const now = (this.options.now ?? Date.now)();
        this.pausedUntil = quotaResumesAt(googleMessage, now);
        this.options.log?.({ event: 'google-routes-paused', minutes: Math.round((this.pausedUntil - now) / 60_000), daily: /per day/i.test(googleMessage ?? '') });
      }
      this.options.log?.({ event: 'google-routes', ok: false, status: response.status, googleStatus, reason, googleMessage, ms: elapsed() });
      throw new GoogleRoutesError(response.status, reason ?? googleStatus ?? 'HttpError', `Google directions answered HTTP ${response.status}.`);
    }
    const routes = routesFromGoogle((await response.json()) as GoogleRoutesResponse, mode, options.preference, mode === 'drive' && options.tolls !== 'avoid' && !!options.tollPrices);
    this.options.log?.({ event: 'google-routes', ok: true, mode, routes: routes.length, ms: elapsed() });
    return routes;
  }
}
