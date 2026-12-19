/**
 * The morning plan MoveAU remembers for the traveller, so it can be their
 * reminder: shown under the greeting, spoken when the app opens around wake-up
 * or leaving time, and read back on "what's my routine" or "when do I need to
 * leave". The plan comes from My routine in Profile and stays on this phone.
 */
import { useEffect, useState } from 'react';
import { planWords, runsLate, type MorningPlan } from './routine';

let current: MorningPlan | null = null;
const listeners = new Set<() => void>();

/** Remembers the latest plan (or none) and tells the screens. */
export function rememberMorning(plan: MorningPlan | null): void {
  current = plan;
  listeners.forEach((listener) => listener());
}

export const morningPlan = (): MorningPlan | null => current;

/** The remembered plan, live. */
export function useMorningPlan(): MorningPlan | null {
  const [plan, setPlan] = useState(current);
  useEffect(() => {
    const listener = () => setPlan(current);
    listeners.add(listener);
    listener();
    return () => void listeners.delete(listener);
  }, []);
  return plan;
}

const clockOf = (epochMs: number) => new Date(epochMs).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
const MINUTE = 60_000;
/** The reminder is spoken from this long before wake-up time… */
const BEFORE_WAKE_MS = 15 * MINUTE;
/** …until this long after leaving time. */
const AFTER_LEAVE_MS = 20 * MINUTE;
const REMINDED_KEY = 'moveau.routine.reminded';

/** Whether `leaveAt` is today, tomorrow or a later day, in the phone's time zone. */
function dayWord(epochMs: number, now: number): 'today' | 'tomorrow' | 'later' {
  const day = (ms: number) => new Date(ms).toDateString();
  if (day(epochMs) === day(now)) return 'today';
  if (day(epochMs) === day(now + 24 * 60 * MINUTE)) return 'tomorrow';
  return 'later';
}

/** One line for the greeting bar: "Tomorrow: leave 7:48 am, arrive 8:40 am." or "Leave at 7:48 am today." Null when nothing is planned. */
export function planLine(plan: MorningPlan | null, now: number): string | null {
  if (!plan) return null;
  const when = dayWord(plan.leaveAt, now);
  const late = runsLate(plan) ? ' (later than you asked)' : '';
  if (when === 'today') {
    if (now >= plan.leaveAt + AFTER_LEAVE_MS) return null;
    if (now >= plan.leaveAt) return `Time to leave for work: arrive ${clockOf(plan.arriveAt)}${late}.`;
    return `Leave for work at ${clockOf(plan.leaveAt)} today, arrive ${clockOf(plan.arriveAt)}${late}.`;
  }
  const day = when === 'tomorrow' ? 'Tomorrow' : new Date(plan.leaveAt).toLocaleDateString('en-AU', { weekday: 'long' });
  return `${day}: wake ${clockOf(plan.wakeAt)}, leave ${clockOf(plan.leaveAt)}, arrive ${clockOf(plan.arriveAt)}${late}.`;
}

/**
 * What to say when the app opens, if it is the right moment: the wake-up words
 * from 15 minutes before wake-up time, the leaving words from leaving time
 * until 20 minutes after. Spoken once per day, so a second look stays quiet.
 */
export function reminderDue(plan: MorningPlan | null, now: number, store: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): string | null {
  if (!plan) return null;
  if (now < plan.wakeAt - BEFORE_WAKE_MS || now > plan.leaveAt + AFTER_LEAVE_MS) return null;
  const today = new Date(now).toDateString();
  const which = now >= plan.leaveAt ? 'leave' : 'wake';
  const stamp = `${today}:${which}`;
  try {
    if (store?.getItem(REMINDED_KEY) === stamp) return null;
    store?.setItem(REMINDED_KEY, stamp);
  } catch {
    // Storage unavailable: the reminder may repeat on the next open.
  }
  return planWords(plan)[which];
}

/** The answer to "what's my routine" or "when do I need to leave". */
export function routineAnswer(plan: MorningPlan | null, now: number, hasRoutine: boolean): string {
  if (!hasRoutine) return 'You have no routine set up yet. Open Profile and tap "Set up my routine", or tell me your work days, when to be there, and where home and work are.';
  if (!plan) return "Your routine is set, but I couldn't plan the next morning just now. Check home and work in Profile.";
  const when = dayWord(plan.leaveAt, now);
  const day = when === 'today' ? 'today' : when === 'tomorrow' ? 'tomorrow' : `on ${new Date(plan.leaveAt).toLocaleDateString('en-AU', { weekday: 'long' })}`;
  const how = plan.ride ?? plan.title;
  const late = runsLate(plan) ? ` That arrives after ${clockOf(plan.arriveBy)}, the time you asked for.` : '';
  return `Your next work morning is ${day}. Wake at ${clockOf(plan.wakeAt)}, leave at ${clockOf(plan.leaveAt)} and arrive by ${clockOf(plan.arriveAt)}. ${how}.${late} I'll remind you.`;
}
