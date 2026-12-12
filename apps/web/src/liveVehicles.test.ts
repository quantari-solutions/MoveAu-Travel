import { describe, expect, it } from 'vitest';
import type { VehiclePosition } from './api';
import { BODY, bodyRing, metresApart, moveAlong, RECKON_MAX_MS, reckon, stepDrawn } from './liveVehicles';

const NOW = Date.parse('2026-12-10T21:50:00+11:00');
const vehicle = (over: Partial<VehiclePosition> = {}): VehiclePosition => ({
  vehicleId: 'T1-123', tripId: 'trip-1', routeId: 'T1', mode: 'train', operator: 'Sydney Trains', label: 'T1 North Shore Line',
  location: { lng: 150.9412, lat: -33.7968 }, bearing: 90, speedMetresPerSecond: 20, occupancy: null, positionSource: 'GPS', state: 'LIVE',
  source: { providerId: 'tfnsw', providerName: 'Transport for NSW', synthetic: false, observedAt: new Date(NOW - 10_000).toISOString(), ingestedAt: new Date(NOW).toISOString() },
  ...over,
});

describe('a service between reports', () => {
  it('is moved on at its reported speed and heading since the report', () => {
    const at = reckon(vehicle(), NOW);
    expect(metresApart(vehicle().location, at)).toBeCloseTo(200, -1); // 20 m/s for 10 s, east
    expect(at.lng).toBeGreaterThan(150.9412);
    expect(at.lat).toBeCloseTo(-33.7968, 5);
  });

  it('is left where it was reported when the position is estimated, old, stationary or has no heading', () => {
    const here = vehicle().location;
    expect(reckon(vehicle({ positionSource: 'ESTIMATED' }), NOW)).toEqual(here);
    expect(reckon(vehicle({ state: 'STALE' as VehiclePosition['state'] }), NOW)).toEqual(here);
    expect(reckon(vehicle({ speedMetresPerSecond: 0 }), NOW)).toEqual(here);
    expect(reckon(vehicle({ bearing: null }), NOW)).toEqual(here);
    // An old report moves the service on for at most a minute and a half, then holds it there.
    const old = vehicle({ source: { ...vehicle().source, observedAt: new Date(NOW - 10 * 60_000).toISOString() } });
    expect(metresApart(here, reckon(old, NOW))).toBeCloseTo(20 * (RECKON_MAX_MS / 1000), -1);
  });

  it('never runs more than a couple of kilometres past its report', () => {
    const fast = vehicle({ speedMetresPerSecond: 60, source: { ...vehicle().source, observedAt: new Date(NOW - 80_000).toISOString() } });
    expect(metresApart(vehicle().location, reckon(fast, NOW))).toBeLessThanOrEqual(2_500 + 1);
  });

  it('has a body the length of its kind, pointing the way it travels', () => {
    const ring = bodyRing(vehicle().location, 90, 'train');
    expect(ring.length).toBe(5); // closed rectangle
    const lengths = [metresApart({ lng: ring[0]![0], lat: ring[0]![1] }, { lng: ring[1]![0], lat: ring[1]![1] }), metresApart({ lng: ring[1]![0], lat: ring[1]![1] }, { lng: ring[2]![0], lat: ring[2]![1] })];
    expect(Math.max(...lengths)).toBeCloseTo(BODY.train.length, 0);
    expect(Math.min(...lengths)).toBeCloseTo(BODY.train.width, 0);
    expect(bodyRing(vehicle().location, 0, 'ferry').length).toBeGreaterThan(5); // a bow
    expect(BODY.bus.length).toBeLessThan(BODY.train.length);
  });

  it('eases each frame towards where the service is reckoned to be, and jumps when the gap is large', () => {
    const list = [{ key: 'a', vehicle: vehicle() }];
    const first = stepDrawn(new Map(), list, NOW, 80);
    expect(first.get('a')).toEqual(reckon(vehicle(), NOW)); // first sight: placed at once
    const later = stepDrawn(first, list, NOW + 5_000, 80);
    const gap = metresApart(first.get('a')!, reckon(vehicle(), NOW + 5_000));
    const moved = metresApart(first.get('a')!, later.get('a')!);
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThan(gap); // part of the way, not all of it
    const far = stepDrawn(first, [{ key: 'a', vehicle: vehicle({ location: { lng: 150.96, lat: -33.7968 } }) }], NOW, 80);
    expect(metresApart(far.get('a')!, vehicle().location)).toBeGreaterThan(1_000); // snapped, not eased
    expect(stepDrawn(first, [], NOW, 80).size).toBe(0);
  });

  it('moves a point by metres along a bearing', () => {
    const north = moveAlong({ lng: 151, lat: -33.8 }, 0, 1_000);
    expect(metresApart({ lng: 151, lat: -33.8 }, north)).toBeCloseTo(1_000, -1);
    expect(north.lng).toBeCloseTo(151, 6);
  });
});
