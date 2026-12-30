import type {
  CongestionLevel,
  CostItem,
  DataState,
  FuelStation,
  FuelType,
  JourneyLeg,
  ParkingFacility,
  ParkingOccupancy,
  ParkingZone,
  ResponseMeta,
  ServiceAlert,
  TrafficIncident,
  TrafficSegment,
  TransportStop,
  VehiclePosition,
} from '@moveau/shared-types';
import type { AssistantAnswer, AssistantOption } from '@moveau/assistant';
import { apiUrl } from './apiBase';
import type { RoadSign } from './roadSigns';
import { recordRequest } from './diagnostics';
import type { FoodPick, FuelPick, ParkingPick, TransitOption, TripBriefing, TripDisruption, TripMode, TripModeKind } from '@moveau/trips';

export type { AssistantAnswer, AssistantOption };
export type { FoodPick, FuelPick, ParkingPick, TransitOption, TripBriefing, TripDisruption, TripMode, TripModeKind };

/** A place to eat found by name anywhere in Australia, with OpenStreetMap's id to save it by. */
export interface Eatery {
  id: string;
  name: string;
  address: string;
  location: { lng: number; lat: number };
  kind: string;
  /** Google's average rating (1 to 5) and how many people gave one; only when Google gave them. */
  rating?: number;
  ratings?: number;
}

export interface FoodSuggestions {
  onTheWay: FoodPick[];
  nearDestination: FoodPick[];
  note: string | null;
  attribution: string | null;
}

export interface TripPlanBody {
  from: { name?: string; location: { lng: number; lat: number }; stopId?: string };
  to: { name?: string; location: { lng: number; lat: number }; stopId?: string };
  at?: string;
  timeKind?: 'depart' | 'arrive';
  vehicle?: { fuelType?: FuelType; litres?: number; consumption?: number };
  food?: import('@moveau/shared-types').FoodPreferences;
  suggestFood?: boolean;
  /** Which Opal card to price fares for; Adult when left out. */
  opalCard?: import('@moveau/shared-types').OpalCard;
  /** The chosen driving route's shape (at most 80 points), so food on the way follows the road. */
  via?: Array<{ lng: number; lat: number }>;
}
export type { CongestionLevel, CostItem, DataState, FuelType, ParkingFacility, ParkingOccupancy, ParkingZone, ServiceAlert, TrafficIncident, TrafficSegment, VehiclePosition };

export interface Envelope<T> {
  data: T;
  meta: ResponseMeta;
}

export interface Indicator {
  label: string;
  description: string;
  pattern: 'solid' | 'striped' | 'outline' | 'dotted';
  tone: 'available' | 'limited' | 'full' | 'predicted' | 'unknown';
  almostFull: boolean;
}

export interface ParkingItem {
  facility: ParkingFacility;
  occupancy: ParkingOccupancy | null;
  indicator: Indicator;
  distanceMetres: number | null;
  walkingMinutes: number | null;
  /**
   * Accessible (disabled) bays at this car park: the provider's own count, or
   * what OpenStreetMap maps there. Never a live count: no feed counts them.
   * Null when nothing is known either way.
   */
  accessible?: { bays: number | null; source: string | null; liveCount: false } | null;
}

/** An accessible (disabled) parking spot from OpenStreetMap: where the bays are, never whether one is free. */
export interface AccessibleSpot {
  id: string;
  name: string;
  location: { lng: number; lat: number };
  /** 'car_park': a car park with accessible bays among its others. 'bays': a marked accessible bay or group of them by itself. */
  kind: 'car_park' | 'bays';
  /** Accessible bays mapped, or null when OpenStreetMap says there are some but not how many. */
  bays: number | null;
  totalSpaces: number | null;
  fee: boolean | null;
  operator: string | null;
  distanceMetres: number;
}

export interface PriceView {
  centsPerLitre: number;
  effectiveFrom: string;
  effectiveUntil: string | null;
  reportedAt: string | null;
  state: DataState;
  synthetic: boolean;
}

export interface FuelItem {
  station: FuelStation;
  distanceMetres: number | null;
  prices: Array<{ fuelType: FuelType; label: string; current: PriceView | null; upcoming: PriceView | null }>;
}

export type PlugKind = 'type2' | 'ccs2' | 'chademo' | 'tesla' | 'type1' | 'other';
export interface EvPlug {
  kind: PlugKind;
  name: string;
  kw: number | null;
  count: number;
}
/** What charging costs, as the operator lists it on Open Charge Map; 'not_listed' is never a guess. */
export type EvPrice = { kind: 'free' } | { kind: 'per_kwh'; min: number; max: number } | { kind: 'per_minute'; min: number; max: number } | { kind: 'not_listed' };
export interface EvCharger {
  id: string;
  name: string;
  operator: string | null;
  address: string;
  location: { lng: number; lat: number };
  plugs: EvPlug[];
  maxKw: number | null;
  price: EvPrice;
  priceText: string | null;
  operational: boolean | null;
  membership: boolean | null;
  distanceMetres: number | null;
  updatedAt: string | null;
}

export interface RankedStation {
  stationId: string;
  name: string;
  location: { lng: number; lat: number };
  centsPerLitre: number;
  detourKm: number;
  fillCostCents: number;
  detourFuelCostCents: number;
  effectiveCostCents: number;
  savingsVersusNearestCents: number;
}

export type Prediction =
  | { status: 'OK'; expectedAvailable: number; lowerAvailable: number; upperAvailable: number; probabilityAtLeastOne: number; sampleSize: number; confidence: 'low' | 'medium' | 'high'; modelVersion: string; method: string }
  | { status: 'INSUFFICIENT_DATA'; message: string; sampleSize: number; modelVersion: string };

/** The car park's live count, sent with an arrival estimate. */
export interface PredictionLive {
  available: number | null;
  capacity: number | null;
  approximate: boolean;
  state: ParkingOccupancy['state'];
  observedAt: string;
}

export interface Journey {
  id: string;
  title: string;
  kind: string;
  legs: JourneyLeg[];
  departAt: number;
  arriveAt: number;
  totalMinutes: number;
  walkingMinutes: number;
  transfers: number;
  labels: string[];
  dataState: DataState;
  parking: { facilityId: string; availableSpaces: number | null; state: DataState } | null;
  cost: { items: CostItem[]; knownSubtotalCents: number; totalCents: number | null; unknownRequired: string[]; certainty: string };
  commute: { oneWayCents: number | null; dailyCents: number | null; weeklyCents: number | null; monthlyCents: number | null; annualCents: number | null; basis: string };
}

export interface SavingsResult {
  grossSavingsCents: number;
  additionalFuelLitres: number;
  additionalFuelCostCents: number;
  additionalTollsCents: number | null;
  additionalRunningCostCents: number;
  netSavingsCents: number | null;
  breakEvenLitres: number | null;
  worthwhile: boolean | null;
  explanation: string[];
}

export interface ProviderRow {
  id: string;
  name: string;
  kind: string;
  jurisdictions: string[];
  capabilities: string[];
  paid: boolean;
  status: string;
  reason: string;
  implemented: boolean;
  verification: string;
  docsUrl: string | null;
  lastSuccessAt: string | null;
}

export type Coverage = Record<string, Record<'transport' | 'parking' | 'traffic' | 'fuel', { status: string; providers: string[] }>>;

export interface PriceSchedule {
  sku: string;
  vendor: string;
  billingUnit: string;
  currency: string;
  period: string;
  baseFee: string;
  perUnits: number;
  tiers: Array<{ upTo: number | null; unitPrice: string | null }>;
  quotationRequired: boolean;
  sourceUrl: string;
  verifiedOn: string | null;
  notes: string;
}

export interface Projection {
  monthlyActiveUsers: number;
  profile: string;
  knownByCurrency: Record<string, string>;
  knownAud: string | null;
  unknownSkus: string[];
}

export type TravelMode = 'drive' | 'walk' | 'cycle';
/** What the router optimises: the quickest route by its estimate, or the fewest kilometres. */
export type RoutePreference = 'fastest' | 'shortest';
/** Tolls on a driving route: 'allow' takes toll roads when they are quicker, 'avoid' keeps off them. */
export type TollChoice = 'allow' | 'avoid';
/**
 * What a route costs in tolls: Google's estimate in dollars for a car with an Australian toll tag,
 * 'none' when Google priced the route and found no toll, or 'tolled' when the route uses a toll road
 * but no price is known (the free router). Absent when nothing is known.
 */
export type RouteToll = { kind: 'none' } | { kind: 'estimated'; aud: number } | { kind: 'tolled' };

/** One manoeuvre of a route, with the words to show and speak. */
export interface RouteStep {
  instruction: string;
  spokenBefore: string | null;
  spokenAlert: string | null;
  spokenAfter: string | null;
  /** Valhalla manoeuvre type (1 start, 4 destination, 10 right, 15 left, ...). */
  type: number;
  streetNames: string[];
  distanceMetres: number;
  durationSeconds: number;
  startIndex: number;
  endIndex: number;
  /** The lanes of the road arriving at this manoeuvre, left to right, when the map has them marked. Driving only. */
  lanes?: RouteLane[];
}

export type LaneArrow = 'through' | 'sharp_left' | 'left' | 'slight_left' | 'slight_right' | 'right' | 'sharp_right' | 'reverse' | 'merge_left' | 'merge_right';

export interface RouteLane {
  arrows: LaneArrow[];
  /** 'take' is the lane to be in, 'ok' also gets there, 'no' does not. */
  use: 'take' | 'ok' | 'no';
  /** The arrow to follow in a lane that can be used. */
  go: LaneArrow | null;
}

export interface RouteIncident {
  incident: TrafficIncident;
  metresAlongRoute: number;
  metresFromRoute: number;
}

export type CameraKind = 'fixed' | 'red_light';

/** A fixed speed or red-light speed camera from Transport for NSW's list. */
export interface SpeedCamera {
  id: string;
  kind: CameraKind;
  road: string;
  suburb: string;
  schoolZone: boolean;
  location: { lng: number; lat: number };
}

export interface RouteCamera {
  camera: SpeedCamera;
  metresAlongRoute: number;
  metresFromRoute: number;
}

/** A stretch of the route on a road where TfNSW says mobile speed cameras operate. */
/** A stretch of a route with one posted speed limit (OpenStreetMap, through Valhalla). */
export interface SpeedZone {
  startMetres: number;
  endMetres: number;
  kmh: number;
}

export interface RouteCameraRoad {
  street: string;
  suburbs: string[];
  metresAlongRoute: number;
  lengthMetres: number;
}

export interface RouteTrafficSection {
  startIndex: number;
  endIndex: number;
  kind: 'jam' | 'roadworks' | 'closure' | 'other';
  /** 1 minor, 2 moderate, 3 major; 0 unknown. */
  magnitude: number;
  speedKmh: number | null;
  delaySeconds: number | null;
}

export interface Route {
  mode: TravelMode;
  distanceMetres: number;
  /** The routing server's estimate: with live traffic for leaving now when Google answered with traffic on. */
  durationSeconds: number;
  geometry: Array<[number, number]>;
  steps: RouteStep[];
  /** How much live traffic adds to this route, seconds (Google with traffic only). Absent means unknown, never none. */
  trafficDelaySeconds?: number;
  /** Slow stretches of the route from live traffic (TomTom), indexes into geometry. Absent means unknown, never clear roads. */
  trafficSections?: RouteTrafficSection[];
  /** The way round a jam the server found by keeping off motorways. */
  backStreets?: boolean;
  /** Live incidents on or next to the route. */
  incidents: RouteIncident[];
  /** True when the live incidents were read for this route. False or absent means not known, so an empty list is never "none". */
  incidentsChecked?: boolean;
  /** Speed and red-light cameras on the route, in the order they are reached (drivers only). */
  cameras: RouteCamera[];
  /** Roads on the route where mobile speed cameras operate (drivers only). */
  cameraRoads: RouteCameraRoad[];
  /** The legal speed limit along the route, km/h, as stretches (drivers only). A gap means unknown; older servers send none. */
  speedZones?: SpeedZone[];
  /** One per leg when the route goes through stops: its length, time, and where along the route it ends (the stop). */
  legs?: Array<{ distanceMetres: number; durationSeconds: number; endMetres: number }>;
  /** Tolls on the route (drivers only); absent when unknown. */
  toll?: RouteToll;
}

export interface Place {
  name: string;
  address: string;
  location: { lng: number; lat: number };
  kind: string | null;
  /** Transport for NSW's id for a station or stop: a trip to it is planned to the stop itself. */
  stopId?: string | null;
  /** What stops at a station or stop ('train', 'metro', 'light_rail', 'ferry', 'bus', 'coach'), when Transport for NSW says. */
  modes?: string[];
  /** Google's average rating (1 to 5) and how many people gave one; only when Google gave them. */
  rating?: number;
  ratings?: number;
  /** 'google' for a place from Google Places: the list then says "Powered by Google". */
  source?: 'google';
  /** Google's place id, so the app can ask when it is open. */
  googleId?: string;
}

/** When a Google place is open; null means Google did not say. */
export interface PlaceHours {
  openNow: boolean | null;
  nextCloseAt: number | null;
  nextOpenAt: number | null;
  businessStatus: string | null;
  week: string[];
}

export interface ProblemReport {
  kind: 'manual' | 'automatic';
  appVersion: string;
  platform: string;
  os?: string;
  screen?: string;
  summary: string;
  note?: string;
  errors?: Array<{ message: string; where?: string; count?: number; at?: string }>;
  requests?: Array<{ path: string; status?: number; ms?: number; at?: string; error?: string }>;
  checks?: Record<string, string | number | boolean | null>;
}

export interface ReportReceipt {
  received: boolean;
  receivedAt: string;
  issue: { number: number; url: string } | null;
  githubProblem: string | null;
}

/** The newest test builds, as published by the build workflows. */
export interface LatestBuilds {
  android: { version: string; build: number; url: string; sha256: string | null; size: number | null; publishedAt: string | null } | null;
  ios: { version: string; build: number; sourceUrl: string; publishedAt: string | null } | null;
}

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export { apiUrl };

/** Shown when the server can't be reached. The test server sleeps when idle and takes up to a minute to wake. */
export const SERVER_UNREACHABLE = "Can't reach the MoveAU server. If nobody has used it for a while it takes up to a minute to wake up, so try again shortly.";

/** Shown when the server's gateway answers but the server behind it does not (502, 503, 504). */
export const SERVER_NOT_ANSWERING = "MoveAU's server isn't answering just now. Try again in a moment.";

/** How long to wait before asking a busy server once more. */
export const BUSY_RETRY_MS = 1_500;

/** The words for a failed answer that came without a message of its own. */
const failureWords = (status: number) => (status === 502 || status === 503 || status === 504 ? SERVER_NOT_ANSWERING : `Request failed (${status}).`);

async function request<T>(path: string, init: RequestInit = {}): Promise<Envelope<T>> {
  const started = Date.now();
  let response: Response;
  try {
    const ask = () => fetch(apiUrl(path), { ...init, headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers } });
    response = await ask();
    // A server that says it is busy is asked once more, for a plain read only (asking twice changes nothing there).
    if (response.status === 503 && (!init.method || init.method === 'GET') && !init.signal?.aborted) {
      await new Promise((resolve) => setTimeout(resolve, BUSY_RETRY_MS));
      response = await ask();
    }
  } catch {
    // fetch only rejects when no answer came back at all (offline, or the server is still starting).
    recordRequest({ path, status: 0, ms: Date.now() - started, error: 'no answer' });
    throw new ApiRequestError(0, SERVER_UNREACHABLE);
  }
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  const message = response.ok ? undefined : (body?.error?.message ?? failureWords(response.status));
  recordRequest({ path, status: response.status, ms: Date.now() - started, error: message });
  if (!response.ok) throw new ApiRequestError(response.status, message!);
  return body as Envelope<T>;
}

/** Whether the server reads answers in a natural (neural) voice, and which. */
export interface VoiceStatus {
  available: boolean;
  reason: string | null;
  provider: 'google' | 'elevenlabs' | null;
  voice: string | null;
  model?: string | null;
  maxCharacters: number;
  /** Whether the server turns recorded speech into text (cloud hearing), and its limits. */
  hearing?: { available: boolean; reason: string | null; provider: 'openai' | 'elevenlabs' | 'google' | null; model: string | null; maxSeconds: number; maxBytes: number };
}

/** What the server heard in a recording: the words, then other readings of them. */
export interface Heard {
  text: string;
  alternatives: string[];
  provider: 'openai' | 'elevenlabs' | 'google';
  model: string;
}

/**
 * Cloud hearing: sends one recording of speech to the server, which hands it
 * to the speech-to-text service, and gets the words back. Only the audio and
 * its length go; nothing is stored. Throws when hearing is off or failed, so
 * the phone's own recogniser can listen instead.
 */
export async function hearAudio(audio: Blob, seconds: number): Promise<Heard> {
  const started = Date.now();
  const path = '/voice/hear';
  let response: Response;
  try {
    response = await fetch(apiUrl(path), { method: 'POST', headers: { 'Content-Type': audio.type || 'application/octet-stream', 'X-MoveAU-Audio-Seconds': String(Math.max(1, Math.round(seconds))) }, body: audio });
  } catch {
    recordRequest({ path, status: 0, ms: Date.now() - started, error: 'no answer' });
    throw new ApiRequestError(0, SERVER_UNREACHABLE);
  }
  const body = (await response.json().catch(() => null)) as { data?: Heard; error?: { message?: string } } | null;
  if (!response.ok || !body?.data) {
    const message = body?.error?.message ?? failureWords(response.status);
    recordRequest({ path, status: response.status, ms: Date.now() - started, error: message });
    throw new ApiRequestError(response.status, message);
  }
  recordRequest({ path, status: response.status, ms: Date.now() - started });
  return body.data;
}

/** The natural voice reading `text`: MP3 bytes. Throws when the voice is off or failed, so the phone's own voice can read instead. */
export async function speakAudio(text: string): Promise<Blob> {
  const started = Date.now();
  const path = '/voice/speak';
  let response: Response;
  try {
    response = await fetch(apiUrl(path), { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg' }, body: JSON.stringify({ text }) });
  } catch {
    recordRequest({ path, status: 0, ms: Date.now() - started, error: 'no answer' });
    throw new ApiRequestError(0, SERVER_UNREACHABLE);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    const message = body?.error?.message ?? failureWords(response.status);
    recordRequest({ path, status: response.status, ms: Date.now() - started, error: message });
    throw new ApiRequestError(response.status, message);
  }
  recordRequest({ path, status: response.status, ms: Date.now() - started });
  return response.blob();
}

/** Anonymous, aggregate usage for the owner's dashboard. No identifier, IP or precise location; small areas are held back. */
export interface UsageDemographics {
  sinceDate: string;
  days: number;
  total: number;
  areas: Array<{ state: string; region: string; count: number }>;
  smallAreas: { groups: number; count: number };
  platforms: Array<{ platform: string; count: number }>;
  versions: Array<{ version: string; count: number }>;
  byDay: Array<{ date: string; count: number }>;
}

export const api = {
  voiceStatus: () => request<VoiceStatus>('/voice/status'),
  placeHours: (googleId: string) => request<PlaceHours>(`/places/hours?id=${encodeURIComponent(googleId)}`),
  meta: () => request<{ version: string; dataMode: string; store: string; environment: string }>('/meta'),
  parkingNearby: (lng: number, lat: number, radius = 2500, categories?: string) =>
    request<ParkingItem[]>(`/parking/nearby?lng=${lng}&lat=${lat}&radius=${radius}${categories ? `&categories=${categories}` : ''}`),
  facility: (id: string) => request<ParkingItem>(`/parking/facilities/${encodeURIComponent(id)}`),
  accessibleParking: (lng: number, lat: number, radius = 2500) => request<AccessibleSpot[]>(`/parking/accessible?lng=${lng}&lat=${lat}&radius=${Math.min(20_000, Math.round(radius))}`),
  prediction: (id: string, arriveAt: string) =>
    request<{ facilityId: string; arriveAt: string; prediction: Prediction; live?: PredictionLive | null; note?: string | null }>(`/parking/facilities/${encodeURIComponent(id)}/prediction?arriveAt=${encodeURIComponent(arriveAt)}`),
  history: (id: string, hours = 24) => request<{ readings: Array<{ observedAt: string; available: number }> }>(`/parking/facilities/${encodeURIComponent(id)}/history?hours=${hours}`),
  fuelStations: (lng: number, lat: number, radius = 15000, fuelType?: FuelType) =>
    request<FuelItem[]>(`/fuel/stations?lng=${lng}&lat=${lat}&radius=${radius}${fuelType ? `&fuelType=${fuelType}` : ''}`),
  cheapest: (lng: number, lat: number, fuelType: FuelType, litres: number, consumption: number, radius = 15000) =>
    request<{ stations: RankedStation[] }>(`/fuel/cheapest?lng=${lng}&lat=${lat}&radius=${radius}&fuelType=${fuelType}&litres=${litres}&consumption=${consumption}`),
  evChargers: (lng: number, lat: number, radius = 10_000) => request<{ chargers: EvCharger[] }>(`/ev/chargers?lng=${lng}&lat=${lat}&radius=${Math.max(500, Math.min(50_000, Math.round(radius)))}`),
  roadSigns: (x: number, y: number) => request<{ signs: RoadSign[] }>(`/road-signs?x=${x}&y=${y}`),
  /** The speed limits along a driving route's line, for a route that came without them. */
  speedLimits: (geometry: Array<[number, number]>) => request<{ speedZones: SpeedZone[] }>('/directions/speed-limits', { method: 'POST', body: JSON.stringify({ geometry }) }),
  savings: (input: Record<string, number | null>) => request<SavingsResult>('/fuel/savings', { method: 'POST', body: JSON.stringify(input) }),
  incidents: (bbox?: string) => request<TrafficIncident[]>(`/traffic/incidents${bbox ? `?bbox=${bbox}` : ''}`),
  flow: (bbox?: string) =>
    request<{ segments: TrafficSegment[]; legend: Record<CongestionLevel, { colour: string; dash: number[]; symbol: string; label: string }> }>(`/traffic/flow${bbox ? `?bbox=${bbox}` : ''}`),
  vehicles: (bbox?: string, modes?: string[]) => {
    const query = new URLSearchParams();
    if (bbox) query.set('bbox', bbox);
    if (modes?.length) query.set('modes', modes.join(','));
    const text = query.toString();
    return request<VehiclePosition[]>(`/transport/vehicles${text ? `?${text}` : ''}`);
  },
  stops: (lng: number, lat: number, radius = 20000) => request<Array<TransportStop & { distanceMetres: number }>>(`/transport/stops?lng=${lng}&lat=${lat}&radius=${radius}`),
  alerts: () => request<ServiceAlert[]>('/transport/alerts'),
  demoCommute: (sortBy?: string) => request<{ journeys: Journey[]; excluded: Array<{ id: string; reason: string }>; notes: string[] }>(`/journeys/demo-commute${sortBy ? `?sortBy=${sortBy}` : ''}`),
  providers: () => request<ProviderRow[]>('/providers'),
  coverage: () => request<Coverage>('/providers/coverage'),
  register: () => request<PriceSchedule[]>('/costs/register'),
  projections: () => request<Projection[]>('/costs/projections'),
  /** Ask MoveAU. `near` is sent only when the traveller chose to share their location. */
  planTrip: (body: TripPlanBody) => request<TripBriefing>('/trips/plan', { method: 'POST', body: JSON.stringify(body) }),
  assistant: (body: { text: string; near?: { lng: number; lat: number }; defaults?: { fuelType: FuelType; litres: number; consumption: number }; food?: import('@moveau/shared-types').FoodPreferences; suggestFood?: boolean; opalCard?: import('@moveau/shared-types').OpalCard }) =>
    request<AssistantAnswer>('/assistant/query', { method: 'POST', body: JSON.stringify(body) }),
  /** Routes from A to B with turn-by-turn steps, the live incidents and the cameras on the way. `avoid` keeps the route away from closures. */
  /** Refresh: the server fetches car park counts, fuel prices, incidents and vehicles from their providers now. */
  refreshFeeds: () => request<{ feeds: Array<{ jobId: string; capability: string; status: 'updated' | 'recent' | 'busy' | 'quota' | 'failed'; fetchedAt: string | null }> }>('/refresh', { method: 'POST' }),
  directions: (body: { from: { lng: number; lat: number }; to: { lng: number; lat: number }; via?: Array<{ lng: number; lat: number }>; mode: TravelMode; alternatives?: boolean; preference?: RoutePreference; tolls?: TollChoice; avoid?: Array<{ lng: number; lat: number }>; fresh?: boolean; heading?: number; purpose?: 'plan' | 'reroute' | 'recheck' }) =>
    request<{ routes: Route[] }>('/directions', { method: 'POST', body: JSON.stringify(body) }),
  /** Three places to eat on the way (a driving route's shape) and three near the destination. Preferences are sent only with the request. */
  foodSuggest: (body: { along?: Array<{ lng: number; lat: number }>; near?: { lng: number; lat: number }; at?: string; minutes?: number; food?: import('@moveau/shared-types').FoodPreferences }) =>
    request<FoodSuggestions>('/trips/food', { method: 'POST', body: JSON.stringify(body) }),
  /** Restaurants, cafes and other places to eat, by name, anywhere in Australia. `near` ranks nearby ones first; the server rounds it to about 1 km. */
  foodSearch: (q: string, near?: { lng: number; lat: number } | null) =>
    request<Eatery[]>(`/food/search?q=${encodeURIComponent(q)}${near ? `&lng=${near.lng.toFixed(3)}&lat=${near.lat.toFixed(3)}` : ''}`),
  /** Places and addresses in Australia. `near` ranks nearby results first; the server rounds it to about 1 km. */
  places: (q: string, near?: { lng: number; lat: number } | null) =>
    request<Place[]>(`/places/search?q=${encodeURIComponent(q)}${near ? `&lng=${near.lng.toFixed(3)}&lat=${near.lat.toFixed(3)}` : ''}`),
  report: (report: ProblemReport) => request<ReportReceipt>('/reports', { method: 'POST', body: JSON.stringify(report) }),
  /** Anonymous, aggregate usage count for a coarse area (opt-in). Sends no identifier and no precise location. */
  usagePing: (body: { platform: string; state?: string; region?: string; version?: string }) => request<{ recorded: boolean }>('/usage/ping', { method: 'POST', body: JSON.stringify(body) }),
  latestBuilds: () => request<LatestBuilds>('/app/latest'),
  admin: <T,>(path: string, token: string) => request<T>(`/admin/${path}`, { headers: { Authorization: `Bearer ${token}` } }),
};
