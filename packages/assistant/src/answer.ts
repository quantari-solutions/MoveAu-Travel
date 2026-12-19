import { CUISINE_LABELS, DIET_LABELS, type FoodPreferences, type FuelType, type LngLat, type OpalCard, type ParkingFacility, type ParkingOccupancy, type TrafficIncident, type TrafficSegment } from '@moveau/shared-types';
import type { TripBriefing, TripMode } from '@moveau/trips';
import type { AssistantIntent, AssistantPriority, AssistantQuery, FoodStatement } from './parse';
import { DEMO_HOME, resolvePlace, resolvePlaceExactly, type Place } from './places';
import { describeTime, resolveLocalTime } from './time';

/**
 * Calls the MoveAU API the way the app does. The assistant reads the same
 * endpoints as the screens, so it can never say something the app would not show.
 */
export type ApiCaller = (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<{ status: number; body: unknown }>;

export interface AssistantDefaults {
  fuelType: FuelType;
  litres: number;
  /** Litres per 100 km. */
  consumption: number;
}

export interface AssistantRun {
  text: string;
  query: AssistantQuery;
  engine: 'rules' | 'claude';
  call: ApiCaller;
  now: number;
  dataMode: 'demo' | 'live' | 'mixed';
  /** The traveller's position, only when they chose to share it. */
  near: LngLat | null;
  defaults: AssistantDefaults;
  /** The traveller's saved eating preferences, from their device; null when none are set. */
  food?: FoodPreferences | null;
  /** False when the traveller turned off food suggestions on trips. */
  suggestFood?: boolean;
  /** The traveller's Opal card, from their device, for fares on trips. Adult when not given. */
  opalCard?: OpalCard;
  notices?: string[];
}

export type AssistantStatus = 'ANSWERED' | 'NO_RESULTS' | 'NEEDS_PLACE' | 'UNKNOWN_PLACE' | 'NOT_AVAILABLE' | 'NOT_UNDERSTOOD';

export interface AssistantOption {
  kind: 'parking' | 'fuel' | 'journey' | 'incident';
  id: string;
  title: string;
  detail: string;
  location: LngLat | null;
  synthetic: boolean;
  best: boolean;
}

export interface AssistantAnswer {
  query: string;
  engine: 'rules' | 'claude';
  status: AssistantStatus;
  understood: {
    intent: AssistantIntent;
    summary: string;
    /** For a trip, the destination. */
    place: { name: string; location: LngLat } | null;
    placeSource: 'named' | 'your_location' | 'demo_home' | null;
    origin: { name: string; location: LngLat } | null;
    originSource: 'named' | 'your_location' | 'demo_home' | null;
    /** For a trip with more than one destination, the places after the first, in order. */
    stops: Array<{ name: string; location: LngLat }>;
    fuelType: FuelType | null;
    litres: number | null;
    priority: AssistantPriority | null;
    time: string | null;
  };
  /** Short and plain, for the screen. */
  answer: string;
  /** The same answer written to be read aloud. */
  speech: string;
  best: AssistantOption | null;
  options: AssistantOption[];
  suggestions: string[];
  notices: string[];
  /** The full trip briefing behind a trip answer (the first leg of a trip with stops). */
  trip: TripBriefing | null;
  /** Every leg of a trip with stops, first to last; null for a single trip. */
  trips: TripBriefing[] | null;
  /** Eating preferences heard in the request, for the app to save on the device. */
  preferences: FoodStatement | null;
}

// ---------------------------------------------------------------------------
// Response shapes this module reads (a subset of what the API returns).
// ---------------------------------------------------------------------------

interface ParkingItem {
  facility: ParkingFacility;
  occupancy: ParkingOccupancy | null;
  indicator: { label: string; description: string; almostFull: boolean };
  distanceMetres: number | null;
}
interface RankedStation {
  stationId: string;
  name: string;
  location: LngLat;
  centsPerLitre: number;
  detourKm: number;
  effectiveCostCents: number;
  savingsVersusNearestCents: number;
  synthetic?: boolean;
}
type Prediction =
  | { status: 'OK'; expectedAvailable: number; lowerAvailable: number; upperAvailable: number; confidence: 'low' | 'medium' | 'high'; sampleSize: number }
  | { status: 'INSUFFICIENT_DATA'; message: string };

type Fetched<T> = { ok: true; data: T; notices: string[] } | { ok: false; status: number; code: string; message: string };

async function get<T>(run: AssistantRun, path: string): Promise<Fetched<T>> {
  const response = await run.call('GET', path);
  const body = response.body as { data?: T; meta?: { notices?: string[] }; error?: { code?: string; message?: string } } | null;
  if (response.status >= 400 || !body || body.data === undefined) {
    return { ok: false, status: response.status, code: body?.error?.code ?? 'ERROR', message: body?.error?.message ?? `Request failed (${response.status}).` };
  }
  return { ok: true, data: body.data, notices: body.meta?.notices ?? [] };
}

// ---------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------

export const FUEL_SPOKEN: Record<FuelType, string> = { U91: 'unleaded 91', E10: 'E10', P95: 'premium 95', P98: 'premium 98', E85: 'E85', DL: 'diesel', PDL: 'premium diesel', LPG: 'LPG' };
export const PRIORITY_WORD: Record<AssistantPriority, string> = { fastest: 'Fastest', cheapest: 'Cheapest', fewest_transfers: 'Fewest changes', least_walking: 'Least walking', best_park_and_ride: 'Best Park&Ride option' };
export const INTENT_WORD: Record<AssistantIntent, string> = { find_parking: 'Parking', cheapest_fuel: 'Fuel', plan_trip: 'Trip', traffic: 'Traffic', set_food_preferences: 'Food preferences', unknown: 'Not sure' };
const SEVERITY_RANK: Record<TrafficIncident['severity'], number> = { major: 0, moderate: 1, minor: 2, unknown: 3 };

export function money(cents: number | null): string {
  if (cents === null || !Number.isFinite(cents)) return 'unknown';
  return `$${(Math.abs(cents) / 100).toFixed(2)}`;
}
function distanceText(metres: number | null): string {
  if (metres === null) return 'distance unknown';
  return metres < 1000 ? `${Math.max(10, Math.round(metres / 10) * 10)} m` : `${(metres / 1000).toFixed(1)} km`;
}
function minutesText(minutes: number): string {
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded} min`;
  const rest = rounded % 60;
  return rest ? `${Math.floor(rounded / 60)} h ${rest} min` : `${rounded / 60} h`;
}
function ago(iso: string | null | undefined, now: number): string {
  if (!iso) return 'at an unknown time';
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes)) return 'at an unknown time';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}
function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** The screen text, rewritten so a speech engine reads it naturally. */
export function toSpeech(text: string): string {
  return text
    .replace(/\[Demo\]\s*/g, '')
    .replace(/\s*\(([^()]*)\)/g, ', $1,')
    .replace(/\s*·\s*/g, ', ')
    .replace(/\s*→\s*/g, ' to ')
    .replace(/\$(\d+)\.00\b/g, '$1 dollars')
    .replace(/\bU91\b/g, 'unleaded 91')
    .replace(/\bP(9[58])\b/g, 'premium $1')
    .replace(/\bPDL\b/g, 'premium diesel')
    .replace(/\bDL\b/g, 'diesel')
    .replace(/Park&Ride/g, 'Park and Ride')
    .replace(/\bRd\b/g, 'Road')
    .replace(/\bHwy\b/g, 'Highway')
    .replace(/\bMwy\b/g, 'Motorway')
    .replace(/\bAve\b/g, 'Avenue')
    .replace(/\bPde\b/g, 'Parade')
    .replace(/(\d{1,2}):00 ([ap])m\b/g, '$1 $2m')
    .replace(/(\d) ([ap])m\b/g, (_, digit: string, letter: string) => `${digit} ${letter.toUpperCase()}M`)
    .replace(/&/g, ' and ')
    .replace(/\s*[–—]\s*/g, ', ')
    .replace(/~/g, 'about ')
    .replace(/(\d) c\/L\b/g, '$1 cents a litre')
    .replace(/(\d) km round trip\b/g, '$1 kilometre round trip')
    .replace(/(\d) km\b/g, '$1 kilometres')
    .replace(/(\d) m\b/g, '$1 metres')
    .replace(/\b1 min\b/g, '1 minute')
    .replace(/(\d) min\b/g, '$1 minutes')
    .replace(/\b1 h\b/g, '1 hour')
    .replace(/(\d) h\b/g, '$1 hours')
    .replace(/(\d) L\b/g, '$1 litres')
    .replace(/\bP(\d)\b/g, 'P $1')
    .replace(/,\s*([.,;:!?])/g, '$1')
    .replace(/,\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function haversineMetres(a: LngLat, b: LngLat): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

interface Where {
  /** How the place reads in a sentence: "Tallawong Station", "you". */
  label: string;
  name: string;
  location: LngLat;
  source: 'named' | 'your_location' | 'demo_home';
}

function placeLabel(place: Place): string {
  return place.kind === 'station' ? `${place.name} Station` : place.name;
}

/** `speech`, when set, is a shorter, spoken version of the answer: the screen shows the detail. */
type Outcome = Pick<AssistantAnswer, 'status' | 'answer' | 'best' | 'options'> & { notices?: string[]; suggestions?: string[]; trip?: TripBriefing; trips?: TripBriefing[]; speech?: string };

/** A place found by the server's place search (suburbs, stations, streets, businesses). */
interface FoundPlace {
  name: string;
  address?: string;
  location: LngLat;
  kind?: string | null;
}

/**
 * Finds a place by any name: the bundled stations and suburbs when the name is
 * exactly one of them, else MoveAU's place search (Transport for NSW, Google
 * Places when on, OpenStreetMap), which knows restaurants, shops, streets and
 * every suburb, else the closest-sounding bundled place. Null when nothing
 * matches: MoveAU never guesses a location.
 */
export async function findWhere(run: Pick<AssistantRun, 'call' | 'near'>, name: string | null | undefined): Promise<Where | null> {
  if (!name || !name.trim()) return null;
  const exact = resolvePlaceExactly(name);
  if (exact) return { label: placeLabel(exact), name: exact.name, location: exact.location, source: 'named' };
  try {
    const near = run.near ? `&lng=${run.near.lng}&lat=${run.near.lat}` : '';
    const found = await get<FoundPlace[]>(run as AssistantRun, `/places/search?q=${encodeURIComponent(name.trim())}${near}`);
    if (found.ok && found.data.length) {
      const wanted = name.trim().toLowerCase();
      // The place named outright beats a loose match, and a station of that name beats a street of it.
      const best = found.data.find((place) => place.name.toLowerCase() === wanted) ?? found.data.find((place) => place.name.toLowerCase().startsWith(wanted)) ?? found.data[0]!;
      const label = best.kind === 'station' && !/station/i.test(best.name) ? `${best.name} Station` : best.name;
      return { label, name: best.name, location: best.location, source: 'named' };
    }
  } catch {
    // The search is a convenience: the bundled places still answer.
  }
  const close = resolvePlace(name);
  return close ? { label: placeLabel(close), name: close.name, location: close.location, source: 'named' } : null;
}

// ---------------------------------------------------------------------------
// Parking
// ---------------------------------------------------------------------------

function parkingDetail(item: ParkingItem, now: number): string {
  const prices = item.facility.prices;
  const price = prices.confirmedFree ? 'Free' : prices.dailyMaxCents !== null ? `Up to ${money(prices.dailyMaxCents)} a day` : null;
  const reported = item.occupancy?.state === 'CONFIRMED_AVAILABLE' || item.occupancy?.state === 'CONFIRMED_OCCUPIED' ? ` (${ago(item.occupancy.source.observedAt, now)})` : '';
  return [distanceText(item.distanceMetres), `${item.indicator.description.replace(/\.$/, '')}${reported}`, price].filter(Boolean).join(' · ');
}

function parkingOption(item: ParkingItem, now: number, best: boolean): AssistantOption {
  return { kind: 'parking', id: item.facility.id, title: item.facility.name, detail: parkingDetail(item, now), location: item.facility.location, synthetic: item.facility.source.synthetic, best };
}

function hasLiveSpaces(item: ParkingItem): boolean {
  return item.occupancy?.state === 'CONFIRMED_AVAILABLE' && (item.occupancy.available ?? 0) > 0;
}
function stateWords(item: ParkingItem): string {
  if (item.occupancy?.state === 'CONFIRMED_OCCUPIED' || (item.occupancy?.state === 'CONFIRMED_AVAILABLE' && item.occupancy.available === 0)) return 'reported full';
  if (item.indicator.almostFull) return 'almost full';
  return 'without a live count';
}

async function answerParking(run: AssistantRun, where: Where): Promise<Outcome> {
  const categories = run.query.parkAndRideOnly ? '&categories=park_and_ride' : '';
  const notices: string[] = [];
  let items: ParkingItem[] = [];
  for (const radius of [3000, 12000]) {
    const result = await get<ParkingItem[]>(run, `/parking/nearby?lng=${where.location.lng}&lat=${where.location.lat}&radius=${radius}&limit=40${categories}`);
    if (!result.ok) return failed(result);
    items = result.data;
    notices.push(...result.notices);
    if (items.length) break;
  }
  if (!items.length) {
    return { status: 'NO_RESULTS', answer: `I can't find any ${run.query.parkAndRideOnly ? 'Park&Ride ' : ''}car parks within 12 km of ${where.label}. MoveAU only knows car parks from connected providers.`, best: null, options: [], notices };
  }

  if (run.query.time) {
    const { at, rolled } = resolveLocalTime(run.query.time, run.now);
    const when = describeTime(at, run.now);
    const candidates = items.filter((item) => item.facility.totalSpaces !== null).slice(0, 6);
    const predicted = await Promise.all(
      candidates.map(async (item) => {
        const result = await get<{ prediction: Prediction }>(run, `/parking/facilities/${encodeURIComponent(item.facility.id)}/prediction?arriveAt=${encodeURIComponent(new Date(at).toISOString())}`);
        if (result.ok) notices.push(...result.notices);
        return { item, prediction: result.ok ? result.data.prediction : null };
      }),
    );
    const usable = predicted.filter((entry): entry is { item: ParkingItem; prediction: Extract<Prediction, { status: 'OK' }> } => entry.prediction?.status === 'OK');
    if (rolled) notices.push(`That time has passed today, so this is for ${when}.`);
    if (!usable.length) {
      return {
        status: 'NO_RESULTS',
        answer: `I can't estimate spaces for ${when}: there isn't enough recorded history for the car parks near ${where.label} yet. Here is what they report now.`,
        best: null,
        options: items.slice(0, 5).map((item) => parkingOption(item, run.now, false)),
        notices,
      };
    }
    const roomy = usable.filter((entry) => entry.prediction.expectedAvailable >= 10);
    const byMostSpaces = (a: (typeof usable)[number], b: (typeof usable)[number]) => b.prediction.expectedAvailable - a.prediction.expectedAvailable;
    // Car parks within 500 m of the closest roomy one count as equally close; take the one expected to have most room.
    const closeBy = roomy.filter((entry) => (entry.item.distanceMetres ?? 0) <= (roomy[0]?.item.distanceMetres ?? 0) + 500);
    const chosen = [...closeBy].sort(byMostSpaces)[0] ?? [...usable].sort(byMostSpaces)[0]!;
    const p = chosen.prediction;
    const liveNow = hasLiveSpaces(chosen.item) ? ` Right now it reports ${chosen.item.occupancy!.available} free.` : '';
    const tight = roomy.length ? '' : ' Every car park nearby is expected to be nearly full, so allow time to look elsewhere.';
    const answer = `For ${when}, your best bet is ${chosen.item.facility.name}, ${distanceText(chosen.item.distanceMetres)} from ${where.label}. Expect about ${p.expectedAvailable} free spaces (likely ${p.lowerAvailable} to ${p.upperAvailable}). This is a ${p.confidence}-confidence estimate from past days, not a live count.${liveNow}${tight}`;
    const others = usable.filter((entry) => entry !== chosen).map((entry) => ({
      ...parkingOption(entry.item, run.now, false),
      detail: `${distanceText(entry.item.distanceMetres)} · about ${entry.prediction.expectedAvailable} expected free at ${when} (estimate)`,
    }));
    const best = { ...parkingOption(chosen.item, run.now, true), detail: `${distanceText(chosen.item.distanceMetres)} · about ${p.expectedAvailable} expected free at ${when} (estimate)` };
    return { status: 'ANSWERED', answer, best, options: [best, ...others].slice(0, 5), notices };
  }

  const live = items.filter(hasLiveSpaces);
  const nearest = items[0]!;
  if (!live.length) {
    const fullCount = items.filter((item) => stateWords(item) === 'reported full').length;
    const answer = `None of the car parks near ${where.label} reports free spaces right now.${fullCount ? ` ${plural(fullCount, 'car park')} ${fullCount === 1 ? 'is' : 'are'} reported full.` : ''} The closest is ${nearest.facility.name}, ${distanceText(nearest.distanceMetres)} away, ${stateWords(nearest)}.`;
    const best = parkingOption(nearest, run.now, true);
    return { status: 'ANSWERED', answer, best, options: [best, ...items.slice(1, 5).map((item) => parkingOption(item, run.now, false))], notices };
  }
  const firstLive = live[0]!;
  const roomyLive = live.filter((item) => !item.indicator.almostFull && (item.distanceMetres ?? 0) <= (firstLive.distanceMetres ?? 0) + 1500);
  const mostSpaces = (a: ParkingItem, b: ParkingItem) => (b.occupancy?.available ?? 0) - (a.occupancy?.available ?? 0);
  const chosen = [...roomyLive.filter((item) => (item.distanceMetres ?? 0) <= (roomyLive[0]?.distanceMetres ?? 0) + 500)].sort(mostSpaces)[0] ?? firstLive;
  const occupancy = chosen.occupancy!;
  let answer = `Best option: ${chosen.facility.name}, ${distanceText(chosen.distanceMetres)} from ${where.label}, with ${occupancy.approximate ? 'about ' : ''}${occupancy.available} spaces free (reported ${ago(occupancy.source.observedAt, run.now)}).`;
  if (chosen !== nearest) answer += ` The closer ${nearest.facility.name} is ${stateWords(nearest)}.`;
  const best = parkingOption(chosen, run.now, true);
  const rest = items.filter((item) => item !== chosen).slice(0, 4).map((item) => parkingOption(item, run.now, false));
  return { status: 'ANSWERED', answer, best, options: [best, ...rest], notices };
}

// ---------------------------------------------------------------------------
// Fuel
// ---------------------------------------------------------------------------

async function answerFuel(run: AssistantRun, where: Where): Promise<Outcome> {
  const fuelType = run.query.fuelType ?? run.defaults.fuelType;
  const litres = run.query.litres ?? run.defaults.litres;
  const notices: string[] = [];
  if (run.query.fuelType === null) notices.push(`Using your saved fuel type, ${FUEL_SPOKEN[fuelType]}.`);
  let stations: RankedStation[] = [];
  let radiusKm = 10;
  for (const radius of [10_000, 25_000]) {
    const result = await get<{ stations: RankedStation[] }>(run, `/fuel/cheapest?lng=${where.location.lng}&lat=${where.location.lat}&radius=${radius}&fuelType=${fuelType}&litres=${litres}&consumption=${run.defaults.consumption}&limit=30`);
    if (!result.ok) return failed(result);
    stations = result.data.stations;
    notices.push(...result.notices);
    radiusKm = radius / 1000;
    if (stations.length) break;
  }
  if (!stations.length) {
    return { status: 'NO_RESULTS', answer: `No current ${FUEL_SPOKEN[fuelType]} prices are reported within 25 km of ${where.label}.`, best: null, options: [], notices };
  }
  const option = (station: RankedStation, best: boolean): AssistantOption => ({
    kind: 'fuel', id: station.stationId, title: station.name, location: station.location, synthetic: station.synthetic ?? false, best,
    detail: `${station.centsPerLitre.toFixed(1)} c/L · ${money(station.effectiveCostCents)} for ${litres} L with the detour · ${station.detourKm} km round trip`,
  });
  const cheapest = stations[0]!;
  const nearest = [...stations].sort((a, b) => a.detourKm - b.detourKm)[0]!;
  let answer = `Cheapest ${FUEL_SPOKEN[fuelType]} within ${radiusKm} km of ${where.label}, counting the detour: ${cheapest.name} at ${cheapest.centsPerLitre.toFixed(1)} c/L. Filling ${litres} L comes to about ${money(cheapest.effectiveCostCents)}, including the fuel for a ${cheapest.detourKm} km round trip.`;
  answer += cheapest.stationId === nearest.stationId ? ' It is also the nearest station.' : cheapest.savingsVersusNearestCents > 0 ? ` That is ${money(cheapest.savingsVersusNearestCents)} less than the nearest station, ${nearest.name}.` : '';
  const best = option(cheapest, true);
  return { status: 'ANSWERED', answer, best, options: [best, ...stations.slice(1, 5).map((station) => option(station, false))], notices };
}

// ---------------------------------------------------------------------------
// Commute
// ---------------------------------------------------------------------------


const SPOKEN_LEAD: Record<AssistantPriority, string> = {
  fastest: 'the fastest way',
  cheapest: 'the cheapest way',
  fewest_transfers: 'the way with the fewest changes',
  least_walking: 'the way with the least walking',
  best_park_and_ride: 'the best Park&Ride option',
};
const SPOKEN_MODE: Record<TripMode['kind'], string> = { drive: 'to drive', public_transport: 'public transport', park_and_ride: 'Park&Ride', ride_to_station: 'a taxi or lift to the station', walk: 'to walk', cycle: 'to ride a bike' };
const SPOKEN_MODE_START: Record<TripMode['kind'], string> = { drive: 'Driving', public_transport: 'Public transport', park_and_ride: 'Park&Ride', ride_to_station: 'A taxi or lift to the station', walk: 'Walking', cycle: 'Cycling' };

/** Money as a person says it after "about": exact under $10, to the dollar above. */
function spokenMoney(cents: number): string {
  if (cents < 100) return `${cents} cents`;
  if (cents >= 1000) return `${Math.round(cents / 100)} dollars`;
  const dollars = Math.floor(cents / 100);
  const rest = cents % 100;
  return `${dollars} ${dollars === 1 ? 'dollar' : 'dollars'}${rest ? ` ${rest}` : ''}`;
}

function spokenCost(mode: TripMode): string {
  const cost = mode.journey!.cost;
  if (cost.totalCents === 0) return ", and it's free";
  if (cost.totalCents !== null) return ` and ${spokenMoney(cost.totalCents)}`;
  const unknown = cost.unknownRequired.map((label) => label.toLowerCase().replace(/ \(.*\)$/, '')).join(' and ');
  return cost.knownSubtotalCents > 0 ? ` and ${spokenMoney(cost.knownSubtotalCents)}, plus ${unknown}` : ". I don't know the cost yet";
}

function costText(mode: TripMode): string {
  const cost = mode.journey!.cost;
  if (cost.totalCents !== null) return cost.totalCents === 0 ? 'free' : money(cost.totalCents);
  const unknown = cost.unknownRequired.map((label) => label.toLowerCase().replace(/ \(.*\)$/, '')).join(' and ');
  return cost.knownSubtotalCents > 0 ? `${money(cost.knownSubtotalCents)} plus ${unknown} (not known)` : 'cost unknown';
}

function tripDetail(mode: TripMode): string {
  const journey = mode.journey!;
  const changes = mode.lines.length > 1 ? ` · ${plural(mode.lines.length - 1, 'change')}` : '';
  const delays = mode.disruptions.length ? ` · ${plural(mode.disruptions.length, 'disruption')}` : '';
  return `${minutesText(journey.totalMinutes)} · ${costText(mode)}${changes}${delays}`;
}

function pickMode(trip: TripBriefing, priority: AssistantPriority | null): TripMode | null {
  const usable = trip.modes.filter((mode) => mode.available && mode.journey && mode.kind !== 'cycle' && (mode.kind !== 'walk' || mode.journey.totalMinutes <= 25));
  const find = (kind: string | null) => usable.find((mode) => mode.kind === kind) ?? null;
  const fewest = (score: (mode: TripMode) => number) => [...usable].sort((a, b) => score(a) - score(b))[0] ?? null;
  switch (priority) {
    case 'fastest':
      return find(trip.fastest);
    case 'cheapest':
      return find(trip.cheapest) ?? find(trip.recommended);
    case 'fewest_transfers':
      return fewest((mode) => mode.journey!.transfers * 1000 + mode.journey!.totalMinutes);
    case 'least_walking':
      return fewest((mode) => mode.journey!.walkingMinutes * 1000 + mode.journey!.totalMinutes);
    case 'best_park_and_ride':
      return find('park_and_ride') ?? find(trip.recommended);
    default:
      return find(trip.recommended);
  }
}

const DRIVES: ReadonlySet<string> = new Set(['drive', 'park_and_ride']);

/** The time the traveller named, as an instant, with a notice when it had to roll to tomorrow. */
function askedTime(run: AssistantRun, notices: string[]): number | null {
  if (!run.query.time) return null;
  const resolved = resolveLocalTime(run.query.time, run.now);
  if (resolved.rolled) notices.push(`That time has passed today, so this is for ${describeTime(resolved.at, run.now)}.`);
  return resolved.at;
}

type Planned = { ok: true; trip: TripBriefing; notices: string[] } | { ok: false; outcome: Outcome };

/** Asks the server for one trip briefing between two places, leaving or arriving at `at`. */
async function planLeg(run: AssistantRun, from: Where, to: Where, at: number | null, timeKind: 'depart' | 'arrive', food: FoodPreferences | null): Promise<Planned> {
  const response = await run.call('POST', '/trips/plan', {
    from: { name: from.name, location: from.location },
    to: { name: to.name, location: to.location },
    ...(at !== null ? { at: new Date(at).toISOString(), timeKind } : {}),
    vehicle: { fuelType: run.defaults.fuelType, litres: run.defaults.litres, consumption: run.defaults.consumption },
    ...(food ? { food } : {}),
    suggestFood: run.suggestFood ?? true,
    ...(run.opalCard && run.opalCard !== 'adult' ? { opalCard: run.opalCard } : {}),
  });
  const body = response.body as { data?: TripBriefing; meta?: { notices?: string[] }; error?: { code?: string; message?: string } } | null;
  if (response.status >= 400 || !body?.data) return { ok: false, outcome: failed({ ok: false, status: response.status, code: body?.error?.code ?? 'ERROR', message: body?.error?.message ?? `Request failed (${response.status}).` }) };
  return { ok: true, trip: body.data, notices: [...(body.meta?.notices ?? []), ...body.data.notices] };
}

/** "9:15 am" without the day, for a time on the same day as another already said. */
const clockOf = (at: string | number, now: number) => describeTime(typeof at === 'string' ? Date.parse(at) : at, now).replace(/ (?:today|tomorrow|[A-Z][a-z]+day)$/, '');

/**
 * A trip with a stop on the way: "from Schofields to Parramatta, a 10 minute
 * break at Seven Hills, there by 10". The leg after the break is planned first
 * to arrive by the time asked; the break is taken off its departure, and the
 * first leg is planned to arrive by then. Leaving at a time plans the first leg
 * first and the second after the break. Both legs come from the server.
 */
async function answerTripVia(run: AssistantRun, from: Where, via: Where, to: Where, breakMinutes: number, food: FoodPreferences | null): Promise<Outcome> {
  const notices: string[] = [];
  const at = askedTime(run, notices);
  const timeKind = run.query.timeKind ?? 'arrive';
  const breakMs = breakMinutes * 60_000;
  const priority = run.query.priority;
  const same = (first: TripMode | null) => (trip: TripBriefing) => (first ? (trip.modes.find((mode) => mode.kind === first.kind && mode.available && mode.journey) ?? pickMode(trip, priority)) : pickMode(trip, priority));
  let first: { trip: TripBriefing; mode: TripMode };
  let second: { trip: TripBriefing; mode: TripMode };
  const failure = (leg: string) => ({ status: 'NO_RESULTS' as const, answer: `I couldn't plan the ${leg}. Try a different stop, or ask without the break.`, best: null, options: [], notices });
  if (at !== null && timeKind === 'arrive') {
    const last = await planLeg(run, via, to, at, 'arrive', food);
    if (!last.ok) return last.outcome;
    const lastMode = pickMode(last.trip, priority);
    if (!lastMode?.journey) return failure(`leg from ${via.label} to ${to.label}`);
    const leaveVia = lastMode.journey.departAt;
    const start = await planLeg(run, from, via, leaveVia - breakMs, 'arrive', food);
    if (!start.ok) return start.outcome;
    const startMode = same(lastMode)(start.trip);
    if (!startMode?.journey) return failure(`leg from ${from.label} to ${via.label}`);
    first = { trip: start.trip, mode: startMode };
    second = { trip: last.trip, mode: lastMode };
    notices.push(...start.notices, ...last.notices);
  } else {
    const start = await planLeg(run, from, via, at, 'depart', food);
    if (!start.ok) return start.outcome;
    const startMode = pickMode(start.trip, priority);
    if (!startMode?.journey) return failure(`leg from ${from.label} to ${via.label}`);
    const last = await planLeg(run, via, to, startMode.journey.arriveAt + breakMs, 'depart', food);
    if (!last.ok) return last.outcome;
    const lastMode = same(startMode)(last.trip);
    if (!lastMode?.journey) return failure(`leg from ${via.label} to ${to.label}`);
    first = { trip: start.trip, mode: startMode };
    second = { trip: last.trip, mode: lastMode };
    notices.push(...start.notices, ...last.notices);
  }
  const leg1 = first.mode.journey!;
  const leg2 = second.mode.journey!;
  const leave = describeTime(leg1.departAt, run.now);
  const reachVia = clockOf(leg1.arriveAt, run.now);
  const leaveVia = clockOf(leg2.departAt, run.now);
  const arrive = clockOf(leg2.arriveAt, run.now);
  const totalMinutes = Math.round((leg2.arriveAt - leg1.departAt) / 60_000);
  const cents = [first.mode, second.mode].map((mode) => mode.journey!.cost.totalCents);
  const cost = cents.every((value) => value !== null) ? money(cents.reduce((sum, value) => sum! + value!, 0)) : 'cost not fully known';
  const breakWords = breakMinutes ? `${breakMinutes} min break` : 'no break';
  const fromWords = from.label === 'you' ? 'where you are' : from.label;
  const how = first.mode.kind === second.mode.kind ? SPOKEN_MODE[first.mode.kind].replace(/^to /, '') : `${first.mode.title.toLowerCase()} then ${second.mode.title.toLowerCase()}`;
  const answer =
    `From ${fromWords} to ${to.label} via ${via.label} (${breakWords}), by ${how}. ` +
    `Leave ${fromWords} at ${leave} (${first.mode.title}, ${minutesText(leg1.totalMinutes)}), reach ${via.label} about ${reachVia}. ` +
    `After your break, leave ${via.label} at ${leaveVia} (${second.mode.title}, ${minutesText(leg2.totalMinutes)}) and arrive ${to.label} about ${arrive}. ` +
    `${minutesText(totalMinutes)} door to door, ${cost}.`;
  const disruptions = [...first.mode.disruptions, ...second.mode.disruptions];
  const heads = disruptions.length ? ` Heads up: ${disruptions[0]!.title}${disruptions.length > 1 ? ` (and ${plural(disruptions.length - 1, 'more disruption')})` : ''}.` : '';
  const option = (mode: TripMode, id: string, title: string, best: boolean): AssistantOption => ({ kind: 'journey', id, title, detail: tripDetail(mode), location: null, synthetic: mode.synthetic, best });
  const options = [option(first.mode, 'leg-1', `${from.name} → ${via.name}: ${first.mode.title}`, true), option(second.mode, 'leg-2', `${via.name} → ${to.name}: ${second.mode.title}`, false)];
  const spoken = [
    `To be at ${to.name} by ${arrive} with a ${breakWords} at ${via.name}, leave ${fromWords} at ${leave}.`,
    `You reach ${via.name} about ${reachVia}, leave again at ${leaveVia}, and arrive about ${arrive}. About ${minutesText(totalMinutes)} all up${cost.startsWith('$') ? `, ${cost}` : ''}.`,
    ...(disruptions.length ? [`Heads up: ${disruptions[0]!.title}.`] : []),
  ];
  return { status: 'ANSWERED', answer: answer + heads, best: options[0]!, options, notices, trip: first.trip, speech: spoken.join(' ') };
}

/**
 * A trip with more than one destination: "to Chatkazz in Harris Park, then
 * from there to Parramatta". Each leg is planned from where the one before
 * ends, leaving when it arrives (how long the traveller stays is theirs to
 * decide). With an arrive-by time the last leg is planned to arrive by it and
 * the earlier legs to be there in time; otherwise the first leg leaves now or
 * at the time asked. Every leg comes from the server.
 */
async function answerItinerary(run: AssistantRun, from: Where, places: Where[], food: FoodPreferences | null): Promise<Outcome> {
  const notices: string[] = [];
  const at = askedTime(run, notices);
  const timeKind = run.query.timeKind ?? 'depart';
  const priority = run.query.priority;
  const ends = [from, ...places];
  const legs: Array<{ from: Where; to: Where; trip: TripBriefing; mode: TripMode }> = [];
  const failure = (leg: string) => ({ status: 'NO_RESULTS' as const, answer: `I couldn't plan the leg ${leg}. Try a different place for that part.`, best: null, options: [], notices });
  if (at !== null && timeKind === 'arrive') {
    // Last leg first, each earlier one to arrive before the next leaves.
    let by = at;
    for (let index = ends.length - 1; index >= 1; index -= 1) {
      const planned = await planLeg(run, ends[index - 1]!, ends[index]!, by, 'arrive', food);
      if (!planned.ok) return planned.outcome;
      const mode = pickMode(planned.trip, priority);
      if (!mode?.journey) return failure(`from ${ends[index - 1]!.label} to ${ends[index]!.label}`);
      legs.unshift({ from: ends[index - 1]!, to: ends[index]!, trip: planned.trip, mode });
      notices.push(...planned.notices);
      by = mode.journey.departAt;
    }
  } else {
    let leave: number | null = at;
    for (let index = 1; index < ends.length; index += 1) {
      const planned = await planLeg(run, ends[index - 1]!, ends[index]!, leave, 'depart', food);
      if (!planned.ok) return planned.outcome;
      const mode = pickMode(planned.trip, priority);
      if (!mode?.journey) return failure(`from ${ends[index - 1]!.label} to ${ends[index]!.label}`);
      legs.push({ from: ends[index - 1]!, to: ends[index]!, trip: planned.trip, mode });
      notices.push(...planned.notices);
      leave = mode.journey.arriveAt;
    }
  }
  const first = legs[0]!;
  const last = legs[legs.length - 1]!;
  const fromWords = from.label === 'you' ? 'where you are' : from.label;
  const legWords = (leg: (typeof legs)[number], index: number) => {
    const journey = leg.mode.journey!;
    const start = index === 0 ? `Leave ${fromWords} at ${describeTime(journey.departAt, run.now)}` : `Then leave ${leg.from.label} at ${clockOf(journey.departAt, run.now)}`;
    return `${start}: ${leg.mode.title}, ${minutesText(journey.totalMinutes)}, ${costText(leg.mode)}, reach ${leg.to.label} about ${clockOf(journey.arriveAt, run.now)}.`;
  };
  const cents = legs.map((leg) => leg.mode.journey!.cost.totalCents);
  const cost = cents.every((value) => value !== null) ? money(cents.reduce((sum, value) => sum! + value!, 0)) : 'cost not fully known';
  const totalMinutes = Math.round((last.mode.journey!.arriveAt - first.mode.journey!.departAt) / 60_000);
  const route = `${fromWords} to ${places.map((place) => place.label).join(', then ')}`;
  const answer = `From ${route}, in ${legs.length} legs. ${legs.map(legWords).join(' ')} ${minutesText(totalMinutes)} door to door if you move straight on, ${cost}.`;
  const disruptions = legs.flatMap((leg) => leg.mode.disruptions);
  const heads = disruptions.length ? ` Heads up: ${disruptions[0]!.title}${disruptions.length > 1 ? ` (and ${plural(disruptions.length - 1, 'more disruption')})` : ''}.` : '';
  const options = legs.map((leg, index) => ({ kind: 'journey' as const, id: `leg-${index + 1}`, title: `${leg.from.name} → ${leg.to.name}: ${leg.mode.title}`, detail: tripDetail(leg.mode), location: null, synthetic: leg.mode.synthetic, best: index === 0 }));
  const spokenLeg = (leg: (typeof legs)[number], index: number) => {
    const journey = leg.mode.journey!;
    const how = SPOKEN_MODE[leg.mode.kind].replace(/^to /, '');
    return index === 0
      ? `First, ${fromWords} to ${leg.to.name} by ${how}: about ${minutesText(journey.totalMinutes)}, leaving at ${describeTime(journey.departAt, run.now)}.`
      : `Then ${leg.to.name} by ${how}: about ${minutesText(journey.totalMinutes)} from ${leg.from.name}.`;
  };
  const spoken = [
    `I've planned ${legs.length} legs.`,
    ...legs.map(spokenLeg),
    `You'd be at ${last.to.name} about ${clockOf(last.mode.journey!.arriveAt, run.now)} if you go straight on${cost.startsWith('$') ? `, ${cost} all up` : ''}.`,
    ...(disruptions.length ? [`Heads up: ${disruptions[0]!.title}.`] : []),
    'The first leg is on the Public Transport tab; tap Next leg for the rest.',
  ];
  return { status: 'ANSWERED', answer: answer + heads, best: options[0]!, options, notices, trip: first.trip, trips: legs.map((leg) => leg.trip), speech: spoken.join(' ') };
}

async function answerTrip(run: AssistantRun, from: Where, to: Where, food: FoodPreferences | null): Promise<Outcome> {
  const notices: string[] = [];
  const at = askedTime(run, notices);
  const timeKind = run.query.timeKind ?? 'arrive';
  const planned = await planLeg(run, from, to, at, timeKind, food);
  if (!planned.ok) return planned.outcome;
  const trip = planned.trip;
  notices.push(...planned.notices);
  const chosen = pickMode(trip, run.query.priority);
  const route = `${from.label === 'you' ? 'From you' : `From ${from.label}`} to ${to.label}`;
  if (!chosen) {
    return { status: 'NO_RESULTS', answer: `${route}: I couldn't plan a way to make this trip. ${trip.modes.map((mode) => mode.reason).filter(Boolean)[0] ?? ''}`.trim(), best: null, options: [], notices, trip };
  }
  const journey = chosen.journey!;
  const word = run.query.priority ? PRIORITY_WORD[run.query.priority] : 'Best';
  let answer = `${route}. ${word}: ${chosen.title}, ${minutesText(journey.totalMinutes)}, ${costText(chosen)}.`;
  if (at !== null && timeKind === 'arrive') answer += ` Leave at ${describeTime(journey.departAt, run.now)} to arrive by ${describeTime(journey.arriveAt, run.now)}.`;
  else if (at !== null) answer += ` Leaving at ${describeTime(journey.departAt, run.now)}, you arrive about ${describeTime(journey.arriveAt, run.now)}.`;
  if (!run.query.priority && trip.recommended === chosen.kind && trip.fastest !== chosen.kind) answer += ` ${trip.recommendation}`;
  if (chosen.parkAndRide) answer += chosen.parkAndRide.availableSpaces !== null ? ` ${chosen.parkAndRide.name} reports ${chosen.parkAndRide.availableSpaces} spaces free.` : ' Park&Ride availability is unknown right now.';
  const others = trip.modes.filter((mode) => mode !== chosen && mode.available && mode.journey && (mode.kind !== 'walk' || mode.journey.totalMinutes <= 60));
  if (others.length) answer += ` Other ways: ${others.map((mode) => `${mode.kind === 'public_transport' ? 'public transport' : mode.kind === 'park_and_ride' ? 'Park&Ride' : mode.kind === 'ride_to_station' ? 'a taxi or lift to the station' : mode.title.toLowerCase()} ${minutesText(mode.journey!.totalMinutes)}`).join(', ')}.`;
  const disruptions = chosen.disruptions.length ? chosen.disruptions : [];
  if (disruptions.length) {
    const top = [...disruptions].sort((a, b) => Number(b.isClosure || b.severity === 'major' || b.severity === 'severe') - Number(a.isClosure || a.severity === 'major' || a.severity === 'severe'))[0]!;
    answer += ` Heads up: ${top.title}${top.detail ? `. ${top.detail}` : ''}${disruptions.length > 1 ? ` (and ${plural(disruptions.length - 1, 'more disruption')})` : ''}.`.replace(/\.\./g, '.');
  } else if (DRIVES.has(chosen.kind) || chosen.kind === 'public_transport') {
    answer += ' No disruptions are reported on the way.';
  }
  const driving = DRIVES.has(chosen.kind);
  const fuel = trip.fuel?.picks[0];
  if (driving && fuel) answer += ` Cheapest ${trip.fuel!.fuelType} on the way: ${fuel.name}, ${fuel.centsPerLitre} c/L${fuel.detourKm > 0.2 ? `, ${fuel.detourKm} km extra` : ''}.`;
  const meal = chosen.kind === 'drive' ? trip.food?.onTheWay[0] : trip.food?.nearDestination[0];
  if (meal) answer += ` To eat ${chosen.kind === 'drive' ? 'on the way' : `near ${to.label}`}: ${meal.place.name}${meal.why[0] ? ` (${meal.why[0]})` : ''}.`;
  if (chosen.kind === 'drive') {
    const { closest, cheapest } = trip.parking;
    if (closest) answer += ` Parking: ${closest.name} is closest with ${closest.availableSpaces} spaces free, ${minutesText(closest.walkingMinutes)} walk.`;
    if (cheapest && cheapest.facilityId !== closest?.facilityId) answer += ` Cheapest is ${cheapest.name} at ${money(cheapest.dayCostCents)} (${cheapest.priceBasis.toLowerCase()}).`;
    else if (cheapest) answer += ` It is also the cheapest, ${money(cheapest.dayCostCents)} (${cheapest.priceBasis.toLowerCase()}).`;
  }
  const option = (mode: TripMode): AssistantOption => ({ kind: 'journey', id: mode.kind, title: mode.title, detail: tripDetail(mode), location: null, synthetic: mode.synthetic, best: mode === chosen });
  const best = option(chosen);

  // Said aloud, the answer is what a person would say: the best way, the next best, anything to watch for. The rest stays on screen.
  const spoken = [
    `${from.label === 'you' ? 'From where you are' : `From ${from.name}`} to ${to.name}, ${run.query.priority ? SPOKEN_LEAD[run.query.priority] : 'your best option'} is ${SPOKEN_MODE[chosen.kind]}: about ${minutesText(journey.totalMinutes)}${spokenCost(chosen)}.`,
  ];
  if (at !== null) {
    const leave = describeTime(journey.departAt, run.now);
    const day = leave.slice(leave.lastIndexOf(' '));
    const arrive = describeTime(journey.arriveAt, run.now).replace(day, '');
    spoken.push(timeKind === 'arrive' ? `Leave at ${leave} to get there by ${arrive}.` : `Leave at ${leave} and you'll be there about ${arrive}.`);
  }
  const next = others[0];
  if (next) spoken.push(`${SPOKEN_MODE_START[next.kind]} takes about ${minutesText(next.journey!.totalMinutes)}.`);
  if (disruptions.length) spoken.push(`Heads up: ${disruptions.find((item) => item.isClosure || item.severity === 'major' || item.severity === 'severe')?.title ?? disruptions[0]!.title}.`);
  else if (DRIVES.has(chosen.kind) || chosen.kind === 'public_transport') spoken.push('Nothing is reported on the way.');
  const extras = [driving && fuel ? 'fuel' : null, meal ? 'food' : null, chosen.kind === 'drive' && (trip.parking.closest || trip.parking.cheapest) ? 'parking' : null].filter((item): item is string => item !== null);
  if (extras.length) spoken.push(`I've put the ${extras.length > 1 ? `${extras.slice(0, -1).join(', ')} and ${extras.at(-1)}` : extras[0]} options on screen.`);
  return { status: 'ANSWERED', answer, best, options: [best, ...others.map(option)], notices, trip, speech: spoken.join(' ') };
}

/** Adds what the traveller just said to their saved food preferences. Saying you like a cuisine lifts an earlier "avoid", and the other way round. */
export function mergeFood(saved: FoodPreferences | null | undefined, said: FoodStatement | null): FoodPreferences | null {
  if (!said) return saved ?? null;
  const base = saved ?? { diets: [], likes: [], avoid: [], maxPriceLevel: null };
  const avoid = [...new Set([...base.avoid.filter((cuisine) => !said.likes.includes(cuisine)), ...said.avoid])];
  return {
    diets: [...new Set([...base.diets, ...said.diets])],
    likes: [...new Set([...base.likes.filter((cuisine) => !said.avoid.includes(cuisine)), ...said.likes])],
    avoid,
    maxPriceLevel: said.maxPriceLevel ?? base.maxPriceLevel,
  };
}

export function describeFood(food: FoodStatement): string {
  const parts: string[] = [];
  if (food.diets.length) parts.push(food.diets.map((diet) => DIET_LABELS[diet].toLowerCase()).join(' and '));
  if (food.likes.length) parts.push(`you like ${food.likes.map((cuisine) => CUISINE_LABELS[cuisine]).join(', ')}`);
  if (food.avoid.length) parts.push(`no ${food.avoid.map((cuisine) => CUISINE_LABELS[cuisine]).join(', ')}`);
  if (food.maxPriceLevel !== null) parts.push(food.maxPriceLevel <= 2 ? 'cheap eats' : 'nothing too expensive');
  return parts.join('; ');
}

// ---------------------------------------------------------------------------
// Traffic
// ---------------------------------------------------------------------------

async function answerTraffic(run: AssistantRun, where: Where | null): Promise<Outcome> {
  const [incidents, flow] = await Promise.all([get<TrafficIncident[]>(run, '/traffic/incidents'), get<{ segments: TrafficSegment[] }>(run, '/traffic/flow')]);
  if (!incidents.ok) return failed(incidents);
  const notices = [...incidents.notices, 'Only incidents reported by connected providers are listed. A short list does not guarantee clear roads.'];
  const radius = 10_000;
  const distance = (point: LngLat) => (where ? haversineMetres(where.location, point) : null);
  const nearby = incidents.data
    .map((incident) => ({ incident, metres: distance(incident.location) }))
    .filter((entry) => entry.metres === null || entry.metres <= radius)
    .sort((a, b) => Number(b.incident.isClosure) - Number(a.incident.isClosure) || SEVERITY_RANK[a.incident.severity] - SEVERITY_RANK[b.incident.severity] || (a.metres ?? 0) - (b.metres ?? 0));
  const within = where ? `within 10 km of ${where.label}` : 'in the area MoveAU covers';
  const slow = flow.ok
    ? [...new Set(flow.data.segments.filter((segment) => (segment.level === 'HEAVY' || segment.level === 'SEVERE') && (!where || segment.geometry.some((point) => haversineMetres(where.location, point) <= radius))).map((segment) => segment.roadName))]
    : [];
  const slowText = slow.length ? ` Heavy traffic is reported on ${slow.join(' and ')}.` : '';
  if (!nearby.length) {
    return { status: 'ANSWERED', answer: `No incidents are reported ${within}.${slowText}`, best: null, options: [], notices };
  }
  const option = ({ incident, metres }: (typeof nearby)[number], best: boolean): AssistantOption => ({
    kind: 'incident', id: incident.id, title: incident.title, location: incident.location, synthetic: incident.sources.some((source) => source.synthetic), best,
    detail: [incident.isClosure ? 'Road closed' : `${incident.severity === 'unknown' ? 'Severity unknown' : `${incident.severity[0]!.toUpperCase()}${incident.severity.slice(1)}`}`, incident.roads[0], metres !== null ? `${distanceText(metres)} away` : null].filter(Boolean).join(' · '),
  });
  const top = nearby[0]!;
  const clearance = top.incident.expectedClearanceAt ? ` Expected to clear ${describeTime(Date.parse(top.incident.expectedClearanceAt), run.now)}.` : '';
  const answer = `${plural(nearby.length, 'incident')} reported ${within}. Most serious: ${top.incident.title}.${top.incident.description ? ` ${top.incident.description}` : ''}${clearance}${slowText}`;
  const best = option(top, true);
  return { status: 'ANSWERED', answer, best, options: [best, ...nearby.slice(1, 5).map((entry) => option(entry, false))], notices };
}

function failed(result: Extract<Fetched<unknown>, { ok: false }>): Outcome {
  if (result.code === 'NOT_AVAILABLE') return { status: 'NOT_AVAILABLE', answer: result.message, best: null, options: [] };
  return { status: 'NO_RESULTS', answer: `I couldn't get that from MoveAU just now (${result.message}). Please try again.`, best: null, options: [] };
}

// ---------------------------------------------------------------------------

const EXAMPLES = ['From Kellyville to Parramatta', 'Where can I park at Tallawong at 8am tomorrow?', 'Cheapest E10 near Castle Hill', 'Any traffic near Glenhaven?'];

function suggestionsFor(intent: AssistantIntent, place: string | null): string[] {
  const at = place ?? 'Tallawong';
  switch (intent) {
    case 'find_parking':
      return [`Parking at ${at} at 8am tomorrow`, `Cheapest fuel near ${at}`, `Traffic near ${at}`];
    case 'cheapest_fuel':
      return [`Cheapest diesel near ${at}`, `Parking at ${at}`, `Traffic near ${at}`];
    case 'plan_trip':
      return [`Cheapest way to ${place ?? 'the city'}`, `Fastest way to ${place ?? 'Martin Place'} by 9am`, 'From Castle Hill to Chatswood'];
    case 'set_food_preferences':
      return ['Fastest way to Chatswood', 'From Rouse Hill to Martin Place', 'From Kellyville to Parramatta'];
    case 'traffic':
      return [`Parking at ${at}`, 'Fastest way to Martin Place', `Cheapest fuel near ${at}`];
    default:
      return EXAMPLES;
  }
}

function summaryOf(run: AssistantRun, where: Where | null, origin: Where | null, time: string | null): string {
  const q = run.query;
  const parts: string[] = [INTENT_WORD[q.intent]];
  if (q.intent === 'cheapest_fuel') parts.push(FUEL_SPOKEN[q.fuelType ?? run.defaults.fuelType], `${q.litres ?? run.defaults.litres} L`);
  if (q.intent === 'plan_trip' && q.priority) parts.push(PRIORITY_WORD[q.priority].toLowerCase());
  if (q.intent === 'find_parking' && q.parkAndRideOnly) parts.push('Park&Ride only');
  const label = (place: Where) => (place.source === 'your_location' ? 'your location' : `${place.label}${place.source === 'demo_home' ? ' (demo home)' : ''}`);
  if (q.intent === 'plan_trip') {
    if (origin) parts.push(`from ${label(origin)}`);
    if (where) parts.push(`to ${where.label}`);
    if (q.via) parts.push(`via ${resolvePlace(q.via.place) ? placeLabel(resolvePlace(q.via.place)!) : q.via.place}${q.via.minutes ? ` (${q.via.minutes} min break)` : ''}`);
    for (const stop of q.stops ?? []) parts.push(`then ${stop}`);
  } else if (where) parts.push(where.source === 'your_location' ? 'near you' : `near ${label(where)}`);
  if (time) parts.push(q.intent === 'plan_trip' ? `${q.timeKind === 'depart' ? 'leave' : 'arrive by'} ${time}` : time);
  if (q.food) parts.push(describeFood(q.food));
  return parts.join(' · ');
}

/**
 * Answers one request from MoveAU data. Every number in the answer comes
 * from an API response; when the data is missing the answer says so.
 */
export async function runAssistant(run: AssistantRun): Promise<AssistantAnswer> {
  const q = run.query;
  const notices = [...(run.notices ?? [])];
  const trip = q.intent === 'plan_trip';
  // Every place named is looked up: the bundled list first, then the place search for restaurants, shops and any suburb.
  const [foundPlace, foundOrigin, foundVia, ...foundStops] = await Promise.all([
    q.place && q.intent !== 'unknown' && q.intent !== 'set_food_preferences' ? findWhere(run, q.place) : Promise.resolve(null),
    trip && q.origin ? findWhere(run, q.origin) : Promise.resolve(null),
    trip && q.via ? findWhere(run, q.via.place) : Promise.resolve(null),
    ...(trip ? (q.stops ?? []).map((stop) => findWhere(run, stop)) : []),
  ]);
  const named = foundPlace ? ({ name: foundPlace.name, kind: /station$/i.test(foundPlace.label) ? 'station' : 'suburb', location: foundPlace.location, aliases: [] } as Place) : null;
  const demoHome = (why: string): Where => {
    notices.push(why);
    return { label: placeLabel(DEMO_HOME), name: DEMO_HOME.name, location: DEMO_HOME.location, source: 'demo_home' };
  };
  let where: Where | null = null;
  let origin: Where | null = null;
  if (foundPlace) where = foundPlace;
  else if (q.place || trip) where = null;
  else if (run.near) where = { label: 'you', name: 'your location', location: run.near, source: 'your_location' };
  else if (run.dataMode !== 'live' && (q.intent === 'find_parking' || q.intent === 'cheapest_fuel')) {
    where = demoHome(`No place was named and your location isn't shared, so I used ${placeLabel(DEMO_HOME)}, the demo home.`);
  }
  const namedOrigin = foundOrigin;
  if (trip && !q.place && !where && run.dataMode !== 'live') {
    const city = resolvePlace('Martin Place')!;
    where = { label: placeLabel(city), name: city.name, location: city.location, source: 'demo_home' };
    notices.push('No destination was named, so I used Martin Place, where the demo commute goes.');
  }
  if (trip && namedOrigin) origin = namedOrigin;
  else if (trip && !q.origin && run.near) origin = { label: 'you', name: 'Your location', location: run.near, source: 'your_location' };
  else if (trip && !q.origin && run.dataMode !== 'live') origin = demoHome(`No start was named and your location isn't shared, so I started from ${placeLabel(DEMO_HOME)}, the demo home.`);
  const timeText = q.time && (q.intent === 'find_parking' || trip) ? describeTime(resolveLocalTime(q.time, run.now).at, run.now) : null;
  const food = mergeFood(run.food, q.food);

  let result: Outcome;
  if (q.intent === 'unknown') {
    result = { status: 'NOT_UNDERSTOOD', answer: "Sorry, I didn't catch what you need. I can plan a trip, find parking or the cheapest fuel, check traffic, or note what you like to eat.", best: null, options: [] };
  } else if (q.intent === 'set_food_preferences') {
    result = {
      status: 'ANSWERED', best: null, options: [],
      answer: `Got it: ${describeFood(q.food!)}. I'll use this when I suggest food on your trips. It's kept on this device only.`,
    };
  } else if (q.place && !named) {
    result = { status: 'UNKNOWN_PLACE', answer: `I don't know where "${q.place}" is yet. I know Sydney's Metro North West stations, some train stations, nearby suburbs and a few city centres.`, best: null, options: [] };
  } else if (trip && q.origin && !namedOrigin) {
    result = { status: 'UNKNOWN_PLACE', answer: `I don't know where "${q.origin}" is yet. Name a station or suburb to start from, or share your location.`, best: null, options: [] };
  } else if (trip && q.via && !foundVia) {
    result = { status: 'UNKNOWN_PLACE', answer: `I don't know where "${q.via.place}" is yet, so I can't plan the stop there. Name a station or suburb on the way.`, best: null, options: [] };
  } else if (trip && foundStops.some((stop) => stop === null)) {
    const missing = (q.stops ?? [])[foundStops.findIndex((stop) => stop === null)];
    result = { status: 'UNKNOWN_PLACE', answer: `I don't know where "${missing}" is yet. Name a station, suburb or place to go on to.`, best: null, options: [] };
  } else if (q.intent === 'find_parking') {
    result = where ? await answerParking(run, where) : needsPlace('parking');
  } else if (q.intent === 'cheapest_fuel') {
    result = where ? await answerFuel(run, where) : needsPlace('fuel');
  } else if (trip) {
    if (!where) result = { status: 'NEEDS_PLACE', answer: 'Where are you going? Name a station or suburb, for example "fastest way to Chatswood".', best: null, options: [] };
    else if (!origin) result = { status: 'NEEDS_PLACE', answer: `Where are you starting from? Say "from Kellyville to ${where.name}", or share your location.`, best: null, options: [] };
    else if (haversineMetres(origin.location, where.location) < 300) result = { status: 'NO_RESULTS', answer: `You're already at ${where.label}.`, best: null, options: [] };
    else if (foundStops.length) result = await answerItinerary(run, origin, [where, ...(foundStops as Where[])], food);
    else if (q.via) result = await answerTripVia(run, origin, foundVia!, where, q.via.minutes, food);
    else result = await answerTrip(run, origin, where, food);
  } else {
    result = await answerTraffic(run, where && where.source !== 'demo_home' ? where : null);
  }

  const synthetic = result.options.some((option) => option.synthetic) || result.trip?.synthetic === true;
  const speech = `${toSpeech(result.speech ?? result.answer)}${synthetic ? ' This is demonstration data, not live.' : ''}`;
  return {
    query: run.text,
    engine: run.engine,
    status: result.status,
    understood: {
      intent: q.intent,
      summary: summaryOf(run, where, origin, timeText),
      place: where ? { name: where.name, location: where.location } : null,
      placeSource: where?.source ?? null,
      origin: origin ? { name: origin.name, location: origin.location } : null,
      originSource: origin?.source ?? null,
      stops: trip ? (foundStops.filter((stop): stop is Where => stop !== null)).map((stop) => ({ name: stop.name, location: stop.location })) : [],
      fuelType: q.intent === 'cheapest_fuel' ? (q.fuelType ?? run.defaults.fuelType) : null,
      litres: q.intent === 'cheapest_fuel' ? (q.litres ?? run.defaults.litres) : null,
      priority: trip ? q.priority : null,
      time: timeText,
    },
    answer: result.answer,
    speech,
    best: result.best,
    options: result.options,
    suggestions: result.suggestions ?? suggestionsFor(q.intent, named?.name ?? null),
    notices: [...new Set([...notices, ...(result.notices ?? [])])],
    trip: result.trip ?? null,
    trips: result.trips ?? null,
    preferences: q.food,
  };
}

function needsPlace(what: string): Outcome {
  return { status: 'NEEDS_PLACE', answer: `Where should I look for ${what}? Name a station or suburb, for example "${what} near Kellyville", or share your location.`, best: null, options: [] };
}
