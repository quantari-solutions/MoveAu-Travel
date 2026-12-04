import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { makeServer } from '../src/server.ts';
import { fixtureClock } from '../src/fixtures.ts';
import { incidentAdapter, melbourneParkingAdapter, normalizeIncidents, normalizeMelbourneParking } from '../src/live.ts';
import { freshness, preferences } from '../src/model.ts';
import { partnerParking } from '../src/partner-parking.ts';
import { MINUTE } from '../src/time.ts';
import { livePlannerEndpoint, requestLivePlan } from '../src/live-planner-client.ts';

const prompt = 'Show live parking near Town Hall';

function exampleIncidents(at: number) {
  return {
    type: 'FeatureCollection', layerName: 'Incident', lastPublished: at - 1000,
    features: [
      { type: 'Feature', id: 1, geometry: { type: 'Point', coordinates: [151.211, -33.871] },
        properties: { ended: false, impactingNetwork: true, displayName: 'Test road impact', lastUpdated: at - 5000,
          isMajor: true, adviceA: 'Use an alternative route', roads: [{ impactedLanes: [{ extent: 'Closed', roadType: 'Road', affectedDirection: 'Eastbound' }] }] } },
      { type: 'Feature', id: 2, geometry: { type: 'Point', coordinates: [151.213, -33.873] },
        properties: { ended: true, impactingNetwork: false, displayName: 'Ended impact', lastUpdated: at - 5000 } },
      { type: 'Feature', id: 3, geometry: { type: 'Point', coordinates: [151.213, -33.873] },
        properties: { ended: false, impactingNetwork: true, displayName: 'Closed lane', lastUpdated: at - 5000,
          roads: [{ impactedLanes: [{ extent: 'Lanes closed' }] }] } },
    ],
  };
}

async function listen(t: { after: (handler: () => void) => void }, options: Parameters<typeof makeServer>[0] = {}) {
  const server = makeServer({ now: () => fixtureClock, ...options });
  t.after(() => { server.closeAllConnections(); server.close(); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return `http://127.0.0.1:${address.port}`;
}

async function post(url: string, input: Record<string, unknown>, extra: Record<string, string> = {}) {
  const response = await fetch(`${url}/api/agent`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...extra },
    body: JSON.stringify({ environment: 'fixture', turns: [prompt], ...input }) });
  return { response, body: await response.json() };
}

test('TfNSW parsing distinguishes lane impacts, ended records and a reported closure', () => {
  const feed = normalizeIncidents(exampleIncidents(fixtureClock), fixtureClock);
  assert.equal(feed.data?.length, 2);
  assert.equal(feed.data?.[0].closure, true);
  assert.equal(feed.data?.[1].closure, false);
  assert.equal(feed.data?.[0].direction, 'Eastbound');
  assert.equal(feed.source?.observedAt, fixtureClock - 1000);
  assert.equal(feed.data?.[0].source.observedAt, fixtureClock - 5000);
  assert.throws(() => normalizeIncidents({ type: 'FeatureCollection', features: [] }, fixtureClock), /Unexpected incident/);
});

test('Disabled credentials never send a provider request', async () => {
  const disabled = incidentAdapter({ enabled: false, key: 'synthetic-testing-key', dailyCap: 5,
    get: async () => { assert.fail('No network call is permitted'); } });
  const data = await disabled.fetchIncidents(fixtureClock);
  assert.equal(data.data, null);
  assert.equal(disabled.status(fixtureClock).attempts, 0);
});

test('Configured provider coalesces requests and caps attempted units with visible thresholds', async () => {
  let calls = 0;
  const sample = incidentAdapter({ enabled: true, key: 'synthetic-testing-key', dailyCap: 2,
    get: async (url, options) => {
      assert.match(String(url), /^https:\/\/api\.transport\.nsw\.gov\.au\//);
      assert.equal(new Headers(options?.headers).get('Authorization'), 'apikey synthetic-testing-key');
      calls++;
      return Response.json(exampleIncidents(fixtureClock));
    } });
  await Promise.all([sample.fetchIncidents(fixtureClock), sample.fetchIncidents(fixtureClock)]);
  assert.equal(calls, 1);
  assert.deepEqual(sample.status(fixtureClock).thresholdsReached, [50]);
  await sample.fetchIncidents(fixtureClock + 3 * MINUTE);
  const refused = await sample.fetchIncidents(fixtureClock + 6 * MINUTE);
  assert.equal(calls, 2);
  assert.match(refused.issue!, /limit/);
  assert.equal(freshness(refused.source!, fixtureClock + 6 * MINUTE), 'stale');
  assert.deepEqual(sample.status(fixtureClock + 6 * MINUTE).thresholdsReached, [50, 75, 90, 100]);
});

test('Provider backoff retries later and cannot mix in synthetic rows', async () => {
  let calls = 0;
  const adapter = incidentAdapter({ enabled: true, key: 'test-key', dailyCap: 10, get: async () => {
    calls++;
    return new Response(null, { status: 429 });
  } });
  assert.equal((await adapter.fetchIncidents(fixtureClock)).data, null);
  assert.equal((await adapter.fetchIncidents(fixtureClock + MINUTE)).data, null);
  assert.equal(calls, 1);
  await adapter.fetchIncidents(fixtureClock + 16 * MINUTE);
  assert.equal(calls, 2);
});

function fixtureBays(at: number) {
  return { total_count: 120, results: [
    { kerbsideid: 90000, location: { lon: 144.964, lat: -37.812 }, status_description: 'Unoccupied',
      lastupdated: new Date(at - 2 * MINUTE).toISOString(), status_timestamp: new Date(at - 3 * MINUTE).toISOString() },
    { kerbsideid: 90001, location: { lon: 144.960, lat: -37.815 }, status_description: 'Unoccupied',
      lastupdated: new Date(at - 90 * MINUTE).toISOString(), status_timestamp: new Date(at - 100 * MINUTE).toISOString() },
  ] };
}

test('Melbourne sensor availability disappears for stale observations while prices stay unknown', () => {
  const feed = normalizeMelbourneParking(fixtureBays(fixtureClock), fixtureClock);
  assert.equal(feed.data?.[0].available, 1);
  assert.equal(feed.data?.[0].feeCents, null);
  assert.equal(feed.data?.[1].available, null);
  assert.equal(freshness(feed.data![1].source, fixtureClock), 'stale');
  assert.equal(feed.data?.[0].source.observedAt, fixtureClock - 3 * MINUTE);
  assert.equal(feed.data?.[0].source.publishedAt, fixtureClock - 2 * MINUTE);
  assert.match(feed.issue!, /2 of 120/);
});

test('Live Melbourne queries use a fixed public search area and the shared spatial lookup', async t => {
  let calls = 0;
  const melbourne = melbourneParkingAdapter(true, async url => {
    calls++;
    const query = new URL(String(url));
    assert.equal(query.hostname, 'data.melbourne.vic.gov.au');
    assert.equal(query.searchParams.get('limit'), '100');
    assert.match(query.searchParams.get('where')!, /POINT\(144\.9631 -37\.8136\)/);
    return Response.json(fixtureBays(fixtureClock));
  });
  const url = await listen(t, { melbourne });
  const input = { environment: 'live', turns: ['Show live parking near Melbourne'], locationConsent: true,
    location: { coordinate: [144.9643239, -37.8098984], jurisdiction: 'VIC' } };
  const first = await post(url, input);
  const second = await post(url, input);
  assert.equal(first.body.items.length, 2);
  assert.equal(second.body.items[1].details[0], 'Spaces unknown');
  assert.equal(calls, 1);
});

test('Mobile live mode uses the planner API and rejects a fixture response', async t => {
  const melbourne = melbourneParkingAdapter(true, async () => Response.json(fixtureBays(fixtureClock)));
  const server = await listen(t, { melbourne });
  assert.equal(livePlannerEndpoint('http://moveau.example'), null);
  assert.equal(livePlannerEndpoint('https://secret@moveau.example'), null);
  const endpoint = livePlannerEndpoint('https://moveau.example');
  assert.equal(endpoint, 'https://moveau.example/api/agent');
  assert.ok(endpoint);
  const turns = ['Show live parking near Melbourne'];
  const result = await requestLivePlan(endpoint, turns, preferences(), null, async (url, options) => {
    assert.equal(url, endpoint);
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    const body = JSON.parse(options.body);
    assert.equal(body.location, undefined);
    assert.equal(body.locationConsent, undefined);
    return fetch(`${server}/api/agent`, options);
  }, new AbortController());
  assert.equal(result.environment, 'live');
  assert.ok(result.items.length > 0);
  assert.equal(result.items[0].source.kind, 'observed');

  await assert.rejects(requestLivePlan(endpoint, turns, preferences(),
    { coordinate: [144.9643239, -37.8098984], jurisdiction: 'VIC' }, async (_, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.locationConsent, true);
      assert.equal(body.location.jurisdiction, 'VIC');
      return Response.json({ ...result, environment: 'fixture' });
    }, new AbortController()), /did not return a MoveAU live result/);
});

test('Default local backend serves the web surface and full conversational acceptance path', async t => {
  const url = await listen(t);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('Content-Security-Policy')!, /frame-ancestors 'none'/);
  const markup = await page.text();
  assert.match(markup, /<html lang="en-AU">/);
  assert.match(markup, /Skip to main content/);
  assert.match(markup, /label for="message"/);
  assert.match(markup, /aria-live="polite"/);
  for (const pathname of ['/app.js', '/map.js', '/style.css', '/health', '/api/costs']) assert.equal((await fetch(url + pathname)).status, 200);
  const { response, body } = await post(url, { turns: [
    'Drive from Schofields to Town Hall, fill up with the cheapest petrol on my way.', 'Avoid tolls', 'I need 50 litres of U95', 'No more than 5 minutes detour',
  ] });
  assert.equal(response.status, 200);
  assert.equal(body.options[0].fuelStop.price.fuel, 'U95');
  assert.equal(body.options[0].route.tolled, false);
  assert.ok(body.sources.every((source: { kind: string }) => source.kind === 'synthetic'));
});

test('Provider mode never falls back to synthetic parking or travel', async t => {
  const url = await listen(t);
  const live = await post(url, { environment: 'live' });
  assert.equal(live.body.environment, 'live');
  assert.equal(live.body.items.length, 0);
  assert.match(live.body.notes.join(' '), /no connected provider/);
  const route = await post(url, { environment: 'live', turns: ['Drive from Schofields to Town Hall'] });
  assert.equal(route.body.options.length, 0);
  assert.equal(route.body.sources.length, 0);
});

test('Authorised incident adapter uses the same spatial layer API and hides credentials', async t => {
  const provider = incidentAdapter({ enabled: true, key: 'local-test-key', dailyCap: 3,
    get: async () => Response.json(exampleIncidents(fixtureClock)) });
  const url = await listen(t, { provider });
  const result = await post(url, { environment: 'live', turns: ['Are any roads closed near Town Hall?'] });
  assert.equal(result.body.items.length, 2);
  assert.equal(result.body.items[0].source.kind, 'observed');
  assert.match(result.body.items[0].details.join(' '), /Closure reported/);
  assert.ok(!JSON.stringify(result.body).includes('local-test-key'));
});

test('Local API rejects wrong origin, invalid consent and malformed choices', async t => {
  const url = await listen(t);
  assert.equal((await post(url, {}, { Origin: 'https://example.org' })).response.status, 403);
  assert.equal((await post(url, { scenario: 'undocumented' })).response.status, 400);
  assert.equal((await post(url, { preferences: { litres: '50' } })).response.status, 400);
  const location = { coordinate: [150.8759, -33.7044], jurisdiction: 'NSW' };
  assert.equal((await post(url, { location })).response.status, 400);
  assert.equal((await post(url, { location, locationConsent: true })).response.status, 200);
  assert.equal((await fetch(`${url}/api/agent`, { method: 'POST', body: 'plain' })).status, 415);
  assert.equal((await fetch(`${url}/api/agent`, { method: 'POST', body: ' '.repeat(33000), headers: { 'Content-Type': 'application/json' } })).status, 413);
});

test('Local rate control and FinOps distinguish permitted spend and billed costs', async t => {
  const url = await listen(t, { requestLimit: 1 });
  assert.equal((await post(url, {})).response.status, 200);
  assert.equal((await post(url, {})).response.status, 429);
  const register = await (await fetch(`${url}/api/costs`)).json();
  assert.equal(register.approvedSpendAud, 0);
  assert.equal(register.billedAud, null);
  assert.equal(register.models.length, 18);
  assert.equal(register.models[0].estimatedAud, null);
  assert.ok(register.register.some((item: { rateStatus: string }) => item.rateStatus === 'Quotation required'));
});

test('Partner parking intake authenticates and validates observations before the shared lookup', async t => {
  const token = 'purely-synthetic-fixture-parking-key';
  const partner = partnerParking('fixture-operator', token);
  const url = await listen(t, { partner });
  const report = { facilityId: 'sample', name: 'Test partner garage', jurisdiction: 'NSW', coordinate: [151.207, -33.875],
    capacity: 110, available: 11, feeCents: null, accessible: null, rules: null, observedAt: fixtureClock - MINUTE };
  const publish = (values: Record<string, unknown>, authorized = true) => fetch(`${url}/api/operator/parking`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(authorized ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(values) });
  assert.equal((await publish(report, false)).status, 401);
  assert.equal((await publish({ ...report, available: 900 })).status, 400);
  assert.equal((await publish({ ...report, observedAt: fixtureClock + 1000 })).status, 400);
  assert.equal((await publish(report)).status, 201);
  assert.equal((await publish(report)).status, 200);
  assert.equal((await publish({ ...report, available: 10 })).status, 409);
  const live = await post(url, { environment: 'live' });
  assert.equal(live.body.items[0].name, report.name);
  assert.equal(live.body.items[0].details[0], '11 of 110 spaces reported');
  assert.ok(!JSON.stringify(live.body).includes(token));
});
