import { describe, expect, it } from 'vitest';
import { roadTime, type LiveTripDeps } from '../src/live-trips';

describe('road times for a trip briefing', () => {
  it('asks Google once for the same road time wanted several times at once', async () => {
    let calls = 0;
    const route = { mode: 'drive' as const, distanceMetres: 79_000, durationSeconds: 3_900, geometry: [] as Array<[number, number]>, steps: [] };
    const deps: LiveTripDeps = {
      fetch: (() => Promise.reject(new Error('no network'))) as unknown as typeof fetch,
      tfnsw: null,
      valhallaUrl: null,
      google: { routes: async () => { calls += 1; return [route]; } },
      log: () => undefined,
    };
    const from = { lng: 150.8123, lat: -33.6511 };
    const to = { lng: 150.9811, lat: -34.1702 };
    const answers = await Promise.all([roadTime(deps, from, to, 'drive'), roadTime(deps, from, to, 'drive'), roadTime(deps, from, to, 'drive')]);
    expect(calls).toBe(1);
    expect(answers.every((answer) => answer?.minutes === 65 && answer.km === 79)).toBe(true);
    // A different trip is its own ask.
    await roadTime(deps, from, { lng: 150.9, lat: -34.4 }, 'drive');
    expect(calls).toBe(2);
  });
});
