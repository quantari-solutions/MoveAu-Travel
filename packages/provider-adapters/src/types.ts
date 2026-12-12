import type {
  FuelPrice,
  FuelStation,
  ParkingFacility,
  ParkingOccupancy,
  ProviderDescriptor,
  ProviderStatus,
  ServiceAlert,
  TrafficIncident,
  TrafficSegment,
  VehiclePosition,
} from '@moveau/shared-types';
import type { AppConfig } from '@moveau/configuration';

export interface AdapterContext {
  config: AppConfig;
  now: () => number;
  fetch: typeof fetch;
}

export type FetchResult<T> =
  | { ok: true; data: T; fetchedAt: number; rejected: number; notes: string[] }
  | { ok: false; error: string; fetchedAt: number; retryAfterMs: number | null };

export interface ParkingSnapshot {
  facilities: ParkingFacility[];
  occupancy: ParkingOccupancy[];
}

export interface FuelSnapshot {
  stations: FuelStation[];
  prices: FuelPrice[];
}

export interface TransportSnapshot {
  vehicles: VehiclePosition[];
  alerts: ServiceAlert[];
}

/**
 * A provider adapter. Each capability is optional; the ingestion worker calls
 * whichever ones exist on the schedule from the quota planner.
 */
export interface ProviderAdapter {
  descriptor: ProviderDescriptor;
  /** Configuration state only. Does not call the provider. */
  configuredStatus(config: AppConfig): { status: ProviderStatus; reason: string };
  fetchParking?(context: AdapterContext): Promise<FetchResult<ParkingSnapshot>>;
  fetchIncidents?(context: AdapterContext): Promise<FetchResult<TrafficIncident[]>>;
  fetchFuel?(context: AdapterContext): Promise<FetchResult<FuelSnapshot>>;
  fetchTransport?(context: AdapterContext): Promise<FetchResult<TransportSnapshot>>;
  fetchTrafficFlow?(context: AdapterContext): Promise<FetchResult<TrafficSegment[]>>;
}

/** Shared helper for adapters that need a flag plus credentials. */
export function statusFromConfig(
  config: AppConfig,
  flag: boolean,
  credentials: Array<string | null>,
  name: string,
): { status: ProviderStatus; reason: string } {
  if (!flag) return { status: 'DISABLED', reason: `${name} is switched off in configuration.` };
  if (credentials.some((value) => value === null)) return { status: 'MISSING_CREDENTIALS', reason: `${name} is enabled but a required credential is missing.` };
  if (config.DATA_MODE === 'demo') return { status: 'DISABLED', reason: 'DATA_MODE=demo: live providers are not called.' };
  return { status: 'CONNECTED', reason: `${name} is configured. Connection is confirmed on the first successful fetch.` };
}
