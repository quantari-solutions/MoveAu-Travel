import { describe, expect, it } from 'vitest';
import { age, centsPerLitre, clockTime, distance, duration, greeting, money, stateLabel, welcome } from './format';

describe('web formatting', () => {
  it('never turns an unknown amount into $0.00', () => {
    expect(money(null)).toBe('Unknown');
    expect(money(undefined, '—')).toBe('—');
    expect(money(0)).toBe('$0.00');
    expect(money(482_400)).toBe('$4,824.00');
    expect(money(-116)).toBe('-$1.16');
  });

  it('formats prices, distances and durations', () => {
    expect(centsPerLitre(176.6)).toBe('176.6 c/L');
    expect(centsPerLitre(null)).toBe('Unknown');
    expect(distance(240)).toBe('240 m');
    expect(distance(2450)).toBe('2.5 km');
    expect(duration(45)).toBe('45 min');
    expect(duration(80)).toBe('1 h 20 min');
    expect(duration(120)).toBe('2 h');
  });

  it('describes age honestly, including bad clocks', () => {
    const now = Date.parse('2026-12-07T04:00:00Z');
    expect(age('2026-12-07T03:59:30Z', now)).toBe('just now');
    expect(age('2026-12-07T03:56:00Z', now)).toBe('4 min ago');
    expect(age('2026-12-05T04:00:00Z', now)).toBe('2 days ago');
    expect(age('2026-12-07T05:00:00Z', now)).toBe('in the future (check clock)');
    expect(age(null, now)).toBe('time unknown');
  });

  it('labels stale data as out of date', () => expect(stateLabel('STALE')).toEqual({ label: 'Out of date', tone: 'bad' }));

  it('greets in Sydney time', () => {
    expect(greeting(Date.parse('2026-12-07T22:00:00Z'))).toBe('Good morning'); // 9 am AEDT
    expect(greeting(Date.parse('2026-12-07T04:00:00Z'))).toBe('Good afternoon'); // 3 pm AEDT
  });

  it('welcomes by name at the time of day, on the live clock', () => {
    const evening = Date.parse('2026-12-10T08:12:00Z'); // 7:12 pm AEDT
    expect(welcome(evening, 'Manan')).toBe('Good evening, Manan. Welcome back.');
    expect(welcome(evening, '  ')).toBe('Good evening. Welcome to MoveAU.');
    expect(welcome(Date.parse('2026-12-07T22:00:00Z'), 'Sam')).toBe('Good morning, Sam. Welcome back.');
    expect(clockTime(evening)).toBe('7:12 pm');
    expect(clockTime(Date.parse('2026-12-07T22:05:00Z'))).toBe('9:05 am');
  });
});
