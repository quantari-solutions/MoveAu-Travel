import { describe, expect, it } from 'vitest';
import type { JourneyLeg } from '@moveau/shared-types';
import { buildRide, liveRide, minutesTo, rideAt, rideAtMetres, rideLine, turn } from './ride';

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

  it('follows the phone live: snaps it onto the line, faces the way the line goes, and names the next stop', () => {
    const ride = buildRide(legs, { lng: 150.903, lat: -33.69 }, castleHill);
    const line = rideLine(ride);
    expect(line.points.length).toBe(4);
    expect(line.along[line.along.length - 1]).toBeCloseTo(ride.totalMetres);
    // A little north of the metro line between Rouse Hill and Castle Hill, 15 m accuracy.
    const fix = { lng: 150.96, lat: -33.709, accuracy: 15, heading: 120, speed: 22 };
    const live = liveRide(ride, line, fix, null)!;
    expect(live.segment.mode).toBe('metro');
    expect(live.offRoute).toBe(false);
    expect(live.metresFromLine).toBeLessThan(90);
    expect(live.bearing).toBeGreaterThan(90);
    expect(live.bearing).toBeLessThan(180);
    expect(live.next).toMatchObject({ name: 'Castle Hill Station' });
    expect(live.next!.metres).toBeGreaterThan(3_000);
    expect(live.metresLeft).toBeCloseTo(live.next!.metres);
    expect(live.arrived).toBe(false);
    expect(minutesTo(live.next!.metres, fix.speed, live.segment)).toBe(Math.round(live.next!.metres / 22 / 60));
    // The same from the leg's own pace when the phone gives no speed.
    expect(minutesTo(live.next!.metres, null, live.segment)).toBeGreaterThan(0);
    // Arrived: at Castle Hill.
    const end = liveRide(ride, line, { ...fix, lng: castleHill.lng, lat: castleHill.lat }, live.metresAlong)!;
    expect(end.arrived).toBe(true);
    expect(end.next).toBeNull();
  });

  it('stays on the way out when the ride comes back along the same road', () => {
    const start = { lng: 151, lat: -33.8 };
    const turnAt = { lng: 151.03, lat: -33.8 };
    const back = { lng: 151, lat: -33.8001 };
    const loop = buildRide([{ mode: 'cycle', label: 'Cycle', durationMinutes: 20, distanceKm: 5.5, state: 'ESTIMATED', path: [start, { lng: 151.015, lat: -33.8 }, turnAt, { lng: 151.03, lat: -33.8001 }, { lng: 151.015, lat: -33.8001 }, back] }], start, back);
    const line = rideLine(loop);
    const fix = { lng: 151.0003, lat: -33.8001, accuracy: 10, heading: 90, speed: 5 };
    const first = liveRide(loop, line, fix, null)!;
    expect(first.arrived).toBe(false);
    expect(first.metresAlong).toBeLessThan(100);
    // Ridden all the way round with fixes on the return side of the road: the way out first, then the way back.
    let along = first.metresAlong;
    for (let lng = 151.001; lng < 151.0293; lng += 0.0005) along = liveRide(loop, line, { ...fix, lng }, along)!.metresAlong;
    expect(along).toBeGreaterThan(2_600);
    expect(along).toBeLessThan(2_780);
    for (let lng = 151.0295; lng > 151.0001; lng -= 0.0005) along = liveRide(loop, line, { ...fix, lng, heading: 270 }, along)!.metresAlong;
    expect(liveRide(loop, line, { ...fix, lng: 151.0001, heading: 270 }, along)!.arrived).toBe(true);
    expect(along).toBeGreaterThan(5_400);
  });

  it('shows the traveller where the phone says when they are well off the line, and says so', () => {
    const ride = buildRide(legs, { lng: 150.903, lat: -33.69 }, castleHill);
    const line = rideLine(ride);
    const live = liveRide(ride, line, { lng: 150.96, lat: -33.74, accuracy: 10, heading: 45, speed: 12 }, null)!;
    expect(live.offRoute).toBe(true);
    expect(live.point).toEqual([150.96, -33.74]);
    expect(live.bearing).toBe(45);
    expect(rideAtMetres(ride, ride.totalMetres)!.fraction).toBe(1);
  });
});
