import { describe, expect, it } from 'vitest';
import type { JourneyLeg } from '@moveau/shared-types';
import { buildRide, rideAt, turn } from './ride';

const tallawong = { lng: 150.906, lat: -33.6916 };
const rouseHill = { lng: 150.9244, lat: -33.6913 };
const castleHill = { lng: 151.004, lat: -33.7297 };

const legs: JourneyLeg[] = [
  { mode: 'walk', label: 'Walk to Tallawong Station', durationMinutes: 4, distanceKm: 0.3, state: 'ESTIMATED', to: 'Tallawong Station', toLocation: tallawong },
  { mode: 'wait', label: 'Wait for the M1', durationMinutes: 5, distanceKm: null, state: 'SCHEDULED' },
  { mode: 'metro', label: 'M1 to Castle Hill', durationMinutes: 12, distanceKm: 9.8, state: 'LIVE', line: 'M1', from: 'Tallawong Station', to: 'Castle Hill Station', fromPlatform: 'Platform 2', fromLocation: tallawong, toLocation: castleHill, path: [tallawong, rouseHill, castleHill] },
];

describe('the 3D ride-along', () => {
  it('turns legs into segments along their paths, pauses waits, and marks the stops once', () => {
    const ride = buildRide(legs, { lng: 150.903, lat: -33.690 }, castleHill);
    expect(ride.segments.map((segment) => [segment.mode, segment.straight, segment.points.length])).toEqual([['walk', true, 2], ['metro', false, 3]]);
    expect(ride.segments[1]!.startMetres).toBeCloseTo(ride.segments[0]!.endMetres);
    expect(ride.totalMetres).toBeGreaterThan(9_000);
    // 4 min walk and 12 min ride at 1.5 s a minute.
    expect(ride.totalSeconds).toBe(24);
    expect(ride.stops.map((stop) => stop.name)).toEqual(['Tallawong Station', 'Castle Hill Station']);
  });

  it('places the traveller along the ride by the time elapsed, facing the way they are going', () => {
    const ride = buildRide(legs, { lng: 150.903, lat: -33.69 }, castleHill);
    const start = rideAt(ride, 0)!;
    expect(start.segment.mode).toBe('walk');
    expect(start.point).toEqual([150.903, -33.69]);
    const riding = rideAt(ride, 6 + 9)!; // half way through the metro leg
    expect(riding.segment.mode).toBe('metro');
    expect(riding.fraction).toBeCloseTo(0.5);
    expect(riding.point[0]).toBeGreaterThan(rouseHill.lng); // past Rouse Hill, heading south-east
    expect(riding.bearing).toBeGreaterThan(90);
    expect(riding.bearing).toBeLessThan(180);
    expect(rideAt(ride, 999)!.fraction).toBe(1);
  });

  it('rides straight between the trip ends when the planner gave the legs no positions', () => {
    const ride = buildRide([{ mode: 'train', label: 'T1', durationMinutes: 20, distanceKm: null, state: 'SCHEDULED' }], tallawong, castleHill);
    expect(ride.segments).toHaveLength(1);
    expect(ride.segments[0]!.straight).toBe(true);
    expect(ride.segments[0]!.points).toEqual([[tallawong.lng, tallawong.lat], [castleHill.lng, castleHill.lat]]);
  });

  it('turns the short way round', () => {
    expect(turn(350, 10)).toBe(20);
    expect(turn(10, 350)).toBe(-20);
    expect(turn(0, 180)).toBe(-180);
  });
});
