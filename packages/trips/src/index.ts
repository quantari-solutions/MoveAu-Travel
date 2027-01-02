import { drivingFuelCents } from '@moveau/cost-engine';
import { classifyFuelPrice, effectivePrice, rankStations } from '@moveau/fuel';
import {
  compareJourneys,
  distanceToSegment,
  estimateCycle,
  estimateDrive,
  estimateWalk,
  fareCents,
  localClock,
  routeTransit,
  straightMetres,
  type EvaluatedJourney,
  type JourneyOptionInput,
  type Ride,
  type TransitNetwork,
} from '@moveau/journey-planner';
import { walkingMinutes } from '@moveau/parking';
import {
  CUISINE_LABELS,
  DIET_LABELS,
  OPAL_CARD_LABELS,
  type CostItem,
  type DataState,
  type FoodPlace,
  type FoodPreferences,
  type FuelPrice,
  type FuelStation,
  type FuelType,
  type JourneyLeg,
  type LegMode,
  type LngLat,
  type OpalCard,
  type OpeningPeriod,
  type ParkingAvailabilityState,
  type LegStop,
  type ParkingCategory,
  type ParkingFacility,
  type ParkingOccupancy,
  type ServiceAlert,
  type TrafficIncident,
  type TrafficSegment,
} from '@moveau/shared-types';

/**
 * A trip briefing: every way to make a trip with its time and cost, what
 * might delay each one, and the extras that suit it: fuel on the way when
 * driving, something to eat, and parking at the destination.
 * Pure: the caller gathers the data; nothing here fetches or guesses data.
 */

export type TripModeKind = 'drive' | 'public_transport' | 'park_and_ride' | 'ride_to_station' | 'walk' | 'cycle';
export const TRIP_MODE_KINDS: TripModeKind[] = ['drive', 'public_transport', 'park_and_ride', 'ride_to_station', 'walk', 'cycle'];

export interface TripPlace {
  name: string;
  location: LngLat;
}

export interface Vehicle {
  fuelType: FuelType;
  litres: number;
  consumption: number;
}

export interface TripRequest {
  from: TripPlace;
  to: TripPlace;
  /** Epoch ms: when to leave, or when to arrive by. */
  at: number;
  timeKind: 'depart' | 'arrive';
  vehicle: Vehicle;
  /** Null: suggest places without filtering. */
  food: FoodPreferences | null;
  suggestFood: boolean;
  /** The Opal card to price public transport for. Adult when not given. */
  opalCard?: OpalCard;
}

export interface ParkingRecordLike {
  facility: ParkingFacility;
  occupancy: ParkingOccupancy | null;
}

export interface FuelRecordLike {
  station: FuelStation;
  prices: FuelPrice[];
}

/** A curated option (the demo commute) used in place of a generated one. */
export interface CuratedOption {
  kind: TripModeKind;
  option: JourneyOptionInput;
  rides: Ride[];
  parkAndRide?: TripMode['parkAndRide'];
}

/** One leg of a live public transport journey. Times are epoch ms. */
export interface LiveLeg {
  mode: JourneyLeg['mode'];
  label: string;
  startAt: number;
  endAt: number;
  distanceKm: number | null;
  /** The line, e.g. "T1", for a ride; null for walking. */
  line: string | null;
  /** True when the times come from real-time tracking, not only the timetable. */
  live: boolean;
  /** The stops at each end, and their platform, stand or wharf when the planner names one. */
  from?: string | null;
  to?: string | null;
  fromPlatform?: string | null;
  toPlatform?: string | null;
  /** Minutes behind the timetable at departure when tracked (0 on time); null when not tracked. */
  lateMinutes?: number | null;
  /** Where the leg starts and ends on the map, and the line it follows, when the planner gives them. */
  fromLocation?: LngLat | null;
  toLocation?: LngLat | null;
  path?: LngLat[];
  /** For a ride: its destination sign, and the stops it calls at from boarding to getting off. */
  towards?: string | null;
  stops?: LegStop[];
  /** The adult Opal fare for this ride, in cents, when the planner prices it on its own. */
  fareCents?: number | null;
}

export interface LiveAlert {
  id: string;
  title: string;
  detail: string | null;
  severity: TripDisruption['severity'];
}

/** A public transport journey from a live journey planner (Transport for NSW). */
export interface LiveTransitJourney {
  departAt: number;
  arriveAt: number;
  legs: LiveLeg[];
  lines: string[];
  /** Adult fare in cents, as the planner gives it; null when it gives none. */
  fareCents: number | null;
  /**
   * The Opal fare for each card type, which MoveAU works out from TfNSW's
   * published fares: a range when the band or peak isn't certain, null amounts
   * (with the reason) when part of the trip isn't on Opal.
   */
  fareEstimates?: Record<OpalCard, { minCents: number | null; maxCents: number | null; explanation: string }> | null;
  /** Alerts the planner attaches to the legs of this journey. */
  alerts: LiveAlert[];
  /** Late-running services, as reported in real time. */
  delays: Array<{ line: string; from: string; minutes: number }>;
}

export interface LiveTransit {
  journeys: LiveTransitJourney[];
  /** Why there are no journeys, when there are none. */
  gap: string | null;
}

export interface RoadTime {
  km: number;
  minutes: number;
  /** 'route': from a road routing engine; 'estimate': from the straight-line distance. */
  source: 'route' | 'estimate';
}

/** Drive to a Park&Ride car park, then a live public transport journey from it. */
export interface LiveParkAndRide {
  facilityId: string;
  name: string;
  location: LngLat;
  availableSpaces: number | null;
  state: DataState;
  drive: RoadTime;
  journey: LiveTransitJourney;
}

/** A station worth a taxi or a lift: the ride to it by road, then the live journey from it. No car park is needed. */
export interface LiveRideToStation {
  name: string;
  location: LngLat;
  drive: RoadTime;
  journey: LiveTransitJourney;
}

export interface TripData {
  now: number;
  /**
   * Live public transport from a journey planner. When set, it is used for
   * public transport and Park&Ride instead of `network`.
   */
  live?: { transit: LiveTransit; parkAndRide: LiveParkAndRide | null; parkAndRideGap: string | null; rideToStation?: LiveRideToStation | null; rideToStationGap?: string | null } | null;
  /** Road routes for driving, walking and cycling. A missing one falls back to a distance estimate. */
  roads?: Partial<Record<'drive' | 'walk' | 'cycle', RoadTime>>;
  /** Null when no public transport source can plan trips; `networkGap` says why. */
  network: TransitNetwork | null;
  networkGap: string;
  /** Park&Ride car parks near the origin. */
  parkAndRide: ParkingRecordLike[];
  /** Car parks near the destination. */
  destinationParking: ParkingRecordLike[];
  fuel: FuelRecordLike[];
  alerts: ServiceAlert[];
  incidents: TrafficIncident[];
  segments: TrafficSegment[];
  /** Null when no places provider is connected; `foodGap` says why. */
  food: FoodPlace[] | null;
  foodGap: string;
  /** The chosen driving route's shape, so food on the way follows the road. */
  path?: LngLat[];
  curated: CuratedOption[];
}

export interface TripDisruption {
  id: string;
  kind: 'service_alert' | 'road_incident' | 'congestion';
  severity: 'info' | 'warning' | 'minor' | 'moderate' | 'major' | 'severe' | 'unknown';
  title: string;
  detail: string | null;
  location: LngLat | null;
  isClosure: boolean;
  /** Set only when the source supplies it. MoveAU never estimates delays or clearance times. */
  expectedClearanceAt: string | null;
  synthetic: boolean;
  source: string;
}

/** One public transport journey the traveller could take, with its fare on their Opal card. A live planner gives several; a timetable network gives one. */
export interface TransitOption {
  departAt: number;
  arriveAt: number;
  totalMinutes: number;
  legs: JourneyLeg[];
  /** Line codes ridden, in order, e.g. ["T1", "M1"]. */
  lines: string[];
  /** The kinds of service ridden, in order, without repeats: train, metro, bus, light_rail, ferry, coach. */
  modes: LegMode[];
  fare: CostItem;
  /** Late running and alerts on this journey, as the planner reports them. */
  disruptions: TripDisruption[];
  /** True when at least one leg's times come from real-time tracking. */
  live: boolean;
  /** True when trackwork touches this journey: a replacement bus leg, or an alert about trackwork on a line it rides. */
  trackwork: boolean;
}

export interface TripMode {
  kind: TripModeKind;
  title: string;
  available: boolean;
  /** Why the mode is unavailable, or a caveat about it. */
  reason: string | null;
  journey: EvaluatedJourney | null;
  lines: string[];
  disruptions: TripDisruption[];
  /** How the time was worked out. */
  basis: string;
  synthetic: boolean;
  parkAndRide?: { facilityId: string; name: string; availableSpaces: number | null; state: DataState };
  /** For public transport: every journey the planner offered around the asked time, soonest first, each with its fare. */
  options?: TransitOption[];
}

export interface FuelPick {
  stationId: string;
  name: string;
  brand: string | null;
  location: LngLat;
  centsPerLitre: number;
  detourKm: number;
  fillCostCents: number;
  effectiveCostCents: number;
  savingsVersusNearestCents: number;
  state: DataState;
  synthetic: boolean;
}

export interface FoodPick {
  place: FoodPlace;
  why: string[];
  open: 'open' | 'unknown';
  closesAt: string | null;
  distanceMetres: number;
  /** For places on the way: when you would pass, epoch ms. */
  passAt: number | null;
  liked: boolean;
}

export interface ParkingPick {
  facilityId: string;
  name: string;
  location: LngLat;
  category: ParkingCategory;
  distanceMetres: number;
  walkingMinutes: number;
  availableSpaces: number | null;
  state: ParkingAvailabilityState | 'UNKNOWN';
  /** What a day costs on arrival, when known; null is unknown, never free. */
  dayCostCents: number | null;
  hourlyCents: number | null;
  priceBasis: string;
  synthetic: boolean;
}

export interface TripBriefing {
  from: TripPlace;
  to: TripPlace;
  at: string;
  timeKind: 'depart' | 'arrive';
  straightKm: number;
  modes: TripMode[];
  recommended: TripModeKind | null;
  fastest: TripModeKind | null;
  cheapest: TripModeKind | null;
  recommendation: string;
  disruptions: TripDisruption[];
  fuel: { fuelType: FuelType; litres: number; picks: FuelPick[]; note: string; /** The middle price per litre along the way, which the fuel costs use; null when none is known. */ centsPerLitre: number | null } | null;
  food: { onTheWay: FoodPick[]; nearDestination: FoodPick[]; preferencesUsed: boolean; note: string | null } | null;
  parking: { closest: ParkingPick | null; cheapest: ParkingPick | null; options: ParkingPick[]; note: string | null };
  notices: string[];
  synthetic: boolean;
}

const MODE_TITLES: Record<TripModeKind, string> = {
  drive: 'Drive',
  public_transport: 'Public transport',
  park_and_ride: 'Park&Ride',
  ride_to_station: 'Taxi or lift to the station',
  walk: 'Walk',
  cycle: 'Cycle',
};
const JOURNEY_KIND: Record<TripModeKind, JourneyOptionInput['kind']> = { drive: 'drive', public_transport: 'public_transport', park_and_ride: 'drive_park_ride', ride_to_station: 'mixed', walk: 'walk', cycle: 'cycle' };

const cost = (kind: CostItem['kind'], label: string, cents: number | null, explanation: string, certainty: CostItem['certainty'] = 'ESTIMATED', optional = false): CostItem => ({
  kind,
  label,
  amountCents: cents,
  certainty: cents === null ? 'UNKNOWN' : certainty,
  optional,
  explanation,
});
/** The fare for a live journey on the traveller's Opal card: TfNSW's own adult fare when it gives one, else MoveAU's from TfNSW's published fares. */
function fareItem(journey: LiveTransitJourney, card: OpalCard): CostItem {
  const label = `Opal fare (${card === 'adult' ? 'adult' : OPAL_CARD_LABELS[card]})`;
  if (card === 'adult' && journey.fareCents !== null) return cost('fare', label, journey.fareCents, 'Adult Opal fare from Transport for NSW. Less if you have already travelled today.');
  const estimate = journey.fareEstimates?.[card];
  if (estimate && estimate.maxCents !== null && estimate.minCents !== null) {
    const item = cost('fare', label, estimate.maxCents, estimate.explanation);
    return estimate.minCents < estimate.maxCents ? { ...item, minCents: estimate.minCents } : item;
  }
  return cost('fare', label, null, estimate?.explanation ?? 'Transport for NSW gave no fare for this trip.');
}
const leg = (mode: JourneyLeg['mode'], label: string, minutes: number, distanceKm: number | null = null): JourneyLeg => ({ mode, label, durationMinutes: Math.max(1, Math.round(minutes)), distanceKm, state: 'ESTIMATED' });
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const clock = (minutes: number) => {
  const hour = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  return `${hour % 12 === 0 ? 12 : hour % 12}${minute ? `:${String(minute).padStart(2, '0')}` : ''} ${hour < 12 ? 'am' : 'pm'}`;
};

// ---------------------------------------------------------------------------
// Opening hours
// ---------------------------------------------------------------------------

const toMinutes = (value: string) => {
  const [hour, minute] = value.split(':').map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
};

/** Whether a place is open at a moment, by its local hours. Null hours: unknown. */
export function openAt(hours: OpeningPeriod[] | null, epochMs: number): { open: boolean | null; closesAt: string | null } {
  if (!hours) return { open: null, closesAt: null };
  const { day, minutes } = localClock(epochMs);
  for (const period of hours) {
    const open = toMinutes(period.open);
    const close = toMinutes(period.close);
    const overnight = close <= open;
    if (period.days.includes(day) && minutes >= open && (overnight || minutes < close)) return { open: true, closesAt: clock(close) };
    if (overnight && period.days.includes((day + 6) % 7) && minutes < close) return { open: true, closesAt: clock(close) };
  }
  return { open: false, closesAt: null };
}

// ---------------------------------------------------------------------------
// Disruptions
// ---------------------------------------------------------------------------

/** Service alerts that name a line this trip rides, at a station it passes (or the whole line), while it travels. */
export function alertsForRides(rides: Ride[], alerts: ServiceAlert[], departAt: number, arriveAt: number): TripDisruption[] {
  const result: TripDisruption[] = [];
  for (const alert of alerts) {
    const from = alert.activeFrom ? Date.parse(alert.activeFrom) : -Infinity;
    const until = alert.activeUntil ? Date.parse(alert.activeUntil) : Infinity;
    if (from > arriveAt || until < departAt) continue;
    const hits = rides.some((ride) => {
      const line = alert.routeIds.length === 0 || alert.routeIds.includes(ride.code);
      const stops = alert.stopIds.length === 0 || alert.stopIds.some((id) => ride.stationIds.includes(id));
      return line && stops && (alert.routeIds.length > 0 || alert.stopIds.length > 0);
    });
    if (!hits) continue;
    result.push({
      id: alert.id, kind: 'service_alert', severity: alert.severity, title: alert.title, detail: alert.description, location: null,
      isClosure: false, expectedClearanceAt: alert.activeUntil, synthetic: alert.source.synthetic, source: alert.source.providerName,
    });
  }
  return result;
}

/**
 * Road incidents and heavy traffic near the straight line between two points.
 * Without a routing engine this is a corridor, not the exact route.
 */
export function roadDisruptions(from: LngLat, to: LngLat, incidents: TrafficIncident[], segments: TrafficSegment[]): TripDisruption[] {
  const km = straightMetres(from, to) / 1000;
  const corridor = Math.min(2500, Math.max(1000, km * 60));
  const result: TripDisruption[] = [];
  for (const incident of incidents) {
    if (incident.ended || distanceToSegment(incident.location, from, to).metres > corridor) continue;
    result.push({
      id: incident.id, kind: 'road_incident', severity: incident.severity, title: incident.title, detail: incident.description, location: incident.location,
      isClosure: incident.isClosure, expectedClearanceAt: incident.expectedClearanceAt, synthetic: incident.sources.some((source) => source.synthetic),
      source: incident.sources.map((source) => source.providerName).join(', '),
    });
  }
  for (const segment of segments) {
    if (segment.level !== 'HEAVY' && segment.level !== 'SEVERE') continue;
    const near = segment.geometry.find((point) => distanceToSegment(point, from, to).metres <= corridor);
    if (!near) continue;
    const speeds = segment.currentSpeedKmh !== null && segment.freeFlowSpeedKmh !== null ? `${segment.currentSpeedKmh} km/h against ${segment.freeFlowSpeedKmh} km/h usually` : null;
    result.push({
      id: segment.id, kind: 'congestion', severity: segment.level === 'SEVERE' ? 'major' : 'moderate', title: `${segment.level === 'SEVERE' ? 'Severe' : 'Heavy'} traffic on ${segment.roadName ?? 'a road on the way'}`,
      detail: speeds, location: near, isClosure: false, expectedClearanceAt: null, synthetic: segment.source.synthetic, source: segment.source.providerName,
    });
  }
  return result;
}

const SERIOUS = (item: TripDisruption) => item.isClosure || item.severity === 'severe' || item.severity === 'major';

// ---------------------------------------------------------------------------
// Fuel on the way
// ---------------------------------------------------------------------------

export function fuelOnTheWay(from: LngLat, to: LngLat, records: FuelRecordLike[], vehicle: Vehicle, now: number): { picks: FuelPick[]; medianCents: number | null } {
  const direct = straightMetres(from, to);
  const maxDetourKm = direct > 80_000 ? 12 : 6;
  const options: Array<Parameters<typeof rankStations>[0][number] & { record: FuelRecordLike; price: FuelPrice }> = [];
  for (const record of records) {
    const price = effectivePrice(record.prices.filter((item) => item.fuelType === vehicle.fuelType), now).current;
    if (!price) continue;
    const detourKm = ((straightMetres(from, record.station.location) + straightMetres(record.station.location, to) - direct) / 1000) * 1.3;
    if (detourKm > maxDetourKm) continue;
    options.push({ stationId: record.station.id, name: record.station.name, location: record.station.location, centsPerLitre: price.centsPerLitre, detourKm: Math.round(detourKm * 10) / 10, routed: false, record, price });
  }
  const sorted = options.map((option) => option.centsPerLitre).sort((a, b) => a - b);
  const medianCents = sorted.length ? sorted[Math.floor(sorted.length / 2)]! : null;
  const ranked = rankStations(options, vehicle.litres, vehicle.consumption).slice(0, 3);
  const picks = ranked.map((item): FuelPick => {
    const option = options.find((candidate) => candidate.stationId === item.stationId)!;
    return {
      stationId: item.stationId, name: item.name, brand: option.record.station.brand, location: item.location, centsPerLitre: item.centsPerLitre, detourKm: item.detourKm,
      fillCostCents: item.fillCostCents, effectiveCostCents: item.effectiveCostCents, savingsVersusNearestCents: item.savingsVersusNearestCents,
      state: option.price.reportedAt ? classifyFuelPrice(Date.parse(option.price.reportedAt), now) : option.price.state, synthetic: option.price.source.synthetic,
    };
  });
  return { picks, medianCents };
}

// ---------------------------------------------------------------------------
// Food
// ---------------------------------------------------------------------------

/**
 * Whether a place suits the traveller, and how much. `rank` is where its best
 * cuisine sits in their likes (0 for their favourite), or Infinity when they
 * like none of its cuisines: liked cuisines are suggested in the order given.
 */
function judge(place: FoodPlace, preferences: FoodPreferences | null): { ok: boolean; why: string[]; liked: boolean; rank: number } {
  const why: string[] = [];
  if (!preferences) return { ok: true, why: place.cuisines.slice(0, 2).map((cuisine) => CUISINE_LABELS[cuisine]), liked: false, rank: Infinity };
  for (const diet of preferences.diets) {
    if (place.diets[diet] !== true) return { ok: false, why, liked: false, rank: Infinity };
    why.push(DIET_LABELS[diet]);
  }
  if (place.cuisines.some((cuisine) => preferences.avoid.includes(cuisine))) return { ok: false, why, liked: false, rank: Infinity };
  if (preferences.maxPriceLevel !== null && place.priceLevel !== null && place.priceLevel > preferences.maxPriceLevel) return { ok: false, why, liked: false, rank: Infinity };
  const liked = preferences.likes.filter((cuisine) => place.cuisines.includes(cuisine));
  const rank = liked.length ? preferences.likes.indexOf(liked[0]!) : Infinity;
  if (liked.length) why.unshift(`${liked.map((cuisine) => CUISINE_LABELS[cuisine]).join(' and ')}, ${rank === 0 && preferences.likes.length > 1 ? 'your first choice' : 'which you like'}`);
  else why.unshift(place.cuisines.slice(0, 2).map((cuisine) => CUISINE_LABELS[cuisine]).join(', '));
  return { ok: true, why, liked: liked.length > 0, rank };
}

function describe(place: FoodPlace, why: string[]): string[] {
  const extra = [...why];
  if (place.priceLevel) extra.push('$'.repeat(place.priceLevel));
  if (place.takeaway) extra.push('Takeaway');
  return extra;
}

function pickFood(candidates: Array<{ place: FoodPlace; distanceMetres: number; at: number; passAt: number | null }>, preferences: FoodPreferences | null): FoodPick[] {
  const picks: Array<FoodPick & { rank: number }> = [];
  for (const candidate of candidates) {
    const verdict = judge(candidate.place, preferences);
    if (!verdict.ok) continue;
    const hours = openAt(candidate.place.openingHours, candidate.at);
    if (hours.open === false) continue;
    picks.push({
      rank: verdict.rank,
      place: candidate.place,
      why: describe(candidate.place, verdict.why),
      open: hours.open ? 'open' : 'unknown',
      closesAt: hours.closesAt,
      distanceMetres: Math.round(candidate.distanceMetres),
      passAt: candidate.passAt,
      liked: verdict.liked,
    });
  }
  // The favourite cuisine first, then the other liked ones in order, then the rest; open before unknown; then nearest.
  const byRank = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);
  return picks
    .sort((a, b) => byRank(a.rank, b.rank) || Number(b.open === 'open') - Number(a.open === 'open') || a.distanceMetres - b.distanceMetres)
    .slice(0, 3)
    .map(({ rank: _rank, ...pick }) => pick);
}

/** Where a point sits against a path: metres off it, and how far along it (0 at the start, 1 at the end). */
export function nearestOnPath(point: LngLat, path: LngLat[]): { metres: number; along: number } {
  if (path.length < 2) return { metres: path.length ? straightMetres(point, path[0]!) : Infinity, along: 0 };
  const lengths: number[] = [];
  let total = 0;
  for (let index = 1; index < path.length; index += 1) {
    lengths.push(total);
    total += straightMetres(path[index - 1]!, path[index]!);
  }
  let best = { metres: Infinity, along: 0 };
  for (let index = 1; index < path.length; index += 1) {
    const segment = distanceToSegment(point, path[index - 1]!, path[index]!);
    if (segment.metres < best.metres) {
      const length = straightMetres(path[index - 1]!, path[index]!);
      best = { metres: segment.metres, along: total ? (lengths[index - 1]! + segment.along * length) / total : 0 };
    }
  }
  return best;
}

/**
 * Places a driver passes between a quarter and nine tenths of the way, open
 * when they pass. With `path` (the route's geometry) the corridor follows
 * the road; without it, the straight line.
 */
export function foodOnTheWay(from: LngLat, to: LngLat, places: FoodPlace[], preferences: FoodPreferences | null, departAt: number, driveMinutes: number, path?: LngLat[]): FoodPick[] {
  const routed = path !== undefined && path.length >= 2;
  const corridor = routed ? 400 : Math.min(2000, Math.max(800, (straightMetres(from, to) / 1000) * 40));
  const candidates = places.flatMap((place) => {
    const { metres, along } = routed ? nearestOnPath(place.location, path) : distanceToSegment(place.location, from, to);
    if (metres > corridor || along < (routed ? 0.1 : 0.25) || along > 0.9) return [];
    const passAt = departAt + Math.round(along * driveMinutes) * 60_000;
    return [{ place, distanceMetres: metres, at: passAt, passAt }];
  });
  return pickFood(candidates, preferences);
}

/** Places within a short walk of the destination, open on arrival. */
export function foodNearDestination(to: LngLat, places: FoodPlace[], preferences: FoodPreferences | null, arriveAt: number): FoodPick[] {
  const candidates = places.flatMap((place) => {
    const metres = straightMetres(place.location, to);
    return metres <= 900 ? [{ place, distanceMetres: metres, at: arriveAt, passAt: null }] : [];
  });
  return pickFood(candidates, preferences);
}

// ---------------------------------------------------------------------------
// Parking at the destination
// ---------------------------------------------------------------------------

const COUNTED: ReadonlySet<string> = new Set(['CONFIRMED_AVAILABLE', 'CONFIRMED_OCCUPIED', 'ESTIMATED_AVAILABLE']);

function dayCost(facility: ParkingFacility, arriveAt: number): { cents: number | null; basis: string } {
  const prices = facility.prices;
  if (prices.confirmedFree) return { cents: 0, basis: 'Free (check time limits on the signs)' };
  const { day, minutes } = localClock(arriveAt);
  const weekend = day === 0 || day === 6;
  if (weekend && prices.weekendCents !== null) return { cents: prices.weekendCents, basis: 'Weekend rate' };
  if (!weekend && minutes <= 570 && prices.earlyBirdCents !== null) return { cents: prices.earlyBirdCents, basis: 'Early bird (in before 9:30 am)' };
  if (prices.dailyMaxCents !== null) return { cents: prices.dailyMaxCents, basis: 'Daily maximum' };
  if (prices.hourlyCents !== null) return { cents: null, basis: `${dollars(prices.hourlyCents)} an hour; daily price not known` };
  return { cents: null, basis: 'Price not known' };
}

export function destinationParking(to: LngLat, records: ParkingRecordLike[], arriveAt: number): TripBriefing['parking'] {
  const picks: ParkingPick[] = records
    .filter((record) => record.facility.category !== 'park_and_ride')
    .map((record): ParkingPick => {
      const distance = straightMetres(to, record.facility.location);
      const occupancy = record.occupancy;
      const counted = occupancy !== null && COUNTED.has(occupancy.state);
      const price = dayCost(record.facility, arriveAt);
      return {
        facilityId: record.facility.id, name: record.facility.name, location: record.facility.location, category: record.facility.category,
        distanceMetres: Math.round(distance), walkingMinutes: walkingMinutes(distance), availableSpaces: counted ? occupancy!.available : null,
        state: occupancy?.state ?? 'UNKNOWN', dayCostCents: price.cents, hourlyCents: record.facility.prices.hourlyCents, priceBasis: price.basis,
        synthetic: record.facility.source.synthetic,
      };
    })
    .sort((a, b) => a.distanceMetres - b.distanceMetres);
  if (!picks.length) return { closest: null, cheapest: null, options: [], note: 'MoveAU knows no car parks within walking distance of this destination.' };
  const withSpace = picks.filter((pick) => pick.availableSpaces !== null && pick.availableSpaces > 0);
  const closest = withSpace[0] ?? null;
  const priced = picks.filter((pick) => pick.dayCostCents !== null && pick.availableSpaces !== 0);
  const cheapest = [...priced].sort((a, b) => a.dayCostCents! - b.dayCostCents! || a.distanceMetres - b.distanceMetres)[0] ?? null;
  const notes: string[] = [];
  if (!closest) notes.push('No car park near here reports free spaces, so availability is unknown.');
  if (!cheapest) notes.push('No prices are known for the car parks near here.');
  return { closest, cheapest, options: picks.slice(0, 6), note: notes.join(' ') || null };
}

// ---------------------------------------------------------------------------
// The briefing
// ---------------------------------------------------------------------------

interface Draft {
  kind: TripModeKind;
  available: boolean;
  reason: string | null;
  make: ((departAt: number) => JourneyOptionInput) | null;
  /** The journey has its own times (a live timetable): it is not shifted to the requested time. */
  fixed?: boolean;
  /** Line codes when there are no `rides` (live journeys). */
  lines?: string[];
  /** Disruptions that come with the journey itself (live alerts and delays). */
  extra?: TripDisruption[];
  rides: Ride[];
  roadFrom: LngLat | null;
  roadTo: LngLat | null;
  basis: string;
  synthetic: boolean;
  parkAndRide?: TripMode['parkAndRide'];
  options?: TransitOption[];
}

const TRACKWORK = /track ?work|buses? (?:will )?replac|rail replacement|replacement bus|no trains|trains (?:do not|don't|will not|won't) run/i;

/** Whether trackwork touches a live journey: a replacement bus among its legs, or an alert that speaks of trackwork. */
export function trackworkOn(journey: Pick<LiveTransitJourney, 'legs' | 'alerts'>): boolean {
  return journey.legs.some((leg) => leg.mode === 'bus' && TRACKWORK.test(leg.label)) || journey.alerts.some((alert) => TRACKWORK.test(alert.title) || TRACKWORK.test(alert.detail ?? ''));
}

/** Up to `limit` live journeys around the asked time, soonest first, each with its legs, fare and disruptions. */
export function transitOptions(journeys: LiveTransitJourney[], timeKind: 'depart' | 'arrive', at: number, card: OpalCard, limit = 6): TransitOption[] {
  const fitting = journeys.filter((journey) => (timeKind === 'arrive' ? journey.arriveAt <= at + 60_000 : journey.departAt >= at - 2 * 60_000));
  const sorted = timeKind === 'arrive' ? [...fitting].sort((a, b) => b.departAt - a.departAt || a.arriveAt - b.arriveAt) : [...fitting].sort((a, b) => a.departAt - b.departAt || a.arriveAt - b.arriveAt);
  return sorted.slice(0, limit).map((journey) => {
    const legs = liveLegs(journey, journey.departAt);
    const modes: LegMode[] = [];
    for (const item of legs) if (item.mode !== 'walk' && item.mode !== 'wait' && !modes.includes(item.mode)) modes.push(item.mode);
    return {
      departAt: journey.departAt,
      arriveAt: journey.arriveAt,
      totalMinutes: Math.max(1, Math.round((journey.arriveAt - journey.departAt) / 60_000)),
      legs,
      lines: journey.lines,
      modes,
      fare: fareItem(journey, card),
      disruptions: liveDisruptions(journey),
      live: journey.legs.some((item) => item.live),
      trackwork: trackworkOn(journey),
    };
  });
}

/** The live journey that suits the request best: the earliest arrival, or the latest departure that arrives in time. */
export function bestLiveJourney(journeys: LiveTransitJourney[], timeKind: 'depart' | 'arrive', at: number): LiveTransitJourney | null {
  if (timeKind === 'arrive') return [...journeys].filter((journey) => journey.arriveAt <= at + 60_000).sort((a, b) => b.departAt - a.departAt || a.arriveAt - b.arriveAt)[0] ?? null;
  return [...journeys].filter((journey) => journey.departAt >= at - 2 * 60_000).sort((a, b) => a.arriveAt - b.arriveAt || a.departAt - b.departAt)[0] ?? null;
}

/** A live journey's legs in whole minutes from `startAt`, with the waits between them, so the total matches the real arrival. */
export function liveLegs(journey: LiveTransitJourney, startAt: number): JourneyLeg[] {
  const minute = (time: number) => Math.round((time - startAt) / 60_000);
  const legs: JourneyLeg[] = [];
  let cursor = 0;
  for (const item of journey.legs) {
    const begin = Math.max(cursor, minute(item.startAt));
    const end = Math.max(begin, minute(item.endAt));
    if (begin > cursor) legs.push({ mode: 'wait', label: item.line ? `Wait for the ${item.line}` : 'Wait', durationMinutes: begin - cursor, distanceKm: null, state: 'SCHEDULED', startAt: startAt + cursor * 60_000, endAt: item.startAt, ...(item.from !== undefined ? { from: item.from, fromPlatform: item.fromPlatform ?? null } : {}) });
    if (end > begin) {
      legs.push({
        mode: item.mode, label: item.label, durationMinutes: end - begin, distanceKm: item.distanceKm, state: item.mode === 'walk' ? 'ESTIMATED' : item.live ? 'LIVE' : 'SCHEDULED',
        startAt: item.startAt, endAt: item.endAt, line: item.line,
        ...(item.from !== undefined ? { from: item.from, to: item.to ?? null, fromPlatform: item.fromPlatform ?? null, toPlatform: item.toPlatform ?? null } : {}),
        ...(item.mode !== 'walk' && item.mode !== 'cycle' ? { lateMinutes: item.live ? (item.lateMinutes ?? 0) : null } : {}),
        ...(item.fromLocation !== undefined ? { fromLocation: item.fromLocation, toLocation: item.toLocation ?? null } : {}),
        ...(item.path && item.path.length >= 2 ? { path: item.path } : {}),
        ...(item.towards ? { towards: item.towards } : {}),
        ...(item.stops && item.stops.length >= 2 ? { stops: item.stops } : {}),
        ...(typeof item.fareCents === 'number' ? { fareCents: item.fareCents } : {}),
      });
    }
    cursor = end;
  }
  return legs;
}

/** Alerts and late running reported for a live journey, as trip disruptions. Nothing is estimated here. */
export function liveDisruptions(journey: LiveTransitJourney): TripDisruption[] {
  const alerts: TripDisruption[] = journey.alerts.map((alert) => ({
    id: `live-alert:${alert.id}`, kind: 'service_alert', severity: alert.severity, title: alert.title, detail: alert.detail,
    location: null, isClosure: false, expectedClearanceAt: null, synthetic: false, source: 'Transport for NSW',
  }));
  const delays: TripDisruption[] = journey.delays.map((delay) => ({
    id: `live-delay:${delay.line}:${delay.from}`, kind: 'service_alert', severity: delay.minutes >= 10 ? 'moderate' : 'minor',
    title: `${delay.line} from ${delay.from} is running ${delay.minutes} min late`, detail: 'Real-time, from Transport for NSW. The times shown include it.',
    location: null, isClosure: false, expectedClearanceAt: null, synthetic: false, source: 'Transport for NSW',
  }));
  return [...delays, ...alerts];
}

const unavailable = (kind: TripModeKind, reason: string): Draft => ({ kind, available: false, reason, make: null, rides: [], roadFrom: null, roadTo: null, basis: '', synthetic: false });

export function planTrip(request: TripRequest, data: TripData): TripBriefing {
  const { from, to, vehicle } = request;
  const direct = straightMetres(from.location, to.location);
  const parking = destinationParking(to.location, data.destinationParking, request.at);
  const fuelRoute = fuelOnTheWay(from.location, to.location, data.fuel, vehicle, data.now);
  const fuelPrice = fuelRoute.medianCents;
  // A cost built on demo fuel prices or a demo car park is itself demo data, and is labelled so.
  const fuelSynthetic = fuelPrice !== null && fuelRoute.picks.some((pick) => pick.synthetic);
  const notices: string[] = [];

  const drafts: Draft[] = [];
  const curated = new Map(data.curated.map((item) => [item.kind, item]));
  const fromCurated = (kind: TripModeKind): Draft | null => {
    const item = curated.get(kind);
    if (!item) return null;
    return {
      kind, available: true, reason: null, make: (departAt) => ({ ...item.option, departAt }), rides: item.rides,
      roadFrom: kind === 'public_transport' ? null : from.location, roadTo: kind === 'drive' ? to.location : null,
      basis: 'The demo commute: curated estimates for this trip.', synthetic: true, parkAndRide: item.parkAndRide,
    };
  };

  // Drive.
  const parkAt = parking.closest ?? parking.options[0] ?? null;
  drafts.push(
    fromCurated('drive') ?? {
      kind: 'drive', available: true, reason: null, rides: [], roadFrom: from.location, roadTo: to.location, synthetic: fuelSynthetic || (parkAt?.synthetic ?? false),
      basis: data.roads?.drive ? 'Road route from OpenStreetMap: typical travel time, not live traffic. Live incidents on the way are listed.' : 'Estimated from the distance and the time of day. Not adjusted for live traffic.',
      make: (departAt) => {
        const road = data.roads?.drive;
        const drive = road ? { km: road.km, minutes: road.minutes, peak: false } : estimateDrive(from.location, to.location, departAt);
        const legs = [leg('drive', `Drive ${road ? '' : 'about '}${drive.km} km${drive.peak ? ' in peak traffic' : ''}`, drive.minutes, drive.km)];
        const items: CostItem[] = [
          cost('fuel', 'Fuel', fuelPrice === null ? null : drivingFuelCents(drive.km, vehicle.consumption, fuelPrice), fuelPrice === null ? `No ${vehicle.fuelType} prices known on this route.` : `${drive.km} km at ${vehicle.consumption} L/100 km and ${fuelPrice} c/L.`),
          cost('toll', 'Tolls', null, 'Tolls depend on the exact route, and MoveAU has no routing engine yet.'),
        ];
        if (parkAt) {
          legs.push(leg('park', `Park at ${parkAt.name}`, 3), leg('walk', 'Walk to your destination', parkAt.walkingMinutes, Math.round((parkAt.distanceMetres * 1.25) / 100) / 10));
          items.push(cost('parking', `Parking (${parkAt.priceBasis.toLowerCase()})`, parkAt.dayCostCents, parkAt.name));
        } else {
          legs.push(leg('park', 'Find parking', 5));
          items.push(cost('parking', 'Parking', null, 'No car park is known near the destination.'));
        }
        return { id: 'drive', title: 'Drive', kind: 'drive', legs, costItems: items, departAt, reliability: null, parking: null, disruptions: [] };
      },
    },
  );

  // Public transport and Park&Ride.
  if (data.live) {
    const { transit, parkAndRide, parkAndRideGap } = data.live;
    const journey = direct < 900 ? null : bestLiveJourney(transit.journeys, request.timeKind, request.at);
    if (direct < 900) drafts.push(unavailable('public_transport', 'It is a short walk, which is quicker than waiting for a service.'));
    else if (!journey) drafts.push(unavailable('public_transport', transit.gap ?? 'Transport for NSW found no public transport for this trip at this time.'));
    else {
      drafts.push({
        kind: 'public_transport', available: true, reason: null, rides: [], roadFrom: null, roadTo: null, synthetic: false, fixed: true,
        lines: journey.lines, extra: liveDisruptions(journey), options: transitOptions(transit.journeys, request.timeKind, request.at, request.opalCard ?? 'adult'),
        basis: journey.legs.some((item) => item.live) ? 'Transport for NSW Trip Planner, with real-time times where services are tracked.' : 'Transport for NSW Trip Planner timetable.',
        make: () => ({
          id: 'public_transport', title: journey.lines.join(' then ') || 'Public transport', kind: 'public_transport', legs: liveLegs(journey, journey.departAt), departAt: journey.departAt,
          reliability: null, parking: null, disruptions: [],
          costItems: [fareItem(journey, request.opalCard ?? 'adult')],
        }),
      });
    }
    if (!parkAndRide) drafts.push(unavailable('park_and_ride', parkAndRideGap ?? 'No Park&Ride car park with spaces lies on the way.'));
    else {
      const site = parkAndRide;
      const shortName = site.name.replace(/^Park&Ride – /, '');
      const PARKING_MINUTES = 2;
      const departAt = request.timeKind === 'arrive' ? site.journey.departAt - (site.drive.minutes + PARKING_MINUTES) * 60_000 : request.at;
      const transitFrom = departAt + (site.drive.minutes + PARKING_MINUTES) * 60_000;
      drafts.push({
        kind: 'park_and_ride', available: true, reason: null, rides: [], roadFrom: from.location, roadTo: site.location, synthetic: fuelSynthetic, fixed: true,
        lines: site.journey.lines, extra: liveDisruptions(site.journey),
        basis: `Drive ${site.drive.source === 'route' ? 'time from a road route' : 'time estimated from the distance'}; then the Transport for NSW Trip Planner from the car park.`,
        parkAndRide: { facilityId: site.facilityId, name: site.name, availableSpaces: site.availableSpaces, state: site.state },
        make: () => ({
          id: 'park_and_ride', title: `Drive to ${shortName}, then ${site.journey.lines.join(' and ') || 'public transport'}`, kind: 'drive_park_ride', departAt, reliability: null, disruptions: [],
          parking: { facilityId: site.facilityId, availableSpaces: site.availableSpaces, state: site.state },
          legs: [leg('drive', `Drive to ${shortName}`, site.drive.minutes, site.drive.km), leg('park', 'Park', PARKING_MINUTES), ...liveLegs(site.journey, transitFrom)],
          costItems: [
            cost('fuel', 'Fuel', fuelPrice === null ? null : drivingFuelCents(site.drive.km, vehicle.consumption, fuelPrice), fuelPrice === null ? 'No fuel prices known nearby.' : `${site.drive.km} km at ${vehicle.consumption} L/100 km.`),
            cost('parking', 'Park&Ride', null, 'Transport Park&Ride is free for Opal customers at most sites when you tap on; check the signs. Not confirmed for this car park.'),
            fareItem(site.journey, request.opalCard ?? 'adult'),
          ],
        }),
      });
    }
    // A taxi, rideshare or a lift to a station on the way, then public transport from it: no car park needed.
    const ride = data.live.rideToStation ?? null;
    if (!ride) drafts.push(unavailable('ride_to_station', data.live.rideToStationGap ?? 'No station worth a taxi or lift lies on the way.'));
    else {
      const TAXI_MINUTES = 4;
      const departAt = request.timeKind === 'arrive' ? ride.journey.departAt - (ride.drive.minutes + TAXI_MINUTES) * 60_000 : request.at;
      const transitFrom = departAt + (ride.drive.minutes + TAXI_MINUTES) * 60_000;
      drafts.push({
        kind: 'ride_to_station', available: true, reason: null, rides: [], roadFrom: from.location, roadTo: ride.location, synthetic: false, fixed: true,
        lines: ride.journey.lines, extra: liveDisruptions(ride.journey),
        basis: `Road ${ride.drive.source === 'route' ? 'time from a road route' : 'time estimated from the distance'} to the station, with ${TAXI_MINUTES} minutes to get picked up; then the Transport for NSW Trip Planner from the station. The taxi fare is not known.`,
        make: () => ({
          id: 'ride_to_station', title: `Taxi or lift to ${ride.name}, then ${ride.journey.lines.join(' and ') || 'public transport'}`, kind: 'mixed', departAt, reliability: null, disruptions: [], parking: null,
          legs: [leg('drive', `Taxi, rideshare or a lift to ${ride.name}`, ride.drive.minutes + TAXI_MINUTES, ride.drive.km), ...liveLegs(ride.journey, transitFrom)],
          costItems: [
            cost('other_mandatory', 'Taxi or rideshare', null, `${ride.drive.km} km by road. The fare depends on the operator and the time of day; a lift from someone is free.`, 'UNKNOWN'),
            fareItem(ride.journey, request.opalCard ?? 'adult'),
          ],
        }),
      });
    }
  } else if (!data.network) {
    drafts.push(unavailable('public_transport', data.networkGap), unavailable('park_and_ride', data.networkGap), unavailable('ride_to_station', data.networkGap));
  } else {
    const network = data.network;
    const transitDraft = fromCurated('public_transport');
    if (transitDraft) drafts.push(transitDraft);
    else if (direct < 900) drafts.push(unavailable('public_transport', 'It is a short walk, which is quicker than waiting for a service.'));
    else {
      const plan = routeTransit(network, from.location, to.location);
      if (!plan) drafts.push(unavailable('public_transport', 'No rail service in MoveAU’s network runs near both places.'));
      else {
        const fare = fareCents(network, plan.transitKm);
        drafts.push({
          kind: 'public_transport', available: true, reason: null, rides: plan.rides, roadFrom: null, roadTo: null, synthetic: network.synthetic,
          basis: network.synthetic ? 'Estimated on a simplified demo network with typical service frequencies.' : 'Estimated from the timetable network.',
          make: (departAt) => ({
            id: 'public_transport', title: plan.rides.map((ride) => ride.code).join(' then '), kind: 'public_transport', legs: plan.legs, departAt, reliability: null, parking: null, disruptions: [],
            costItems: [cost('fare', 'Fare', fare, network.fareNote)],
          }),
        });
      }
    }

    const parkDraft = fromCurated('park_and_ride');
    const walkable = drafts.find((draft) => draft.kind === 'public_transport' && draft.available && draft.make)?.make?.(request.at).legs[0]?.mode === 'walk';
    if (parkDraft) drafts.push(parkDraft);
    else if (walkable && !curated.size) drafts.push(unavailable('park_and_ride', 'A station is within walking distance, so driving to one does not help.'));
    else {
      const stationIds = new Set(network.stations.map((station) => station.id));
      const sites = data.parkAndRide
        .filter((record) => record.facility.category === 'park_and_ride' && record.facility.linkedStopId && stationIds.has(record.facility.linkedStopId))
        .map((record) => ({ record, metres: straightMetres(from.location, record.facility.location) }))
        .filter((site) => site.metres > 1200 && site.metres < 15_000 && site.record.occupancy?.available !== 0)
        .sort((a, b) => a.metres - b.metres)
        .slice(0, 6);
      let best: { draft: Draft; minutes: number } | null = null;
      for (const { record } of sites) {
        const plan = routeTransit(network, record.facility.location, to.location, { startStationId: record.facility.linkedStopId! });
        if (!plan) continue;
        const drive = estimateDrive(from.location, record.facility.location, request.at);
        const minutes = drive.minutes + 6 + plan.totalMinutes;
        if (best && minutes >= best.minutes) continue;
        const occupancy = record.occupancy;
        const spaces = occupancy && COUNTED.has(occupancy.state) ? occupancy.available : null;
        const fare = fareCents(network, plan.transitKm);
        const free = record.facility.prices.confirmedFree ? 0 : record.facility.source.synthetic ? 0 : null;
        best = {
          minutes,
          draft: {
            kind: 'park_and_ride', available: true, reason: null, rides: plan.rides, roadFrom: from.location, roadTo: record.facility.location, synthetic: network.synthetic || record.facility.source.synthetic || fuelSynthetic,
            basis: 'Drive time estimated from the distance; the rail part on the network with typical frequencies.',
            parkAndRide: { facilityId: record.facility.id, name: record.facility.name, availableSpaces: spaces, state: spaces === null ? 'UNKNOWN' : 'ESTIMATED' },
            make: (departAt) => {
              const leave = estimateDrive(from.location, record.facility.location, departAt);
              return {
                id: 'park_and_ride', title: `Drive to ${record.facility.name.replace(/^Park&Ride – /, '')}, then ${plan.rides.map((ride) => ride.code).join(' and ')}`,
                kind: 'drive_park_ride', departAt, reliability: null, disruptions: [],
                parking: { facilityId: record.facility.id, availableSpaces: spaces, state: spaces === null ? 'UNKNOWN' : 'ESTIMATED' },
                legs: [leg('drive', `Drive to ${record.facility.name.replace(/^Park&Ride – /, '')}`, leave.minutes, leave.km), leg('park', 'Park', 2), leg('walk', 'Car park to platform', 4, 0.3), ...plan.legs],
                costItems: [
                  cost('fuel', 'Fuel', fuelPrice === null ? null : drivingFuelCents(leave.km, vehicle.consumption, fuelPrice), fuelPrice === null ? 'No fuel prices known nearby.' : `${leave.km} km at ${vehicle.consumption} L/100 km.`),
                  cost('parking', 'Park&Ride', free, free === null ? 'Price not known.' : record.facility.source.synthetic ? 'Free with an Opal trip (demo text; check the signs).' : 'Free.'),
                  cost('fare', 'Fare', fare, network.fareNote),
                ],
              };
            },
          },
        };
      }
      drafts.push(best?.draft ?? unavailable('park_and_ride', 'No Park&Ride car park with spaces suits this trip.'));
    }
  }

  if (!data.live && data.network) drafts.push(unavailable('ride_to_station', 'A taxi or lift to a station is planned only with live Transport for NSW data.'));
  // Walk and cycle.
  const walk = data.roads?.walk ?? estimateWalk(from.location, to.location);
  const walkRouted = Boolean(data.roads?.walk);
  drafts.push(
    walk.km > 8
      ? unavailable('walk', `About ${walk.km} km: too far to walk.`)
      : {
          kind: 'walk', available: true, reason: walk.minutes > 45 ? 'A long walk.' : null, rides: [], roadFrom: null, roadTo: null, synthetic: false, basis: walkRouted ? 'Walking route from OpenStreetMap.' : 'Estimated at 4.8 km/h.',
          make: (departAt) => ({ id: 'walk', title: 'Walk', kind: 'walk', legs: [leg('walk', `Walk about ${walk.km} km`, walk.minutes, walk.km)], costItems: [cost('other_mandatory', 'Walking', 0, 'Free.', 'CONFIRMED')], departAt, reliability: null, parking: null, disruptions: [] }),
        },
  );
  const cycle = data.roads?.cycle ?? estimateCycle(from.location, to.location);
  const cycleRouted = Boolean(data.roads?.cycle);
  drafts.push(
    cycle.km > 30
      ? unavailable('cycle', `About ${cycle.km} km: too far for most riders.`)
      : {
          kind: 'cycle', available: true, reason: null, rides: [], roadFrom: null, roadTo: null, synthetic: false, basis: cycleRouted ? 'Cycling route from OpenStreetMap.' : 'Estimated at 16 km/h on a road distance from the straight line.',
          make: (departAt) => ({ id: 'cycle', title: 'Cycle', kind: 'cycle', legs: [leg('cycle', `Ride about ${cycle.km} km`, cycle.minutes, cycle.km)], costItems: [cost('other_mandatory', 'Cycling', 0, 'Free.', 'CONFIRMED')], departAt, reliability: null, parking: null, disruptions: [] }),
        },
  );

  // Time each option: from the departure, or back from the arrival.
  const timed = drafts.map((draft) => {
    if (!draft.make) return { draft, option: null };
    let option = draft.make(request.at);
    if (request.timeKind === 'arrive' && !draft.fixed) {
      const total = option.legs.reduce((sum, item) => sum + item.durationMinutes, 0);
      option = draft.make(request.at - total * 60_000);
      const again = option.legs.reduce((sum, item) => sum + item.durationMinutes, 0);
      option = { ...option, departAt: request.at - again * 60_000 };
    }
    return { draft, option: { ...option, id: draft.kind, kind: JOURNEY_KIND[draft.kind] } };
  });
  const comparison = compareJourneys(timed.flatMap((item) => (item.option ? [item.option] : [])));
  const evaluated = new Map(comparison.journeys.map((journey) => [journey.id, journey]));

  const modes: TripMode[] = timed.map(({ draft }) => {
    const journey = evaluated.get(draft.kind) ?? null;
    const disruptions = journey
      ? [
          ...(draft.extra ?? []),
          ...alertsForRides(draft.rides, data.alerts, journey.departAt, journey.arriveAt),
          ...(draft.roadFrom && draft.roadTo ? roadDisruptions(draft.roadFrom, draft.roadTo, data.incidents, data.segments) : []),
        ]
      : [];
    return {
      kind: draft.kind,
      title: draft.kind === 'park_and_ride' && journey ? journey.title : draft.kind === 'public_transport' && journey ? `Public transport (${journey.title})` : MODE_TITLES[draft.kind],
      available: draft.available && journey !== null,
      reason: draft.available && journey === null ? 'Excluded: a leg is cancelled.' : draft.reason,
      journey,
      lines: [...new Set([...(draft.lines ?? []), ...draft.rides.map((ride) => ride.code)])],
      disruptions,
      basis: draft.basis,
      synthetic: draft.synthetic,
      ...(draft.parkAndRide ? { parkAndRide: draft.parkAndRide } : {}),
      ...(draft.options ? { options: draft.options } : {}),
    };
  });

  // Recommend the quickest everyday option, stepping past one with a serious disruption when another is close.
  const everyday = modes.filter((mode) => mode.available && mode.journey && (mode.kind !== 'walk' || mode.journey.totalMinutes <= 25) && mode.kind !== 'cycle');
  const score = (mode: TripMode) => (request.timeKind === 'arrive' ? -mode.journey!.departAt : mode.journey!.arriveAt);
  const byTime = [...everyday].sort((a, b) => score(a) - score(b));
  const fastest = byTime[0] ?? null;
  const penalised = [...everyday].sort((a, b) => score(a) + (a.disruptions.some(SERIOUS) ? 20 * 60_000 : 0) - (score(b) + (b.disruptions.some(SERIOUS) ? 20 * 60_000 : 0)));
  const recommended = penalised[0] ?? null;
  // Walking and cycling are free; "cheapest" compares the ways that cost something, with known totals only.
  const cheapest =
    everyday
      .filter((mode) => mode.kind !== 'walk' && mode.journey!.cost.totalCents !== null)
      .sort((a, b) => a.journey!.cost.totalCents! - b.journey!.cost.totalCents! || score(a) - score(b))[0] ?? null;
  let recommendation = 'No way to make this trip could be planned.';
  if (recommended && fastest) {
    const serious = fastest.disruptions.find(SERIOUS);
    recommendation =
      recommended === fastest
        ? `${recommended.title} is the quickest${recommended.disruptions.length ? ', even with the disruption listed' : ''}.`
        : `${fastest.title} would be quicker, but ${serious ? `“${serious.title.replace(/^\[Demo\] /, '')}”` : 'a serious disruption'} is on the way, so ${recommended.title.toLowerCase()} is the safer choice.`;
  }

  // Extras.
  const driving = modes.find((mode) => mode.kind === 'drive' && mode.available);
  const transit = modes.find((mode) => (mode.kind === 'public_transport' || mode.kind === 'park_and_ride') && mode.available);
  const preferences = request.food;
  let food: TripBriefing['food'] = null;
  if (request.suggestFood) {
    if (!data.food) food = { onTheWay: [], nearDestination: [], preferencesUsed: preferences !== null, note: data.foodGap };
    else {
      const driveMinutes = driving?.journey?.legs.filter((item) => item.mode === 'drive').reduce((sum, item) => sum + item.durationMinutes, 0) ?? 0;
      const onTheWay = driving?.journey ? foodOnTheWay(from.location, to.location, data.food, preferences, driving.journey.departAt, driveMinutes, data.path) : [];
      const arrival = (transit ?? recommended)?.journey?.arriveAt ?? request.at;
      const nearDestination = foodNearDestination(to.location, data.food, preferences, arrival);
      const notes: string[] = [];
      if (!preferences) notes.push('Tell MoveAU what you like to eat in Profile and these will suit you.');
      if (preferences?.diets.length) notes.push(`Places that do not say they cater for ${preferences.diets.map((diet) => DIET_LABELS[diet].toLowerCase()).join(' and ')} are left out.`);
      if (!onTheWay.length && driving) notes.push('Nothing suitable is open on the way.');
      food = { onTheWay, nearDestination, preferencesUsed: preferences !== null, note: notes.join(' ') || null };
    }
  }
  const fuel = driving || modes.some((mode) => mode.kind === 'park_and_ride' && mode.available)
    ? {
        fuelType: vehicle.fuelType,
        litres: vehicle.litres,
        picks: fuelRoute.picks,
        note: fuelRoute.picks.length ? 'Ranked by the cost of the fill plus the fuel for the detour. Detours are straight-line estimates.' : `No ${vehicle.fuelType} prices are known along this route.`,
        centsPerLitre: fuelPrice,
      }
    : null;

  const all = new Map<string, TripDisruption>();
  for (const mode of modes) for (const item of mode.disruptions) all.set(item.id, item);
  notices.push('Times are estimates from distance and typical speeds: MoveAU has no routing engine yet, so they do not include live traffic or exact timetables.');
  if (all.size) notices.push('Delays are listed as the source reports them. MoveAU does not guess how long they will last.');
  if ([...all.values()].some((item) => item.kind !== 'service_alert')) notices.push('Road incidents are matched to a corridor along the straight line, so one just off your actual route may be listed.');
  if (data.network?.synthetic) notices.push('Public transport uses a simplified demo network, demo frequencies and demo fares.');
  const synthetic = modes.some((mode) => mode.synthetic) || parking.options.some((pick) => pick.synthetic) || fuelRoute.picks.some((pick) => pick.synthetic) || (food?.onTheWay ?? []).concat(food?.nearDestination ?? []).some((pick) => pick.place.source.synthetic) || [...all.values()].some((item) => item.synthetic);

  return {
    from,
    to,
    at: new Date(request.at).toISOString(),
    timeKind: request.timeKind,
    straightKm: Math.round(direct / 100) / 10,
    modes,
    recommended: recommended?.kind ?? null,
    fastest: fastest?.kind ?? null,
    cheapest: cheapest?.kind ?? null,
    recommendation,
    disruptions: [...all.values()].sort((a, b) => Number(SERIOUS(b)) - Number(SERIOUS(a))),
    fuel,
    food,
    parking,
    notices: notices.filter(Boolean),
    synthetic,
  };
}

export const tripModeTitle = (kind: TripModeKind) => MODE_TITLES[kind];
