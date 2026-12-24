import { z } from 'zod';

/**
 * Environment configuration. Every paid integration is off unless its flag is
 * set AND `ENABLE_PAID_APIS=true` AND a monthly budget above zero is approved.
 * Secrets are read here on the server only; nothing in this module is shipped
 * to the browser or the mobile bundle.
 */

const bool = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .transform((value) => (value === undefined || value === '' ? fallback : value === 'true' || value === '1'));

const optionalSecret = z
  .string()
  .optional()
  .transform((value) => (value && value.trim() !== '' ? value.trim() : null));

const nonNegativeInt = (fallback: number) =>
  z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined || value.trim() === '') return fallback;
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed < 0) {
        ctx.addIssue({ code: 'custom', message: 'must be a non-negative integer' });
        return z.NEVER;
      }
      return parsed;
    });

const decimalAud = z
  .string()
  .optional()
  .transform((value, ctx) => {
    if (value === undefined || value.trim() === '') return 0;
    if (!/^\d+(\.\d{1,2})?$/.test(value.trim())) {
      ctx.addIssue({ code: 'custom', message: 'must be an amount in AUD such as 0 or 150.00' });
      return z.NEVER;
    }
    return Number(value);
  });

export const envSchema = z.object({
  APP_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  APP_NAME: z.string().default('MoveAU'),
  /** demo: synthetic data only. live: real providers only. mixed: both, every item labelled. */
  DATA_MODE: z.enum(['demo', 'live', 'mixed']).default('demo'),
  PORT: nonNegativeInt(8787),
  HOST: z.string().default('127.0.0.1'),
  // The last two are the iOS and Android app (Capacitor web views).
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173,capacitor://localhost,https://localhost'),
  DATABASE_URL: optionalSecret,
  REDIS_URL: optionalSecret,
  ADMIN_API_TOKEN: optionalSecret,
  RUN_WORKER_IN_API: bool(true),
  /**
   * Polling pauses for a feed once nobody has asked for its kind of data for
   * this many seconds, and starts again on the next request, so a server that
   * nobody is using downloads nothing. 0 polls around the clock. Keeps a free
   * host inside its monthly network allowance (Render's free plan: 5 GB).
   */
  WORKER_IDLE_AFTER_SECONDS: nonNegativeInt(300),

  SUPABASE_URL: optionalSecret,
  SUPABASE_ANON_KEY: optionalSecret,
  SUPABASE_SERVICE_ROLE_KEY: optionalSecret,

  TFNSW_API_KEY: optionalSecret,
  ENABLE_TFNSW_CARPARK: bool(false),
  ENABLE_TFNSW_HAZARDS: bool(false),
  ENABLE_TFNSW_VEHICLE_POSITIONS: bool(false),
  /** With ENABLE_TFNSW_VEHICLE_POSITIONS: buses, ferries and light rail (7 requests every 30 s). */
  ENABLE_TFNSW_BUS_FERRY_LIGHT_RAIL_POSITIONS: bool(true),
  /** With ENABLE_TFNSW_VEHICLE_POSITIONS: NSW TrainLink and regional buses (14 requests every 3 min). */
  ENABLE_TFNSW_REGIONAL_POSITIONS: bool(true),
  /** App-side daily cap. Keep it below the plan quota so retries have room. */
  TFNSW_DAILY_REQUEST_LIMIT: nonNegativeInt(48_000),
  /**
   * Live public transport and Park&Ride trips, and place search, from the
   * TfNSW Trip Planner APIs (same key). On by default whenever the key is set.
   */
  ENABLE_TFNSW_TRIP_PLANNER: bool(true),
  /**
   * Adult Opal fares for planned trips, worked out from the fares, peak times,
   * caps and transfer rules TfNSW publishes (the Trip Planner API stopped
   * returning fares in October 2023). No key needed.
   */
  ENABLE_OPAL_FARE_ESTIMATES: bool(true),
  /** TfNSW's Opal Distance Tables spreadsheet (Open Data Hub, CC BY 4.0): official track distances between stations, downloaded by the server. */
  OPAL_DISTANCES_URL: z
    .string()
    .url()
    .default('https://opendata.transport.nsw.gov.au/data/dataset/a0f8e50d-aa28-4c5a-8aca-818d920244c9/resource/08722006-fcc6-4398-9549-b16f9529090f/download/open-data-opal-distance-tables-2026-06.xlsx'),
  /** Daily cap on the API's own TfNSW calls (trip planning, place search, car park history), on top of the worker's. Together they stay under the 60,000 a day quota. */
  TFNSW_API_DAILY_LIMIT: nonNegativeInt(10_000),
  /** At start-up, check once that the Trip Planner, place search, car park history and router answer (counts only in the log). */
  PROVIDER_CHECK_AT_START: bool(true),

  NSW_FUELCHECK_API_KEY: optionalSecret,
  NSW_FUELCHECK_API_SECRET: optionalSecret,
  ENABLE_NSW_FUELCHECK: bool(false),
  NSW_FUELCHECK_MONTHLY_REQUEST_LIMIT: nonNegativeInt(2_400),

  ENABLE_MELBOURNE_PARKING_SENSORS: bool(false),

  TOMTOM_API_KEY: optionalSecret,
  /**
   * TomTom routing with live traffic, and traffic incidents, within TomTom's free allowance (the owner approved free use,
   * issue #8). On whenever TOMTOM_API_KEY is set: it needs no paid budget, because TOMTOM_DAILY_REQUESTS stops the
   * server inside TomTom's free monthly allowances, counted across restarts from the usage table.
   */
  ENABLE_TOMTOM_TRAFFIC: bool(true),
  /** TomTom routing requests per calendar month (UTC), spread evenly over its days. Free allowance: 20,000 a month (checked 7 Dec 2026). */
  TOMTOM_ROUTING_MONTHLY_REQUESTS: nonNegativeInt(18_000),
  /** TomTom incident requests per calendar month (UTC), spread evenly over its days. Free allowance: 2,500 a month (checked 7 Dec 2026). */
  TOMTOM_INCIDENTS_MONTHLY_REQUESTS: nonNegativeInt(2_200),
  /**
   * TomTom place-search requests per calendar month (UTC), spread evenly over its days. Used only as the backup when
   * Google Places and the free OpenStreetMap search cannot answer. Kept well inside TomTom's free daily allowance.
   */
  TOMTOM_SEARCH_MONTHLY_REQUESTS: nonNegativeInt(6_000),
  /** TomTom requests per UTC day, routing, incidents and search together, as a backstop; 0 stops them. */
  TOMTOM_DAILY_REQUESTS: nonNegativeInt(2_000),
  HERE_API_KEY: optionalSecret,
  GOOGLE_MAPS_API_KEY: optionalSecret,
  MAPTILER_API_KEY: optionalSecret,

  VIC_TRANSPORT_API_KEY: optionalSecret,
  QLD_TRANSPORT_API_KEY: optionalSecret,
  WA_TRANSPORT_API_KEY: optionalSecret,
  SA_TRANSPORT_API_KEY: optionalSecret,
  ACT_TRANSPORT_API_KEY: optionalSecret,
  TAS_TRANSPORT_API_KEY: optionalSecret,
  NT_TRANSPORT_API_KEY: optionalSecret,
  VIC_FUEL_API_KEY: optionalSecret,
  QLD_FUEL_API_KEY: optionalSecret,
  SA_FUEL_API_KEY: optionalSecret,
  WA_FUEL_API_KEY: optionalSecret,
  NT_FUEL_API_KEY: optionalSecret,

  PARKOPEDIA_API_KEY: optionalSecret,
  WILSON_PARKING_API_KEY: optionalSecret,
  SECURE_PARKING_API_KEY: optionalSecret,
  CARE_PARK_API_KEY: optionalSecret,
  PLANET_API_KEY: optionalSecret,
  SATELLITE_PROVIDER_API_KEY: optionalSecret,

  /**
   * Ask MoveAU can use Claude to understand free-text and spoken requests.
   * Off by default; it also needs ENABLE_PAID_APIS, a budget and the key.
   * Without it the free built-in parser answers. Claude only reads the
   * words of the request, never the traveller's location.
   */
  ENABLE_AI_ASSISTANT: bool(false),
  ANTHROPIC_API_KEY: optionalSecret,
  AI_ASSISTANT_MODEL: z.string().trim().min(1).default('claude-opus-5-5'),
  /** App-side cap on Claude requests per calendar month (UTC). 0 stops them. */
  AI_ASSISTANT_MONTHLY_REQUEST_LIMIT: nonNegativeInt(1000),

  /**
   * A natural, human-sounding voice for the answers the app reads aloud, from
   * Google Cloud Text-to-Speech or ElevenLabs. Off by default; it also needs
   * ENABLE_PAID_APIS, a budget and the provider's key. Without it the phone's
   * own voice reads. Only the words of the answer are sent, never a location.
   */
  ENABLE_SPOKEN_VOICE: bool(false),
  SPOKEN_VOICE_PROVIDER: z.enum(['google', 'elevenlabs']).default('google'),
  GOOGLE_TTS_API_KEY: optionalSecret,
  ELEVENLABS_API_KEY: optionalSecret,
  /** Google: a voice name (default en-AU-Chirp3-HD-Aoede). ElevenLabs: a voice id (default the premade "Rachel"). */
  SPOKEN_VOICE_NAME: z.string().trim().default(''),
  /** Characters read by the paid voice per calendar month (UTC); 0 stops it. */
  SPOKEN_VOICE_MONTHLY_CHARACTERS: nonNegativeInt(300_000),
  /** ElevenLabs model for the voice. eleven_v3 is its most natural and expressive; the server falls back to eleven_multilingual_v2 when the account cannot use it. */
  SPOKEN_VOICE_MODEL: z.string().trim().default('eleven_v3'),

  /**
   * Cloud hearing: what the traveller says to the microphone is transcribed
   * by OpenAI (the model behind ChatGPT's voice typing), ElevenLabs Scribe or
   * Google Cloud Speech-to-Text, which understand Australian accents and place
   * names far better than the phones' own recognisers. On by default, but it
   * also needs ENABLE_PAID_APIS, a budget and a provider's key. Without it the phone's own recogniser listens. Only the
   * recording goes to the service, never a location or an account.
   */
  ENABLE_SPOKEN_HEARING: bool(true),
  /** auto: OpenAI when OPENAI_API_KEY is set, else ElevenLabs when its key is set, else Google. */
  SPOKEN_HEARING_PROVIDER: z.enum(['auto', 'openai', 'elevenlabs', 'google']).default('auto'),
  /** OpenAI's key, for its speech-to-text (gpt-4o-transcribe). Server only. */
  OPENAI_API_KEY: optionalSecret,
  /**
   * EV chargers on the map from Open Charge Map (openchargemap.org): where they are, plugs, kW and the price operators
   * list. Free; needs OPEN_CHARGE_MAP_API_KEY (a free key from openchargemap.org, My Profile, My Apps).
   */
  ENABLE_EV_CHARGERS: bool(true),
  OPEN_CHARGE_MAP_API_KEY: optionalSecret,
  /** OpenAI: gpt-4o-transcribe (falls back to whisper-1). ElevenLabs: scribe_v2 (falls back to scribe_v1 when the account cannot use it). Google: latest_short or default. */
  SPOKEN_HEARING_MODEL: z.string().trim().default(''),
  /** Google Cloud Speech-to-Text key; when empty, GOOGLE_TTS_API_KEY, is used (one key with both APIs enabled). */
  GOOGLE_SPEECH_API_KEY: optionalSecret,
  /** Seconds of audio transcribed per calendar month (UTC); 0 stops it. 36,000 is ten hours. */
  SPOKEN_HEARING_MONTHLY_SECONDS: nonNegativeInt(36_000),

  /**
   * Routes and turn-by-turn directions for driving, walking and cycling, from a
   * Valhalla routing server (OpenStreetMap data). The default is the free public
   * server run by FOSSGIS, meant for light use: fine for testing, but a
   * production app needs its own server or a paid routing service.
   */
  ENABLE_ROUTING: bool(true),
  VALHALLA_URL: z.string().url().default('https://valhalla1.openstreetmap.de'),
  /** Backup OSRM routers (comma separated), tried in turn when Google and Valhalla both cannot answer. Public servers for light use. */
  OSRM_URLS: z.string().default('https://routing.openstreetmap.de,https://router.project-osrm.org'),
  /** Place and address search (Photon, OpenStreetMap data). The default public server is for light use. */
  GEOCODER_URL: z.string().url().default('https://photon.komoot.io'),
  /**
   * Places to eat on the way and near the destination, from OpenStreetMap
   * through the Overpass API (free, ODbL; no ratings or prices). The default
   * public server is for light use: answers are cached for an hour.
   */
  ENABLE_FOOD_PLACES: bool(true),
  /**
   * Accessible (disabled) parking bays from OpenStreetMap through Overpass
   * (free, ODbL). No live feed counts accessible bays: Transport for NSW
   * counts standard bays only. This shows where the bays are, never whether
   * one is free, and the app says so. Not called in demo mode.
   */
  ENABLE_ACCESSIBLE_PARKING: bool(true),
  /** Road signs (lights, stop, give way, crossings) from OpenStreetMap through the same Overpass servers. Free. */
  ENABLE_ROAD_SIGNS: bool(true),
  /**
   * Restaurant search by name over Google Places (Text Search), which knows
   * practically every restaurant in Australia where OpenStreetMap knows only
   * the mapped ones. Paid: it also needs ENABLE_PAID_APIS, a budget and
   * GOOGLE_MAPS_API_KEY (with the Places API (New) enabled on the key).
   * Without it, restaurant search uses OpenStreetMap.
   *
   * On by default: Google Places is the first source for place search
   * whenever the key, ENABLE_PAID_APIS and a budget are there. Set it to
   * false to search with Transport for NSW and OpenStreetMap only.
   */
  ENABLE_GOOGLE_PLACES: bool(true),
  /** Google Places searches per calendar month (UTC); 0 stops it. Google's free allowance is 5,000 Text Search Pro calls a month (read 10 December 2026). */
  GOOGLE_PLACES_MONTHLY_SEARCHES: nonNegativeInt(4000),
  /**
   * How many of those searches a month may also ask Google for ratings, so
   * restaurants can carry Excellent, Good or Moderate. A search with ratings
   * is Google's dearer "Text Search Enterprise" answer (1,000 a month free,
   * then about USD 35 per 1,000, as published 12 Dec 2026). The default stays
   * under the free 1,000; 0 never asks for ratings.
   */
  GOOGLE_RATINGS_MONTHLY_SEARCHES: nonNegativeInt(900),
  /**
   * Opening-hours lookups a month (Google Place Details, hours and business
   * status only), so a trip to a place that is closed or closing soon says so.
   * Billed as Place Details Enterprise; each place is asked about at most once
   * every half hour. 0 never asks.
   */
  GOOGLE_HOURS_MONTHLY_LOOKUPS: nonNegativeInt(800),
  /**
   * Driving, walking and cycling directions from Google's Routes API, the
   * routing Google Maps uses. Paid: it also needs ENABLE_PAID_APIS, a budget
   * and GOOGLE_MAPS_API_KEY with the Routes API enabled on the key. On by
   * default: Google is the first router whenever those are there, and the free
   * OpenStreetMap router (VALHALLA_URL) answers when it is off or down.
   */
  ENABLE_GOOGLE_ROUTES: bool(true),
  /** Ask Google to price the tolls on driving routes (its Advanced tier costs more per request). */
  ENABLE_GOOGLE_TOLLS: bool(true),
  /** Route drivers on Google's live traffic and known closures, with times for leaving now (its Advanced tier). */
  ENABLE_GOOGLE_TRAFFIC: bool(true),
  /** Google directions requests per calendar month (UTC); 0 stops them. Google's free allowance is 10,000 Compute Routes Essentials calls a month (as published in 2025). */
  GOOGLE_ROUTES_MONTHLY_REQUESTS: nonNegativeInt(9000),
  /** One or more Overpass servers, separated by commas; the next is tried when one fails. */
  OVERPASS_URL: z.string().trim().min(1).default('https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter,https://overpass.private.coffee/api/interpreter'),

  /**
   * Problem reports from the app. They are always written to the server log;
   * with a token they also become GitHub issues in GITHUB_REPORTS_REPO. Use a
   * fine-grained token limited to that repository with Issues: read and write.
   */
  GITHUB_REPORTS_TOKEN: optionalSecret,
  GITHUB_REPORTS_REPO: z.string().regex(/^[\w.-]+\/[\w.-]+$/).default('quantari-solutions/MoveAu-Travel'),

  ENABLE_PRIVATE_PARKING: bool(false),
  ENABLE_SATELLITE_TASKING: bool(false),
  ENABLE_PAID_APIS: bool(false),
  MONTHLY_API_BUDGET_AUD: decimalAud,
});

export type AppConfig = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`));
  }
  const config = result.data;
  const problems: string[] = [];
  if (config.APP_ENV === 'production' && config.DATA_MODE === 'demo') {
    problems.push('DATA_MODE=demo is not allowed in production. Synthetic data must never reach production unlabelled.');
  }
  if (config.APP_ENV === 'production' && !config.ADMIN_API_TOKEN) {
    problems.push('ADMIN_API_TOKEN is required in production.');
  }
  if (config.ADMIN_API_TOKEN && config.ADMIN_API_TOKEN.length < 24) {
    problems.push('ADMIN_API_TOKEN must be at least 24 characters.');
  }
  if (problems.length) throw new ConfigError(problems);
  return config;
}

/**
 * Paid integrations need three things: their own flag, the global
 * ENABLE_PAID_APIS switch, and an approved budget above zero.
 */
/**
 * Which service hears the traveller, and with which key. 'auto' takes OpenAI
 * when its key is set, else ElevenLabs, else Google's Speech-to-Text key.
 * Null provider key means no key is set for the chosen service.
 */
export function hearingChoice(config: AppConfig): { provider: 'openai' | 'elevenlabs' | 'google'; key: string | null; keyName: string } {
  const google = config.GOOGLE_SPEECH_API_KEY || config.GOOGLE_TTS_API_KEY || null;
  const pick = config.SPOKEN_HEARING_PROVIDER === 'auto'
    ? config.OPENAI_API_KEY ? 'openai' : config.ELEVENLABS_API_KEY ? 'elevenlabs' : google ? 'google' : 'openai'
    : config.SPOKEN_HEARING_PROVIDER;
  if (pick === 'openai') return { provider: 'openai', key: config.OPENAI_API_KEY || null, keyName: 'OPENAI_API_KEY' };
  if (pick === 'elevenlabs') return { provider: 'elevenlabs', key: config.ELEVENLABS_API_KEY || null, keyName: 'ELEVENLABS_API_KEY' };
  return { provider: 'google', key: google, keyName: 'GOOGLE_SPEECH_API_KEY (or GOOGLE_TTS_API_KEY)' };
}

export function paidApiAllowed(config: AppConfig, providerFlag: boolean): { allowed: boolean; reason: string } {
  if (!providerFlag) return { allowed: false, reason: 'Provider flag is off.' };
  if (!config.ENABLE_PAID_APIS) return { allowed: false, reason: 'ENABLE_PAID_APIS is false.' };
  if (config.MONTHLY_API_BUDGET_AUD <= 0) return { allowed: false, reason: 'MONTHLY_API_BUDGET_AUD is 0. A budget must be approved first.' };
  return { allowed: true, reason: 'Paid API enabled with an approved budget.' };
}

/** Names of secrets that are set, for the admin portal. Values are never returned. */
export function credentialPresence(config: AppConfig, names: readonly string[]): Record<string, boolean> {
  const record = config as unknown as Record<string, unknown>;
  return Object.fromEntries(names.map((name) => [name, typeof record[name] === 'string' && record[name] !== '']));
}

export function corsOrigins(config: AppConfig): string[] {
  return config.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}
