export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const formatters = new Map<string, Intl.DateTimeFormat>();
function localParts(at: number, zone: string): number[] {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
      minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    formatters.set(zone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(at).map(p => [p.type, Number(p.value)]));
  return [parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second];
}

export function localDate(at: number, zone: string): string {
  const [year, month, day] = localParts(at, zone);
  return [year, month, day].map(n => String(n).padStart(2, '0')).join('-');
}

export function localMinute(at: number, zone: string): number {
  const [, , , hours, minutes] = localParts(at, zone);
  return hours * 60 + minutes;
}

function dateParts(date: string): [number, number, number] {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(date)) throw new Error('Use a date in YYYY-MM-DD format.');
  const [year, month, day] = date.split('-').map(Number);
  const roundTrip = new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
  if (roundTrip !== date) throw new Error('That calendar date is invalid.');
  return [year, month, day];
}

export function addDate(date: string, days: number): string {
  const [year, month, day] = dateParts(date);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function wallTime(date: string, hours: number, minutes: number, zone: string): number {
  const [year, month, day] = dateParts(date);
  const wall = Date.UTC(year, month - 1, day, hours, minutes);
  const offsets = new Set<number>();
  for (const sample of [wall - DAY, wall, wall + DAY]) {
    const [y, m, d, hh, mm, ss] = localParts(sample, zone);
    offsets.add(Date.UTC(y, m - 1, d, hh, mm, ss) - sample);
  }
  const candidates = [...offsets].map(offset => wall - offset).filter(at => {
    const [y, m, d, h, min] = localParts(at, zone);
    return y === year && m === month && d === day && h === hours && min === minutes;
  }).sort((a, b) => a - b);
  if (candidates.length === 0) throw new Error('That local time does not exist because the clocks change.');
  if (candidates.length > 1) throw new Error('That local time occurs twice because the clocks change. Choose an unambiguous time.');
  return candidates[0];
}

export interface RequestedTime {
  kind: 'arrive' | 'depart';
  date: string | null;
  hour: number;
  minute: number;
}

export function resolveTime(time: RequestedTime, zone: string, now: number) {
  const today = localDate(now, zone);
  const explicit = time.date !== null;
  let date = time.date === 'today' ? today : time.date === 'tomorrow' ? addDate(today, 1) : time.date ?? today;
  let at = wallTime(date, time.hour, time.minute, zone);
  if (!explicit && at <= now) {
    date = addDate(date, 1);
    at = wallTime(date, time.hour, time.minute, zone);
  }
  if (at < now) throw new Error('That local time has passed.');
  return { kind: time.kind, at, date, zone, inferredDate: !explicit };
}

export function gtfsTime(date: string, time: string, zone: string): number {
  return gtfsDayAnchor(date, zone) + gtfsElapsed(time);
}

export function gtfsDayAnchor(date: string, zone: string): number {
  // GTFS measures time from the service day's local noon minus 12 elapsed hours.
  return wallTime(date, 12, 0, zone) - 12 * HOUR;
}

export function gtfsElapsed(time: string): number {
  const match = /^(\d{1,2}):([0-5]\d):([0-5]\d)$/.exec(time);
  if (!match) throw new Error(`Invalid GTFS time ${time}.`);
  const [, hour, minute, second] = match;
  return Number(hour) * HOUR + Number(minute) * MINUTE + Number(second) * SECOND;
}
