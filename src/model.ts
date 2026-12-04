export const jurisdictions = {
  NSW: ['New South Wales', 'Australia/Sydney'],
  VIC: ['Victoria', 'Australia/Melbourne'],
  QLD: ['Queensland', 'Australia/Brisbane'],
  WA: ['Western Australia', 'Australia/Perth'],
  SA: ['South Australia', 'Australia/Adelaide'],
  TAS: ['Tasmania', 'Australia/Hobart'],
  ACT: ['Australian Capital Territory', 'Australia/Sydney'],
  NT: ['Northern Territory', 'Australia/Darwin'],
} as const;

export type Jurisdiction = keyof typeof jurisdictions;
export type Coordinate = [longitude: number, latitude: number];
export type Geometry = Coordinate[];
export type TransitMode = 'train' | 'metro' | 'bus' | 'ferry' | 'light rail' | 'coach';
export type Mode = 'drive' | 'transit' | TransitMode;
export type FuelType = 'U91' | 'U95' | 'U98' | 'E10' | 'E85' | 'DIESEL' | 'LPG';

export interface Place {
  id: string;
  name: string;
  coordinate: Coordinate;
  jurisdiction: Jurisdiction;
  timeZone: string;
}

export type SourceKind = 'synthetic' | 'observed' | 'scheduled' | 'static' | 'predicted';
export interface Source {
  name: string;
  url?: string;
  coverage: string;
  kind: SourceKind;
  observedAt: number | null;
  fetchedAt: number;
  expiresAt: number | null;
  publishedAt?: number | null;
}

export function freshness(source: Source, at: number) {
  if (source.kind === 'synthetic') return 'synthetic';
  if (source.expiresAt !== null && at >= source.expiresAt) return 'stale';
  if (source.kind === 'observed' && source.observedAt === null) return 'unknown';
  return source.kind;
}

export type Feed<T> = { data: T; source: Source; issue?: string }
  | { data: null; source: null; issue: string };

export interface Preferences {
  savedOrigin: string;
  mode: Mode | null;
  fuelType: FuelType;
  litres: number;
  consumption: number;
  avoidTolls: boolean;
  accessible: boolean;
  maxWalkMinutes: number;
  bufferMinutes: number;
  maxDetourMinutes: number;
  budgetCents: number | null;
  rangeKm: number | null;
  parking: 'any' | 'park and ride';
  priority: 'fastest' | 'cheapest' | 'reliable';
}

export const modes = ['drive', 'transit', 'train', 'metro', 'bus', 'ferry', 'light rail', 'coach'] as const;
export const fuelTypes = ['U91', 'U95', 'U98', 'E10', 'E85', 'DIESEL', 'LPG'] as const;
export const defaultPreferences: Readonly<Preferences> = Object.freeze({
  savedOrigin: '', mode: null, fuelType: 'U91', litres: 40, consumption: 8,
  avoidTolls: false, accessible: false, maxWalkMinutes: 20, bufferMinutes: 10,
  maxDetourMinutes: 15, budgetCents: null, rangeKm: null, parking: 'any', priority: 'fastest',
});

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Expected an object.');
  return value as Record<string, unknown>;
}

function choice<T extends string>(key: string, value: unknown, values: readonly T[]): T {
  if (typeof value === 'string' && values.some(option => option === value)) return value as T;
  throw new Error(`Invalid ${key}.`);
}

function bounded(key: string, value: unknown, min: number, max: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) return value;
  throw new Error(`Invalid ${key}.`);
}

export function preferences(input: unknown = {}): Preferences {
  const values = record(input);
  const prefs = { ...defaultPreferences };
  for (const [key, value] of Object.entries(values)) {
    switch (key) {
      case 'savedOrigin':
        if (typeof value !== 'string' || value.length > 120) throw new Error('Invalid saved origin.');
        prefs.savedOrigin = value.trim();
        break;
      case 'mode': prefs.mode = value === null ? null : choice(key, value, modes); break;
      case 'fuelType': prefs.fuelType = choice(key, value, fuelTypes); break;
      case 'litres': prefs.litres = bounded(key, value, 0.1, 200); break;
      case 'consumption': prefs.consumption = bounded(key, value, 0.1, 50); break;
      case 'avoidTolls':
      case 'accessible':
        if (typeof value !== 'boolean') throw new Error(`Invalid ${key}.`);
        prefs[key] = value;
        break;
      case 'maxWalkMinutes': prefs.maxWalkMinutes = bounded(key, value, 0, 120); break;
      case 'bufferMinutes': prefs.bufferMinutes = bounded(key, value, 0, 120); break;
      case 'maxDetourMinutes': prefs.maxDetourMinutes = bounded(key, value, 0, 120); break;
      case 'budgetCents':
        if (value !== null && !Number.isInteger(value)) throw new Error('Budget requires whole cents.');
        prefs.budgetCents = value === null ? null : bounded(key, value, 0, 1000000);
        break;
      case 'rangeKm': prefs.rangeKm = value === null ? null : bounded(key, value, 0, 2500); break;
      case 'parking': prefs.parking = choice(key, value, ['any', 'park and ride']); break;
      case 'priority': prefs.priority = choice(key, value, ['fastest', 'cheapest', 'reliable']); break;
      default: throw new Error(`Unknown preference ${key}.`);
    }
  }
  return prefs;
}

export interface CostLine { name: string; cents: number | null }
export interface TripCost { lines: CostLine[]; knownSubtotal: number; total: number | null; unknown: string[] }
export function totalOf(lines: CostLine[]): TripCost {
  const knownSubtotal = lines.reduce((sum, item) => sum + (item.cents ?? 0), 0);
  const unknown = lines.filter(item => item.cents === null).map(item => item.name);
  return { lines, knownSubtotal, total: unknown.length > 0 ? null : knownSubtotal, unknown };
}

function roundNonnegative(numerator: bigint, divisor: bigint): number {
  return Number((numerator + divisor / 2n) / divisor);
}

export function fillCost(litres: number, priceTenthsOfCent: number): number {
  return roundNonnegative(BigInt(Math.round(litres * 1000)) * BigInt(priceTenthsOfCent), 10000n);
}

export function consumedCost(metres: number, litresPer100Km: number, priceTenthsOfCent: number | null) {
  if (metres === 0) return 0;
  if (priceTenthsOfCent === null) return null;
  const volume = BigInt(Math.round(litresPer100Km * 1000)) * BigInt(Math.round(metres));
  return roundNonnegative(volume * BigInt(priceTenthsOfCent), 1000000000n);
}
