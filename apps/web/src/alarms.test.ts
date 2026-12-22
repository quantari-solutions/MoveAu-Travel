import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MorningPlan } from './routine';

const phone = vi.hoisted(() => ({ set: new Map<number, { body: string; at: number }>() }));
vi.mock('./native', () => ({ isNative: () => true }));
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: async () => ({ display: 'granted' }),
    requestPermissions: async () => ({ display: 'granted' }),
    cancel: async ({ notifications }: { notifications: Array<{ id: number }> }) => notifications.forEach(({ id }) => phone.set.delete(id)),
    schedule: async ({ notifications }: { notifications: Array<{ id: number; body: string; schedule: { at: Date } }> }) => {
      for (const item of notifications) {
        if (phone.set.has(item.id)) throw new Error(`Alert ${item.id} is set twice`);
        phone.set.set(item.id, { body: item.body, at: item.schedule.at.getTime() });
      }
    },
  },
}));

import { scheduleAlerts } from './alarms';

// 14 December 2026 is a Monday. Times are in the test machine's zone, as in the app.
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime();
const planFor = (day: number, leaveHour = 8): MorningPlan => ({
  arriveBy: at(day, 9), wakeAt: at(day, leaveHour - 1, 15), leaveAt: at(day, leaveHour), arriveAt: at(day, 8, 50), mode: 'public_transport', title: 'Public transport',
  ride: 'T1 Train from Epping 8:06 am', lines: ['T1'], warnings: [], live: true,
});
const routine = { days: [1, 2, 3, 4, 5], arriveBy: '09:00' };
const times = () => [...phone.set.values()].map((item) => item.at).sort((a, b) => a - b);

describe('the morning alerts', () => {
  beforeEach(() => phone.set.clear());

  it('are set for every working day of the week ahead, so a day without opening the app is not missed', async () => {
    expect(await scheduleAlerts(planFor(14), routine, at(13, 20))).toBe('scheduled');
    expect(times()).toEqual([14, 15, 16, 17, 18].flatMap((day) => [at(day, 7, 15), at(day, 8)]));
    const tuesday = [...phone.set.values()].find((item) => item.at === at(15, 7, 15))!;
    // The train belongs to Monday's plan: later days do not name it, and say they were not checked.
    expect(tuesday.body).toMatch(/Leave at about 8:00.*open MoveAU to check today/);
    expect(tuesday.body).not.toMatch(/T1/);
  });

  it('are replaced, not added to, when the app opens again', async () => {
    await scheduleAlerts(planFor(14), routine, at(13, 20));
    // Tuesday's own plan leaves an hour earlier; Monday has passed and next Monday comes into the week.
    await scheduleAlerts(planFor(15, 7), routine, at(14, 20));
    expect(times()).toEqual([15, 16, 17, 18, 21].flatMap((day) => [at(day, 6, 15), at(day, 7)]));
    await scheduleAlerts(planFor(16), { days: [3], arriveBy: '09:00' }, at(15, 20));
    expect(times()).toEqual([at(16, 7, 15), at(16, 8)]);
  });

  it('are all cleared when switched off', async () => {
    await scheduleAlerts(planFor(14), { days: [1, 2, 3, 4, 5, 6, 7], arriveBy: '09:00' }, at(14, 5));
    expect(phone.set.size).toBe(16);
    expect(await scheduleAlerts(null, routine, at(14, 5))).toBe('cleared');
    expect(phone.set.size).toBe(0);
  });
});
