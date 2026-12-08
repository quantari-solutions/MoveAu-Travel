/** A local clock time the traveller named, relative to today. */
export interface LocalTime {
  hour: number;
  minute: number;
  /** 0 today, 1 tomorrow. */
  dayOffset: number;
}

export const ASSISTANT_TIME_ZONE = 'Australia/Sydney';

const NOT_A_TIME = /^\s*(?:litres?|liters?|l\b|km|kilometres?|%|cents?|c\b|minutes?|mins?|hours?|spaces?|spots?)/;

/**
 * Reads "at 8am", "7:30 pm", "by 8.15", "around 9 tomorrow", "noon". A bare
 * number needs "at", "by" or "around" in front of it, so "50 litres" and
 * "91 unleaded" are never read as times. Without am or pm, 1 to 6 is taken as
 * afternoon and 7 to 11 as morning, which is how people talk about commutes.
 */
export function parseTime(text: string): LocalTime | null {
  const lower = text.toLowerCase();
  const dayOffset = /\btomorrow\b|\btmrw\b/.test(lower) ? 1 : 0;
  let hour: number | null = null;
  let minute = 0;
  let meridiem: 'am' | 'pm' | null = null;

  const withMeridiem = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?)(?![a-z])/.exec(lower);
  const clock = /(?<![\d.])(\d{1,2})[:.](\d{2})(?![\d.])/.exec(lower);
  const spoken = /\b(?:at|by|around|about|before|for)\s+(\d{1,2})(?:\s*o\s?clock)?\b(.*)$/.exec(lower);
  if (withMeridiem) {
    hour = Number(withMeridiem[1]);
    minute = withMeridiem[2] ? Number(withMeridiem[2]) : 0;
    meridiem = withMeridiem[3]!.startsWith('a') ? 'am' : 'pm';
  } else if (clock) {
    hour = Number(clock[1]);
    minute = Number(clock[2]);
  } else if (spoken && !NOT_A_TIME.test(spoken[2] ?? '')) {
    hour = Number(spoken[1]);
  } else if (/\b(noon|midday)\b/.test(lower)) {
    hour = 12;
    meridiem = 'pm';
  } else {
    return null;
  }

  if (meridiem === 'pm' && hour < 12) hour += 12;
  else if (meridiem === 'am' && hour === 12) hour = 0;
  else if (meridiem === null && hour >= 1 && hour <= 6) hour += 12;
  if (hour > 23 || minute > 59) return null;
  return { hour, minute, dayOffset };
}

// Formatters are reused: each Intl.DateTimeFormat holds native memory the
// garbage collector does not see, so building one per call adds up on a server.
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale} ${JSON.stringify(options)}`;
  let found = formatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, found);
  }
  return found;
}

function zoneOffsetMs(at: number, timeZone: string): number {
  const parts = Object.fromEntries(
    formatter('en-AU', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(at))
      .map((part) => [part.type, Number(part.value)]),
  ) as Record<string, number>;
  const asUtc = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  return asUtc - Math.floor(at / 1000) * 1000;
}

/**
 * The instant a local time refers to. "At 8am" asked at 9pm means tomorrow,
 * so a time more than five minutes past rolls to the next day; `rolled` says so.
 */
export function resolveLocalTime(time: LocalTime, now: number, timeZone = ASSISTANT_TIME_ZONE): { at: number; rolled: boolean } {
  const local = new Date(now + zoneOffsetMs(now, timeZone));
  const build = (extraDays: number) => {
    const guess = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + time.dayOffset + extraDays, time.hour, time.minute);
    const first = guess - zoneOffsetMs(guess, timeZone);
    return guess - zoneOffsetMs(first, timeZone);
  };
  const at = build(0);
  if (time.dayOffset === 0 && at < now - 5 * 60_000) return { at: build(1), rolled: true };
  return { at, rolled: false };
}

/** "8:00 tomorrow", "5:30 pm today", in the traveller's time zone. */
export function describeTime(at: number, now: number, timeZone = ASSISTANT_TIME_ZONE): string {
  const day = (ms: number) => formatter('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  const clock = formatter('en-AU', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(at)).replace(/\s/g, ' ');
  const today = day(now);
  const tomorrow = day(now + 86_400_000);
  const when = day(at) === today ? 'today' : day(at) === tomorrow ? 'tomorrow' : formatter('en-AU', { timeZone, weekday: 'long' }).format(new Date(at));
  return `${clock} ${when}`;
}
