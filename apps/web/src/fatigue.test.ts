import { describe, expect, it } from 'vitest';
import { BREAK_EVERY_MS, BREAK_LENGTH_MS, breakWords, newStint, REMIND_AGAIN_MS, stepStint, stintLength, type Stint } from './fatigue';

const MIN = 60_000;
/** Guidance moving the stint on every 5 minutes at one speed, as it does (much more often) on the road; the last words said. */
const drive = (stint: Stint, from: number, to: number, kmh: number): string | null => {
  let said: string | null = null;
  for (let at = from; at <= to; at += 5 * MIN) said = stepStint(stint, at, kmh) ?? said;
  return said;
};

describe('driver fatigue', () => {
  it('says nothing for the first 2 hours, then reminds, then again every 30 minutes', () => {
    const stint = newStint();
    expect(drive(stint, 0, BREAK_EVERY_MS - 5 * MIN, 80)).toBeNull();
    expect(stepStint(stint, BREAK_EVERY_MS, 80)).toMatch(/driving for 2 hours\. Time for a break/);
    expect(stepStint(stint, BREAK_EVERY_MS + 10 * MIN, 80)).toBeNull();
    stepStint(stint, BREAK_EVERY_MS + 20 * MIN, 80);
    expect(stepStint(stint, BREAK_EVERY_MS + REMIND_AGAIN_MS, 80)).toMatch(/2 hours and 30 minutes/);
  });

  it('keeps counting through short stops, and a 15-minute stop is a break', () => {
    const stint = newStint();
    drive(stint, 0, 55 * MIN, 60);
    stepStint(stint, 60 * MIN, 0);
    stepStint(stint, 70 * MIN, 50);
    expect(stintLength(stint, 70 * MIN)).toBe(70 * MIN);
    stepStint(stint, 80 * MIN, 0);
    stepStint(stint, 80 * MIN + BREAK_LENGTH_MS, 0);
    expect(stint.since).toBeNull();
    stepStint(stint, 100 * MIN, 60);
    expect(stintLength(stint, 100 * MIN)).toBe(0);
    expect(drive(stint, 105 * MIN, 95 * MIN + BREAK_EVERY_MS, 60)).toBeNull();
  });

  it('starts again after a gap in guidance: hours nobody saw are not hours at the wheel', () => {
    const stint = newStint();
    drive(stint, 0, 30 * MIN, 60);
    // Guidance ended while moving; the next drive is 9 hours later.
    expect(stepStint(stint, 9 * 60 * MIN, 60)).toBeNull();
    expect(stintLength(stint, 9 * 60 * MIN)).toBe(0);
    // A gap under 15 minutes is the same stint.
    stepStint(stint, 9 * 60 * MIN + 14 * MIN, 60);
    expect(stintLength(stint, 9 * 60 * MIN + 14 * MIN)).toBe(14 * MIN);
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
