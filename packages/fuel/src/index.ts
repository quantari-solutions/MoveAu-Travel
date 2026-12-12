import Decimal from 'decimal.js';
import type { DataState, FuelPrice, FuelType, LngLat } from '@moveau/shared-types';

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_EVEN });

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

export type PriceUnitHint = 'cents_per_litre' | 'dollars_per_litre' | 'tenths_of_cent_per_litre' | 'unknown';

/** Plausible Australian retail range, cents per litre. Outside it, quarantine. */
export const PLAUSIBLE_CENTS_PER_LITRE = { min: 50, max: 500 } as const;

export type NormalisedPrice =
  | { ok: true; centsPerLitre: number; assumedUnit: PriceUnitHint }
  | { ok: false; reason: string };

/**
 * Normalise a reported fuel price to Australian cents per litre, rounded to
 * one decimal place. A dollar value is never silently read as cents.
 */
export function normaliseFuelPrice(value: number, unit: PriceUnitHint): NormalisedPrice {
  if (!Number.isFinite(value) || value <= 0) return { ok: false, reason: 'Price must be a positive number.' };
  let cents: Decimal;
  let assumedUnit: PriceUnitHint = unit;
  if (unit === 'cents_per_litre') cents = new Decimal(value);
  else if (unit === 'dollars_per_litre') cents = new Decimal(value).times(100);
  else if (unit === 'tenths_of_cent_per_litre') cents = new Decimal(value).dividedBy(10);
  else if (value < 10) {
    // 1.899 can only be dollars per litre for Australian retail fuel.
    cents = new Decimal(value).times(100);
    assumedUnit = 'dollars_per_litre';
  } else if (value >= PLAUSIBLE_CENTS_PER_LITRE.min && value <= PLAUSIBLE_CENTS_PER_LITRE.max) {
    cents = new Decimal(value);
    assumedUnit = 'cents_per_litre';
  } else if (value >= PLAUSIBLE_CENTS_PER_LITRE.min * 10 && value <= PLAUSIBLE_CENTS_PER_LITRE.max * 10) {
    cents = new Decimal(value).dividedBy(10);
    assumedUnit = 'tenths_of_cent_per_litre';
  } else {
    return { ok: false, reason: `Price ${value} has no unambiguous unit.` };
  }
  const rounded = cents.toDecimalPlaces(1).toNumber();
  if (rounded < PLAUSIBLE_CENTS_PER_LITRE.min || rounded > PLAUSIBLE_CENTS_PER_LITRE.max) {
    return { ok: false, reason: `${rounded} c/L is outside the plausible range ${PLAUSIBLE_CENTS_PER_LITRE.min}-${PLAUSIBLE_CENTS_PER_LITRE.max} c/L.` };
  }
  return { ok: true, centsPerLitre: rounded, assumedUnit };
}

/** Provider fuel codes to MoveAU fuel types. Unknown codes return null, not a guess. */
const FUEL_CODE_MAP: Record<string, FuelType> = {
  U91: 'U91', ULP: 'U91', E10: 'E10', P95: 'P95', PULP: 'P95', P98: 'P98', E85: 'E85',
  DL: 'DL', DSL: 'DL', DIESEL: 'DL', PDL: 'PDL', PREMIUMDIESEL: 'PDL', LPG: 'LPG',
};

export function mapFuelCode(code: string): FuelType | null {
  return FUEL_CODE_MAP[code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')] ?? null;
}

// ---------------------------------------------------------------------------
// Effective price windows
// ---------------------------------------------------------------------------

/**
 * Pick the price in effect at `now`. A price whose window has not started
 * (WA FuelWatch publishes tomorrow's prices in the afternoon) is returned
 * separately as `upcoming` and never as the current price.
 */
export function effectivePrice<T extends Pick<FuelPrice, 'effectiveFrom' | 'effectiveUntil'>>(
  prices: T[],
  now: number,
): { current: T | null; upcoming: T | null } {
  const sorted = [...prices].sort((a, b) => Date.parse(a.effectiveFrom) - Date.parse(b.effectiveFrom));
  let current: T | null = null;
  let upcoming: T | null = null;
  for (const price of sorted) {
    const from = Date.parse(price.effectiveFrom);
    const until = price.effectiveUntil ? Date.parse(price.effectiveUntil) : Number.POSITIVE_INFINITY;
    if (from <= now && now < until) current = price;
    else if (from > now && upcoming === null) upcoming = price;
  }
  return { current, upcoming };
}

/**
 * WA FuelWatch: a price notified for a date applies from 06:00 AWST that day
 * until 06:00 the next day. Perth has no daylight saving (UTC+8).
 */
export function fuelWatchWindow(date: string): { effectiveFrom: string; effectiveUntil: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Use YYYY-MM-DD.');
  const start = Date.parse(`${date}T06:00:00+08:00`);
  if (Number.isNaN(start)) throw new Error('Invalid date.');
  return { effectiveFrom: new Date(start).toISOString(), effectiveUntil: new Date(start + 24 * 3600_000).toISOString() };
}

/**
 * A reported price older than this many hours is shown as STALE. A FuelCheck
 * price stays in force until the station reports a change (NSW stations must
 * report within 30 minutes), so a price a few days old is still the price at
 * the pump; a week without any report is unusual enough to flag.
 */
export const FUEL_PRICE_MAX_AGE_HOURS = 7 * 24;
export function classifyFuelPrice(reportedAt: number | null, now: number, maxAgeHours = FUEL_PRICE_MAX_AGE_HOURS): DataState {
  if (reportedAt === null) return 'UNKNOWN';
  if (reportedAt > now + 5 * 60_000) return 'UNKNOWN';
  return now - reportedAt > maxAgeHours * 3600_000 ? 'STALE' : 'REPORTED';
}

// ---------------------------------------------------------------------------
// True savings calculator (master requirements section 15)
// ---------------------------------------------------------------------------

export interface SavingsInput {
  currentCentsPerLitre: number;
  alternativeCentsPerLitre: number;
  litres: number;
  /** TOTAL extra kilometres for the detour (there and back), not one way. */
  additionalDistanceKm: number;
  consumptionLitresPer100Km: number;
  /** AUD cents. Null means unknown: the net result is then unknown too. */
  additionalTollsCents?: number | null;
  /** Optional per-km running cost (tyres, servicing), AUD cents per km. */
  runningCostCentsPerKm?: number | null;
  additionalMinutes?: number | null;
}

export interface SavingsResult {
  grossSavingsCents: number;
  additionalFuelLitres: number;
  additionalFuelCostCents: number;
  additionalTollsCents: number | null;
  additionalRunningCostCents: number;
  /** Null when tolls are unknown. */
  netSavingsCents: number | null;
  /** Litres you must buy before the detour pays for itself. Null when it never does. */
  breakEvenLitres: number | null;
  additionalMinutes: number | null;
  worthwhile: boolean | null;
  explanation: string[];
}

function assertNonNegative(name: string, value: number) {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a non-negative number.`);
}

export function calculateFuelSavings(input: SavingsInput): SavingsResult {
  assertNonNegative('litres', input.litres);
  assertNonNegative('additionalDistanceKm', input.additionalDistanceKm);
  assertNonNegative('consumptionLitresPer100Km', input.consumptionLitresPer100Km);
  for (const [name, value] of [['currentCentsPerLitre', input.currentCentsPerLitre], ['alternativeCentsPerLitre', input.alternativeCentsPerLitre]] as const) {
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number.`);
  }

  const current = new Decimal(input.currentCentsPerLitre);
  const alternative = new Decimal(input.alternativeCentsPerLitre);
  const litres = new Decimal(input.litres);
  const difference = current.minus(alternative);

  // Gross = (current - alternative) * litres  [cents]
  const gross = difference.times(litres);
  // Extra fuel = distance * L/100km / 100  [litres], bought at the alternative price.
  const extraLitres = new Decimal(input.additionalDistanceKm).times(input.consumptionLitresPer100Km).dividedBy(100);
  const extraFuelCost = extraLitres.times(alternative);
  const running = new Decimal(input.runningCostCentsPerKm ?? 0).times(input.additionalDistanceKm);
  const tolls = input.additionalTollsCents === undefined ? new Decimal(0) : input.additionalTollsCents === null ? null : new Decimal(input.additionalTollsCents);

  const net = tolls === null ? null : gross.minus(extraFuelCost).minus(tolls).minus(running);
  const overheads = tolls === null ? null : extraFuelCost.plus(tolls).plus(running);
  const breakEven = overheads === null || difference.lte(0) ? null : overheads.dividedBy(difference);

  const cents = (value: Decimal) => value.toDecimalPlaces(0).toNumber();
  const explanation = [
    `Price difference ${difference.toFixed(1)} c/L x ${litres.toString()} L = ${dollars(cents(gross))} gross.`,
    `Detour ${input.additionalDistanceKm} km at ${input.consumptionLitresPer100Km} L/100 km uses ${extraLitres.toDecimalPlaces(2).toString()} L, costing ${dollars(cents(extraFuelCost))}.`,
  ];
  if (tolls === null) explanation.push('Toll cost for the detour is unknown, so net savings are unknown.');
  else if (!tolls.isZero()) explanation.push(`Extra tolls ${dollars(cents(tolls))}.`);
  if (!running.isZero()) explanation.push(`Running costs ${dollars(cents(running))}.`);
  explanation.push('Excludes your time and vehicle wear unless a running cost is supplied.');

  return {
    grossSavingsCents: cents(gross),
    additionalFuelLitres: extraLitres.toDecimalPlaces(2).toNumber(),
    additionalFuelCostCents: cents(extraFuelCost),
    additionalTollsCents: tolls === null ? null : cents(tolls),
    additionalRunningCostCents: cents(running),
    netSavingsCents: net === null ? null : cents(net),
    breakEvenLitres: breakEven === null ? null : breakEven.toDecimalPlaces(1, Decimal.ROUND_UP).toNumber(),
    additionalMinutes: input.additionalMinutes ?? null,
    worthwhile: net === null ? null : net.gt(0),
    explanation,
  };
}

export function dollars(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  return `${sign}$${new Decimal(Math.abs(cents)).dividedBy(100).toFixed(2)}`;
}

// ---------------------------------------------------------------------------
// Cheapest nearby, ranked by net cost rather than pump price
// ---------------------------------------------------------------------------

export interface StationOption {
  stationId: string;
  name: string;
  location: LngLat;
  centsPerLitre: number;
  /** Extra kilometres there and back compared with the user's baseline. */
  detourKm: number;
  /** True when detourKm came from a routing engine; false for straight-line x 1.3. */
  routed: boolean;
}

export interface RankedStation extends StationOption {
  fillCostCents: number;
  detourFuelCostCents: number;
  effectiveCostCents: number;
  savingsVersusNearestCents: number;
}

/** Rank by effective cost = fill + detour fuel. The nearest station is the baseline. */
export function rankStations(options: StationOption[], litres: number, consumptionLitresPer100Km: number): RankedStation[] {
  if (!options.length) return [];
  const withCost = options.map((option) => {
    const price = new Decimal(option.centsPerLitre);
    const fill = price.times(litres);
    const detourFuel = new Decimal(option.detourKm).times(consumptionLitresPer100Km).dividedBy(100).times(price);
    return { option, fill, detourFuel, effective: fill.plus(detourFuel) };
  });
  const nearest = [...withCost].sort((a, b) => a.option.detourKm - b.option.detourKm)[0]!;
  return withCost
    .map(({ option, fill, detourFuel, effective }) => ({
      ...option,
      fillCostCents: fill.toDecimalPlaces(0).toNumber(),
      detourFuelCostCents: detourFuel.toDecimalPlaces(0).toNumber(),
      effectiveCostCents: effective.toDecimalPlaces(0).toNumber(),
      savingsVersusNearestCents: nearest.effective.minus(effective).toDecimalPlaces(0).toNumber(),
    }))
    .sort((a, b) => a.effectiveCostCents - b.effectiveCostCents || a.detourKm - b.detourKm);
}

/** Straight-line distance x 1.3 x 2 (there and back), used only when no router is connected. */
export function estimatedDetourKm(straightLineMetres: number): number {
  return Math.round(((straightLineMetres * 1.3 * 2) / 1000) * 10) / 10;
}
