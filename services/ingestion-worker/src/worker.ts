import type { AppConfig } from '@moveau/configuration';
import { planPolling, type FeedPollSpec, type PollingPlan } from '@moveau/cost-engine';
import type { DataStore, StoredHealth } from '@moveau/database';
import type { TrafficIncident } from '@moveau/shared-types';
import { createAdapters, type AdapterContext, type FetchResult, type HazardsFetchResult, type ProviderAdapter } from '@moveau/provider-adapters';

export type JobCapability = 'parking' | 'incidents' | 'flow' | 'fuel' | 'transport';

export interface Job {
  id: string;
  adapter: ProviderAdapter;
  capability: JobCapability;
  intervalSeconds: number;
}

interface FeedSettings extends Omit<FeedPollSpec, 'id'> {
  /** Quota group: feeds in one group share one provider key. */
  group: string;
}

/**
 * Polling wishes per provider feed. The planner stretches these to fit each
 * provider's quota. Values follow the provider documentation where published
 * (TfNSW Car Park data changes roughly every minute; FuelCheck allows 2,500
 * calls a month on the free tier).
 */
const FEEDS: Record<string, Partial<Record<JobCapability, FeedSettings>>> = {
  'moveau-demo': {
    transport: { group: 'demo', priority: 1, desiredIntervalSeconds: 15, minIntervalSeconds: 5, maxIntervalSeconds: 60, activeHoursPerDay: 24 },
    parking: { group: 'demo', priority: 1, desiredIntervalSeconds: 30, minIntervalSeconds: 10, maxIntervalSeconds: 300, activeHoursPerDay: 24 },
    incidents: { group: 'demo', priority: 2, desiredIntervalSeconds: 60, minIntervalSeconds: 30, maxIntervalSeconds: 600, activeHoursPerDay: 24 },
    flow: { group: 'demo', priority: 2, desiredIntervalSeconds: 60, minIntervalSeconds: 30, maxIntervalSeconds: 600, activeHoursPerDay: 24 },
    fuel: { group: 'demo', priority: 3, desiredIntervalSeconds: 300, minIntervalSeconds: 60, maxIntervalSeconds: 3600, activeHoursPerDay: 24 },
  },
  'tfnsw-carpark': {
    parking: { group: 'tfnsw', priority: 2, desiredIntervalSeconds: 120, minIntervalSeconds: 60, maxIntervalSeconds: 900, activeHoursPerDay: 20, requestsPerPoll: 12 },
  },
  'tfnsw-hazards': {
    incidents: { group: 'tfnsw', priority: 1, desiredIntervalSeconds: 120, minIntervalSeconds: 60, maxIntervalSeconds: 600, activeHoursPerDay: 24, requestsPerPoll: 5 },
  },
  'tfnsw-vehicle-positions': {
    transport: { group: 'tfnsw', priority: 1, desiredIntervalSeconds: 15, minIntervalSeconds: 10, maxIntervalSeconds: 120, activeHoursPerDay: 20, requestsPerPoll: 2 },
  },
  // Buses, ferries and light rail: 7 feeds every 30 s is about 16,800 requests over a 20-hour day.
  'tfnsw-vehicle-positions-sydney': {
    transport: { group: 'tfnsw', priority: 2, desiredIntervalSeconds: 30, minIntervalSeconds: 20, maxIntervalSeconds: 300, activeHoursPerDay: 20, requestsPerPoll: 7 },
  },
  // NSW TrainLink and 13 regional bus feeds: 14 feeds every 3 min is about 5,600 requests over 20 hours.
  'tfnsw-vehicle-positions-regional': {
    transport: { group: 'tfnsw', priority: 3, desiredIntervalSeconds: 180, minIntervalSeconds: 60, maxIntervalSeconds: 1800, activeHoursPerDay: 20, requestsPerPoll: 14 },
  },
  'nsw-fuelcheck': {
    fuel: { group: 'fuelcheck', priority: 2, desiredIntervalSeconds: 1800, minIntervalSeconds: 900, maxIntervalSeconds: 7200, activeHoursPerDay: 24 },
  },
  'melbourne-parking-sensors': {
    parking: { group: 'melbourne', priority: 2, desiredIntervalSeconds: 300, minIntervalSeconds: 120, maxIntervalSeconds: 1800, activeHoursPerDay: 24 },
  },
};

/** Pricing-register SKU each provider's requests are metered against. */
export const USAGE_SKU: Record<string, string> = {
  'tfnsw-carpark': 'tfnsw-open-data',
  'tfnsw-hazards': 'tfnsw-open-data',
  'tfnsw-vehicle-positions': 'tfnsw-open-data',
  'tfnsw-vehicle-positions-sydney': 'tfnsw-open-data',
  'tfnsw-vehicle-positions-regional': 'tfnsw-open-data',
  'nsw-fuelcheck': 'nsw-fuelcheck-free',
  'melbourne-parking-sensors': 'melbourne-parking-sensors',
};

const CAPABILITY_METHOD: Record<JobCapability, keyof ProviderAdapter> = {
  parking: 'fetchParking',
  incidents: 'fetchIncidents',
  flow: 'fetchTrafficFlow',
  fuel: 'fetchFuel',
  transport: 'fetchTransport',
};

function feedSettings(job: Job): FeedSettings | undefined {
  return FEEDS[job.adapter.descriptor.id]?.[job.capability];
}

export interface JobPlan {
  jobs: Job[];
  plans: Record<string, PollingPlan>;
  skipped: Array<{ providerId: string; reason: string }>;
}

/** Jobs for every adapter that is configured to run, with quota-fitted intervals. */
export function planJobs(adapters: ProviderAdapter[], config: AppConfig): JobPlan {
  const candidates: Array<{ adapter: ProviderAdapter; capability: JobCapability; settings: FeedSettings }> = [];
  const skipped: JobPlan['skipped'] = [];
  for (const adapter of adapters) {
    const { status, reason } = adapter.configuredStatus(config);
    if (status !== 'CONNECTED' && status !== 'DEMO') {
      skipped.push({ providerId: adapter.descriptor.id, reason });
      continue;
    }
    for (const [capability, method] of Object.entries(CAPABILITY_METHOD) as Array<[JobCapability, keyof ProviderAdapter]>) {
      if (typeof adapter[method] !== 'function') continue;
      const settings = FEEDS[adapter.descriptor.id]?.[capability];
      if (settings) candidates.push({ adapter, capability, settings });
      else skipped.push({ providerId: adapter.descriptor.id, reason: `${capability} has no polling settings in the worker; not scheduled.` });
    }
  }

  const quotas: Record<string, { limit: number; period: 'day' | 'month' } | null> = {
    tfnsw: { limit: config.TFNSW_DAILY_REQUEST_LIMIT, period: 'day' },
    fuelcheck: { limit: config.NSW_FUELCHECK_MONTHLY_REQUEST_LIMIT, period: 'month' },
  };
  const plans: Record<string, PollingPlan> = {};
  const intervals = new Map<string, number | null>();
  for (const group of new Set(candidates.map((candidate) => candidate.settings.group))) {
    const members = candidates.filter((candidate) => candidate.settings.group === group);
    const specs = members.map(({ adapter, capability, settings }) => ({ ...settings, id: `${adapter.descriptor.id}:${capability}` }));
    const quota = quotas[group];
    if (!quota) {
      for (const spec of specs) intervals.set(spec.id, Math.max(spec.desiredIntervalSeconds, spec.minIntervalSeconds));
      continue;
    }
    // The local caps already hold back 20%; plan within them with no further reserve.
    const plan = planPolling(specs, { ...quota, reserveFraction: 0 });
    plans[group] = plan;
    for (const feed of plan.feeds) intervals.set(feed.id, feed.intervalSeconds);
  }

  const jobs: Job[] = [];
  for (const { adapter, capability } of candidates) {
    const id = `${adapter.descriptor.id}:${capability}`;
    const interval = intervals.get(id) ?? null;
    if (interval === null) skipped.push({ providerId: adapter.descriptor.id, reason: `${capability} dropped: does not fit the provider quota.` });
    else jobs.push({ id, adapter, capability, intervalSeconds: interval });
  }
  return { jobs, plans, skipped };
}

export interface WorkerOptions {
  store: DataStore;
  config: AppConfig;
  adapters?: ProviderAdapter[];
  now?: () => number;
  fetch?: typeof fetch;
  log?: (event: Record<string, unknown>) => void;
}

export interface JobOutcome {
  jobId: string;
  ok: boolean;
  records: number;
  rejected: number;
  error: string | null;
  retryAfterMs: number | null;
}

const utcDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** What a Refresh tap did for one feed. */
export interface FeedRefresh {
  jobId: string;
  capability: JobCapability;
  /**
   * updated: fetched from the provider now. recent: fetched within the
   * provider's shortest allowed gap, so what is stored is already current.
   * busy: a fetch was already under way and this one waited for it. quota:
   * skipped to stay inside the provider's request allowance. failed: the
   * provider did not answer properly.
   */
  status: 'updated' | 'recent' | 'busy' | 'quota' | 'failed';
  /** When the feed was last fetched successfully, if known. */
  fetchedAt: string | null;
}

/** A provider request that has not answered in this long is given up on, so one stuck feed never holds up the rest. */
export const PROVIDER_TIMEOUT_MS = 30_000;

/** Share of a provider allowance a Refresh tap may use; the rest stays for the regular polling. */
const REFRESH_QUOTA_SHARE = 0.9;

/**
 * Polls providers, normalises through the adapters and writes to the store.
 * Every outbound HTTP request is metered in `api_usage` so the cost dashboard
 * reflects real calls, not plans.
 */
export class IngestionWorker {
  readonly plan: JobPlan;
  private readonly store: DataStore;
  private readonly config: AppConfig;
  private readonly now: () => number;
  private readonly fetcher: typeof fetch;
  private readonly log: (event: Record<string, unknown>) => void;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly health = new Map<string, StoredHealth>();
  /** When each job last started a fetch and last fetched successfully. */
  private readonly lastStarted = new Map<string, number>();
  private readonly lastFetched = new Map<string, number>();
  /** When each kind of data was last asked for by the app; polling pauses for a kind nobody has asked for lately. */
  private readonly demand = new Map<JobCapability, number>();
  /** A fetch under way for each job, so a Refresh tap can wait for it rather than start a second. */
  private readonly inFlight = new Map<string, Promise<JobOutcome>>();
  private stopped = true;

  constructor(options: WorkerOptions) {
    this.store = options.store;
    this.config = options.config;
    this.now = options.now ?? Date.now;
    this.fetcher = options.fetch ?? fetch;
    this.log = options.log ?? (() => {});
    this.plan = planJobs(options.adapters ?? createAdapters(), options.config);
  }

  /** Wraps fetch so each request is counted against the provider's SKU. */
  private meteredFetch(providerId: string): typeof fetch {
    const sku = USAGE_SKU[providerId];
    if (!sku) return ((input: string | URL | Request, init?: RequestInit) => this.fetcher(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(PROVIDER_TIMEOUT_MS) })) as typeof fetch;
    const metered = async (input: string | URL | Request, init?: RequestInit) => {
      try {
        const response = await this.fetcher(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
        await this.store.recordUsage(providerId, sku, utcDate(this.now()), response.ok);
        return response;
      } catch (error) {
        await this.store.recordUsage(providerId, sku, utcDate(this.now()), false);
        throw error;
      }
    };
    return metered as typeof fetch;
  }

  async runJob(job: Job): Promise<JobOutcome> {
    const existing = this.inFlight.get(job.id);
    if (existing) return existing;
    const promise = this.fetchJob(job).finally(() => this.inFlight.delete(job.id));
    this.inFlight.set(job.id, promise);
    return promise;
  }

  private async fetchJob(job: Job): Promise<JobOutcome> {
    const providerId = job.adapter.descriptor.id;
    const startedAt = this.now();
    this.lastStarted.set(job.id, startedAt);
    const context: AdapterContext = { config: this.config, now: this.now, fetch: this.meteredFetch(providerId) };
    let result: FetchResult<unknown>;
    let records = 0;
    try {
      switch (job.capability) {
        case 'parking': {
          const fetched = await job.adapter.fetchParking!(context);
          if (fetched.ok) {
            await this.store.saveParking(fetched.data.facilities, fetched.data.occupancy);
            records = fetched.data.occupancy.length;
          }
          result = fetched;
          break;
        }
        case 'incidents': {
          const fetched: HazardsFetchResult = await job.adapter.fetchIncidents!(context);
          if (fetched.ok) {
            await this.store.saveIncidents(providerId, [...fetched.data, ...(await this.stillOpen(providerId, fetched.unfetchedIdPrefixes ?? []))]);
            records = fetched.data.length;
          }
          result = fetched;
          break;
        }
        case 'flow': {
          const fetched = await job.adapter.fetchTrafficFlow!(context);
          if (fetched.ok) {
            await this.store.saveSegments(providerId, fetched.data);
            records = fetched.data.length;
          }
          result = fetched;
          break;
        }
        case 'fuel': {
          const fetched = await job.adapter.fetchFuel!(context);
          if (fetched.ok) {
            await this.store.saveFuel(fetched.data.stations, fetched.data.prices);
            records = fetched.data.prices.length;
          }
          result = fetched;
          break;
        }
        case 'transport': {
          const fetched = await job.adapter.fetchTransport!(context);
          if (fetched.ok) {
            await this.store.saveVehicles(providerId, fetched.data.vehicles);
            if (fetched.data.alerts.length > 0 || providerId === 'moveau-demo') await this.store.saveAlerts(providerId, fetched.data.alerts);
            records = fetched.data.vehicles.length;
          }
          result = fetched;
          break;
        }
      }
    } catch (error) {
      // Adapter bugs and storage failures: recorded, never thrown into the scheduler.
      result = { ok: false, error: `Ingestion failed: ${(error as Error).message}`.slice(0, 300), fetchedAt: this.now(), retryAfterMs: null };
    }

    const finishedAt = this.now();
    if (result.ok) this.lastFetched.set(job.id, finishedAt);
    const rejected = result.ok ? result.rejected : 0;
    const outcome: JobOutcome = { jobId: job.id, ok: result.ok, records, rejected, error: result.ok ? null : result.error, retryAfterMs: result.ok ? null : result.retryAfterMs };
    await this.store.recordRun({
      providerId, capability: job.capability, startedAt: new Date(startedAt).toISOString(), finishedAt: new Date(finishedAt).toISOString(),
      ok: result.ok, recordsIn: records, recordsRejected: rejected, error: outcome.error, notes: result.ok ? result.notes.slice(0, 10) : [],
    });
    if (rejected > 0) {
      await this.store.recordQualityIssue({
        providerId, entity: job.capability, entityId: null, rule: 'REJECTED_RECORDS',
        detail: `${rejected} record(s) failed validation and were not stored.`, quarantined: true, detectedAt: new Date(finishedAt).toISOString(),
      });
    }
    const previous = this.health.get(providerId) ?? { providerId, status: 'DISABLED', lastSuccessAt: null, lastErrorAt: null, lastError: null };
    const health: StoredHealth = result.ok
      ? { ...previous, status: providerId === 'moveau-demo' ? 'DEMO' : 'CONNECTED', lastSuccessAt: new Date(finishedAt).toISOString() }
      : { ...previous, status: 'ERROR', lastErrorAt: new Date(finishedAt).toISOString(), lastError: outcome.error };
    this.health.set(providerId, health);
    await this.store.saveHealth(health);
    // Notes go to the log too (the first few): they explain rejected records, such as a provider's changed field names.
    this.log({ event: 'ingestion', ...outcome, notes: result.ok ? result.notes.slice(0, 4) : [], durationMs: finishedAt - startedAt });
    return outcome;
  }

  /**
   * Stored open incidents of the types a fetch could not read. Saved again as
   * they were, so the store does not take their absence to mean they are over.
   */
  private async stillOpen(providerId: string, idPrefixes: string[]): Promise<TrafficIncident[]> {
    if (idPrefixes.length === 0) return [];
    const stored = await this.store.incidents({ bbox: null, limit: 100_000 });
    return stored.filter((incident) => incident.sources.some((source) => source.providerId === providerId) && idPrefixes.some((prefix) => incident.id.startsWith(prefix)));
  }

  /** Runs every job once, in order. Used at start-up and in tests. */
  async runAllOnce(): Promise<JobOutcome[]> {
    const outcomes: JobOutcome[] = [];
    for (const job of this.plan.jobs) outcomes.push(await this.runJob(job));
    return outcomes;
  }

  /**
   * Refresh: fetches every feed from its provider now, so a tap shows the
   * latest car park counts, fuel prices, incidents and vehicles rather than
   * what the last scheduled poll stored. A feed fetched within its provider's
   * shortest allowed gap is not asked again (what is stored is already that
   * fresh), and a feed whose allowance is nearly used is skipped, so taps can
   * never run a key over its limit. Each feed fetched here starts its regular
   * interval again from now.
   */
  async refreshNow(capabilities?: JobCapability[], minGap: 'shortest' | 'interval' = 'shortest'): Promise<FeedRefresh[]> {
    for (const capability of capabilities ?? (['parking', 'incidents', 'flow', 'fuel', 'transport'] as const)) this.demand.set(capability, this.now());
    const jobs = this.plan.jobs.filter((job) => !capabilities || capabilities.includes(job.capability));
    const usage = await this.allowanceLeft().catch(() => null);
    return Promise.all(
      jobs.map(async (job): Promise<FeedRefresh> => {
        const fetchedAt = () => {
          const at = this.lastFetched.get(job.id);
          return at === undefined ? null : new Date(at).toISOString();
        };
        const done = (status: FeedRefresh['status']): FeedRefresh => ({ jobId: job.id, capability: job.capability, status, fetchedAt: fetchedAt() });
        const running = this.inFlight.get(job.id);
        if (running) {
          const outcome = await running.catch(() => null);
          return done(outcome?.ok ? 'busy' : 'failed');
        }
        const settings = feedSettings(job);
        const gapMs = (minGap === 'interval' ? job.intervalSeconds : (settings?.minIntervalSeconds ?? job.intervalSeconds)) * 1000;
        const started = this.lastStarted.get(job.id);
        if (started !== undefined && this.now() - started < gapMs) return done('recent');
        const group = settings?.group;
        if (group && usage) {
          const left = usage.get(group);
          if (left !== undefined && left < (settings?.requestsPerPoll ?? 1)) return done('quota');
        }
        const outcome = await this.runJob(job);
        if (usage && group && usage.has(group)) usage.set(group, usage.get(group)! - (settings?.requestsPerPoll ?? 1));
        this.restart(job, outcome);
        return done(outcome.ok ? 'updated' : 'failed');
      }),
    );
  }

  /**
   * The app asked for these kinds of data. Polling for them carries on (or
   * starts again after a pause), and a feed last fetched more than one regular
   * interval ago is fetched now, without waiting for it.
   */
  noteDemand(capabilities: JobCapability[]): void {
    const now = this.now();
    const woken = capabilities.filter((capability) => !this.wanted(capability, now));
    for (const capability of capabilities) this.demand.set(capability, now);
    if (woken.length && !this.stopped) void this.refreshNow(woken, 'interval').catch(() => undefined);
  }

  /** Whether the app has asked for this kind of data lately; always true when pausing is off. */
  private wanted(capability: JobCapability, now = this.now()): boolean {
    const idleMs = this.config.WORKER_IDLE_AFTER_SECONDS * 1000;
    if (idleMs <= 0) return true;
    const last = this.demand.get(capability);
    return last !== undefined && now - last < idleMs;
  }

  /** Requests each quota group may still spend on Refresh: today for Transport for NSW, this month for FuelCheck. */
  private async allowanceLeft(): Promise<Map<string, number>> {
    const now = this.now();
    const today = utcDate(now);
    const monthStart = `${today.slice(0, 8)}01`;
    const rows = await this.store.usageSince(monthStart);
    const limits: Record<string, { limit: number; since: string }> = {
      tfnsw: { limit: this.config.TFNSW_DAILY_REQUEST_LIMIT, since: today },
      fuelcheck: { limit: this.config.NSW_FUELCHECK_MONTHLY_REQUEST_LIMIT, since: monthStart },
    };
    const left = new Map<string, number>();
    for (const [group, { limit, since }] of Object.entries(limits)) {
      const providers = new Set(Object.entries(FEEDS).filter(([, feeds]) => Object.values(feeds).some((feed) => feed?.group === group)).map(([id]) => id));
      const used = rows.filter((row) => providers.has(row.providerId) && row.date >= since).reduce((sum, row) => sum + row.requests, 0);
      left.set(group, Math.floor(limit * REFRESH_QUOTA_SHARE) - used);
    }
    return left;
  }

  /** After a Refresh fetch, the next scheduled poll waits a full interval from now. */
  private restart(job: Job, outcome: JobOutcome): void {
    if (this.stopped) return;
    const timer = this.timers.get(job.id);
    if (timer) clearTimeout(timer);
    let next = job.intervalSeconds * 1000;
    if (outcome.retryAfterMs !== null) next = Math.max(next, outcome.retryAfterMs);
    this.schedule(job, next);
  }

  /** Starts polling. After `runAllOnce`, pass `afterFirstRun` so each feed waits a full interval rather than being fetched twice. */
  start(afterFirstRun = false): void {
    if (!this.stopped) return;
    this.stopped = false;
    for (const job of this.plan.jobs) this.schedule(job, afterFirstRun ? job.intervalSeconds * 1000 : 0);
    this.log({ event: 'worker_started', jobs: this.plan.jobs.map((job) => ({ id: job.id, intervalSeconds: job.intervalSeconds })), skipped: this.plan.skipped });
  }

  private schedule(job: Job, delayMs: number): void {
    if (this.stopped) return;
    const timer = setTimeout(async () => {
      if (this.stopped) return;
      let next = job.intervalSeconds * 1000;
      // Nobody has asked for this lately: no download now; the next request for it starts polling again.
      if (!this.wanted(job.capability)) {
        if (this.timers.get(job.id) === timer) this.schedule(job, next);
        return;
      }
      try {
        const outcome = await this.runJob(job);
        if (outcome.retryAfterMs !== null) next = Math.max(next, outcome.retryAfterMs);
      } catch (error) {
        this.log({ event: 'ingestion_error', jobId: job.id, error: (error as Error).message });
      } finally {
        // A Refresh fetch meanwhile has set the next poll itself.
        if (this.timers.get(job.id) === timer) this.schedule(job, next);
      }
    }, delayMs);
    timer.unref?.();
    this.timers.set(job.id, timer);
  }

  stop(): void {
    this.stopped = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}
