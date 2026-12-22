import type { IncidentCategory, ProviderDescriptor, SourceInfo, TrafficIncident } from '@moveau/shared-types';
import { RequestBudget } from '@moveau/cost-engine';
import type { SharedBudget } from './shared-budget';
import { arr, australianLngLat, numOf, obj, requestJson, text, ProviderHttpError } from './http';
import { statusFromConfig, type AdapterContext, type FetchResult, type ProviderAdapter } from './types';

/**
 * Live Traffic NSW hazards (GeoJSON). Normaliser ported from the MoveAU v0.1
 * engine (Codex, src/live.ts) and extended with categories and closures.
 * Endpoint pattern /v1/live/hazards/{type}/open is from the TfNSW API
 * catalogue; the Developer Guide (August 2025) needs a portal login, so confirm
 * paths and field names on the first authorised call.
 */
export const HAZARD_TYPES = ['incident', 'roadwork', 'fire', 'flood', 'majorevent', 'alpine'] as const;
export type HazardType = (typeof HAZARD_TYPES)[number];

/**
 * A hazards fetch where some types may not have answered. Incidents whose ID
 * starts with one of `unfetchedIdPrefixes` are unknown, not over: they are
 * missing from the data only because their type could not be read.
 */
export type HazardsFetchResult = FetchResult<TrafficIncident[]> & { unfetchedIdPrefixes?: string[] };

export const tfnswHazardsDescriptor: ProviderDescriptor = {
  id: 'tfnsw-hazards',
  name: 'Live Traffic NSW hazards (TfNSW)',
  kind: 'government',
  jurisdictions: ['NSW'],
  capabilities: ['traffic.incidents'],
  credentialEnvVars: ['TFNSW_API_KEY'],
  enableFlag: 'ENABLE_TFNSW_HAZARDS',
  paid: false,
  docsUrl: 'https://opendata.transport.nsw.gov.au/dataset/live-traffic-hazards',
  pricingUrl: 'https://opendata.transport.nsw.gov.au/developers/api-basics',
  licence: 'TfNSW Open Data terms (confirm in the developer portal)',
  attribution: 'Data: Transport for NSW, Live Traffic NSW',
  refreshSeconds: 60,
  quota: { limit: 60_000, period: 'day', sharedAcrossEndpoints: true, source: 'https://opendata.transport.nsw.gov.au/developers/api-basics', verifiedOn: '2026-12-07' },
  verification: 'VERIFIED_LIVE',
  notes: 'Called live from the MoveAU test server on 8 Dec 2026: 421 open hazards parsed, none rejected.',
};

const CATEGORY_RULES: Array<[RegExp, IncidentCategory]> = [
  [/crash|collision|accident/i, 'crash'],
  [/breakdown|broken down/i, 'breakdown'],
  [/flood/i, 'flooding'],
  [/fire|smoke|burn/i, 'fire'],
  [/roadwork|road work|maintenance/i, 'roadworks'],
  [/event|concert|sport|parade/i, 'major_event'],
  [/closed|closure/i, 'closure'],
  [/snow|ice|alpine|storm|wind/i, 'weather'],
  [/hazard|debris|animal|spill/i, 'hazard'],
];

function categoryFor(type: HazardType, label: string): IncidentCategory {
  if (type === 'roadwork') return 'roadworks';
  if (type === 'fire') return 'fire';
  if (type === 'flood') return 'flooding';
  if (type === 'majorevent') return 'major_event';
  if (type === 'alpine') return 'weather';
  return CATEGORY_RULES.find(([pattern]) => pattern.test(label))?.[1] ?? 'other';
}

function epochMs(value: unknown, now: number): number | null {
  const number = numOf(value);
  if (number === null || number < Date.UTC(2000, 0, 1) || number > now + 60_000) return null;
  return number;
}

export function normaliseHazards(document: unknown, fetchedAt: number, type: HazardType = 'incident'): { incidents: TrafficIncident[]; rejected: number } {
  const collection = obj(document);
  if (collection?.type !== 'FeatureCollection' || !Array.isArray(collection.features)) throw new Error('Unexpected hazards feed schema.');
  const published = epochMs(collection.lastPublished, fetchedAt);
  const byId = new Map<string, TrafficIncident>();
  let rejected = 0;
  for (const raw of collection.features) {
    const feature = obj(raw);
    const properties = obj(feature?.properties);
    const geometry = obj(feature?.geometry);
    const coordinates = arr(geometry?.coordinates);
    const point = geometry?.type === 'Point' ? australianLngLat(numOf(coordinates[0]), numOf(coordinates[1])) : null;
    const id = typeof feature?.id === 'number' || typeof feature?.id === 'string' ? String(feature.id) : null;
    if (feature?.type !== 'Feature' || !id || !point || !properties || typeof properties.ended !== 'boolean') {
      rejected++;
      continue;
    }
    if (properties.ended) continue;
    const roads = arr(properties.roads).map(obj).filter((road): road is Record<string, unknown> => road !== null);
    const title = text(properties.headline) ?? text(properties.displayName) ?? text(roads[0]?.mainStreet);
    if (!title) {
      rejected++;
      continue;
    }
    const lanes = roads.flatMap((road) => arr(road.impactedLanes).map(obj)).filter((lane): lane is Record<string, unknown> => lane !== null);
    const directions = [...new Set(lanes.map((lane) => text(lane.affectedDirection)).filter((value): value is string => value !== null))];
    const extents = lanes.map((lane) => text(lane.extent)?.toLowerCase() ?? '');
    // Only a lane extent of exactly "closed" on a network-impacting, confirmed report counts as a closure.
    const isClosure = properties.impactingNetwork === true && properties.isInitialReport !== true && extents.includes('closed');
    const lastUpdated = epochMs(properties.lastUpdated, fetchedAt);
    const created = epochMs(properties.created, fetchedAt);
    const source: SourceInfo = {
      providerId: tfnswHazardsDescriptor.id,
      providerName: tfnswHazardsDescriptor.name,
      synthetic: false,
      observedAt: lastUpdated ? new Date(lastUpdated).toISOString() : published ? new Date(published).toISOString() : null,
      ingestedAt: new Date(fetchedAt).toISOString(),
      attribution: tfnswHazardsDescriptor.attribution,
    };
    const label = `${text(properties.mainCategory) ?? ''} ${title}`;
    const incident: TrafficIncident = {
      id: `tfnsw:${type}:${id}`,
      category: categoryFor(type, label),
      severity: properties.isMajor === true ? 'major' : 'unknown',
      title,
      description: [text(properties.adviceA), text(properties.adviceB), text(properties.otherAdvice)].filter(Boolean).join('. ') || null,
      location: point,
      roads: [...new Set(roads.map((road) => [text(road.mainStreet), text(road.suburb)].filter(Boolean).join(', ')).filter(Boolean))],
      direction: directions.join(', ') || null,
      isClosure,
      startedAt: created ? new Date(created).toISOString() : null,
      lastUpdatedAt: lastUpdated ? new Date(lastUpdated).toISOString() : null,
      expectedClearanceAt: null, // only when the provider supplies a clearance time; this feed does not document one
      ended: false,
      sourceRecordIds: [`tfnsw:${type}:${id}`],
      sources: [source],
    };
    const existing = byId.get(incident.id);
    if (!existing || (incident.lastUpdatedAt ?? '') > (existing.lastUpdatedAt ?? '')) byId.set(incident.id, incident);
  }
  if (rejected && !byId.size && collection.features.length) throw new Error('No valid hazard records could be read.');
  return { incidents: [...byId.values()], rejected };
}

export function createTfnswHazardsAdapter(options: { types?: HazardType[]; dailyLimit?: number; budget?: SharedBudget } = {}): ProviderAdapter {
  const types = options.types ?? ['incident', 'roadwork', 'flood', 'fire', 'majorevent'];
  let budget: RequestBudget | null = null;
  let backoffUntil = 0;
  return {
    descriptor: tfnswHazardsDescriptor,
    configuredStatus: (config) => statusFromConfig(config, config.ENABLE_TFNSW_HAZARDS, [config.TFNSW_API_KEY], 'Live Traffic NSW hazards'),
    async fetchIncidents(context: AdapterContext): Promise<HazardsFetchResult> {
      const now = context.now();
      const { status, reason } = this.configuredStatus(context.config);
      if (status !== 'CONNECTED') return { ok: false, error: reason, fetchedAt: now, retryAfterMs: null };
      if (now < backoffUntil) return { ok: false, error: 'Backing off after a provider error.', fetchedAt: now, retryAfterMs: backoffUntil - now };
      budget ??= options.budget && options.dailyLimit === undefined ? options.budget.get(context) : new RequestBudget(options.dailyLimit ?? context.config.TFNSW_DAILY_REQUEST_LIMIT, 24 * 3600_000, now);
      const incidents: TrafficIncident[] = [];
      const notes: string[] = [];
      const fetched = new Set<HazardType>();
      let rejected = 0;
      for (const type of types) {
        if (!budget.tryConsume(context.now())) {
          notes.push('Local TfNSW daily request cap reached.');
          break;
        }
        try {
          const document = await requestJson(context.fetch, `https://api.transport.nsw.gov.au/v1/live/hazards/${type}/open`, {
            headers: { Authorization: `apikey ${context.config.TFNSW_API_KEY}` },
            maxBytes: 4 * 1024 * 1024,
          });
          const result = normaliseHazards(document, context.now(), type);
          incidents.push(...result.incidents);
          rejected += result.rejected;
          fetched.add(type);
        } catch (error) {
          if (error instanceof ProviderHttpError && error.retryAfterMs) {
            backoffUntil = context.now() + error.retryAfterMs;
            return { ok: false, error: error.message, fetchedAt: now, retryAfterMs: error.retryAfterMs };
          }
          notes.push(`${type}: ${(error as Error).message}`);
        }
      }
      // Every type failed: keep the last good incidents rather than ending them all.
      if (fetched.size === 0 && types.length > 0) return { ok: false, error: notes[0] ?? 'No hazard feed answered.', fetchedAt: now, retryAfterMs: null };
      const unfetchedIdPrefixes = types.filter((type) => !fetched.has(type)).map((type) => `tfnsw:${type}:`);
      return { ok: true, data: incidents, fetchedAt: now, rejected, notes, unfetchedIdPrefixes };
    },
  };
}
