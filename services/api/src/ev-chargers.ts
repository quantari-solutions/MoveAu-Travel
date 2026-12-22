/**
 * EV chargers from Open Charge Map (openchargemap.org), the open, community-kept register of charging sites: where
 * each site is, its plugs and their power, who runs it, and the price the operator lists. Open Charge Map has no live
 * availability for most Australian sites, and its price is free text written by operators and contributors, so a
 * price is only shown when it can be read for certain ("$0.60/kWh", "Free"); otherwise it is "not listed", never a
 * guess. Only the area asked about goes to Open Charge Map, never who asked.
 */
import type { LngLat } from '@moveau/shared-types';

export type PlugKind = 'type2' | 'ccs2' | 'chademo' | 'tesla' | 'type1' | 'other';
export const PLUG_KINDS: PlugKind[] = ['type2', 'ccs2', 'chademo', 'tesla', 'type1', 'other'];

export interface EvPlug {
  kind: PlugKind;
  /** As Open Charge Map names it ("CCS (Type 2)"). */
  name: string;
  /** Power in kW, or null when not listed. */
  kw: number | null;
  count: number;
}

/** What charging costs, as the operator lists it. */
export type EvPrice =
  | { kind: 'free' }
  | { kind: 'per_kwh'; min: number; max: number }
  | { kind: 'per_minute'; min: number; max: number }
  | { kind: 'not_listed' };

export interface EvCharger {
  id: string;
  name: string;
  operator: string | null;
  address: string;
  location: LngLat;
  plugs: EvPlug[];
  /** The most power any plug gives, kW; null when no plug lists one. */
  maxKw: number | null;
  price: EvPrice;
  /** The operator's own words about the price, for the station card; null when there are none. */
  priceText: string | null;
  /** False when Open Charge Map says the site is not working; null when it does not say. */
  operational: boolean | null;
  /** Membership or an app needed (e.g. a network account), when it says. */
  membership: boolean | null;
  distanceMetres: number | null;
  /** When the site was last checked or updated on Open Charge Map. */
  updatedAt: string | null;
}

interface OcmConnection {
  ConnectionType?: { Title?: string; FormalName?: string } | null;
  PowerKW?: number | null;
  Quantity?: number | null;
}
interface OcmPoi {
  ID?: number;
  UsageCost?: string | null;
  AddressInfo?: { Title?: string; AddressLine1?: string; Town?: string; StateOrProvince?: string; Postcode?: string; Latitude?: number; Longitude?: number; Distance?: number | null } | null;
  OperatorInfo?: { Title?: string } | null;
  Connections?: OcmConnection[] | null;
  StatusType?: { IsOperational?: boolean | null } | null;
  UsageType?: { IsMembershipRequired?: boolean | null } | null;
  DateLastStatusUpdate?: string | null;
  DateLastVerified?: string | null;
}

/** A plug's kind from Open Charge Map's name for it. */
export function plugKind(name: string): PlugKind {
  const text = name.toLowerCase();
  if (/tesla|nacs|supercharger/.test(text)) return 'tesla';
  if (/ccs|combo/.test(text)) return 'ccs2';
  if (/chademo/.test(text)) return 'chademo';
  if (/type\s*1|j1772/.test(text)) return 'type1';
  if (/type\s*2|mennekes|iec 62196/.test(text)) return 'type2';
  return 'other';
}

const range = (values: number[]) => ({ min: Math.min(...values), max: Math.max(...values) });

/**
 * The whole text, not just a word in it, must say charging is free: "Not free" and "Free parking, charging fees
 * apply" also contain "free". "Free for customers" counts, and the operator's words are shown beside it.
 */
const FREE_TEXT = /^(?:(?:currently|always|completely|totally) )?(?:free(?: of charge)?|free(?: ev| vehicle)? charging|free to (?:use|charge)|no (?:charge|cost)|complimentary(?: charging)?)(?: for (?:all|everyone|(?:the )?public|(?:all )?(?:evs|customers|guests|visitors)))?$/;

function saysFree(text: string): boolean {
  const words = text.toLowerCase().replace(/24\s*\/\s*7/g, ' ').replace(/\s+/g, ' ').replace(/^[^a-z0-9$]+|[^a-z0-9$]+$/g, '');
  return FREE_TEXT.test(words);
}

/**
 * The price from the operator's words. Reads dollars or cents per kWh ("$0.60/kWh", "60c per kWh", "AUD 0.45 per kWh"),
 * per minute ("$0.30/min"), and clear words for free ("Free", "No charge"). Anything else, or a reading outside believable prices, is 'not_listed'.
 */
export function parsePrice(text: string | null | undefined): EvPrice {
  if (!text || !text.trim()) return { kind: 'not_listed' };
  const words = text.replace(/,/g, ' ');
  const amount = String.raw`(\$|aud\s*)?\s*(\d+(?:\.\d+)?)\s*(c\b|cents?\b|¢)?\s*(?:aud\b)?`;
  const read = (unit: string): number[] => {
    const out: number[] = [];
    const pattern = new RegExp(`${amount}\\s*(?:\\/|per|a|an)\\s*${unit}`, 'gi');
    for (const match of words.matchAll(pattern)) {
      let value = Number(match[2]);
      const dollars = !!match[1];
      const cents = !!match[3];
      if (!Number.isFinite(value)) continue;
      // "60c", or a bare 60 per kWh, is cents; a dollar sign or a small number is dollars.
      if (cents || (!dollars && value >= 5)) value /= 100;
      out.push(Math.round(value * 1000) / 1000);
    }
    return out;
  };
  const kwh = read('kwh').filter((value) => value > 0 && value <= 2.5);
  if (kwh.length) return { kind: 'per_kwh', ...range(kwh) };
  const minute = read('(?:min(?:ute)?s?)\\b').filter((value) => value > 0 && value <= 3);
  if (minute.length) return { kind: 'per_minute', ...range(minute) };
  if (saysFree(text)) return { kind: 'free' };
  return { kind: 'not_listed' };
}

/** One Open Charge Map site as the app's charger, or null without a place to put it. */
export function chargerFromOcm(poi: OcmPoi): EvCharger | null {
  const address = poi.AddressInfo;
  if (!address || typeof address.Latitude !== 'number' || typeof address.Longitude !== 'number' || poi.ID === undefined) return null;
  const plugs: EvPlug[] = (poi.Connections ?? []).map((connection) => {
    const name = connection.ConnectionType?.Title ?? connection.ConnectionType?.FormalName ?? 'Unknown plug';
    const kw = typeof connection.PowerKW === 'number' && connection.PowerKW > 0 ? Math.round(connection.PowerKW * 10) / 10 : null;
    return { kind: plugKind(name), name, kw, count: Math.max(1, connection.Quantity ?? 1) };
  });
  const powers = plugs.map((plug) => plug.kw).filter((kw): kw is number => kw !== null);
  const text = poi.UsageCost?.trim() || null;
  return {
    id: `ocm-${poi.ID}`,
    name: address.Title?.trim() || 'EV charger',
    operator: poi.OperatorInfo?.Title && !/unknown/i.test(poi.OperatorInfo.Title) ? poi.OperatorInfo.Title : null,
    address: [address.AddressLine1, address.Town, address.StateOrProvince, address.Postcode].filter(Boolean).join(', '),
    location: { lng: address.Longitude, lat: address.Latitude },
    plugs,
    maxKw: powers.length ? Math.max(...powers) : null,
    price: parsePrice(text),
    priceText: text ? text.slice(0, 200) : null,
    operational: typeof poi.StatusType?.IsOperational === 'boolean' ? poi.StatusType.IsOperational : null,
    membership: typeof poi.UsageType?.IsMembershipRequired === 'boolean' ? poi.UsageType.IsMembershipRequired : null,
    distanceMetres: typeof address.Distance === 'number' ? Math.round(address.Distance * 1000) : null,
    updatedAt: poi.DateLastStatusUpdate ?? poi.DateLastVerified ?? null,
  };
}

/** The number a price sorts by: free first, then the lowest per-kWh price; per-minute and unlisted prices after. */
export function priceRank(price: EvPrice): number {
  if (price.kind === 'free') return 0;
  if (price.kind === 'per_kwh') return price.min;
  if (price.kind === 'per_minute') return 50 + price.min;
  return 100;
}

/** Cheapest first; for the same price, the most powerful first; working sites before ones said to be down. */
export function sortChargers(chargers: EvCharger[]): EvCharger[] {
  return [...chargers].sort((a, b) => (a.operational === false ? 1 : 0) - (b.operational === false ? 1 : 0) || priceRank(a.price) - priceRank(b.price) || (b.maxKw ?? 0) - (a.maxKw ?? 0));
}

export class EvChargersError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface EvChargersOptions {
  apiKey: string;
  fetch: typeof fetch;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
}

const CACHE_MS = 15 * 60_000;

export class EvChargers {
  private cache = new Map<string, { at: number; chargers: EvCharger[] }>();
  constructor(private readonly options: EvChargersOptions) {}

  /** Chargers within `radiusMetres` of a point, cheapest first. Kept 15 minutes per area (about 1 km). */
  async near(at: LngLat, radiusMetres: number): Promise<EvCharger[]> {
    const now = (this.options.now ?? Date.now)();
    const km = Math.max(1, Math.min(50, Math.round(radiusMetres / 1000)));
    const key = `${at.lng.toFixed(2)},${at.lat.toFixed(2)},${km}`;
    const hit = this.cache.get(key);
    if (hit && now - hit.at < CACHE_MS) return hit.chargers;
    const params = new URLSearchParams({
      output: 'json', countrycode: 'AU', latitude: String(at.lat), longitude: String(at.lng), distance: String(km), distanceunit: 'KM',
      maxresults: '150', compact: 'false', verbose: 'false', key: this.options.apiKey.trim(),
    });
    const started = now;
    let response: Response;
    try {
      response = await this.options.fetch(`https://api.openchargemap.io/v3/poi/?${params}`, { headers: { Accept: 'application/json', 'User-Agent': 'MoveAU/0.2 (travel app)' }, signal: AbortSignal.timeout(10_000) });
    } catch {
      this.options.log?.({ event: 'ev-chargers', ok: false, code: 'Unreachable' });
      throw new EvChargersError(502, 'Open Charge Map did not answer.');
    }
    if (!response.ok) {
      this.options.log?.({ event: 'ev-chargers', ok: false, status: response.status });
      throw new EvChargersError(response.status === 401 || response.status === 403 ? 503 : 502, `Open Charge Map answered HTTP ${response.status}.`);
    }
    const body = (await response.json()) as OcmPoi[];
    const chargers = sortChargers((Array.isArray(body) ? body : []).map(chargerFromOcm).filter((item): item is EvCharger => item !== null));
    this.options.log?.({ event: 'ev-chargers', ok: true, sites: chargers.length, priced: chargers.filter((item) => item.price.kind !== 'not_listed').length, ms: (this.options.now ?? Date.now)() - started });
    for (const [old, entry] of this.cache) if (now - entry.at >= CACHE_MS) this.cache.delete(old);
    this.cache.set(key, { at: now, chargers });
    return chargers;
  }
}
