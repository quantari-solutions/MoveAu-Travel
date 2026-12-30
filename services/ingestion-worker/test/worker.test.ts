import { describe, expect, it } from 'vitest';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore, syncAllProviders } from '@moveau/database';
import { createAdapters, createTfnswCarparkAdapter, createTfnswHazardsAdapter } from '@moveau/provider-adapters';
import { IngestionWorker, planJobs } from '../src/worker';

const NOW = Date.parse('2026-12-07T22:00:00.000Z'); // Tuesday 9 am in Sydney

const carparkBody = (facilityId: string) => ({
  tsn: '2155384', spots: '455', facility_id: facilityId, facility_name: `Park&Ride - Facility ${facilityId}`, MessageDate: '2026-12-08T08:59:00',
  location: { suburb: 'Tallawong', address: 'Conferta Avenue', latitude: '-33.6905', longitude: '150.9071' },
  occupancy: { total: '300' }, zones: [],
});

const liveTfnswEnv = {
  DATA_MODE: 'live', TFNSW_API_KEY: 'test-key', ENABLE_TFNSW_CARPARK: 'true', ENABLE_TFNSW_HAZARDS: 'true', ENABLE_TFNSW_VEHICLE_POSITIONS: 'true',
};
const liveTfnsw = loadConfig(liveTfnswEnv);

describe('job planning', () => {
  it('runs only the demo provider in demo mode and says why the others are skipped', () => {
    const plan = planJobs(createAdapters(), loadConfig({}));
    expect(plan.jobs.map((job) => job.id).sort()).toEqual(['moveau-demo:flow', 'moveau-demo:fuel', 'moveau-demo:incidents', 'moveau-demo:parking', 'moveau-demo:transport']);
    expect(plan.skipped.find((item) => item.providerId === 'tfnsw-carpark')?.reason).toMatch(/switched off/);
  });

  it('fits all TfNSW feeds inside the shared daily cap, counting every request a poll makes', () => {
    const plan = planJobs(createAdapters(), liveTfnsw);
    const tfnsw = plan.plans.tfnsw!;
    expect(tfnsw.fits).toBe(true);
    expect(tfnsw.plannedRequestsPerDay).toBeLessThanOrEqual(liveTfnsw.TFNSW_DAILY_REQUEST_LIMIT);
    expect(plan.jobs.map((job) => job.id).sort()).toEqual(['tfnsw-carpark:parking', 'tfnsw-hazards:incidents', 'tfnsw-vehicle-positions-regional:transport', 'tfnsw-vehicle-positions-sydney:transport', 'tfnsw-vehicle-positions:transport']);
    expect(plan.jobs.some((job) => job.adapter.descriptor.id === 'moveau-demo')).toBe(false);
    expect(plan.skipped.filter((item) => /no polling settings/.test(item.reason))).toEqual([]);
  });

  it('stretches TfNSW polling when the cap is low, and drops feeds rather than exceed it', () => {
    const tight = planJobs(createAdapters(), loadConfig({ ...liveTfnswEnv, TFNSW_DAILY_REQUEST_LIMIT: '5000' }));
    expect(tight.plans.tfnsw!.plannedRequestsPerDay).toBeLessThanOrEqual(5000);
    expect(tight.plans.tfnsw!.feeds.some((feed) => feed.status !== 'AS_DESIRED')).toBe(true);
  });
});

describe('ingestion runs', () => {
  it('loads demo data, marks health DEMO and meters no paid usage', async () => {
    const store = new MemoryStore({ now: () => NOW });
    await syncAllProviders(store);
    const worker = new IngestionWorker({ store, config: loadConfig({}), now: () => NOW });
    const outcomes = await worker.runAllOnce();
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
    expect((await store.nearbyParking({ center: { lng: 150.906, lat: -33.6916 }, radiusMetres: 3000 })).length).toBe(3);
    expect((await store.segments({ bbox: null })).length).toBe(5);
    expect((await store.health()).find((h) => h.providerId === 'moveau-demo')?.status).toBe('DEMO');
    expect(await store.usageSince('2000-01-01')).toEqual([]);
    expect((await store.recentRuns(10)).length).toBe(5);
  });

  it('meters every TfNSW request, stores the result and marks the provider CONNECTED', async () => {
    const store = new MemoryStore({ now: () => NOW });
    await syncAllProviders(store);
    const urls: string[] = [];
    const fetcher = (async (input: string | URL | Request) => {
      urls.push(String(input));
      const id = new URL(String(input)).searchParams.get('facility') ?? '0';
      return Response.json(carparkBody(id));
    }) as typeof fetch;
    const worker = new IngestionWorker({ store, config: liveTfnsw, adapters: [createTfnswCarparkAdapter({ facilityIds: ['26', '27', '28'] })], now: () => NOW, fetch: fetcher });
    const [outcome] = await worker.runAllOnce();
    expect(outcome).toMatchObject({ ok: true, records: 3, rejected: 0 });
    expect(urls).toHaveLength(3);
    expect(await store.usageSince('2026-12-07')).toEqual([{ providerId: 'tfnsw-carpark', sku: 'tfnsw-open-data', date: '2026-12-07', requests: 3, failed: 0 }]);
    const record = await store.parkingFacility('tfnsw-carpark:27');
    expect(record?.occupancy).toMatchObject({ capacity: 455, occupied: 300, available: 155, approximate: true, state: 'CONFIRMED_AVAILABLE' });
    expect(record?.occupancy?.source.synthetic).toBe(false);
    expect((await store.health()).find((h) => h.providerId === 'tfnsw-carpark')?.status).toBe('CONNECTED');
  });

  it('records a provider failure with backoff and keeps the last good data', async () => {
    const store = new MemoryStore({ now: () => NOW });
    await syncAllProviders(store);
    const failing = (async () => new Response('upstream detail that must not leak', { status: 503 })) as unknown as typeof fetch;
    const worker = new IngestionWorker({ store, config: liveTfnsw, adapters: [createTfnswCarparkAdapter({ facilityIds: ['26'] })], now: () => NOW, fetch: failing });
    const [outcome] = await worker.runAllOnce();
    expect(outcome!.ok).toBe(false);
    expect(outcome!.retryAfterMs).toBe(60_000);
    expect(outcome!.error).not.toContain('must not leak');
    const health = (await store.health()).find((h) => h.providerId === 'tfnsw-carpark');
    expect(health).toMatchObject({ status: 'ERROR', lastSuccessAt: null });
    expect(await store.usageSince('2026-12-07')).toEqual([{ providerId: 'tfnsw-carpark', sku: 'tfnsw-open-data', date: '2026-12-07', requests: 1, failed: 1 }]);
    expect((await store.recentRuns(1))[0]).toMatchObject({ ok: false, recordsIn: 0 });
  });

  it('quarantines rejected records as a data quality issue', async () => {
    const store = new MemoryStore({ now: () => NOW });
    await syncAllProviders(store);
    const fetcher = (async (input: string | URL | Request) => {
      const id = new URL(String(input)).searchParams.get('facility')!;
      // Facility 28 reports a location in the ocean, outside Australia.
      return Response.json(id === '28' ? { ...carparkBody(id), location: { latitude: '0', longitude: '0' } } : carparkBody(id));
    }) as typeof fetch;
    const worker = new IngestionWorker({ store, config: liveTfnsw, adapters: [createTfnswCarparkAdapter({ facilityIds: ['26', '28'] })], now: () => NOW, fetch: fetcher });
    const [outcome] = await worker.runAllOnce();
    expect(outcome).toMatchObject({ ok: true, records: 1, rejected: 1 });
    expect((await store.qualityIssues(5))[0]).toMatchObject({ providerId: 'tfnsw-carpark', rule: 'REJECTED_RECORDS', quarantined: true });
  });

  it('ends only incidents of the hazard types that answered, and none when every type fails', async () => {
    const hazard = (id: number) => ({ type: 'Feature', id, geometry: { type: 'Point', coordinates: [151.2, -33.87] }, properties: { ended: false, headline: `Hazard ${id}`, lastUpdated: NOW - 5000 } });
    const store = new MemoryStore({ now: () => NOW });
    await syncAllProviders(store);
    let answers: Record<string, number[] | 'timeout'> = { incident: [1, 2], roadwork: [3] };
    const fetcher = (async (input: string | URL | Request) => {
      const answer = answers[String(input).split('/').at(-2)!]!;
      if (answer === 'timeout') throw new Error('The operation was aborted due to timeout');
      return Response.json({ type: 'FeatureCollection', features: answer.map(hazard) });
    }) as typeof fetch;
    const worker = new IngestionWorker({ store, config: liveTfnsw, adapters: [createTfnswHazardsAdapter({ types: ['incident', 'roadwork'] })], now: () => NOW, fetch: fetcher });
    const open = async () => (await store.incidents({ bbox: null })).map((incident) => incident.id).sort();
    await worker.runAllOnce();
    expect(await open()).toEqual(['tfnsw:incident:1', 'tfnsw:incident:2', 'tfnsw:roadwork:3']);

    answers = { incident: [2], roadwork: 'timeout' };
    expect((await worker.runAllOnce())[0]).toMatchObject({ ok: true, records: 1 });
    expect(await open()).toEqual(['tfnsw:incident:2', 'tfnsw:roadwork:3']);

    answers = { incident: 'timeout', roadwork: 'timeout' };
    expect((await worker.runAllOnce())[0]).toMatchObject({ ok: false, error: expect.stringMatching(/timeout/) });
    expect(await open()).toEqual(['tfnsw:incident:2', 'tfnsw:roadwork:3']);

    answers = { incident: [2], roadwork: [] };
    await worker.runAllOnce();
    expect(await open()).toEqual(['tfnsw:incident:2']);
  });

  it('schedules and stops cleanly', async () => {
    const store = new MemoryStore();
    await syncAllProviders(store);
    const worker = new IngestionWorker({ store, config: loadConfig({ WORKER_IDLE_AFTER_SECONDS: '0' }) });
    worker.start();
    await new Promise((resolve) => setTimeout(resolve, 200));
    worker.stop();
    expect((await store.recentRuns(20)).length).toBeGreaterThanOrEqual(5);
  });
});

describe('refresh', () => {
  const setup = (env: Record<string, string> = {}) => {
    let now = NOW;
    const urls: string[] = [];
    const fetcher = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return Response.json(carparkBody(new URL(String(input)).searchParams.get('facility') ?? '0'));
    }) as typeof fetch;
    const store = new MemoryStore({ now: () => now });
    const worker = new IngestionWorker({ store, config: loadConfig({ ...liveTfnswEnv, WORKER_IDLE_AFTER_SECONDS: '0', ...env }), adapters: [createTfnswCarparkAdapter({ facilityIds: ['26', '27'], sleep: async () => undefined })], now: () => now, fetch: fetcher });
    return { store, worker, urls, advance: (ms: number) => (now += ms) };
  };

  it('fetches from the provider at once, then not again within its shortest allowed gap', async () => {
    const { worker, urls, advance } = await (async () => {
      const made = setup();
      await syncAllProviders(made.store);
      return made;
    })();
    const [first] = await worker.refreshNow();
    expect(first).toMatchObject({ jobId: 'tfnsw-carpark:parking', capability: 'parking', status: 'updated', fetchedAt: new Date(NOW).toISOString() });
    expect(urls).toHaveLength(2);
    advance(30_000);
    expect((await worker.refreshNow())[0]!.status).toBe('recent');
    expect(urls).toHaveLength(2);
    advance(31_000);
    expect((await worker.refreshNow())[0]!.status).toBe('updated');
    expect(urls).toHaveLength(4);
  });

  it('waits for a fetch already under way rather than starting a second', async () => {
    const { store, worker, urls } = setup();
    await syncAllProviders(store);
    const [scheduled, tapped] = await Promise.all([worker.runAllOnce(), worker.refreshNow()]);
    expect(scheduled[0]!.ok).toBe(true);
    expect(tapped[0]!.status).toBe('busy');
    expect(urls).toHaveLength(2);
  });

  it('skips a feed whose allowance is nearly used, so taps never run a key over its limit', async () => {
    const { store, worker, urls } = setup({ TFNSW_DAILY_REQUEST_LIMIT: '5000' });
    await syncAllProviders(store);
    // 90% of 5,000 is 4,500 for taps; 4,490 used leaves 10, fewer than the car park poll's 12 requests.
    await store.recordUsage('tfnsw-hazards', 'tfnsw-open-data', '2026-12-07', true, 4_490);
    expect((await worker.refreshNow())[0]!.status).toBe('quota');
    expect(urls).toHaveLength(0);
  });

  it('after the first fetch, polling waits a full interval rather than fetching every feed twice', async () => {
    const { store, worker, urls } = setup();
    await syncAllProviders(store);
    await worker.runAllOnce();
    worker.start(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    worker.stop();
    expect(urls).toHaveLength(2);
  });

  it('gives a provider request a time limit, so one stuck feed cannot hold up the rest', async () => {
    const store = new MemoryStore({ now: () => NOW });
    await syncAllProviders(store);
    const signals: Array<AbortSignal | null | undefined> = [];
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      signals.push(init?.signal);
      return Response.json(carparkBody(new URL(String(input)).searchParams.get('facility') ?? '0'));
    }) as typeof fetch;
    const worker = new IngestionWorker({ store, config: liveTfnsw, adapters: [createTfnswCarparkAdapter({ facilityIds: ['26'] })], now: () => NOW, fetch: fetcher });
    await worker.runAllOnce();
    expect(signals).toHaveLength(1);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
  });

  it('only fetches the feeds asked for', async () => {
    const { store, worker, urls } = setup();
    await syncAllProviders(store);
    expect(await worker.refreshNow(['fuel'])).toEqual([]);
    expect(urls).toHaveLength(0);
  });
});

describe('polling only while the app is used', () => {
  it('downloads nothing while nobody asks, fetches on the first request, and pauses again after five quiet minutes', async () => {
    let now = NOW;
    const urls: string[] = [];
    const fetcher = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return Response.json(carparkBody(new URL(String(input)).searchParams.get('facility') ?? '0'));
    }) as typeof fetch;
    const store = new MemoryStore({ now: () => now });
    await syncAllProviders(store);
    const worker = new IngestionWorker({ store, config: liveTfnsw, adapters: [createTfnswCarparkAdapter({ facilityIds: ['26', '27'], sleep: async () => undefined })], now: () => now, fetch: fetcher });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
    worker.start();
    await settle();
    expect(urls).toHaveLength(0);
    // Asking for fuel or vehicles does not wake the car parks.
    worker.noteDemand(['fuel', 'transport']);
    await settle();
    expect(urls).toHaveLength(0);
    worker.noteDemand(['parking']);
    await settle();
    expect(urls).toHaveLength(2);
    // While it is in use, its regular polling does the fetching, not every request.
    now += 30_000;
    worker.noteDemand(['parking']);
    await settle();
    expect(urls).toHaveLength(2);
    // Back after a pause: fetched again at once.
    now += 10 * 60_000;
    worker.noteDemand(['parking']);
    await settle();
    expect(urls).toHaveLength(4);
    worker.stop();
  });
});
