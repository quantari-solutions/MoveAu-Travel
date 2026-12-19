import { describe, expect, it, vi } from 'vitest';

const fix = { lng: 151.0, lat: -33.8, accuracy: 8, heading: null, speed: null, at: 0 };
vi.mock('./location', () => ({ freshFix: vi.fn(async () => fix) }));

const { beforeRefresh, getRefresh, onRefresh, refreshAll, trackRefresh } = await import('./refresh');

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

  it("has the server fetch its live feeds before the screens load, and goes on if that fails", async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    beforeRefresh(() => new Promise<void>((resolve) => (release = () => (order.push('server'), resolve()))));
    const stop = onRefresh(() => void order.push('screens'));
    const running = refreshAll();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(order).toEqual([]);
    release();
    await running;
    expect(order).toEqual(['server', 'screens']);
    beforeRefresh(() => Promise.reject(new Error('offline')));
    await refreshAll();
    expect(order).toEqual(['server', 'screens', 'screens']);
    beforeRefresh(null);
    stop();
  });
});
