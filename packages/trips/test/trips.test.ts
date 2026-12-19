import { describe, expect, it } from 'vitest';
import { rideBetween, routeTransit, estimateDrive, estimateWalk, isPeak } from '@moveau/journey-planner';
import { DEMO_NETWORK, demoAlerts, demoFoodPlaces, demoIncidents } from '@moveau/provider-adapters';
import type { FoodPlace, FuelPrice, FuelStation, ParkingFacility, ParkingOccupancy, SourceInfo } from '@moveau/shared-types';
import { alertsForRides, destinationParking, foodNearDestination, foodOnTheWay, fuelOnTheWay, openAt, planTrip, roadDisruptions, type LiveTransitJourney, type TripData, type TripRequest } from '../src/index';

const NOW = Date.parse('2026-12-07T22:00:00.000Z'); // Tuesday 9 am in Sydney
const CASTLE_HILL = { lng: 151.004, lat: -33.7297 };
const CHATSWOOD = { lng: 151.1806, lat: -33.7969 };
const KELLYVILLE = { lng: 150.9353, lat: -33.7135 };
const PARRAMATTA = { lng: 151.0049, lat: -33.817 };
const journeyFixture = (departAt: number, line: string): LiveTransitJourney => ({
  departAt,
  arriveAt: departAt + 30 * 60_000,
  legs: [{ mode: line.startsWith('M') ? 'metro' : 'train', label: `${line} from A to B`, startAt: departAt, endAt: departAt + 30 * 60_000, distanceKm: 10, line, live: false }],
  lines: [line],
  fareCents: 500,
  fareEstimates: null,
  alerts: [],
  delays: [],
});
const source = (synthetic = true): SourceInfo => ({ providerId: 'test', providerName: 'Test', synthetic, observedAt: null, ingestedAt: new Date(NOW).toISOString() });

describe('public transport routing', () => {
  it('walks to the nearest station and rides one line when it can', () => {
    const plan = routeTransit(DEMO_NETWORK, CASTLE_HILL, CHATSWOOD)!;
    expect(plan.rides.map((ride) => ride.code)).toEqual(['M1']);
    expect(plan.legs[0]).toMatchObject({ mode: 'walk', state: 'ESTIMATED' });
    expect(plan.rides[0]!.stationIds[0]).toBe('2154391');
    expect(plan.rides[0]!.stationIds.at(-1)).toBe('206710');
  });

  it('changes lines where it has to', () => {
    const plan = routeTransit(DEMO_NETWORK, { lng: 150.6942, lat: -33.7507 }, { lng: 150.9264, lat: -33.9248 })!; // Penrith to Liverpool
    expect(plan.rides.map((ride) => ride.code)).toEqual(['T1', 'T5']);
    expect(plan.legs.filter((leg) => leg.mode === 'wait')).toHaveLength(2);
  });

  it('takes a bus to a station out of walking range, and gives up beyond it', () => {
    const plan = routeTransit(DEMO_NETWORK, KELLYVILLE, PARRAMATTA)!;
    expect(plan.legs[0]!.mode === 'walk' || plan.legs[0]!.mode === 'bus').toBe(true);
    expect(routeTransit(DEMO_NETWORK, { lng: 150.5, lat: -34.5 }, CHATSWOOD)).toBeNull();
  });

  it('finds the stations a curated ride passes', () => {
    expect(rideBetween(DEMO_NETWORK, 'M1', '2155384', '200070')!.stationIds).toContain('206710');
    expect(rideBetween(DEMO_NETWORK, 'T9', '2155384', '200070')).toBeNull();
  });
});

describe('estimates', () => {
  it('slows driving in the weekday peak only', () => {
    const peak = estimateDrive(KELLYVILLE, PARRAMATTA, NOW);
    const sunday = estimateDrive(KELLYVILLE, PARRAMATTA, Date.parse('2026-12-06T02:00:00Z'));
    expect(peak.peak).toBe(true);
    expect(sunday.peak).toBe(false);
    expect(peak.minutes).toBeGreaterThan(sunday.minutes);
    expect(isPeak(Date.parse('2026-12-08T03:00:00Z'))).toBe(false); // 2 pm
  });

  it('walks at about 4.8 km/h on a road distance', () => {
    expect(estimateWalk(CASTLE_HILL, { lng: 151.0144, lat: -33.7297 }).minutes).toBeGreaterThanOrEqual(12);
  });
});

describe('opening hours', () => {
  const hours = [{ days: [1, 2, 3, 4, 5], open: '06:00', close: '15:00' }];
  it('knows open, closed and unknown', () => {
    expect(openAt(hours, NOW)).toEqual({ open: true, closesAt: '3 pm' });
    expect(openAt(hours, Date.parse('2026-12-08T06:00:00Z')).open).toBe(false); // 5 pm
    expect(openAt(null, NOW)).toEqual({ open: null, closesAt: null });
  });
  it('handles hours past midnight', () => {
    const late = [{ days: [1], open: '18:00', close: '02:00' }];
    expect(openAt(late, Date.parse('2026-12-07T14:30:00Z')).open).toBe(true); // Tuesday 1:30 am, Monday's late shift
    expect(openAt(late, Date.parse('2026-12-08T14:30:00Z')).open).toBe(false); // Wednesday 1:30 am
  });
});

describe('disruptions', () => {
  const ride = rideBetween(DEMO_NETWORK, 'M1', '2154391', '206710')!;
  it('matches alerts by line, station and time', () => {
    const alerts = demoAlerts(NOW);
    expect(alertsForRides([ride], alerts, NOW, NOW + 3_600_000).map((item) => item.id)).toEqual(['demo-alert-1']);
    // A ride that stops short of the trackwork stations is not affected.
    expect(alertsForRides([rideBetween(DEMO_NETWORK, 'M1', '2155384', '2154391')!], alerts, NOW, NOW + 3_600_000)).toEqual([]);
    // Nor is a trip after the alert ends.
    expect(alertsForRides([ride], alerts, NOW + 4 * 86_400_000, NOW + 4 * 86_400_000 + 1)).toEqual([]);
  });

  it('lists road incidents near the corridor, never with an invented clearance time', () => {
    const near = roadDisruptions({ lng: 150.99, lat: -33.76 }, { lng: 151.12, lat: -33.78 }, demoIncidents(NOW), []);
    expect(near.map((item) => item.id)).toContain('demo-incident:m2-crash');
    expect(near.every((item) => item.expectedClearanceAt === null)).toBe(true);
    expect(roadDisruptions({ lng: 151.2, lat: -33.9 }, { lng: 151.21, lat: -33.91 }, demoIncidents(NOW), [])).toEqual([]);
  });
});

describe('extras', () => {
  const station = (id: string, lng: number, lat: number): FuelStation => ({ id, providerId: 'test', providerStationId: id, brand: null, name: id, address: null, location: { lng, lat }, jurisdiction: 'NSW', openingHours: null, source: source() });
  const price = (stationId: string, cents: number): FuelPrice => ({ stationId, fuelType: 'U91', centsPerLitre: cents, effectiveFrom: new Date(NOW - 3_600_000).toISOString(), effectiveUntil: null, reportedAt: new Date(NOW - 3_600_000).toISOString(), state: 'REPORTED', source: source() });

  it('ranks fuel on the way by the fill plus the detour, and skips stations far off the route', () => {
    const records = [
      { station: station('on-route', 151.06, -33.76), prices: [price('on-route', 190)] },
      { station: station('cheap-detour', 151.09, -33.72), prices: [price('cheap-detour', 180)] },
      { station: station('far-away', 150.7, -33.6), prices: [price('far-away', 150)] },
    ];
    const { picks, medianCents } = fuelOnTheWay(CASTLE_HILL, CHATSWOOD, records, { fuelType: 'U91', litres: 50, consumption: 8 }, NOW);
    expect(picks.map((pick) => pick.stationId)).not.toContain('far-away');
    expect(picks[0]!.effectiveCostCents).toBeLessThanOrEqual(picks[1]!.effectiveCostCents);
    expect(medianCents).not.toBeNull();
    expect(fuelOnTheWay(CASTLE_HILL, CHATSWOOD, records, { fuelType: 'DL', litres: 50, consumption: 8 }, NOW).picks).toEqual([]);
  });

  const place = (id: string, overrides: Partial<FoodPlace>): FoodPlace => ({
    id, providerId: 'test', name: id, location: { lng: 151.0919, lat: -33.7633 }, cuisines: ['thai'], diets: { vegetarian: true }, priceLevel: 2,
    openingHours: [{ days: [0, 1, 2, 3, 4, 5, 6], open: '06:00', close: '22:00' }], takeaway: true, source: source(), ...overrides,
  });

  it('treats diets as must-haves, never guessing an unknown', () => {
    const places = [place('veg', {}), place('unknown-diets', { diets: {} }), place('closed', { openingHours: [{ days: [0], open: '18:00', close: '20:00' }] })];
    const picks = foodOnTheWay(CASTLE_HILL, CHATSWOOD, places, { diets: ['vegetarian'], likes: ['thai'], avoid: [], maxPriceLevel: null }, NOW, 40);
    expect(picks.map((pick) => pick.place.id)).toEqual(['veg']);
    expect(picks[0]!.why[0]).toBe('Thai, which you like');
    expect(picks[0]!.passAt).toBeGreaterThan(NOW);
  });

  it('suggests the first choice first, then the other liked cuisines in order', () => {
    const near = (id: string, cuisines: FoodPlace['cuisines'], metres: number) =>
      place(id, { cuisines, location: { lng: CHATSWOOD.lng + metres / 92_000, lat: CHATSWOOD.lat } });
    const places = [near('thai-close', ['thai'], 100), near('pizza-closest', ['pizza'], 50), near('indian-further', ['indian'], 600)];
    const picks = foodNearDestination(CHATSWOOD, places, { diets: [], likes: ['indian', 'thai'], avoid: [], maxPriceLevel: null }, NOW);
    expect(picks.map((pick) => pick.place.id)).toEqual(['indian-further', 'thai-close', 'pizza-closest']);
    expect(picks[0]!.why[0]).toBe('Indian, your first choice');
    expect(picks[1]!.why[0]).toBe('Thai, which you like');
    const thaiFirst = foodNearDestination(CHATSWOOD, places, { diets: [], likes: ['thai', 'indian'], avoid: [], maxPriceLevel: null }, NOW);
    expect(thaiFirst.map((pick) => pick.place.id)).toEqual(['thai-close', 'indian-further', 'pizza-closest']);
  });

  it('respects dislikes and the budget, and finds places near the destination', () => {
    const at = { lng: CHATSWOOD.lng + 0.002, lat: CHATSWOOD.lat };
    const places = [place('thai', { location: at }), place('fancy', { location: at, cuisines: ['italian'], priceLevel: 4 }), place('far', { location: CASTLE_HILL })];
    const picks = foodNearDestination(CHATSWOOD, places, { diets: [], likes: [], avoid: ['thai'], maxPriceLevel: 2 }, NOW);
    expect(picks).toEqual([]);
    expect(foodNearDestination(CHATSWOOD, places, null, NOW).map((pick) => pick.place.id).sort()).toEqual(['fancy', 'thai']);
  });

  it('finds the closest car park with spaces and the cheapest known price', () => {
    const facility = (id: string, lng: number, prices: Partial<ParkingFacility['prices']>, category: ParkingFacility['category'] = 'multi_storey'): ParkingFacility => ({
      id, providerId: 'test', providerFacilityId: id, name: id, category, operator: null, address: null, location: { lng, lat: CHATSWOOD.lat }, linkedStopId: null,
      totalSpaces: 100, accessibleSpaces: null, evSpaces: null, maxHeightMetres: null, openingHours: null, restrictions: null, eligibility: null, bookingUrl: null,
      prices: { hourlyCents: null, dailyMaxCents: null, earlyBirdCents: null, weekendCents: null, overnightCents: null, confirmedFree: false, ...prices }, source: source(),
    });
    const counted = (id: string, available: number): ParkingOccupancy => ({ facilityId: id, capacity: 100, occupied: 100 - available, available, occupancyPercent: 100 - available, approximate: false, state: available ? 'CONFIRMED_AVAILABLE' : 'CONFIRMED_OCCUPIED', source: source() });
    const records = [
      { facility: facility('full-next-door', CHATSWOOD.lng + 0.001, { dailyMaxCents: 1000 }), occupancy: counted('full-next-door', 0) },
      { facility: facility('roomy', CHATSWOOD.lng + 0.004, { dailyMaxCents: 3000 }), occupancy: counted('roomy', 40) },
      { facility: facility('early-bird', CHATSWOOD.lng + 0.006, { dailyMaxCents: 4000, earlyBirdCents: 1800 }), occupancy: null },
      { facility: facility('commuter-only', CHATSWOOD.lng, { confirmedFree: true }, 'park_and_ride'), occupancy: counted('commuter-only', 50) },
    ];
    const result = destinationParking(CHATSWOOD, records, NOW);
    expect(result.closest?.facilityId).toBe('roomy');
    expect(result.cheapest).toMatchObject({ facilityId: 'early-bird', dayCostCents: 1800, priceBasis: 'Early bird (in before 9:30 am)' });
    expect(result.options.map((pick) => pick.facilityId)).not.toContain('commuter-only');
    expect(destinationParking(CHATSWOOD, [], NOW).note).toMatch(/no car parks/);
  });
});

describe('the briefing', () => {
  const request: TripRequest = {
    from: { name: 'Castle Hill', location: CASTLE_HILL }, to: { name: 'Chatswood', location: CHATSWOOD }, at: NOW, timeKind: 'depart',
    vehicle: { fuelType: 'U91', litres: 50, consumption: 8 }, food: null, suggestFood: true,
  };
  const data: TripData = {
    now: NOW, network: DEMO_NETWORK, networkGap: 'gap', parkAndRide: [], destinationParking: [], fuel: [], alerts: demoAlerts(NOW), incidents: [], segments: [],
    food: demoFoodPlaces(NOW), foodGap: 'no places', curated: [],
  };

  it('covers every mode and recommends one with a reason', () => {
    const briefing = planTrip(request, data);
    expect(briefing.modes.map((mode) => mode.kind)).toEqual(['drive', 'public_transport', 'park_and_ride', 'ride_to_station', 'walk', 'cycle']);
    expect(briefing.recommended).toBe('public_transport');
    expect(briefing.recommendation).toMatch(/quickest/);
    expect(briefing.modes.find((mode) => mode.kind === 'public_transport')!.disruptions.map((item) => item.id)).toEqual(['demo-alert-1']);
    // Tolls are unknown without a routing engine, so the drive total is unknown rather than understated.
    expect(briefing.modes[0]!.journey!.cost.totalCents).toBeNull();
    expect(briefing.synthetic).toBe(true);
  });

  it('lists every live public transport journey with its fare on the chosen card', () => {
    const minute = 60_000;
    const journey = (departAt: number, lines: string[], modes: Array<'train' | 'metro' | 'light_rail' | 'bus' | 'ferry'>, fare: number | null): LiveTransitJourney => ({
      departAt,
      arriveAt: departAt + 40 * minute,
      legs: [
        { mode: 'walk', label: 'Walk to the stop', startAt: departAt, endAt: departAt + 5 * minute, distanceKm: 0.4, line: null, live: false },
        ...modes.map((mode, index) => ({ mode, label: `${lines[index]} to town`, startAt: departAt + (5 + index * 15) * minute, endAt: departAt + (20 + index * 15) * minute, distanceKm: 8, line: lines[index]!, live: index === 0 })),
      ],
      lines,
      fareCents: fare,
      fareEstimates: { adult: { minCents: fare, maxCents: fare, explanation: 'Adult' }, child: { minCents: fare === null ? null : fare / 2, maxCents: fare === null ? null : fare / 2, explanation: 'Child/Youth' }, concession: { minCents: fare === null ? null : fare / 2, maxCents: fare === null ? null : fare / 2, explanation: 'Concession' } },
      alerts: [],
      delays: [],
    });
    const journeys = [journey(NOW + 20 * minute, ['M1'], ['metro'], 520), journey(NOW - 10 * minute, ['T1'], ['train'], 520), journey(NOW + 2 * minute, ['T1', 'L1'], ['train', 'light_rail'], null), journey(NOW + 35 * minute, ['F1'], ['ferry'], 880)];
    const live = { transit: { journeys, gap: null }, parkAndRide: null, parkAndRideGap: 'none' };
    const briefing = planTrip({ ...request, opalCard: 'child' }, { ...data, network: null, live });
    const transit = briefing.modes.find((mode) => mode.kind === 'public_transport')!;
    expect(transit.available).toBe(true);
    // Soonest first, the one already gone left out, each with the kinds of service, the lines and the child fare.
    expect(transit.options!.map((option) => option.lines.join('+'))).toEqual(['T1+L1', 'M1', 'F1']);
    expect(transit.options![0]).toMatchObject({ modes: ['train', 'light_rail'], live: true, totalMinutes: 40 });
    expect(transit.options![0]!.fare).toMatchObject({ amountCents: null, certainty: 'UNKNOWN', label: 'Opal fare (Child/Youth)' });
    expect(transit.options![1]!.fare).toMatchObject({ amountCents: 260, label: 'Opal fare (Child/Youth)' });
    expect(transit.options![2]!.legs.map((leg) => leg.mode)).toEqual(['walk', 'ferry']);
    // The adult card uses the planner's own fare.
    expect(planTrip(request, { ...data, network: null, live }).modes.find((mode) => mode.kind === 'public_transport')!.options![1]!.fare.amountCents).toBe(520);
    expect(briefing.fuel).toMatchObject({ centsPerLitre: null });
  });

  it('flags trackwork on a journey, by a replacement bus or an alert, so the other options read as the way around it', () => {
    const minute = 60_000;
    const base = journeyFixture(NOW + 5 * minute, 'T1');
    const byBus = { ...base, legs: [{ ...base.legs[0]!, mode: 'bus' as const, label: 'T1 Replacement Bus from Schofields Station to Blacktown Station' }] };
    const byAlert = { ...journeyFixture(NOW + 9 * minute, 'T1'), alerts: [{ id: 'a1', title: 'Trackwork between Blacktown and Schofields', detail: 'Buses replace trains this weekend.', severity: 'warning' as const }] };
    const metro = journeyFixture(NOW + 12 * minute, 'M1');
    const live = { transit: { journeys: [byBus, byAlert, metro], gap: null }, parkAndRide: null, parkAndRideGap: 'none' };
    const transit = planTrip(request, { ...data, network: null, live }).modes.find((mode) => mode.kind === 'public_transport')!;
    expect(transit.options!.map((option) => option.trackwork)).toEqual([true, true, false]);
  });

  it('offers a taxi or lift to a station on the way, with the fare unknown rather than invented', () => {
    const minute = 60_000;
    const journey = journeyFixture(NOW + 25 * minute, 'T1');
    const live = { transit: { journeys: [journeyFixture(NOW + 5 * minute, 'M1')], gap: null }, parkAndRide: null, parkAndRideGap: 'none', rideToStation: { name: 'Schofields Station', location: CHATSWOOD, drive: { km: 6.2, minutes: 11, source: 'route' as const }, journey }, rideToStationGap: null };
    const taxi = planTrip(request, { ...data, network: null, live }).modes.find((mode) => mode.kind === 'ride_to_station')!;
    expect(taxi.available).toBe(true);
    expect(taxi.title).toBe('Taxi or lift to the station');
    expect(taxi.journey!.legs.map((item) => item.mode)).toEqual(['drive', 'wait', 'train']);
    expect(taxi.journey!.legs[0]!.label).toBe('Taxi, rideshare or a lift to Schofields Station');
    expect(taxi.journey!.cost.items.find((item) => item.label === 'Taxi or rideshare')).toMatchObject({ amountCents: null, certainty: 'UNKNOWN' });
    expect(taxi.journey!.cost.totalCents).toBeNull();
    expect(taxi.lines).toEqual(['T1']);
    // Without a station worth it, the way says why.
    const none = planTrip(request, { ...data, network: null, live: { ...live, rideToStation: null, rideToStationGap: 'No station worth a taxi or lift lies on the way.' } }).modes.find((mode) => mode.kind === 'ride_to_station')!;
    expect(none).toMatchObject({ available: false, reason: 'No station worth a taxi or lift lies on the way.' });
  });

  it('times an arrive-by trip backwards', () => {
    const arriveBy = NOW + 2 * 3_600_000;
    const briefing = planTrip({ ...request, at: arriveBy, timeKind: 'arrive' }, data);
    for (const mode of briefing.modes.filter((item) => item.available)) expect(mode.journey!.arriveAt).toBe(arriveBy);
  });

  it('says what is missing instead of inventing it', () => {
    const briefing = planTrip(request, { ...data, network: null, food: null });
    expect(briefing.modes.find((mode) => mode.kind === 'public_transport')).toMatchObject({ available: false, reason: 'gap' });
    expect(briefing.food).toMatchObject({ onTheWay: [], nearDestination: [], note: 'no places' });
    expect(planTrip({ ...request, suggestFood: false }, data).food).toBeNull();
  });

  it('steps past the quickest option when a serious disruption is on it', () => {
    const trip = { ...request, from: { name: 'Kellyville', location: KELLYVILLE }, to: { name: 'Parramatta', location: PARRAMATTA } };
    expect(planTrip(trip, data).recommended).toBe('drive');
    const closure = { ...demoIncidents(NOW)[2]!, location: { lng: 150.97, lat: -33.765 } };
    const briefing = planTrip(trip, { ...data, incidents: [closure] });
    expect(briefing.modes.find((mode) => mode.kind === 'drive')!.disruptions.some((item) => item.isClosure)).toBe(true);
    expect(briefing.fastest).toBe('drive');
    expect(briefing.recommended).not.toBe('drive');
    expect(briefing.recommendation).toMatch(/would be quicker, but .+ safer choice/);
  });
});

describe('live legs carry what a ride shows step by step', () => {
  it('keeps the destination sign and the stops called at, and leaves walks without them', async () => {
    const { liveLegs } = await import('../src/index');
    const start = Date.parse('2026-12-08T07:50:00+11:00');
    const stops = [
      { name: 'Schofields Station', platform: 'Platform 2', at: start + 10 * 60_000, live: true },
      { name: 'Burwood Station', platform: null, at: start + 60 * 60_000, live: true },
    ];
    const legs = liveLegs({
      departAt: start, arriveAt: start + 60 * 60_000, lines: ['T1'], fareCents: null, fareEstimates: null, alerts: [], delays: [],
      legs: [
        { mode: 'walk', label: 'Walk to Schofields Station', startAt: start, endAt: start + 8 * 60_000, distanceKm: 0.6, line: null, live: false },
        { mode: 'train', label: 'T1', startAt: start + 10 * 60_000, endAt: start + 60 * 60_000, distanceKm: null, line: 'T1', live: true, towards: 'Central', stops },
      ],
    } as Parameters<typeof liveLegs>[0], start);
    expect(legs.map((leg) => leg.mode)).toEqual(['walk', 'wait', 'train']);
    expect(legs[2]).toMatchObject({ towards: 'Central', stops });
    expect(legs[0]).not.toHaveProperty('stops');
  });
});
