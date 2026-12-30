import type { ParkingFacility, ParkingOccupancy, ParkingZone, ProviderDescriptor, SourceInfo } from '@moveau/shared-types';
import { classifyAvailability, deriveCounts } from '@moveau/parking';
import { RequestBudget } from '@moveau/cost-engine';
import type { SharedBudget } from './shared-budget';
import { wallTime } from '@moveau/transport';
import { arr, australianLngLat, intOf, numOf, obj, requestJson, text, ProviderHttpError } from './http';
import { statusFromConfig, type AdapterContext, type FetchResult, type ParkingSnapshot, type ProviderAdapter } from './types';

/**
 * Transport for NSW Car Park API (Park&Ride occupancy).
 * Field mapping follows "Car Park API", TfNSW, November 2026 (sections 2-4):
 *   spots (string)          -> capacity (standard bays only)
 *   occupancy.total (string)-> occupied ("use this for an accurate estimate")
 *   MessageDate             -> observation time, Sydney local, no offset
 *   location.latitude/longitude (strings) -> car park entry point
 *   tsn                     -> linked transit stop
 * "time" is deliberately ignored, as the document instructs.
 */

export const TFNSW_API_BASE = 'https://api.transport.nsw.gov.au';
/** Path from the TfNSW API catalogue; confirm in the API explorer on first live run. */
export const CARPARK_PATH = '/v1/carpark';

/** Metro North West, Hills and a spread of Sydney Park&Ride sites (Car Park API section 4). */
export const DEFAULT_FACILITY_IDS = ['26', '27', '28', '29', '30', '31', '32', '33', '24', '36', '486', '488'];

export const tfnswCarparkDescriptor: ProviderDescriptor = {
  id: 'tfnsw-carpark',
  name: 'Transport for NSW Car Park API',
  kind: 'government',
  jurisdictions: ['NSW'],
  capabilities: ['parking.facilities', 'parking.occupancy'],
  credentialEnvVars: ['TFNSW_API_KEY'],
  enableFlag: 'ENABLE_TFNSW_CARPARK',
  paid: false,
  docsUrl: 'https://opendata.transport.nsw.gov.au/dataset/car-park-api',
  pricingUrl: 'https://opendata.transport.nsw.gov.au/developers/api-basics',
  licence: 'TfNSW Open Data terms (confirm in the developer portal)',
  attribution: 'Data: Transport for NSW',
  refreshSeconds: 15,
  quota: { limit: 60_000, period: 'day', sharedAcrossEndpoints: true, source: 'https://opendata.transport.nsw.gov.au/developers/api-basics', verifiedOn: '2026-12-07' },
  verification: 'VERIFIED_LIVE',
  notes: 'Called live from the MoveAU test server on 8 Dec 2026: all 12 default Park&Ride car parks parsed, none rejected. Counts are estimates (TfNSW terms), so the UI shows "~".',
};

function parseSydneyLocal(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value.trim());
  if (!match) return null;
  try {
    return wallTime(match[1]!, Number(match[2]), Number(match[3]), 'Australia/Sydney') + Number(match[4] ?? 0) * 1000;
  } catch {
    return null; // the repeated hour when clocks go back: refuse to guess
  }
}

export interface CarparkNormalised {
  facility: ParkingFacility;
  occupancy: ParkingOccupancy;
  issues: string[];
}

/**
 * The car park's zones (levels, decks or areas), each with its own count, when
 * TfNSW reports two or more. One zone is the whole car park and says nothing
 * about where the spaces are. Zone names drop the facility code ("SYD396A ")
 * and the car park's own name, so "SYD396A Tallawong P1 Car Park Level 2"
 * reads "Level 2".
 */
export function zonesOf(raw: unknown, facilityName: string): ParkingZone[] {
  const items = Array.isArray(raw) ? raw : [];
  const zones: ParkingZone[] = [];
  const plain = facilityName.replace(/^Park&Ride\s*[-–]\s*/i, '').trim().toLowerCase();
  for (const item of items) {
    const zone = obj(item);
    if (!zone) continue;
    const id = text(zone.zone_id, 20);
    const rawName = text(zone.zone_name, 120);
    if (!id || !rawName) continue;
    let label = rawName.replace(/^[A-Z]{2,4}\d{2,5}[A-Z]?\s+/, '').trim();
    if (label.toLowerCase().startsWith(plain) && label.length > plain.length) label = label.slice(plain.length).replace(/^[\s:–-]+/, '').trim();
    label = label.replace(/\bcar park\b/i, '').replace(/\s{2,}/g, ' ').trim() || rawName;
    const counts = deriveCounts({ capacity: intOf(zone.spots), occupied: intOf(obj(zone.occupancy)?.total) });
    zones.push({ id, name: label, capacity: counts.capacity, occupied: counts.occupied, available: counts.available });
  }
  return zones.length >= 2 ? zones : [];
}

export function normaliseCarpark(document: unknown, fetchedAt: number, freshnessMs = 20 * 60_000): CarparkNormalised {
  const root = obj(document);
  if (!root) throw new Error('Car park response is not an object.');
  const facilityId = text(root.facility_id, 20);
  const name = text(root.facility_name, 120);
  const location = obj(root.location);
  const point = australianLngLat(numOf(location?.longitude), numOf(location?.latitude));
  if (!facilityId || !name || !point) throw new Error('Car park response is missing facility_id, facility_name or a valid location.');

  const occupancyNode = obj(root.occupancy);
  const counts = deriveCounts({ capacity: intOf(root.spots), occupied: intOf(occupancyNode?.total) });
  const zones = zonesOf(root.zones, name);
  const observedAt = parseSydneyLocal(root.MessageDate);
  const source: SourceInfo = {
    providerId: tfnswCarparkDescriptor.id,
    providerName: tfnswCarparkDescriptor.name,
    synthetic: false,
    observedAt: observedAt === null ? null : new Date(observedAt).toISOString(),
    ingestedAt: new Date(fetchedAt).toISOString(),
    attribution: tfnswCarparkDescriptor.attribution,
    licence: tfnswCarparkDescriptor.licence,
  };
  const id = `tfnsw-carpark:${facilityId}`;
  const facility: ParkingFacility = {
    id,
    providerId: tfnswCarparkDescriptor.id,
    providerFacilityId: facilityId,
    name: name.replace(/^Park&Ride\s*[-–]\s*/i, 'Park&Ride – '),
    category: 'park_and_ride',
    operator: 'Transport for NSW',
    address: [text(location?.address, 120), text(location?.suburb, 60)].filter(Boolean).join(', ') || null,
    location: point,
    linkedStopId: text(root.tsn, 20),
    totalSpaces: counts.capacity,
    accessibleSpaces: null, // excluded from "spots" per the document
    evSpaces: null,
    maxHeightMetres: null,
    openingHours: null,
    restrictions: 'Standard bays only. Accessible, EV and motorcycle bays are not counted.',
    eligibility: 'Transport Park&Ride: free parking conditions apply when you tap on with Opal. Check the site signs.',
    bookingUrl: null,
    prices: { hourlyCents: null, dailyMaxCents: null, earlyBirdCents: null, weekendCents: null, overnightCents: null, confirmedFree: false },
    source,
  };
  const state = classifyAvailability({ available: counts.available, observedAt, now: fetchedAt, freshnessMs, authoritative: true });
  return {
    facility,
    occupancy: {
      facilityId: id,
      capacity: counts.capacity,
      occupied: counts.occupied,
      available: counts.available,
      occupancyPercent: counts.occupancyPercent,
      approximate: true,
      state,
      source,
      zones,
    },
    issues: counts.issues,
  };
}

/** Path of the Car Park API's history call: a facility's occupancy through one past day (?facility=&eventdate=YYYY-MM-DD). */
export const CARPARK_HISTORY_PATH = '/v1/carpark/history';

/**
 * Readings from the history call: the same records as the live call, one per
 * update through the day. Each needs a MessageDate, "spots" and
 * occupancy.total; anything else is skipped and counted.
 */
export function parseCarparkHistory(document: unknown): { readings: Array<{ observedAt: number; available: number }>; skipped: number } {
  const root = obj(document);
  const items = Array.isArray(document) ? document : arr(root?.history ?? root?.data ?? root?.occupancy_history);
  const readings: Array<{ observedAt: number; available: number }> = [];
  let skipped = 0;
  for (const item of items) {
    const record = obj(item);
    const observedAt = parseSydneyLocal(record?.MessageDate);
    const counts = deriveCounts({ capacity: intOf(record?.spots), occupied: intOf(obj(record?.occupancy)?.total) });
    if (observedAt === null || counts.available === null) {
      skipped++;
      continue;
    }
    readings.push({ observedAt, available: counts.available });
  }
  readings.sort((a, b) => a.observedAt - b.observedAt);
  return { readings, skipped };
}

/** The facility list call returns id -> name (object) or an array; both are accepted. */
export function parseFacilityList(document: unknown): Array<{ id: string; name: string }> {
  const root = obj(document);
  const entries = root
    ? Object.entries(root).map(([id, name]) => ({ id, name: text(name, 120) }))
    : arr(document).map((item) => ({ id: text(obj(item)?.facility_id, 20) ?? '', name: text(obj(item)?.facility_name, 120) }));
  return entries.filter((entry): entry is { id: string; name: string } => /^\d+$/.test(entry.id) && entry.name !== null && !/historical only/i.test(entry.name));
}

/** Between two car park calls, so twelve of them never land in the same second (TfNSW answers a burst with 429). */
export const CARPARK_PACE_MS = 120;
/** A 429 on one car park: wait this long and ask once more before giving that car park up for this poll. */
export const CARPARK_RETRY_WAIT_MS = 1_500;
export const CARPARK_RETRIES = 2;

export function createTfnswCarparkAdapter(options: { facilityIds?: string[]; dailyLimit?: number; budget?: SharedBudget; sleep?: (ms: number) => Promise<void> } = {}): ProviderAdapter {
  const facilityIds = options.facilityIds ?? DEFAULT_FACILITY_IDS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let budget: RequestBudget | null = null;
  let backoffUntil = 0;

  return {
    descriptor: tfnswCarparkDescriptor,
    configuredStatus: (config) => statusFromConfig(config, config.ENABLE_TFNSW_CARPARK, [config.TFNSW_API_KEY], 'TfNSW Car Park API'),
    async fetchParking(context: AdapterContext): Promise<FetchResult<ParkingSnapshot>> {
      const now = context.now();
      const { status, reason } = this.configuredStatus(context.config);
      if (status !== 'CONNECTED') return { ok: false, error: reason, fetchedAt: now, retryAfterMs: null };
      if (now < backoffUntil) return { ok: false, error: 'Backing off after a provider error.', fetchedAt: now, retryAfterMs: backoffUntil - now };
      budget ??= options.budget && options.dailyLimit === undefined ? options.budget.get(context) : new RequestBudget(options.dailyLimit ?? context.config.TFNSW_DAILY_REQUEST_LIMIT, 24 * 3600_000, now);

      const facilities: ParkingFacility[] = [];
      const occupancy: ParkingOccupancy[] = [];
      const notes: string[] = [];
      let rejected = 0;
      // A rate limit (429) or outage (5xx) met on the way: the car parks read before it are still saved, and
      // the poll reports the wait the provider asked for, so the next poll is not thrown away as well.
      let provider: ProviderHttpError | null = null;
      let rateLimited = 0;
      let first = true;
      for (const facilityId of facilityIds) {
        if (provider) break;
        if (!budget.tryConsume(context.now())) {
          notes.push('Local TfNSW daily request cap reached; remaining car parks skipped.');
          break;
        }
        if (!first) await sleep(CARPARK_PACE_MS);
        first = false;
        for (let attempt = 0; ; attempt++) {
          try {
            const document = await requestJson(context.fetch, `${TFNSW_API_BASE}${CARPARK_PATH}?facility=${encodeURIComponent(facilityId)}`, {
              headers: { Authorization: `apikey ${context.config.TFNSW_API_KEY}` },
              maxBytes: 512 * 1024,
            });
            const result = normaliseCarpark(document, context.now());
            facilities.push(result.facility);
            occupancy.push(result.occupancy);
            if (result.issues.length) notes.push(`Facility ${facilityId}: ${result.issues.join(', ')}`);
          } catch (error) {
            // A burst limit clears within a second or two: ask again rather than lose the whole poll to it.
            if (error instanceof ProviderHttpError && error.status === 429 && attempt < CARPARK_RETRIES && budget.tryConsume(context.now())) {
              rateLimited++;
              await sleep(CARPARK_RETRY_WAIT_MS * (attempt + 1));
              continue;
            }
            if (error instanceof ProviderHttpError && error.retryAfterMs) provider = error;
            else rejected++;
          }
          break;
        }
      }
      if (rateLimited) notes.push(`TfNSW rate limit met ${rateLimited} time(s); asked again after a short wait.`);
      if (provider) {
        backoffUntil = context.now() + provider.retryAfterMs!;
        if (!facilities.length) return { ok: false, error: provider.message, fetchedAt: now, retryAfterMs: provider.retryAfterMs };
        notes.push(`${provider.message} ${facilityIds.length - facilities.length} car park(s) not read this poll.`);
      }
      if (!facilities.length && rejected) return { ok: false, error: 'No car park responses could be read.', fetchedAt: now, retryAfterMs: 60_000 };
      return { ok: true, data: { facilities, occupancy }, fetchedAt: now, rejected, notes };
    },
  };
}
