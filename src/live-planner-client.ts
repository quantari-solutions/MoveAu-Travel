import type { LocationUse, Reply } from './engine.ts';
import { record, type Preferences } from './model.ts';

type PlannerFetch = (url: string, options: {
  method: 'POST'; headers: Record<string, string>; body: string; credentials: 'omit'; redirect: 'error'; signal: AbortSignal;
}) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

export class LivePlannerError extends Error {}

export function livePlannerEndpoint(origin?: string) {
  if (!origin?.trim()) return null;
  try {
    const url = new URL(origin.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return new URL('/api/agent', url).href;
  } catch { return null; }
}

export async function requestLivePlan(endpoint: string, turns: string[], preferences: Preferences,
  location: LocationUse | null, request: PlannerFetch, controller: AbortController): Promise<Reply> {
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await request(endpoint, {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, credentials: 'omit', redirect: 'error',
      signal: controller.signal,
      body: JSON.stringify({ environment: 'live', turns, preferences, ...(location ? { location, locationConsent: true } : {}) }),
    });
    if (response.status === 429) throw new LivePlannerError('The live server is busy. Try again in a minute.');
    if (!response.ok) throw new LivePlannerError('The live server could not accept the request.');
    const reply = record(await response.json());
    if (reply.environment !== 'live' || typeof reply.summary !== 'string' || typeof reply.now !== 'number'
        || !(reply.question === null || typeof reply.question === 'string') || !Array.isArray(reply.options)
        || !Array.isArray(reply.items) || !Array.isArray(reply.notes) || !Array.isArray(reply.sources)) {
      throw new LivePlannerError('The server did not return a MoveAU live result.');
    }
    return reply as unknown as Reply;
  } finally {
    clearTimeout(timeout);
  }
}
