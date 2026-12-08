import type { ProviderDescriptor, SourceInfo, TransportMode, VehiclePosition } from '@moveau/shared-types';
import { RequestBudget } from '@moveau/cost-engine';
import type { SharedBudget } from './shared-budget';
import { classifyVehiclePosition, decodeGtfsRealtime } from '@moveau/transport';
import { requestBytes, ProviderHttpError } from './http';
import { statusFromConfig, type AdapterContext, type FetchResult, type ProviderAdapter, type TransportSnapshot } from './types';

/**
 * TfNSW GTFS-Realtime vehicle positions (protobuf). Decoding uses the
 * MobilityData bindings and is tested with real protobuf payloads. The feed
 * paths below are from the TfNSW API catalogue and still need confirming in
 * the API explorer with a key.
 */
export const VEHICLE_FEEDS: Array<{ path: string; mode: TransportMode }> = [
  { path: '/v2/gtfs/vehiclepos/metro', mode: 'metro' },
  { path: '/v2/gtfs/vehiclepos/sydneytrains', mode: 'train' },
  { path: '/v1/gtfs/vehiclepos/ferries/sydneyferries', mode: 'ferry' },
  { path: '/v1/gtfs/vehiclepos/lightrail/innerwest', mode: 'light_rail' },
  { path: '/v1/gtfs/vehiclepos/buses', mode: 'bus' },
];

export const tfnswVehiclesDescriptor: ProviderDescriptor = {
  id: 'tfnsw-vehicle-positions',
  name: 'TfNSW GTFS-Realtime vehicle positions',
  kind: 'government',
  jurisdictions: ['NSW'],
  capabilities: ['transport.vehicle_positions'],
  credentialEnvVars: ['TFNSW_API_KEY'],
  enableFlag: 'ENABLE_TFNSW_VEHICLE_POSITIONS',
  paid: false,
  docsUrl: 'https://opendata.transport.nsw.gov.au/developers/documentation',
  pricingUrl: 'https://opendata.transport.nsw.gov.au/developers/api-basics',
  licence: 'TfNSW Open Data terms (confirm in the developer portal)',
  attribution: 'Data: Transport for NSW',
  refreshSeconds: 15,
  quota: { limit: 60_000, period: 'day', sharedAcrossEndpoints: true, source: 'https://opendata.transport.nsw.gov.au/developers/api-basics', verifiedOn: '2026-12-07' },
  verification: 'VERIFIED_LIVE',
  notes: 'Called live from the MoveAU test server on 8 Dec 2026: the Metro and Sydney Trains feeds (the two polled by default) gave about 245 vehicles, none rejected. The bus, ferry and light rail feeds are built but not polled, and trip ID joins are not yet checked. Five feeds at 15 s would need 28,800 requests/day, half the shared quota.',
};

export function vehiclesFromFeed(payload: Uint8Array, mode: TransportMode, fetchedAt: number): { vehicles: VehiclePosition[]; rejected: number } {
  const decoded = decodeGtfsRealtime(payload);
  const vehicles = decoded.vehicles.map((vehicle): VehiclePosition => {
    const observedAt = vehicle.timestamp === null ? null : vehicle.timestamp * 1000;
    const source: SourceInfo = {
      providerId: tfnswVehiclesDescriptor.id,
      providerName: tfnswVehiclesDescriptor.name,
      synthetic: false,
      observedAt: observedAt === null ? null : new Date(observedAt).toISOString(),
      ingestedAt: new Date(fetchedAt).toISOString(),
      attribution: tfnswVehiclesDescriptor.attribution,
    };
    return {
      vehicleId: vehicle.vehicleId,
      tripId: vehicle.tripId,
      routeId: vehicle.routeId,
      mode,
      label: vehicle.label,
      location: vehicle.location,
      bearing: vehicle.bearing,
      speedMetresPerSecond: vehicle.speedMetresPerSecond,
      occupancy: vehicle.occupancy,
      positionSource: 'GPS',
      // A header-only timestamp says when the feed was built, not when the vehicle reported.
      state: vehicle.timestampFromHeader ? 'ESTIMATED' : classifyVehiclePosition(observedAt, fetchedAt),
      source,
    };
  });
  return { vehicles, rejected: decoded.rejected };
}

export function createTfnswVehiclesAdapter(options: { feeds?: typeof VEHICLE_FEEDS; dailyLimit?: number; budget?: SharedBudget } = {}): ProviderAdapter {
  const feeds = options.feeds ?? VEHICLE_FEEDS.slice(0, 2);
  let budget: RequestBudget | null = null;
  let backoffUntil = 0;
  return {
    descriptor: tfnswVehiclesDescriptor,
    configuredStatus: (config) => statusFromConfig(config, config.ENABLE_TFNSW_VEHICLE_POSITIONS, [config.TFNSW_API_KEY], 'TfNSW vehicle positions'),
    async fetchTransport(context: AdapterContext): Promise<FetchResult<TransportSnapshot>> {
      const now = context.now();
      const { status, reason } = this.configuredStatus(context.config);
      if (status !== 'CONNECTED') return { ok: false, error: reason, fetchedAt: now, retryAfterMs: null };
      if (now < backoffUntil) return { ok: false, error: 'Backing off after a provider error.', fetchedAt: now, retryAfterMs: backoffUntil - now };
      budget ??= options.budget && options.dailyLimit === undefined ? options.budget.get(context) : new RequestBudget(options.dailyLimit ?? context.config.TFNSW_DAILY_REQUEST_LIMIT, 24 * 3600_000, now);
      const vehicles: VehiclePosition[] = [];
      const notes: string[] = [];
      let rejected = 0;
      for (const feed of feeds) {
        if (!budget.tryConsume(context.now())) {
          notes.push('Local TfNSW daily request cap reached.');
          break;
        }
        try {
          const payload = await requestBytes(context.fetch, `https://api.transport.nsw.gov.au${feed.path}`, {
            headers: { Authorization: `apikey ${context.config.TFNSW_API_KEY}`, Accept: 'application/x-google-protobuf' },
            maxBytes: 8 * 1024 * 1024,
          });
          const result = vehiclesFromFeed(payload, feed.mode, context.now());
          vehicles.push(...result.vehicles);
          rejected += result.rejected;
        } catch (error) {
          if (error instanceof ProviderHttpError && error.retryAfterMs) {
            backoffUntil = context.now() + error.retryAfterMs;
            return { ok: false, error: error.message, fetchedAt: now, retryAfterMs: error.retryAfterMs };
          }
          notes.push(`${feed.path}: ${(error as Error).message}`);
        }
      }
      return { ok: true, data: { vehicles, alerts: [] }, fetchedAt: now, rejected, notes };
    },
  };
}
