import Decimal from 'decimal.js';
import type { CostItem, PriceCertainty } from '@moveau/shared-types';

export interface CostBreakdown {
  items: CostItem[];
  /** Sum of every known amount, required and optional. */
  knownSubtotalCents: number;
  /** Null when any required item is unknown. Unknown is never treated as zero. */
  totalCents: number | null;
  unknownRequired: string[];
  /** The weakest certainty among required items. */
  certainty: PriceCertainty;
}

const CERTAINTY_RANK: Record<PriceCertainty, number> = { CONFIRMED: 0, PROMOTIONAL: 1, ESTIMATED: 2, UNKNOWN: 3 };

export function buildBreakdown(items: CostItem[]): CostBreakdown {
  for (const item of items) {
    if (item.amountCents !== null && (!Number.isInteger(item.amountCents) || item.amountCents < 0)) {
      throw new Error(`Cost item "${item.label}" must be a non-negative whole number of cents.`);
    }
    if ((item.amountCents === null) !== (item.certainty === 'UNKNOWN')) {
      throw new Error(`Cost item "${item.label}": an unknown amount must have certainty UNKNOWN, and only then.`);
    }
  }
  const known = items.reduce((sum, item) => (item.amountCents === null ? sum : sum.plus(item.amountCents)), new Decimal(0));
  const unknownRequired = items.filter((item) => !item.optional && item.amountCents === null).map((item) => item.label);
  const required = items.filter((item) => !item.optional);
  const certainty = required.reduce<PriceCertainty>((worst, item) => (CERTAINTY_RANK[item.certainty] > CERTAINTY_RANK[worst] ? item.certainty : worst), 'CONFIRMED');
  return {
    items,
    knownSubtotalCents: known.toNumber(),
    totalCents: unknownRequired.length ? null : known.toNumber(),
    unknownRequired,
    certainty,
  };
}

export interface CommuteCalendar {
  /** Commuting days per week. Default 5. */
  daysPerWeek?: number;
  /** Commuting days per year after leave and public holidays. Default 220. */
  daysPerYear?: number;
}

export interface CommuteCosts {
  oneWayCents: number | null;
  dailyCents: number | null;
  weeklyCents: number | null;
  monthlyCents: number | null;
  annualCents: number | null;
  basis: string;
}

/**
 * Commute projections from a one-way breakdown and a return breakdown.
 * Monthly = annual / 12 so that months and years agree. Fare caps and
 * concessions must already be applied to the inputs by the fare provider.
 */
export function commuteCosts(outbound: CostBreakdown, inbound: CostBreakdown, calendar: CommuteCalendar = {}): CommuteCosts {
  const daysPerWeek = calendar.daysPerWeek ?? 5;
  const daysPerYear = calendar.daysPerYear ?? 220;
  const daily = outbound.totalCents === null || inbound.totalCents === null ? null : outbound.totalCents + inbound.totalCents;
  const scale = (factor: number) => (daily === null ? null : new Decimal(daily).times(factor).toDecimalPlaces(0).toNumber());
  return {
    oneWayCents: outbound.totalCents,
    dailyCents: daily,
    weeklyCents: scale(daysPerWeek),
    monthlyCents: daily === null ? null : new Decimal(daily).times(daysPerYear).dividedBy(12).toDecimalPlaces(0).toNumber(),
    annualCents: scale(daysPerYear),
    basis: `${daysPerWeek} days a week, ${daysPerYear} commuting days a year. Weekly fare caps are not applied unless the fare source applies them.`,
  };
}

/** Fuel used on a driving leg, priced at a given c/L. */
export function drivingFuelCents(distanceKm: number, litresPer100Km: number, centsPerLitre: number): number {
  if ([distanceKm, litresPer100Km, centsPerLitre].some((value) => !Number.isFinite(value) || value < 0)) throw new Error('Inputs must be non-negative numbers.');
  return new Decimal(distanceKm).times(litresPer100Km).dividedBy(100).times(centsPerLitre).toDecimalPlaces(0).toNumber();
}
