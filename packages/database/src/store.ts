import type {
  BoundingBox,
  FuelPrice,
  FuelStation,
  FuelType,
  LngLat,
  ParkingCategory,
  ParkingFacility,
  ParkingOccupancy,
  ProviderDescriptor,
  ProviderStatus,
  ServiceAlert,
  TrafficIncident,
  TrafficSegment,
  TransportMode,
  VehiclePosition,
} from '@moveau/shared-types';

export interface NearbyQuery {
  center: LngLat;
  radiusMetres: number;
  limit?: number;
}

export interface BoxQuery {
  bbox: BoundingBox | null;
  limit?: number;
}

export interface VehicleQuery extends BoxQuery {
  /** Only these modes; all when absent or empty. */
  modes?: TransportMode[];
}

export interface ParkingRecord {
  facility: ParkingFacility;
  occupancy: ParkingOccupancy | null;
  /** Straight-line distance from the query centre. Null when not a nearby query. */
  distanceMetres: number | null;
}

export interface FuelRecord {
  station: FuelStation;
  /** Current and upcoming prices. Pick with `effectivePrice` from @moveau/fuel. */
  prices: FuelPrice[];
  distanceMetres: number | null;
}

export interface OccupancyReading {
  /** Epoch ms. */
  observedAt: number;
  available: number;
}

export interface HistoryRow extends OccupancyReading {
  facilityId: string;
  synthetic: boolean;
}

export interface IngestionRun {
  providerId: string;
  capability: string;
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  recordsIn: number;
  recordsRejected: number;
  error: string | null;
  notes: string[];
}

export interface UsageRow {
  providerId: string;
  sku: string;
  /** YYYY-MM-DD (UTC). */
  date: string;
  requests: number;
  failed: number;
}

export interface UsagePing {
  /** YYYY-MM-DD (UTC). */
  date: string;
  /** Coarse area the count is for: an Australian state/territory and a suburb or region name. Either may be empty when unknown. */
  state: string;
  region: string;
  /** Where the app runs: 'ios', 'android' or 'web'. May be empty. */
  platform: string;
  /** The app version, to see adoption over time. May be empty. */
  version: string;
}

export interface UsagePingRow extends UsagePing {
  count: number;
}

export interface QualityIssue {
  providerId: string | null;
  entity: string;
  entityId: string | null;
  rule: string;
  detail: string | null;
  quarantined: boolean;
  detectedAt: string;
}

export interface StoredHealth {
  providerId: string;
  status: ProviderStatus;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
}

/**
 * Persistence boundary. The API and the worker only talk to this interface, so
 * the in-memory store (demo, tests) and Postgres/PostGIS (production) are
 * interchangeable. Both implementations pass the same contract tests.
 */
export interface DataStore {
  readonly kind: 'memory' | 'postgres';

  syncProviders(descriptors: ProviderDescriptor[]): Promise<void>;

  /** Upserts facilities, replaces latest occupancy and appends history. */
  saveParking(facilities: ParkingFacility[], occupancy: ParkingOccupancy[]): Promise<void>;
  nearbyParking(query: NearbyQuery & { categories?: ParkingCategory[] }): Promise<ParkingRecord[]>;
  parkingFacility(id: string): Promise<ParkingRecord | null>;
  occupancyHistory(facilityId: string, sinceMs: number): Promise<OccupancyReading[]>;
  /** Bulk history load (backfills, demo seeding). Duplicate timestamps are ignored. */
  appendOccupancyHistory(readings: HistoryRow[]): Promise<void>;

  /** Upserts stations and prices; drops prices superseded by a newer started price. */
  saveFuel(stations: FuelStation[], prices: FuelPrice[]): Promise<void>;
  nearbyFuel(query: NearbyQuery & { fuelType?: FuelType }): Promise<FuelRecord[]>;

  /** The provider's current open set: its incidents missing from `incidents` are marked ended. */
  saveIncidents(providerId: string, incidents: TrafficIncident[]): Promise<void>;
  incidents(query: BoxQuery & { includeEnded?: boolean }): Promise<TrafficIncident[]>;

  /** Replaces the provider's segments. */
  saveSegments(providerId: string, segments: TrafficSegment[]): Promise<void>;
  segments(query: BoxQuery): Promise<TrafficSegment[]>;

  /** Replaces the provider's latest vehicle positions. */
  saveVehicles(providerId: string, vehicles: VehiclePosition[]): Promise<void>;
  vehicles(query: VehicleQuery): Promise<VehiclePosition[]>;

  /** Replaces the provider's alerts. */
  saveAlerts(providerId: string, alerts: ServiceAlert[]): Promise<void>;
  alerts(): Promise<ServiceAlert[]>;

  recordRun(run: IngestionRun): Promise<void>;
  recentRuns(limit: number): Promise<IngestionRun[]>;

  saveHealth(health: StoredHealth): Promise<void>;
  health(): Promise<StoredHealth[]>;

  /**
   * Adds to a SKU's metered units for the day: one per request, or the token
   * count for token-billed SKUs. A failed call counts once in `failed`.
   */
  recordUsage(providerId: string, sku: string, date: string, ok: boolean, units?: number): Promise<void>;
  usageSince(date: string): Promise<UsageRow[]>;

  /**
   * Anonymous, aggregate usage: adds one to the counter for a day, coarse area,
   * platform and app version. There is no account or device id; no IP address
   * or precise location is ever stored. The app sends this only when the
   * traveller has turned on "Share anonymous usage".
   */
  recordUsagePing(ping: UsagePing): Promise<void>;
  usagePingsSince(date: string): Promise<UsagePingRow[]>;

  recordQualityIssue(issue: QualityIssue): Promise<void>;
  qualityIssues(limit: number): Promise<QualityIssue[]>;

  /** Deletes every demonstration (synthetic) record. Live-only deployments run it at start-up. Returns how many records went. */
  removeSynthetic(): Promise<number>;

  close(): Promise<void>;
}

const EARTH_RADIUS_METRES = 6_371_008.8;

/** Great-circle distance; matches PostGIS geography distance to well under 0.5%. */
export function haversineMetres(a: LngLat, b: LngLat): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function inBox(point: LngLat, bbox: BoundingBox | null): boolean {
  if (bbox === null) return true;
  return point.lng >= bbox.west && point.lng <= bbox.east && point.lat >= bbox.south && point.lat <= bbox.north;
}

/** Stable key for a vehicle without an ID. */
export function vehicleKey(vehicle: VehiclePosition, index: number): string {
  return vehicle.vehicleId ?? (vehicle.tripId ? `trip:${vehicle.tripId}` : `anon:${index}`);
}
