import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@moveau/configuration';
import { encodeGtfsRealtime } from '@moveau/transport';
import {
  coverageMatrix,
  createAdapters,
  createDemoAdapter,
  createFuelcheckAdapter,
  createTfnswCarparkAdapter,
  createTfnswHazardsAdapter,
  createTfnswVehiclesAdapter,
  sharedTfnswBudget,
  VEHICLE_FEEDS,
  demoFuel,
  demoJourneyOptions,
  demoParking,
  normaliseCarpark,
  normaliseFuelcheck,
  normaliseHazards,
  normaliseMelbourneSensors,
  parseFacilityList,
  parseFuelcheckTime,
  registryEntries,
  vehiclesFromFeed,
  type AdapterContext,
} from '../src';

/** Verbatim sample feed from "Car Park API", TfNSW, November 2026, section 2.1.5. */
const TFNSW_SAMPLE = {
  tsn: '2155384', time: '785808515', spots: '123',
  zones: [{ spots: '123', zone_id: '1', occupancy: { loop: '4786', total: '123', monthlies: null, open_gate: null, transients: null }, zone_name: 'SYD396A Tallawong P1 Car Park', parent_zone_id: '0' }],
  ParkID: '1',
  location: { suburb: 'Tallawong', address: 'Conferta Avenue', latitude: '-33.69304704', longitude: '150.9052577' },
  occupancy: { loop: '4786', total: '123', monthlies: null, open_gate: null, transients: null },
  MessageDate: '2024-11-25T11:08:35', facility_id: '26', facility_name: 'Park&Ride - Tallawong P1', tfnsw_facility_id: '2155384TPR001',
};

describe('TfNSW Car Park normaliser (official sample feed)', () => {
  const fetchedAt = Date.parse('2024-11-25T11:10:00+11:00');
  const result = normaliseCarpark(TFNSW_SAMPLE, fetchedAt);

  it('maps spots and occupancy.total, and applies availability = spots - total', () => {
    expect(result.facility.totalSpaces).toBe(123);
    expect(result.occupancy).toMatchObject({ capacity: 123, occupied: 123, available: 0, occupancyPercent: 100, approximate: true });
  });

  it('reports a full car park as CONFIRMED_OCCUPIED ("Full" below 1 space)', () => expect(result.occupancy.state).toBe('CONFIRMED_OCCUPIED'));

  it('reads MessageDate as Sydney local time, not UTC', () => expect(result.occupancy.source.observedAt).toBe('2024-11-25T00:08:35.000Z'));

  it('uses entry coordinates, links the transit stop and keeps the ID scoped', () => {
    expect(result.facility.location).toEqual({ lng: 150.9052577, lat: -33.69304704 });
    expect(result.facility.linkedStopId).toBe('2155384');
    expect(result.facility.id).toBe('tfnsw-carpark:26');
    expect(result.facility.address).toBe('Conferta Avenue, Tallawong');
  });

  it('reports no zones when there is only one (the whole car park), and names each level when there are more', () => {
    expect(result.occupancy.zones).toEqual([]);
    const levels = normaliseCarpark({
      ...TFNSW_SAMPLE, spots: '300', occupancy: { total: '200' }, facility_name: 'Park&Ride - Gordon Henry St (north)',
      zones: [
        { spots: '100', zone_id: '1', occupancy: { total: '100' }, zone_name: 'SYD123A Gordon Henry St (north) Car Park Level 1', parent_zone_id: '0' },
        { spots: '100', zone_id: '2', occupancy: { total: '60' }, zone_name: 'SYD123A Gordon Henry St (north) Car Park Level 2', parent_zone_id: '0' },
        { spots: '100', zone_id: '3', occupancy: { total: '40' }, zone_name: 'SYD123A Gordon Henry St (north) Car Park Level 3', parent_zone_id: '0' },
      ],
    }, fetchedAt).occupancy.zones;
    expect(levels).toEqual([
      { id: '1', name: 'Level 1', capacity: 100, occupied: 100, available: 0 },
      { id: '2', name: 'Level 2', capacity: 100, occupied: 60, available: 40 },
      { id: '3', name: 'Level 3', capacity: 100, occupied: 40, available: 60 },
    ]);
  });

  it('marks old readings STALE', () => {
    expect(normaliseCarpark(TFNSW_SAMPLE, fetchedAt + 3 * 3600_000).occupancy.state).toBe('STALE');
  });

  it('keeps occupancy unknown when total is missing', () => {
    const missing = normaliseCarpark({ ...TFNSW_SAMPLE, occupancy: { total: null } }, fetchedAt);
    expect(missing.occupancy.available).toBeNull();
    expect(missing.occupancy.state).toBe('LOCATION_ONLY');
  });

  it('rejects a record without a valid Australian location', () => {
    expect(() => normaliseCarpark({ ...TFNSW_SAMPLE, location: { latitude: '0', longitude: '0' } }, fetchedAt)).toThrow();
  });

  it('skips historical-only facilities in the facility list', () => {
    expect(parseFacilityList({ '1': 'Tallawong Station Car Park (Historical Only)', '26': 'Park&Ride - Tallawong P1' })).toEqual([{ id: '26', name: 'Park&Ride - Tallawong P1' }]);
  });
});

describe('TfNSW Car Park adapter behaviour', () => {
  const base = loadConfig({ DATA_MODE: 'live', ENABLE_TFNSW_CARPARK: 'true', TFNSW_API_KEY: 'test-key' });
  const fakeFetch = (handler: (url: string, init?: RequestInit) => Response): typeof fetch => (async (input: string | URL | Request, init?: RequestInit) => handler(String(input), init)) as typeof fetch;

  it('is DISABLED by default and MISSING_CREDENTIALS without a key', () => {
    const adapter = createTfnswCarparkAdapter();
    expect(adapter.configuredStatus(loadConfig({})).status).toBe('DISABLED');
    expect(adapter.configuredStatus(loadConfig({ DATA_MODE: 'live', ENABLE_TFNSW_CARPARK: 'true' })).status).toBe('MISSING_CREDENTIALS');
  });

  it('sends the key as "Authorization: apikey ..." and never in the URL', async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const adapter = createTfnswCarparkAdapter({ facilityIds: ['26'] });
    const context: AdapterContext = {
      config: base, now: () => Date.parse('2024-11-25T11:10:00+11:00'),
      fetch: fakeFetch((url, init) => {
        seen.push({ url, auth: new Headers(init?.headers).get('authorization') });
        return Response.json(TFNSW_SAMPLE);
      }),
    };
    const result = await adapter.fetchParking!(context);
    expect(result.ok).toBe(true);
    expect(seen[0]).toEqual({ url: 'https://api.transport.nsw.gov.au/v1/carpark?facility=26', auth: 'apikey test-key' });
  });

  it('stops at the local daily cap', async () => {
    const adapter = createTfnswCarparkAdapter({ facilityIds: ['26', '27', '28'], dailyLimit: 2 });
    let calls = 0;
    const result = await adapter.fetchParking!({ config: base, now: () => Date.now(), fetch: fakeFetch(() => { calls++; return Response.json(TFNSW_SAMPLE); }) });
    expect(calls).toBe(2);
    expect(result.ok && result.notes.join(' ')).toMatch(/cap reached/);
  });

  it('shares one TfNSW daily budget across the Car Park and hazards adapters', async () => {
    const shared = sharedTfnswBudget();
    const config = loadConfig({ DATA_MODE: 'live', ENABLE_TFNSW_CARPARK: 'true', ENABLE_TFNSW_HAZARDS: 'true', TFNSW_API_KEY: 'test-key', TFNSW_DAILY_REQUEST_LIMIT: '3' });
    let calls = 0;
    const fetcher = fakeFetch((url) => { calls++; return url.includes('hazards') ? Response.json({ type: 'FeatureCollection', features: [] }) : Response.json(TFNSW_SAMPLE); });
    const context: AdapterContext = { config, now: () => Date.now(), fetch: fetcher };
    await createTfnswCarparkAdapter({ facilityIds: ['26', '27'], budget: shared }).fetchParking!(context);
    const hazards = await createTfnswHazardsAdapter({ types: ['incident', 'roadwork'], budget: shared }).fetchIncidents!(context);
    expect(calls).toBe(3);
    expect(hazards.ok && hazards.notes.join(' ')).toMatch(/cap reached/);
    expect(shared.get(context).snapshot().remaining).toBe(0);
  });

  it('asks again after a burst 429 and keeps the car parks already read', async () => {
    const waits: number[] = [];
    const adapter = createTfnswCarparkAdapter({ facilityIds: ['26', '27', '28'], sleep: async (ms) => { waits.push(ms); } });
    let calls = 0;
    const fetcher = fakeFetch((url) => {
      calls++;
      // Car park 27 is rate limited once, then answers; 28 is rate limited every time.
      if (url.endsWith('facility=27') && calls === 2) return new Response('', { status: 429 });
      if (url.endsWith('facility=28')) return new Response('', { status: 429 });
      return Response.json({ ...TFNSW_SAMPLE, facility_id: url.slice(-2) });
    });
    const result = await adapter.fetchParking!({ config: base, now: () => 1_000_000, fetch: fetcher });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.facilities.map((f) => f.providerFacilityId)).toEqual(['26', '27']);
      expect(result.notes.join(' ')).toMatch(/rate limit met 3 time/);
      expect(result.notes.join(' ')).toMatch(/1 car park\(s\) not read/);
    }
    expect(calls).toBe(6); // 26; 27 twice; 28 three times
    expect(waits).toEqual([120, 1500, 120, 1500, 3000]);
    // The provider's wait is honoured on the next poll, and it is short: a burst limit, not a spent quota.
    const next = await adapter.fetchParking!({ config: base, now: () => 1_000_000 + 5_000, fetch: fetcher });
    expect(next.ok).toBe(false);
    if (!next.ok) expect(next.retryAfterMs).toBe(15_000);
    const later = await adapter.fetchParking!({ config: base, now: () => 1_000_000 + 25_000, fetch: fakeFetch(() => Response.json(TFNSW_SAMPLE)) });
    expect(later.ok).toBe(true);
  });

  it('reports a 429 on the first car park as a short wait, not five minutes', async () => {
    const adapter = createTfnswCarparkAdapter({ facilityIds: ['26'], sleep: async () => undefined });
    const result = await adapter.fetchParking!({ config: base, now: () => 1_000_000, fetch: fakeFetch(() => new Response('', { status: 429 })) });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.retryAfterMs).toBe(20_000);
  });

  it('backs off after a 403 over-quota response without leaking the body', async () => {
    const adapter = createTfnswCarparkAdapter({ facilityIds: ['26'] });
    const forbidden = fakeFetch(() => new Response('{"secret":"do-not-echo"}', { status: 403, headers: { 'X-Error-Detail': 'Account Over Quota Limit' } }));
    const first = await adapter.fetchParking!({ config: base, now: () => 1_000_000, fetch: forbidden });
    expect(first.ok).toBe(false);
    if (!first.ok) {
      expect(first.error).toContain('Account Over Quota Limit');
      expect(first.error).not.toContain('do-not-echo');
      expect(first.retryAfterMs).toBe(15 * 60_000);
    }
    const second = await adapter.fetchParking!({ config: base, now: () => 1_000_000 + 60_000, fetch: forbidden });
    expect(!second.ok && second.error).toMatch(/Backing off/);
  });
});

describe('Live Traffic NSW hazards normaliser', () => {
  const at = Date.parse('2026-12-07T08:00:00+11:00');
  const feed = {
    type: 'FeatureCollection', layerName: 'Incident', lastPublished: at - 1000,
    features: [
      { type: 'Feature', id: 1, geometry: { type: 'Point', coordinates: [151.211, -33.871] }, properties: { ended: false, impactingNetwork: true, displayName: 'Crash', headline: 'CRASH Pitt St, Sydney', mainCategory: 'Crash', created: at - 600_000, lastUpdated: at - 5000, isMajor: true, adviceA: 'Use an alternative route', roads: [{ mainStreet: 'Pitt St', suburb: 'Sydney', impactedLanes: [{ extent: 'Closed', affectedDirection: 'Northbound' }] }] } },
      { type: 'Feature', id: 2, geometry: { type: 'Point', coordinates: [151.213, -33.873] }, properties: { ended: true, displayName: 'Ended impact', lastUpdated: at - 5000 } },
      { type: 'Feature', id: 3, geometry: { type: 'Point', coordinates: [151.213, -33.873] }, properties: { ended: false, impactingNetwork: true, isInitialReport: true, displayName: 'Breakdown', roads: [{ impactedLanes: [{ extent: 'Closed' }] }] } },
      { type: 'Feature', id: 4, geometry: { type: 'Point', coordinates: [0, 0] }, properties: { ended: false, displayName: 'Bad coordinates' } },
    ],
  };
  const { incidents, rejected } = normaliseHazards(feed, at);
  it('drops ended records and rejects invalid ones', () => {
    expect(incidents.map((incident) => incident.id)).toEqual(['tfnsw:incident:1', 'tfnsw:incident:3']);
    expect(rejected).toBe(1);
  });
  it('maps category, severity, direction, roads and closure', () => {
    expect(incidents[0]).toMatchObject({ category: 'crash', severity: 'major', direction: 'Northbound', isClosure: true, roads: ['Pitt St, Sydney'] });
  });
  it('does not treat an unconfirmed initial report as a closure', () => expect(incidents[1]!.isClosure).toBe(false));
  it('never invents a clearance time', () => expect(incidents.every((incident) => incident.expectedClearanceAt === null)).toBe(true));
  it('rejects an unexpected schema', () => expect(() => normaliseHazards({ type: 'Other' }, at)).toThrow());
});

describe('City of Melbourne sensors normaliser', () => {
  const at = Date.parse('2026-12-07T09:00:00+11:00');
  const row = (id: number, status: string, minutesAgo: number) => ({ kerbsideid: id, status_description: status, status_timestamp: new Date(at - minutesAgo * 60_000).toISOString(), lastupdated: new Date(at - minutesAgo * 60_000 + 30_000).toISOString(), location: { lon: 144.96, lat: -37.81 } });
  it('maps presence to occupancy and marks old readings STALE', () => {
    const result = normaliseMelbourneSensors({ total_count: 3, results: [row(1, 'Unoccupied', 1), row(2, 'Present', 2), row(3, 'Unoccupied', 60)] }, at);
    expect(result.occupancy.map((item) => [item.available, item.state])).toEqual([[1, 'CONFIRMED_AVAILABLE'], [0, 'CONFIRMED_OCCUPIED'], [1, 'STALE']]);
    expect(result.facilities[0]!.prices.confirmedFree).toBe(false);
  });
  it('rejects unknown statuses', () => expect(normaliseMelbourneSensors({ results: [row(4, 'Maybe', 1), row(5, 'Present', 1)] }, at).rejected).toBe(1));

  it('parses a real council response (7 Dec 2026) and flags long-unchanged sensors as stale', () => {
    const real = JSON.parse(readFileSync(new URL('./fixtures/melbourne-sensors-2026-12-07.json', import.meta.url), 'utf8'));
    const result = normaliseMelbourneSensors(real, Date.parse('2026-12-07T03:56:00Z'));
    expect(result.rejected).toBe(0);
    expect(result.facilities).toHaveLength(20);
    // Suspect: 12112-12127 (status since Sep/Oct 2026), 21742 (since May 2024),
    // 10883 (since 30 Nov) and 10897 (since 3 Dec 21:17Z): ten bays older than 72 h.
    expect(result.suspectSensors).toBe(10);
    const byId = Object.fromEntries(result.occupancy.map((item) => [item.facilityId, item]));
    expect(byId['melbourne-bay:21742']).toMatchObject({ state: 'STALE', available: null });
    expect(byId['melbourne-bay:13149']).toMatchObject({ state: 'CONFIRMED_OCCUPIED', available: 0 });
    expect(byId['melbourne-bay:10896']).toMatchObject({ state: 'CONFIRMED_AVAILABLE', available: 1 });
    expect(byId['melbourne-bay:10883']!.state).toBe('STALE'); // unoccupied since 30 Nov: older than 72 h
  });
});

describe('NSW FuelCheck normaliser', () => {
  const at = Date.parse('2026-12-07T10:00:00+11:00');
  it('parses NSW local timestamps', () => expect(new Date(parseFuelcheckTime('07/12/2026 09:30:00')!).toISOString()).toBe('2026-12-06T22:30:00.000Z'));
  it('maps stations and prices, rejecting unknown fuel codes and bad prices', () => {
    const result = normaliseFuelcheck({
      stations: [{ code: '1234', brand: 'Brand', name: 'Station', address: '1 Road, Suburb NSW 2000', location: { latitude: -33.8, longitude: 151.0 }, state: 'NSW' }],
      prices: [
        { stationcode: '1234', fueltype: 'U91', price: 189.9, lastupdated: '07/12/2026 09:30:00' },
        { stationcode: '1234', fueltype: 'XYZ', price: 189.9, lastupdated: '07/12/2026 09:30:00' },
        { stationcode: '1234', fueltype: 'E10', price: 1.85, lastupdated: '07/12/2026 09:30:00' },
        { stationcode: '9999', fueltype: 'U91', price: 189.9, lastupdated: '07/12/2026 09:30:00' },
      ],
    }, at);
    expect(result.prices).toHaveLength(1);
    expect(result.prices[0]).toMatchObject({ fuelType: 'U91', centsPerLitre: 189.9, state: 'REPORTED' });
    expect(result.rejected).toBe(3);
    expect(result.skipped).toEqual(["Fuel types MoveAU doesn't show: XYZ 1.", '1 prices outside the believable range.', '1 prices for stations not in the load.']);
  });
  it('accepts station codes sent as numbers', () => {
    const result = normaliseFuelcheck({
      stations: [{ code: 1234, brand: 'Brand', name: 'Station', location: { latitude: -33.8, longitude: 151.0 }, state: 'NSW' }],
      prices: [{ stationcode: 1234, fueltype: 'U91', price: 189.9, lastupdated: '07/12/2026 09:30:00' }],
    }, at);
    expect(result.prices).toHaveLength(1);
    expect(result.prices[0]!.stationId).toBe('fuelcheck:1234');
    expect(result.rejectedShapes).toEqual([]);
  });
  it('reports the shape of records that do not parse, without their values', () => {
    const result = normaliseFuelcheck({
      stations: [{ id: 'abc', position: { lat: -33.8, lng: 151.0 } }],
      prices: [{ station: 'abc', fuel: 'U91', cents: 189.9 }],
    }, at);
    expect(result.prices).toHaveLength(0);
    expect(result.rejectedShapes).toEqual([
      'station {id: string, position: {lat: number, lng: number}}',
      'price {station: string, fuel: string, cents: number}',
    ]);
    expect(result.rejectedShapes.join(' ')).not.toMatch(/abc|189|151/);
  });
  it('is verified live and off by default', () => {
    const adapter = createFuelcheckAdapter();
    expect(adapter.descriptor.verification).toBe('VERIFIED_LIVE');
    expect(adapter.configuredStatus(loadConfig({})).status).toBe('DISABLED');
  });
});

describe('GTFS-RT vehicle positions', () => {
  const fakeFetch = (handler: (url: string, init?: RequestInit) => Response): typeof fetch => (async (input: string | URL | Request, init?: RequestInit) => handler(String(input), init)) as typeof fetch;
  it('labels header-only timestamps as ESTIMATED, not LIVE', () => {
    const now = 1_800_000_000_000;
    const payload = encodeGtfsRealtime({ header: { gtfsRealtimeVersion: '2.0', timestamp: 1_800_000_000 }, entity: [
      { id: '1', vehicle: { vehicle: { id: 'A' }, position: { latitude: -33.8, longitude: 151.2 }, timestamp: 1_799_999_990 } },
      { id: '2', vehicle: { vehicle: { id: 'B' }, position: { latitude: -33.81, longitude: 151.21 } } },
    ] });
    const { vehicles } = vehiclesFromFeed(payload, 'metro', now);
    expect(vehicles.map((vehicle) => vehicle.state)).toEqual(['LIVE', 'ESTIMATED']);
  });

  it('covers every TfNSW vehicle feed in three groups, each with its mode and operator', () => {
    const byGroup = (group: string) => VEHICLE_FEEDS.filter((feed) => feed.group === group);
    expect(byGroup('rail').map((feed) => feed.operator)).toEqual(['Sydney Metro', 'Sydney Trains']);
    expect(new Set(byGroup('sydney').map((feed) => feed.mode))).toEqual(new Set(['bus', 'ferry', 'light_rail']));
    expect(byGroup('sydney')).toHaveLength(7);
    expect(byGroup('regional')).toHaveLength(14);
    expect(byGroup('regional')[0]).toMatchObject({ mode: 'train', operator: 'NSW TrainLink' });
    expect(new Set(VEHICLE_FEEDS.map((feed) => feed.path)).size).toBe(VEHICLE_FEEDS.length);
  });

  it('keeps the feeds that answer when one fails, and names the operator on each vehicle', async () => {
    const config = loadConfig({ DATA_MODE: 'live', ENABLE_TFNSW_VEHICLE_POSITIONS: 'true', TFNSW_API_KEY: 'test-key' });
    const feed = encodeGtfsRealtime({ header: { gtfsRealtimeVersion: '2.0', timestamp: 1_800_000_000 }, entity: [
      { id: '1', vehicle: { vehicle: { id: 'F1' }, position: { latitude: -33.86, longitude: 151.21 }, timestamp: 1_799_999_990 } },
    ] });
    const adapter = createTfnswVehiclesAdapter({ group: 'sydney', dailyLimit: 100 });
    const result = await adapter.fetchTransport!({
      config, now: () => 1_800_000_000_000,
      fetch: fakeFetch((url) => (url.includes('/ferries/sydneyferries') ? new Response(feed, { status: 200 }) : new Response('gone', { status: 404 }))),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.vehicles).toHaveLength(1);
    expect(result.data.vehicles[0]).toMatchObject({ mode: 'ferry', operator: 'Sydney Ferries' });
    expect(result.data.vehicles[0]!.source.providerId).toBe('tfnsw-vehicle-positions-sydney');
    expect(result.notes.filter((note) => /404|gone|HTTP/i.test(note))).toHaveLength(6);
  });

  it('reports a failure, keeping the last positions, when no feed in the group answers', async () => {
    const config = loadConfig({ DATA_MODE: 'live', ENABLE_TFNSW_VEHICLE_POSITIONS: 'true', TFNSW_API_KEY: 'test-key' });
    const adapter = createTfnswVehiclesAdapter({ group: 'regional', dailyLimit: 100 });
    const result = await adapter.fetchTransport!({ config, now: () => Date.now(), fetch: fakeFetch(() => new Response('gone', { status: 404 })) });
    expect(result.ok).toBe(false);
  });

  it('can switch the bus, ferry and light rail group or the regional group off on its own', () => {
    const on = loadConfig({ DATA_MODE: 'live', ENABLE_TFNSW_VEHICLE_POSITIONS: 'true', TFNSW_API_KEY: 'k' });
    const off = loadConfig({ DATA_MODE: 'live', ENABLE_TFNSW_VEHICLE_POSITIONS: 'true', TFNSW_API_KEY: 'k', ENABLE_TFNSW_REGIONAL_POSITIONS: 'false' });
    expect(createTfnswVehiclesAdapter({ group: 'regional' }).configuredStatus(on).status).toBe('CONNECTED');
    expect(createTfnswVehiclesAdapter({ group: 'regional' }).configuredStatus(off).status).toBe('DISABLED');
    expect(createTfnswVehiclesAdapter({ group: 'rail' }).configuredStatus(off).status).toBe('CONNECTED');
  });
});

describe('demo adapter', () => {
  const now = Date.parse('2026-12-07T08:15:00+11:00'); // Monday morning peak
  it('marks every record synthetic', () => {
    const parking = demoParking(now);
    const fuel = demoFuel(now);
    expect([...parking.facilities, ...parking.occupancy, ...fuel.stations, ...fuel.prices].every((item) => item.source.synthetic)).toBe(true);
  });
  it('uses generic demo names for fuel, not real brands', () => expect(demoFuel(now).stations.every((station) => station.name.startsWith('Demo Fuel'))).toBe(true));
  it('fills Park&Ride car parks in the morning peak', () => {
    const occupancy = demoParking(now).occupancy.filter((item) => item.facilityId.startsWith('demo-carpark'));
    const average = occupancy.reduce((sum, item) => sum + (item.occupancyPercent ?? 0), 0) / occupancy.length;
    expect(average).toBeGreaterThan(60);
  });
  it('produces the four-way commute comparison', () => expect(demoJourneyOptions(now, 124).map((option) => option.id)).toEqual(['A', 'B', 'C', 'D']));
  it('is off in live mode', () => expect(createDemoAdapter().configuredStatus(loadConfig({ DATA_MODE: 'live' })).status).toBe('DISABLED'));
});

describe('registry and coverage', () => {
  it('lists built and planned providers for all eight jurisdictions', () => {
    const entries = registryEntries(createAdapters(), loadConfig({}));
    const matrix = coverageMatrix(entries);
    expect(Object.keys(matrix)).toEqual(['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT']);
    expect(matrix.NSW.parking.status).toBe('DEMO');
    expect(matrix.VIC.parking.status).toBe('BUILT_NOT_ENABLED');
    expect(matrix.WA.fuel.status).toBe('PLANNED');
  });
  it('only reports LIVE when a fetch has succeeded', () => {
    const entries = registryEntries(createAdapters(), loadConfig({ DATA_MODE: 'live', ENABLE_TFNSW_CARPARK: 'true', TFNSW_API_KEY: 'k' }));
    expect(coverageMatrix(entries).NSW.parking.status).toBe('CONFIGURED');
    expect(coverageMatrix(entries, new Set(['tfnsw-carpark'])).NSW.parking.status).toBe('LIVE');
  });
  it('keeps every paid provider disabled by default', () => {
    const entries = registryEntries(createAdapters(), loadConfig({}));
    expect(entries.filter((entry) => entry.descriptor.paid).every((entry) => entry.status !== 'CONNECTED')).toBe(true);
  });
});
