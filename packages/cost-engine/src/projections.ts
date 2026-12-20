import Decimal from 'decimal.js';
import { computeBilling, toAud, type BillingResult, type Currency, type FxRate } from './billing';
import { findSchedule } from './register';

/**
 * Usage profiles. These are planning assumptions, not measurements; replace
 * them with pilot analytics. Each value is per session unless noted.
 */
export interface UsageProfile {
  name: 'light' | 'typical' | 'heavy';
  sessionsPerUserPerMonth: number;
  mapTilesPerSession: number;
  /** Share of sessions with the traffic layer switched on. */
  trafficLayerShare: number;
  trafficTilesPerTrafficSession: number;
  searchesPerSession: number;
  geocodesPerSession: number;
  routesPerSession: number;
  apiEgressMbPerSession: number;
  /** Share of users who create an account (Supabase auth MAU). */
  accountShare: number;
  /** Ask MoveAU requests per session that go to Claude (only when it is switched on). */
  assistantQueriesPerSession: number;
}

/** Planning assumptions for one Ask MoveAU request to Claude, from the prompt MoveAU sends. Replace with measured usage. */
export const ASSISTANT_TOKENS_PER_QUERY = { input: 1_500, output: 400 } as const;

export const USAGE_PROFILES: UsageProfile[] = [
  { name: 'light', sessionsPerUserPerMonth: 4, mapTilesPerSession: 25, trafficLayerShare: 0.2, trafficTilesPerTrafficSession: 20, searchesPerSession: 1, geocodesPerSession: 0.2, routesPerSession: 0.3, apiEgressMbPerSession: 0.4, accountShare: 0.2, assistantQueriesPerSession: 0.2 },
  { name: 'typical', sessionsPerUserPerMonth: 12, mapTilesPerSession: 40, trafficLayerShare: 0.4, trafficTilesPerTrafficSession: 30, searchesPerSession: 2, geocodesPerSession: 0.5, routesPerSession: 1, apiEgressMbPerSession: 0.8, accountShare: 0.35, assistantQueriesPerSession: 0.5 },
  { name: 'heavy', sessionsPerUserPerMonth: 40, mapTilesPerSession: 60, trafficLayerShare: 0.7, trafficTilesPerTrafficSession: 40, searchesPerSession: 3, geocodesPerSession: 1, routesPerSession: 2, apiEgressMbPerSession: 1.5, accountShare: 0.5, assistantQueriesPerSession: 1 },
];

export const MAU_LEVELS = [100, 1_000, 10_000, 50_000, 100_000, 1_000_000] as const;

export interface ProjectionLine {
  sku: string;
  vendor: string;
  units: number;
  billing: BillingResult;
  aud: string | null;
}

export interface Projection {
  monthlyActiveUsers: number;
  profile: UsageProfile['name'];
  sessions: number;
  lines: ProjectionLine[];
  /** Sum of known amounts by billing currency. */
  knownByCurrency: Partial<Record<Currency, string>>;
  /** AUD total of known amounts, only when every currency had a dated rate. */
  knownAud: string | null;
  /** SKUs whose cost could not be determined. The real total is higher. */
  unknownSkus: string[];
  assumptions: string[];
}

export function projectMonthlyCost(monthlyActiveUsers: number, profile: UsageProfile, rates: FxRate[] = []): Projection {
  const sessions = monthlyActiveUsers * profile.sessionsPerUserPerMonth;
  const usage: Array<[string, number]> = [
    ['tomtom-vector-tiles', Math.round(sessions * profile.mapTilesPerSession)],
    ['tomtom-traffic-tiles', Math.round(sessions * profile.trafficLayerShare * profile.trafficTilesPerTrafficSession)],
    ['tomtom-places-suggest', Math.round(sessions * profile.searchesPerSession)],
    ['tomtom-geocoding', Math.round(sessions * profile.geocodesPerSession)],
    ['tomtom-routing', Math.round(sessions * profile.routesPerSession)],
    ['supabase-pro', Math.round(monthlyActiveUsers * profile.accountShare)],
    ['supabase-egress', Math.round((sessions * profile.apiEgressMbPerSession) / 1024)],
    ['anthropic-claude-opus-5-5-input', Math.round(sessions * profile.assistantQueriesPerSession * ASSISTANT_TOKENS_PER_QUERY.input)],
    ['anthropic-claude-opus-5-5-output', Math.round(sessions * profile.assistantQueriesPerSession * ASSISTANT_TOKENS_PER_QUERY.output)],
  ];
  const lines = usage.map(([sku, units]) => {
    const schedule = findSchedule(sku);
    const billing = computeBilling(schedule, units);
    return { sku, vendor: schedule.vendor, units, billing, aud: toAud(billing.amount, billing.currency, rates).aud };
  });

  const knownByCurrency: Partial<Record<Currency, Decimal>> = {};
  for (const line of lines) {
    if (line.billing.amount === null) continue;
    knownByCurrency[line.billing.currency] = (knownByCurrency[line.billing.currency] ?? new Decimal(0)).plus(line.billing.amount);
  }
  const currencies = Object.keys(knownByCurrency) as Currency[];
  const audParts = currencies.map((currency) => toAud(knownByCurrency[currency]!.toFixed(2), currency, rates).aud);
  const knownAud = audParts.every((part) => part !== null) ? audParts.reduce((sum, part) => sum.plus(part!), new Decimal(0)).toFixed(2) : null;

  return {
    monthlyActiveUsers,
    profile: profile.name,
    sessions,
    lines,
    knownByCurrency: Object.fromEntries(currencies.map((currency) => [currency, knownByCurrency[currency]!.toFixed(2)])),
    knownAud,
    unknownSkus: lines.filter((line) => line.billing.amount === null).map((line) => line.sku),
    assumptions: [
      `${profile.sessionsPerUserPerMonth} sessions per user per month; ${profile.mapTilesPerSession} map tiles per session.`,
      `Traffic layer on in ${Math.round(profile.trafficLayerShare * 100)}% of sessions at ${profile.trafficTilesPerTrafficSession} tiles each.`,
      `${profile.searchesPerSession} searches, ${profile.geocodesPerSession} geocodes and ${profile.routesPerSession} routes per session.`,
      `${Math.round(profile.accountShare * 100)}% of users sign in (Supabase auth MAU).`,
      `Ask MoveAU with Claude switched on (it is off by default; the built-in parser costs nothing): ${profile.assistantQueriesPerSession} requests per session, about ${ASSISTANT_TOKENS_PER_QUERY.input} input and ${ASSISTANT_TOKENS_PER_QUERY.output} output tokens each on Claude Opus 5.5.`,
      'Government feeds are polled centrally, so their cost does not grow with users.',
      'Excludes hosting compute beyond the Supabase Pro credit, monitoring, push, SMS, domains and tax.',
    ],
  };
}

export function allProjections(rates: FxRate[] = []): Projection[] {
  return MAU_LEVELS.flatMap((mau) => USAGE_PROFILES.map((profile) => projectMonthlyCost(mau, profile, rates)));
}

export function projectionsCsv(projections: Projection[]): string {
  const header = ['monthly_active_users', 'profile', 'sessions', 'sku', 'vendor', 'units', 'status', 'amount', 'currency', 'aud', 'remaining_free_units'];
  const rows = projections.flatMap((projection) =>
    projection.lines.map((line) => [
      projection.monthlyActiveUsers, projection.profile, projection.sessions, line.sku, line.vendor, line.units,
      line.billing.status, line.billing.amount ?? '', line.billing.currency, line.aud ?? '', line.billing.remainingFreeUnits ?? '',
    ]),
  );
  return [header, ...rows].map((row) => row.map((cell) => csvCell(String(cell))).join(',')).join('\n') + '\n';
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}
