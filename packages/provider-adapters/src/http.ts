/** Bounded HTTP helpers: fixed timeouts, size caps and no redirects to other hosts. */

export class ProviderHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number | null,
    public readonly retryAfterMs: number | null,
  ) {
    super(message);
    this.name = 'ProviderHttpError';
  }
}

const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

export interface RequestOptions {
  headers?: Record<string, string>;
  method?: 'GET' | 'POST';
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
}

async function readBounded(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new ProviderHttpError('Provider response is larger than the limit.', response.status, null);
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new ProviderHttpError('Provider response is larger than the limit.', response.status, null);
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * How long to wait after a 429 that names no Retry-After. Transport for NSW
 * sends one for a burst of calls in the same second (every feed fetched at
 * once when the server wakes), not for a spent quota, so a short wait is right:
 * five minutes left the car park counts out of date exactly when the app was
 * opened.
 */
export const RATE_LIMIT_DEFAULT_MS = 20_000;

function retryAfter(response: Response): number | null {
  if (response.status === 401 || response.status === 403) return 15 * 60_000; // auth, rate or quota: back off hard
  if (response.status === 429) {
    const seconds = Number(response.headers.get('retry-after'));
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : RATE_LIMIT_DEFAULT_MS;
  }
  if (response.status >= 500) return 60_000;
  return null;
}

export async function requestBytes(fetcher: typeof fetch, url: string, options: RequestOptions = {}): Promise<Uint8Array> {
  const response = await fetcher(url, {
    method: options.method ?? 'GET',
    headers: options.headers,
    body: options.body,
    redirect: 'error',
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    // Never echo the provider body: it can contain our key or account details.
    throw new ProviderHttpError(`Provider returned HTTP ${response.status}${response.headers.get('x-error-detail') ? ` (${response.headers.get('x-error-detail')})` : ''}.`, response.status, retryAfter(response));
  }
  return readBounded(response, options.maxBytes ?? DEFAULT_MAX_BYTES);
}

export async function requestJson(fetcher: typeof fetch, url: string, options: RequestOptions = {}): Promise<unknown> {
  const bytes = await requestBytes(fetcher, url, { ...options, headers: { Accept: 'application/json', ...options.headers } });
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new ProviderHttpError('Provider returned invalid JSON.', 200, 60_000);
  }
}

// Small, strict readers for untrusted provider JSON.
export type Obj = Record<string, unknown>;
export const obj = (value: unknown): Obj | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null);
export const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const text = (value: unknown, max = 300): string | null => {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  return clean || null;
};
/** An identifier sent as text or as a whole number (FuelCheck station codes). */
export const idOf = (value: unknown, max = 60): string | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value) : text(value, max);

/**
 * The shape of a record, field names and value types only, never values:
 * "{code: number, location: {latitude: number}}". Used to report records that
 * do not parse, so a provider's changed format shows in the logs without data.
 */
export function shapeOf(value: unknown, depth = 0): string {
  if (Array.isArray(value)) return `[${value.length ? shapeOf(value[0], depth + 1) : ''}]`;
  if (value === null) return 'null';
  if (typeof value !== 'object') return typeof value;
  if (depth > 2) return '{…}';
  const entries = Object.entries(value as Record<string, unknown>).slice(0, 20);
  return `{${entries.map(([key, item]) => `${key.slice(0, 40)}: ${shapeOf(item, depth + 1)}`).join(', ')}}`;
}

/** Integer from a number or a numeric string (TfNSW sends counts as strings). */
export const intOf = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value.trim());
  return null;
};
export const numOf = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
};
/** Australian bounding box with a margin. Rejects swapped or zeroed coordinates. */
export function australianLngLat(lng: number | null, lat: number | null): { lng: number; lat: number } | null {
  if (lng === null || lat === null) return null;
  if (lat < -45 || lat > -9 || lng < 112 || lng > 155) return null;
  return { lng, lat };
}
