import { describe, expect, it } from 'vitest';
import {
  classifyVehiclePosition,
  decodeGtfsRealtime,
  encodeGtfsRealtime,
  estimateDeparture,
  gtfsInstant,
  interpolatePosition,
  isImpossibleMovement,
  serviceRunsOn,
  wallTime,
  type ScheduledStopTime,
  type ServiceCalendar,
  type TripUpdate,
} from '../src';

const SYD = 'Australia/Sydney';
const iso = (ms: number) => new Date(ms).toISOString();

describe('GTFS time handling', () => {
  it('handles stop times past midnight on the same service day', () => {
    // 25:10:00 on service date 2026-12-07 is 01:10 local on 8 Dec (AEDT, UTC+11).
    expect(iso(gtfsInstant('2026-12-07', '25:10:00', SYD))).toBe('2026-12-07T14:10:00.000Z');
  });

  it('anchors GTFS times at noon minus 12h on the day clocks go forward', () => {
    // NSW daylight saving starts 2026-10-04 at 02:00 AEST -> 03:00 AEDT.
    // GTFS 00:00:00 is noon-12h = 23:00 on 3 Oct local AEST, i.e. 13:00Z.
    expect(iso(gtfsInstant('2026-10-04', '00:00:00', SYD))).toBe('2026-10-03T13:00:00.000Z');
    // 08:00:00 elapsed from that anchor is 09:00 AEDT local, i.e. 22:00Z on 3 Oct.
    expect(iso(gtfsInstant('2026-10-04', '08:00:00', SYD))).toBe('2026-10-03T21:00:00.000Z');
  });

  it('anchors GTFS times correctly on the day clocks go back', () => {
    // Daylight saving ends 2026-04-05 at 03:00 AEDT -> 02:00 AEST.
    // Noon on 5 Apr is AEST (UTC+10) = 02:00Z; anchor = 14:00Z on 4 Apr.
    expect(iso(gtfsInstant('2026-04-05', '00:00:00', SYD))).toBe('2026-04-04T14:00:00.000Z');
  });

  it('refuses wall times that do not exist or happen twice', () => {
    expect(() => wallTime('2026-10-04', 2, 30, SYD)).toThrow(/does not exist/);
    expect(() => wallTime('2026-04-05', 2, 30, SYD)).toThrow(/occurs twice/);
  });

  it('uses Perth time without daylight saving', () => {
    expect(iso(gtfsInstant('2026-12-07', '06:00:00', 'Australia/Perth'))).toBe('2026-12-06T22:00:00.000Z');
  });
});

describe('service calendars', () => {
  const weekdaysOnly: ServiceCalendar = {
    serviceId: 'WD',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    weekdays: [false, true, true, true, true, true, false],
    exceptions: { '2026-12-25': false, '2026-12-26': true },
  };
  it('runs on weekdays within range', () => expect(serviceRunsOn(weekdaysOnly, '2026-12-07')).toBe(true));
  it('does not run on weekends', () => expect(serviceRunsOn(weekdaysOnly, '2026-12-06')).toBe(false));
  it('honours removals (Christmas Day)', () => expect(serviceRunsOn(weekdaysOnly, '2026-12-25')).toBe(false));
  it('honours additions (Boxing Day is a Saturday)', () => expect(serviceRunsOn(weekdaysOnly, '2026-12-26')).toBe(true));
  it('does not run outside the date range', () => expect(serviceRunsOn(weekdaysOnly, '2027-01-04')).toBe(false));
});

describe('departure estimates', () => {
  const stop: ScheduledStopTime = {
    tripId: 'T1',
    routeId: 'M1',
    serviceDate: '2026-12-07',
    stopId: 'TALLAWONG',
    stopSequence: 3,
    departureTime: '08:00:00',
    timeZone: SYD,
  };
  const scheduledAt = gtfsInstant('2026-12-07', '08:00:00', SYD);
  const now = scheduledAt - 10 * 60_000;
  const nowSeconds = Math.floor(now / 1000);
  const base: TripUpdate = { tripId: 'T1', routeId: 'M1', startDate: '20261207', cancelled: false, timestamp: nowSeconds, delay: null, stopTimeUpdates: [] };

  it('is SCHEDULED without realtime data', () => {
    const result = estimateDeparture(stop, [], now);
    expect(result.state).toBe('SCHEDULED');
    expect(result.expectedAt).toBeNull();
  });

  it('is LIVE with a fresh delay that propagates from an earlier stop', () => {
    const update: TripUpdate = { ...base, stopTimeUpdates: [{ stopSequence: 1, stopId: null, departureDelay: 180, departureTime: null, skipped: false }] };
    const result = estimateDeparture(stop, [update], now);
    expect(result.state).toBe('LIVE');
    expect(result.delaySeconds).toBe(180);
    expect(result.expectedAt).toBe(scheduledAt + 180_000);
  });

  it('prefers an absolute predicted time at the stop itself', () => {
    const update: TripUpdate = { ...base, stopTimeUpdates: [{ stopSequence: 3, stopId: 'TALLAWONG', departureDelay: 60, departureTime: Math.floor(scheduledAt / 1000) + 240, skipped: false }] };
    expect(estimateDeparture(stop, [update], now).delaySeconds).toBe(240);
  });

  it('is CANCELLED when the trip is cancelled', () => {
    expect(estimateDeparture(stop, [{ ...base, cancelled: true }], now).state).toBe('CANCELLED');
  });

  it('is CANCELLED when this stop is skipped', () => {
    const update: TripUpdate = { ...base, stopTimeUpdates: [{ stopSequence: 3, stopId: 'TALLAWONG', departureDelay: null, departureTime: null, skipped: true }] };
    expect(estimateDeparture(stop, [update], now).state).toBe('CANCELLED');
  });

  it('is STALE when the update is too old', () => {
    const old: TripUpdate = { ...base, timestamp: nowSeconds - 600, delay: 120 };
    expect(estimateDeparture(stop, [old], now).state).toBe('STALE');
  });

  it('ignores an update for the same trip ID on a different service date', () => {
    const otherDay: TripUpdate = { ...base, startDate: '20261206', delay: 900 };
    expect(estimateDeparture(stop, [otherDay], now).state).toBe('SCHEDULED');
  });
});

describe('vehicle positions', () => {
  const now = Date.parse('2026-12-07T21:00:00Z');
  it('classifies fresh, stale and missing GPS', () => {
    expect(classifyVehiclePosition(now - 30_000, now)).toBe('LIVE');
    expect(classifyVehiclePosition(now - 5 * 60_000, now)).toBe('STALE');
    expect(classifyVehiclePosition(null, now)).toBe('UNAVAILABLE');
    expect(classifyVehiclePosition(now + 10 * 60_000, now)).toBe('UNKNOWN');
  });

  it('interpolates only inside the allowed window, and labels the result ESTIMATED', () => {
    const previous = { location: { lng: 151.0, lat: -33.7 }, observedAt: now - 30_000 };
    const latest = { location: { lng: 151.001, lat: -33.7 }, observedAt: now - 15_000 };
    const estimate = interpolatePosition(previous, latest, now);
    expect(estimate?.state).toBe('ESTIMATED');
    expect(estimate!.location.lng).toBeCloseTo(151.002, 6);
    expect(interpolatePosition(previous, latest, now + 60_000)).toBeNull();
  });

  it('refuses to interpolate across a long distance gap', () => {
    const previous = { location: { lng: 151.0, lat: -33.7 }, observedAt: now - 30_000 };
    const latest = { location: { lng: 151.05, lat: -33.7 }, observedAt: now - 15_000 };
    expect(interpolatePosition(previous, latest, now)).toBeNull();
  });

  it('flags physically impossible movement', () => {
    const a = { location: { lng: 151.0, lat: -33.7 }, observedAt: now - 10_000 };
    const b = { location: { lng: 151.2, lat: -33.7 }, observedAt: now };
    expect(isImpossibleMovement(a, b)).toBe(true);
  });
});

describe('GTFS-Realtime protobuf decoding', () => {
  it('decodes vehicles and trip updates, dropping invalid and duplicate entities', () => {
    const payload = encodeGtfsRealtime({
      header: { gtfsRealtimeVersion: '2.0', timestamp: 1_800_000_000 },
      entity: [
        { id: 'a', vehicle: { trip: { tripId: 'T1', startDate: '20261207', routeId: 'M1' }, vehicle: { id: 'V1', label: 'Metro 1' }, position: { latitude: -33.69, longitude: 150.9, bearing: 120, speed: 20 }, timestamp: 1_799_999_990, occupancyStatus: 'MANY_SEATS_AVAILABLE' } },
        { id: 'b', vehicle: { vehicle: { id: 'V1' }, position: { latitude: -33.7, longitude: 150.91 } } },
        { id: 'c', vehicle: { vehicle: { id: 'V2' }, position: { latitude: 0, longitude: 0 } } },
        { id: 'd', tripUpdate: { trip: { tripId: 'T2', startDate: '20261207', scheduleRelationship: 'CANCELED' } } },
        { id: 'e', tripUpdate: { trip: { tripId: 'T3' }, stopTimeUpdate: [{ stopSequence: 4, stopId: 'S4', departure: { delay: 120 } }, { stopSequence: 5, scheduleRelationship: 'SKIPPED' }] } },
      ],
    });
    const decoded = decodeGtfsRealtime(payload);
    expect(decoded.feedTimestamp).toBe(1_800_000_000);
    expect(decoded.vehicles).toHaveLength(1);
    expect(decoded.vehicles[0]).toMatchObject({ vehicleId: 'V1', tripId: 'T1', occupancy: 'MANY_SEATS_AVAILABLE', timestamp: 1_799_999_990, timestampFromHeader: false });
    expect(decoded.rejected).toBe(1);
    expect(decoded.tripUpdates.find((u) => u.tripId === 'T2')?.cancelled).toBe(true);
    const t3 = decoded.tripUpdates.find((u) => u.tripId === 'T3')!;
    expect(t3.timestamp).toBe(1_800_000_000);
    expect(t3.stopTimeUpdates).toEqual([
      { stopSequence: 4, stopId: 'S4', departureDelay: 120, departureTime: null, skipped: false },
      { stopSequence: 5, stopId: null, departureDelay: null, departureTime: null, skipped: true },
    ]);
  });

  it('wraps a heading of 360° or more into 0–360 and drops a negative speed', () => {
    // A live bus or ferry feed sent 360 for due north, which the database refuses.
    const payload = encodeGtfsRealtime({
      header: { gtfsRealtimeVersion: '2.0', timestamp: 1_800_000_000 },
      entity: [
        { id: 'a', vehicle: { vehicle: { id: 'V1' }, position: { latitude: -33.69, longitude: 150.9, bearing: 360, speed: -1 } } },
        { id: 'b', vehicle: { vehicle: { id: 'V2' }, position: { latitude: -33.7, longitude: 150.91, bearing: 450 } } },
        { id: 'c', vehicle: { vehicle: { id: 'V3' }, position: { latitude: -33.71, longitude: 150.92, bearing: -90 } } },
      ],
    });
    const decoded = decodeGtfsRealtime(payload);
    expect(decoded.vehicles.map((vehicle) => vehicle.bearing)).toEqual([0, 90, 270]);
    expect(decoded.vehicles[0]!.speedMetresPerSecond).toBeNull();
  });
});
