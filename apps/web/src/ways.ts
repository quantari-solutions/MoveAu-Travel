import type { JourneyLeg, LegMode } from '@moveau/shared-types';
import type { TransitOption, TravelMode, TripMode } from './api';
import { money, priceText } from './format';

/**
 * Every way to make a trip, side by side, with what each costs. Pure helpers
 * for the Directions screen; nothing here fetches.
 */

/** What the Directions screen can show: the three routed modes, and public transport. */
export type Travel = TravelMode | 'transit';
export const TRAVELS: Travel[] = ['drive', 'transit', 'walk', 'cycle'];

export const isTravel = (value: unknown): value is Travel => typeof value === 'string' && (TRAVELS as string[]).includes(value);

export const RIDE_LABELS: Record<LegMode, string> = {
  train: 'Train', metro: 'Metro', bus: 'Bus', coach: 'Coach', ferry: 'Ferry', light_rail: 'Light rail', walk: 'Walk', cycle: 'Cycle', drive: 'Drive', wait: 'Wait', park: 'Park',
};

/** The fuel for a route at the traveller's consumption and the price along the way; null when no price is known (never zero). */
export function routeFuelCents(km: number, litresPer100Km: number, centsPerLitre: number | null): number | null {
  if (centsPerLitre === null || !(km >= 0) || !(litresPer100Km > 0) || !(centsPerLitre > 0)) return null;
  return Math.round((km * litresPer100Km * centsPerLitre) / 100);
}

/**
 * The cost line under a driving route: the fuel estimate, then the tolls. `tolls` is the route's toll text
 * ("Tolls ~$12.50", "Toll-free", "Has tolls"); without one the line says the tolls are not known.
 */
export function driveCostText(km: number, litresPer100Km: number, centsPerLitre: number | null, tolls: string | null = null): string {
  const fuel = routeFuelCents(km, litresPer100Km, centsPerLitre);
  return `${fuel === null ? 'Fuel price unknown' : `Fuel ~${money(fuel)}`} · ${tolls ?? 'tolls not known'}`;
}

/** One chip per leg worth showing: each ride by its line (or kind), walks by their length; waits folded away. */
export function legChips(legs: JourneyLeg[]): Array<{ mode: LegMode; text: string }> {
  const chips: Array<{ mode: LegMode; text: string }> = [];
  for (const leg of legs) {
    if (leg.mode === 'wait') continue;
    if (leg.mode === 'walk') {
      const last = chips[chips.length - 1];
      if (last?.mode === 'walk') continue;
      chips.push({ mode: 'walk', text: `Walk ${leg.durationMinutes} min` });
      continue;
    }
    const line = leg.label.match(/^(\S+)\s+(?:from|to)\b/)?.[1] ?? null;
    chips.push({ mode: leg.mode, text: line && line !== 'Service' ? `${RIDE_LABELS[leg.mode]} ${line}` : RIDE_LABELS[leg.mode] });
  }
  return chips;
}

/** "Train and light rail", from the kinds of service a journey rides. */
export function ridesText(modes: LegMode[]): string {
  const names = modes.map((mode) => RIDE_LABELS[mode].toLowerCase());
  if (!names.length) return 'Public transport';
  const text = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The fare on the traveller's card: an amount, a range, or that it isn't known (never free). */
export function fareText(option: Pick<TransitOption, 'fare'>): string {
  return priceText(option.fare, 'Fare unknown');
}

/** What a planned way costs in all: an amount, a range when a fare is one, or what is known plus the unknown part. */
export function wayCostText(mode: TripMode): string {
  if (!mode.journey) return 'Cost unknown';
  const cost = mode.journey.cost;
  // A fare MoveAU can't pin to one band is a range; the total then is too.
  const spread = cost.items.reduce((sum, item) => sum + (item.amountCents !== null && item.minCents !== undefined && item.minCents < item.amountCents ? item.amountCents - item.minCents : 0), 0);
  if (cost.totalCents !== null) return cost.totalCents === 0 ? 'Free' : spread ? `${money(cost.totalCents - spread)}–${money(cost.totalCents)}` : money(cost.totalCents);
  return cost.knownSubtotalCents > 0 ? `${money(cost.knownSubtotalCents)} + ${cost.unknownRequired.join(', ').toLowerCase()}?` : 'Cost unknown';
}

/** Which Directions tab shows a planned way. */
export const travelOf = (kind: TripMode['kind']): Travel => (kind === 'public_transport' || kind === 'park_and_ride' || kind === 'ride_to_station' ? 'transit' : kind);

/** The short name on a way's chip: the lines ridden for public transport, else the mode. */
export function wayTitle(mode: TripMode): string {
  if (mode.kind === 'public_transport') return mode.lines.length ? mode.lines.slice(0, 3).join(' + ') : 'Public transport';
  if (mode.kind === 'park_and_ride') return 'Park&Ride';
  if (mode.kind === 'ride_to_station') return 'Taxi + train';
  return mode.title;
}

/** A route's points thinned to at most `max` (the server takes 80), keeping both ends. */
export function thinPath(points: Array<[number, number]>, max = 80): Array<{ lng: number; lat: number }> {
  const step = points.length <= max ? 1 : (points.length - 1) / (max - 1);
  const count = Math.min(points.length, max);
  return Array.from({ length: count }, (_, index) => {
    const [lng, lat] = points[Math.min(points.length - 1, Math.round(index * step))]!;
    return { lng, lat };
  });
}

const metresBetween = (a: { lng: number; lat: number }, b: [number, number]) => {
  const kx = Math.cos(((a.lat + b[1]) / 2) * (Math.PI / 180)) * 111_320;
  return Math.hypot((b[0] - a.lng) * kx, (b[1] - a.lat) * 110_540);
};

/** How far along a route a place is (metres from the start, by the nearest point of the line), and how far off it. */
export function alongRoute(place: { lng: number; lat: number }, geometry: Array<[number, number]>, along: number[]): { metresAlong: number; metresOff: number } {
  let best = { metresAlong: 0, metresOff: Infinity };
  geometry.forEach((point, index) => {
    const off = metresBetween(place, point);
    if (off < best.metresOff) best = { metresAlong: along[index] ?? 0, metresOff: off };
  });
  return best;
}

/** Trackwork notes for a list of journeys: which ones it touches, and whether others get around it. */
export function trackworkLabels(options: Array<Pick<TransitOption, 'trackwork'>>): string[] {
  const any = options.some((option) => option.trackwork);
  return options.map((option) => (option.trackwork ? 'Trackwork' : any ? 'Avoids trackwork' : ''));
}

/** "Soonest", "Quickest" and "Cheapest" among a list of journeys (a fare must be known to be cheapest). */
export function optionLabels(options: Array<Pick<TransitOption, 'totalMinutes' | 'fare' | 'departAt'>>): string[][] {
  if (!options.length) return [];
  const quickest = Math.min(...options.map((option) => option.totalMinutes));
  const fares = options.map((option) => option.fare.amountCents).filter((cents): cents is number => cents !== null);
  const cheapest = fares.length ? Math.min(...fares) : null;
  const soonest = Math.min(...options.map((option) => option.departAt));
  return options.map((option) => [
    ...(option.departAt === soonest ? ['Soonest'] : []),
    ...(option.totalMinutes === quickest ? ['Quickest'] : []),
    ...(cheapest !== null && option.fare.amountCents === cheapest && fares.length > 1 ? ['Cheapest'] : []),
  ]);
}

/** A planned public transport way as one option, for planners that give a single journey (the sample network). */
export function singleOption(mode: TripMode): TransitOption | null {
  const journey = mode.journey;
  if (!journey) return null;
  const fare = journey.cost.items.find((item) => item.kind === 'fare') ?? { kind: 'fare' as const, label: 'Fare', amountCents: null, certainty: 'UNKNOWN' as const, optional: false, explanation: 'No fare is known for this journey.' };
  const modes: TransitOption['modes'] = [];
  for (const leg of journey.legs) if (leg.mode !== 'walk' && leg.mode !== 'wait' && leg.mode !== 'drive' && leg.mode !== 'park' && leg.mode !== 'cycle' && !modes.includes(leg.mode)) modes.push(leg.mode);
  return { departAt: journey.departAt, arriveAt: journey.arriveAt, totalMinutes: journey.totalMinutes, legs: journey.legs, lines: mode.lines, modes, fare, disruptions: mode.disruptions, live: journey.legs.some((leg) => leg.state === 'LIVE'), trackwork: false };
}
