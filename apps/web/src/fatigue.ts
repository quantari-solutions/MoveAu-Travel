/**
 * Driver fatigue: how long the driver has been at the wheel without a real
 * break, and when to say "time for a break". Road safety advice in Australia
 * (Stop. Revive. Survive.) is a break of at least 15 minutes every 2 hours.
 *
 * A stint starts when the car first moves and keeps counting through short
 * stops (lights, traffic, a quick fuel stop). Standing still for 15 minutes
 * or more is a break: the stint ends. So is a gap of 15 minutes or more with
 * no word from guidance: nobody knows what the driver did meanwhile, and it is
 * never counted as driving. The stint lives in memory on this phone
 * only, across trips, so two drives back to back count as one stint.
 */

export const BREAK_EVERY_MS = 2 * 60 * 60_000;
export const BREAK_LENGTH_MS = 15 * 60_000;
/** After the first reminder, again this often until the driver stops. */
export const REMIND_AGAIN_MS = 30 * 60_000;
const MOVING_KMH = 10;
const STOPPED_KMH = 5;

export interface Stint {
  /** When the driving began, or null when not driving. */
  since: number | null;
  /** When the car came to a stop, or null while moving. */
  stoppedSince: number | null;
  remindedAt: number | null;
  /** When the stint was last moved on, or null before the first time. */
  updatedAt: number | null;
}

export const newStint = (): Stint => ({ since: null, stoppedSince: null, remindedAt: null, updatedAt: null });

/**
 * Moves the stint on with the speed now (km/h, null when the phone does not
 * know). Returns the words to say when a break is due, otherwise null.
 */
export function stepStint(stint: Stint, now: number, kmh: number | null): string | null {
  if (stint.updatedAt !== null && now - stint.updatedAt >= BREAK_LENGTH_MS) Object.assign(stint, newStint());
  stint.updatedAt = now;
  if (kmh === null) return null;
  if (kmh < STOPPED_KMH) {
    stint.stoppedSince ??= now;
    if (stint.since !== null && now - stint.stoppedSince >= BREAK_LENGTH_MS) {
      stint.since = null;
      stint.remindedAt = null;
    }
    return null;
  }
  if (kmh >= MOVING_KMH) {
    if (stint.stoppedSince !== null && now - stint.stoppedSince >= BREAK_LENGTH_MS) {
      stint.since = null;
      stint.remindedAt = null;
    }
    stint.stoppedSince = null;
    stint.since ??= now;
  }
  if (stint.since === null) return null;
  const driving = now - stint.since;
  if (driving < BREAK_EVERY_MS) return null;
  if (stint.remindedAt !== null && now - stint.remindedAt < REMIND_AGAIN_MS) return null;
  stint.remindedAt = now;
  return breakWords(driving);
}

/** How long this stint has run, or 0 when not driving. */
export const stintLength = (stint: Stint, now: number) => (stint.since === null ? 0 : now - stint.since);

export function breakWords(drivingMs: number): string {
  const minutes = Math.floor(drivingMs / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const time = rest >= 15 ? `${hours} hours and ${rest} minutes` : `${hours} hours`;
  return `You've been driving for ${time}. Time for a break: pull over somewhere safe and rest for 15 minutes.`;
}

/** The stint of this phone's driver, kept while the app is open. */
export const driverStint: Stint = newStint();
