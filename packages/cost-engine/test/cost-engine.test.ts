import { describe, expect, it } from 'vitest';
import type { CostItem } from '@moveau/shared-types';
import {
  allProjections,
  budgetStatus,
  buildBreakdown,
  commuteCosts,
  computeBilling,
  dailyBudget,
  decidePaidRequest,
  drivingFuelCents,
  findSchedule,
  forecastMonthEnd,
  planPolling,
  PRICING_REGISTER,
  projectionsCsv,
  projectMonthlyCost,
  requestsPerDay,
  RequestBudget,
  toAud,
  USAGE_PROFILES,
  type FeedPollSpec,
  type PriceSchedule,
} from '../src';

const tiered: PriceSchedule = {
  sku: 'test', vendor: 'Test', billingUnit: 'request', currency: 'USD', period: 'month', baseFee: '0', perUnits: 1000,
  tiers: [{ upTo: 10_000, unitPrice: '0' }, { upTo: 100_000, unitPrice: '0.50' }, { upTo: 500_000, unitPrice: '0.40' }, { upTo: null, unitPrice: null }],
  quotationRequired: false, sourceUrl: 'https://example.test', verifiedOn: '2026-12-07', notes: '',
};

describe('computeBilling', () => {
  it('is free within the allowance', () => {
    expect(computeBilling(tiered, 8_000)).toMatchObject({ amount: '0.00', status: 'FREE_ALLOWANCE', remainingFreeUnits: 2_000 });
  });
  it('bills across tiers', () => {
    // 90,000 x 0.50/1000 + 50,000 x 0.40/1000 = 45 + 20
    expect(computeBilling(tiered, 150_000)).toMatchObject({ amount: '65.00', status: 'BILLED', remainingFreeUnits: 0 });
  });
  it('returns unknown, not zero, past the last published tier', () => {
    expect(computeBilling(tiered, 600_000)).toMatchObject({ amount: null, status: 'UNKNOWN_OVERAGE' });
  });
  it('marks quotation-only products', () => {
    expect(computeBilling(findSchedule('private-parking-wilson-parking'), 10)).toMatchObject({ amount: null, status: 'QUOTATION_REQUIRED' });
  });
  it('adds base fees', () => {
    expect(computeBilling(findSchedule('supabase-pro'), 50_000)).toMatchObject({ amount: '25.00', status: 'BILLED' });
    expect(computeBilling(findSchedule('supabase-pro'), 120_000).amount).toBe('90.00'); // 25 + 20,000 x 0.00325
  });
  it('refuses negative usage', () => expect(() => computeBilling(tiered, -1)).toThrow());
});

describe('pricing register', () => {
  it('records a source and verification date (or quote requirement) for every SKU', () => {
    for (const row of PRICING_REGISTER) {
      expect(row.sourceUrl.length).toBeGreaterThan(0);
      if (!row.quotationRequired) expect(row.verifiedOn).toMatch(/^2026-12-(0\d|1\d)$/);
    }
  });
  it('captures the FuelCheck free tier as 2,500 calls per month', () => {
    const fuel = findSchedule('nsw-fuelcheck-free');
    expect(fuel.period).toBe('month');
    expect(fuel.tiers[0]).toEqual({ upTo: 2_500, unitPrice: '0' });
  });
});

describe('toAud', () => {
  it('requires a dated rate for foreign currencies', () => {
    expect(toAud('10.00', 'USD', []).aud).toBeNull();
    expect(toAud('10.00', 'USD', [{ from: 'USD', to: 'AUD', rate: '1.5', asOf: '2026-12-07', source: 'test' }]).aud).toBe('15.00');
  });
});

describe('projections', () => {
  it('produces 18 scenarios (6 user levels x 3 profiles)', () => expect(allProjections()).toHaveLength(18));

  it('stays inside free allowances for 100 light users', () => {
    const projection = projectMonthlyCost(100, USAGE_PROFILES[0]!);
    const tomtom = projection.lines.filter((line) => line.sku.startsWith('tomtom'));
    expect(tomtom.every((line) => line.billing.status === 'FREE_ALLOWANCE')).toBe(true);
  });

  it('reports unknown cost once TomTom free tiers are exceeded, instead of inventing a rate', () => {
    const projection = projectMonthlyCost(100_000, USAGE_PROFILES[1]!);
    expect(projection.unknownSkus).toContain('tomtom-vector-tiles');
    expect(projection.knownAud).toBeNull();
  });

  it('writes CSV with a header and one row per SKU per scenario', () => {
    const csv = projectionsCsv(allProjections());
    const lines = csv.trim().split('\n');
    expect(lines[0]).toMatch(/^monthly_active_users,profile,/);
    expect(lines).toHaveLength(1 + 18 * 9);
  });
});

describe('budget', () => {
  it('reports thresholds at 50/75/90/100%', () => {
    expect(budgetStatus(100, 49).level).toBe('OK');
    expect(budgetStatus(100, 50).level).toBe('WARN_50');
    expect(budgetStatus(100, 80).thresholdsReached).toEqual([50, 75]);
    expect(budgetStatus(100, 95).level).toBe('WARN_90');
    expect(budgetStatus(100, 100).level).toBe('EXHAUSTED');
  });

  it('blocks paid requests when no budget is approved (the default)', () => {
    const decision = decidePaidRequest(budgetStatus(0, 0), { essential: true, hasCache: false });
    expect(decision.allowed).toBe(false);
    expect(decision.fallback).toBe('FEATURE_UNAVAILABLE');
  });

  it('pauses non-essential requests above 90% and serves labelled cache', () => {
    const decision = decidePaidRequest(budgetStatus(100, 92), { essential: false, hasCache: true });
    expect(decision).toMatchObject({ allowed: false, fallback: 'SERVE_CACHED_LABELLED_STALE' });
    expect(decidePaidRequest(budgetStatus(100, 92), { essential: true, hasCache: true }).allowed).toBe(true);
  });

  it('forecasts month-end spend', () => expect(forecastMonthEnd('10.00', 10, 31)).toBe('31.00'));
});

describe('quota-aware polling', () => {
  const tenFeeds: FeedPollSpec[] = Array.from({ length: 10 }, (_, index) => ({
    id: `feed-${index}`,
    priority: index < 3 ? 1 : index < 6 ? 2 : 3,
    desiredIntervalSeconds: 10,
    minIntervalSeconds: 10,
    maxIntervalSeconds: 600,
    activeHoursPerDay: 24,
  }));

  it('confirms the master-prompt arithmetic: ten feeds every 10 s need 86,400 requests a day', () => {
    expect(tenFeeds.reduce((sum, feed) => sum + requestsPerDay(feed.desiredIntervalSeconds, 24), 0)).toBe(86_400);
  });

  it('stretches lower-priority feeds first to fit 60,000/day less a 20% reserve', () => {
    const plan = planPolling(tenFeeds, { limit: 60_000, period: 'day' });
    expect(plan.dailyBudget).toBe(48_000);
    expect(plan.fits).toBe(true);
    expect(plan.plannedRequestsPerDay).toBeLessThanOrEqual(48_000);
    const interval = (id: string) => plan.feeds.find((feed) => feed.id === id)!.intervalSeconds!;
    expect(interval('feed-0')).toBe(10); // priority 1 untouched
    expect(interval('feed-9')).toBeGreaterThan(10);
  });

  it('turns a monthly quota into a daily budget (FuelCheck free tier)', () => {
    expect(dailyBudget({ limit: 2_500, period: 'month' })).toBe(64); // floor(2500/31)=80, minus 20%
    const plan = planPolling([{ id: 'fuelcheck', priority: 2, desiredIntervalSeconds: 300, minIntervalSeconds: 60, maxIntervalSeconds: 3600, activeHoursPerDay: 18 }], { limit: 2_500, period: 'month' });
    expect(plan.fits).toBe(true);
    expect(plan.feeds[0]!.intervalSeconds).toBeGreaterThanOrEqual(1012);
  });

  it('counts every request a poll makes (12 Car Park facilities per poll)', () => {
    expect(requestsPerDay(120, 20, 12)).toBe(7_200);
    const plan = planPolling([{ id: 'carpark', priority: 2, desiredIntervalSeconds: 60, minIntervalSeconds: 60, maxIntervalSeconds: 900, activeHoursPerDay: 20, requestsPerPoll: 12 }], { limit: 10_000, period: 'day' });
    expect(plan.feeds[0]!.status).toBe('STRETCHED');
    expect(plan.plannedRequestsPerDay).toBeLessThanOrEqual(8_000);
    expect(() => requestsPerDay(60, 24, 0)).toThrow();
  });

  it('drops the lowest-priority feed when stretching is not enough', () => {
    const plan = planPolling(
      [
        { id: 'critical', priority: 1, desiredIntervalSeconds: 60, minIntervalSeconds: 60, maxIntervalSeconds: 60, activeHoursPerDay: 24 },
        { id: 'nice', priority: 3, desiredIntervalSeconds: 60, minIntervalSeconds: 60, maxIntervalSeconds: 60, activeHoursPerDay: 24 },
      ],
      { limit: 2_000, period: 'day', reserveFraction: 0 },
    );
    expect(plan.feeds.find((feed) => feed.id === 'nice')!.status).toBe('DROPPED');
    expect(plan.feeds.find((feed) => feed.id === 'critical')!.status).toBe('AS_DESIRED');
  });

  it('enforces a local request cap', () => {
    const budget = new RequestBudget(2, 1000, 0);
    expect(budget.tryConsume(1)).toBe(true);
    expect(budget.tryConsume(2)).toBe(true);
    expect(budget.tryConsume(3)).toBe(false);
    expect(budget.tryConsume(1001)).toBe(true); // new window
  });
});

describe('journey cost breakdown', () => {
  const item = (overrides: Partial<CostItem>): CostItem => ({ kind: 'fuel', label: 'Fuel', amountCents: 500, certainty: 'ESTIMATED', optional: false, explanation: '', ...overrides });

  it('totals known items', () => {
    const breakdown = buildBreakdown([item({}), item({ kind: 'fare', label: 'Metro fare', amountCents: 480, certainty: 'CONFIRMED' })]);
    expect(breakdown.totalCents).toBe(980);
    expect(breakdown.certainty).toBe('ESTIMATED');
  });

  it('never treats an unknown charge as zero', () => {
    const breakdown = buildBreakdown([item({}), item({ kind: 'toll', label: 'Tolls', amountCents: null, certainty: 'UNKNOWN' })]);
    expect(breakdown.totalCents).toBeNull();
    expect(breakdown.knownSubtotalCents).toBe(500);
    expect(breakdown.unknownRequired).toEqual(['Tolls']);
  });

  it('lets optional unknowns pass without hiding the total', () => {
    const breakdown = buildBreakdown([item({}), item({ kind: 'vehicle_running', label: 'Wear', amountCents: null, certainty: 'UNKNOWN', optional: true })]);
    expect(breakdown.totalCents).toBe(500);
  });

  it('rejects inconsistent items', () => {
    expect(() => buildBreakdown([item({ amountCents: null })])).toThrow();
    expect(() => buildBreakdown([item({ amountCents: 1.5 })])).toThrow();
  });

  it('projects commute costs over a year (master-prompt example: $33.70/day x 220 days)', () => {
    const oneWay = buildBreakdown([item({ amountCents: 1685 })]);
    const costs = commuteCosts(oneWay, oneWay);
    expect(costs.dailyCents).toBe(3370);
    expect(costs.annualCents).toBe(741_400); // $7,414
    expect(costs.weeklyCents).toBe(16_850);
  });

  it('prices driving fuel', () => expect(drivingFuelCents(30, 8, 189.9)).toBe(456));
});
