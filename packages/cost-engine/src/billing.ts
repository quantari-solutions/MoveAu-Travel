import Decimal from 'decimal.js';

/**
 * A price schedule for one billable SKU. Prices are in the vendor's billing
 * currency, per `perUnits` units. A tier with `unitPrice: null` means the
 * vendor does not publish a price for that volume: the cost becomes unknown,
 * never zero.
 */
export interface PriceTier {
  /** Inclusive upper bound of units in this tier for the period. Null = unbounded. */
  upTo: number | null;
  /** Price per `perUnits` units, in `currency`. Null = not published. */
  unitPrice: string | null;
}

export type Currency = 'AUD' | 'USD' | 'EUR';

export interface PriceSchedule {
  sku: string;
  vendor: string;
  billingUnit: string;
  currency: Currency;
  period: 'month' | 'year' | 'once' | 'day';
  /** Fixed subscription for the period, regardless of usage. */
  baseFee: string;
  perUnits: number;
  tiers: PriceTier[];
  /** True when no public price exists at all. */
  quotationRequired: boolean;
  sourceUrl: string;
  verifiedOn: string | null;
  notes: string;
}

export type BillingStatus = 'FREE_ALLOWANCE' | 'BILLED' | 'UNKNOWN_OVERAGE' | 'QUOTATION_REQUIRED';

export interface BillingResult {
  sku: string;
  units: number;
  currency: Currency;
  /** Null when any part of the usage falls in an unpublished tier. */
  amount: string | null;
  status: BillingStatus;
  /** Units still free before the first paid or unpublished tier. */
  remainingFreeUnits: number | null;
  explanation: string;
}

export function computeBilling(schedule: PriceSchedule, units: number): BillingResult {
  if (!Number.isFinite(units) || units < 0) throw new Error('Units must be a non-negative number.');
  const base = new Decimal(schedule.baseFee);
  if (schedule.quotationRequired) {
    return { sku: schedule.sku, units, currency: schedule.currency, amount: null, status: 'QUOTATION_REQUIRED', remainingFreeUnits: null, explanation: 'Commercial quotation required.' };
  }
  let total = base;
  let previous = 0;
  let unknown = false;
  let billedAnything = !base.isZero();
  const freeTier = schedule.tiers.find((tier) => tier.unitPrice !== null && new Decimal(tier.unitPrice).isZero());
  for (const tier of schedule.tiers) {
    if (units <= previous) break;
    const ceiling = tier.upTo ?? Number.POSITIVE_INFINITY;
    const inTier = Math.min(units, ceiling) - previous;
    if (inTier > 0) {
      if (tier.unitPrice === null) unknown = true;
      else {
        const cost = new Decimal(tier.unitPrice).times(inTier).dividedBy(schedule.perUnits);
        if (!cost.isZero()) billedAnything = true;
        total = total.plus(cost);
      }
    }
    previous = ceiling;
  }
  if (units > previous) unknown = true; // usage beyond the last published tier
  const freeCeiling = freeTier && schedule.tiers[0] === freeTier ? freeTier.upTo : null;
  const remainingFreeUnits = freeCeiling === null ? null : Math.max(0, freeCeiling - units);
  if (unknown) {
    return { sku: schedule.sku, units, currency: schedule.currency, amount: null, status: 'UNKNOWN_OVERAGE', remainingFreeUnits, explanation: 'Usage exceeds the published free allowance and the overage rate is not published. Obtain the rate before enabling.' };
  }
  return {
    sku: schedule.sku,
    units,
    currency: schedule.currency,
    amount: total.toFixed(2),
    status: billedAnything ? 'BILLED' : 'FREE_ALLOWANCE',
    remainingFreeUnits,
    explanation: billedAnything ? `Billed at published rates (${schedule.sourceUrl}).` : 'Within the published free allowance.',
  };
}

export interface FxRate {
  from: Currency;
  to: 'AUD';
  rate: string;
  /** Date the rate was taken from a named source. */
  asOf: string;
  source: string;
}

/** Convert to AUD only with an explicit, dated rate. Without one the AUD amount is null. */
export function toAud(amount: string | null, currency: Currency, rates: FxRate[]): { aud: string | null; note: string } {
  if (amount === null) return { aud: null, note: 'Amount unknown.' };
  if (currency === 'AUD') return { aud: new Decimal(amount).toFixed(2), note: 'Already AUD.' };
  const rate = rates.find((item) => item.from === currency);
  if (!rate) return { aud: null, note: `No dated ${currency}->AUD rate supplied.` };
  return { aud: new Decimal(amount).times(rate.rate).toFixed(2), note: `Converted at ${rate.rate} (${rate.source}, ${rate.asOf}). GST not included.` };
}
