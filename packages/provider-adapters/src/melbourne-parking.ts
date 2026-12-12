import type { ParkingFacility, ParkingOccupancy, ProviderDescriptor, SourceInfo } from '@moveau/shared-types';
import { classifyAvailability } from '@moveau/parking';
import { arr, australianLngLat, intOf, numOf, obj, requestJson, text } from './http';
import type { AdapterContext, FetchResult, ParkingSnapshot, ProviderAdapter } from './types';

/**
 * City of Melbourne on-street parking bay sensors (Explore API v2.1, CC BY).
 * Ported from the MoveAU v0.1 engine, which retrieved a live CBD sample on
 * 4 Dec 2026. The query uses a fixed public CBD centre so a user's location is
 * never sent to the council.
 */
export const melbourneDescriptor: ProviderDescriptor = {
  id: 'melbourne-parking-sensors',
  name: 'City of Melbourne on-street parking bay sensors',
  kind: 'council',
  jurisdictions: ['VIC'],
  capabilities: ['parking.street_sensors'],
  credentialEnvVars: [],
  enableFlag: 'ENABLE_MELBOURNE_PARKING_SENSORS',
  paid: false,
  docsUrl: 'https://data.melbourne.vic.gov.au/explore/dataset/on-street-parking-bay-sensors/information/',
  pricingUrl: null,
  licence: 'CC BY 4.0',
  attribution: 'Data: City of Melbourne (CC BY 4.0)',
  refreshSeconds: 120,
  quota: null,
  verification: 'VERIFIED_LIVE',
  notes: 'Licence (CC BY 4.0) and dataset confirmed by the owner on 7 Dec 2026. The council says sensors do not operate on public holidays, a bay blocked by works can show as free, and updates travel over network relays that can drop out, so the feed\'s lastupdated time is checked on every reading. A real response retrieved on 7 Dec 2026 is a test fixture and parses correctly. That response showed bays whose status had not changed for months, so statuses older than 72 hours are shown as stale. Sensors report presence only: price, time limits and rules are not in this feed. The app server itself has not yet called the endpoint (blocked by this build environment\'s network).',
};

const ENDPOINT = (() => {
  const url = new URL('https://data.melbourne.vic.gov.au/api/explore/v2.1/catalog/datasets/on-street-parking-bay-sensors/records');
  url.searchParams.set('where', "within_distance(location, GEOM'POINT(144.9631 -37.8136)', 2 km)");
  url.searchParams.set('order_by', 'lastupdated DESC');
  url.searchParams.set('limit', '100');
  return url.toString();
})();

const iso = (value: unknown): number | null => {
  if (typeof value !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
};

/**
 * Field semantics confirmed against a live response on 2026-12-07:
 *   lastupdated      = when the council feed last refreshed the row (every few minutes)
 *   status_timestamp = when the bay's status last CHANGED
 * Some bays report a status unchanged for months (one since May 2024) while
 * `lastupdated` is current: almost certainly a faulty sensor. A status older
 * than `maxStatusAgeMs` (default 72 h) is therefore treated as STALE.
 */
export function normaliseMelbourneSensors(
  document: unknown,
  fetchedAt: number,
  freshnessMs = 15 * 60_000,
  maxStatusAgeMs = 72 * 3600_000,
): ParkingSnapshot & { rejected: number; suspectSensors: number } {
  const root = obj(document);
  if (!root || !Array.isArray(root.results)) throw new Error('Unexpected City of Melbourne sensor schema.');
  const facilities: ParkingFacility[] = [];
  const occupancy: ParkingOccupancy[] = [];
  const seen = new Set<number>();
  let rejected = 0;
  let suspectSensors = 0;
  for (const raw of root.results) {
    const row = obj(raw);
    const location = obj(row?.location);
    const point = australianLngLat(numOf(location?.lon), numOf(location?.lat));
    const bay = intOf(row?.kerbsideid);
    const status = row?.status_description;
    if (!row || !point || bay === null || bay <= 0 || (status !== 'Present' && status !== 'Unoccupied')) {
      rejected++;
      continue;
    }
    if (seen.has(bay)) continue;
    seen.add(bay);
    const statusSince = iso(row.status_timestamp);
    const updatedAt = iso(row.lastupdated);
    const consistent = statusSince !== null && updatedAt !== null && statusSince <= updatedAt + 60_000;
    const suspect = consistent && fetchedAt - statusSince! > maxStatusAgeMs;
    if (suspect) suspectSensors++;
    const source: SourceInfo = {
      providerId: melbourneDescriptor.id,
      providerName: melbourneDescriptor.name,
      synthetic: false,
      observedAt: updatedAt ? new Date(updatedAt).toISOString() : null,
      ingestedAt: new Date(fetchedAt).toISOString(),
      attribution: melbourneDescriptor.attribution,
      licence: melbourneDescriptor.licence,
    };
    const id = `melbourne-bay:${bay}`;
    facilities.push({
      id, providerId: melbourneDescriptor.id, providerFacilityId: String(bay), name: `Street bay ${bay}`, category: 'street_paid',
      operator: 'City of Melbourne', address: text(row.zone_number) ? `Zone ${text(row.zone_number)}` : null, location: point,
      linkedStopId: null, totalSpaces: 1, accessibleSpaces: null, evSpaces: null, maxHeightMetres: null, openingHours: null,
      restrictions: 'Check the signs: fees and time limits are not in the sensor feed. Sensors do not run on public holidays, and a bay blocked by works can show as free.', eligibility: null, bookingUrl: null,
      prices: { hourlyCents: null, dailyMaxCents: null, earlyBirdCents: null, weekendCents: null, overnightCents: null, confirmedFree: false },
      source,
    });
    const available = consistent && !suspect ? (status === 'Unoccupied' ? 1 : 0) : null;
    occupancy.push({
      facilityId: id, capacity: 1, occupied: available === null ? null : 1 - available, available, occupancyPercent: available === null ? null : (1 - available) * 100,
      approximate: false,
      state: suspect ? 'STALE' : classifyAvailability({ available, observedAt: updatedAt, now: fetchedAt, freshnessMs, authoritative: true }),
      source,
    });
  }
  if (rejected && !facilities.length && arr(root.results).length) throw new Error('No valid sensor records could be parsed.');
  return { facilities, occupancy, rejected, suspectSensors };
}

export function createMelbourneParkingAdapter(): ProviderAdapter {
  let lastAttempt = 0;
  return {
    descriptor: melbourneDescriptor,
    configuredStatus: (config) => {
      if (!config.ENABLE_MELBOURNE_PARKING_SENSORS) return { status: 'DISABLED', reason: 'City of Melbourne sensors are switched off in configuration.' };
      if (config.DATA_MODE === 'demo') return { status: 'DISABLED', reason: 'DATA_MODE=demo: live providers are not called.' };
      return { status: 'CONNECTED', reason: 'Public feed configured. Connection is confirmed on the first successful fetch.' };
    },
    async fetchParking(context: AdapterContext): Promise<FetchResult<ParkingSnapshot>> {
      const now = context.now();
      const { status, reason } = this.configuredStatus(context.config);
      if (status !== 'CONNECTED') return { ok: false, error: reason, fetchedAt: now, retryAfterMs: null };
      if (now - lastAttempt < 2 * 60_000) return { ok: false, error: 'Minimum two minutes between requests.', fetchedAt: now, retryAfterMs: 2 * 60_000 - (now - lastAttempt) };
      lastAttempt = now;
      try {
        const result = normaliseMelbourneSensors(await requestJson(context.fetch, ENDPOINT, { maxBytes: 2 * 1024 * 1024 }), context.now());
        const notes = result.suspectSensors ? [`${result.suspectSensors} bays have not changed status in over 72 hours and are shown as stale (possible sensor faults).`] : [];
        return { ok: true, data: { facilities: result.facilities, occupancy: result.occupancy }, fetchedAt: now, rejected: result.rejected, notes };
      } catch (error) {
        return { ok: false, error: (error as Error).message, fetchedAt: now, retryAfterMs: 5 * 60_000 };
      }
    },
  };
}
