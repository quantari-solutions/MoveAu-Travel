import type { ParkingAvailabilityState } from '@moveau/shared-types';

/**
 * Parking availability rules.
 *
 * TfNSW Car Park API guidance (Car Park API document, November 2026, section 3):
 *   availability = spots - total; show "Full" below 1; show "Almost Full" below
 *   10% (configurable); mark counts with "~" because they are estimates.
 * MoveAU rules on top:
 *   - unknown occupancy is never zero;
 *   - a static mapped bay is never shown as confirmed available;
 *   - predictions are labelled and never presented as guaranteed.
 */

export interface RawCounts {
  capacity: number | null;
  occupied: number | null;
  /** Some providers report availability directly. */
  available?: number | null;
}

export type CountIssue = 'NEGATIVE_CAPACITY' | 'NEGATIVE_OCCUPANCY' | 'OCCUPANCY_EXCEEDS_CAPACITY' | 'INCONSISTENT_COUNTS';

export interface DerivedCounts {
  capacity: number | null;
  occupied: number | null;
  available: number | null;
  occupancyPercent: number | null;
  issues: CountIssue[];
}

const isCount = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isInteger(value);

/** Derive available spaces only when capacity and occupancy are both known and valid. */
export function deriveCounts(raw: RawCounts): DerivedCounts {
  const issues: CountIssue[] = [];
  let capacity = isCount(raw.capacity) ? raw.capacity : null;
  let occupied = isCount(raw.occupied) ? raw.occupied : null;
  let available = isCount(raw.available) ? raw.available : null;

  if (capacity !== null && capacity < 0) {
    issues.push('NEGATIVE_CAPACITY');
    capacity = null;
  }
  if (occupied !== null && occupied < 0) {
    issues.push('NEGATIVE_OCCUPANCY');
    occupied = null;
  }
  if (available !== null && available < 0) available = null;

  if (capacity !== null && occupied !== null) {
    if (occupied > capacity) {
      // Counters drift (TfNSW notes manual gate openings and resets). Report full,
      // flag the record, and never show a negative number.
      issues.push('OCCUPANCY_EXCEEDS_CAPACITY');
      const derived = 0;
      return { capacity, occupied, available: derived, occupancyPercent: 100, issues };
    }
    const derived = capacity - occupied;
    if (available !== null && available !== derived) issues.push('INCONSISTENT_COUNTS');
    return { capacity, occupied, available: derived, occupancyPercent: capacity === 0 ? null : round1((occupied / capacity) * 100), issues };
  }
  if (capacity !== null && available !== null && available <= capacity) {
    return { capacity, occupied: capacity - available, available, occupancyPercent: capacity === 0 ? null : round1(((capacity - available) / capacity) * 100), issues };
  }
  return { capacity, occupied, available, occupancyPercent: null, issues };
}

const round1 = (value: number) => Math.round(value * 10) / 10;

export interface AvailabilityInput {
  available: number | null;
  /** Epoch ms of the provider observation. */
  observedAt: number | null;
  now: number;
  /** Max age before the reading is STALE. */
  freshnessMs: number;
  /** True for operator, government or sensor data. False for static listings. */
  authoritative: boolean;
  /** A labelled prediction, when no fresh reading exists. */
  predictedAvailable?: number | null;
}

export function classifyAvailability(input: AvailabilityInput): ParkingAvailabilityState {
  const { available, observedAt, now, freshnessMs, authoritative } = input;
  if (authoritative && available !== null && observedAt !== null) {
    if (observedAt > now + 60_000) return 'UNAVAILABLE';
    if (now - observedAt > freshnessMs) return 'STALE';
    return available >= 1 ? 'CONFIRMED_AVAILABLE' : 'CONFIRMED_OCCUPIED';
  }
  if (input.predictedAvailable !== null && input.predictedAvailable !== undefined && input.predictedAvailable >= 1) {
    return 'ESTIMATED_AVAILABLE';
  }
  return 'LOCATION_ONLY';
}

export interface IndicatorOptions {
  /** TfNSW recommends "Almost Full" below 10%. Configurable. */
  almostFullFraction?: number;
  /** Prefix "~" for estimated counts (TfNSW recommendation). */
  approximate?: boolean;
}

export interface ParkingIndicator {
  /** Map label: "P 124", "P ~124", "P FULL", "P ~20", "P ?" */
  label: string;
  /** Short accessible description for screen readers. */
  description: string;
  /** Visual pattern so colour is never the only signal. */
  pattern: 'solid' | 'striped' | 'outline' | 'dotted';
  tone: 'available' | 'limited' | 'full' | 'predicted' | 'unknown';
  almostFull: boolean;
}

export function parkingIndicator(
  state: ParkingAvailabilityState,
  available: number | null,
  capacity: number | null,
  predicted: number | null = null,
  options: IndicatorOptions = {},
): ParkingIndicator {
  const almostFullFraction = options.almostFullFraction ?? 0.1;
  const prefix = options.approximate ? '~' : '';
  switch (state) {
    case 'CONFIRMED_AVAILABLE': {
      const almostFull = capacity !== null && capacity > 0 && available !== null && available / capacity < almostFullFraction;
      return {
        label: `P ${prefix}${available}`,
        description: `${options.approximate ? 'About ' : ''}${available} spaces reported free${almostFull ? ', almost full' : ''}.`,
        pattern: 'solid',
        tone: almostFull ? 'limited' : 'available',
        almostFull,
      };
    }
    case 'CONFIRMED_OCCUPIED':
      return { label: 'P FULL', description: 'Reported full.', pattern: 'solid', tone: 'full', almostFull: false };
    case 'ESTIMATED_AVAILABLE':
      return {
        label: `P ~${predicted ?? '?'}`,
        description: `About ${predicted ?? 'an unknown number of'} spaces predicted. This is a forecast, not a live count.`,
        pattern: 'striped',
        tone: 'predicted',
        almostFull: false,
      };
    case 'STALE':
      return { label: 'P ?', description: 'Last reading is out of date. Availability unknown.', pattern: 'dotted', tone: 'unknown', almostFull: false };
    case 'LOCATION_ONLY':
    case 'UNAVAILABLE':
    default:
      return { label: 'P ?', description: 'Parking exists here. Live availability is unknown.', pattern: 'outline', tone: 'unknown', almostFull: false };
  }
}

// ---------------------------------------------------------------------------
// Prediction (explainable statistics, no machine learning yet)
// ---------------------------------------------------------------------------

export interface OccupancySample {
  /** Epoch ms. */
  observedAt: number;
  available: number;
}

export interface PredictionRequest {
  history: OccupancySample[];
  /** Epoch ms the user expects to arrive. */
  arriveAt: number;
  timeZone: string;
  /** Minimum separate dates with a reading in the matching time slot. */
  minDates?: number;
  /** Width of the matching slot either side of the arrival minute. */
  slotMinutes?: number;
  /** Dates (YYYY-MM-DD) to exclude, e.g. public holidays, when arriveAt is a normal day. */
  excludeDates?: string[];
}

export type PredictionResult =
  | {
      status: 'OK';
      expectedAvailable: number;
      lowerAvailable: number;
      upperAvailable: number;
      probabilityAtLeastOne: number;
      /** Separate dates used, one reading each. */
      sampleSize: number;
      confidence: 'low' | 'medium' | 'high';
      modelVersion: string;
      method: string;
    }
  | { status: 'INSUFFICIENT_DATA'; message: 'Insufficient data for prediction'; sampleSize: number; modelVersion: string };

export const PREDICTION_MODEL_VERSION = 'slot-quantile-v1';

const slotFormatter = new Map<string, Intl.DateTimeFormat>();
function slotKey(at: number, zone: string): { weekday: string; minute: number; date: string } {
  let formatter = slotFormatter.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-AU', { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit', year: 'numeric', month: '2-digit', day: '2-digit', hourCycle: 'h23' });
    slotFormatter.set(zone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(at).map((part) => [part.type, part.value]));
  return { weekday: parts.weekday!, minute: Number(parts.hour) * 60 + Number(parts.minute), date: `${parts.year}-${parts.month}-${parts.day}` };
}

function quantile(sorted: number[], q: number): number {
  const index = (sorted.length - 1) * q;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (index - lower);
}

/**
 * Same weekday, same time of day (± slot), past observations only, one reading
 * per date: the one nearest the arrival time. A day polled every minute is still
 * one day. Reports the median, the 10th-90th percentile band and the share of
 * dates with at least one free space. Refuses to guess when there are too few dates.
 */
export function predictAvailability(request: PredictionRequest): PredictionResult {
  // Four weeks: what a car park's history backfill loads at once.
  const minDates = request.minDates ?? 4;
  const slot = request.slotMinutes ?? 15;
  const target = slotKey(request.arriveAt, request.timeZone);
  const excluded = new Set(request.excludeDates ?? []);
  const byDate = new Map<string, { available: number; apart: number }>();
  const inSlot = request.history
    .filter((sample) => sample.observedAt < request.arriveAt && Number.isInteger(sample.available) && sample.available >= 0)
    .map((sample) => ({ sample, key: slotKey(sample.observedAt, request.timeZone) }))
    .filter(({ key }) => key.weekday === target.weekday && Math.abs(key.minute - target.minute) <= slot && !excluded.has(key.date));
  for (const { sample, key } of inSlot) {
    const apart = Math.abs(key.minute - target.minute);
    const kept = byDate.get(key.date);
    if (!kept || apart < kept.apart) byDate.set(key.date, { available: sample.available, apart });
  }
  const matching = [...byDate.values()].map((reading) => reading.available).sort((a, b) => a - b);

  if (matching.length < minDates) {
    return { status: 'INSUFFICIENT_DATA', message: 'Insufficient data for prediction', sampleSize: matching.length, modelVersion: PREDICTION_MODEL_VERSION };
  }
  const atLeastOne = matching.filter((value) => value >= 1).length / matching.length;
  return {
    status: 'OK',
    expectedAvailable: Math.round(quantile(matching, 0.5)),
    lowerAvailable: Math.floor(quantile(matching, 0.1)),
    upperAvailable: Math.ceil(quantile(matching, 0.9)),
    probabilityAtLeastOne: Math.round(atLeastOne * 100) / 100,
    sampleSize: matching.length,
    confidence: matching.length >= 30 ? 'high' : matching.length >= 12 ? 'medium' : 'low',
    modelVersion: PREDICTION_MODEL_VERSION,
    method: `Median of ${matching.length} past days (${target.weekday}), one reading each, within ±${slot} min of the arrival time.`,
  };
}

/** Walking time at a conservative 4.5 km/h, rounded up to whole minutes. */
export function walkingMinutes(distanceMetres: number, speedKmh = 4.5): number {
  if (!Number.isFinite(distanceMetres) || distanceMetres < 0) throw new Error('Distance must be a non-negative number.');
  return Math.ceil(distanceMetres / ((speedKmh * 1000) / 60));
}
