import type { ProviderDescriptor, SourceInfo, TransportMode, VehiclePosition } from '@moveau/shared-types';
import { RequestBudget } from '@moveau/cost-engine';
import type { SharedBudget } from './shared-budget';
import { classifyVehiclePosition, decodeGtfsRealtime } from '@moveau/transport';
import { requestBytes, ProviderHttpError } from './http';
import { statusFromConfig, type AdapterContext, type FetchResult, type ProviderAdapter, type TransportSnapshot } from './types';

/**
 * TfNSW GTFS-Realtime vehicle positions (protobuf). Decoding uses the
 * MobilityData bindings and is tested with real protobuf payloads.
 *
 * Every vehicle-position feed in the TfNSW catalogue, in three groups polled
 * at different rates so all of them fit the key's shared daily quota:
 * - rail: Sydney Trains and Sydney Metro, every 15 s (confirmed live 8 Dec 2026);
 * - sydney: buses, ferries and light rail, every 30 s;
 * - regional: NSW TrainLink and regional buses, every few minutes.
 * A feed path TfNSW doesn't answer is reported in the job's notes and skipped;
 * the others still load.
 */
export type VehicleFeedGroup = 'rail' | 'sydney' | 'regional';

export interface VehicleFeed {
  path: string;
  mode: TransportMode;
  /** Who runs the services in this feed, shown on the map ("Sydney Ferries"). */
  operator: string;
  group: VehicleFeedGroup;
}

const REGION_BUS_FEEDS = [
  'centralwestandorana', 'centralwestandorana2', 'farwest', 'newcastlehunter', 'newenglandnorthwest', 'northcoast', 'northcoast2', 'northcoast3',
  'riverinamurray', 'riverinamurray2', 'southeasttablelands', 'southeasttablelands2', 'sydneysurrounds',
];

export const VEHICLE_FEEDS: VehicleFeed[] = [
  { path: '/v2/gtfs/vehiclepos/metro', mode: 'metro', operator: 'Sydney Metro', group: 'rail' },
  { path: '/v2/gtfs/vehiclepos/sydneytrains', mode: 'train', operator: 'Sydney Trains', group: 'rail' },
  { path: '/v1/gtfs/vehiclepos/buses', mode: 'bus', operator: 'Sydney and NSW buses', group: 'sydney' },
  { path: '/v1/gtfs/vehiclepos/ferries/sydneyferries', mode: 'ferry', operator: 'Sydney Ferries', group: 'sydney' },
  { path: '/v1/gtfs/vehiclepos/ferries/MFF', mode: 'ferry', operator: 'Manly Fast Ferry', group: 'sydney' },
  { path: '/v1/gtfs/vehiclepos/lightrail/cbdandsoutheast', mode: 'light_rail', operator: 'Sydney Light Rail (L2, L3)', group: 'sydney' },
  { path: '/v1/gtfs/vehiclepos/lightrail/innerwest', mode: 'light_rail', operator: 'Sydney Light Rail (L1)', group: 'sydney' },
  { path: '/v1/gtfs/vehiclepos/lightrail/parramatta', mode: 'light_rail', operator: 'Parramatta Light Rail', group: 'sydney' },
  { path: '/v1/gtfs/vehiclepos/lightrail/newcastle', mode: 'light_rail', operator: 'Newcastle Light Rail', group: 'sydney' },
  // NSW TrainLink's feed covers its trains; its coach services may appear here too, so the operator is named rather than a vehicle type.
  { path: '/v1/gtfs/vehiclepos/nswtrains', mode: 'train', operator: 'NSW TrainLink', group: 'regional' },
  ...REGION_BUS_FEEDS.map((region): VehicleFeed => ({ path: `/v1/gtfs/vehiclepos/regionbuses/${region}`, mode: 'bus', operator: 'Regional NSW buses', group: 'regional' })),
];

const COMMON = {
  kind: 'government',
  jurisdictions: ['NSW'],
  capabilities: ['transport.vehicle_positions'],
  credentialEnvVars: ['TFNSW_API_KEY'],
  paid: false,
  docsUrl: 'https://opendata.transport.nsw.gov.au/developers/documentation',
  pricingUrl: 'https://opendata.transport.nsw.gov.au/developers/api-basics',
  licence: 'TfNSW Open Data terms (confirm in the developer portal)',
  attribution: 'Data: Transport for NSW',
  quota: { limit: 60_000, period: 'day', sharedAcrossEndpoints: true, source: 'https://opendata.transport.nsw.gov.au/developers/api-basics', verifiedOn: '2026-12-07' },
} satisfies Partial<ProviderDescriptor>;

export const tfnswVehiclesDescriptor: ProviderDescriptor = {
  ...COMMON,
  id: 'tfnsw-vehicle-positions',
  name: 'TfNSW live positions: Sydney Trains and Metro',
  enableFlag: 'ENABLE_TFNSW_VEHICLE_POSITIONS',
  refreshSeconds: 15,
  verification: 'VERIFIED_LIVE',
  notes: 'Called live from the MoveAU test server on 8 Dec 2026: 300 vehicles (260 Sydney Trains, 40 Metro), none rejected. Two requests every 15 s.',
};

export const tfnswSydneyVehiclesDescriptor: ProviderDescriptor = {
  ...COMMON,
  id: 'tfnsw-vehicle-positions-sydney',
  name: 'TfNSW live positions: buses, ferries and light rail',
  enableFlag: 'ENABLE_TFNSW_BUS_FERRY_LIGHT_RAIL_POSITIONS',
  refreshSeconds: 30,
  verification: 'UNVERIFIED',
  notes: 'Buses (one feed for the Opal bus network), Sydney Ferries, Manly Fast Ferry and the four light rail networks. Seven requests every 30 s. Feed paths from the TfNSW catalogue; each is confirmed by the server log at start-up.',
};

export const tfnswRegionalVehiclesDescriptor: ProviderDescriptor = {
  ...COMMON,
  id: 'tfnsw-vehicle-positions-regional',
  name: 'TfNSW live positions: NSW TrainLink and regional buses',
  enableFlag: 'ENABLE_TFNSW_REGIONAL_POSITIONS',
  refreshSeconds: 180,
  verification: 'UNVERIFIED',
  notes: 'NSW TrainLink and the 13 regional bus feeds. Fourteen requests every 3 minutes. Feed paths from the TfNSW catalogue; each is confirmed by the server log at start-up.',
};

const DESCRIPTORS: Record<VehicleFeedGroup, ProviderDescriptor> = {
  rail: tfnswVehiclesDescriptor,
  sydney: tfnswSydneyVehiclesDescriptor,
  regional: tfnswRegionalVehiclesDescriptor,
};

export function vehiclesFromFeed(payload: Uint8Array, mode: TransportMode, fetchedAt: number, feed: { operator: string | null; descriptor?: ProviderDescriptor } = { operator: null }): { vehicles: VehiclePosition[]; rejected: number } {
  const descriptor = feed.descriptor ?? tfnswVehiclesDescriptor;
  const decoded = decodeGtfsRealtime(payload);
  const vehicles = decoded.vehicles.map((vehicle): VehiclePosition => {
    const observedAt = vehicle.timestamp === null ? null : vehicle.timestamp * 1000;
    const source: SourceInfo = {
      providerId: descriptor.id,
      providerName: descriptor.name,
      synthetic: false,
      observedAt: observedAt === null ? null : new Date(observedAt).toISOString(),
      ingestedAt: new Date(fetchedAt).toISOString(),
      attribution: descriptor.attribution,
    };
    return {
      vehicleId: vehicle.vehicleId,
      tripId: vehicle.tripId,
      routeId: vehicle.routeId,
      mode,
      operator: feed.operator,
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

export function createTfnswVehiclesAdapter(options: { group?: VehicleFeedGroup; feeds?: VehicleFeed[]; dailyLimit?: number; budget?: SharedBudget } = {}): ProviderAdapter {
  const group = options.group ?? 'rail';
  const descriptor = DESCRIPTORS[group];
  const feeds = options.feeds ?? VEHICLE_FEEDS.filter((feed) => feed.group === group);
  const enabled = (config: AdapterContext['config']) =>
    config.ENABLE_TFNSW_VEHICLE_POSITIONS &&
    (group === 'rail' || (group === 'sydney' ? config.ENABLE_TFNSW_BUS_FERRY_LIGHT_RAIL_POSITIONS : config.ENABLE_TFNSW_REGIONAL_POSITIONS));
  let budget: RequestBudget | null = null;
  let backoffUntil = 0;
  return {
    descriptor,
    configuredStatus: (config) => statusFromConfig(config, enabled(config), [config.TFNSW_API_KEY], descriptor.name),
    async fetchTransport(context: AdapterContext): Promise<FetchResult<TransportSnapshot>> {
      const now = context.now();
      const { status, reason } = this.configuredStatus(context.config);
      if (status !== 'CONNECTED') return { ok: false, error: reason, fetchedAt: now, retryAfterMs: null };
      if (now < backoffUntil) return { ok: false, error: 'Backing off after a provider error.', fetchedAt: now, retryAfterMs: backoffUntil - now };
      budget ??= options.budget && options.dailyLimit === undefined ? options.budget.get(context) : new RequestBudget(options.dailyLimit ?? context.config.TFNSW_DAILY_REQUEST_LIMIT, 24 * 3600_000, now);
      const vehicles: VehiclePosition[] = [];
      const notes: string[] = [];
      let rejected = 0;
      let answered = 0;
      for (const feed of feeds) {
        if (!budget.tryConsume(context.now())) {
          notes.push('Local TfNSW daily request cap reached.');
          break;
        }
        try {
          const payload = await requestBytes(context.fetch, `https://api.transport.nsw.gov.au${feed.path}`, {
            headers: { Authorization: `apikey ${context.config.TFNSW_API_KEY}`, Accept: 'application/x-google-protobuf' },
            maxBytes: 12 * 1024 * 1024,
          });
          const result = vehiclesFromFeed(payload, feed.mode, context.now(), { operator: feed.operator, descriptor });
          vehicles.push(...result.vehicles);
          rejected += result.rejected;
          answered++;
        } catch (error) {
          if (error instanceof ProviderHttpError && error.retryAfterMs) {
            backoffUntil = context.now() + error.retryAfterMs;
            return { ok: false, error: error.message, fetchedAt: now, retryAfterMs: error.retryAfterMs };
          }
          // One feed failing (a path TfNSW has moved, say) leaves the others on the map.
          notes.push(`${feed.path}: ${(error as Error).message}`);
        }
      }
      // Every feed failed: keep the last good positions rather than clearing the map.
      if (answered === 0 && feeds.length > 0) return { ok: false, error: notes[0] ?? 'No feed answered.', fetchedAt: now, retryAfterMs: null };
      return { ok: true, data: { vehicles, alerts: [] }, fetchedAt: now, rejected, notes };
    },
  };
}
