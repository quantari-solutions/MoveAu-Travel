import type { CostItem, DataState, JourneyLeg } from '@moveau/shared-types';
import { buildBreakdown, type CostBreakdown } from '@moveau/cost-engine';

export type JourneyKind = 'drive' | 'public_transport' | 'drive_park_ride' | 'walk' | 'cycle' | 'bus_and_train' | 'mixed';

export interface JourneyOptionInput {
  id: string;
  title: string;
  kind: JourneyKind;
  legs: JourneyLeg[];
  costItems: CostItem[];
  /** Epoch ms. */
  departAt: number;
  /** Probability of arriving on time, when evidence exists; otherwise null. */
  reliability: number | null;
  /** Parking evidence for Park&Ride options. */
  parking: { facilityId: string; availableSpaces: number | null; state: DataState } | null;
  disruptions: string[];
}

export type JourneyLabel = 'fastest' | 'cheapest' | 'fewest_transfers' | 'least_walking' | 'most_reliable' | 'best_park_and_ride';

export interface EvaluatedJourney extends JourneyOptionInput {
  arriveAt: number;
  totalMinutes: number;
  drivingMinutes: number;
  transitMinutes: number;
  walkingMinutes: number;
  waitingMinutes: number;
  transfers: number;
  walkingKm: number | null;
  cost: CostBreakdown;
  labels: JourneyLabel[];
  /** Worst data state across legs: a plan built on STALE data says so. */
  dataState: DataState;
}

const TRANSIT: ReadonlySet<JourneyLeg['mode']> = new Set(['train', 'metro', 'bus', 'ferry', 'light_rail']);
const STATE_RANK: Record<DataState, number> = { LIVE: 0, REPORTED: 1, SCHEDULED: 2, ESTIMATED: 3, COMMUNITY_REPORTED: 4, STALE: 5, UNKNOWN: 6, UNAVAILABLE: 7, CANCELLED: 8 };

export function evaluateJourney(option: JourneyOptionInput): EvaluatedJourney {
  if (!option.legs.length) throw new Error(`Journey ${option.id} has no legs.`);
  const sum = (predicate: (leg: JourneyLeg) => boolean) => option.legs.filter(predicate).reduce((total, leg) => total + leg.durationMinutes, 0);
  const totalMinutes = sum(() => true);
  const transitLegs = option.legs.filter((leg) => TRANSIT.has(leg.mode));
  const walks = option.legs.filter((leg) => leg.mode === 'walk');
  const dataState = option.legs.reduce<DataState>((worst, leg) => (STATE_RANK[leg.state] > STATE_RANK[worst] ? leg.state : worst), 'LIVE');
  return {
    ...option,
    arriveAt: option.departAt + totalMinutes * 60_000,
    totalMinutes,
    drivingMinutes: sum((leg) => leg.mode === 'drive' || leg.mode === 'park'),
    transitMinutes: sum((leg) => TRANSIT.has(leg.mode)),
    walkingMinutes: sum((leg) => leg.mode === 'walk'),
    waitingMinutes: sum((leg) => leg.mode === 'wait'),
    transfers: Math.max(0, transitLegs.length - 1),
    walkingKm: walks.some((leg) => leg.distanceKm === null) ? null : walks.reduce((total, leg) => total + (leg.distanceKm ?? 0), 0),
    cost: buildBreakdown(option.costItems),
    labels: [],
    dataState,
  };
}

export interface ComparePreferences {
  /** Latest acceptable arrival, epoch ms. */
  arriveBy?: number;
  /** Ignore options that need more than this much walking. */
  maxWalkingMinutes?: number;
  requireAccessible?: boolean;
  /** Order to sort the final list. Default 'fastest'. */
  sortBy?: JourneyLabel;
}

export interface Comparison {
  journeys: EvaluatedJourney[];
  excluded: Array<{ id: string; reason: string }>;
  notes: string[];
}

/**
 * Evaluate, filter and label options. Labels are only awarded with evidence:
 * "cheapest" requires a known total; "most reliable" requires a reliability
 * figure; "best Park&Ride" requires known free spaces.
 */
export function compareJourneys(options: JourneyOptionInput[], preferences: ComparePreferences = {}): Comparison {
  const excluded: Comparison['excluded'] = [];
  const notes: string[] = [];
  const evaluated = options.map(evaluateJourney).filter((journey) => {
    if (journey.legs.some((leg) => leg.state === 'CANCELLED')) {
      excluded.push({ id: journey.id, reason: 'A leg of this journey is cancelled.' });
      return false;
    }
    if (preferences.arriveBy !== undefined && journey.arriveAt > preferences.arriveBy) {
      excluded.push({ id: journey.id, reason: 'Arrives after the requested time.' });
      return false;
    }
    if (preferences.maxWalkingMinutes !== undefined && journey.walkingMinutes > preferences.maxWalkingMinutes) {
      excluded.push({ id: journey.id, reason: 'Too much walking.' });
      return false;
    }
    return true;
  });

  const award = (label: JourneyLabel, candidates: EvaluatedJourney[], score: (journey: EvaluatedJourney) => number) => {
    if (!candidates.length) return;
    const best = Math.min(...candidates.map(score));
    for (const journey of candidates) if (score(journey) === best) journey.labels.push(label);
  };

  award('fastest', evaluated, (journey) => journey.arriveAt);
  const priced = evaluated.filter((journey) => journey.cost.totalCents !== null);
  if (priced.length < evaluated.length) notes.push('Some options have an unknown cost, so "cheapest" compares only fully priced options.');
  award('cheapest', priced, (journey) => journey.cost.totalCents!);
  award('fewest_transfers', evaluated, (journey) => journey.transfers);
  award('least_walking', evaluated, (journey) => journey.walkingMinutes);
  const withReliability = evaluated.filter((journey) => journey.reliability !== null);
  if (withReliability.length) award('most_reliable', withReliability, (journey) => -journey.reliability!);
  else notes.push('No reliability history yet, so no option is labelled "most reliable".');
  const parkRide = evaluated.filter((journey) => journey.kind === 'drive_park_ride' && journey.parking?.availableSpaces !== null && journey.parking?.availableSpaces !== undefined && journey.parking.availableSpaces > 0);
  award('best_park_and_ride', parkRide, (journey) => journey.arriveAt);

  const sortBy = preferences.sortBy ?? 'fastest';
  const order: Record<JourneyLabel, (a: EvaluatedJourney, b: EvaluatedJourney) => number> = {
    fastest: (a, b) => a.arriveAt - b.arriveAt,
    cheapest: (a, b) => (a.cost.totalCents ?? Number.POSITIVE_INFINITY) - (b.cost.totalCents ?? Number.POSITIVE_INFINITY),
    fewest_transfers: (a, b) => a.transfers - b.transfers,
    least_walking: (a, b) => a.walkingMinutes - b.walkingMinutes,
    most_reliable: (a, b) => (b.reliability ?? -1) - (a.reliability ?? -1),
    best_park_and_ride: (a, b) => Number(b.labels.includes('best_park_and_ride')) - Number(a.labels.includes('best_park_and_ride')),
  };
  evaluated.sort((a, b) => order[sortBy](a, b) || a.arriveAt - b.arriveAt);
  if (evaluated.some((journey) => journey.dataState === 'STALE' || journey.dataState === 'UNKNOWN')) notes.push('At least one option relies on stale or unknown data.');
  return { journeys: evaluated, excluded, notes };
}

/** Departure time needed to arrive by a deadline. */
export function departBy(arriveBy: number, totalMinutes: number): number {
  return arriveBy - totalMinutes * 60_000;
}
export * from './network';
