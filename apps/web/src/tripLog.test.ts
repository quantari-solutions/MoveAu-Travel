import { describe, expect, it } from 'vitest';
import {
  addFix,
  changeWords,
  clearTripLog,
  daysOfWeek,
  distanceWords,
  durationWords,
  finishRecording,
  groundMetres,
  logTrip,
  readTripLog,
  startRecording,
  summariseWeek,
  thisAndLastWeek,
  TRIP_LOG_KEY,
  TRIP_LOG_MAX,
  weekBefore,
  weekStart,
  type LoggedTrip,
} from './tripLog';

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    data,
  };
}

const trip = (over: Partial<LoggedTrip> = {}): LoggedTrip => ({
  startedAt: new Date(2026, 11, 15, 8, 0).getTime(),
  endedAt: new Date(2026, 11, 15, 8, 30).getTime(),
  mode: 'drive',
  metres: 12_000,
  plannedSeconds: 1500,
  trafficDelaySeconds: 240,
  fuelCents: 180,
  arrived: true,
  ...over,
});

/** Steps of about 111 m north. */
const north = (index: number) => ({ lng: 151.2, lat: -33.9 + index * 0.001, accuracy: 10 });

describe('recording a trip', () => {
  it('adds up the way travelled from good fixes', () => {
    const recorder = startRecording({ mode: 'walk', plannedSeconds: 600 }, 0);
    for (let index = 0; index <= 5; index += 1) addFix(recorder, north(index));
    expect(recorder.metres).toBeGreaterThan(550);
    expect(recorder.metres).toBeLessThan(560);
    const done = finishRecording(recorder, true, 600_000);
    expect(done).toMatchObject({ mode: 'walk', plannedSeconds: 600, trafficDelaySeconds: null, fuelCents: null, arrived: true, startedAt: 0, endedAt: 600_000 });
  });

  it('skips vague fixes, standing-still jitter and gaps', () => {
    const recorder = startRecording({ mode: 'walk' }, 0);
    addFix(recorder, north(0));
    addFix(recorder, { ...north(1), accuracy: 200 });
    expect(recorder.metres).toBe(0);
    addFix(recorder, { lng: 151.2, lat: -33.9 + 0.00003, accuracy: 10 });
    expect(recorder.metres).toBe(0);
    addFix(recorder, north(50));
    expect(recorder.metres).toBe(0);
    addFix(recorder, north(51));
    expect(Math.round(recorder.metres)).toBe(111);
  });

  it('drops a trip too short to count', () => {
    const recorder = startRecording({ mode: 'drive' }, 0);
    addFix(recorder, north(0));
    addFix(recorder, north(1));
    expect(finishRecording(recorder, false, 1000)).toBeNull();
  });

  it('prices fuel only for a drive with a known price', () => {
    const drive = startRecording({ mode: 'drive', centsPerLitre: 200, litresPer100km: 8, trafficDelaySeconds: 120 }, 0);
    drive.metres = 10_000;
    expect(finishRecording(drive, true, 1)).toMatchObject({ fuelCents: 160, trafficDelaySeconds: 120 });
    const unknown = startRecording({ mode: 'drive', centsPerLitre: null, litresPer100km: 8 }, 0);
    unknown.metres = 10_000;
    expect(finishRecording(unknown, true, 1)?.fuelCents).toBeNull();
    const walk = startRecording({ mode: 'walk', centsPerLitre: 200, litresPer100km: 8, trafficDelaySeconds: 60 }, 0);
    walk.metres = 1000;
    expect(finishRecording(walk, true, 1)).toMatchObject({ fuelCents: null, trafficDelaySeconds: null });
  });

  it('measures the ground', () => {
    expect(Math.round(groundMetres({ lng: 151.2, lat: -33.9 }, { lng: 151.2, lat: -33.8 }))).toBe(11_119);
  });
});

describe('the stored log', () => {
  it('keeps trips latest first, ignores bad entries and caps the length', () => {
    const store = memory();
    logTrip(trip({ startedAt: 1, endedAt: 2 }), store);
    logTrip(trip({ startedAt: 5, endedAt: 6 }), store);
    expect(readTripLog(store).map((item) => item.startedAt)).toEqual([5, 1]);
    store.setItem(TRIP_LOG_KEY, JSON.stringify([trip(), { mode: 'drive' }, 'x', trip({ mode: 'plane' as never })]));
    expect(readTripLog(store)).toHaveLength(1);
    store.setItem(TRIP_LOG_KEY, '{oops');
    expect(readTripLog(store)).toEqual([]);
    store.setItem(TRIP_LOG_KEY, JSON.stringify(Array.from({ length: TRIP_LOG_MAX }, (_, n) => trip({ startedAt: n, endedAt: n + 1 }))));
    logTrip(trip({ startedAt: 99_999, endedAt: 100_000 }), store);
    expect(readTripLog(store)).toHaveLength(TRIP_LOG_MAX);
    clearTripLog(store);
    expect(readTripLog(store)).toEqual([]);
  });

  it('holds no places or positions', () => {
    const store = memory();
    const recorder = startRecording({ mode: 'walk' }, 0);
    for (let index = 0; index <= 5; index += 1) addFix(recorder, north(index));
    logTrip(finishRecording(recorder, true, 1000)!, store);
    const saved = store.getItem(TRIP_LOG_KEY)!;
    expect(saved).not.toMatch(/lng|lat|151\.2|33\.9/);
  });
});

describe('the week', () => {
  it('starts on Monday at midnight', () => {
    const sunday = new Date(2026, 11, 20, 18, 0).getTime();
    expect(new Date(weekStart(sunday))).toEqual(new Date(2026, 11, 14));
    const monday = new Date(2026, 11, 21, 0, 0).getTime();
    expect(weekStart(monday)).toBe(monday);
    expect(new Date(weekBefore(monday))).toEqual(new Date(2026, 11, 14));
  });

  it('sums the week and counts only what is known', () => {
    const from = new Date(2026, 11, 14).getTime();
    const to = new Date(2026, 11, 21).getTime();
    const log = [
      trip(),
      trip({ trafficDelaySeconds: null, fuelCents: null, arrived: false }),
      trip({ mode: 'transit', metres: 8000, trafficDelaySeconds: null, fuelCents: null, plannedSeconds: 1800 }),
      trip({ startedAt: to + 1000, endedAt: to + 2000 }),
    ];
    const week = summariseWeek(log, from, to);
    expect(week).toMatchObject({ trips: 3, metres: 32_000, seconds: 5400, drives: 2, trafficDelaySeconds: 240, trafficKnown: 1, fuelCents: 180, fuelKnown: 1, planKnown: 2 });
    // 1800 − 1500 = +300 and 1800 − 1800 = 0: on average 150 seconds over.
    expect(week.overPlanSeconds).toBe(150);
    expect(week.byMode.transit).toEqual({ trips: 1, seconds: 1800, metres: 8000 });
    expect(summariseWeek([], from, to)).toMatchObject({ trips: 0, trafficDelaySeconds: null, fuelCents: null, overPlanSeconds: null });
  });

  it('splits this week from last week', () => {
    const now = new Date(2026, 11, 21, 12, 0).getTime();
    const log = [trip({ startedAt: new Date(2026, 11, 21, 8).getTime(), endedAt: new Date(2026, 11, 21, 9).getTime() }), trip(), trip()];
    const { thisWeek, lastWeek } = thisAndLastWeek(log, now);
    expect(thisWeek.trips).toBe(1);
    expect(lastWeek.trips).toBe(2);
  });
});

describe('the days of the week', () => {
  it('puts each trip on its day, Monday first', () => {
    const from = new Date(2026, 11, 14).getTime();
    const log = [trip(), trip({ mode: 'walk', startedAt: new Date(2026, 11, 20, 22).getTime(), endedAt: new Date(2026, 11, 20, 22, 10).getTime(), metres: 900 })];
    const days = daysOfWeek(log, from);
    expect(days).toHaveLength(7);
    expect(days.map((day) => day.trips)).toEqual([0, 1, 0, 0, 0, 0, 1]);
    expect(new Date(days[6]!.start)).toEqual(new Date(2026, 11, 20));
    expect(days[6]!.byMode.walk).toEqual({ trips: 1, seconds: 600, metres: 900 });
    expect(days[1]!.byMode.drive.seconds).toBe(1800);
  });
});

describe('words', () => {
  it('says durations, distances and changes', () => {
    expect(durationWords(45 * 60)).toBe('45 min');
    expect(durationWords(125 * 60)).toBe('2 h 5 min');
    expect(durationWords(120 * 60)).toBe('2 h');
    expect(distanceWords(853)).toBe('850 m');
    expect(distanceWords(12_400)).toBe('12.4 km');
    expect(distanceWords(312_400)).toBe('312 km');
    expect(changeWords(5, 2, String)).toEqual({ text: '▲ 3 vs last week', tone: 'neutral' });
    expect(changeWords(60, 300, durationWords, true)).toEqual({ text: '▼ 4 min vs last week', tone: 'good' });
    expect(changeWords(300, 60, durationWords, true)?.tone).toBe('bad');
    expect(changeWords(3, 0, String)).toBeNull();
    expect(changeWords(70, 60, durationWords)).toEqual({ text: 'Same as last week', tone: 'neutral' });
  });
});
