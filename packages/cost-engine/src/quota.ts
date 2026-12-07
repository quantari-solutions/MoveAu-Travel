/**
 * Quota-aware polling plan. Several feeds often share one provider key (every
 * TfNSW endpoint shares the Bronze quota of 60,000/day). Polling ten feeds every
 * 10 seconds needs 86,400 requests a day, which does not fit. This planner
 * stretches intervals, lowest priority first, until the plan fits the quota
 * minus a reserve for retries and on-demand requests.
 */

export interface FeedPollSpec {
  id: string;
  /** 1 = most important (vehicle positions at peak), 3 = least. */
  priority: 1 | 2 | 3;
  /** Interval we would like. */
  desiredIntervalSeconds: number;
  /** Never poll faster than the provider refreshes. */
  minIntervalSeconds: number;
  /** Beyond this the data is too old to be useful; the feed is then dropped. */
  maxIntervalSeconds: number;
  /** Hours per day the feed is polled (e.g. 20 for transport, 24 for incidents). */
  activeHoursPerDay: number;
  /** HTTP requests one poll makes (the Car Park API needs one per facility). Default 1. */
  requestsPerPoll?: number;
}

export interface QuotaSpec {
  limit: number;
  period: 'day' | 'month';
  /** Share kept back for retries and user-triggered requests. Default 0.2. */
  reserveFraction?: number;
}

export interface PlannedFeed {
  id: string;
  intervalSeconds: number | null;
  requestsPerDay: number;
  status: 'AS_DESIRED' | 'STRETCHED' | 'DROPPED';
}

export interface PollingPlan {
  dailyBudget: number;
  plannedRequestsPerDay: number;
  feeds: PlannedFeed[];
  fits: boolean;
}

export function requestsPerDay(intervalSeconds: number, activeHoursPerDay: number, requestsPerPoll = 1): number {
  if (intervalSeconds <= 0) throw new Error('Interval must be positive.');
  if (!Number.isInteger(requestsPerPoll) || requestsPerPoll < 1) throw new Error('requestsPerPoll must be a positive integer.');
  return Math.ceil((activeHoursPerDay * 3600) / intervalSeconds) * requestsPerPoll;
}

export function dailyBudget(quota: QuotaSpec, daysInMonth = 31): number {
  const reserve = quota.reserveFraction ?? 0.2;
  if (reserve < 0 || reserve >= 1) throw new Error('reserveFraction must be in [0, 1).');
  const perDay = quota.period === 'day' ? quota.limit : Math.floor(quota.limit / daysInMonth);
  return Math.floor(perDay * (1 - reserve));
}

export function planPolling(feeds: FeedPollSpec[], quota: QuotaSpec): PollingPlan {
  const budget = dailyBudget(quota);
  const state = feeds.map((feed) => ({
    feed,
    interval: Math.max(feed.desiredIntervalSeconds, feed.minIntervalSeconds) as number | null,
  }));
  const total = () => state.reduce((sum, item) => sum + (item.interval === null ? 0 : requestsPerDay(item.interval, item.feed.activeHoursPerDay, item.feed.requestsPerPoll)), 0);

  for (const priority of [3, 2, 1] as const) {
    const group = state.filter((item) => item.feed.priority === priority && item.interval !== null);
    while (total() > budget && group.some((item) => item.interval !== null && item.interval < item.feed.maxIntervalSeconds)) {
      for (const item of group) {
        if (item.interval === null || item.interval >= item.feed.maxIntervalSeconds) continue;
        item.interval = Math.min(item.feed.maxIntervalSeconds, Math.ceil(item.interval * 1.25));
      }
    }
  }
  // Still over budget: drop lowest-priority feeds rather than serve useless data.
  for (const priority of [3, 2, 1] as const) {
    for (const item of state.filter((entry) => entry.feed.priority === priority)) {
      if (total() <= budget) break;
      item.interval = null;
    }
  }

  const planned = state.map(({ feed, interval }) => ({
    id: feed.id,
    intervalSeconds: interval,
    requestsPerDay: interval === null ? 0 : requestsPerDay(interval, feed.activeHoursPerDay, feed.requestsPerPoll),
    status: interval === null ? ('DROPPED' as const) : interval === Math.max(feed.desiredIntervalSeconds, feed.minIntervalSeconds) ? ('AS_DESIRED' as const) : ('STRETCHED' as const),
  }));
  const plannedTotal = planned.reduce((sum, feed) => sum + feed.requestsPerDay, 0);
  return { dailyBudget: budget, plannedRequestsPerDay: plannedTotal, feeds: planned, fits: plannedTotal <= budget };
}

/** In-process counter used by adapters to refuse requests over the local cap. */
export class RequestBudget {
  private windowStart: number;
  private used = 0;

  constructor(
    public readonly limit: number,
    public readonly windowMs: number,
    now = Date.now(),
  ) {
    this.windowStart = now;
  }

  tryConsume(now = Date.now()): boolean {
    if (now - this.windowStart >= this.windowMs) {
      this.windowStart = now;
      this.used = 0;
    }
    if (this.used >= this.limit) return false;
    this.used++;
    return true;
  }

  snapshot(now = Date.now()) {
    const used = now - this.windowStart >= this.windowMs ? 0 : this.used;
    return { limit: this.limit, used, remaining: Math.max(0, this.limit - used), percentUsed: this.limit === 0 ? 100 : Math.round((used / this.limit) * 1000) / 10 };
  }
}
