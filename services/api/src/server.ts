import { EvChargers } from './ev-chargers';
import { evRoutes } from './routes/ev';
import { roadSignRoutes } from './routes/road-signs';
import type { RoadSigns } from './road-signs';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { sep } from 'node:path';
import swagger from '@fastify/swagger';
import Fastify, { type FastifyInstance } from 'fastify';
import { corsOrigins, hearingChoice, paidApiAllowed, type AppConfig } from '@moveau/configuration';
import type { DataStore } from '@moveau/database';
import { createAdapters, type ProviderAdapter } from '@moveau/provider-adapters';
import { createClaudeUnderstander, type Understander } from './assistant-claude';
import { ApiError, envelope, type AppContext } from './http';
import { adminRoutes } from './routes/admin';
import { usageRoutes } from './routes/usage';
import { assistantRoutes } from './routes/assistant';
import { voiceRoutes } from './routes/voice';
import { SpokenVoice } from './spoken-voice';
import { MAX_HEARING_BYTES, SpokenHearing } from './spoken-hearing';
import { GooglePlaces } from './google-places';
import { GoogleRoutes } from './google-routes';
import { costRoutes } from './routes/costs';
import { fuelRoutes } from './routes/fuel';
import { journeyRoutes } from './routes/journeys';
import { parkingRoutes } from './routes/parking';
import { providerRoutes } from './routes/providers';
import { trafficRoutes } from './routes/traffic';
import { transportRoutes } from './routes/transport';
import { logPath, shareRoutes } from './routes/share';
import { tripRoutes } from './routes/trips';
import { directionsRoutes } from './routes/directions';
import { reportRoutes } from './routes/reports';
import { appUpdateRoutes } from './routes/app-updates';
import { refreshRoutes, type RefreshFeeds } from './routes/refresh';
import type { OpalDistances } from './opal-distances';
import type { Cameras } from './cameras';
import type { SuburbIndex } from './suburbs';
import type { FoodPlaces } from './food-places';
import type { AccessibleParking } from './accessible-parking';
import { createTfnswClient } from './tfnsw';
import { TomTom, TOMTOM_PROVIDER_ID } from './tomtom';

export const API_VERSION = '0.2.0';

export interface ServerOptions {
  config: AppConfig;
  store: DataStore;
  storeNotices?: string[];
  adapters?: ProviderAdapter[];
  now?: () => number;
  logger?: boolean;
  /** Built web app to serve at /, when present. */
  webRoot?: string | null;
  rateLimitPerMinute?: number;
  /** HTTP client for the routing, place search and GitHub calls (tests pass a fake). */
  fetch?: typeof fetch;
  /**
   * Claude for Ask MoveAU. Defaults to one built from the configuration
   * (null without a key); tests pass their own. It is used only when the
   * configuration also allows it.
   */
  assistantUnderstander?: Understander | null;
  /** TfNSW's station track distances for Opal fares; without it fares use the route's length. */
  opalDistances?: OpalDistances | null;
  /** Speed and red-light camera lists for route warnings; null or absent when not loaded. */
  cameras?: Cameras | null;
  /** Australian suburbs with postcodes for instant suburb search; null or absent when not loaded. */
  suburbs?: SuburbIndex | null;
  /** Places to eat from OpenStreetMap; null or absent when switched off. */
  foodPlaces?: FoodPlaces | null;
  /** Accessible (disabled) parking bays from OpenStreetMap; null or absent when switched off. */
  accessibleParking?: AccessibleParking | null;
  /** The natural voice. Defaults to one built from the configuration (null without a key); tests pass their own. */
  spokenVoice?: SpokenVoice | null;
  spokenHearing?: SpokenHearing | null;
  /** Google Places restaurant search; undefined builds one from the configuration, null leaves it out (tests). */
  googlePlaces?: GooglePlaces | null;
  /** Google directions; undefined builds one from the configuration, null leaves it out (tests). */
  googleRoutes?: GoogleRoutes | null;
  /** TomTom live-traffic routing and incidents; undefined builds one from the configuration, null leaves it out (tests). */
  tomtom?: TomTom | null;
  /** EV chargers (Open Charge Map); null switches them off, undefined builds one from the config. */
  evChargers?: EvChargers | null;
  /** Road signs from OpenStreetMap; null or absent when switched off. */
  roadSigns?: RoadSigns | null;
  /** Refresh: fetches the live feeds from their providers now. Absent when this server runs no worker. */
  refreshFeeds?: RefreshFeeds | null;
  /** Tells the worker which kinds of live data the app asked for, so it polls only while they are being used. */
  noteDemand?: ((capabilities: DemandKind[]) => void) | null;
}

export type DemandKind = 'parking' | 'incidents' | 'flow' | 'fuel' | 'transport';

/** The kinds of live data each part of the API reads from the worker's store. */
const DEMAND: Array<[RegExp, DemandKind[]]> = [
  [/^\/api\/v1\/parking\//, ['parking']],
  [/^\/api\/v1\/fuel\//, ['fuel']],
  [/^\/api\/v1\/traffic\//, ['incidents', 'flow']],
  [/^\/api\/v1\/transport\//, ['transport']],
  [/^\/api\/v1\/directions(?:$|\?)/, ['incidents']],
  [/^\/api\/v1\/trips(?:$|\/|\?)/, ['parking', 'fuel', 'incidents', 'transport']],
];

/** What a request path asks of the live feeds; empty for everything else. */
export function demandOf(url: string): DemandKind[] {
  const path = url.split('?')[0]!;
  return DEMAND.find(([pattern]) => pattern.test(path))?.[1] ?? [];
}

/** True for a database that could not be reached in time or dropped the connection, as against one that refused the query. */
export function isDatabaseBusy(error: Error & { code?: string }): boolean {
  return /timeout exceeded when trying to connect|Connection terminated|Query read timeout|too many clients|remaining connection slots/i.test(error.message) || ['ECONNRESET', 'ETIMEDOUT', '57P01', '53300'].includes(error.code ?? '');
}

export async function buildServer(options: ServerOptions): Promise<FastifyInstance> {
  const context: AppContext = {
    config: options.config,
    store: options.store,
    adapters: options.adapters ?? createAdapters(),
    now: options.now ?? Date.now,
    storeNotices: options.storeNotices ?? [],
  };
  const app = Fastify({
    logger: options.logger
      ? {
          level: 'info',
          redact: ['req.headers.authorization'],
          // Query strings carry the user's coordinates, so logs keep the path only.
          serializers: { req: (req: { method: string; url: string; id?: string }) => ({ id: req.id, method: req.method, path: logPath(req.url.split('?')[0]!) }) },
        }
      : false,
    bodyLimit: 256 * 1024,
    trustProxy: options.config.APP_ENV === 'production',
    ajv: { customOptions: { removeAdditional: false, coerceTypes: 'array', useDefaults: true, allErrors: false } },
  });

  // Recordings for cloud hearing arrive as raw audio bodies; the route caps them at MAX_HEARING_BYTES.
  app.addContentTypeParser(/^(?:audio\/.+|video\/webm|application\/octet-stream)$/i, { parseAs: 'buffer', bodyLimit: MAX_HEARING_BYTES }, (_request, body, done) => done(null, body));
  await app.register(cors, { origin: corsOrigins(options.config), methods: ['GET', 'POST', 'PUT', 'DELETE'], maxAge: 600 });
  // Ask MoveAU reads other endpoints through inject(); those internal calls carry a per-process token and skip the per-IP limit.
  const internalToken = randomUUID();
  const upstreamFetch = options.fetch ?? fetch;
  // The API's own Transport for NSW calls (trips, place search, car park history), with their own daily cap.
  const tfnsw = createTfnswClient({ fetch: upstreamFetch, apiKey: options.config.TFNSW_API_KEY, now: context.now, dailyLimit: options.config.TFNSW_API_DAILY_LIMIT });
  await app.register(rateLimit, {
    max: options.rateLimitPerMinute ?? 300,
    timeWindow: '1 minute',
    allowList: (request) => request.headers['x-moveau-internal'] === internalToken,
  });
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'MoveAU API',
        version: API_VERSION,
        description: 'Australian transport, parking, traffic and fuel data. Every response says whether it contains demonstration data. Unknown values are null, never zero.',
      },
      servers: [{ url: '/' }],
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
    },
  });

  // The worker polls a feed only while the app is asking for it, so an idle server downloads nothing.
  const noteDemand = options.noteDemand;
  if (noteDemand) {
    app.addHook('onRequest', async (request) => {
      const kinds = demandOf(request.url);
      if (kinds.length) noteDemand(kinds);
    });
  }

  // Security headers on every response (the server serves both the API and, in some deployments, the web app).
  // The content security policy suits MapLibre (map workers and tiles use blob: and data: URLs) and the built app,
  // which loads only its own scripts and styles — there are no inline scripts. The native iOS and Android apps load
  // from Capacitor's own origin, so this policy does not touch them.
  const CSP = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "img-src 'self' data: blob: https:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    "connect-src 'self' https:",
    "font-src 'self' data: https:",
    "manifest-src 'self'",
    "media-src 'self' blob: data:",
    "form-action 'self'",
  ].join('; ');
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Content-Security-Policy', CSP);
    // HTTPS only, for two years, once a browser has seen this header.
    reply.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    // Only the features the app actually uses are allowed, and only to itself.
    reply.header('Permissions-Policy', 'geolocation=(self), microphone=(self), camera=(), payment=(), usb=()');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('X-Permitted-Cross-Domain-Policies', 'none');
    return payload;
  });

  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown; code?: string }, request, reply) => {
    if (error instanceof ApiError) return reply.status(error.statusCode).send({ error: { code: error.code, message: error.message } });
    if (error.validation) return reply.status(400).send({ error: { code: 'BAD_REQUEST', message: error.message } });
    if (error.statusCode === 429) return reply.status(429).send({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again shortly.' } });
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) return reply.status(error.statusCode).send({ error: { code: error.code ?? 'BAD_REQUEST', message: error.message } });
    request.log.error(error);
    // The database being busy or briefly out of reach is not a fault in the request: the app is told to try again, and does.
    if (isDatabaseBusy(error)) return reply.status(503).header('Retry-After', '3').send({ error: { code: 'BUSY', message: 'The server is busy just now. Try again in a moment.' } });
    return reply.status(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong on our side.' } });
  });

  await app.register(
    async (api) => {
      api.get('/health', { schema: { tags: ['meta'], summary: 'Liveness' } }, async () => ({ status: 'ok', version: API_VERSION }));
      api.get('/meta', { schema: { tags: ['meta'], summary: 'Deployment mode, storage and notices' } }, async () =>
        envelope(
          context,
          { version: API_VERSION, dataMode: context.config.DATA_MODE, store: context.store.kind, environment: context.config.APP_ENV },
          context.config.DATA_MODE === 'live' ? [] : ['This deployment serves demonstration data, labelled in every response that contains it.'],
        ),
      );
      api.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());
      transportRoutes(api, context);
      shareRoutes(api, context);
      parkingRoutes(api, context, { tfnsw: tfnsw.configured ? tfnsw : null, accessible: options.accessibleParking ?? null });
      // One TomTom client for directions and incidents, so the daily cap is counted once.
      const tomtom = options.tomtom === undefined ? createTomTom(options.config, upstreamFetch, (event) => app.log.info(event), context.store, context.now) : options.tomtom;
      trafficRoutes(api, context, { tomtom });
      fuelRoutes(api, context);
      evRoutes(api, context, {
        chargers:
          options.evChargers !== undefined
            ? options.evChargers
            : options.config.OPEN_CHARGE_MAP_API_KEY
              ? new EvChargers({ apiKey: options.config.OPEN_CHARGE_MAP_API_KEY, fetch: upstreamFetch, log: (event) => app.log.info(event) })
              : null,
      });
      roadSignRoutes(api, context, { signs: options.roadSigns ?? null });
      journeyRoutes(api, context);
      // One Google directions client for both directions and trip estimates, so the monthly cap is counted once.
      const googleRoutes = options.googleRoutes === undefined ? createGoogleRoutes(options.config, upstreamFetch, (event) => app.log.info(event)) : options.googleRoutes;
      tripRoutes(api, context, {
        live: {
          fetch: upstreamFetch,
          tfnsw: tfnsw.configured && options.config.ENABLE_TFNSW_TRIP_PLANNER ? tfnsw : null,
          valhallaUrl: options.config.ENABLE_ROUTING ? options.config.VALHALLA_URL : null,
          google: googleRoutes && paidApiAllowed(options.config, options.config.ENABLE_GOOGLE_ROUTES).allowed ? googleRoutes : null,
          log: () => undefined,
          ...(options.opalDistances ? { rail: () => options.opalDistances!.table() } : {}),
        },
        food: options.foodPlaces ?? null,
      });
      directionsRoutes(api, context, {
        fetch: upstreamFetch,
        roadSigns: options.roadSigns ?? null,
        tfnsw,
        cameras: options.cameras ?? null,
        suburbs: options.suburbs ?? null,
        googlePlaces: options.googlePlaces === undefined ? createGooglePlaces(options.config, upstreamFetch, (event) => app.log.info(event)) : options.googlePlaces,
        googleRoutes,
        tomtom,
      });
      reportRoutes(api, context, { fetch: upstreamFetch });
      usageRoutes(api, context);
      appUpdateRoutes(api, context, { fetch: upstreamFetch });
      refreshRoutes(api, context, options.refreshFeeds ?? null);
      providerRoutes(api, context);
      costRoutes(api, context);
      assistantRoutes(api, context, {
        understander: options.assistantUnderstander === undefined ? createClaudeUnderstander(options.config) : options.assistantUnderstander,
        call: async (method, path, body) => {
          const response = await app.inject({ method, url: `/api/v1${path}`, payload: body as object | undefined, headers: { 'x-moveau-internal': internalToken } });
          return { status: response.statusCode, body: response.json() };
        },
      });
      voiceRoutes(api, context, {
        voice: options.spokenVoice === undefined ? createSpokenVoice(options.config, upstreamFetch, (event) => app.log.info(event)) : options.spokenVoice,
        hearing: options.spokenHearing === undefined ? createSpokenHearing(options.config, upstreamFetch, (event) => app.log.info(event)) : options.spokenHearing,
      });
      await api.register(async (admin) => adminRoutes(admin, context));
    },
    { prefix: '/api/v1' },
  );

  if (options.webRoot && existsSync(options.webRoot)) {
    // Built files carry a hash in their names and may be kept; the app shell is checked with the server on every visit, so a
    // phone opens the newest app as soon as it is deployed.
    await app.register(fastifyStatic, {
      root: options.webRoot,
      prefix: '/',
      setHeaders: (reply, path) => {
        const shell = path.endsWith('.html') || path.endsWith('.webmanifest');
        reply.header('Cache-Control', shell ? 'no-cache' : path.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
      },
    });
    // Client-side routes fall back to the app shell.
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/')) return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
      return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
    });
  } else {
    app.setNotFoundHandler((_request, reply) => reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Not found.' } }));
  }
  return app;
}

/** Google Places restaurant search from the configuration: null until its key is set. The gate on each request decides whether it is used. */
export function createGooglePlaces(config: AppConfig, fetchImpl: typeof fetch, log: (event: Record<string, unknown>) => void): GooglePlaces | null {
  if (!config.GOOGLE_MAPS_API_KEY) return null;
  return new GooglePlaces({ apiKey: config.GOOGLE_MAPS_API_KEY, monthlySearches: config.GOOGLE_PLACES_MONTHLY_SEARCHES, monthlyRatingSearches: config.GOOGLE_RATINGS_MONTHLY_SEARCHES, monthlyHoursLookups: config.GOOGLE_HOURS_MONTHLY_LOOKUPS, fetch: fetchImpl, log });
}

/** Google directions from the configuration: null until its key is set. The gate on each request decides whether it is used. */
export function createGoogleRoutes(config: AppConfig, fetchImpl: typeof fetch, log: (event: Record<string, unknown>) => void): GoogleRoutes | null {
  if (!config.GOOGLE_MAPS_API_KEY) return null;
  return new GoogleRoutes({ apiKey: config.GOOGLE_MAPS_API_KEY, monthlyRequests: config.GOOGLE_ROUTES_MONTHLY_REQUESTS, fetch: fetchImpl, log });
}

/**
 * TomTom from the configuration: null until its key is set and it is switched on. It needs no paid budget: its monthly
 * caps keep it inside TomTom's free allowances, and the counts survive restarts through the usage table.
 */
export function createTomTom(config: AppConfig, fetchImpl: typeof fetch, log: (event: Record<string, unknown>) => void, store: DataStore, now: () => number = Date.now): TomTom | null {
  if (!config.ENABLE_TOMTOM_TRAFFIC || !config.TOMTOM_API_KEY || config.TOMTOM_DAILY_REQUESTS === 0) return null;
  return new TomTom({
    apiKey: config.TOMTOM_API_KEY,
    dailyRequests: config.TOMTOM_DAILY_REQUESTS,
    monthlyRouting: config.TOMTOM_ROUTING_MONTHLY_REQUESTS,
    monthlyIncidents: config.TOMTOM_INCIDENTS_MONTHLY_REQUESTS,
    monthlySearch: config.TOMTOM_SEARCH_MONTHLY_REQUESTS,
    fetch: fetchImpl,
    now,
    log,
    recordUsage: (sku, date, ok) => store.recordUsage(TOMTOM_PROVIDER_ID, sku, date, ok),
    usedSince: async (date) => (await store.usageSince(date)).filter((row) => row.providerId === TOMTOM_PROVIDER_ID),
    saveHealth: (health) => store.saveHealth({ providerId: TOMTOM_PROVIDER_ID, ...health }),
  });
}

/** The natural voice from the configuration: null until its key is set. The gate on each request decides whether it is used. */
export function createSpokenVoice(config: AppConfig, fetchImpl: typeof fetch, log: (event: Record<string, unknown>) => void): SpokenVoice | null {
  const apiKey = config.SPOKEN_VOICE_PROVIDER === 'google' ? config.GOOGLE_TTS_API_KEY : config.ELEVENLABS_API_KEY;
  if (!apiKey) return null;
  return new SpokenVoice({ provider: config.SPOKEN_VOICE_PROVIDER, apiKey, voice: config.SPOKEN_VOICE_NAME, model: config.SPOKEN_VOICE_MODEL, monthlyCharacters: config.SPOKEN_VOICE_MONTHLY_CHARACTERS, fetch: fetchImpl, log });
}

/** The key for cloud hearing, for the service hearingChoice picks (OpenAI first when its key is set). */
export function hearingKey(config: AppConfig): string | null {
  return hearingChoice(config).key;
}

export function createSpokenHearing(config: AppConfig, fetchImpl: typeof fetch, log: (event: Record<string, unknown>) => void): SpokenHearing | null {
  const { provider, key } = hearingChoice(config);
  if (!key) return null;
  return new SpokenHearing({ provider, apiKey: key, model: config.SPOKEN_HEARING_MODEL, monthlySeconds: config.SPOKEN_HEARING_MONTHLY_SECONDS, fetch: fetchImpl, log });
}
