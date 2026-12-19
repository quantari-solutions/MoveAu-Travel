import { describe, expect, it } from 'vitest';
import { planLine, reminderDue, routineAnswer } from './morning';
import type { MorningPlan } from './routine';

const at = (hour: number, minute: number, dayOffset = 0) => {
  const date = new Date(2026, 11, 14 + dayOffset, hour, minute); // Monday 14 Dec 2026, local time
  return date.getTime();
};
const plan: MorningPlan = { arriveBy: at(9, 0), wakeAt: at(7, 0), leaveAt: at(7, 30), arriveAt: at(8, 40), mode: 'train' as never, title: 'Train', ride: 'Train from Schofields 7:41, arrive Central 8:35', lines: [], warnings: [], live: true };

function memory(): Pick<Storage, 'getItem' | 'setItem'> {
  const map = new Map<string, string>();
  return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value) };
}

describe('the morning plan MoveAU remembers', () => {
  it('shows tomorrow\'s plan under the greeting, then today\'s, then nothing once the morning is over', () => {
    expect(planLine(plan, at(21, 0, -1))).toMatch(/^Tomorrow: wake 7:00 am, leave 7:30 am, arrive 8:40 am\.$/);
    expect(planLine(plan, at(6, 0))).toBe('Leave for work at 7:30 am today, arrive 8:40 am.');
    expect(planLine(plan, at(7, 35))).toBe('Time to leave for work: arrive 8:40 am.');
    expect(planLine(plan, at(8, 0))).toBeNull();
    expect(planLine(null, at(8, 0))).toBeNull();
  });

  it('speaks the wake-up words once near wake-up time and the leaving words once at leaving time', () => {
    const store = memory();
    expect(reminderDue(plan, at(6, 30), store)).toBeNull();
    expect(reminderDue(plan, at(6, 50), store)).toMatch(/^Good morning\. Leave at 7:30 am to be at work by 9:00 am\./);
    expect(reminderDue(plan, at(6, 55), store)).toBeNull();
    expect(reminderDue(plan, at(7, 31), store)).toMatch(/^Time to leave for work: Train from Schofields/);
    expect(reminderDue(plan, at(7, 40), store)).toBeNull();
    expect(reminderDue(plan, at(8, 0), store)).toBeNull();
  });

  it('answers "what\'s my routine" from the plan, and says when there is none', () => {
    expect(routineAnswer(null, at(20, 0), false)).toMatch(/no routine set up yet/);
    expect(routineAnswer(null, at(20, 0), true)).toMatch(/couldn't plan the next morning/);
    expect(routineAnswer(plan, at(20, 0, -1), true)).toBe('Your next work morning is tomorrow. Wake at 7:00 am, leave at 7:30 am and arrive by 8:40 am. Train from Schofields 7:41, arrive Central 8:35. I\'ll remind you.');
  });
});
