/**
 * Time-zone-aware helpers for GTFS. Adapted from the MoveAU v0.1 engine
 * (Codex, branch moveau/implementation, src/time.ts).
 *
 * GTFS stop times are measured from "noon minus 12 hours" on the service day,
 * in the agency time zone, and may exceed 24:00:00 for services that run past
 * midnight. On daylight-saving change days that anchor is not local midnight,
 * which is why we never compute it as `date + 00:00`.
 */

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const formatters = new Map<string, Intl.DateTimeFormat>();

function localParts(at: number, zone: string): [number, number, number, number, number, number] {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(zone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(at).map((part) => [part.type, Number(part.value)]));
  return [parts.year!, parts.month!, parts.day!, parts.hour!, parts.minute!, parts.second!];
}

function dateParts(date: string): [number, number, number] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Use a date in YYYY-MM-DD format.');
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const roundTrip = new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
  if (roundTrip !== date) throw new Error('That calendar date is invalid.');
  return [year, month, day];
}

/** Local calendar date (YYYY-MM-DD) for an instant in a zone. */
export function localDate(at: number, zone: string): string {
  const [year, month, day] = localParts(at, zone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Minutes since local midnight. */
export function localMinuteOfDay(at: number, zone: string): number {
  const [, , , hours, minutes] = localParts(at, zone);
  return hours * 60 + minutes;
}

/** ISO weekday 0 = Sunday ... 6 = Saturday, for the local date in a zone. */
export function localWeekday(at: number, zone: string): number {
  const [year, month, day] = localParts(at, zone);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function addDays(date: string, days: number): string {
  const [year, month, day] = dateParts(date);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function weekdayOfDate(date: string): number {
  const [year, month, day] = dateParts(date);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/**
 * The instant for a local wall-clock time. Throws for a time that does not
 * exist (spring forward) or happens twice (fall back), rather than guessing.
 */
export function wallTime(date: string, hours: number, minutes: number, zone: string): number {
  const [year, month, day] = dateParts(date);
  const wall = Date.UTC(year, month - 1, day, hours, minutes);
  const offsets = new Set<number>();
  for (const sample of [wall - DAY, wall, wall + DAY]) {
    const [y, m, d, hh, mm, ss] = localParts(sample, zone);
    offsets.add(Date.UTC(y, m - 1, d, hh, mm, ss) - sample);
  }
  const candidates = [...offsets]
    .map((offset) => wall - offset)
    .filter((at) => {
      const [y, m, d, h, min] = localParts(at, zone);
      return y === year && m === month && d === day && h === hours && min === minutes;
    })
    .sort((a, b) => a - b);
  if (candidates.length === 0) throw new Error('That local time does not exist because the clocks change.');
  if (candidates.length > 1) throw new Error('That local time occurs twice because the clocks change.');
  return candidates[0]!;
}

/** Milliseconds elapsed for a GTFS time string. Accepts hours above 23. */
export function gtfsElapsed(time: string): number {
  const match = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(time.trim());
  if (!match) throw new Error(`Invalid GTFS time ${time}.`);
  const [, hour, minute, second] = match;
  const hours = Number(hour);
  if (hours > 47) throw new Error(`GTFS time ${time} is more than 48 hours into the service day.`);
  return hours * HOUR + Number(minute) * MINUTE + Number(second) * SECOND;
}

/** GTFS defines the service-day origin as local noon minus 12 hours. */
export function gtfsDayAnchor(serviceDate: string, zone: string): number {
  return wallTime(serviceDate, 12, 0, zone) - 12 * HOUR;
}

/** Absolute instant for a GTFS stop time on a service date. */
export function gtfsInstant(serviceDate: string, time: string, zone: string): number {
  return gtfsDayAnchor(serviceDate, zone) + gtfsElapsed(time);
}

/** GTFS YYYYMMDD to ISO date. */
export function gtfsDateToIso(value: string): string {
  if (!/^\d{8}$/.test(value)) throw new Error(`Invalid GTFS date ${value}.`);
  return addDays(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`, 0);
}

export function isoToGtfsDate(value: string): string {
  dateParts(value);
  return value.replaceAll('-', '');
}
