import { describe, expect, it } from 'vitest';
import { BREAK_EVERY_MS, BREAK_LENGTH_MS, breakWords, newStint, REMIND_AGAIN_MS, stepStint, stintLength } from './fatigue';

const MIN = 60_000;

describe('driver fatigue', () => {
  it('says nothing for the first 2 hours, then reminds, then again every 30 minutes', () => {
    const stint = newStint();
    expect(stepStint(stint, 0, 60)).toBeNull();
    expect(stepStint(stint, BREAK_EVERY_MS - MIN, 80)).toBeNull();
    expect(stepStint(stint, BREAK_EVERY_MS, 80)).toMatch(/driving for 2 hours\. Time for a break/);
    expect(stepStint(stint, BREAK_EVERY_MS + 10 * MIN, 80)).toBeNull();
    expect(stepStint(stint, BREAK_EVERY_MS + REMIND_AGAIN_MS, 80)).toMatch(/2 hours and 30 minutes/);
  });

  it('keeps counting through short stops, and a 15-minute stop is a break', () => {
    const stint = newStint();
    stepStint(stint, 0, 60);
    stepStint(stint, 60 * MIN, 0);
    stepStint(stint, 70 * MIN, 50);
    expect(stintLength(stint, 70 * MIN)).toBe(70 * MIN);
    stepStint(stint, 80 * MIN, 0);
    stepStint(stint, 80 * MIN + BREAK_LENGTH_MS, 0);
    expect(stint.since).toBeNull();
    stepStint(stint, 100 * MIN, 60);
    expect(stintLength(stint, 100 * MIN)).toBe(0);
    expect(stepStint(stint, 100 * MIN + BREAK_EVERY_MS - MIN, 60)).toBeNull();
  });

  it('ignores an unknown speed and creeping in traffic does not start a stint', () => {
    const stint = newStint();
    expect(stepStint(stint, 0, null)).toBeNull();
    stepStint(stint, 0, 7);
    expect(stint.since).toBeNull();
  });

  it('words the time', () => {
    expect(breakWords(2 * 60 * MIN + 5 * MIN)).toBe("You've been driving for 2 hours. Time for a break: pull over somewhere safe and rest for 15 minutes.");
    expect(breakWords(3 * 60 * MIN + 20 * MIN)).toMatch(/3 hours and 20 minutes/);
  });
});
