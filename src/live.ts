import { samplePlace } from './fixtures.ts';
import { record, type Feed, type Source } from './model.ts';
import { notConnected, unavailable, type Incident, type Parking, type Providers } from './provider.ts';
import { coordinate } from './spatial.ts';
import { DAY, MINUTE, SECOND } from './time.ts';

const endpoint = 'https://api.transport.nsw.gov.au/v1/live/hazards/incident-open.json';
const dataset = 'https://opendata.prod.transport.nsw.gov.au/data/dataset/live-traffic-hazards';
const coverage = 'TfNSW open incident layer only';
const maximumBytes = 2 * 1024 * 1024;
const bayDataset = 'https://data.melbourne.vic.gov.au/explore/dataset/on-street-parking-bay-sensors/';
const bayEndpoint = new URL('https://data.melbourne.vic.gov.au/api/explore/v2.1/catalog/datasets/on-street-parking-bay-sensors/records');
// Limit the upstream query to a public CBD centre. User coordinates stay local.
bayEndpoint.searchParams.set('where', "within_distance(location, GEOM'POINT(144.9631 -37.8136)', 2 km)");
bayEndpoint.searchParams.set('order_by', 'lastupdated DESC');
bayEndpoint.searchParams.set('limit', '100');

function maybeRecord(input: unknown): Record<string, unknown> | null {
  return typeof input === 'object' && input !== null && !Array.isArray(input) ? input as Record<string, unknown> : null;
}

function dataTime(value: unknown, now: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= Date.UTC(2000, 0, 1) && value <= now + MINUTE ? value : null;
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/<[^>]*>/g, ' ').trim().slice(0, 360);
  return clean || null;
}

export function normalizeIncidents(document: unknown, fetchedAt: number): Feed<Incident[]> {
  const collection = record(document);
  if (collection.type !== 'FeatureCollection' || collection.layerName !== 'Incident' || !Array.isArray(collection.features)) {
    throw new Error('Unexpected incident feed schema.');
  }
  const publishedAt = dataTime(collection.lastPublished, fetchedAt);
  if (publishedAt === null) throw new Error('Incident feed has no usable publication timestamp.');
  const source: Source = {
    name: 'Transport for NSW · Live Traffic NSW', url: dataset, coverage, kind: 'observed',
    observedAt: publishedAt, fetchedAt, expiresAt: publishedAt + 10 * MINUTE,
  };
  const result = new Map<string, Incident>();
  let rejected = 0;
  for (const raw of collection.features as unknown[]) {
    const feature = maybeRecord(raw);
    const properties = maybeRecord(feature?.properties);
    const geometry = maybeRecord(feature?.geometry);
    const point = geometry?.type === 'Point' ? coordinate(geometry.coordinates) : null;
    const id = feature?.id;
    if (feature?.type !== 'Feature' || (typeof id !== 'number' && typeof id !== 'string') || !point || !properties || typeof properties.ended !== 'boolean') {
      rejected++;
      continue;
    }
    if (properties.ended) continue;
    const titles = Array.isArray(properties.roads) ? properties.roads.filter(road => maybeRecord(road) !== null) : [];
    const roads = titles.map(road => maybeRecord(road)!);
    const title = text(properties.headline) ?? text(properties.displayName) ?? text(roads[0]?.mainStreet);
    if (!title) { rejected++; continue; }
    const lanes = roads.flatMap(road => Array.isArray(road.impactedLanes) ? road.impactedLanes : [])
      .map(lane => maybeRecord(lane)).filter(lane => lane !== null);
    const directions = [...new Set(lanes.map(lane => text(lane.affectedDirection)).filter(Boolean))];
    const extents = lanes.map(lane => text(lane.extent)?.toLowerCase()).filter(Boolean);
    const closure = extents.length === 0 || properties.isInitialReport === true || properties.impactingNetwork !== true
      ? null : extents.includes('closed');
    const observedAt = dataTime(properties.lastUpdated, fetchedAt);
    const item: Incident = { id: String(id), title, coordinate: point, closure,
      severity: properties.isMajor === true ? 'Major' : null, direction: directions.join(', ') || null,
      advice: [text(properties.adviceA), text(properties.adviceB)].filter(Boolean).join('. ') || null,
      source: { ...source, observedAt, expiresAt: Math.min(source.expiresAt!, (observedAt ?? publishedAt) + 10 * MINUTE) } };
    if (!result.has(item.id) || (observedAt ?? -1) > (result.get(item.id)!.source.observedAt ?? -1)) result.set(item.id, item);
  }
  if (rejected > 0 && !result.size) throw new Error('No valid open records could be read from a non-empty feed.');
  return { data: [...result.values()], source, ...(rejected ? { issue: `${rejected} incident records could not be validated.` } : {}) };
}

async function boundedJson(response: Response): Promise<unknown> {
  if (!response.body || Number(response.headers.get('content-length')) > maximumBytes) throw new Error('Provider response is empty or oversized.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let value = '';
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.length;
      if (bytes > maximumBytes) throw new Error('Provider response is oversized.');
      value += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(value + decoder.decode()) as unknown;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export function incidentAdapter({ enabled, key, dailyCap, get = fetch }: {
  enabled: boolean; key: string; dailyCap: number; get?: typeof fetch;
}) {
  const configured = enabled && /^[\x21-\x7e]{1,256}$/.test(key) && Number.isSafeInteger(dailyCap) && dailyCap > 0 && dailyCap <= 60000;
  let windowStart = 0;
  let used = 0;
  let cache: Feed<Incident[]> | undefined;
  let lastAttempt: number | null = null;
  let inFlight: Promise<Feed<Incident[]>> | null = null;
  let allowedAfter = 0;
  let consecutiveFailures = 0;
  const thresholds = [50, 75, 90, 100];

  function fallback(issue: string, now: number): Feed<Incident[]> {
    if (!cache?.source || cache.data === null || now - cache.source.fetchedAt > 30 * MINUTE) return unavailable(issue);
    const source = { ...cache.source, expiresAt: Math.min(cache.source.expiresAt ?? now, now) };
    return { source, issue, data: cache.data.map(item => ({ ...item, source: { ...item.source, expiresAt: source.expiresAt } })) };
  }

  function status(now: number) {
    const currentUsed = now - windowStart >= DAY ? 0 : used;
    const percent = configured ? (100 * currentUsed) / dailyCap : 0;
    return { configured, dailyCap: configured ? dailyCap : 0, attempts: currentUsed,
      thresholdsReached: thresholds.filter(threshold => percent >= threshold),
      lastAttempt, lastSuccessfulFetch: cache?.source?.fetchedAt ?? null };
  }

  async function fetchIncidents(now: number): Promise<Feed<Incident[]>> {
    if (!configured) return unavailable('NSW incidents require explicit enablement, an authorised TfNSW key and a confirmed request cap.');
    if (inFlight) return inFlight;
    if (now < allowedAfter) return fallback('Provider backoff in effect.', now);
    if (cache?.source && now - cache.source.fetchedAt < 2 * MINUTE) return cache;
    if (now - windowStart >= DAY) { windowStart = now; used = 0; }
    if (used >= dailyCap) return fallback('The local TfNSW request limit has been reached.', now);
    lastAttempt = now;
    used++;
    const task = (async () => {
      try {
        const response = await get(endpoint, { headers: { Authorization: `apikey ${key}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(5000), redirect: 'error' });
        if (!response.ok) {
          if (response.status === 401 || response.status === 403 || response.status === 429) allowedAfter = now + 15 * MINUTE;
          await response.body?.cancel();
          throw new Error('Provider rejected the request.');
        }
        cache = normalizeIncidents(await boundedJson(response), now);
        consecutiveFailures = 0;
        return cache;
      } catch {
        consecutiveFailures++;
        allowedAfter = Math.max(allowedAfter, now + Math.min(15 * MINUTE, 30 * SECOND * 2 ** Math.min(consecutiveFailures - 1, 5)));
        return fallback('TfNSW incident feed could not be retrieved or validated.', now);
      }
    })();
    inFlight = task;
    try { return await task; } finally { inFlight = null; }
  }
  return { fetchIncidents, status };
}

export function normalizeMelbourneParking(document: unknown, fetchedAt: number): Feed<Parking[]> {
  const data = record(document);
  if (!Array.isArray(data.results) || !Number.isSafeInteger(data.total_count) || Number(data.total_count) < data.results.length) {
    throw new Error('Unexpected City of Melbourne sensor schema.');
  }
  const title = 'City of Melbourne · On-street Parking Bay Sensors (CC BY)';
  const coverage = 'Sample of City of Melbourne sensor bays within 2 km of the CBD centre';
  const reports = new Map<number, Parking>();
  let rejected = 0;
  for (const value of data.results as unknown[]) {
    const row = maybeRecord(value);
    const location = maybeRecord(row?.location);
    const position = coordinate([location?.lon, location?.lat]);
    if (!row || !position || typeof row.kerbsideid !== 'number' || !Number.isSafeInteger(row.kerbsideid)
        || row.kerbsideid <= 0 || (row.status_description !== 'Present' && row.status_description !== 'Unoccupied')) {
      rejected++;
      continue;
    }
    const parseTimestamp = (input: unknown) => typeof input === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(input)
      ? dataTime(Date.parse(input), fetchedAt) : null;
    const observedAt = parseTimestamp(row.status_timestamp);
    const lastUpdated = parseTimestamp(row.lastupdated);
    const expiresAt = lastUpdated === null ? null : lastUpdated + 15 * MINUTE;
    const confirmed = expiresAt !== null && expiresAt > fetchedAt && observedAt !== null && lastUpdated !== null
      && observedAt <= lastUpdated + MINUTE;
    const entry: Parking = {
      id: `melbourne-bay/${row.kerbsideid}`, name: `Melbourne street bay ${row.kerbsideid}`, coordinate: position,
      capacity: 1, available: confirmed ? (row.status_description === 'Present' ? 0 : 1) : null,
      feeCents: null, walkSeconds: null, accessible: null, hours: null,
      rules: 'Check physical signs for fees and restrictions. A sensor indication does not reserve the bay.',
      source: { name: title, url: bayDataset, coverage, kind: 'observed', observedAt, fetchedAt, expiresAt, publishedAt: lastUpdated },
    };
    if ((reports.get(row.kerbsideid)?.source.publishedAt ?? -1) < (lastUpdated ?? 0)) reports.set(row.kerbsideid, entry);
  }
  if (rejected && !reports.size) throw new Error('No valid sensor records could be parsed.');
  const latestUpdate = Math.max(0, ...[...reports.values()].map(item => item.source.publishedAt ?? 0));
  const source: Source = { name: title, url: bayDataset, coverage, kind: 'observed', observedAt: latestUpdate || null,
    fetchedAt, expiresAt: latestUpdate ? latestUpdate + 15 * MINUTE : fetchedAt, publishedAt: latestUpdate || null };
  const cautions = [Number(data.total_count) > data.results.length ? `The API returned ${data.results.length} of ${data.total_count} monitored bay records within the fixed search area.` : '',
    rejected ? `${rejected} records could not be verified.` : ''].filter(Boolean);
  return { data: [...reports.values()], source, ...(cautions.length ? { issue: cautions.join(' ') } : {}) };
}

export function melbourneParkingAdapter(enabled: boolean, get: typeof fetch = fetch) {
  let result: Feed<Parking[]> | null = null;
  let attempted: number | null = null;
  let inflight: Promise<Feed<Parking[]>> | null = null;
  const status = () => ({ configured: enabled, lastAttempt: attempted, lastSuccessfulFetch: result?.source?.fetchedAt ?? null });
  async function parking(now: number) {
    if (!enabled) return unavailable('City of Melbourne sensor access is off. Enable the public parking adapter to make a capped request.');
    if (inflight) return inflight;
    if (attempted !== null && now - attempted < 2 * MINUTE) return result ?? unavailable('Parking provider backoff in effect.');
    attempted = now;
    inflight = (async () => {
      try {
        const response = await get(bayEndpoint, { signal: AbortSignal.timeout(5000), redirect: 'error', headers: { Accept: 'application/json' } });
        if (!response.ok) { await response.body?.cancel(); throw new Error('Parking provider rejected the request.'); }
        result = normalizeMelbourneParking(await boundedJson(response), now);
        return result;
      } catch {
        result = null;
        return unavailable('The public City of Melbourne sensor feed could not be retrieved or validated.');
      }
    })();
    try { return await inflight; } finally { inflight = null; }
  }
  return { parking, status };
}

export function liveProviders(incidents: ReturnType<typeof incidentAdapter>, melbourne = melbourneParkingAdapter(false)): Providers {
  return {
    mode: 'live', place: samplePlace,
    async drive(from) { return notConnected(from.jurisdiction, 'Licensed road routing and toll quotes'); },
    async parking(centre, now) {
      return centre.jurisdiction === 'VIC' ? melbourne.parking(now) : notConnected(centre.jurisdiction, 'Live parking');
    },
    async fuel(centre) { return notConnected(centre.jurisdiction, 'Official fuel prices'); },
    async traffic(centre, now) {
      return centre.jurisdiction === 'NSW' ? incidents.fetchIncidents(now) : notConnected(centre.jurisdiction, 'Road hazards');
    },
    async vehicles(centre) { return notConnected(centre.jurisdiction, 'Vehicle positions'); },
    async transit(from) { return notConnected(from.jurisdiction, 'Timetables and realtime services'); },
  };
}
