import type { FastifyInstance } from 'fastify';
import { paidApiAllowed } from '@moveau/configuration';
import { backStreetsWorth, GoogleRoutesError, jammed, type GoogleRoutes } from '../google-routes';
import { TOMTOM_ATTRIBUTION, TomTomError, type TomTom } from '../tomtom';
import { dedupeIncidents } from '@moveau/traffic';
import { GOOGLE_PLACES_DESCRIPTOR } from '@moveau/provider-adapters';
import { GooglePlacesError, type GooglePlaces } from '../google-places';
import { ApiError, envelope, latSchema, lngSchema, type AppContext } from '../http';
import { CAMERA_NOTICE, camerasAlong, mobileRoadsAlong, type Cameras } from '../cameras';
import { boundsOf, cumulativeAlong, eateriesFromPhoton, EATERY_KINDS, incidentsAlong, placesFromPhoton, type Eatery, ROUTE_PREFERENCES, passesNear, TOLL_CHOICES, type TollChoice, routeFromTrip, routeFromOsrm, osrmUrl, type OsrmResponse, USER_AGENT, valhallaRequest, type Place, type PhotonResponse, type Route, type RoutePreference, type SpeedZone, speedZonesFromTrace, traceRequest, traceChunks, joinZones, withRoundabouts, type RoundaboutOnMap, laneTraceRequest, withTracedLanes, type TravelMode, type ValhallaResponse, type ValhallaTraceResponse } from '../routing';
import { cellOf, type RoadSigns } from '../road-signs';
import { networkCode, placesFromStopFinder, stopFinderParams, TfnswError, type TfnswClient } from '../tfnsw';
import type { SuburbIndex } from '../suburbs';
const GOOGLE_ROUTE_NOTICE = 'Route and directions: Powered by Google. Travel times do not include live traffic; incidents are live.';
const GOOGLE_TRAFFIC_NOTICE = 'Route and directions: Powered by Google, with live traffic and known closures for leaving now; NSW incidents are live.';
const GOOGLE_REFUSED_MESSAGE = "Google Maps refused directions for MoveAU: the Routes API is not allowed on the app's Google key, and the backup router is down. Directions work again once the Routes API is enabled for the key in Google Cloud.";
/** A route within this many metres of a closure the app asked to avoid still goes through it. */
const CLOSURE_METRES = 75;
const TOLL_NOTICE = "Tolls: Google's estimate for a car with an Australian toll tag; the operator's charge can differ by time, vehicle and tag.";
const TOMTOM_ROUTE_NOTICE = `Route and directions with live traffic: ${TOMTOM_ATTRIBUTION}. Times are for leaving now; incidents are live.`;
const OSRM_NOTICE = 'Route and directions: © OpenStreetMap contributors, routed by OSRM (backup router). Travel times do not include live traffic; incidents are live.';
const ROUTE_NOTICE = 'Route and directions: © OpenStreetMap contributors, routed by Valhalla. Travel times do not include live traffic; incidents are live.';
const AVOID_LIMIT = 20;
const DIRECTIONS_PURPOSES = ['plan', 'reroute', 'recheck'] as const;
type DirectionsPurpose = (typeof DIRECTIONS_PURPOSES)[number];
/** The most stops a route can make between its start and its destination. */
export const STOP_LIMIT = 8;
const PLACES_NOTICE = 'Places: Transport for NSW, © OpenStreetMap contributors (Photon), and the Australian Postcodes table (matthewproctor.com).';
const GOOGLE_PLACES_NOTICE = 'Places: Powered by Google, Transport for NSW, © OpenStreetMap contributors (Photon), and the Australian Postcodes table (matthewproctor.com).';
/** Said when the answer went back before every source had answered: the app asks once more a moment later. The same text as apps/web/src/places.ts. */
export const PLACES_PARTIAL_NOTICE = 'More places are still loading.';
/** Google is asked once the words are long enough to name a business; two letters would spend the allowance on nothing. */
const GOOGLE_MIN_CHARS = 3;
const EATERIES_NOTICE = 'Places to eat: © OpenStreetMap contributors (Photon). No ratings or prices.';
const GOOGLE_EATERIES_NOTICE = 'Places to eat: Powered by Google. Ratings are Google\'s, when it gives one; no prices are shown.';
const GOOGLE_PLACES_SKU = 'google-places-text-search-pro';
const utcDate = (now: number) => new Date(now).toISOString().slice(0, 10);
/** How long place search waits for the outside services before answering with what it has (suburbs answer at once). */
const PLACES_BUDGET_MS = 2_500;
/** How long the free OpenStreetMap search is left alone after it fails to connect. */
const PHOTON_PAUSE_MS = 10 * 60_000;
const PHOTON_FAILURES = 3;
const TOMTOM_PLACES_NOTICE = `Places: ${TOMTOM_ATTRIBUTION}. No ratings or prices.`;
/** How long a finished route waits for TomTom's incidents; NSW's own incidents come from the server's store at once. */
const INCIDENTS_BUDGET_MS = 2_500;
const sleep = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms));

const point = { type: 'object', required: ['lng', 'lat'], additionalProperties: false, properties: { lng: lngSchema, lat: latSchema } } as const;

class TtlCache<T> {
  private entries = new Map<string, { value: T; expires: number }>();
  constructor(
    private readonly ttlMs: number,
    private readonly max: number,
  ) {}
  get(key: string, now: number): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expires < now) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }
  set(key: string, value: T, now: number): void {
    if (this.entries.size >= this.max) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { value, expires: now + this.ttlMs });
  }
}

export interface DirectionsDeps {
  fetch: typeof fetch;
  /** Google Places restaurant search; null when its key is not set. The gate on each request decides whether it is used. */
  googlePlaces?: GooglePlaces | null;
  /** Transport for NSW place finder; null when no key is set. */
  tfnsw?: TfnswClient | null;
  /** Speed and red-light camera lists; null when not loaded on this server. */
  cameras?: Cameras | null;
  /** Every Australian suburb with its postcode, for instant suburb search; null when not loaded. */
  suburbs?: SuburbIndex | null;
  /** Google's directions; null when no key is set. The gate on each request decides whether it is used. */
  googleRoutes?: GoogleRoutes | null;
  /** TomTom live-traffic routing (drivers) and incidents; null when off. Free, within its own daily cap. */
  tomtom?: TomTom | null;
  /** The mapped road signs, for the roundabouts a driving route goes through; null when off. */
  roadSigns?: RoadSigns | null;
}

/** Adds the postcode to a TfNSW place when the suburb table knows it: "Rouse Hill, NSW" becomes "Rouse Hill NSW 2155"; a suburb's "NSW" becomes "NSW 2762". */
export function withPostcode(place: Place, suburbs: SuburbIndex | null | undefined): Place {
  if (!suburbs) return place;
  if (place.kind === 'suburb' && place.address === 'NSW') {
    const found = suburbs.find(place.name, 'NSW', place.location);
    return found ? { ...place, address: `NSW ${found.postcode}` } : place;
  }
  const match = /^(.*?)(?: \((ACT)\))?, NSW$/.exec(place.address);
  if (!match) return place;
  // TfNSW writes Canberra's suburbs as "Nicholls (ACT)".
  const state = match[2] ?? 'NSW';
  const found = suburbs.find(match[1]!, state, place.location);
  return { ...place, address: found ? `${match[1]} ${state} ${found.postcode}` : `${match[1]} ${state}` };
}

/** Merges two result lists, the first one's places first, skipping a later place with the same name within 300 m (a suburb of the same name within 10 km: each source puts its centre somewhere else). */
export function mergePlaces(first: Place[], second: Place[], limit = 10): Place[] {
  const merged = [...first];
  for (const place of second) {
    const duplicate = merged.some((other) => {
      if (other.name.toLowerCase() !== place.name.toLowerCase()) return false;
      const suburbs = Number(other.kind === 'suburb') + Number(place.kind === 'suburb');
      if (suburbs === 1) return false; // a street named after its suburb is its own result
      const reach = suburbs === 2 ? 0.1 : 0.003;
      return Math.abs(other.location.lat - place.location.lat) < reach && Math.abs(other.location.lng - place.location.lng) < reach;
    });
    if (!duplicate) merged.push(place);
  }
  return merged.slice(0, limit);
}

/**
 * Google's places first, then the others that Google didn't already give.
 * When Google and Transport for NSW name the same station or stop, Google's
 * entry is kept with TfNSW's stop id and modes, so a trip to it is still
 * planned to the stop itself and it keeps its train, bus or ferry icon.
 */
export function googleFirst(google: Place[], others: Place[], limit = 16): Place[] {
  const merged = google.map((place) => ({ ...place }));
  const rest: Place[] = [];
  for (const place of others) {
    const same = merged.find((other) => sameSpot(other, place));
    if (same) {
      if (place.stopId && !same.stopId) {
        same.stopId = place.stopId;
        same.kind = place.kind;
        if (place.modes) same.modes = place.modes;
      }
    } else rest.push(place);
  }
  return mergePlaces(merged, rest, limit);
}

/** The same place from two sources: the same name (one may add "Station"), within about 300 m; suburbs within about 10 km. */
function sameSpot(a: Place, b: Place): boolean {
  const name = (place: Place) => plainText(place.name).replace(/\b(station|stn|railway|metro)\b/g, '').replace(/\s+/g, ' ').trim();
  if (name(a) !== name(b)) return false;
  const suburbs = Number(a.kind === 'suburb') + Number(b.kind === 'suburb');
  if (suburbs === 1) return false;
  const reach = suburbs === 2 ? 0.1 : 0.003;
  return Math.abs(a.location.lat - b.location.lat) < reach && Math.abs(a.location.lng - b.location.lng) < reach;
}

/**
 * Places within reach of the traveller first (about 60 km, so a Sydney search finds
 * Wynyard Station before Wynyard in Tasmania), each group in its source order:
 * exact matches and better-known places keep their place within a group.
 */
/** Letters and digits only, lower case, so "Koala Living" and "koala-living" match. */
const plainText = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * How well a place answers what was typed: 3 the whole name, 2 the name
 * begins with it, 1 every typed word starts a word of the name or address
 * ("koala living marsden park" finds the Marsden Park store), 0 otherwise. A
 * business named for the words typed therefore outranks a suburb or street
 * that only sounds like them (Kogarah), whichever source found it.
 */
export function matchScore(place: Pick<Place, 'name' | 'address'>, q: string): number {
  const typed = plainText(q);
  const name = plainText(place.name);
  if (!typed || !name) return 0;
  if (name === typed) return 3;
  if (name.startsWith(typed)) return 2;
  const words = typed.split(' ');
  const own = `${name} ${plainText(place.address ?? '')}`.split(' ');
  if (words.every((word) => own.some((part) => part.startsWith(word)))) return 1;
  return 0;
}

/**
 * The places that answer what was typed first, nearest the traveller first
 * when a position is known (the Auburn store before the Casula one from
 * Parramatta), otherwise in the order they came; then the rest in their order.
 */
export function bestMatchFirst(places: Place[], q: string, near: { lng: number; lat: number } | null = null): Place[] {
  const cosLat = near ? Math.cos((near.lat * Math.PI) / 180) : 1;
  const km = (place: Place) => (near ? Math.hypot((place.location.lat - near.lat) * 111, (place.location.lng - near.lng) * 111 * cosLat) : 0);
  return places
    // A place named for the words typed (band 2) comes before one that only has them in its address (band 1): "Town Hall" the station before cafes on Town Hall Rd.
    .map((place, index) => ({ place, index, band: Math.min(2, matchScore(place, q)), km: km(place) }))
    .sort((a, b) => b.band - a.band || (a.band > 0 && near ? a.km - b.km : 0) || a.index - b.index)
    .map(({ place }) => place);
}

/**
 * What to ask the stations-and-stops finder: the words typed without "station",
 * "stn", "train" or "railway", which every station has and none is named by, so
 * "Schofield station" is looked up as "Schofield" and finds Schofields Station.
 * The words stay when nothing else was typed.
 */
export function stopWords(q: string): string {
  // Only at the end of what was typed: "Station St" is a street and keeps its name.
  const rest = q.replace(/\s+(?:(?:train|railway|rail)\s+)?(?:station|stn)\s*$/i, '').trim();
  return rest.length >= 2 ? rest : q;
}

/**
 * The first `limit` places of a ranked list, with room kept for the stations
 * and stops named for the words typed: when one would fall below the cut, it
 * takes the place of the last result that is not one (two at most).
 */
export function topPlaces(ranked: Place[], q: string, limit = 12): Place[] {
  const top = ranked.slice(0, limit);
  const isStop = (place: Place) => Boolean(place.stopId) || place.kind === 'station';
  const missed = ranked.slice(limit).filter((place) => isStop(place) && matchScore(place, q) > 0).slice(0, 2);
  for (const station of missed) {
    let at = -1;
    for (let i = top.length - 1; i >= 0; i--) {
      if (!isStop(top[i]!)) {
        at = i;
        break;
      }
    }
    if (at < 0) break;
    top.splice(at, 1);
    top.push(station);
  }
  return top;
}

export function nearFirst(places: Place[], near: { lng: number; lat: number } | null, reachKm = 60): Place[] {
  if (!near) return places;
  const cosLat = Math.cos((near.lat * Math.PI) / 180);
  const km = (place: Place) => Math.hypot((place.location.lat - near.lat) * 111, (place.location.lng - near.lng) * 111 * cosLat);
  const close = places.filter((place) => km(place) <= reachKm);
  const far = places.filter((place) => km(place) > reachKm);
  return [...close, ...far];
}

async function getJson<T>(deps: DirectionsDeps, url: string, what: string, timeoutMs = 15_000, post?: unknown): Promise<{ status: number; body: T }> {
  let response: Response;
  try {
    response = await deps.fetch(url, {
      ...(post !== undefined ? { method: 'POST', body: JSON.stringify(post) } : {}),
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(post !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const timedOut = (error as Error).name === 'TimeoutError';
    throw Object.assign(new ApiError(502, 'UPSTREAM_UNREACHABLE', `The ${what} service did not answer (${timedOut ? 'timed out' : 'no connection'}).`), { networkCode: timedOut ? 'timeout' : networkCode(error) });
  }
  let body: T;
  try {
    body = (await response.json()) as T;
  } catch {
    throw new ApiError(502, 'UPSTREAM_BAD_RESPONSE', `The ${what} service sent an answer MoveAU could not read (HTTP ${response.status}).`);
  }
  return { status: response.status, body };
}

export function directionsRoutes(app: FastifyInstance, context: AppContext, deps: DirectionsDeps): void {
  const routeCache = new TtlCache<Array<Omit<Route, 'incidents' | 'cameras' | 'cameraRoads'>>>(60_000, 200);
  /** Which router gave each cached route, so the credit shown is the right one. */
  const routeSource = new TtlCache<'google' | 'tomtom' | 'osm' | 'osrm'>(60_000, 200);
  const SPEED_LIMIT_NOTICE = 'Speed limits: © OpenStreetMap contributors (maxspeed tags, read through Valhalla). A road without one shows no limit; always obey the signs on the road.';
  /**
   * The speed limits along a driving route, read in short stretches at once (one trace of a whole long route took
   * longer than the route was worth waiting for, and gave nothing). Stretches that could not be read leave gaps; the
   * route stands without them. Never an error.
   */
  const speedZones = async (geometry: Array<[number, number]>, routeMetres: number, timeoutMs: number): Promise<{ zones: SpeedZone[]; chunks: number; failed: number; ms: number }> => {
    const started = Date.now();
    const along = cumulativeAlong(geometry);
    const chunks = traceChunks(geometry, along);
    let failed = 0;
    const parts = await Promise.all(
      chunks.map(async (chunk) => {
        try {
          const { body } = await getJson<ValhallaTraceResponse>(deps, `${context.config.VALHALLA_URL.replace(/\/$/, '')}/trace_attributes`, 'speed limit', timeoutMs, traceRequest(chunk.geometry));
          return { startMetres: chunk.startMetres, zones: speedZonesFromTrace(body, chunk.lengthMetres) };
        } catch {
          failed += 1;
          return null;
        }
      }),
    );
    const zones = joinZones(parts.filter((part): part is { startMetres: number; zones: SpeedZone[] } => part !== null));
    // The whole line stretched to the route's own length, as one trace would have been.
    const traced = along[along.length - 1] ?? 0;
    const stretch = traced > 0 && routeMetres > 0 ? routeMetres / traced : 1;
    return { zones: stretch === 1 ? zones : zones.map((zone) => ({ ...zone, startMetres: Math.round(zone.startMetres * stretch), endMetres: Math.round(zone.endMetres * stretch) })), chunks: chunks.length, failed, ms: Date.now() - started };
  };
  /** The mapped roundabouts (with their exits) in the squares a route's line runs through, from what the server already holds. */
  const roundaboutsAlong = (geometry: Array<[number, number]>): RoundaboutOnMap[] => {
    if (!deps.roadSigns) return [];
    const seen = new Set<string>();
    const out: RoundaboutOnMap[] = [];
    for (const [lng, lat] of geometry) {
      const cell = cellOf(lng, lat);
      const key = `${cell.x},${cell.y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const sign of deps.roadSigns.cellNow(cell.x, cell.y) ?? []) {
        if (sign.kind === 'roundabout' && sign.exits?.length) out.push({ lng: sign.lng, lat: sign.lat, radius: sign.radius ?? 0, exits: sign.exits });
      }
    }
    return out;
  };
  /** The lanes along a driving route another router gave; the steps come back unchanged when Valhalla could not say. Never an error. */
  const lanesOnto = async <T extends { steps: Route['steps']; geometry: Array<[number, number]> }>(trip: T): Promise<T> => {
    try {
      const { body } = await getJson<ValhallaResponse>(deps, `${context.config.VALHALLA_URL.replace(/\/$/, '')}/trace_route`, 'lane', 4_000, laneTraceRequest(trip.geometry));
      return { ...trip, steps: withTracedLanes(trip.steps, trip.geometry, body) };
    } catch {
      return trip;
    }
  };
  const placeCache = new TtlCache<ReturnType<typeof placesFromPhoton>>(10 * 60_000, 500);
  // An answer with a source missing (it failed or timed out) is kept only briefly, and always says so: the station it lacks must not stay lost for ten minutes.
  const partialCache = new TtlCache<ReturnType<typeof placesFromPhoton>>(45_000, 200);
  // The same words asked again while the sources are still answering share the one question.
  const placesInFlight = new Map<string, { outcomes: Array<Promise<{ value: Place[] | null; complete: boolean; error: Error | null }>>; settled: Promise<{ places: Place[]; complete: boolean } | null> }>();
  // The free OpenStreetMap search (Photon) is left alone for ten minutes after it fails to connect three times in a
  // row, so a server it refuses does not cost every search a failed call. One blip does not pause it.
  let photonDownUntil = 0;
  let photonFailures = 0;
  const photon = async (params: URLSearchParams, what: string, timeoutMs: number): Promise<PhotonResponse> => {
    if (context.now() < photonDownUntil) throw new ApiError(502, 'UPSTREAM_PAUSED', 'The place search service is not answering.');
    try {
      const { status, body } = await getJson<PhotonResponse>(deps, `${context.config.GEOCODER_URL.replace(/\/$/, '')}/api/?${params}`, what, timeoutMs);
      photonFailures = 0;
      if (status !== 200) throw new ApiError(502, 'UPSTREAM_ERROR', `The place search service could not answer (HTTP ${status}).`);
      return body;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'UPSTREAM_UNREACHABLE' && (photonFailures += 1) >= PHOTON_FAILURES) {
        photonFailures = 0;
        photonDownUntil = context.now() + PHOTON_PAUSE_MS;
      }
      throw error;
    }
  };
  /** TomTom's search, the backup when Google and OpenStreetMap cannot answer; null when it is not set up. */
  const backup = deps.tomtom?.searches ? deps.tomtom : null;
  const eateryCache = new TtlCache<ReturnType<typeof eateriesFromPhoton>>(10 * 60_000, 500);
  // A day, because each Google answer costs: the same name typed again that day is free.
  const googleCache = new TtlCache<Eatery[]>(24 * 60 * 60_000, 2000);

  app.get<{ Querystring: { q: string; lng?: number; lat?: number } }>(
    '/food/search',
    {
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: {
        tags: ['directions'],
        summary: 'Find a restaurant, cafe or other place to eat by name, anywhere in Australia (OpenStreetMap via Photon)',
        querystring: {
          type: 'object',
          required: ['q'],
          properties: { q: { type: 'string', minLength: 2, maxLength: 120 }, lng: lngSchema, lat: latSchema },
        },
      },
    },
    async (request) => {
      const q = request.query.q.trim();
      if (q.length < 2) return envelope(context, [], [EATERIES_NOTICE]);
      // Nearby ones rank first when the phone says where it is; the position is rounded to about 1 km before it leaves the server.
      const near = request.query.lng !== undefined && request.query.lat !== undefined ? { lng: Number(request.query.lng.toFixed(2)), lat: Number(request.query.lat.toFixed(2)) } : null;
      const key = `${q.toLowerCase()}|${near ? `${near.lng},${near.lat}` : ''}`;
      // Google Places knows practically every restaurant; it runs only when switched on, keyed, paid for and within its monthly cap.
      const google = deps.googlePlaces && paidApiAllowed(context.config, context.config.ENABLE_GOOGLE_PLACES).allowed ? deps.googlePlaces : null;
      // Counting a request must never cost the traveller the answer: a failure to count is logged and the search goes on.
      const counted = (ok: boolean) =>
        context.store.recordUsage(GOOGLE_PLACES_DESCRIPTOR.id, GOOGLE_PLACES_SKU, utcDate(context.now()), ok).catch((error: Error) => {
          request.log.error({ event: 'restaurant-search-usage-not-recorded', message: error.message });
        });
      if (google) {
        const hit = googleCache.get(key, context.now());
        if (hit) return envelope(context, hit, [GOOGLE_EATERIES_NOTICE]);
        try {
          const found = await google.search(q, near);
          await counted(true);
          googleCache.set(key, found, context.now());
          return envelope(context, found, [GOOGLE_EATERIES_NOTICE]);
        } catch (error) {
          // Over the cap, or Google down: OpenStreetMap answers instead, and the log says why (never the words typed).
          const failure = error instanceof GooglePlacesError ? error.code : 'Unknown';
          if (failure !== 'MonthlyCapReached') await counted(false);
          request.log.warn({ event: 'restaurant-search-google-failed', failure });
        }
      }
      let eateries = eateryCache.get(key, context.now());
      if (!eateries) {
        // Only places to eat, over the whole of Australia: Photon takes each osm_tag as one more kind to allow.
        const params = new URLSearchParams({ q, limit: '12', lang: 'en', bbox: '112,-44.5,154.5,-9' });
        for (const kind of Object.keys(EATERY_KINDS)) params.append('osm_tag', `amenity:${kind}`);
        if (near) {
          params.set('lon', String(near.lng));
          params.set('lat', String(near.lat));
        }
        try {
          eateries = eateriesFromPhoton(await photon(params, 'restaurant search', 8_000));
        } catch (error) {
          // OpenStreetMap could not answer either: TomTom's search stands in, within its free allowance.
          if (!backup) throw error;
          request.log.warn({ event: 'restaurant-search-osm-failed', failure: error instanceof ApiError ? error.code : 'Unknown' });
          try {
            const found = (await backup.search(q, near, true)).map((place): Eatery => ({ id: place.id, name: place.name, address: place.address, location: place.location, kind: place.kind }));
            return envelope(context, found, [TOMTOM_PLACES_NOTICE]);
          } catch (failure) {
            request.log.warn({ event: 'restaurant-search-tomtom-failed', failure: failure instanceof TomTomError ? failure.code : 'Unknown' });
            throw error;
          }
        }
        eateryCache.set(key, eateries, context.now());
      }
      return envelope(context, eateries, [EATERIES_NOTICE]);
    },
  );

  app.post<{ Body: { from: { lng: number; lat: number }; to: { lng: number; lat: number }; via?: Array<{ lng: number; lat: number }>; mode?: TravelMode; alternatives?: boolean; preference?: RoutePreference; tolls?: TollChoice; avoid?: Array<{ lng: number; lat: number }>; fresh?: boolean; heading?: number; purpose?: DirectionsPurpose } }>(
    '/directions',
    {
      config: { rateLimit: { max: 40, timeWindow: '1 minute' } },
      schema: {
        tags: ['directions'],
        summary: 'Route and turn-by-turn directions, with live incidents on the way',
        body: {
          type: 'object',
          required: ['from', 'to'],
          additionalProperties: false,
          properties: {
            from: point,
            to: point,
            via: { type: 'array', maxItems: STOP_LIMIT, items: point, description: 'Stops to make on the way, in order. A route through stops has no alternatives.' },
            mode: { type: 'string', enum: ['drive', 'walk', 'cycle'], default: 'drive' },
            alternatives: { type: 'boolean', default: true },
            preference: { type: 'string', enum: ROUTE_PREFERENCES, default: 'fastest', description: "'fastest' by the router's estimate (no live traffic), or 'shortest' by distance." },
            tolls: { type: 'string', enum: TOLL_CHOICES, default: 'allow', description: "'allow' uses toll roads when quicker (each route then carries Google's toll estimate), 'avoid' keeps off them. Drivers only." },
            avoid: { type: 'array', maxItems: AVOID_LIMIT, items: point, description: 'Points to route away from, such as live road closures ahead.' },
            fresh: { type: 'boolean', default: false, description: 'Refresh: ask the router again rather than reuse an answer from the last minute.' },
            heading: { type: 'number', minimum: 0, maximum: 360, description: 'The way the traveller is moving, degrees clockwise from north: the route starts that way, with no U-turn to begin.' },
            purpose: { type: 'string', enum: DIRECTIONS_PURPOSES, description: "Why the app asked: 'plan' (choosing a route), 'reroute' (left the route) or 'recheck' (looking for a better one while driving). Logged as a count only." },
          },
        },
      },
    },
    async (request) => {
      if (!context.config.ENABLE_ROUTING) throw new ApiError(503, 'NOT_AVAILABLE', 'Directions are switched off on this server.');
      const { from, to } = request.body;
      const mode = request.body.mode ?? 'drive';
      const via = request.body.via ?? [];
      const alternates = request.body.alternatives === false || mode !== 'drive' || via.length ? 0 : 2;
      const preference: RoutePreference = request.body.preference ?? 'fastest';
      const tolls: TollChoice = request.body.tolls ?? 'allow';
      const tollPrices = mode === 'drive' && tolls === 'allow' && context.config.ENABLE_GOOGLE_TOLLS;
      const liveTraffic = mode === 'drive' && context.config.ENABLE_GOOGLE_TRAFFIC;
      const avoid = (request.body.avoid ?? []).slice(0, AVOID_LIMIT);
      const purpose: DirectionsPurpose = request.body.purpose ?? 'plan';
      // The way a moving car faces, so its route does not start with a U-turn (drivers only).
      const heading = mode === 'drive' && request.body.heading !== undefined ? request.body.heading % 360 : undefined;
      const now = context.now();
      // Rounded to about a metre, so repeated requests while navigating reuse the answer.
      const key = [from.lng, from.lat, to.lng, to.lat, ...avoid.flatMap((p) => [p.lng, p.lat])].map((value) => value.toFixed(5)).join(',') + `|via:${via.map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';')}|${mode}|${alternates}|${preference}|${tolls}|${liveTraffic ? 'live' : 'static'}`;
      let routes = request.body.fresh ? undefined : routeCache.get(key, now);
      const cached = !!routes;
      let backStreets = false;
      let source: 'google' | 'tomtom' | 'osm' | 'osrm' = routeSource.get(key, now) ?? 'osm';
      if (!routes) {
        let trips: Array<Omit<Route, 'incidents' | 'cameras' | 'cameraRoads' | 'speedZones'>> | null = null;
        let googleRefused: string | null = null;
        // Google's directions first, when switched on, keyed, paid for and within the month's allowance.
        const google = deps.googleRoutes && paidApiAllowed(context.config, context.config.ENABLE_GOOGLE_ROUTES).allowed ? deps.googleRoutes : null;
        if (google) {
          try {
            const found = await google.routes(from, to, mode, alternates, { preference, avoid, via, tolls, tollPrices, liveTraffic, ...(heading !== undefined ? { heading } : {}) });
            // Google cannot be told to keep away from a point, so a route that still runs through a closure the app
            // reported is dropped; when every Google route does, the free router, which can, answers instead.
            const clear = avoid.length ? found.filter((route) => !passesNear(route.geometry, avoid, CLOSURE_METRES)) : found;
            if (clear.length) {
              trips = clear;
              source = 'google';
              // The main roads are jammed: one more ask, keeping off motorways, the way a local would go round it. Only
              // when choosing between routes (not a reroute), with live traffic, and kept only when it costs little time.
              const fastest = clear.reduce((best, item) => (item.durationSeconds < best.durationSeconds ? item : best), clear[0]!);
              if (liveTraffic && alternates > 0 && !via.length && jammed(fastest)) {
                try {
                  const round = await google.routes(from, to, mode, 0, { preference: 'fastest', avoid, tolls, tollPrices, liveTraffic, avoidHighways: true, ...(heading !== undefined ? { heading } : {}) });
                  const side = round.find((item) => !(avoid.length && passesNear(item.geometry, avoid, CLOSURE_METRES)));
                  if (side && backStreetsWorth(side, clear)) {
                    trips = [...clear, { ...side, backStreets: true }];
                    backStreets = true;
                  }
                } catch (error) {
                  request.log.warn({ event: 'directions-backstreets-failed', code: error instanceof GoogleRoutesError ? error.code : 'Error' });
                }
              }
            } else if (found.length) {
              request.log.info({ event: 'directions-google-through-closure', routes: found.length });
            }
          } catch (error) {
            if (error instanceof GoogleRoutesError && (error.status === 401 || error.status === 403)) googleRefused = error.code;
            // The places asked about are never logged; only why Google could not answer.
            request.log.warn({ event: 'directions-google-failed', code: error instanceof GoogleRoutesError ? error.code : 'Error', status: error instanceof GoogleRoutesError ? error.status : null });
          }
        }
        // TomTom for drivers when Google is off or could not answer: live traffic in the times, and the slow stretches marked.
        if (!trips && mode === 'drive' && deps.tomtom) {
          try {
            const found = await deps.tomtom.routes(from, to, alternates, { preference, avoid, via, tolls, ...(heading !== undefined ? { heading } : {}) });
            // TomTom keeps out of the boxes around each closure; a route that still passes one is dropped all the same.
            const clear = avoid.length ? found.filter((route) => !passesNear(route.geometry, avoid, CLOSURE_METRES)) : found;
            if (clear.length) {
              trips = clear;
              source = 'tomtom';
            }
          } catch (error) {
            // Why only, never where.
            request.log.warn({ event: 'directions-tomtom-failed', code: error instanceof TomTomError ? error.code : 'Error', status: error instanceof TomTomError ? error.status : null });
          }
        }
        if (!trips) {
          // The free OpenStreetMap router, when Google and TomTom are off or could not answer.
          source = 'osm';
          const url = `${context.config.VALHALLA_URL.replace(/\/$/, '')}/route?json=${encodeURIComponent(JSON.stringify(valhallaRequest(from, to, mode, alternates, { preference, avoid, via, tolls })))}`;
          let failure: ApiError | null = null;
          try {
            const { status, body } = await getJson<ValhallaResponse>(deps, url, 'routing');
            if (body.trip) trips = [body.trip, ...(body.alternates ?? []).map((alternate) => alternate.trip)].map((trip) => routeFromTrip(trip, mode));
            // Valhalla answers 400 with an error code when it cannot route between the points (e.g. no road nearby).
            else if (status === 400) throw new ApiError(422, 'NO_ROUTE', `No ${mode === 'drive' ? 'driving' : mode === 'walk' ? 'walking' : 'cycling'} route was found between these places.`);
            else failure = new ApiError(502, 'UPSTREAM_ERROR', `The routing service could not answer (HTTP ${status}).`);
          } catch (error) {
            if (error instanceof ApiError && error.code === 'NO_ROUTE') throw error;
            failure = error instanceof ApiError ? error : new ApiError(502, 'UPSTREAM_ERROR', 'The routing service could not answer.');
          }
          if (!trips) {
            // Only why, never where: the places asked about are not logged.
            request.log.warn({ event: 'directions-valhalla-failed', code: failure?.code ?? null, message: failure?.message ?? null });
            // A second free router, OSRM (FOSSGIS's, then the OSRM project's), before giving up.
            for (const base of context.config.OSRM_URLS.split(',').map((item) => item.trim()).filter(Boolean)) {
              const osrm = osrmUrl(base, mode, [from, ...via, to], alternates > 0);
              if (!osrm) continue;
              try {
                const { body } = await getJson<OsrmResponse>(deps, `${osrm}${mode === 'drive' && tolls === 'avoid' ? '&exclude=toll' : ''}`, 'routing', 12_000);
                const found = (body.routes ?? []).map((route) => routeFromOsrm(route, mode));
                const clear = avoid.length ? found.filter((route) => !passesNear(route.geometry, avoid, CLOSURE_METRES)) : found;
                if (clear.length) {
                  trips = clear.slice(0, alternates + 1);
                  source = 'osrm';
                  request.log.info({ event: 'directions-osrm', server: new URL(base).hostname, routes: trips.length });
                  break;
                }
                if (body.code === 'NoRoute') throw new ApiError(422, 'NO_ROUTE', `No ${mode === 'drive' ? 'driving' : mode === 'walk' ? 'walking' : 'cycling'} route was found between these places.`);
              } catch (error) {
                if (error instanceof ApiError && error.code === 'NO_ROUTE') throw error;
                request.log.warn({ event: 'directions-osrm-failed', server: new URL(base).hostname, code: error instanceof ApiError ? error.code : 'Error' });
              }
            }
          }
          if (!trips) {
            // Every router refused: say plainly that it is Google's key setting, so the app can tell the traveller and stop retrying fast.
            if (googleRefused) throw new ApiError(503, 'GOOGLE_ROUTES_REFUSED', GOOGLE_REFUSED_MESSAGE);
            throw failure ?? new ApiError(502, 'UPSTREAM_ERROR', 'The routing service could not answer.');
          }
        }
        // Drivers get the legal speed limit along the way, read in parallel for every route.
        // Lanes come with Valhalla's own routes; another router's route has its line matched back to the roads for them.
        const tracedLanes = mode === 'drive' && source !== 'osm';
        const found = trips;
        const [limits, laned] = await Promise.all([
          mode === 'drive' ? Promise.all(found.map((trip) => speedZones(trip.geometry, trip.distanceMetres, 5_000))) : Promise.resolve([]),
          tracedLanes ? Promise.all(found.map((trip) => lanesOnto(trip))) : Promise.resolve(found),
        ]);
        if (mode === 'drive') {
          request.log.info({ event: 'directions-lanes', source, steps: laned.reduce((sum, trip) => sum + trip.steps.filter((step) => step.lanes).length, 0) });
          request.log.info({ event: 'directions-speed-limits', source, routes: limits.length, zones: limits.reduce((sum, item) => sum + item.zones.length, 0), chunks: limits.reduce((sum, item) => sum + item.chunks, 0), failed: limits.reduce((sum, item) => sum + item.failed, 0), ms: Math.max(0, ...limits.map((item) => item.ms)) });
        }
        // Roundabouts said properly, from the mapped ones: "At the roundabout, take the second exit", also where the router only said "turn left" or nothing.
        const rounded = mode === 'drive' ? laned.map((trip) => withRoundabouts(trip, roundaboutsAlong(trip.geometry))) : laned;
        if (mode === 'drive') {
          const said = rounded.reduce((sum, trip, index) => sum + trip.steps.filter((step) => step.type === 26).length - laned[index]!.steps.filter((step) => step.type === 26).length, 0);
          if (said > 0) request.log.info({ event: 'directions-roundabouts', source, added: said });
        }
        routes = rounded.map((trip, index) => ({ ...trip, speedZones: limits[index]?.zones ?? [] }));
        routeCache.set(key, routes, now);
        routeSource.set(key, source, now);
      } else backStreets = routes.some((item) => item.backStreets);
      // What was asked and how it was answered, for following a trip in the logs: never where from or to.
      const delays = routes.map((item) => item.trafficDelaySeconds).filter((value): value is number => value !== undefined);
      request.log.info({ event: 'directions', purpose, mode, source, routes: routes.length, cached, backStreets, ...(delays.length ? { trafficDelayMin: Math.round(Math.min(...delays) / 60) } : {}) });
      // Incidents are read fresh for every request: they are the live part.
      const all = routes.flatMap((route) => route.geometry);
      const box = boundsOf(all, 0.01);
      // TomTom's incidents too, for drivers in any state (cached per box, and only for boxes TomTom accepts); NSW's wording wins.
      // Neither read may cost the traveller the route: a failed or slow one leaves the incidents unchecked, and the answer says so.
      let incidentsChecked = true;
      const unchecked = <T,>(fallback: T) => () => {
        incidentsChecked = false;
        return fallback;
      };
      const [stored, extra] = await Promise.all([
        context.store.incidents({ bbox: box }).catch(unchecked([] as Awaited<ReturnType<typeof context.store.incidents>>)),
        mode === 'drive' && deps.tomtom
          ? Promise.race([deps.tomtom.incidents([box.west, box.south, box.east, box.north]).catch(() => []), sleep(INCIDENTS_BUDGET_MS).then(() => [])])
          : Promise.resolve([]),
      ]);
      const incidents = extra.length ? dedupeIncidents([...stored, ...extra]) : stored;
      // Cameras matter to drivers only; the lists are NSW's, so other states' routes simply have none.
      const cameras = mode === 'drive' ? (deps.cameras?.cameras() ?? []) : [];
      const mobileRoads = mode === 'drive' ? (deps.cameras?.mobileRoads() ?? []) : [];
      const full: Route[] = routes.map((route) => ({
        ...route,
        incidents: incidentsAlong(route.geometry, incidents, mode === 'drive' ? 150 : 60),
        incidentsChecked,
        cameras: camerasAlong(route.geometry, cameras),
        cameraRoads: mobileRoadsAlong(route.steps, cumulativeAlong(route.geometry), mobileRoads),
      }));
      const routeNotice = source === 'google' ? (liveTraffic ? GOOGLE_TRAFFIC_NOTICE : GOOGLE_ROUTE_NOTICE) : source === 'tomtom' ? TOMTOM_ROUTE_NOTICE : source === 'osrm' ? OSRM_NOTICE : ROUTE_NOTICE;
      const notices = [routeNotice, ...(source === 'google' && tollPrices ? [TOLL_NOTICE] : []), ...(mode === 'drive' && deps.cameras ? [CAMERA_NOTICE] : [])];
      return envelope(context, { routes: full }, notices);
    },
  );

  // When a Google place is open: asked only for a destination the traveller picked, by Google's id alone.
  app.get<{ Querystring: { id: string } }>(
    '/places/hours',
    {
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        tags: ['directions'],
        summary: 'Opening hours of a Google place: open now, next close and open, closed for good',
        querystring: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 10, maxLength: 300, pattern: '^[A-Za-z0-9_-]+$' } } },
      },
    },
    async (request) => {
      const google = deps.googlePlaces && paidApiAllowed(context.config, context.config.ENABLE_GOOGLE_PLACES).allowed ? deps.googlePlaces : null;
      if (!google) throw new ApiError(503, 'NOT_AVAILABLE', 'Opening hours need Google Places, which is off on this server.');
      try {
        return envelope(context, await google.hours(request.query.id), ['Opening hours: Powered by Google.']);
      } catch (error) {
        if (error instanceof GooglePlacesError) throw new ApiError(error.status === 404 ? 404 : 503, error.code === 'MonthlyCapReached' ? 'CAP_REACHED' : 'UPSTREAM_ERROR', error.message);
        throw error;
      }
    },
  );

  app.get<{ Querystring: { q: string; lng?: number; lat?: number } }>(
    '/places/search',
    {
      config: { rateLimit: { max: 150, timeWindow: '1 minute' } },
      schema: {
        tags: ['directions'],
        summary: 'Find a place or address in Australia',
        querystring: {
          type: 'object',
          required: ['q'],
          properties: { q: { type: 'string', minLength: 2, maxLength: 120 }, lng: lngSchema, lat: latSchema },
        },
      },
    },
    async (request) => {
      const q = request.query.q.trim();
      if (q.length < 2) return envelope(context, [], [PLACES_NOTICE]);
      // Results near the traveller rank first. The position is rounded to about 1 km before it leaves the server.
      const near = request.query.lng !== undefined && request.query.lat !== undefined ? { lng: Number(request.query.lng.toFixed(2)), lat: Number(request.query.lat.toFixed(2)) } : null;
      const key = `${q.toLowerCase()}|${near ? `${near.lng},${near.lat}` : ''}`;
      const now = context.now();
      // Suburbs come from the server's own table, at once and nearest first.
      const suburbs = deps.suburbs?.search(q, near, 4) ?? [];
      let places = placeCache.get(key, now);
      let partial = false;
      if (!places) {
        places = partialCache.get(key, now);
        partial = places !== undefined && places !== null;
      }
      if (!places) {
        // Transport for NSW's place finder (suburbs, stations, streets, landmarks in NSW) and
        // Photon (OpenStreetMap, all of Australia) are asked together; either one is enough.
        const tfnsw = deps.tfnsw?.configured && context.config.ENABLE_TFNSW_TRIP_PLANNER ? deps.tfnsw : null;
        // Two stop finder questions: everything (suburbs, streets, places, stops) in its own order, then stations and stops only, so
        // "Scho" always carries Schofields Station even when streets and places named School outrank it. Each tab ranks the kinds itself.
        const fromTfnsw = tfnsw
          ? Promise.allSettled([
              tfnsw.get('/v1/tp/stop_finder', stopFinderParams(q)).then((body) => placesFromStopFinder(body, 7)),
              tfnsw.get('/v1/tp/stop_finder', stopFinderParams(stopWords(q), 'stop')).then((body) => placesFromStopFinder(body, 5)),
            ]).then(([everything, stops]) => {
              // Either question alone still answers: the stations found are kept when the other one failed.
              if (everything.status === 'rejected' && stops.status === 'rejected') throw everything.reason;
              const stations = stops.status === 'fulfilled' ? stops.value : [];
              // The stations asked for by name go first, so none is cut off behind streets and bus stops.
              return { places: mergePlaces(stations, everything.status === 'fulfilled' ? everything.value : [], 12), complete: everything.status === 'fulfilled' && stops.status === 'fulfilled' };
            })
          : Promise.resolve({ places: [] as Place[], complete: true });
        const params = new URLSearchParams({ q, limit: '8', lang: 'en', bbox: '112,-44.5,154.5,-9' });
        if (near) {
          params.set('lon', String(near.lng));
          params.set('lat', String(near.lat));
        }
        // Google Places knows practically every business in Australia; it runs only when switched on, keyed, paid for and within its monthly cap.
        const google = deps.googlePlaces && q.length >= GOOGLE_MIN_CHARS && paidApiAllowed(context.config, context.config.ENABLE_GOOGLE_PLACES).allowed ? deps.googlePlaces : null;
        // OpenStreetMap's search; when it cannot answer and Google is not being asked, TomTom's search stands in.
        const fromPhoton = photon(params, 'place search', 6_000).then(placesFromPhoton).catch(async (error: Error) => {
          if (!backup || google || q.length < GOOGLE_MIN_CHARS) throw error;
          return (await backup.search(q, near, false)).map((place): Place => ({ name: place.name, address: place.address, location: place.location, kind: place.kind }));
        });
        const logFailure = (source: string, error: Error) => {
          // The search words are never logged.
          request.log.warn({ event: 'place-search-source-failed', source, failure: error instanceof TfnswError ? error.failure : error instanceof GooglePlacesError ? error.code : (error as ApiError).code, status: error instanceof TfnswError ? error.status : null, code: error instanceof TfnswError ? error.cause_code : ((error as { networkCode?: string | null }).networkCode ?? null) });
        };
        // Google is a source only when it is asked, so "every source failed" still means what it says without it.
        type Outcome = { value: Place[] | null; complete: boolean; error: Error | null };
        const combine = (results: Array<Outcome | null>) => {
          // Google Places is the default source: its places come first and win over the same place from the others.
          // TfNSW and OpenStreetMap fill in behind it, and answer alone when Google is off or down. Nothing is cut here:
          // the one cut is made at the end, after the places are ranked, so a station is never dropped before it is weighed.
          const [tfnswResult, photonResult, googleResult] = results;
          const others = mergePlaces((tfnswResult?.value ?? []).map((place) => withPostcode(place, deps.suburbs)), photonResult?.value ?? [], 40);
          return googleFirst(googleResult?.value ?? [], others, 40);
        };
        let asking = placesInFlight.get(key);
        if (!asking) {
          const sources: Array<{ source: string; promise: Promise<{ places: Place[]; complete: boolean }> }> = [
            { source: 'tfnsw-stop-finder', promise: fromTfnsw },
            { source: 'photon', promise: fromPhoton.then((found) => ({ places: found, complete: true })) },
            ...(google ? [{ source: 'google-places', promise: google.places(q, near).then((found) => ({ places: found, complete: true })) }] : []),
          ];
          const outcomes = sources.map(({ source, promise }) =>
            promise.then((found): Outcome => ({ value: found.places, complete: found.complete, error: null }), (error: Error): Outcome => (logFailure(source, error), { value: null, complete: false, error })),
          );
          // Every answer, however late, fills a cache for the next request: the long one only when every source answered in full.
          const settled = Promise.all(outcomes).then((results) => {
            placesInFlight.delete(key);
            if (results.every((result) => result.error)) return null;
            const merged = combine(results);
            const complete = results.every((result) => result.complete);
            (complete ? placeCache : partialCache).set(key, merged, context.now());
            return { places: merged, complete };
          });
          asking = { outcomes, settled };
          placesInFlight.set(key, asking);
        }
        const { outcomes, settled } = asking;
        // The answer goes back within the budget with whatever has arrived: a source that is slow
        // or down never holds back the places the other one found.
        const deadline = sleep(PLACES_BUDGET_MS);
        const arrived = await Promise.all(outcomes.map((outcome) => Promise.race([outcome, deadline])));
        const anyAnswered = arrived.some((result) => result?.value);
        if (!anyAnswered && suburbs.length === 0) {
          const final = await settled.catch(() => null);
          if (final === null) throw new ApiError(502, 'UPSTREAM_UNREACHABLE', 'Place search is not answering just now. Try again in a moment.');
          places = final.places;
          partial = !final.complete;
        } else {
          places = combine(arrived);
          // A source that has not answered yet, or failed, may have held the station or shop typed: the app is told, and asks again.
          partial = arrived.some((result) => result === null || !result.complete);
        }
      }
      const googleOn = Boolean(deps.googlePlaces && paidApiAllowed(context.config, context.config.ENABLE_GOOGLE_PLACES).allowed);
      // The suburbs' own order (nearest first) is kept; a business named for the words typed comes before a suburb that only sounds like them.
      return envelope(context, topPlaces(bestMatchFirst(nearFirst(mergePlaces(suburbs, places, 60), near), q, near), q, 12), [googleOn ? GOOGLE_PLACES_NOTICE : PLACES_NOTICE, ...(partial ? [PLACES_PARTIAL_NOTICE] : [])]);
    },
  );
  // A driving route that came without its speed limits (the stretches could not all be read in time) asks for them again here.
  const limitCache = new TtlCache<SpeedZone[]>(60 * 60_000, 300);
  app.post<{ Body: { geometry: Array<[number, number]> } }>(
    '/directions/speed-limits',
    {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags: ['directions'],
        summary: "The posted speed limits along a driving route's line, as stretches with one limit each (OpenStreetMap maxspeed through Valhalla), for a route that came without them",
        body: {
          type: 'object',
          required: ['geometry'],
          properties: { geometry: { type: 'array', minItems: 2, maxItems: 6000, items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' } } } },
        },
      },
    },
    async (request) => {
      const geometry = request.body.geometry;
      const first = geometry[0]!;
      const last = geometry[geometry.length - 1]!;
      const key = `${geometry.length}:${first[0].toFixed(5)},${first[1].toFixed(5)}:${last[0].toFixed(5)},${last[1].toFixed(5)}`;
      const now = context.now();
      let zones = limitCache.get(key, now);
      if (!zones) {
        const along = cumulativeAlong(geometry);
        const read = await speedZones(geometry, along[along.length - 1] ?? 0, 12_000);
        request.log.info({ event: 'speed-limits', zones: read.zones.length, chunks: read.chunks, failed: read.failed, ms: read.ms });
        zones = read.zones;
        if (read.failed === 0) limitCache.set(key, zones, now);
      }
      return envelope(context, { speedZones: zones }, [SPEED_LIMIT_NOTICE]);
    },
  );

}
