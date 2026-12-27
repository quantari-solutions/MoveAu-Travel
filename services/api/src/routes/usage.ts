import type { FastifyInstance } from 'fastify';
import type { UsagePingRow } from '@moveau/database';
import { envelope, type AppContext } from '../http';

/**
 * Anonymous, aggregate usage. The app adds one to a count for a day, a coarse
 * area (an Australian state/territory and a suburb or region), the platform and
 * the app version, so the owner can see where MoveAU is used (the usage
 * dashboard). It is sent only when the traveller has turned on "Share anonymous
 * usage" in Profile. There is no account and no device id; no IP address and no
 * precise location is ever stored or logged. The schema caps every field, and
 * the server keeps only the eight Australian states/territories and a short,
 * plain area name, so nothing larger can ride in on these fields.
 */

const PLATFORMS = ['ios', 'android', 'web'] as const;

const pingSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['platform'],
  properties: {
    platform: { type: 'string', enum: PLATFORMS },
    state: { type: 'string', maxLength: 3 },
    region: { type: 'string', maxLength: 60 },
    version: { type: 'string', maxLength: 20 },
  },
} as const;

interface PingBody {
  platform: (typeof PLATFORMS)[number];
  state?: string;
  region?: string;
  version?: string;
}

const STATES = new Set(['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT']);
/** A short, plain area or version string: letters, numbers, spaces and a few marks only, trimmed and capped. */
const clean = (value: string | undefined, max: number): string => (value ?? '').replace(/[^\p{L}\p{N} ,.'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The fewest counts an area must have before the dashboard names it, so no single person can be singled out. */
export const MIN_AREA = 5;

export interface UsageDemographics {
  total: number;
  /** Areas with at least MIN_AREA counts over the range, most first. */
  areas: Array<{ state: string; region: string; count: number }>;
  /** The areas held back for being too small to name, folded into one line. */
  smallAreas: { groups: number; count: number };
  platforms: Array<{ platform: string; count: number }>;
  versions: Array<{ version: string; count: number }>;
  byDay: Array<{ date: string; count: number }>;
}

/** Sums the raw counters into aggregates, holding back any area with fewer than `minArea` counts (k-anonymity). */
export function aggregateDemographics(rows: UsagePingRow[], minArea = MIN_AREA): UsageDemographics {
  const areas = new Map<string, { state: string; region: string; count: number }>();
  const platforms = new Map<string, number>();
  const versions = new Map<string, number>();
  const days = new Map<string, number>();
  let total = 0;
  for (const row of rows) {
    total += row.count;
    const areaKey = `${row.state}|${row.region}`;
    const area = areas.get(areaKey) ?? { state: row.state, region: row.region, count: 0 };
    area.count += row.count;
    areas.set(areaKey, area);
    if (row.platform) platforms.set(row.platform, (platforms.get(row.platform) ?? 0) + row.count);
    if (row.version) versions.set(row.version, (versions.get(row.version) ?? 0) + row.count);
    days.set(row.date, (days.get(row.date) ?? 0) + row.count);
  }
  const named: Array<{ state: string; region: string; count: number }> = [];
  const small = { groups: 0, count: 0 };
  for (const area of areas.values()) {
    if (area.count >= minArea) named.push(area);
    else {
      small.groups += 1;
      small.count += area.count;
    }
  }
  named.sort((a, b) => b.count - a.count || a.region.localeCompare(b.region));
  return {
    total,
    areas: named,
    smallAreas: small,
    platforms: [...platforms].map(([platform, count]) => ({ platform, count })).sort((a, b) => b.count - a.count),
    versions: [...versions].map(([version, count]) => ({ version, count })).sort((a, b) => b.version.localeCompare(a.version)),
    byDay: [...days].map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export function usageRoutes(app: FastifyInstance, context: AppContext): void {
  app.post<{ Body: PingBody }>(
    '/usage/ping',
    { schema: { tags: ['usage'], summary: 'Add one to the anonymous, aggregate usage count for a coarse area (opt-in)', body: pingSchema } },
    async (request) => {
      const body = request.body;
      const state = STATES.has((body.state ?? '').toUpperCase()) ? (body.state ?? '').toUpperCase() : '';
      const date = new Date(context.now()).toISOString().slice(0, 10);
      // Counts only: never the position, never an id, never the IP address. Any failure is swallowed so a ping never breaks the app.
      await context.store.recordUsagePing({ date, state, region: clean(body.region, 60), platform: body.platform, version: clean(body.version, 20) }).catch(() => undefined);
      return envelope(context, { recorded: true });
    },
  );
}
