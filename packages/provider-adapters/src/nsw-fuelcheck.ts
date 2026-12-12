import type { FuelPrice, FuelStation, Jurisdiction, ProviderDescriptor, SourceInfo } from '@moveau/shared-types';
import { RequestBudget } from '@moveau/cost-engine';
import { classifyFuelPrice, mapFuelCode, normaliseFuelPrice } from '@moveau/fuel';
import { wallTime } from '@moveau/transport';
import { arr, australianLngLat, idOf, numOf, obj, requestJson, shapeOf, text, ProviderHttpError } from './http';
import { statusFromConfig, type AdapterContext, type FetchResult, type FuelSnapshot, type ProviderAdapter } from './types';

/**
 * NSW FuelCheck (API.NSW). Verified on 2026-12-07 from the product page:
 * free account 2,500 calls/month; OAuth token lasts about 12 hours; v2 covers
 * NSW and Tasmania; "Get All New Prices" returns only prices changed since the
 * last full or incremental call on the same key and day.
 *
 * NOT verified: hosts, paths, header names and the response field names below
 * come from the public Postman collection as remembered, not from a fresh read.
 * The adapter is marked UNVERIFIED until a real call confirms them.
 */
export const FUELCHECK_HOST = 'https://api.onegov.nsw.gov.au';
export const FUELCHECK_TOKEN_PATH = '/oauth/client_credential/accesstoken?grant_type=client_credentials';
export const FUELCHECK_ALL_PRICES_PATH = '/FuelPriceCheck/v2/fuel/prices';
export const FUELCHECK_NEW_PRICES_PATH = '/FuelPriceCheck/v2/fuel/prices/new';

export const fuelcheckDescriptor: ProviderDescriptor = {
  id: 'nsw-fuelcheck',
  name: 'NSW FuelCheck (API.NSW)',
  kind: 'government',
  jurisdictions: ['NSW', 'TAS'],
  capabilities: ['fuel.prices'],
  credentialEnvVars: ['NSW_FUELCHECK_API_KEY', 'NSW_FUELCHECK_API_SECRET'],
  enableFlag: 'ENABLE_NSW_FUELCHECK',
  paid: false,
  docsUrl: 'https://api.nsw.gov.au/Product/Index/22',
  pricingUrl: 'https://api.nsw.gov.au/Product/Index/22',
  licence: 'API.NSW terms (confirm on subscription)',
  attribution: 'Fuel prices: NSW Government FuelCheck',
  refreshSeconds: null,
  quota: { limit: 2_500, period: 'month', sharedAcrossEndpoints: true, source: 'https://api.nsw.gov.au/Product/Index/22', verifiedOn: '2026-12-07' },
  verification: 'VERIFIED_LIVE',
  notes: 'Called live from the MoveAU test server on 8 Dec 2026: the full load parsed 9,659 prices; 903 more were for fuels MoveAU does not show (EV charging 902, B20 1). Station codes arrive as numbers. Free tier is 2,500 calls a month, so the worker loads all prices once a day and then polls "new prices" about every 30 minutes (about 1,500 calls a month).',
};

/** FuelCheck "lastupdated" is "dd/MM/yyyy HH:mm:ss" in NSW local time. */
export function parseFuelcheckTime(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  try {
    return wallTime(`${match[3]}-${match[2]}-${match[1]}`, Number(match[4]), Number(match[5]), 'Australia/Sydney') + Number(match[6]) * 1000;
  } catch {
    return null;
  }
}

export function normaliseFuelcheck(document: unknown, fetchedAt: number): FuelSnapshot & { rejected: number; rejectedShapes: string[]; skipped: string[] } {
  const root = obj(document);
  if (!root || !Array.isArray(root.prices)) throw new Error('Unexpected FuelCheck schema.');
  const ingestedAt = new Date(fetchedAt).toISOString();
  const baseSource = (observedAt: number | null): SourceInfo => ({
    providerId: fuelcheckDescriptor.id,
    providerName: fuelcheckDescriptor.name,
    synthetic: false,
    observedAt: observedAt === null ? null : new Date(observedAt).toISOString(),
    ingestedAt,
    attribution: fuelcheckDescriptor.attribution,
  });
  const stations = new Map<string, FuelStation>();
  let rejected = 0;
  // The shape (names and types, no values) of the first station and price that did not parse.
  const rejectedShapes: string[] = [];
  for (const raw of arr(root.stations)) {
    const station = obj(raw);
    const code = idOf(station?.code ?? station?.stationcode, 30);
    const location = obj(station?.location);
    const point = australianLngLat(numOf(location?.longitude), numOf(location?.latitude));
    const state = (text(station?.state, 3) ?? 'NSW').toUpperCase() as Jurisdiction;
    if (!code || !point || !['NSW', 'TAS'].includes(state)) {
      if (!rejected) rejectedShapes.push(`station ${shapeOf(raw)}`);
      rejected++;
      continue;
    }
    stations.set(code, {
      id: `fuelcheck:${code}`, providerId: fuelcheckDescriptor.id, providerStationId: code, brand: text(station?.brand, 60),
      name: text(station?.name, 120) ?? `Station ${code}`, address: text(station?.address, 200), location: point, jurisdiction: state,
      openingHours: null, source: baseSource(null),
    });
  }
  const prices: FuelPrice[] = [];
  // Why prices were left out, counted: fuel types MoveAU doesn't show, prices out of range, unknown stations.
  const otherFuels = new Map<string, number>();
  let badPrices = 0;
  let unknownStations = 0;
  for (const raw of root.prices) {
    const price = obj(raw);
    const code = idOf(price?.stationcode, 30);
    const fuelType = mapFuelCode(text(price?.fueltype, 10) ?? '');
    const value = numOf(price?.price);
    const normalised = value === null ? null : normaliseFuelPrice(value, 'cents_per_litre');
    const reportedAt = parseFuelcheckTime(price?.lastupdated);
    if (!code || !fuelType || !normalised?.ok || !stations.has(code)) {
      const sentType = text(price?.fueltype, 10);
      if (code && sentType && !fuelType) otherFuels.set(sentType, (otherFuels.get(sentType) ?? 0) + 1);
      else if (code && fuelType && !normalised?.ok) badPrices++;
      else if (code && !stations.has(code)) unknownStations++;
      // The shape is reported only when the record itself is not understood (no station code, fuel type or number).
      const unreadable = !code || !sentType || value === null;
      if (unreadable && rejectedShapes.length < 2 && !rejectedShapes.some((shape) => shape.startsWith('price'))) {
        rejectedShapes.push(`price ${shapeOf(raw)}${code && !stations.has(code) ? ' (its station is not in the load)' : ''}`);
      }
      rejected++;
      continue;
    }
    prices.push({
      stationId: `fuelcheck:${code}`, fuelType, centsPerLitre: normalised.centsPerLitre,
      effectiveFrom: new Date(reportedAt ?? fetchedAt).toISOString(), effectiveUntil: null, reportedAt: reportedAt === null ? null : new Date(reportedAt).toISOString(),
      state: classifyFuelPrice(reportedAt, fetchedAt), source: baseSource(reportedAt),
    });
  }
  const skipped = [
    otherFuels.size ? `Fuel types MoveAU doesn't show: ${[...otherFuels].sort((a, b) => b[1] - a[1]).map(([type, n]) => `${type} ${n}`).join(', ')}.` : null,
    badPrices ? `${badPrices} prices outside the believable range.` : null,
    unknownStations ? `${unknownStations} prices for stations not in the load.` : null,
  ].filter((line): line is string => line !== null);
  return { stations: [...stations.values()], prices, rejected, rejectedShapes, skipped };
}

function fuelcheckTimestamp(now: number): string {
  // "dd/MM/yyyy hh:mm:ss AM" in UTC, as the collection's requesttimestamp header shows.
  const date = new Date(now);
  const pad = (value: number) => String(value).padStart(2, '0');
  const hours = date.getUTCHours();
  return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()} ${pad(hours % 12 || 12)}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} ${hours < 12 ? 'AM' : 'PM'}`;
}

export function createFuelcheckAdapter(): ProviderAdapter {
  let token: { value: string; expiresAt: number } | null = null;
  let lastFullLoadDay: string | null = null;
  let budget: RequestBudget | null = null;
  let backoffUntil = 0;

  async function accessToken(context: AdapterContext): Promise<string> {
    const now = context.now();
    if (token && token.expiresAt - 10 * 60_000 > now) return token.value;
    const basic = Buffer.from(`${context.config.NSW_FUELCHECK_API_KEY}:${context.config.NSW_FUELCHECK_API_SECRET}`).toString('base64');
    const response = obj(await requestJson(context.fetch, `${FUELCHECK_HOST}${FUELCHECK_TOKEN_PATH}`, { headers: { Authorization: `Basic ${basic}` }, maxBytes: 64 * 1024 }));
    const value = text(response?.access_token, 400);
    if (!value) throw new Error('FuelCheck did not return an access token.');
    const seconds = numOf(response?.expires_in) ?? 11 * 3600;
    token = { value, expiresAt: now + seconds * 1000 };
    return value;
  }

  return {
    descriptor: fuelcheckDescriptor,
    configuredStatus: (config) => statusFromConfig(config, config.ENABLE_NSW_FUELCHECK, [config.NSW_FUELCHECK_API_KEY, config.NSW_FUELCHECK_API_SECRET], 'NSW FuelCheck'),
    async fetchFuel(context: AdapterContext): Promise<FetchResult<FuelSnapshot>> {
      const now = context.now();
      const { status, reason } = this.configuredStatus(context.config);
      if (status !== 'CONNECTED') return { ok: false, error: reason, fetchedAt: now, retryAfterMs: null };
      if (now < backoffUntil) return { ok: false, error: 'Backing off after a provider error.', fetchedAt: now, retryAfterMs: backoffUntil - now };
      budget ??= new RequestBudget(context.config.NSW_FUELCHECK_MONTHLY_REQUEST_LIMIT, 31 * 24 * 3600_000, now);
      const today = new Date(now).toISOString().slice(0, 10);
      const full = lastFullLoadDay !== today;
      // A token call and a price call both count against the monthly allowance.
      const needsToken = !token || token.expiresAt - 10 * 60_000 <= now;
      if (budget.snapshot(now).remaining < (needsToken ? 2 : 1)) return { ok: false, error: 'Local FuelCheck monthly request cap reached.', fetchedAt: now, retryAfterMs: 3600_000 };
      try {
        if (needsToken) budget.tryConsume(now);
        const bearer = await accessToken(context);
        budget.tryConsume(context.now());
        const document = await requestJson(context.fetch, `${FUELCHECK_HOST}${full ? FUELCHECK_ALL_PRICES_PATH : FUELCHECK_NEW_PRICES_PATH}`, {
          headers: {
            apikey: context.config.NSW_FUELCHECK_API_KEY!,
            Authorization: `Bearer ${bearer}`,
            transactionid: crypto.randomUUID(),
            requesttimestamp: fuelcheckTimestamp(context.now()),
            'Content-Type': 'application/json; charset=utf-8',
          },
          maxBytes: 16 * 1024 * 1024,
          timeoutMs: 30_000,
        });
        const result = normaliseFuelcheck(document, context.now());
        if (full) lastFullLoadDay = today;
        return { ok: true, data: { stations: result.stations, prices: result.prices }, fetchedAt: now, rejected: result.rejected, notes: [full ? 'Full price load.' : 'Incremental "new prices" load.', ...result.skipped, ...result.rejectedShapes.map((shape) => `Did not parse: ${shape}`)] };
      } catch (error) {
        if (error instanceof ProviderHttpError && error.status === 401) token = null;
        const retry = error instanceof ProviderHttpError ? error.retryAfterMs ?? 5 * 60_000 : 5 * 60_000;
        backoffUntil = context.now() + retry;
        return { ok: false, error: (error as Error).message, fetchedAt: now, retryAfterMs: retry };
      }
    },
  };
}
