/**
 * Shared MoveAU domain vocabulary.
 *
 * Rules that every package follows:
 * - Unknown values are `null`, never zero. A missing price is not free and a
 *   missing occupancy is not an empty car park.
 * - Every observation carries its source and timestamps, so the interface can
 *   show where a number came from and how old it is.
 * - Synthetic (demo) data is flagged at the source level and the API refuses to
 *   mix it with live data without saying so.
 */

export const JURISDICTIONS = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'] as const;
export type Jurisdiction = (typeof JURISDICTIONS)[number];

/** IANA time zone used for display in each jurisdiction's capital. */
export const JURISDICTION_TIME_ZONES: Record<Jurisdiction, string> = {
  NSW: 'Australia/Sydney',
  VIC: 'Australia/Melbourne',
  QLD: 'Australia/Brisbane',
  WA: 'Australia/Perth',
  SA: 'Australia/Adelaide',
  TAS: 'Australia/Hobart',
  ACT: 'Australia/Sydney',
  NT: 'Australia/Darwin',
};

/** WGS84 coordinate. */
export interface LngLat {
  lng: number;
  lat: number;
}

export interface BoundingBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

/**
 * How trustworthy a value is. These are the classifications from the master
 * requirements (section 28) plus CANCELLED for transport services.
 */
export const DATA_STATES = [
  'LIVE',
  'SCHEDULED',
  'ESTIMATED',
  'REPORTED',
  'COMMUNITY_REPORTED',
  'STALE',
  'CANCELLED',
  'UNKNOWN',
  'UNAVAILABLE',
] as const;
export type DataState = (typeof DATA_STATES)[number];

/** Where an observation came from. Timestamps are ISO 8601 strings in UTC. */
export interface SourceInfo {
  providerId: string;
  providerName: string;
  /** True for demonstration data. The UI must label it. */
  synthetic: boolean;
  /** When the provider says the value was true. */
  observedAt: string | null;
  /** When the provider says the value takes effect (fuel price windows). */
  effectiveAt?: string | null;
  /** When MoveAU received it. */
  ingestedAt: string;
  attribution?: string | null;
  licence?: string | null;
}

// ---------------------------------------------------------------------------
// Public transport
// ---------------------------------------------------------------------------

export const TRANSPORT_MODES = ['train', 'metro', 'bus', 'ferry', 'light_rail', 'coach', 'replacement_bus'] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

export interface TransportStop {
  id: string;
  providerId: string;
  name: string;
  location: LngLat;
  modes: TransportMode[];
  parentStationId: string | null;
  platformCode: string | null;
  wheelchairAccessible: boolean | null;
}

export interface Departure {
  tripId: string;
  routeId: string;
  routeShortName: string;
  mode: TransportMode;
  headsign: string;
  stopId: string;
  platform: string | null;
  scheduledDeparture: string;
  expectedDeparture: string | null;
  delaySeconds: number | null;
  state: DataState;
  cancelled: boolean;
  source: SourceInfo;
}

export type PositionSource = 'GPS' | 'ESTIMATED';

export interface VehiclePosition {
  vehicleId: string | null;
  tripId: string | null;
  routeId: string | null;
  mode: TransportMode;
  /** Who runs the service, from the feed it came in ("Sydney Ferries", "NSW TrainLink"). */
  operator?: string | null;
  label: string | null;
  location: LngLat;
  bearing: number | null;
  speedMetresPerSecond: number | null;
  occupancy: string | null;
  positionSource: PositionSource;
  state: DataState;
  source: SourceInfo;
}

export interface ServiceAlert {
  id: string;
  title: string;
  description: string | null;
  severity: 'info' | 'warning' | 'severe';
  modes: TransportMode[];
  routeIds: string[];
  stopIds: string[];
  activeFrom: string | null;
  activeUntil: string | null;
  source: SourceInfo;
}

// ---------------------------------------------------------------------------
// Parking
// ---------------------------------------------------------------------------

export const PARKING_CATEGORIES = [
  'train_station',
  'metro_station',
  'park_and_ride',
  'council',
  'street_free',
  'street_paid',
  'underground',
  'multi_storey',
  'outdoor_private',
  'shopping_centre',
  'airport',
  'hospital',
  'university',
  'accessible',
  'motorcycle',
  'ev_charging',
] as const;
export type ParkingCategory = (typeof PARKING_CATEGORIES)[number];

/** Parking availability states from master requirements section 9. */
export const PARKING_AVAILABILITY_STATES = [
  'CONFIRMED_AVAILABLE',
  'CONFIRMED_OCCUPIED',
  'ESTIMATED_AVAILABLE',
  'LOCATION_ONLY',
  'STALE',
  'UNAVAILABLE',
] as const;
export type ParkingAvailabilityState = (typeof PARKING_AVAILABILITY_STATES)[number];

export interface ParkingPrices {
  /** All amounts are AUD cents. Null means not known, not free. */
  hourlyCents: number | null;
  dailyMaxCents: number | null;
  earlyBirdCents: number | null;
  weekendCents: number | null;
  overnightCents: number | null;
  /** True only when an authoritative source says parking is free. */
  confirmedFree: boolean;
}

export interface ParkingFacility {
  id: string;
  providerId: string;
  providerFacilityId: string;
  name: string;
  category: ParkingCategory;
  operator: string | null;
  address: string | null;
  location: LngLat;
  /** Linked public transport stop, for Park&Ride. */
  linkedStopId: string | null;
  totalSpaces: number | null;
  accessibleSpaces: number | null;
  evSpaces: number | null;
  maxHeightMetres: number | null;
  openingHours: string | null;
  restrictions: string | null;
  eligibility: string | null;
  bookingUrl: string | null;
  prices: ParkingPrices;
  source: SourceInfo;
}

/** One part of a car park the provider counts separately: a level, a deck or an area. */
export interface ParkingZone {
  id: string;
  /** "Level 2", "P1 Car Park", "Deck A": the provider's name for it. */
  name: string;
  capacity: number | null;
  occupied: number | null;
  available: number | null;
}

export interface ParkingOccupancy {
  facilityId: string;
  capacity: number | null;
  occupied: number | null;
  available: number | null;
  occupancyPercent: number | null;
  /** Provider marks counts as estimates (TfNSW does). Show "~". */
  approximate: boolean;
  state: ParkingAvailabilityState;
  source: SourceInfo;
  /** Where the spaces are, when the provider counts levels or areas separately (two or more); otherwise empty. Never a single bay. */
  zones?: ParkingZone[];
}

// ---------------------------------------------------------------------------
// Fuel
// ---------------------------------------------------------------------------

export const FUEL_TYPES = ['U91', 'E10', 'P95', 'P98', 'E85', 'DL', 'PDL', 'LPG'] as const;
export type FuelType = (typeof FUEL_TYPES)[number];

export const FUEL_TYPE_LABELS: Record<FuelType, string> = {
  U91: 'Unleaded 91',
  E10: 'Ethanol 94 (E10)',
  P95: 'Premium Unleaded 95',
  P98: 'Premium Unleaded 98',
  E85: 'Ethanol 105 (E85)',
  DL: 'Diesel',
  PDL: 'Premium Diesel',
  LPG: 'LPG',
};

export interface FuelStation {
  id: string;
  providerId: string;
  providerStationId: string;
  brand: string | null;
  name: string;
  address: string | null;
  location: LngLat;
  jurisdiction: Jurisdiction;
  openingHours: string | null;
  source: SourceInfo;
}

export interface FuelPrice {
  stationId: string;
  fuelType: FuelType;
  /** Australian cents per litre, at most one decimal place (e.g. 189.9). */
  centsPerLitre: number;
  /** When the price takes effect. WA FuelWatch prices start at 06:00 the next day. */
  effectiveFrom: string;
  effectiveUntil: string | null;
  reportedAt: string | null;
  state: DataState;
  source: SourceInfo;
}

// ---------------------------------------------------------------------------
// Traffic
// ---------------------------------------------------------------------------

export const CONGESTION_LEVELS = ['FREE_FLOW', 'MODERATE', 'SLOW', 'HEAVY', 'SEVERE', 'UNKNOWN'] as const;
export type CongestionLevel = (typeof CONGESTION_LEVELS)[number];

export const INCIDENT_CATEGORIES = [
  'crash',
  'breakdown',
  'hazard',
  'roadworks',
  'closure',
  'flooding',
  'fire',
  'major_event',
  'weather',
  'other',
] as const;
export type IncidentCategory = (typeof INCIDENT_CATEGORIES)[number];

export interface TrafficIncident {
  id: string;
  category: IncidentCategory;
  severity: 'minor' | 'moderate' | 'major' | 'unknown';
  title: string;
  description: string | null;
  location: LngLat;
  roads: string[];
  direction: string | null;
  isClosure: boolean;
  startedAt: string | null;
  lastUpdatedAt: string | null;
  /** Only when the provider supplies it. Never estimated by MoveAU. */
  expectedClearanceAt: string | null;
  ended: boolean;
  /** Every provider record merged into this incident. */
  sourceRecordIds: string[];
  sources: SourceInfo[];
}

export interface TrafficSegment {
  id: string;
  roadName: string | null;
  geometry: LngLat[];
  currentSpeedKmh: number | null;
  freeFlowSpeedKmh: number | null;
  level: CongestionLevel;
  source: SourceInfo;
}

// ---------------------------------------------------------------------------
// Money and journeys
// ---------------------------------------------------------------------------

export const PRICE_CERTAINTIES = ['CONFIRMED', 'ESTIMATED', 'PROMOTIONAL', 'UNKNOWN'] as const;
export type PriceCertainty = (typeof PRICE_CERTAINTIES)[number];

export const COST_ITEM_KINDS = ['fuel', 'parking', 'toll', 'fare', 'booking_fee', 'other_mandatory', 'vehicle_running'] as const;
export type CostItemKind = (typeof COST_ITEM_KINDS)[number];

export interface CostItem {
  kind: CostItemKind;
  label: string;
  /** AUD cents. Null when unknown. When it is a range, this is the most it could be. */
  amountCents: number | null;
  /** The least it could be, when the price is a range; totals use amountCents. */
  minCents?: number;
  certainty: PriceCertainty;
  /** Optional items (vehicle running costs) never make a total unknown. */
  optional: boolean;
  explanation: string;
}

export const LEG_MODES = ['walk', 'drive', 'cycle', 'train', 'metro', 'bus', 'coach', 'ferry', 'light_rail', 'wait', 'park'] as const;
export type LegMode = (typeof LEG_MODES)[number];

/** A stop a service calls at on a leg, with its time: real-time when tracked, else the timetable's. */
export interface LegStop {
  name: string;
  /** The platform, stand or wharf, when the planner names one. */
  platform: string | null;
  /** When the service is there (departure, or arrival at the last stop), epoch ms; null when the planner gives no time. */
  at: number | null;
  /** True when `at` is a real-time estimate rather than the timetable. */
  live: boolean;
}

export interface JourneyLeg {
  mode: LegMode;
  label: string;
  durationMinutes: number;
  distanceKm: number | null;
  state: DataState;
  /** When the leg starts and ends (epoch ms), for legs from a live journey planner. */
  startAt?: number;
  endAt?: number;
  /** Where the leg starts and ends: the station or stop, and its platform, stand or wharf when the planner names one. */
  from?: string | null;
  to?: string | null;
  fromPlatform?: string | null;
  toPlatform?: string | null;
  /** The line ridden, e.g. "T1", for a ride. */
  line?: string | null;
  /** For a tracked ride: minutes behind the timetable at departure (0 when on time). Null when the service is not tracked. */
  lateMinutes?: number | null;
  /** Where the leg starts and ends on the map, when the planner says. */
  fromLocation?: LngLat | null;
  toLocation?: LngLat | null;
  /** The line the leg follows on the map, thinned, when the planner gives it: for the 3D ride-along. */
  path?: LngLat[];
  /** For a ride: where the service is heading (its destination sign), when the planner says. */
  towards?: string | null;
  /** For a ride: every stop it calls at from boarding to getting off, in order, when the planner lists them. */
  stops?: LegStop[];
  /** For a ride: its own adult Opal fare in cents, when the planner prices the ride on its own (the journey's fare is the sum). */
  fareCents?: number | null;
}

// ---------------------------------------------------------------------------
// Public transport fares
// ---------------------------------------------------------------------------

/** The Opal card a traveller pays with. Child/Youth and Concession cards pay the same fares. */
export const OPAL_CARDS = ['adult', 'child', 'concession'] as const;
export type OpalCard = (typeof OPAL_CARDS)[number];
export const OPAL_CARD_LABELS: Record<OpalCard, string> = { adult: 'Adult', child: 'Child/Youth', concession: 'Concession' };

// ---------------------------------------------------------------------------
// Food on the way
// ---------------------------------------------------------------------------

export const DIETS = ['vegetarian', 'vegan', 'halal', 'kosher', 'gluten_free'] as const;
export type Diet = (typeof DIETS)[number];
export const DIET_LABELS: Record<Diet, string> = { vegetarian: 'Vegetarian', vegan: 'Vegan', halal: 'Halal', kosher: 'Kosher', gluten_free: 'Gluten free' };

export const CUISINES = [
  'australian', 'cafe', 'bakery', 'thai', 'indian', 'chinese', 'japanese', 'korean', 'vietnamese',
  'italian', 'pizza', 'burgers', 'mexican', 'lebanese', 'greek', 'seafood', 'healthy',
] as const;
export type Cuisine = (typeof CUISINES)[number];
export const CUISINE_LABELS: Record<Cuisine, string> = {
  australian: 'Australian', cafe: 'Cafe', bakery: 'Bakery', thai: 'Thai', indian: 'Indian', chinese: 'Chinese', japanese: 'Japanese',
  korean: 'Korean', vietnamese: 'Vietnamese', italian: 'Italian', pizza: 'Pizza', burgers: 'Burgers', mexican: 'Mexican',
  lebanese: 'Lebanese', greek: 'Greek', seafood: 'Seafood', healthy: 'Healthy',
};

/** Opening hours in the place's local time. Days: 0 Sunday to 6 Saturday. A close earlier than open runs past midnight. */
export interface OpeningPeriod {
  days: number[];
  open: string;
  close: string;
}

export type PriceLevel = 1 | 2 | 3 | 4;

export interface FoodPlace {
  id: string;
  providerId: string;
  name: string;
  location: LngLat;
  cuisines: Cuisine[];
  /** True only when the provider says so; a missing diet is unknown, not "no". */
  diets: Partial<Record<Diet, boolean>>;
  priceLevel: PriceLevel | null;
  openingHours: OpeningPeriod[] | null;
  takeaway: boolean | null;
  source: SourceInfo;
}

/** A traveller's eating preferences. Kept on their device and sent only with a trip request. */
export interface FoodPreferences {
  /** Hard requirements: a place must say it caters for every one. */
  diets: Diet[];
  /** In order of preference: the first is the favourite, and places serving it are suggested first. */
  likes: Cuisine[];
  avoid: Cuisine[];
  maxPriceLevel: PriceLevel | null;
}

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

export const CAPABILITIES = [
  'transport.static',
  'transport.vehicle_positions',
  'transport.trip_updates',
  'transport.alerts',
  'transport.trip_planner',
  'parking.facilities',
  'parking.occupancy',
  'parking.street_sensors',
  'traffic.incidents',
  'traffic.flow',
  'traffic.routing',
  'fuel.prices',
  'maps.tiles',
  'maps.geocoding',
  'imagery.basemap',
  'imagery.tasking',
  /** Understanding a traveller's typed or spoken request. Reads words only, never data. */
  'ai.language',
  /** Places to eat: cuisines, dietary options, price level and opening hours. */
  'places.food',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export type ProviderKind = 'government' | 'council' | 'commercial' | 'operator' | 'demo';

/**
 * CONNECTED: enabled, credentials present, last fetch succeeded.
 * DISABLED: switched off in configuration (the default for anything paid).
 * MISSING_CREDENTIALS: enabled but a required secret is absent.
 * NOT_IMPLEMENTED: researched and registered, no adapter yet.
 * ERROR: last fetch failed.
 * DEMO: synthetic data.
 */
export type ProviderStatus = 'CONNECTED' | 'DISABLED' | 'MISSING_CREDENTIALS' | 'NOT_IMPLEMENTED' | 'ERROR' | 'DEMO';

/**
 * VERIFIED_LIVE: tested against the real provider.
 * CONTRACT_TESTED: tested against payloads shaped from official documentation.
 * UNVERIFIED: no test against the provider or its documented shape yet.
 */
export type VerificationLevel = 'VERIFIED_LIVE' | 'CONTRACT_TESTED' | 'UNVERIFIED';

export interface ProviderDescriptor {
  id: string;
  name: string;
  kind: ProviderKind;
  jurisdictions: Jurisdiction[];
  capabilities: Capability[];
  /** Environment variable names this adapter needs. Never the values. */
  credentialEnvVars: string[];
  /** Environment flag that switches the adapter on. */
  enableFlag: string | null;
  paid: boolean;
  docsUrl: string | null;
  pricingUrl: string | null;
  licence: string | null;
  attribution: string | null;
  /** Provider-documented refresh cadence, seconds. Null when not published. */
  refreshSeconds: number | null;
  quota: ProviderQuota | null;
  verification: VerificationLevel;
  notes: string;
}

export interface ProviderQuota {
  /** Requests allowed per period. */
  limit: number;
  period: 'second' | 'day' | 'month';
  /** True when the quota is shared by every endpoint on one key. */
  sharedAcrossEndpoints: boolean;
  source: string;
  verifiedOn: string;
}

export interface ProviderHealth {
  providerId: string;
  status: ProviderStatus;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  requestsToday: number;
}

// ---------------------------------------------------------------------------
// API envelope
// ---------------------------------------------------------------------------

export type DataMode = 'demo' | 'live' | 'mixed';

export interface ResponseMeta {
  mode: DataMode;
  /** True when any item in `data` is synthetic. */
  containsSyntheticData: boolean;
  generatedAt: string;
  notices: string[];
}

export interface ApiResponse<T> {
  data: T;
  meta: ResponseMeta;
}
