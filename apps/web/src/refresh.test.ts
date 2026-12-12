import { describe, expect, it, vi } from 'vitest';

const fix = { lng: 151.0, lat: -33.8, accuracy: 8, heading: null, speed: null, at: 0 };
vi.mock('./location', () => ({ freshFix: vi.fn(async () => fix) }));

const { getRefresh, onRefresh, refreshAll, trackRefresh } = await import('./refresh');

describe('Refresh', () => {
  it('gets a new position, tells every screen, and waits for what they fetch', async () => {
    let finish: () => void = () => undefined;
    const seen: unknown[] = [];
    const stop = onRefresh((position) => {
      seen.push(position);
      void trackRefresh(new Promise<void>((resolve) => (finish = resolve)));
    });
    const running = refreshAll();
    expect(getRefresh().refreshing).toBe(true);
    // A second tap joins the refresh already running.
    expect(refreshAll()).toBe(running);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(seen).toEqual([fix]);
    expect(getRefresh().refreshing).toBe(true);
    finish();
    await running;
    expect(getRefresh()).toMatchObject({ refreshing: false, generation: 1 });
    expect(getRefresh().doneAt).not.toBeNull();
    stop();
  });

  it('does not wait for requests started outside a refresh', async () => {
    const never = new Promise<void>(() => undefined);
    expect(trackRefresh(never)).toBe(never);
    await refreshAll();
    expect(getRefresh()).toMatchObject({ refreshing: false, generation: 2 });
  });
});
