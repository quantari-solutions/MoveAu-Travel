import Decimal from 'decimal.js';

export const BUDGET_THRESHOLDS = [50, 75, 90, 100] as const;

export interface BudgetStatus {
  budgetAud: string;
  spentAud: string;
  percentUsed: number | null;
  thresholdsReached: number[];
  level: 'NO_BUDGET' | 'OK' | 'WARN_50' | 'WARN_75' | 'WARN_90' | 'EXHAUSTED';
}

export function budgetStatus(budgetAud: number | string, spentAud: number | string): BudgetStatus {
  const budget = new Decimal(budgetAud);
  const spent = new Decimal(spentAud);
  if (budget.lte(0)) {
    return { budgetAud: budget.toFixed(2), spentAud: spent.toFixed(2), percentUsed: null, thresholdsReached: [], level: 'NO_BUDGET' };
  }
  const percent = spent.dividedBy(budget).times(100);
  const reached = BUDGET_THRESHOLDS.filter((threshold) => percent.gte(threshold));
  const top = reached.at(-1);
  const level = top === 100 ? 'EXHAUSTED' : top === 90 ? 'WARN_90' : top === 75 ? 'WARN_75' : top === 50 ? 'WARN_50' : 'OK';
  return { budgetAud: budget.toFixed(2), spentAud: spent.toFixed(2), percentUsed: percent.toDecimalPlaces(1).toNumber(), thresholdsReached: [...reached], level };
}

export interface PaidRequestDecision {
  allowed: boolean;
  /** What the caller must do instead when not allowed. */
  fallback: 'NONE' | 'SERVE_CACHED_LABELLED_STALE' | 'FEATURE_UNAVAILABLE';
  reason: string;
}

/**
 * Gatekeeper for any request that can cost money. Budget alerts do not stop a
 * provider's billing by themselves, so this check runs before the request.
 * Safety-critical data (road closures, hazards) comes from free government
 * feeds and does not pass through this gate.
 */
export function decidePaidRequest(status: BudgetStatus, options: { essential: boolean; hasCache: boolean }): PaidRequestDecision {
  const fallback = options.hasCache ? 'SERVE_CACHED_LABELLED_STALE' : 'FEATURE_UNAVAILABLE';
  if (status.level === 'NO_BUDGET') return { allowed: false, fallback, reason: 'No paid-API budget is approved.' };
  if (status.level === 'EXHAUSTED') return { allowed: false, fallback, reason: 'Monthly paid-API budget exhausted.' };
  if (status.level === 'WARN_90' && !options.essential) return { allowed: false, fallback, reason: 'Above 90% of budget: non-essential paid requests are paused.' };
  return { allowed: true, fallback: 'NONE', reason: 'Within budget.' };
}

/** Linear month-end forecast from spend so far. */
export function forecastMonthEnd(spentSoFarAud: number | string, dayOfMonth: number, daysInMonth: number): string {
  if (dayOfMonth <= 0 || dayOfMonth > daysInMonth) throw new Error('dayOfMonth must be within the month.');
  return new Decimal(spentSoFarAud).dividedBy(dayOfMonth).times(daysInMonth).toFixed(2);
}
