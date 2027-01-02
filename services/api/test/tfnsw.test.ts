import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore } from '@moveau/database';
import { normaliseCarpark, parseCarparkHistory } from '@moveau/provider-adapters';
import { bestLiveJourney, liveDisruptions, liveLegs, type LiveTransitJourney, type ParkingRecordLike } from '@moveau/trips';
import { buildServer } from '../src/index';
import { gatherLiveTrip, LATE_FIRST_MS, type LiveTripInput, parkAndRideCandidates, plannerGap, plannerMessages, rideToStationCandidates, stopToStop, wantsLongerWalk } from '../src/live-trips';
import { checkProviders, summariseVehicles } from '../src/provider-check';
import { mergePlaces } from '../src/routes/directions';
import { sydneyDate, thinReadings } from '../src/routes/parking';
import { createTfnswClient, findStopId, journeysFromTrip, lngLatOf, placesFromStopFinder, shapeOf, sydneyDateTime, type TfnswClient, TfnswError, tripParams } from '../src/tfnsw';

const NOW = Date.parse('2026-12-07T22:00:00.000Z'); // Tuesday 8 Dec, 9 am in Sydney
const CASTLE_HILL = { name: 'Castle Hill', location: { lng: 151.004, lat: -33.7297 } };
const CHATSWOOD = { name: 'Chatswood', location: { lng: 151.1806, lat: -33.7969 } };

// Shaped like the Trip Planner's rapidJSON answers. TfNSW gives coordinates as [lat, lng].
const STOP_FINDER = {
  version: '10.2.1.42',
  locations: [
    { id: 'street:1', name: 'Schofields Rd, Rouse Hill', disassembledName: 'Schofields Rd', type: 'street', coord: [-33.68, 150.9], matchQuality: 700, parent: { name: 'Rouse Hill', type: 'locality' } },
    { id: '2762', name: 'Schofields', disassembledName: 'Schofields', type: 'suburb', coord: [-33.697, 150.873], matchQuality: 1000, isBest: true },
    { id: '276220', name: 'Schofields Station, Schofields', disassembledName: 'Schofields Station', type: 'stop', productClasses: [1, 5], coord: [-33.6966, 150.8697], matchQuality: 950, parent: { name: 'Schofields', type: 'locality' } },
    { id: '276221', name: 'Schofields Station, Platform 1', type: 'platform', coord: [-33.6966, 150.8697], matchQuality: 940 },
    { id: '2155123', name: 'Schofields Rd at Junction Rd, Rouse Hill', disassembledName: 'Schofields Rd at Junction Rd', type: 'stop', productClasses: [5], coord: [-33.681, 150.913], matchQuality: 600, parent: { name: 'Rouse Hill', type: 'locality' } },
    { id: 'far', name: 'Somewhere abroad', type: 'poi', coord: [51.5, -0.12], matchQuality: 500 },
  ],
};

const leg = (fields: Record<string, unknown>) => fields;
const TRIP = {
  journeys: [
    {
      legs: [
        leg({
          duration: 360,
          distance: 450,
          origin: { name: 'Castle Hill', type: 'coord', departureTimePlanned: '2026-12-07T22:02:00Z' },
          destination: { name: 'Castle Hill Station, Platform 1', disassembledName: 'Platform 1', type: 'platform', parent: { name: 'Castle Hill Station, Castle Hill', disassembledName: 'Castle Hill Station' }, arrivalTimePlanned: '2026-12-07T22:08:00Z' },
          transportation: { product: { class: 100, name: 'footpath' } },
        }),
        leg({
          duration: 1200,
          isRealtimeControlled: true,
          realtimeStatus: ['MONITORED'],
          origin: {
            name: 'Castle Hill Station, Platform 1', disassembledName: 'Platform 1', type: 'platform', parent: { name: 'Castle Hill Station, Castle Hill', disassembledName: 'Castle Hill Station' },
            departureTimePlanned: '2026-12-07T22:10:00Z', departureTimeEstimated: '2026-12-07T22:13:00Z',
          },
          destination: { name: 'Chatswood Station', type: 'stop', arrivalTimePlanned: '2026-12-07T22:30:00Z', arrivalTimeEstimated: '2026-12-07T22:33:00Z' },
          transportation: { disassembledName: 'M1', number: 'Metro North West & Bankstown Line', product: { class: 2, name: 'Sydney Metro' }, destination: { name: 'Sydenham' } },
          stopSequence: [
            { name: 'Castle Hill Station, Platform 1', disassembledName: 'Platform 1', type: 'platform', parent: { name: 'Castle Hill Station, Castle Hill', disassembledName: 'Castle Hill Station' }, departureTimePlanned: '2026-12-07T22:10:00Z', departureTimeEstimated: '2026-12-07T22:13:00Z' },
            { name: 'Hills Showground Station', type: 'stop', arrivalTimePlanned: '2026-12-07T22:12:00Z', departureTimePlanned: '2026-12-07T22:12:30Z' },
            { name: 'Epping Station, Platform 2', disassembledName: 'Platform 2', type: 'platform', parent: { disassembledName: 'Epping Station' }, departureTimeEstimated: '2026-12-07T22:24:00Z' },
            { name: 'Chatswood Station', type: 'stop', arrivalTimePlanned: '2026-12-07T22:30:00Z', arrivalTimeEstimated: '2026-12-07T22:33:00Z' },
            { type: 'stop' },
          ],
          infos: [
            { id: 'alert-1', priority: 'high', subtitle: '<b>Lifts</b> out of service at Chatswood', content: '<p>Use the ramp.</p>' },
            { id: 'alert-1', priority: 'high', subtitle: 'Lifts out of service at Chatswood' },
          ],
        }),
      ],
      fare: {
        tickets: [
          { person: 'ADULT', priceBrutto: 4.76, fromLeg: 0, toLeg: 1 },
          { person: 'ADULT', priceBrutto: 4.76, fromLeg: 0, toLeg: 1 },
          { person: 'CHILD', priceBrutto: 2.38, fromLeg: 0, toLeg: 1 },
        ],
      },
    },
    {
      legs: [
        leg({
          isCancelled: true,
          origin: { name: 'Castle Hill Station', departureTimePlanned: '2026-12-07T22:20:00Z' },
          destination: { name: 'Chatswood Station', arrivalTimePlanned: '2026-12-07T22:40:00Z' },
          transportation: { disassembledName: 'M1', product: { class: 2 } },
        }),
      ],
    },
    { legs: [leg({ origin: { name: 'Nowhere' }, destination: { name: 'Elsewhere' }, transportation: { product: { class: 5 } } })] },
  ],
};

describe('Transport for NSW readers', () => {
  it('reads coordinates in either order, only in Australia', () => {
    expect(lngLatOf([-33.88, 151.2])).toEqual({ lng: 151.2, lat: -33.88 });
    expect(lngLatOf([151.2, -33.88])).toEqual({ lng: 151.2, lat: -33.88 });
    expect(lngLatOf([51.5, -0.12])).toBeNull();
    expect(lngLatOf(['x', 1])).toBeNull();
    expect(lngLatOf(null)).toBeNull();
  });

  it('turns stop finder results into suburbs, stations, stops and streets, best match first', () => {
    expect(placesFromStopFinder(STOP_FINDER)).toEqual([
      { name: 'Schofields', address: 'NSW', location: { lng: 150.873, lat: -33.697 }, kind: 'suburb' },
      { name: 'Schofields Station', address: 'Schofields, NSW', location: { lng: 150.8697, lat: -33.6966 }, kind: 'station', stopId: '276220', modes: ['train', 'bus'] },
      { name: 'Schofields Rd', address: 'Rouse Hill, NSW', location: { lng: 150.9, lat: -33.68 }, kind: 'street' },
      { name: 'Schofields Rd at Junction Rd', address: 'Rouse Hill, NSW', location: { lng: 150.913, lat: -33.681 }, kind: 'stop', stopId: '2155123', modes: ['bus'] },
    ]);
    expect(placesFromStopFinder({ locations: 'nope' })).toEqual([]);
    expect(placesFromStopFinder(null)).toEqual([]);
  });

  it('asks the trip planner in Sydney time, from and to coordinates', () => {
    expect(sydneyDateTime(NOW)).toEqual({ date: '20261208', time: '0900' });
    const params = tripParams(CASTLE_HILL.location, CHATSWOOD.location, NOW, 'arrive');
    expect(params).toMatchObject({ depArrMacro: 'arr', itdDate: '20261208', itdTime: '0900', type_origin: 'coord', name_origin: '151.004000:-33.729700:EPSG:4326', name_destination: '151.180600:-33.796900:EPSG:4326', outputFormat: 'rapidJSON' });
  });

  it('lets the walk reach a station, not only the nearest bus stop, and further when asked', () => {
    expect(tripParams(CASTLE_HILL.location, CHATSWOOD.location, NOW, 'depart')).toMatchObject({ itOptionsActive: '1', useProxFootSearch: 'true', trITMOTvalue100: '20' });
    expect(tripParams(CASTLE_HILL.location, CHATSWOOD.location, NOW, 'depart', 40).trITMOTvalue100).toBe('40');
  });

  it('asks by stop id when the traveller picked a station or stop, so the journey starts and ends at that stop', () => {
    const params = tripParams({ ...CASTLE_HILL.location, stopId: '2154392' }, { ...CHATSWOOD.location, stopId: '206710' }, NOW, 'depart');
    expect(params).toMatchObject({ depArrMacro: 'dep', type_origin: 'stop', name_origin: '2154392', type_destination: 'stop', name_destination: '206710', calcNumberOfTrips: '6' });
  });

  it('finds the stop id of a station picked without one, by name and position, and asks once', async () => {
    const seen: string[] = [];
    const fetchStub = (async (input: string) => {
      seen.push(input);
      return Response.json(STOP_FINDER);
    }) as typeof fetch;
    const client = createTfnswClient({ apiKey: 'test-key', now: () => NOW, dailyLimit: 100, fetch: fetchStub });
    // Schofields Station from OpenStreetMap, 90 m from TfNSW's stop: the stop id is TfNSW's.
    await expect(findStopId(client, 'Schofields Station', { lng: 150.8705, lat: -33.6966 })).resolves.toBe('276220');
    await expect(findStopId(client, 'Schofields Station', { lng: 150.8705, lat: -33.6966 })).resolves.toBe('276220');
    expect(seen).toHaveLength(1);
    expect(new URL(seen[0]!).searchParams.get('type_sf')).toBe('stop');
    // Too far from every stop by that name: planned by position instead.
    await expect(findStopId(client, 'Schofields Station', { lng: 151.2, lat: -33.87 })).resolves.toBeNull();
  });

  it('station to station: keeps only journeys boarding at the first stop and alighting at the second, direct ones first, next three', () => {
    const leg = (mode: 'metro' | 'bus' | 'walk', from: string, to: string, startAt: number, endAt: number) => ({ mode, label: `${mode} ${from} to ${to}`, startAt, endAt, distanceKm: null, line: mode === 'metro' ? 'M1' : mode === 'bus' ? '732' : null, live: true, from, to });
    const journey = (departAt: number, legs: ReturnType<typeof leg>[]) => ({ departAt, arriveAt: legs[legs.length - 1]!.endAt, legs, lines: [], fareCents: null, alerts: [], delays: [] });
    const metro = (at: number) => journey(at, [leg('metro', 'Victoria Cross Station, Platform 1', 'Tallawong Station, Platform 2', at, at + 40)]);
    // Bus to a street stop and a walk to the station: not stop to stop, so never shown for a station-to-station ask.
    const viaBus = journey(5, [leg('metro', 'Victoria Cross Station', 'Castle Hill Station', 5, 25), leg('bus', 'Castle Hill Station', 'Schofields Rd after Ridgeline Dr', 30, 60), leg('walk', 'Schofields Rd after Ridgeline Dr', 'Tallawong Station', 60, 78)]);
    const withChange = journey(6, [leg('metro', 'Victoria Cross Station', 'Chatswood Station', 6, 20), leg('metro', 'Chatswood Station, Platform 1', 'Tallawong Station', 24, 55)]);
    const fromElsewhere = journey(1, [leg('walk', 'North Sydney Station', 'Victoria Cross Station', 1, 8), leg('metro', 'North Sydney Station', 'Tallawong Station', 10, 50)]);
    const found = [viaBus, metro(40), metro(10), fromElsewhere, withChange, metro(20), metro(30)];
    expect(stopToStop(found, 'Victoria Cross Station', 'Tallawong Station').map((item) => item.departAt)).toEqual([10, 20, 30]);
    // Nothing direct: a journey that still boards and alights at the two stops is kept; the others are not.
    expect(stopToStop([viaBus, withChange, fromElsewhere], 'Victoria Cross Station', 'Tallawong Station')).toEqual([withChange]);
    expect(stopToStop([viaBus, fromElsewhere], 'Victoria Cross Station', 'Tallawong Station')).toEqual([]);
  });

  it('reads journeys with real-time times, delays, alerts and the adult fare, and skips cancelled ones', () => {
    const { journeys, skipped } = journeysFromTrip(TRIP);
    expect(skipped).toEqual({ 'cancelled service': 1, 'leg without times': 1 });
    expect(journeys).toHaveLength(1);
    const [journey] = journeys;
    expect(journey).toMatchObject({
      departAt: Date.parse('2026-12-07T22:02:00Z'),
      arriveAt: Date.parse('2026-12-07T22:33:00Z'),
      lines: ['M1'],
      fareCents: 476,
      delays: [{ line: 'M1', from: 'Castle Hill Station', minutes: 3 }],
      alerts: [{ id: 'alert-1', title: 'Lifts out of service at Chatswood', detail: 'Use the ramp.', severity: 'major' }],
    });
    expect(journey!.legs.map((item) => [item.mode, item.label, item.line, item.live, item.distanceKm])).toEqual([
      ['walk', 'Walk to Castle Hill Station', null, false, 0.5],
      ['metro', 'M1 from Castle Hill Station to Chatswood Station (towards Sydenham)', 'M1', true, null],
    ]);
    // Each leg says where it starts and ends, the platform when TfNSW names one, and how late a tracked service runs.
    expect(journey!.legs.map((item) => [item.from, item.fromPlatform, item.to, item.toPlatform, item.lateMinutes])).toEqual([
      ['Castle Hill', null, 'Castle Hill Station', 'Platform 1', null],
      ['Castle Hill Station', 'Platform 1', 'Chatswood Station', null, 3],
    ]);
    // Each leg carries where it starts and ends on the map, for the 3D ride-along; a path only when TfNSW draws one.
    expect(journey!.legs.map((item) => [item.fromLocation, item.toLocation, item.path ?? []])).toEqual([
      [null, null, []],
      [null, null, []],
    ]);
    // A ride lists where it is heading and every stop it calls at, with platforms and live or timetabled times; a walk has neither.
    expect(journey!.legs[0]).not.toHaveProperty('stops');
    expect(journey!.legs[1]!.towards).toBe('Sydenham');
    expect(journey!.legs[1]!.stops).toEqual([
      { name: 'Castle Hill Station', platform: 'Platform 1', at: Date.parse('2026-12-07T22:13:00Z'), live: true },
      { name: 'Hills Showground Station', platform: null, at: Date.parse('2026-12-07T22:12:30Z'), live: false },
      { name: 'Epping Station', platform: 'Platform 2', at: Date.parse('2026-12-07T22:24:00Z'), live: true },
      { name: 'Chatswood Station', platform: null, at: Date.parse('2026-12-07T22:33:00Z'), live: true },
    ]);
    expect(journeysFromTrip({ error: 'x' })).toEqual({ journeys: [], skipped: {} });
  });

  it('keeps a leg\'s path from the planner, thinned, and the coordinates at each end', () => {
    const coords = Array.from({ length: 400 }, (_, i) => [-33.73 + i * 0.0002, 150.99 + i * 0.0002]);
    const trip = {
      journeys: [{
        legs: [leg({
          duration: 1200,
          origin: { name: 'A', type: 'stop', coord: [-33.73, 150.99], departureTimePlanned: '2026-12-07T22:10:00Z' },
          destination: { name: 'B', type: 'stop', coord: [-33.65, 151.07], arrivalTimePlanned: '2026-12-07T22:30:00Z' },
          transportation: { product: { class: 1, name: 'Sydney Trains' }, number: 'T1' },
          coords,
        })],
      }],
    };
    const [journey] = journeysFromTrip(trip).journeys;
    const [ride] = journey!.legs;
    expect(ride!.fromLocation).toEqual({ lng: 150.99, lat: -33.73 });
    expect(ride!.toLocation).toEqual({ lng: 151.07, lat: -33.65 });
    expect(ride!.path!.length).toBeGreaterThan(50);
    expect(ride!.path!.length).toBeLessThanOrEqual(121);
    expect(ride!.path![0]).toEqual({ lng: 150.99, lat: -33.73 });
    expect(ride!.path!.at(-1)?.lng).toBeCloseTo(150.99 + 399 * 0.0002, 5);
    expect(ride!.path!.at(-1)?.lat).toBeCloseTo(-33.73 + 399 * 0.0002, 5);
  });

  it('describes an answer by its shape only, never its values', () => {
    expect(shapeOf({ journeys: [{ legs: [], note: 'secret place' }] })).toBe('{journeys: [{legs: [], note: string}]}');
  });
});

describe('live journeys in a trip briefing', () => {
  const { journeys } = journeysFromTrip(TRIP);
  const journey = journeys[0]!;

  it('picks the earliest arrival, or the latest departure that arrives in time', () => {
    const later = { ...journey, departAt: journey.departAt + 15 * 60_000, arriveAt: journey.arriveAt + 15 * 60_000 };
    expect(bestLiveJourney([later, journey], 'depart', NOW)).toBe(journey);
    expect(bestLiveJourney([journey, later], 'arrive', later.arriveAt)).toBe(later);
    expect(bestLiveJourney([later], 'arrive', journey.arriveAt)).toBeNull();
    expect(bestLiveJourney([journey], 'depart', journey.departAt + 10 * 60_000)).toBeNull();
  });

  it('keeps real times, with the wait for the service as its own leg', () => {
    expect(liveLegs(journey, journey.departAt).map((item) => [item.mode, item.durationMinutes, item.state])).toEqual([
      ['walk', 6, 'ESTIMATED'],
      ['wait', 5, 'SCHEDULED'],
      ['metro', 20, 'LIVE'],
    ]);
  });

  it('lists the late running and the alerts as disruptions from Transport for NSW', () => {
    expect(liveDisruptions(journey).map((item) => [item.title, item.severity, item.source, item.synthetic])).toEqual([
      ['M1 from Castle Hill Station is running 3 min late', 'minor', 'Transport for NSW', false],
      ['Lifts out of service at Chatswood', 'major', 'Transport for NSW', false],
    ]);
  });

  it('tries Park&Ride car parks that lie on the way and have spaces', () => {
    const site = (id: string, lng: number, lat: number, available: number | null, category = 'park_and_ride') =>
      ({ facility: { id, name: id, category, location: { lng, lat } }, occupancy: available === null ? null : { available, state: available ? 'CONFIRMED_AVAILABLE' : 'CONFIRMED_OCCUPIED' } }) as unknown as ParkingRecordLike;
    const from = { lng: 150.9244, lat: -33.6913 }; // Rouse Hill
    const to = { lng: 151.2108, lat: -33.8679 }; // Martin Place
    const records = [
      site('next door', 150.925, -33.692, 50), // too close to be worth driving to
      site('on the way', 150.99, -33.73, 120),
      site('full', 150.99, -33.731, 0),
      site('wrong way', 150.8, -33.6, 300),
      site('city car park', 151.0, -33.74, 100, 'commercial'),
      site('unknown count', 151.02, -33.745, null),
    ];
    expect(parkAndRideCandidates(from, to, records).map((record) => record.facility.id)).toEqual(['on the way', 'unknown count']);
    // Full now says nothing about a trip tomorrow, and a stale zero says nothing at all.
    const fullOnly = [site('full', 150.99, -33.731, 0)];
    expect(parkAndRideCandidates(from, to, fullOnly)).toEqual([]);
    expect(parkAndRideCandidates(from, to, fullOnly, false)).toHaveLength(1);
    const stale = [{ ...fullOnly[0]!, occupancy: { available: 0, state: 'STALE' } } as unknown as ParkingRecordLike];
    expect(parkAndRideCandidates(from, to, stale)).toHaveLength(1);
  });

  describe('gathered from the Trip Planner', () => {
    const from = { lng: 150.9244, lat: -33.6913 };
    const to = { lng: 151.2108, lat: -33.8679 };
    const HOUR = 3_600_000;
    const service = (origin: object, destination: object, at: number) => ({
      legs: [{
        origin: { ...origin, departureTimePlanned: new Date(at).toISOString() },
        destination: { ...destination, arrivalTimePlanned: new Date(at + HOUR / 2).toISOString() },
        transportation: { disassembledName: 'M1', product: { class: 2 } },
      }],
    });
    const platform = (id: string, station: string, stationId: string | null) => ({ id, name: `${station}, Platform 1`, disassembledName: 'Platform 1', type: 'platform', parent: { ...(stationId ? { id: stationId } : {}), disassembledName: station, type: 'stop' } });
    const gather = (journeys: unknown[], input: Partial<LiveTripInput>) =>
      gatherLiveTrip(
        { fetch: (async () => new Response('down', { status: 503 })) as typeof fetch, tfnsw: { get: async () => ({ journeys }) } as unknown as TfnswClient, valhallaUrl: null, log: () => undefined },
        { from, to, at: NOW, now: NOW, timeKind: 'depart', parkAndRide: [], ...input },
      );

    it('keeps station-to-station journeys by stop id, whatever Google calls the station', async () => {
      const asked = { from: { ...from, stopId: '215530' }, to: { ...to, stopId: '200070' } };
      const right = service(platform('2155301', 'Rouse Hill Station', '215530'), platform('2000701', 'Martin Place Station', '200070'), NOW + 600_000);
      for (const [fromName, toName] of [['Rouse Hill Metro Station', 'Martin Place'], ['Rouse Hill', 'Somewhere Google named differently']]) {
        const { live } = await gather([right], { ...asked, fromName, toName });
        expect(live!.transit).toMatchObject({ gap: null, journeys: [{ departAt: NOW + 600_000 }] });
      }
      // A different id alone never rules a service out: the planner and the stop finder do not always number a station alike, so the name still counts.
      const other = service(platform('9', 'Rouse Hill Station', '99'), platform('2000701', 'Martin Place Station', '200070'), NOW + 600_000);
      expect((await gather([other], { ...asked, fromName: 'Rouse Hill Station', toName: 'Martin Place Station' })).live!.transit.journeys).toHaveLength(1);
    });

    it('compares names, tolerantly, when the planner gives no station id', async () => {
      const asked = { from: { ...from, stopId: '215530' }, to: { ...to, stopId: '200070' } };
      const noIds = service(platform('2155301', 'Rouse Hill Station', null), { name: 'Martin Place Station', type: 'stop' }, NOW + 600_000);
      expect((await gather([noIds], { ...asked, fromName: 'Rouse Hill Metro Station', toName: 'Martin Place' })).live!.transit.journeys).toHaveLength(1);
      expect((await gather([noIds], { ...asked, fromName: 'Rouse Hill Metro Station', toName: 'Wynyard Station' })).live!.transit.journeys).toEqual([]);
    });

    it('asks again with a longer walk for an arrive-by trip when the first answer is empty, and says "plan again" when the planner only sent an error', async () => {
      const empty = { version: '10.6.14.22', systemMessages: [{ type: 'error', module: 'BROKER', code: -4000, text: 'no itinerary found', subType: 'x' }] };
      const found = service({ name: 'A', type: 'stop' }, { name: 'B', type: 'stop' }, NOW - 2 * HOUR);
      const walks: string[] = [];
      const planner = (answers: unknown[]) => ({ get: async (_path: string, params: Record<string, string>) => { walks.push(params.trITMOTvalue100!); return answers.shift(); } }) as unknown as TfnswClient;
      const gatherWith = (answers: unknown[]) =>
        gatherLiveTrip({ fetch: (async () => new Response('down', { status: 503 })) as typeof fetch, tfnsw: planner(answers), valhallaUrl: null, log: () => undefined }, { from, to, at: NOW, now: NOW, timeKind: 'arrive', parkAndRide: [] });
      const { live } = await gatherWith([empty, { journeys: [found] }]);
      expect(walks).toEqual(['20', '40']);
      expect(live!.transit).toMatchObject({ gap: null, journeys: [{ arriveAt: NOW - 2 * HOUR + HOUR / 2 }] });
      const none = await gatherWith([empty, empty]);
      expect(none.live!.transit.journeys).toEqual([]);
      expect(none.live!.transit.gap).toMatch(/couldn't plan this trip just now/);
      const quiet = await gatherWith([{ journeys: [] }, { journeys: [] }]);
      expect(quiet.live!.transit.gap).toMatch(/found no public transport/);
    });

    it('keeps a Park&Ride with a stale or far-off "full", its spaces unknown; leaves out one full now for a trip now', async () => {
      const record = (available: number, state: string) => ({ facility: { id: 'p', name: 'Park&Ride – Somewhere', category: 'park_and_ride', location: { lng: 150.99, lat: -33.73 } }, occupancy: { available, state } }) as unknown as ParkingRecordLike;
      const site = async (item: ParkingRecordLike, at: number, timeKind: 'depart' | 'arrive' = 'depart') => {
        const end = timeKind === 'arrive' ? at - HOUR : at + HOUR;
        return (await gather([service({ name: 'A', type: 'stop' }, { name: 'B', type: 'stop' }, end)], { at, timeKind, parkAndRide: [item] })).live!.parkAndRide;
      };
      const unknown = { facilityId: 'p', availableSpaces: null, state: 'UNKNOWN' };
      expect(await site(record(0, 'STALE'), NOW)).toMatchObject(unknown);
      expect(await site(record(0, 'CONFIRMED_OCCUPIED'), NOW + 24 * HOUR)).toMatchObject(unknown);
      expect(await site(record(0, 'CONFIRMED_OCCUPIED'), NOW + 24 * HOUR, 'arrive')).toMatchObject(unknown);
      expect(await site(record(120, 'CONFIRMED_AVAILABLE'), NOW + 24 * HOUR)).toMatchObject(unknown);
      expect(await site(record(0, 'CONFIRMED_OCCUPIED'), NOW)).toBeNull();
      expect(await site(record(120, 'CONFIRMED_AVAILABLE'), NOW)).toMatchObject({ availableSpaces: 120, state: 'ESTIMATED' });
    });
  });

  it('finds the stations worth a taxi or lift: where a found journey first boards rail after a long walk or bus, and Park&Ride stations, full or not', () => {
    const site = (id: string, lng: number, lat: number, available: number | null, category = 'park_and_ride') =>
      ({ facility: { id, name: `Park&Ride – ${id}`, category, location: { lng, lat } }, occupancy: available === null ? null : { available } }) as unknown as ParkingRecordLike;
    const from = { lng: 150.9244, lat: -33.6913 }; // Rouse Hill
    const to = { lng: 151.2108, lat: -33.8679 }; // Martin Place
    const minute = 60_000;
    const leg = (mode: LiveTransitJourney['legs'][number]['mode'], start: number, end: number, extra: Partial<LiveTransitJourney['legs'][number]> = {}) => ({ mode, label: mode, startAt: start, endAt: end, distanceKm: null, line: null, live: false, ...extra });
    const journey = (legs: LiveTransitJourney['legs']): LiveTransitJourney => ({ departAt: legs[0]!.startAt, arriveAt: legs[legs.length - 1]!.endAt, legs, lines: ['T1'], fareCents: null, fareEstimates: null, alerts: [], delays: [] });
    const journeys = [
      // A 12-minute walk then a bus of 15 to Kellyville: worth a taxi straight to the station.
      journey([leg('walk', NOW, NOW + 12 * minute), leg('bus', NOW + 12 * minute, NOW + 27 * minute), leg('train', NOW + 30 * minute, NOW + 70 * minute, { from: 'Kellyville Station', fromLocation: { lng: 150.9565, lat: -33.7102 } })]),
      // A 4-minute walk to the metro: not worth a taxi.
      journey([leg('walk', NOW, NOW + 4 * minute), leg('metro', NOW + 6 * minute, NOW + 50 * minute, { from: 'Rouse Hill Station', fromLocation: { lng: 150.922, lat: -33.69 } })]),
      // The same station again, through a different bus: listed once.
      journey([leg('bus', NOW, NOW + 20 * minute), leg('train', NOW + 25 * minute, NOW + 65 * minute, { from: 'Kellyville Station', fromLocation: { lng: 150.9567, lat: -33.7103 } })]),
    ];
    const records = [site('Seven Hills', 150.936, -33.774, 0), site('wrong way', 150.8, -33.6, 300)];
    expect(rideToStationCandidates(from, to, journeys, records).map((station) => station.name)).toEqual(['Kellyville Station', 'Seven Hills']);
    expect(rideToStationCandidates(from, { lng: 150.93, lat: -33.70 }, journeys, records)).toEqual([]);
  });

  it('tells the traveller why public transport is missing', () => {
    expect(plannerGap(new TfnswError('not_subscribed', 'x', 403))).toMatch(/isn't subscribed to the Trip Planner/);
    expect(plannerGap(new TfnswError('daily_cap', 'x'))).toMatch(/back tomorrow/);
    expect(plannerGap(new Error('boom'))).toMatch(/didn't answer just now/);
  });
});

describe('Transport for NSW client', () => {
  it('sends the key in the header, counts a daily cap and names each failure', async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    let status = 200;
    const client = createTfnswClient({
      apiKey: 'test-key',
      now: () => NOW,
      dailyLimit: 3,
      fetch: (async (url: string, init?: RequestInit) => {
        seen.push({ url, auth: new Headers(init?.headers).get('Authorization') });
        return status === 0 ? Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })) : Response.json({ ok: true }, { status });
      }) as typeof fetch,
    });
    await expect(client.get('/v1/tp/stop_finder', { name_sf: 'sch' })).resolves.toEqual({ ok: true });
    expect(seen[0]).toEqual({ url: 'https://api.transport.nsw.gov.au/v1/tp/stop_finder?name_sf=sch', auth: 'apikey test-key' });
    status = 403;
    await expect(client.get('/v1/tp/trip', {})).rejects.toMatchObject({ failure: 'not_subscribed', status: 403 });
    status = 0;
    await expect(client.get('/v1/tp/trip', {})).rejects.toMatchObject({ failure: 'unreachable', cause_code: 'ECONNREFUSED' });
    await expect(client.get('/v1/tp/trip', {})).rejects.toMatchObject({ failure: 'daily_cap' });
    expect(seen).toHaveLength(3);
    const off = createTfnswClient({ apiKey: null, now: () => NOW, dailyLimit: 3, fetch: fetch });
    expect(off.configured).toBe(false);
    await expect(off.get('/v1/tp/trip', {})).rejects.toMatchObject({ failure: 'not_configured' });
  });
});

describe('car park history', () => {
  it('reads past occupancy records as Sydney time and skips unreadable ones', () => {
    const { readings, skipped } = parseCarparkHistory([
      { MessageDate: '2026-12-01T09:05:10', spots: '300', occupancy: { total: '120' } },
      { MessageDate: '2026-12-01T09:00:10', spots: 300, occupancy: { total: 100 } },
      { MessageDate: 'yesterday', spots: '300', occupancy: { total: '1' } },
      { MessageDate: '2026-12-01T09:10:10', spots: '300' },
    ]);
    expect(readings).toEqual([
      { observedAt: Date.parse('2026-11-30T22:00:10Z'), available: 200 },
      { observedAt: Date.parse('2026-11-30T22:05:10Z'), available: 180 },
    ]);
    expect(skipped).toBe(2);
    expect(parseCarparkHistory({ history: [{ MessageDate: '2026-12-01T09:00:00', spots: '10', occupancy: { total: '4' } }] }).readings).toHaveLength(1);
    expect(parseCarparkHistory('nope')).toEqual({ readings: [], skipped: 0 });
  });

  it('keeps one reading every five minutes and dates in Sydney', () => {
    const at = (minute: number) => ({ observedAt: NOW + minute * 60_000, available: minute });
    expect(thinReadings([at(0), at(1), at(4), at(5), at(11)]).map((reading) => reading.available)).toEqual([0, 5, 11]);
    expect(sydneyDate(NOW)).toBe('2026-12-08');
  });
});

describe('merged place search', () => {
  it('keeps Transport for NSW first and drops the same place from OpenStreetMap', () => {
    const place = (name: string, lng: number, lat: number) => ({ name, address: '', location: { lng, lat }, kind: null });
    const merged = mergePlaces([place('Schofields Station', 150.8697, -33.6966)], [place('schofields station', 150.87, -33.697), place('Schofields Station', 151.5, -33.0), place('Schofields Park', 150.88, -33.7)]);
    expect(merged.map((item) => `${item.name} ${item.location.lng}`)).toEqual(['Schofields Station 150.8697', 'Schofields Station 151.5', 'Schofields Park 150.88']);
  });
});

describe('live trips and place search on the server', () => {
  let app: FastifyInstance;
  const calls: URL[] = [];
  let tripStatus = 200;
  let photonUp = true;
  let stopFinderUp = true;
  let carParkId = '';

  beforeAll(async () => {
    const fakeFetch = (async (input: string) => {
      const url = new URL(input);
      calls.push(url);
      if (url.hostname === 'api.transport.nsw.gov.au') {
        if (url.pathname === '/v1/tp/stop_finder') {
          if (!stopFinderUp) return new Response('busy', { status: 503 });
          // "scho": the general answer is streets and places named School; only the stops-only answer carries the station.
          if (url.searchParams.get('name_sf') === 'scho') {
            return Response.json(url.searchParams.get('type_sf') === 'stop'
              ? { locations: [{ id: '2155382', name: 'School Rd at Galston Rd, Galston', disassembledName: 'School Rd at Galston Rd', type: 'stop', productClasses: [5], coord: [-33.65, 151.04], matchQuality: 900, parent: { name: 'Galston' } }, { id: '276220', name: 'Schofields Station, Schofields', disassembledName: 'Schofields Station', type: 'stop', productClasses: [1], coord: [-33.6966, 150.8697], matchQuality: 800, parent: { name: 'Schofields' } }] }
              : { locations: [{ id: 'street:2', name: 'School Rd, Galston', disassembledName: 'School Rd', type: 'street', coord: [-33.65, 151.04], matchQuality: 950, isBest: true, parent: { name: 'Galston' } }, { id: 'poi:1', name: 'Big School, Darlinghurst', disassembledName: 'Big School', type: 'poi', coord: [-33.88, 151.22], matchQuality: 900, parent: { name: 'Darlinghurst' } }] });
          }
          return Response.json(STOP_FINDER);
        }
        if (url.pathname === '/v1/tp/trip') return tripStatus === 200 ? Response.json(TRIP) : new Response('no', { status: tripStatus });
        if (url.pathname === '/v1/carpark/history') {
          // Each past day: 100 of 300 spaces free from 9 to 10 am, every 5 minutes.
          const day = url.searchParams.get('eventdate')!;
          return Response.json(Array.from({ length: 13 }, (_, index) => ({ MessageDate: `${day}T09:${String(index * 5).padStart(2, '0')}:10`, spots: '300', occupancy: { total: '200' } })).map((item, index) => (index === 12 ? { ...item, MessageDate: `${day}T10:00:10` } : item)));
        }
        return new Response('not found', { status: 404 });
      }
      if (url.hostname === 'photon.komoot.io') {
        if (!photonUp) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
        return Response.json({ features: [{ geometry: { type: 'Point', coordinates: [150.88, -33.7] }, properties: { name: 'Schofields Park', city: 'Schofields', state: 'New South Wales', countrycode: 'AU', osm_value: 'park' } }] });
      }
      // The router is down: road times fall back to estimates.
      return new Response('down', { status: 503 });
    }) as typeof fetch;
    const store = new MemoryStore({ now: () => NOW });
    // A TfNSW Park&Ride car park far from the trips below, read two minutes ago: 50 of 300 spaces free.
    const carPark = normaliseCarpark(
      {
        tsn: '2171', spots: '300', ParkID: '1', facility_id: '31', facility_name: 'Park&Ride - Leppington', tfnsw_facility_id: '2171TPR001', MessageDate: '2026-12-08T08:58:00',
        location: { suburb: 'Leppington', address: 'Rickard Road', latitude: '-33.9547', longitude: '150.8086' },
        occupancy: { total: '250' }, zones: [],
      },
      NOW,
    );
    await store.saveParking([carPark.facility], [carPark.occupancy]);
    carParkId = carPark.facility.id;
    app = await buildServer({ config: loadConfig({ DATA_MODE: 'live', TFNSW_API_KEY: 'test-key' }), store, now: () => NOW, assistantUnderstander: null, fetch: fakeFetch });
  });
  afterAll(async () => app.close());

  const plan = async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/trips/plan', payload: { from: CASTLE_HILL, to: CHATSWOOD } });
    expect(response.statusCode).toBe(200);
    return response.json().data as { modes: Array<{ kind: string; available: boolean; reason: string | null; lines: string[]; disruptions: Array<{ title: string }>; journey: { totalMinutes: number; legs: Array<{ mode: string }>; costItems: Array<{ label: string; amountCents: number | null }> } | null }> };
  };

  it('plans public transport with the Trip Planner in live mode', async () => {
    calls.length = 0;
    const data = await plan();
    const transit = data.modes.find((mode) => mode.kind === 'public_transport')!;
    expect(transit.available).toBe(true);
    expect(transit.lines).toEqual(['M1']);
    expect(transit.journey!.legs.map((item) => item.mode)).toEqual(['walk', 'wait', 'metro']);
    expect(transit.journey!.totalMinutes).toBe(31);
    expect(transit.journey!.costItems.find((item) => item.label === 'Opal fare (adult)')?.amountCents).toBe(476);
    expect(transit.disruptions.map((item) => item.title)).toContain('Lifts out of service at Chatswood');
    const sent = calls.find((url) => url.pathname === '/v1/tp/trip')!;
    expect(sent.searchParams.get('itdDate')).toBe('20261208');
    expect(sent.searchParams.get('itdTime')).toBe('0900');
    expect(sent.searchParams.get('depArrMacro')).toBe('dep');
    // No Park&Ride car parks are known in this empty store, and it says so rather than inventing one.
    const parkAndRide = data.modes.find((mode) => mode.kind === 'park_and_ride')!;
    expect(parkAndRide.available).toBe(false);
    expect(parkAndRide.reason).toMatch(/no Transport Park&Ride car park near your start/);
    // The router is down, so driving uses an estimate.
    expect(data.modes.find((mode) => mode.kind === 'drive')!.available).toBe(true);
  });

  it('prices the fare for the Opal card the traveller chose, never the adult fare in its place', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/trips/plan', payload: { from: CASTLE_HILL, to: CHATSWOOD, opalCard: 'child' } });
    expect(response.statusCode).toBe(200);
    const transit = (response.json().data as Awaited<ReturnType<typeof plan>>).modes.find((mode) => mode.kind === 'public_transport')!;
    // TfNSW's fare here is the adult one, and this test trip's stops have no locations, so the Child/Youth fare is unknown, with the reason.
    const fare = transit.journey!.costItems.find((item) => item.label.startsWith('Opal fare'))!;
    expect(fare).toMatchObject({ label: 'Opal fare (Child/Youth)', amountCents: null, certainty: 'UNKNOWN', explanation: "MoveAU couldn't work out how far the train goes." });
    const wrong = await app.inject({ method: 'POST', url: '/api/v1/trips/plan', payload: { from: CASTLE_HILL, to: CHATSWOOD, opalCard: 'senior' } });
    expect(wrong.statusCode).toBe(400);
  });

  it('says why when the key is not subscribed to the Trip Planner', async () => {
    tripStatus = 403;
    const data = await plan();
    tripStatus = 200;
    const transit = data.modes.find((mode) => mode.kind === 'public_transport')!;
    expect(transit.available).toBe(false);
    expect(transit.reason).toMatch(/isn't subscribed to the Trip Planner APIs/);
  });

  it('searches places as you type with Transport for NSW, even when OpenStreetMap is unreachable', async () => {
    photonUp = false;
    const response = await app.inject({ method: 'GET', url: '/api/v1/places/search?q=sch' });
    photonUp = true;
    expect(response.statusCode).toBe(200);
    expect(response.json().data.map((place: { name: string }) => place.name)).toEqual(['Schofields', 'Schofields Station', 'Schofields Rd', 'Schofields Rd at Junction Rd']);
  });

  it('always carries the station: a stops-only question is asked as well, and stations go ahead of bus stops', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/places/search?q=scho' });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.map((place: { name: string; kind: string }) => [place.name, place.kind])).toEqual([
      // The stations and stops asked for by name lead, so none is cut off behind streets and places.
      ['Schofields Station', 'station'],
      ['School Rd at Galston Rd', 'stop'],
      ['School Rd', 'street'],
      ['Schofields Park', 'park'],
      ['Big School', 'place'],
    ]);
    const asked = calls.filter((url) => url.pathname === '/v1/tp/stop_finder' && url.searchParams.get('name_sf') === 'scho').map((url) => url.searchParams.get('type_sf'));
    expect(asked.sort()).toEqual(['any', 'stop']);
  });

  it('adds OpenStreetMap places after Transport for NSW ones', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/places/search?q=schofields' });
    expect(response.json().data.map((place: { name: string }) => place.name)).toEqual(['Schofields', 'Schofields Station', 'Schofields Rd', 'Schofields Rd at Junction Rd', 'Schofields Park']);
  });

  it('estimates spaces on arrival from Transport for NSW history, with the live count', async () => {
    calls.length = 0;
    const arriveAt = new Date(NOW + 30 * 60_000).toISOString(); // 9:30 am
    const response = await app.inject({ method: 'GET', url: `/api/v1/parking/facilities/${encodeURIComponent(carParkId)}/prediction?arriveAt=${encodeURIComponent(arriveAt)}` });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.live).toMatchObject({ available: 50, capacity: 300, approximate: true });
    expect(data.prediction).toMatchObject({ status: 'OK', expectedAvailable: 100 });
    expect(data.note).toMatch(/Transport for NSW’s records/);
    // The same weekday on the four weeks before, for this car park.
    const asked = calls.filter((url) => url.pathname === '/v1/carpark/history');
    expect(asked.map((url) => url.searchParams.get('eventdate')).sort()).toEqual(['2026-11-10', '2026-11-17', '2026-11-24', '2026-12-01']);
    expect(new Set(asked.map((url) => url.searchParams.get('facility')))).toEqual(new Set(['31']));
    // Loaded once: a second estimate uses what is stored.
    calls.length = 0;
    await app.inject({ method: 'GET', url: `/api/v1/parking/facilities/${encodeURIComponent(carParkId)}/prediction?arriveAt=${encodeURIComponent(arriveAt)}` });
    expect(calls.filter((url) => url.pathname === '/v1/carpark/history')).toHaveLength(0);
  });

  it('loads the past weeks when one past day alone was polled often', async () => {
    calls.length = 0;
    const store = new MemoryStore({ now: () => NOW });
    const carPark = normaliseCarpark(
      { tsn: '2171', spots: '300', ParkID: '1', facility_id: '31', facility_name: 'Park&Ride - Leppington', tfnsw_facility_id: '2171TPR001', MessageDate: '2026-12-08T08:58:00', location: { suburb: 'Leppington', address: 'Rickard Road', latitude: '-33.9547', longitude: '150.8086' }, occupancy: { total: '250' }, zones: [] },
      NOW,
    );
    await store.saveParking([carPark.facility], [carPark.occupancy]);
    const arriveAt = NOW + 30 * 60_000;
    await store.appendOccupancyHistory(Array.from({ length: 31 }, (_, minute) => ({ facilityId: carPark.facility.id, observedAt: arriveAt - 7 * 86_400_000 + (minute - 15) * 60_000, available: 7, synthetic: false })));
    const history = (async (input: string) => {
      const url = new URL(input);
      calls.push(url);
      return url.pathname === '/v1/carpark/history'
        ? Response.json([{ MessageDate: `${url.searchParams.get('eventdate')}T09:32:10`, spots: '300', occupancy: { total: '200' } }])
        : new Response('down', { status: 503 });
    }) as typeof fetch;
    const server = await buildServer({ config: loadConfig({ DATA_MODE: 'live', TFNSW_API_KEY: 'test-key' }), store, now: () => NOW, assistantUnderstander: null, fetch: history });
    const response = await server.inject({ method: 'GET', url: `/api/v1/parking/facilities/${encodeURIComponent(carPark.facility.id)}/prediction?arriveAt=${encodeURIComponent(new Date(arriveAt).toISOString())}` });
    expect(calls.filter((url) => url.pathname === '/v1/carpark/history')).toHaveLength(4);
    // Four dates: the well-polled one counts once.
    expect(response.json().data.prediction).toMatchObject({ status: 'OK', sampleSize: 4, expectedAvailable: 100, confidence: 'low' });
    await server.close();
  });

  it('fails only when both place searches fail', async () => {
    photonUp = false;
    stopFinderUp = false;
    const response = await app.inject({ method: 'GET', url: '/api/v1/places/search?q=nowhere%20at%20all' });
    photonUp = true;
    stopFinderUp = true;
    expect(response.statusCode).toBe(502);
  });
});

describe('start-up provider check', () => {
  it('logs counts and status for each outside service, and no places or values', async () => {
    const events: Array<Record<string, unknown>> = [];
    const fakeFetch = (async (input: string) => {
      const url = new URL(input);
      if (url.pathname === '/v1/tp/stop_finder') return Response.json(STOP_FINDER);
      if (url.pathname === '/v1/tp/trip') return Response.json(TRIP);
      if (url.pathname === '/v1/carpark/history') return Response.json({ unexpected: [{ a: 1 }] });
      if (url.hostname === 'photon.example') return Response.json({ features: [] });
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    }) as typeof fetch;
    await checkProviders({
      fetch: fakeFetch,
      tfnsw: createTfnswClient({ fetch: fakeFetch, apiKey: 'test-key', now: () => NOW, dailyLimit: 10 }),
      valhallaUrl: 'https://valhalla.example',
      geocoderUrl: 'https://photon.example',
      now: () => NOW,
      log: (event) => events.push(event),
    });
    const byCheck = Object.fromEntries(events.filter((item) => item.check !== 'opal-fares').map(({ ms, event, check, ...rest }) => [check as string, { event, ...rest, ms: typeof ms }]));
    // The fare check: counts, fixed words and field names; no prices, places or stop ids.
    const fares = events.find((item) => item.check === 'opal-fares')!;
    expect(fares).toMatchObject({ ok: true, distanceTable: 'not loaded', journeys: 1, fromPlanner: 1, exact: 0, ranges: 0, unknown: {}, rides: 3, products: { 'Sydney Metro': 1, undefined: 2 } });
    expect(JSON.stringify(fares)).not.toMatch(/Castle Hill|Chatswood|4\.76|476/);
    expect(byCheck).toEqual({
      'tfnsw-place-finder': { event: 'provider-check', ok: true, places: 4, kinds: ['suburb', 'station', 'street', 'stop'], rawTypes: { street: 1, suburb: 1, stop: 2, platform: 1, poi: 1 }, ms: 'number' },
      'tfnsw-trip-planner': { event: 'provider-check', ok: true, journeys: 1, skipped: { 'cancelled service': 1, 'leg without times': 1 }, withFare: 1, realTimeLegs: 1, ms: 'number' },
      'tfnsw-carpark-history': { event: 'provider-check', ok: true, readings: 0, skipped: 0, shape: '{unexpected: [{a: number}]}', ms: 'number' },
      'valhalla-route': { event: 'provider-check', ok: false, failure: 'error', status: null, code: 'NoRoute', ms: 'number' },
      'photon-search': { event: 'provider-check', ok: true, status: 200, ms: 'number' },
    });
  });

  it('describes where fares are, by field names only, when no journey has one', async () => {
    const events: Array<Record<string, unknown>> = [];
    const noFares = { journeys: TRIP.journeys.slice(0, 1).map(({ legs }) => ({ legs, fare: { tickets: [{ id: 't', priceBrutto: 4.76, properties: {} }] } })) };
    const fakeFetch = (async (input: string) => Response.json(new URL(input).pathname === '/v1/tp/trip' ? noFares : {})) as typeof fetch;
    await checkProviders({ fetch: fakeFetch, tfnsw: createTfnswClient({ fetch: fakeFetch, apiKey: 'test-key', now: () => NOW, dailyLimit: 10 }), valhallaUrl: null, geocoderUrl: null, now: () => NOW, log: (event) => events.push(event) });
    expect(events.find((event) => event.check === 'tfnsw-trip-planner')).toMatchObject({
      journeys: 1, withFare: 0, journeyFields: ['legs', 'fare'], ticketFields: ['id', 'priceBrutto', 'properties'], ticketPersons: ['undefined'], priceType: 'number',
    });
  });
});

describe('vehicle feed summary', () => {
  it('counts route-code prefixes and filled fields, without anything about a traveller', () => {
    const summary = summariseVehicles([
      { mode: 'train', routeId: 'BMT_1a', label: '10:05 Central to Katoomba', occupancy: null, bearing: 270, positionSource: 'GPS', state: 'LIVE' },
      { mode: 'train', routeId: 'BMT_2', label: null, occupancy: 'FEW_SEATS_AVAILABLE', bearing: null, positionSource: 'ESTIMATED', state: 'LIVE' },
      { mode: 'metro', routeId: null, label: null, occupancy: null, bearing: 90, positionSource: 'GPS', state: 'STALE' },
    ]);
    expect(summary).toMatchObject({
      check: 'vehicle-fields',
      total: 3,
      modes: { train: 2, metro: 1 },
      routePrefixes: { 'train:BMT': 2, 'metro:(none)': 1 },
      sampleRouteIds: { train: ['BMT_1a', 'BMT_2'], metro: [] },
      sampleLabels: { train: ['10:05 Central to Katoomba'], metro: [] },
      operators: { '(none)': 3 },
      withOccupancy: 1,
      withBearing: 2,
      estimated: 1,
      states: { LIVE: 2, STALE: 1 },
    });
  });
});

describe('Opal fares when the planner gives none', () => {
  it('works the fare out from the stations the planner names, with TfNSW’s track distance', () => {
    const platform = (name: string, id: string, station: string, coord: [number, number]) => ({ id, name: `${name}, Platform 1`, type: 'platform', coord, parent: { id: station, name: `${name}, Sydney`, disassembledName: name, type: 'stop', isGlobalId: true } });
    const body = {
      journeys: [
        {
          legs: [
            {
              origin: { ...platform('Central Station', '2000334', '200060', [-33.8832, 151.2063]), departureTimePlanned: '2026-12-07T21:00:00Z' },
              destination: { ...platform('Parramatta Station', '2150401', '215020', [-33.817, 151.0045]), arrivalTimePlanned: '2026-12-07T21:25:00Z' },
              transportation: { disassembledName: 'T1', product: { class: 1, name: 'Sydney Trains Network' }, operator: { id: 'X0000', name: 'Sydney Trains' } },
              coords: [[-33.8832, 151.2063], [-33.86, 151.1], [-33.817, 151.0045]],
            },
          ],
          fare: { tickets: [] },
        },
      ],
    };
    const rail = { km: (a: { ids: string[] }, b: { ids: string[] }) => (a.ids.includes('200060') && b.ids.includes('215020') ? 23.23 : null), has: () => true };
    const [journey] = journeysFromTrip(body, { rail }).journeys;
    expect(journey!.fareCents).toBeNull();
    expect(journey!.fareEstimates?.adult).toMatchObject({ minCents: 620, maxCents: 620, explanation: expect.stringMatching(/^Adult Opal fare.*track distance table, peak: \$6\.20/) });
    // Child/Youth and Concession: the same band at their own fare.
    expect(journey!.fareEstimates?.child).toMatchObject({ minCents: 310, maxCents: 310, explanation: expect.stringMatching(/^Child\/Youth Opal fare.*peak: \$3\.10/) });
    expect(journey!.fareEstimates?.concession).toMatchObject({ minCents: 310, maxCents: 310, explanation: expect.stringMatching(/^Concession Opal fare/) });
    // Without the table: from the line the train follows.
    expect(journeysFromTrip(body).journeys[0]!.fareEstimates?.adult).toMatchObject({ minCents: 620, maxCents: 620, explanation: expect.stringMatching(/along the line/) });
  });

  it('keeps Transport for NSW’s own fare when it gives one', () => {
    const [journey] = journeysFromTrip(TRIP).journeys;
    expect(journey!.fareCents).toBe(476);
    // The ticket covers the walk and the metro: it is the metro's own fare, shown beside it.
    expect(journey!.legs.map((item) => item.fareCents ?? null)).toEqual([null, 476]);
    // TfNSW's fare is the adult one; MoveAU still answers for every card (here unknown: the stops have no locations).
    expect(Object.keys(journey!.fareEstimates ?? {})).toEqual(['adult', 'child', 'concession']);
    expect(journey!.fareEstimates?.child).toMatchObject({ maxCents: null, explanation: "MoveAU couldn't work out how far the train goes." });
  });
});



describe('a longer walk when the nearest stops have finished', () => {
  const here = { lng: 150.87, lat: -33.69 };
  const there = { lng: 151.1, lat: -33.87 };
  it('asks again when nothing leaves for a long while, or nothing was found, from a coordinate', () => {
    expect(wantsLongerWalk([], NOW, 'depart', here, there)).toBe(true);
    expect(wantsLongerWalk([{ departAt: NOW + LATE_FIRST_MS + 60_000 }], NOW, 'depart', here, there)).toBe(true);
    expect(wantsLongerWalk([{ departAt: NOW + 10 * 60_000 }], NOW, 'depart', here, there)).toBe(false);
  });
  it('asks again for an arrive-by trip only when nothing was found, and never station to station', () => {
    expect(wantsLongerWalk([], NOW, 'arrive', here, there)).toBe(true);
    expect(wantsLongerWalk([{ departAt: NOW + LATE_FIRST_MS + 60_000 }], NOW, 'arrive', here, there)).toBe(false);
    expect(wantsLongerWalk([], NOW, 'depart', { ...here, stopId: '1' }, { ...there, stopId: '2' })).toBe(false);
    expect(wantsLongerWalk([], NOW, 'arrive', { ...here, stopId: '1' }, { ...there, stopId: '2' })).toBe(false);
  });
  it('reads the planner\'s error messages from an empty answer, codes and text only', () => {
    expect(plannerMessages({ version: '10.6.14.22', systemMessages: [{ type: 'error', module: 'BROKER', code: -4000, text: 'no itinerary found', subType: 'x' }, { type: 'warning', code: 1, text: 'ignored' }] })).toEqual(['-4000: no itinerary found']);
    expect(plannerMessages({ journeys: [] })).toEqual([]);
  });
});
