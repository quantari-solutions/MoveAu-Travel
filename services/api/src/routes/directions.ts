import type { FastifyInstance } from 'fastify';
import { ApiError, envelope, latSchema, lngSchema, type AppContext } from '../http';
import { boundsOf, incidentsAlong, placesFromPhoton, routeFromTrip, valhallaRequest, type PhotonResponse, type Route, type TravelMode, type ValhallaResponse } from '../routing';

/** Identifies the app to the routing and geocoding servers, as their usage policies ask. */
const USER_AGENT = 'MoveAU/0.2 (travel app; test build)';
const ROUTE_NOTICE = 'Route and directions: © OpenStreetMap contributors, routed by Valhalla. Travel times do not include live traffic; incidents are live.';
const PLACES_NOTICE = 'Places: © OpenStreetMap contributors, search by Photon.';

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
}

async function getJson<T>(deps: DirectionsDeps, url: string, what: string): Promise<{ status: number; body: T }> {
  let response: Response;
  try {
    response = await deps.fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    throw new ApiError(502, 'UPSTREAM_UNREACHABLE', `The ${what} service did not answer (${(error as Error).name === 'TimeoutError' ? 'timed out' : 'no connection'}).`);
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
  const routeCache = new TtlCache<Array<Omit<Route, 'incidents'>>>(60_000, 200);
  const placeCache = new TtlCache<ReturnType<typeof placesFromPhoton>>(10 * 60_000, 500);

  app.post<{ Body: { from: { lng: number; lat: number }; to: { lng: number; lat: number }; mode?: TravelMode; alternatives?: boolean } }>(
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
          properties: { from: point, to: point, mode: { type: 'string', enum: ['drive', 'walk', 'cycle'], default: 'drive' }, alternatives: { type: 'boolean', default: true } },
        },
      },
    },
    async (request) => {
      if (!context.config.ENABLE_ROUTING) throw new ApiError(503, 'NOT_AVAILABLE', 'Directions are switched off on this server.');
      const { from, to } = request.body;
      const mode = request.body.mode ?? 'drive';
      const alternates = request.body.alternatives === false || mode !== 'drive' ? 0 : 2;
      const now = context.now();
      // Rounded to about a metre, so repeated requests while navigating reuse the answer.
      const key = [from.lng, from.lat, to.lng, to.lat].map((value) => value.toFixed(5)).join(',') + `|${mode}|${alternates}`;
      let routes = routeCache.get(key, now);
      if (!routes) {
        const url = `${context.config.VALHALLA_URL.replace(/\/$/, '')}/route?json=${encodeURIComponent(JSON.stringify(valhallaRequest(from, to, mode, alternates)))}`;
        const { status, body } = await getJson<ValhallaResponse>(deps, url, 'routing');
        if (!body.trip) {
          // Valhalla answers 400 with an error code when it cannot route between the points (e.g. no road nearby).
          if (status === 400) throw new ApiError(422, 'NO_ROUTE', `No ${mode === 'drive' ? 'driving' : mode === 'walk' ? 'walking' : 'cycling'} route was found between these places.`);
          throw new ApiError(502, 'UPSTREAM_ERROR', `The routing service could not answer (HTTP ${status}).`);
        }
        routes = [body.trip, ...(body.alternates ?? []).map((alternate) => alternate.trip)].map((trip) => routeFromTrip(trip, mode));
        routeCache.set(key, routes, now);
      }
      // Incidents are read fresh for every request: they are the live part.
      const all = routes.flatMap((route) => route.geometry);
      const box = boundsOf(all, 0.01);
      const incidents = await context.store.incidents({ bbox: box });
      const withIncidents: Route[] = routes.map((route) => ({ ...route, incidents: incidentsAlong(route.geometry, incidents, mode === 'drive' ? 150 : 60) }));
      return envelope(context, { routes: withIncidents }, [ROUTE_NOTICE]);
    },
  );

  app.get<{ Querystring: { q: string; lng?: number; lat?: number } }>(
    '/places/search',
    {
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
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
      let places = placeCache.get(key, now);
      if (!places) {
        const params = new URLSearchParams({ q, limit: '8', lang: 'en', bbox: '112,-44.5,154.5,-9' });
        if (near) {
          params.set('lon', String(near.lng));
          params.set('lat', String(near.lat));
        }
        const { status, body } = await getJson<PhotonResponse>(deps, `${context.config.GEOCODER_URL.replace(/\/$/, '')}/api/?${params}`, 'place search');
        if (status !== 200) throw new ApiError(502, 'UPSTREAM_ERROR', `The place search service could not answer (HTTP ${status}).`);
        places = placesFromPhoton(body);
        placeCache.set(key, places, now);
      }
      return envelope(context, places, [PLACES_NOTICE]);
    },
  );
}
