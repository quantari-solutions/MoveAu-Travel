import { describe, expect, it } from 'vitest';
import type { VehiclePosition } from './api';
import type { Fix } from './location';
import { boxAround, matchVehicle, NO_RIDE, step } from './onboard';

const NOW = Date.parse('2026-12-10T21:50:00+11:00');
const source = { providerId: 'tfnsw', providerName: 'Transport for NSW', synthetic: false, observedAt: null, ingestedAt: new Date(NOW).toISOString() };
const vehicle = (over: Partial<VehiclePosition> = {}): VehiclePosition => ({
  vehicleId: 'T1-123', tripId: 'trip-1', routeId: 'T1', mode: 'train', operator: 'Sydney Trains', label: 'T1 North Shore Line',
  location: { lng: 150.9412, lat: -33.7968 }, bearing: 95, speedMetresPerSecond: 18, occupancy: null, positionSource: 'GPS', state: 'LIVE', source, ...over,
});
const fix = (over: Partial<Fix> = {}): Fix => ({ lng: 150.9400, lat: -33.7970, accuracy: 12, heading: 90, speed: 17, at: NOW, ...over });

describe('on board a service', () => {
  it('names the service whose live position, speed and direction match the phone', () => {
    expect(matchVehicle(fix(), [vehicle()])?.label).toBe('T1 North Shore Line');
  });

  it('does not name a service from speed alone: it must be close, heading the same way, and moving', () => {
    expect(matchVehicle(fix(), [vehicle({ location: { lng: 150.95, lat: -33.80 } })])).toBeNull(); // about a kilometre away
    expect(matchVehicle(fix(), [vehicle({ bearing: 270 })])).toBeNull(); // the other way
    expect(matchVehicle(fix(), [vehicle({ speedMetresPerSecond: 0 })])).toBeNull(); // standing at a platform while the phone moves
    expect(matchVehicle(fix(), [vehicle({ positionSource: 'ESTIMATED' })])).toBeNull(); // not a real position
    expect(matchVehicle(fix({ speed: 1.2 }), [vehicle()])).toBeNull(); // walking along the platform
    expect(matchVehicle(fix({ speed: null }), [vehicle()])).toBeNull();
  });

  it('prefers the nearest service with the closest speed when two are near', () => {
    const near = vehicle({ vehicleId: 'near' });
    const other = vehicle({ vehicleId: 'other', location: { lng: 150.9425, lat: -33.7965 }, speedMetresPerSecond: 12 });
    expect(matchVehicle(fix(), [other, near])?.vehicleId).toBe('near');
  });

  it('tells the traveller only after the same service matches twice, keeps the ride through a few misses, and ends it when they stand still', () => {
    const one = step(NO_RIDE, fix(), [vehicle()], NOW);
    expect(one.onBoard).toBeNull();
    expect(one.candidate).toEqual({ key: 'T1-123', hits: 1 });
    const two = step(one, fix(), [vehicle()], NOW + 12_000);
    expect(two.onBoard).toMatchObject({ mode: 'train', label: 'T1 North Shore Line', speedKmh: 61, vehicleKey: 'T1-123' });
    // A tunnel: no position for a while, the ride stays.
    let state = two;
    for (let i = 0; i < 4; i++) state = step(state, fix(), [], NOW + 24_000 + i * 12_000);
    expect(state.onBoard?.label).toBe('T1 North Shore Line');
    state = step(state, fix(), [], NOW + 90_000);
    expect(state.onBoard).toBeNull();
    // Off the train and standing on the platform for four minutes: the ride ends.
    let still = step(two, fix({ speed: 0 }), [vehicle()], NOW + 30_000);
    expect(still.onBoard).not.toBeNull();
    still = step(still, fix({ speed: 0 }), [vehicle()], NOW + 30_000 + 4 * 60_000);
    expect(still.onBoard).toBeNull();
    // A different service does not replace the ride on a single match.
    const other = step(two, fix(), [vehicle({ vehicleId: 'M1-9', mode: 'metro', label: 'M1' })], NOW + 24_000);
    expect(other.onBoard?.label).toBe('T1 North Shore Line');
  });

  it('asks the server for a rounded box, never the exact position', () => {
    expect(boxAround({ lng: 150.94123, lat: -33.79687 })).toBe('150.928,-33.810,150.952,-33.790');
  });
});
