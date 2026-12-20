import { hearingChoice, type AppConfig } from '@moveau/configuration';
import type { Capability, Jurisdiction, ProviderDescriptor, ProviderStatus } from '@moveau/shared-types';
import { JURISDICTIONS } from '@moveau/shared-types';
import { createDemoAdapter } from './demo';
import { createMelbourneParkingAdapter } from './melbourne-parking';
import { sharedTfnswBudget } from './shared-budget';
import { createFuelcheckAdapter } from './nsw-fuelcheck';
import { createTfnswCarparkAdapter } from './tfnsw-carpark';
import { createTfnswHazardsAdapter } from './tfnsw-hazards';
import { createTfnswVehiclesAdapter } from './tfnsw-vehicles';
import type { ProviderAdapter } from './types';

/**
 * Researched providers without an adapter yet. Sources are the official portals
 * identified in the v0.1 provider review (4 Dec 2026). None is connected.
 */
function planned(id: string, name: string, kind: ProviderDescriptor['kind'], jurisdictions: Jurisdiction[], capabilities: Capability[], docsUrl: string, notes: string, extra: Partial<ProviderDescriptor> = {}): ProviderDescriptor {
  return {
    id, name, kind, jurisdictions, capabilities, credentialEnvVars: [], enableFlag: null, paid: false, docsUrl, pricingUrl: null,
    licence: null, attribution: null, refreshSeconds: null, quota: null, verification: 'UNVERIFIED', notes, ...extra,
  };
}

export const PLANNED_PROVIDERS: ProviderDescriptor[] = [
  planned('tfnsw-trip-planner', 'TfNSW Trip Planner and Stop Finder', 'government', ['NSW'], ['transport.trip_planner', 'transport.static'], 'https://opendata.transport.nsw.gov.au/developers/documentation', 'Phase 2. Shares the TfNSW key quota.', { credentialEnvVars: ['TFNSW_API_KEY'] }),
  planned('tfnsw-gtfs-static', 'TfNSW GTFS static timetables', 'government', ['NSW'], ['transport.static'], 'https://opendata.transport.nsw.gov.au/developers/documentation', 'Phase 2. Large ZIP; download daily, not per request.', { credentialEnvVars: ['TFNSW_API_KEY'] }),
  planned('tfnsw-trip-updates', 'TfNSW GTFS-Realtime trip updates and alerts', 'government', ['NSW'], ['transport.trip_updates', 'transport.alerts'], 'https://opendata.transport.nsw.gov.au/developers/documentation', 'Phase 2. Decoder and schedule join are built and tested; feed paths to confirm.', { credentialEnvVars: ['TFNSW_API_KEY'] }),
  planned('transport-victoria', 'Transport Victoria open data (GTFS, disruptions)', 'government', ['VIC'], ['transport.static', 'transport.trip_updates', 'traffic.incidents'], 'https://opendata.transport.vic.gov.au/', 'Phase 4. KeyID and licence terms identified.', { credentialEnvVars: ['VIC_TRANSPORT_API_KEY'] }),
  planned('translink-qld', 'Translink Queensland GTFS and GTFS-RT', 'government', ['QLD'], ['transport.static', 'transport.vehicle_positions', 'transport.trip_updates'], 'https://translink.com.au/about-translink/open-data', 'Phase 4.'),
  planned('qldtraffic', 'QLDTraffic GeoJSON', 'government', ['QLD'], ['traffic.incidents'], 'https://qldtraffic.qld.gov.au/more/Developers-and-Data/index.html', 'Phase 4.'),
  planned('transperth', 'Transperth spatial data', 'government', ['WA'], ['transport.static'], 'https://www.transperth.wa.gov.au/About/Spatial-Data-Access', 'Phase 4. PTA terms apply.', { credentialEnvVars: ['WA_TRANSPORT_API_KEY'] }),
  planned('adelaide-metro', 'Adelaide Metro developer data', 'government', ['SA'], ['transport.static', 'transport.vehicle_positions'], 'https://www.adelaidemetro.com.au/developer-info', 'Phase 4.', { credentialEnvVars: ['SA_TRANSPORT_API_KEY'] }),
  planned('metro-tasmania', 'Tasmanian GTFS', 'government', ['TAS'], ['transport.static'], 'https://www.transport.tas.gov.au/public_transport/gtfs-data', 'Phase 4. Static only identified.'),
  planned('transport-canberra', 'Transport Canberra developer data', 'government', ['ACT'], ['transport.static', 'transport.vehicle_positions'], 'https://www.transport.act.gov.au/contact-us/information-for-developers', 'Phase 4.', { credentialEnvVars: ['ACT_TRANSPORT_API_KEY'] }),
  planned('nt-bus', 'NT bus timetable data', 'government', ['NT'], ['transport.static'], 'https://dli.nt.gov.au/data/bus-timetable-data-and-geographic-information', 'Phase 4. Static ZIPs passed parser validation in v0.1.'),
  planned('vic-servo-saver', 'Victoria Servo Saver public API', 'government', ['VIC'], ['fuel.prices'], 'https://www.service.vic.gov.au/find-services/transport-and-driving/servo-saver/help-centre/servo-saver-public-api', 'Phase 4.', { credentialEnvVars: ['VIC_FUEL_API_KEY'] }),
  planned('qld-fuel', 'Queensland fuel price reporting', 'government', ['QLD'], ['fuel.prices'], 'https://www.treasury.qld.gov.au/research-and-publications/fuel-price-data/', 'Phase 4. Confirm subscriber entitlement.', { credentialEnvVars: ['QLD_FUEL_API_KEY'] }),
  planned('wa-fuelwatch', 'WA FuelWatch', 'government', ['WA'], ['fuel.prices'], 'https://www.fuelwatch.wa.gov.au/about/works', 'Phase 4. Effective-window logic (06:00 AWST) is built and tested.'),
  planned('sa-fuel', 'SA fuel pricing information scheme', 'government', ['SA'], ['fuel.prices'], 'https://www.sa.gov.au/topics/driving-and-transport/fuel-pricing/fuel-price-reporting', 'Phase 4.', { credentialEnvVars: ['SA_FUEL_API_KEY'] }),
  planned('myfuel-nt', 'MyFuel NT', 'government', ['NT'], ['fuel.prices'], 'https://consumeraffairs.nt.gov.au/myfuel-nt', 'Phase 4. Confirm a licensed bulk feed.', { credentialEnvVars: ['NT_FUEL_API_KEY'] }),
  planned('private-parking-operators', 'Private parking operators (Wilson, Secure, Care Park, First, Parkopedia, EasyPark)', 'operator', [...JURISDICTIONS], ['parking.facilities', 'parking.occupancy'], 'Commercial agreement required', 'Phase 5. No public APIs confirmed. Needs written feed and display terms.', { credentialEnvVars: ['PARKOPEDIA_API_KEY', 'WILSON_PARKING_API_KEY', 'SECURE_PARKING_API_KEY', 'CARE_PARK_API_KEY'], enableFlag: 'ENABLE_PRIVATE_PARKING', paid: true }),
  planned('satellite-imagery', 'Satellite imagery (Planet, Vantor, Airbus, SkyFi)', 'commercial', [...JURISDICTIONS], ['imagery.basemap', 'imagery.tasking'], 'https://www.planet.com/pricing/satellite-tasking/', 'Phase 6. Disabled by default; no order without approval. Cannot see underground parking.', { credentialEnvVars: ['PLANET_API_KEY', 'SATELLITE_PROVIDER_API_KEY'], enableFlag: 'ENABLE_SATELLITE_TASKING', paid: true }),
];

/** Builds every implemented adapter. The TfNSW adapters share one daily request budget, as they share one key quota. */
export function createAdapters(): ProviderAdapter[] {
  const tfnsw = sharedTfnswBudget();
  return [
    createDemoAdapter(),
    createTfnswCarparkAdapter({ budget: tfnsw }),
    createTfnswHazardsAdapter({ budget: tfnsw }),
    createTfnswVehiclesAdapter({ group: 'rail', budget: tfnsw }),
    createTfnswVehiclesAdapter({ group: 'sydney', budget: tfnsw }),
    createTfnswVehiclesAdapter({ group: 'regional', budget: tfnsw }),
    createFuelcheckAdapter(),
    createMelbourneParkingAdapter(),
  ];
}

/**
 * Claude, used by Ask MoveAU to understand requests. It is not a data
 * provider: it never supplies parking, fuel, traffic or timetable values.
 */
export const AI_ASSISTANT_DESCRIPTOR: ProviderDescriptor = {
  id: 'anthropic-claude', name: 'Anthropic Claude (Ask MoveAU understanding)', kind: 'commercial', jurisdictions: [...JURISDICTIONS], capabilities: ['ai.language'],
  credentialEnvVars: ['ANTHROPIC_API_KEY'], enableFlag: 'ENABLE_AI_ASSISTANT', paid: true,
  docsUrl: 'https://platform.claude.com/docs/en/build-with-claude/structured-outputs', pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
  licence: null, attribution: null, refreshSeconds: null, quota: null, verification: 'UNVERIFIED',
  notes: 'Turns the words of a request into a structured query. Answers are built from MoveAU data, never written by the model. Off by default; the free built-in parser is used instead.',
};

export const SPOKEN_VOICE_DESCRIPTOR: ProviderDescriptor = {
  id: 'spoken-voice', name: 'Natural voice and cloud hearing (OpenAI speech-to-text, Google Cloud Text-to-Speech and Speech-to-Text, or ElevenLabs)', kind: 'commercial', jurisdictions: [...JURISDICTIONS], capabilities: ['ai.language'],
  credentialEnvVars: ['GOOGLE_TTS_API_KEY', 'GOOGLE_SPEECH_API_KEY', 'ELEVENLABS_API_KEY'], enableFlag: 'ENABLE_SPOKEN_VOICE', paid: true,
  docsUrl: 'https://cloud.google.com/text-to-speech/docs', pricingUrl: 'https://cloud.google.com/text-to-speech/pricing',
  licence: null, attribution: null, refreshSeconds: null, quota: null, verification: 'UNVERIFIED',
  notes: 'Reads answers aloud in a human-sounding neural voice, and (ENABLE_SPOKEN_HEARING) transcribes what is said to the microphone. Only the words of the answer, or the recording, are sent. Off by default; the phone\'s own voice and recogniser work instead.',
};

export const GOOGLE_PLACES_DESCRIPTOR: ProviderDescriptor = {
  id: 'google-places', name: 'Google Places (restaurant search)', kind: 'commercial', jurisdictions: [...JURISDICTIONS], capabilities: ['places.food'],
  credentialEnvVars: ['GOOGLE_MAPS_API_KEY'], enableFlag: 'ENABLE_GOOGLE_PLACES', paid: true,
  docsUrl: 'https://developers.google.com/maps/documentation/places/web-service/text-search', pricingUrl: 'https://developers.google.com/maps/billing-and-pricing/pricing',
  licence: null, attribution: 'Powered by Google', refreshSeconds: null, quota: null, verification: 'UNVERIFIED',
  notes: 'Finds a restaurant by name anywhere in Australia (Text Search). Only the words typed and a rounded position are sent. Off by default; OpenStreetMap (Photon) answers instead.',
};

export function googlePlacesStatus(config: AppConfig): { status: ProviderStatus; reason: string } {
  if (!config.ENABLE_GOOGLE_PLACES) return { status: 'DISABLED', reason: 'ENABLE_GOOGLE_PLACES is false. Restaurant search uses OpenStreetMap.' };
  if (!config.GOOGLE_MAPS_API_KEY) return { status: 'MISSING_CREDENTIALS', reason: 'ENABLE_GOOGLE_PLACES is on but GOOGLE_MAPS_API_KEY is missing.' };
  if (!config.ENABLE_PAID_APIS) return { status: 'DISABLED', reason: 'ENABLE_PAID_APIS is false.' };
  if (config.MONTHLY_API_BUDGET_AUD <= 0) return { status: 'DISABLED', reason: 'MONTHLY_API_BUDGET_AUD is 0. A budget must be approved first.' };
  if (config.GOOGLE_PLACES_MONTHLY_SEARCHES === 0) return { status: 'DISABLED', reason: 'GOOGLE_PLACES_MONTHLY_SEARCHES is 0.' };
  return { status: 'CONNECTED', reason: 'Google Places is configured. Connection is confirmed on the first successful search.' };
}

/**
 * TomTom routing on live traffic (drivers, when Google's directions are off or refused) and traffic incidents for every
 * state. Free use approved by the owner (issue #8): monthly caps keep it inside TomTom's free allowances, so it needs no
 * paid budget. CONNECTED is confirmed on the first answer, which sets lastSuccessAt.
 */
export const TOMTOM_DESCRIPTOR: ProviderDescriptor = {
  id: 'tomtom-traffic', name: 'TomTom routing on live traffic, and traffic incidents', kind: 'commercial', jurisdictions: [...JURISDICTIONS], capabilities: ['traffic.routing', 'traffic.flow', 'traffic.incidents'],
  credentialEnvVars: ['TOMTOM_API_KEY'], enableFlag: 'ENABLE_TOMTOM_TRAFFIC', paid: false,
  docsUrl: 'https://docs.tomtom.com/', pricingUrl: 'https://docs.tomtom.com/pricing',
  licence: 'TomTom developer terms', attribution: '© TomTom', refreshSeconds: 300, quota: null, verification: 'UNVERIFIED',
  notes: 'Driving routes with live traffic and the slow stretches marked, and incidents for every state (merged with Transport for NSW, whose wording wins). Capped per month inside the free allowances (routing 18,000 of 20,000; incidents 2,200 of 2,500), spread evenly over the days, with a daily backstop. Only trip points or a map box are sent.',
};

export function tomtomStatus(config: AppConfig): { status: ProviderStatus; reason: string } {
  if (!config.ENABLE_TOMTOM_TRAFFIC) return { status: 'DISABLED', reason: 'ENABLE_TOMTOM_TRAFFIC is false.' };
  if (!config.TOMTOM_API_KEY) return { status: 'MISSING_CREDENTIALS', reason: 'TOMTOM_API_KEY is missing.' };
  if (config.TOMTOM_DAILY_REQUESTS === 0) return { status: 'DISABLED', reason: 'TOMTOM_DAILY_REQUESTS is 0.' };
  return { status: 'CONNECTED', reason: `TomTom is configured within its free allowances: ${config.TOMTOM_ROUTING_MONTHLY_REQUESTS} routes and ${config.TOMTOM_INCIDENTS_MONTHLY_REQUESTS} incident lookups a month at most, spread over the days. Connection is confirmed on the first answer.` };
}

export function spokenVoiceStatus(config: AppConfig): { status: ProviderStatus; reason: string } {
  if (!config.ENABLE_SPOKEN_VOICE) return { status: 'DISABLED', reason: 'ENABLE_SPOKEN_VOICE is false. The phone\'s own voice reads answers.' };
  const key = config.SPOKEN_VOICE_PROVIDER === 'google' ? config.GOOGLE_TTS_API_KEY : config.ELEVENLABS_API_KEY;
  if (!key) return { status: 'MISSING_CREDENTIALS', reason: `ENABLE_SPOKEN_VOICE is on but ${config.SPOKEN_VOICE_PROVIDER === 'google' ? 'GOOGLE_TTS_API_KEY' : 'ELEVENLABS_API_KEY'} is missing.` };
  if (!config.ENABLE_PAID_APIS) return { status: 'DISABLED', reason: 'ENABLE_PAID_APIS is false.' };
  if (config.MONTHLY_API_BUDGET_AUD <= 0) return { status: 'DISABLED', reason: 'MONTHLY_API_BUDGET_AUD is 0. A budget must be approved first.' };
  if (config.SPOKEN_VOICE_MONTHLY_CHARACTERS === 0) return { status: 'DISABLED', reason: 'SPOKEN_VOICE_MONTHLY_CHARACTERS is 0.' };
  return { status: 'CONNECTED', reason: `${config.SPOKEN_VOICE_PROVIDER === 'google' ? 'Google Cloud Text-to-Speech' : 'ElevenLabs'} is configured. Connection is confirmed on the first successful request.` };
}

export function spokenHearingStatus(config: AppConfig): { status: ProviderStatus; reason: string } {
  if (!config.ENABLE_SPOKEN_HEARING) return { status: 'DISABLED', reason: 'ENABLE_SPOKEN_HEARING is false. The phone\'s own recogniser listens.' };
  const choice = hearingChoice(config);
  if (!choice.key) return { status: 'MISSING_CREDENTIALS', reason: `ENABLE_SPOKEN_HEARING is on but ${choice.keyName} is missing. The phone's own recogniser listens.` };
  if (!config.ENABLE_PAID_APIS) return { status: 'DISABLED', reason: 'ENABLE_PAID_APIS is false.' };
  if (config.MONTHLY_API_BUDGET_AUD <= 0) return { status: 'DISABLED', reason: 'MONTHLY_API_BUDGET_AUD is 0. A budget must be approved first.' };
  if (config.SPOKEN_HEARING_MONTHLY_SECONDS === 0) return { status: 'DISABLED', reason: 'SPOKEN_HEARING_MONTHLY_SECONDS is 0.' };
  return { status: 'CONNECTED', reason: `${choice.provider === 'openai' ? 'OpenAI speech-to-text (as in ChatGPT)' : choice.provider === 'google' ? 'Google Cloud Speech-to-Text' : 'ElevenLabs Scribe'} is configured. Connection is confirmed on the first successful request.` };
}

export function aiAssistantStatus(config: AppConfig): { status: ProviderStatus; reason: string } {
  if (!config.ENABLE_AI_ASSISTANT) return { status: 'DISABLED', reason: 'ENABLE_AI_ASSISTANT is false. Ask MoveAU uses the free built-in parser.' };
  if (!config.ANTHROPIC_API_KEY) return { status: 'MISSING_CREDENTIALS', reason: 'ENABLE_AI_ASSISTANT is on but ANTHROPIC_API_KEY is missing.' };
  if (!config.ENABLE_PAID_APIS) return { status: 'DISABLED', reason: 'ENABLE_PAID_APIS is false.' };
  if (config.MONTHLY_API_BUDGET_AUD <= 0) return { status: 'DISABLED', reason: 'MONTHLY_API_BUDGET_AUD is 0. A budget must be approved first.' };
  if (config.AI_ASSISTANT_MONTHLY_REQUEST_LIMIT === 0) return { status: 'DISABLED', reason: 'AI_ASSISTANT_MONTHLY_REQUEST_LIMIT is 0.' };
  return { status: 'CONNECTED', reason: `Claude (${config.AI_ASSISTANT_MODEL}) is configured. Connection is confirmed on the first successful request.` };
}

export interface RegistryEntry {
  descriptor: ProviderDescriptor;
  status: ProviderStatus;
  reason: string;
  implemented: boolean;
}

export function registryEntries(adapters: ProviderAdapter[], config: AppConfig): RegistryEntry[] {
  return [
    ...adapters.map((adapter) => ({ descriptor: adapter.descriptor, ...adapter.configuredStatus(config), implemented: true })),
    { descriptor: AI_ASSISTANT_DESCRIPTOR, ...aiAssistantStatus(config), implemented: true },
    { descriptor: SPOKEN_VOICE_DESCRIPTOR, ...spokenVoiceStatus(config), implemented: true },
    { descriptor: GOOGLE_PLACES_DESCRIPTOR, ...googlePlacesStatus(config), implemented: true },
    { descriptor: TOMTOM_DESCRIPTOR, ...tomtomStatus(config), implemented: true },
    ...PLANNED_PROVIDERS.map((descriptor) => ({ descriptor, status: 'NOT_IMPLEMENTED' as const, reason: descriptor.notes, implemented: false })),
  ];
}

export type CoverageCell = { status: 'LIVE' | 'CONFIGURED' | 'DEMO' | 'BUILT_NOT_ENABLED' | 'PLANNED' | 'NONE'; providers: string[] };
export type CoverageGroup = 'transport' | 'parking' | 'traffic' | 'fuel';

const GROUP_OF: Record<Capability, CoverageGroup | null> = {
  'transport.static': 'transport', 'transport.vehicle_positions': 'transport', 'transport.trip_updates': 'transport', 'transport.alerts': 'transport', 'transport.trip_planner': 'transport',
  'parking.facilities': 'parking', 'parking.occupancy': 'parking', 'parking.street_sensors': 'parking',
  'traffic.incidents': 'traffic', 'traffic.flow': 'traffic', 'traffic.routing': 'traffic', 'fuel.prices': 'fuel',
  'maps.tiles': null, 'maps.geocoding': null, 'imagery.basemap': null, 'imagery.tasking': null, 'ai.language': null, 'places.food': null,
};

const RANK: Record<CoverageCell['status'], number> = { NONE: 0, PLANNED: 1, BUILT_NOT_ENABLED: 2, DEMO: 3, CONFIGURED: 4, LIVE: 5 };

/**
 * Jurisdiction x feature coverage. LIVE requires a recent successful fetch,
 * which the caller supplies; configuration alone only reaches CONFIGURED.
 */
export function coverageMatrix(entries: RegistryEntry[], liveProviderIds: Set<string> = new Set()): Record<Jurisdiction, Record<CoverageGroup, CoverageCell>> {
  const empty = (): CoverageCell => ({ status: 'NONE', providers: [] });
  const matrix = Object.fromEntries(
    JURISDICTIONS.map((jurisdiction) => [jurisdiction, { transport: empty(), parking: empty(), traffic: empty(), fuel: empty() }]),
  ) as Record<Jurisdiction, Record<CoverageGroup, CoverageCell>>;
  for (const entry of entries) {
    const status: CoverageCell['status'] = liveProviderIds.has(entry.descriptor.id) ? 'LIVE'
      : entry.status === 'CONNECTED' ? 'CONFIGURED'
      : entry.status === 'DEMO' ? 'DEMO'
      : entry.implemented ? 'BUILT_NOT_ENABLED' : 'PLANNED';
    const groups = new Set(entry.descriptor.capabilities.map((capability) => GROUP_OF[capability]).filter((group): group is CoverageGroup => group !== null));
    for (const jurisdiction of entry.descriptor.jurisdictions) {
      for (const group of groups) {
        const cell = matrix[jurisdiction][group];
        cell.providers.push(entry.descriptor.id);
        if (RANK[status] > RANK[cell.status]) cell.status = status;
      }
    }
  }
  return matrix;
}
