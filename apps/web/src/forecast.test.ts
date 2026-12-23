import { describe, expect, it } from 'vitest';
import { costPerKm, forecastWeek, hourWords, leaveInsight, quantile } from './forecast';
import { weekStart, type LoggedTrip } from './tripLog';

const DAY = 86_400_000;
// Wednesday 23 December 2026, 3 pm.
const now = new Date(2026, 11, 23, 15, 0).getTime();
const monday = weekStart(now);
/** A trip `weeksBack` weeks ago on weekday `day` (0 Monday) at `hour`, lasting `minutes`. */
const trip = (weeksBack: number, day: number, hour: number, minutes: number, extra: Partial<LoggedTrip> = {}): LoggedTrip => {
  const startedAt = monday - weeksBack * 7 * DAY + day * DAY + hour * 3_600_000;
  return { startedAt, endedAt: startedAt + minutes * 60_000, mode: 'drive', metres: minutes * 500, plannedSeconds: null, trafficDelaySeconds: null, fuelCents: null, arrived: true, ...extra };
};

describe('quantile', () => {
  it('finds the middle and the quarters, between neighbours when needed', () => {
    expect(quantile([10, 30, 20], 0.5)).toBe(20);
    expect(quantile([10, 20], 0.5)).toBe(15);
    expect(quantile([0, 10, 20, 30, 40], 0.25)).toBe(10);
    expect(quantile([], 0.5)).toBe(0);
  });
});

describe('the week ahead', () => {
  it('waits for two whole weeks of history', () => {
    expect(forecastWeek([], now)).toEqual({ ready: false, weeks: 0, needed: 2 });
    expect(forecastWeek([trip(1, 0, 8, 30)], now)).toEqual({ ready: false, weeks: 1, needed: 1 });
    expect(forecastWeek([trip(0, 0, 8, 30)], now).ready).toBe(false);
  });
  it('adds the usual rest of the week to what has happened', () => {
    // Three past weeks: 30 minutes every Monday, 60 every Friday. This week: Monday's 30 done.
    const log = [1, 2, 3].flatMap((week) => [trip(week, 0, 8, 30), trip(week, 4, 8, 60)]).concat(trip(0, 0, 8, 30));
    const forecast = forecastWeek(log, now);
    if (!forecast.ready) throw new Error('not ready');
    expect(forecast.weeks).toBe(3);
    expect(forecast.seconds).toEqual({ soFar: 1800, likely: 5400, low: 5400, high: 5400 });
    expect(forecast.days.map((day) => day.when)).toEqual(['past', 'past', 'today', 'ahead', 'ahead', 'ahead', 'ahead']);
    expect(forecast.days[4]!.expectedSeconds).toBe(3600);
    expect(forecast.busiest).toEqual({ start: forecast.days[4]!.start, seconds: 3600 });
    expect(forecast.cents).toBeNull();
    expect(forecast.usualWeek).toEqual({ seconds: 5400, cents: null });
  });
  it('does not count a day twice once it has passed its usual total, nor weeks before the first trip', () => {
    // Usually 20 minutes on a Wednesday; today already has 45.
    const log = [trip(1, 2, 8, 20), trip(2, 2, 8, 20), trip(0, 2, 9, 45)];
    const forecast = forecastWeek(log, now);
    if (!forecast.ready) throw new Error('not ready');
    expect(forecast.weeks).toBe(2);
    expect(forecast.seconds.likely).toBe(2700);
    expect(forecast.days[2]!.expectedSeconds).toBe(0);
    expect(forecast.busiest).toBeNull();
  });
  it('gives a range when the weeks differ, and money when costs were known', () => {
    const log = [trip(1, 4, 8, 20, { fuelCents: 400, tollCents: 0 }), trip(2, 4, 8, 40, { fuelCents: 800, tollCents: 0 }), trip(3, 4, 8, 60, { fuelCents: 1200, tollCents: 0 })];
    const forecast = forecastWeek(log, now);
    if (!forecast.ready) throw new Error('not ready');
    expect(forecast.seconds).toEqual({ soFar: 0, likely: 2400, low: 1800, high: 3000 });
    expect(forecast.cents).toEqual({ soFar: 0, likely: 800, low: 600, high: 1000 });
    expect(forecast.usualWeek.cents).toBe(800);
  });
});

describe('the hour to leave', () => {
  it('names a nearby hour whose drives lost less', () => {
    const log = [1, 2, 3, 4].map((week) => trip(week, 1, 8, 40, { trafficDelaySeconds: 720 })).concat([1, 2, 3].map((week) => trip(week, 3, 7, 30, { trafficDelaySeconds: 240 })));
    expect(leaveInsight(log, now)).toEqual({ usualHour: 8, usualDelaySeconds: 720, usualDrives: 4, betterHour: 7, betterDelaySeconds: 240, betterDrives: 3 });
  });
  it('stays quiet without enough drives, a real saving, or a nearby hour', () => {
    const usual = [1, 2, 3, 4].map((week) => trip(week, 1, 8, 40, { trafficDelaySeconds: 720 }));
    expect(leaveInsight(usual, now)).toBeNull();
    expect(leaveInsight(usual.concat([1, 2].map((week) => trip(week, 3, 7, 30, { trafficDelaySeconds: 0 }))), now)).toBeNull();
    expect(leaveInsight(usual.concat([1, 2, 3].map((week) => trip(week, 3, 7, 30, { trafficDelaySeconds: 660 }))), now)).toBeNull();
    expect(leaveInsight(usual.concat([1, 2, 3].map((week) => trip(week, 3, 13, 30, { trafficDelaySeconds: 0 }))), now)).toBeNull();
    // Weekend drives and drives that did not know their delay are left out.
    expect(leaveInsight(usual.concat([1, 2, 3].map((week) => trip(week, 5, 7, 30, { trafficDelaySeconds: 0 }))), now)).toBeNull();
  });
});

describe('what a kilometre costs', () => {
  it('counts only trips whose whole cost is known', () => {
    const drives = [1, 2, 3].map((week) => trip(week, 1, 8, 20, { fuelCents: 200, tollCents: 100 }));
    const rides = [1, 2, 3].map((week) => trip(week, 2, 8, 40, { mode: 'transit', fareCents: 400 }));
    const unknown = [trip(1, 3, 8, 20, { fuelCents: 200 }), trip(1, 3, 9, 20, { mode: 'walk' })];
    expect(costPerKm([...drives, ...rides, ...unknown], now)).toEqual([
      { mode: 'drive', centsPerKm: 30, trips: 3, kilometres: 30 },
      { mode: 'transit', centsPerKm: 20, trips: 3, kilometres: 60 },
    ]);
    expect(costPerKm(drives.slice(0, 2), now)).toEqual([]);
  });
});

it('says the hour plainly', () => {
  expect([0, 7, 12, 15].map(hourWords)).toEqual(['12 midnight', '7 am', '12 noon', '3 pm']);
});
