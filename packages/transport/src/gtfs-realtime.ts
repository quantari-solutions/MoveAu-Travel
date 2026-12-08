import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import type { LngLat } from '@moveau/shared-types';
import type { TripUpdate } from './realtime';

const { transit_realtime: rt } = GtfsRealtimeBindings;

export interface DecodedVehicle {
  entityId: string;
  vehicleId: string | null;
  label: string | null;
  tripId: string | null;
  routeId: string | null;
  startDate: string | null;
  location: LngLat;
  bearing: number | null;
  speedMetresPerSecond: number | null;
  occupancy: string | null;
  /** Epoch seconds from the vehicle, or the feed header when absent. */
  timestamp: number | null;
  /** True when the timestamp came from the feed header, not the vehicle. */
  timestampFromHeader: boolean;
}

export interface DecodedFeed {
  feedTimestamp: number | null;
  incrementality: 'FULL_DATASET' | 'DIFFERENTIAL';
  vehicles: DecodedVehicle[];
  tripUpdates: TripUpdate[];
  /** Entities skipped because they failed validation. */
  rejected: number;
}

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null);
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
/** A heading in degrees from north, wrapped into 0–360; null when missing. */
const bearingOf = (value: number | null): number | null => (value === null ? null : ((value % 360) + 360) % 360);
/** Speed in m/s; a negative one is a feed error, so unknown. */
const speedOf = (value: number | null): number | null => (value === null || value < 0 ? null : value);

/** Decode a GTFS-Realtime protobuf payload into validated plain objects. */
export function decodeGtfsRealtime(payload: Uint8Array): DecodedFeed {
  const message = rt.FeedMessage.decode(payload);
  const plain = rt.FeedMessage.toObject(message, { longs: Number, enums: String, defaults: false }) as Obj;
  const header = obj(plain.header);
  const feedTimestamp = num(header.timestamp);
  const incrementality = header.incrementality === 'DIFFERENTIAL' ? 'DIFFERENTIAL' : 'FULL_DATASET';
  const vehicles: DecodedVehicle[] = [];
  const tripUpdates: TripUpdate[] = [];
  const seenVehicles = new Set<string>();
  let rejected = 0;

  for (const rawEntity of arr(plain.entity)) {
    const entity = obj(rawEntity);
    if (entity.isDeleted === true) continue;
    const entityId = str(entity.id);
    if (!entityId) {
      rejected++;
      continue;
    }

    if (entity.vehicle) {
      const vehicle = obj(entity.vehicle);
      const position = obj(vehicle.position);
      const lat = num(position.latitude);
      const lng = num(position.longitude);
      if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) {
        rejected++;
      } else {
        const trip = obj(vehicle.trip);
        const descriptor = obj(vehicle.vehicle);
        const vehicleId = str(descriptor.id);
        const dedupeKey = vehicleId ?? entityId;
        if (!seenVehicles.has(dedupeKey)) {
          seenVehicles.add(dedupeKey);
          const own = num(vehicle.timestamp);
          vehicles.push({
            entityId,
            vehicleId,
            label: str(descriptor.label),
            tripId: str(trip.tripId),
            routeId: str(trip.routeId),
            startDate: str(trip.startDate),
            // protobuf float32 -> trim noise to ~1 cm
            location: { lat: Math.round(lat * 1e7) / 1e7, lng: Math.round(lng * 1e7) / 1e7 },
            // Some feeds send 360 or more for due north; keep 0–359.99, as the database expects.
            bearing: bearingOf(num(position.bearing)),
            speedMetresPerSecond: speedOf(num(position.speed)),
            occupancy: str(vehicle.occupancyStatus),
            timestamp: own ?? feedTimestamp,
            timestampFromHeader: own === null,
          });
        }
      }
    }

    if (entity.tripUpdate) {
      const update = obj(entity.tripUpdate);
      const trip = obj(update.trip);
      const tripId = str(trip.tripId);
      if (!tripId) {
        rejected++;
        continue;
      }
      const relationship = str(trip.scheduleRelationship);
      tripUpdates.push({
        tripId,
        routeId: str(trip.routeId),
        startDate: str(trip.startDate),
        cancelled: relationship === 'CANCELED' || relationship === 'CANCELLED',
        timestamp: num(update.timestamp) ?? feedTimestamp,
        delay: num(update.delay),
        stopTimeUpdates: arr(update.stopTimeUpdate).map((raw) => {
          const stu = obj(raw);
          const departure = obj(stu.departure);
          const arrival = obj(stu.arrival);
          return {
            stopSequence: num(stu.stopSequence),
            stopId: str(stu.stopId),
            departureDelay: num(departure.delay) ?? num(arrival.delay),
            departureTime: num(departure.time) ?? num(arrival.time),
            skipped: stu.scheduleRelationship === 'SKIPPED',
          };
        }),
      });
    }
  }

  return { feedTimestamp, incrementality, vehicles, tripUpdates, rejected };
}

/** Build a protobuf payload. Used by tests and the demo feed generator. */
export function encodeGtfsRealtime(feed: Obj): Uint8Array {
  return rt.FeedMessage.encode(rt.FeedMessage.fromObject(feed)).finish();
}
