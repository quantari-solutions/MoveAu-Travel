import { describe, expect, it } from 'vitest';
import type { JourneyLeg } from '@moveau/shared-types';
import type { TripMode } from './api';
import { alongRoute, driveCostText, fareText, isTravel, legChips, optionLabels, ridesText, routeFuelCents, thinPath, trackworkLabels, travelOf, wayCostText, wayTitle } from './ways';

const leg = (mode: JourneyLeg['mode'], label: string, durationMinutes = 10): JourneyLeg => ({ mode, label, durationMinutes, distanceKm: null, state: 'SCHEDULED' });

describe('every way to go', () => {
  it('prices fuel per route and never calls an unknown price zero', () => {
    expect(routeFuelCents(53, 8, 190)).toBe(806);
    expect(routeFuelCents(53, 8, null)).toBeNull();
    expect(driveCostText(53, 8, 190)).toBe('Fuel ~$8.06 · tolls not known');
    expect(driveCostText(53, 8, null)).toBe('Fuel price unknown · tolls not known');
    expect(driveCostText(53, 8, 190, 'Tolls ~$12.50')).toBe('Fuel ~$8.06 · Tolls ~$12.50');
    expect(driveCostText(53, 8, 190, 'Toll-free')).toBe('Fuel ~$8.06 · Toll-free');
  });

  it('turns legs into chips: rides by line, walks by length, waits folded away', () => {
    const legs = [
      leg('walk', 'Walk to Schofields Station', 6),
      leg('wait', 'Wait for the T1', 4),
      leg('train', 'T1 from Schofields Station to Central Station (towards City)', 50),
      leg('walk', 'Walk', 2),
      leg('walk', 'Walk to Chalmers St', 3),
      leg('light_rail', 'L2 from Central Chalmers Street to Circular Quay', 15),
      leg('ferry', 'Service from Circular Quay to Manly Wharf', 20),
    ];
    expect(legChips(legs)).toEqual([
      { mode: 'walk', text: 'Walk 6 min' },
      { mode: 'train', text: 'Train T1' },
      { mode: 'walk', text: 'Walk 2 min' },
      { mode: 'light_rail', text: 'Light rail L2' },
      { mode: 'ferry', text: 'Ferry' },
    ]);
    expect(ridesText(['train', 'light_rail', 'ferry'])).toBe('Train, light rail and ferry');
    expect(ridesText(['metro'])).toBe('Metro');
    expect(ridesText([])).toBe('Public transport');
  });

  it('shows a fare as an amount, a range, or unknown', () => {
    const fare = (amountCents: number | null, minCents?: number) => ({ fare: { kind: 'fare' as const, label: 'Opal fare (adult)', amountCents, certainty: 'ESTIMATED' as const, optional: false, explanation: '', ...(minCents === undefined ? {} : { minCents }) } });
    expect(fareText(fare(520))).toBe('$5.20');
    expect(fareText(fare(620, 520))).toBe('$5.20–$6.20');
    expect(fareText(fare(null))).toBe('Fare unknown');
  });

  it('names and places each way', () => {
    const mode = (kind: TripMode['kind'], lines: string[] = []): TripMode => ({ kind, title: kind === 'drive' ? 'Drive' : 'x', available: true, reason: null, journey: null, lines, disruptions: [], basis: '', synthetic: false });
    expect(wayTitle(mode('public_transport', ['T1', 'L2']))).toBe('T1 + L2');
    expect(wayTitle(mode('public_transport'))).toBe('Public transport');
    expect(wayTitle(mode('park_and_ride'))).toBe('Park&Ride');
    expect(wayTitle(mode('ride_to_station'))).toBe('Taxi + train');
    expect(travelOf('ride_to_station')).toBe('transit');
    expect(wayTitle(mode('drive'))).toBe('Drive');
    expect(travelOf('park_and_ride')).toBe('transit');
    expect(travelOf('cycle')).toBe('cycle');
    expect(wayCostText(mode('drive'))).toBe('Cost unknown');
    expect(isTravel('transit')).toBe(true);
    expect(isTravel('bus')).toBe(false);
  });
});

describe('routes, trackwork and labels', () => {
  it('thins a route and finds how far along it a place is', () => {
    const geometry: Array<[number, number]> = Array.from({ length: 500 }, (_, index) => [150.9 + index * 0.0005, -33.7]);
    const thin = thinPath(geometry);
    expect(thin).toHaveLength(80);
    expect(thin[0]).toEqual({ lng: 150.9, lat: -33.7 });
    expect(thin[79]).toEqual({ lng: geometry[499]![0], lat: -33.7 });
    const along = geometry.map((_, index) => index * 46);
    const found = alongRoute({ lng: 150.9 + 250 * 0.0005, lat: -33.701 }, geometry, along);
    expect(found.metresAlong).toBe(250 * 46);
    expect(found.metresOff).toBeGreaterThan(100);
    expect(found.metresOff).toBeLessThan(120);
  });

  it('labels trackwork and the ways around it, and the soonest, quickest and cheapest journeys', () => {
    expect(trackworkLabels([{ trackwork: true }, { trackwork: false }])).toEqual(['Trackwork', 'Avoids trackwork']);
    expect(trackworkLabels([{ trackwork: false }, { trackwork: false }])).toEqual(['', '']);
    const fare = (cents: number | null) => ({ kind: 'fare' as const, label: 'Opal fare (adult)', amountCents: cents, certainty: 'ESTIMATED' as const, optional: false, explanation: '' });
    expect(optionLabels([
      { departAt: 1, totalMinutes: 50, fare: fare(620) },
      { departAt: 2, totalMinutes: 40, fare: fare(520) },
      { departAt: 3, totalMinutes: 45, fare: fare(null) },
    ])).toEqual([['Soonest'], ['Quickest', 'Cheapest'], []]);
    expect(optionLabels([])).toEqual([]);
  });
});
