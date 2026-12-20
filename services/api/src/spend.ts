import Decimal from 'decimal.js';
import { computeBilling, findSchedule } from '@moveau/cost-engine';
import type { AppContext } from './http';

export const monthStart = (now: number) => new Date(now).toISOString().slice(0, 8) + '01';

/**
 * Month-to-date billing per SKU from metered usage. Only AUD amounts are
 * added up; other currencies are listed as unknown in AUD rather than
 * converted at a guessed rate.
 */
export async function monthToDate(context: AppContext) {
  const now = context.now();
  const usage = await context.store.usageSince(monthStart(now));
  const units = new Map<string, number>();
  for (const row of usage) units.set(row.sku, (units.get(row.sku) ?? 0) + row.requests);
  const lines = [...units.entries()].map(([sku, count]) => {
    const schedule = findSchedule(sku);
    return { sku, vendor: schedule.vendor, units: count, billing: computeBilling(schedule, count) };
  });
  const audKnown = lines.filter((line) => line.billing.currency === 'AUD' && line.billing.amount !== null);
  const unknown = lines.filter((line) => line.billing.amount === null || line.billing.currency !== 'AUD').map((line) => line.sku);
  const spentAud = audKnown.reduce((sum, line) => sum.plus(line.billing.amount!), new Decimal(0)).toFixed(2);
  return { usage, lines, spentAud, unknownSkus: unknown };
}
