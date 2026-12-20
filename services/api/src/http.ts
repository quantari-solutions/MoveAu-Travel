import type { AppConfig } from '@moveau/configuration';
import type { DataStore } from '@moveau/database';
import type { ProviderAdapter } from '@moveau/provider-adapters';
import type { ApiResponse, BoundingBox, DataMode } from '@moveau/shared-types';

export interface AppContext {
  config: AppConfig;
  store: DataStore;
  adapters: ProviderAdapter[];
  now: () => number;
  /** Notices about the deployment itself (e.g. in-memory storage). */
  storeNotices: string[];
}

export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const DEMO_NOTICE = 'Demonstration data. Not live. Do not use it for travel decisions.';

/** True when any nested object carries `synthetic: true`. */
export function hasSynthetic(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item) => hasSynthetic(item, depth + 1));
  const record = value as Record<string, unknown>;
  if (record.synthetic === true) return true;
  return Object.values(record).some((item) => hasSynthetic(item, depth + 1));
}

export function envelope<T>(context: AppContext, data: T, notices: string[] = []): ApiResponse<T> {
  const synthetic = hasSynthetic(data);
  let mode: DataMode = context.config.DATA_MODE;
  if (mode === 'live' && synthetic) mode = 'mixed';
  const all = [...(synthetic ? [DEMO_NOTICE] : []), ...context.storeNotices, ...notices];
  return { data, meta: { mode, containsSyntheticData: synthetic, generatedAt: new Date(context.now()).toISOString(), notices: [...new Set(all)] } };
}

// ---------------------------------------------------------------------------
// Shared JSON schemas. Fastify validates and coerces query strings with these.
// Coordinates are limited to Australia and its near waters.
// ---------------------------------------------------------------------------

export const lngSchema = { type: 'number', minimum: 112, maximum: 154.5 } as const;
export const latSchema = { type: 'number', minimum: -44.5, maximum: -9 } as const;
export const bboxSchema = { type: 'string', pattern: '^-?\\d+(\\.\\d+)?(,-?\\d+(\\.\\d+)?){3}$', description: 'west,south,east,north (WGS84)' } as const;
export const errorSchema = {
  type: 'object',
  properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } }, required: ['code', 'message'] } },
} as const;

/** Largest box side, in degrees, a map query may ask for (about 220 km). */
const MAX_BOX_DEGREES = 2;

export function parseBbox(value: string | undefined): BoundingBox | null {
  if (value === undefined) return null;
  const [west, south, east, north] = value.split(',').map(Number) as [number, number, number, number];
  if (!(west < east && south < north)) throw new ApiError(400, 'BAD_BBOX', 'bbox must be west,south,east,north with west < east and south < north.');
  if (east - west > MAX_BOX_DEGREES || north - south > MAX_BOX_DEGREES) throw new ApiError(400, 'BBOX_TOO_LARGE', `bbox sides must be at most ${MAX_BOX_DEGREES} degrees.`);
  if (west < 100 || east > 170 || south < -50 || north > 0) throw new ApiError(400, 'BAD_BBOX', 'bbox must be within Australia.');
  return { west, south, east, north };
}
