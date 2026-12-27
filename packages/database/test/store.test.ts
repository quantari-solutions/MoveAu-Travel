import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FuelPrice, ParkingOccupancy, TrafficIncident } from '@moveau/shared-types';
import { demoDescriptor, demoFuel, demoIncidents, demoParking, demoTrafficSegments, demoVehicles, demoAlerts } from '@moveau/provider-adapters';
import { predictAvailability } from '@moveau/parking';
import { connectionConfig, createdRelations, loadMigrations, migrate, MemoryStore, PostgresStore, seedStore, syncAllProviders, type DataStore } from '../src/index';

const NOW = Date.parse('2026-12-07T02:00:00.000Z'); // Monday 1 pm in Sydney
const TALLAWONG = { lng: 150.906022, lat: -33.69163 };
const TEST_URL = process.env.TEST_DATABASE_URL;

const TABLES = [
  'parking_occupancy_history', 'parking_occupancy', 'parking_prices', 'parking_predictions', 'parking_facilities', 'fuel_price_history', 'fuel_prices',
  'fuel_stations', 'traffic_incidents', 'traffic_segments', 'vehicle_positions', 'service_alerts', 'ingestion_runs', 'provider_health', 'api_usage',
  'data_quality_issues', 'provider_capabilities', 'providers',
];

interface Harness {
  name: string;
  setup?: () => Promise<void>;
  create: () => Promise<DataStore>;
  teardown?: () => Promise<void>;
}

const schema = `moveau_test_${process.pid}`;
const harnesses: Harness[] = [{ name: 'MemoryStore', create: async () => new MemoryStore({ now: () => NOW }) }];
let postgresStore: PostgresStore | null = null;
if (TEST_URL) {
  harnesses.push({
    name: 'PostgresStore',
    setup: async () => {
      const client = new pg.Client(connectionConfig(TEST_URL));
      await client.connect();
      await client.query(`drop schema if exists ${schema} cascade`);
      await client.query(`create schema ${schema}`);
      await client.end();
      const migrator = new pg.Client(connectionConfig(TEST_URL, schema));
      await migrator.connect();
      await migrate(migrator, await loadMigrations());
      await migrator.end();
      postgresStore = new PostgresStore({ connectionString: TEST_URL, schema, now: () => NOW });
    },
    create: async () => {
      await postgresStore!.pool.query(`truncate ${TABLES.join(', ')} restart identity cascade`);
      return postgresStore!;
    },
    teardown: async () => {
      await postgresStore?.close();
      const client = new pg.Client(connectionConfig(TEST_URL));
      await client.connect();
      await client.query(`drop schema if exists ${schema} cascade`);
      await client.end();
    },
  });
}

for (const harness of harnesses) {
  describe(`${harness.name} contract`, () => {
    let store: DataStore;
    beforeAll(async () => harness.setup?.(), 60_000);
    afterAll(async () => harness.teardown?.());
    beforeEach(async () => {
      store = await harness.create();
      await syncAllProviders(store);
    });

    it('removes every demonstration record and keeps live ones', async () => {
      const parking = demoParking(NOW);
      const fuel = demoFuel(NOW);
      const demoFacility = parking.facilities[0]!;
      const liveFacility = { ...demoFacility, id: 'tfnsw-carpark:test', providerId: 'tfnsw-carpark', providerFacilityId: 'test', source: { ...demoFacility.source, providerId: 'tfnsw-carpark', synthetic: false } };
      const demoReading = parking.occupancy.find((o) => o.facilityId === demoFacility.id)!;
      const liveReading = { ...demoReading, facilityId: liveFacility.id, source: { ...demoReading.source, providerId: 'tfnsw-carpark', synthetic: false } };
      await store.saveParking([...parking.facilities, liveFacility], [...parking.occupancy, liveReading]);
      await store.saveFuel(fuel.stations, fuel.prices);
      await store.saveIncidents('moveau-demo', demoIncidents(NOW));
      await store.saveSegments('moveau-demo', demoTrafficSegments(NOW));
      await store.saveVehicles('moveau-demo', demoVehicles(NOW));
      await store.saveAlerts('moveau-demo', demoAlerts(NOW));

      expect(await store.removeSynthetic()).toBeGreaterThan(0);

      const everywhere = { center: liveFacility.location, radiusMetres: 200_000, limit: 500 };
      expect((await store.nearbyParking(everywhere)).map((record) => record.facility.id)).toEqual([liveFacility.id]);
      expect((await store.parkingFacility(liveFacility.id))?.occupancy?.source.synthetic).toBe(false);
      expect(await store.nearbyFuel(everywhere)).toEqual([]);
      const sydney = { bbox: { west: 150, south: -35, east: 152, north: -33 } };
      expect(await store.incidents(sydney)).toEqual([]);
      expect(await store.segments(sydney)).toEqual([]);
      expect(await store.vehicles(sydney)).toEqual([]);
      expect(await store.alerts()).toEqual([]);
      expect(await store.removeSynthetic()).toBe(0);
    });

    it('round-trips a parking facility and its occupancy without turning unknowns into zeros', async () => {
      const snapshot = demoParking(NOW);
      await store.saveParking(snapshot.facilities, snapshot.occupancy);
      const tallawong = await store.parkingFacility('demo-carpark:27');
      expect(tallawong?.facility).toEqual(snapshot.facilities.find((f) => f.id === 'demo-carpark:27'));
      expect(tallawong?.occupancy).toEqual(snapshot.occupancy.find((o) => o.facilityId === 'demo-carpark:27'));
      expect(tallawong?.facility.prices.hourlyCents).toBeNull();
      expect(tallawong?.facility.prices.confirmedFree).toBe(false);

      const street = await store.parkingFacility('demo-norwest-street');
      expect(street?.occupancy?.available).toBeNull();
      expect(street?.occupancy?.state).toBe('LOCATION_ONLY');
      expect(street?.facility.prices.confirmedFree).toBe(true);
      expect(await store.parkingFacility('missing')).toBeNull();
    });

    it('finds parking nearby in distance order, within the radius, by category', async () => {
      const snapshot = demoParking(NOW);
      await store.saveParking(snapshot.facilities, snapshot.occupancy);
      const nearby = await store.nearbyParking({ center: TALLAWONG, radiusMetres: 2500 });
      expect(nearby.map((r) => r.facility.id)).toEqual(['demo-carpark:26', 'demo-carpark:27', 'demo-carpark:28']);
      expect(nearby[0]!.distanceMetres).toBeLessThan(1);
      for (let i = 1; i < nearby.length; i++) expect(nearby[i]!.distanceMetres!).toBeGreaterThanOrEqual(nearby[i - 1]!.distanceMetres!);
      const wide = await store.nearbyParking({ center: TALLAWONG, radiusMetres: 50_000, categories: ['street_free', 'council'] });
      expect(wide.map((r) => r.facility.category).sort()).toEqual(['council', 'street_free']);
      expect(await store.nearbyParking({ center: TALLAWONG, radiusMetres: 50_000, limit: 2 })).toHaveLength(2);
    });

    it('keeps occupancy history, ignores duplicates and never records unknown availability', async () => {
      const first = demoParking(NOW - 15 * 60_000);
      const second = demoParking(NOW);
      await store.saveParking(first.facilities, first.occupancy);
      await store.saveParking(second.facilities, second.occupancy);
      await store.saveParking(second.facilities, second.occupancy);
      const history = await store.occupancyHistory('demo-carpark:27', NOW - 3_600_000);
      expect(history.map((h) => h.observedAt)).toEqual([NOW - 15 * 60_000 - 45_000, NOW - 45_000]);
      expect(await store.occupancyHistory('demo-norwest-street', 0)).toEqual([]);
      const latest = await store.parkingFacility('demo-carpark:27');
      expect(latest?.occupancy?.source.observedAt).toBe(new Date(NOW - 45_000).toISOString());
    });

    it('rejects occupancy for a facility it does not know', async () => {
      const snapshot = demoParking(NOW);
      const orphan: ParkingOccupancy = { ...snapshot.occupancy[0]!, facilityId: 'nope' };
      await expect(store.saveParking([], [orphan])).rejects.toThrow();
    });

    it('keeps the current and upcoming fuel price and drops superseded ones', async () => {
      const fuel = demoFuel(NOW);
      await store.saveFuel(fuel.stations, fuel.prices);
      const base = fuel.prices.find((p) => p.stationId === 'demo-fuel:f1' && p.fuelType === 'U91')!;
      const newer: FuelPrice = { ...base, centsPerLitre: 175.9, effectiveFrom: new Date(NOW - 3_600_000).toISOString() };
      const tomorrow: FuelPrice = { ...base, centsPerLitre: 171.9, effectiveFrom: new Date(NOW + 20 * 3_600_000).toISOString() };
      await store.saveFuel([], [newer, tomorrow]);
      const [record] = await store.nearbyFuel({ center: fuel.stations[0]!.location, radiusMetres: 10, fuelType: 'U91' });
      expect(record?.station.id).toBe('demo-fuel:f1');
      expect(record?.prices.map((p) => [p.centsPerLitre, p.effectiveFrom])).toEqual([
        [175.9, newer.effectiveFrom],
        [171.9, tomorrow.effectiveFrom],
      ]);
      const all = await store.nearbyFuel({ center: fuel.stations[0]!.location, radiusMetres: 10 });
      expect(new Set(all[0]!.prices.map((p) => p.fuelType))).toEqual(new Set(['U91', 'E10', 'P95', 'P98', 'DL', 'LPG']));
      expect((await store.nearbyFuel({ center: TALLAWONG, radiusMetres: 100_000 })).length).toBe(10);
    });

    it('finds the nearest stations that sell a fuel, however many nearer ones do not', async () => {
      const fuel = demoFuel(NOW);
      const station = fuel.stations[0]!;
      const price = fuel.prices.find((p) => p.stationId === station.id && p.fuelType === 'U91')!;
      const stations = Array.from({ length: 60 }, (_, i) => ({ ...station, id: `demo-fuel:row${i}`, providerStationId: `row${i}`, location: { lng: station.location.lng, lat: station.location.lat + i * 0.001 } }));
      await store.saveFuel(stations, [
        ...stations.map((s): FuelPrice => ({ ...price, stationId: s.id })),
        { ...price, stationId: 'demo-fuel:row59', fuelType: 'LPG', centsPerLitre: 99.9 },
      ]);
      const query = { center: station.location, radiusMetres: 20_000, limit: 50 };
      const lpg = await store.nearbyFuel({ ...query, fuelType: 'LPG' });
      expect(lpg.map((r) => [r.station.id, r.prices.map((p) => p.centsPerLitre)])).toEqual([['demo-fuel:row59', [99.9]]]);
      expect(await store.nearbyFuel({ ...query, fuelType: 'U91' })).toHaveLength(50);
      expect(await store.nearbyFuel({ ...query, fuelType: 'DL' })).toEqual([]);
      expect(await store.nearbyFuel(query)).toHaveLength(50);
    });

    it('marks incidents ended when the provider stops reporting them, and filters by box', async () => {
      const incidents = demoIncidents(NOW);
      await store.saveIncidents(demoDescriptor.id, incidents);
      expect(await store.incidents({ bbox: null })).toHaveLength(3);
      await store.saveIncidents(demoDescriptor.id, incidents.slice(1));
      const open = await store.incidents({ bbox: null });
      expect(open.map((i) => i.id).sort()).toEqual(incidents.slice(1).map((i) => i.id).sort());
      const all = await store.incidents({ bbox: null, includeEnded: true });
      expect(all.find((i) => i.id === incidents[0]!.id)?.ended).toBe(true);
      const kellyville = await store.incidents({ bbox: { west: 150.95, south: -33.72, east: 150.97, north: -33.70 } });
      expect(kellyville.map((i) => i.id)).toEqual(['demo-incident:windsor-rd']);
      const roundTrip = open.find((i) => i.id === 'demo-incident:old-northern') as TrafficIncident;
      expect(roundTrip).toEqual(incidents.find((i) => i.id === 'demo-incident:old-northern'));
      expect(roundTrip.expectedClearanceAt).toBeNull();
    });

    it('replaces segments, vehicles and alerts per provider', async () => {
      const segments = demoTrafficSegments(NOW);
      await store.saveSegments(demoDescriptor.id, segments);
      const stored = await store.segments({ bbox: null });
      expect(stored.find((s) => s.id === 'demo-segment:m2')?.geometry).toEqual(segments.find((s) => s.id === 'demo-segment:m2')?.geometry);
      await store.saveSegments(demoDescriptor.id, segments.slice(0, 2));
      expect(await store.segments({ bbox: null })).toHaveLength(2);

      const vehicles = demoVehicles(NOW);
      await store.saveVehicles(demoDescriptor.id, vehicles);
      expect(await store.vehicles({ bbox: null })).toHaveLength(vehicles.length);
      const inCbd = await store.vehicles({ bbox: { west: 151.19, south: -33.88, east: 151.23, north: -33.85 } });
      expect(inCbd.every((v) => v.location.lng >= 151.19)).toBe(true);
      await store.saveVehicles(demoDescriptor.id, []);
      expect(await store.vehicles({ bbox: null })).toEqual([]);

      await store.saveAlerts(demoDescriptor.id, demoAlerts(NOW));
      const alerts = await store.alerts();
      expect(alerts).toEqual(demoAlerts(NOW).map((a) => ({ ...a, source: { ...a.source, observedAt: alerts[0]!.source.observedAt } })));
    });

    it('records runs, health, usage and data quality issues', async () => {
      const run = { providerId: demoDescriptor.id, capability: 'parking', startedAt: new Date(NOW).toISOString(), finishedAt: new Date(NOW + 500).toISOString(), ok: true, recordsIn: 16, recordsRejected: 0, error: null, notes: ['a'] };
      await store.recordRun(run);
      await store.recordRun({ ...run, startedAt: new Date(NOW + 1000).toISOString(), ok: false, error: 'HTTP 503' });
      const runs = await store.recentRuns(10);
      expect(runs.map((r) => r.ok)).toEqual([false, true]);
      expect(runs[1]).toEqual(run);

      await store.saveHealth({ providerId: 'tfnsw-carpark', status: 'ERROR', lastSuccessAt: null, lastErrorAt: new Date(NOW).toISOString(), lastError: 'HTTP 401' });
      await store.saveHealth({ providerId: 'tfnsw-carpark', status: 'CONNECTED', lastSuccessAt: new Date(NOW).toISOString(), lastErrorAt: new Date(NOW).toISOString(), lastError: 'HTTP 401' });
      expect((await store.health()).find((h) => h.providerId === 'tfnsw-carpark')?.status).toBe('CONNECTED');

      await store.recordUsage('tfnsw-carpark', 'tfnsw-open-data', '2026-12-07', true);
      await store.recordUsage('tfnsw-carpark', 'tfnsw-open-data', '2026-12-07', false);
      await store.recordUsage('tfnsw-carpark', 'tfnsw-open-data', '2026-12-06', true);
      expect(await store.usageSince('2026-12-07')).toEqual([{ providerId: 'tfnsw-carpark', sku: 'tfnsw-open-data', date: '2026-12-07', requests: 2, failed: 1 }]);
      // Token-billed SKUs add their token count as units.
      await store.recordUsage('anthropic-claude', 'anthropic-claude-opus-5-5-input', '2026-12-08', true, 1200);
      await store.recordUsage('anthropic-claude', 'anthropic-claude-opus-5-5-input', '2026-12-08', true, 800);
      expect((await store.usageSince('2026-12-08')).find((row) => row.sku === 'anthropic-claude-opus-5-5-input')).toMatchObject({ requests: 2000, failed: 0 });
      await expect(store.recordUsage('anthropic-claude', 'anthropic-claude-opus-5-5-input', '2026-12-08', true, -1)).rejects.toThrow(/non-negative/);

      const issue = { providerId: 'tfnsw-carpark', entity: 'parking_occupancy', entityId: '27', rule: 'OCCUPANCY_EXCEEDS_CAPACITY', detail: 'total 470 > spots 455', quarantined: false, detectedAt: new Date(NOW).toISOString() };
      await store.recordQualityIssue(issue);
      expect(await store.qualityIssues(5)).toEqual([issue]);
    });

    it('adds up anonymous usage counts per day, area, platform and version', async () => {
      await store.recordUsagePing({ date: '2026-12-26', state: 'NSW', region: 'Parramatta', platform: 'android', version: '0.2.204' });
      await store.recordUsagePing({ date: '2026-12-26', state: 'NSW', region: 'Parramatta', platform: 'android', version: '0.2.204' });
      await store.recordUsagePing({ date: '2026-12-26', state: 'NSW', region: 'Bondi', platform: 'ios', version: '0.2.204' });
      await store.recordUsagePing({ date: '2026-12-25', state: 'VIC', region: 'Carlton', platform: 'web', version: '0.2.200' });
      const since = await store.usagePingsSince('2026-12-26');
      expect(since).toEqual([
        { date: '2026-12-26', state: 'NSW', region: 'Bondi', platform: 'ios', version: '0.2.204', count: 1 },
        { date: '2026-12-26', state: 'NSW', region: 'Parramatta', platform: 'android', version: '0.2.204', count: 2 },
      ]);
      expect((await store.usagePingsSince('2026-12-25')).length).toBe(3);
    });

    it('seeds enough synthetic history for a prediction, all flagged synthetic', async () => {
      const summary = await seedStore(store, NOW, { historyDays: 28, historyStepMinutes: 15 });
      expect(summary.facilities).toBe(23);
      expect(summary.historyReadings).toBeGreaterThan(12 * 28 * 90);
      const history = await store.occupancyHistory('demo-carpark:27', NOW - 29 * 86_400_000);
      const prediction = predictAvailability({ history, arriveAt: NOW + 7 * 86_400_000 - 5 * 3_600_000, timeZone: 'Australia/Sydney' });
      expect(prediction.status).toBe('OK');
      const record = await store.parkingFacility('demo-carpark:27');
      expect(record?.facility.source.synthetic).toBe(true);
      expect(record?.occupancy?.source.synthetic).toBe(true);
    });
  });
}

describe.skipIf(!TEST_URL)('PostGIS migrations', () => {
  const migrationSchema = `moveau_migrations_${process.pid}`;
  let client: pg.Client;
  beforeAll(async () => {
    const admin = new pg.Client(connectionConfig(TEST_URL!));
    await admin.connect();
    await admin.query(`drop schema if exists ${migrationSchema} cascade; create schema ${migrationSchema}`);
    await admin.end();
    client = new pg.Client(connectionConfig(TEST_URL!, migrationSchema));
    await client.connect();
  });
  afterAll(async () => {
    await client.query(`drop schema if exists ${migrationSchema} cascade`);
    await client.end();
  });

  it('applies every migration once and refuses an edited one', async () => {
    const migrations = await loadMigrations();
    expect(migrations.map((m) => m.version)).toEqual(['0001_foundation', '0002_transport', '0003_parking', '0004_fuel_traffic', '0005_users_journeys', '0006_vehicle_operator', '0007_parking_zones', '0008_usage_analytics']);
    expect((await migrate(client, migrations)).applied).toHaveLength(8);
    expect((await migrate(client, migrations)).alreadyApplied).toHaveLength(8);
    const edited = migrations.map((m, i) => (i === 2 ? { ...m, checksum: 'changed' } : m));
    await expect(migrate(client, edited)).rejects.toThrow(/changed after it was applied/);
  });

  it('turns on row-level security for every table, so only the owner can read them', async () => {
    const migrations = await loadMigrations();
    const { tables, views } = createdRelations(migrations);
    const { rows } = await client.query<{ name: string; kind: string; rls: boolean; options: string[] | null }>(
      `select c.relname as name, c.relkind as kind, c.relrowsecurity as rls, c.reloptions as options
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = $1 and c.relname = any($2)`,
      [migrationSchema, [...tables, ...views]],
    );
    expect(rows.map((row) => row.name).sort()).toEqual([...tables, ...views].sort());
    expect(rows.filter((row) => row.kind !== 'v' && !row.rls)).toEqual([]);
    expect(rows.filter((row) => row.kind === 'v').map((row) => row.options)).toEqual(views.map(() => ['security_invoker=true']));
    expect((await migrate(client, migrations)).protected).toEqual([]);

    // Another role with read access, like Supabase's public key, sees no rows; the owner sees them all.
    const reader = `moveau_reader_${process.pid}`;
    await client.query(`create role ${reader}`);
    try {
      await client.query(`grant usage on schema ${migrationSchema} to ${reader}; grant select on schema_migrations to ${reader}`);
      expect((await client.query('select count(*)::int as n from schema_migrations')).rows[0].n).toBe(8);
      await client.query(`set role ${reader}`);
      expect((await client.query('select count(*)::int as n from schema_migrations')).rows[0].n).toBe(0);
    } finally {
      await client.query('reset role');
      await client.query(`drop owned by ${reader}; drop role ${reader}`);
    }
  });

  it('enforces the money and range rules in the database', async () => {
    await client.query(`insert into providers (id, name, kind) values ('t', 'Test', 'demo')`);
    await client.query(`insert into fuel_stations (id, provider_id, provider_station_id, name, location, jurisdiction) values ('s', 't', 's', 'S', ST_MakePoint(151, -33)::geography, 'NSW')`);
    await expect(client.query(`insert into fuel_prices (station_id, fuel_type, cents_per_litre, effective_from, state) values ('s', 'U91', 1899, now(), 'LIVE')`)).rejects.toThrow(/check constraint/);
    await expect(client.query(`insert into fuel_prices (station_id, fuel_type, cents_per_litre, effective_from, state) values ('s', 'XYZ', 189.9, now(), 'LIVE')`)).rejects.toThrow();
    await client.query(`insert into parking_facilities (id, provider_id, provider_facility_id, name, category, location) values ('f', 't', 'f', 'F', 'council', ST_MakePoint(151, -33)::geography)`);
    await expect(client.query(`insert into parking_prices (facility_id, hourly_cents) values ('f', -100)`)).rejects.toThrow(/check constraint/);
    await expect(client.query(`insert into parking_prices (facility_id, hourly_cents, confirmed_free) values ('f', 500, true)`)).rejects.toThrow(/check constraint/);
    await expect(client.query(`insert into parking_occupancy (facility_id, available, state) values ('f', -1, 'LIVE')`)).rejects.toThrow();
    const { rows } = await client.query(`select ST_Distance(ST_MakePoint(151.2093, -33.8688)::geography, ST_MakePoint(150.9060, -33.6916)::geography) as d`);
    expect(Number(rows[0].d)).toBeGreaterThan(33_000);
    expect(Number(rows[0].d)).toBeLessThan(36_000);
  });
});

describe('PostgresStore connections', () => {
  it('logs a lost idle connection without its details, rather than ending the process, and limits waiting', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = new PostgresStore({ connectionString: 'postgres://someone:hunter2@db.example.test:5432/moveau' });
    try {
      // An 'error' event with no listener throws, which is what ended the server.
      store.pool.emit('error', Object.assign(new Error('terminated by db.example.test hunter2'), { code: '57P01' }), undefined as never);
      expect(warn).toHaveBeenCalledTimes(1);
      const logged = String(warn.mock.calls[0]![0]);
      expect(logged).toContain('57P01');
      expect(logged).not.toMatch(/hunter2|example\.test/);
      expect(store.pool.options).toMatchObject({ connectionTimeoutMillis: 10_000, query_timeout: 15_000 });
    } finally {
      warn.mockRestore();
      await store.close();
    }
  });

  it.skipIf(!TEST_URL)('carries on after the database closes idle and busy connections', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = new PostgresStore({ connectionString: TEST_URL!, maxConnections: 1 });
    const admin = new pg.Client(connectionConfig(TEST_URL!));
    await admin.connect();
    const pid = async () => Number((await store.pool.query('select pg_backend_pid() as pid')).rows[0].pid);
    try {
      const idle = await pid();
      await admin.query('select pg_terminate_backend($1)', [idle]);
      await vi.waitFor(() => expect(warn).toHaveBeenCalled());
      const next = await pid();
      expect(next).not.toBe(idle);
      // In a transaction, the connection is the store's own to watch.
      const tx = (store as unknown as { tx: (work: (client: pg.PoolClient) => Promise<unknown>) => Promise<unknown> }).tx.bind(store);
      await expect(tx(async (client) => {
        await admin.query('select pg_terminate_backend($1)', [next]);
        await client.query('select pg_sleep(5)');
      })).rejects.toThrow();
      const third = await pid();
      expect(third).not.toBe(next);
      // A query past its limit leaves the connection busy, so it is closed rather than reused.
      await expect(tx((client) => client.query({ text: 'select pg_sleep(8)', query_timeout: 200 } as pg.QueryConfig))).rejects.toThrow(/timeout/);
      expect(await pid()).not.toBe(third);
    } finally {
      warn.mockRestore();
      await admin.end();
      await store.close();
    }
  });
});

describe('createdRelations', () => {
  it('finds every table and view the migrations create', async () => {
    const { tables, views } = createdRelations(await loadMigrations());
    expect(tables).toHaveLength(46); // 45 MoveAU tables and the migrations table
    expect(new Set(tables).size).toBe(tables.length);
    expect(tables).toContain('fuel_prices');
    expect(views).toEqual(['road_closures']);
  });
});

describe('provider registration', () => {
  it('registers every provider whose requests are counted, so the usage table accepts them', async () => {
    const store = new MemoryStore();
    const sync = vi.spyOn(store, 'syncProviders');
    await syncAllProviders(store);
    const ids = sync.mock.calls[0]![0].map((descriptor) => descriptor.id);
    for (const id of ['google-places', 'tomtom-traffic', 'anthropic-claude', 'spoken-voice']) expect(ids).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
