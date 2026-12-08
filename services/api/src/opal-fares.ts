import { straightMetres } from '@moveau/journey-planner';
import { OPAL_CARD_LABELS, OPAL_CARDS, type LngLat, type OpalCard } from '@moveau/shared-types';

/**
 * Opal fares for a Trip Planner journey, for an Adult, Child/Youth or
 * Concession card, worked out the way Opal charges them.
 *
 * The Opal Travel app and transportnsw.info get fares from Transport for
 * NSW's own fare engine inside the Trip Planner. TfNSW stopped returning
 * those fares to the public Trip Planner API on 16 October 2023, so MoveAU
 * applies the fare rules TfNSW publishes instead:
 *
 * - Fare values: transportnsw.info "Adult Opal fares", "Child Opal fares" and
 *   "Concession Opal fares", read 8 December 2026 (the last two with
 *   TinyFish). They match the "Opal Fare Values 29 June 2026" sheet of
 *   TfNSW's Opal Fares dataset. Child/Youth and Concession cards pay the same
 *   fares, caps and airport fees.
 * - Distance: metro and train use the shortest track distance between the
 *   two stations, from TfNSW's "Opal Distance Tables" (Open Data Hub,
 *   CC BY 4.0; see opal-distances.ts). Bus, light rail and ferry use the straight line between tap
 *   on and tap off (transportnsw.info "How Opal fares work"; IPART
 *   determination 2025–2028).
 * - Peak: Monday to Thursday except public holidays, 6:30–10am and 3–7pm,
 *   for metro, train, bus and light rail; 30% off at other times. The
 *   morning peak starts at 6am instead at stations only Intercity trains
 *   serve, past Berowra, Emu Plains, Waterfall and Macarthur: each station's
 *   page on transportnsw.info prints its peak times, and the tap-on station
 *   decides (read with TinyFish on 8 December 2026).
 * - Transfers: the same mode within 60 minutes of the last tap off is one
 *   journey with one fare; switching modes within 60 minutes takes $2 off,
 *   $1 for Child/Youth and Concession (transportnsw.info "Opal benefits").
 * - Caps: Adult $19.30 a day Monday to Thursday, $9.65 Friday to Sunday and
 *   public holidays, $50 a week; Child/Youth and Concession $9.65, $4.80 and
 *   $25. The Opal day starts at 4am.
 * - Sydney Airport station access fee: $18.61 Adult, $16.64 Child/Youth and
 *   Concession, outside the caps, with its own weekly cap ($37.75 and
 *   $33.83). Between Airport Link stations it is a flat fee instead, the
 *   same for every card: $12.74 to or from Green Square, $10.34 to or from
 *   Mascot, $5.20 between the Domestic and International stations. The 60-minute
 *   transfer doesn't apply at the airport stations (transportnsw.info
 *   "Getting to and from Sydney Airport", read with TinyFish on 8 December
 *   2026).
 *
 * When MoveAU can't be sure of a band or of peak, it gives both fares as a
 * range. A leg Opal doesn't cover (a booked coach, a private ferry, a bus
 * outside the Opal area) makes the fare unknown; it is never counted as free.
 */

export const OPAL_FARE_SOURCES = {
  fares: 'https://transportnsw.info/tickets-fares/fares/adult-opal-fares',
  childFares: 'https://transportnsw.info/tickets-fares/fares/child-opal-fares',
  concessionFares: 'https://transportnsw.info/tickets-fares/fares/concession-opal-fares',
  peak: 'https://transportnsw.info/tickets-fares/fares/opal-peak-off-peak-fares',
  rules: 'https://transportnsw.info/tickets-fares/fares/how-opal-fares-work',
  benefits: 'https://transportnsw.info/tickets-fares/fares/opal-benefits',
  airport: 'https://transportnsw.info/travel-info/airport-travel/getting-to-from-sydney-airport',
  distances: 'https://opendata.transport.nsw.gov.au/dataset/opal-fares',
  holidays: 'https://www.nsw.gov.au/about-nsw/public-holidays',
} as const;

export const OPAL_FARES_CHECKED = '8 December 2026';

export interface Band {
  /** The band covers distances below this, in km. */
  belowKm: number;
  peak: number;
  offPeak: number;
}

/** One card type's fares, caps and airport fees, in cents. */
export interface OpalFareTable {
  rail: Band[];
  busAndLightRail: Band[];
  /** Ferries have no off-peak fare. */
  ferry: Band[];
  /** Newcastle's Stockton ferry, 0–3 km, is priced like a short bus trip. */
  stockton: Band[];
  dailyCapWeekday: number;
  dailyCapWeekend: number;
  weeklyCap: number;
  transferDiscount: number;
  airportFee: number;
  /** Flat station access fees between Airport Link stations. */
  airportFeeGreenSquare: number;
  airportFeeMascot: number;
  airportFeeBetweenAirports: number;
  airportFeeWeeklyCap: number;
}

/** Adult fares, as printed on transportnsw.info. */
const ADULT: OpalFareTable = {
  rail: [
    { belowKm: 10, peak: 433, offPeak: 303 },
    { belowKm: 20, peak: 538, offPeak: 376 },
    { belowKm: 35, peak: 620, offPeak: 434 },
    { belowKm: 65, peak: 828, offPeak: 579 },
    { belowKm: Infinity, peak: 1066, offPeak: 746 },
  ],
  busAndLightRail: [
    { belowKm: 3, peak: 330, offPeak: 231 },
    { belowKm: 8, peak: 449, offPeak: 314 },
    { belowKm: Infinity, peak: 577, offPeak: 403 },
  ],
  ferry: [
    { belowKm: 9, peak: 735, offPeak: 735 },
    { belowKm: Infinity, peak: 920, offPeak: 920 },
  ],
  stockton: [{ belowKm: Infinity, peak: 330, offPeak: 231 }],
  dailyCapWeekday: 1930,
  dailyCapWeekend: 965,
  weeklyCap: 5000,
  transferDiscount: 200,
  airportFee: 1861,
  airportFeeGreenSquare: 1274,
  airportFeeMascot: 1034,
  airportFeeBetweenAirports: 520,
  airportFeeWeeklyCap: 3775,
};

/** Child/Youth and Concession fares: one table for both, as printed on transportnsw.info. */
const CHILD_AND_CONCESSION: OpalFareTable = {
  rail: [
    { belowKm: 10, peak: 216, offPeak: 151 },
    { belowKm: 20, peak: 269, offPeak: 188 },
    { belowKm: 35, peak: 310, offPeak: 217 },
    { belowKm: 65, peak: 414, offPeak: 289 },
    { belowKm: Infinity, peak: 533, offPeak: 373 },
  ],
  busAndLightRail: [
    { belowKm: 3, peak: 165, offPeak: 115 },
    { belowKm: 8, peak: 224, offPeak: 156 },
    { belowKm: Infinity, peak: 288, offPeak: 201 },
  ],
  ferry: [
    { belowKm: 9, peak: 367, offPeak: 367 },
    { belowKm: Infinity, peak: 460, offPeak: 460 },
  ],
  stockton: [{ belowKm: Infinity, peak: 165, offPeak: 115 }],
  dailyCapWeekday: 965,
  dailyCapWeekend: 480,
  weeklyCap: 2500,
  transferDiscount: 100,
  airportFee: 1664,
  airportFeeGreenSquare: 1274,
  airportFeeMascot: 1034,
  airportFeeBetweenAirports: 520,
  airportFeeWeeklyCap: 3383,
};

export const OPAL_FARE_TABLES: Record<OpalCard, OpalFareTable> = { adult: ADULT, child: CHILD_AND_CONCESSION, concession: CHILD_AND_CONCESSION };

/** Same-mode trips within this many minutes of the last tap off are one journey; switching modes gets the transfer discount. */
const TRANSFER_MINUTES = 60;

/** NSW public holidays (nsw.gov.au, read 8 December 2026). The Bank Holiday is not one. */
const PUBLIC_HOLIDAYS = new Set([
  '2026-01-01', '2026-01-26', '2026-04-03', '2026-04-04', '2026-04-05', '2026-04-06', '2026-04-25', '2026-04-27', '2026-06-08', '2026-10-05', '2026-12-25', '2026-12-26', '2026-12-28',
  '2027-01-01', '2027-01-26', '2027-03-26', '2027-03-27', '2027-03-28', '2027-03-29', '2027-04-25', '2027-04-26', '2027-06-14', '2027-10-04', '2027-12-25', '2027-12-26', '2027-12-27', '2027-12-28',
]);
const HOLIDAYS_KNOWN_FROM = '2026-01-01';
const HOLIDAYS_KNOWN_TO = '2027-12-31';

export type FareMode = 'rail' | 'bus' | 'light_rail' | 'ferry';

export interface FareStop {
  /** The stop's id, then its parent's and grandparent's: a platform, its station, the area. */
  ids: string[];
  name: string | null;
  location: LngLat | null;
}

export interface FareLeg {
  /** Null for a leg Opal doesn't price: the reason is in `notOpal`. */
  mode: FareMode | null;
  notOpal: string | null;
  /** Newcastle's Stockton ferry. */
  stockton: boolean;
  startAt: number;
  endAt: number;
  from: FareStop;
  to: FareStop;
  /** Length of the line the service follows, from the planner's path; null when it gave none. */
  pathKm: number | null;
}

/** The official track distance between two metro or train stations, in km. */
export interface RailDistances {
  km(from: FareStop, to: FareStop): number | null;
  /** True when the station is in the table, so it is on the Opal rail network. */
  has(stop: FareStop): boolean;
}

export interface FareEstimate {
  /** The Opal fare in cents; min and max differ when MoveAU can't be sure of a band or of peak. Null when unknown. */
  minCents: number | null;
  maxCents: number | null;
  explanation: string;
}

interface Group {
  mode: FareMode;
  legs: FareLeg[];
  /** Switched from another mode within 60 minutes: the transfer discount applies. */
  transfer: boolean;
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const range = (min: number, max: number) => (min === max ? money(min) : `${money(min)}–${money(max)}`);
const km = (value: number) => (value < 10 ? value.toFixed(1) : String(Math.round(value)));
const MODE_WORD: Record<FareMode, string> = { rail: 'Train/Metro', bus: 'Bus', light_rail: 'Light rail', ferry: 'Ferry' };

/** Sydney wall-clock parts of a moment. */
function sydney(epochMs: number): { date: string; weekday: number; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
      .formatToParts(epochMs)
      .map((part) => [part.type, part.value]),
  );
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(String(parts.weekday)) + 1;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, weekday, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** Monday to Thursday and not a public holiday; null when the date is past the holiday list. */
function peakDay(date: string, weekday: number): boolean | null {
  if (weekday > 4) return false;
  if (date < HOLIDAYS_KNOWN_FROM || date > HOLIDAYS_KNOWN_TO) return null;
  return !PUBLIC_HOLIDAYS.has(date);
}

/** The morning peak starts at 6:30am, or 6am at stations only Intercity trains serve. Minutes after midnight. */
export const MORNING_PEAK_START = 390;
export const EARLY_MORNING_PEAK_START = 360;
const inPeakWindow = (minutes: number, morningStart: number) => (minutes >= morningStart && minutes < 600) || (minutes >= 900 && minutes < 1140);

/**
 * Whether a train station is one only Intercity trains serve, where the
 * morning peak starts at 6am: past Berowra, Emu Plains, Waterfall and
 * Macarthur, the ends of the Sydney Trains network. Checked against the
 * station pages on transportnsw.info on 8 December 2026: Berowra, Emu Plains,
 * Waterfall and Macarthur say 6.30am; Cowan, Hawkesbury River, Gosford,
 * Tuggerah, Newcastle Interchange, Lapstone, Katoomba, Bathurst, Helensburgh,
 * Otford, Wollongong, Menangle Park, Menangle and Picton say 6am.
 */
export function earlyMorningPeak({ lat, lng }: LngLat): boolean {
  return (
    (lat > -33.61 && lng > 151.0) || // Central Coast, Newcastle and the Hunter: past Berowra
    lng < 150.65 || // the Blue Mountains and west: past Emu Plains
    lat < -34.15 || // the South Coast and Southern Highlands: past Waterfall
    (lat < -34.085 && lng < 150.78) // Menangle Park onward: past Macarthur
  );
}

/**
 * Whether a tap on just before `departAt` is at peak: true, false, or null when
 * it could be either. You tap on a few minutes before the service leaves, so a
 * departure just after the start or end of a peak could be charged either way.
 * `morningStart` is null when the station's morning peak start isn't known.
 */
export function peakAt(departAt: number, morningStart: number | null = MORNING_PEAK_START): boolean | null {
  const starts = morningStart === null ? [EARLY_MORNING_PEAK_START, MORNING_PEAK_START] : [morningStart];
  const answers = new Set<boolean | null>();
  for (const before of [0, 10]) {
    const at = sydney(departAt - before * 60_000);
    const day = peakDay(at.date, at.weekday);
    if (day === false) {
      answers.add(false);
      continue;
    }
    const inPeak = new Set(starts.map((start) => inPeakWindow(at.minutes, start)));
    const value = inPeak.size === 1 ? [...inPeak][0]! : null;
    answers.add(day === null && value !== false ? null : value);
  }
  return answers.size === 1 ? [...answers][0]! : null;
}

/** When the morning peak starts for a journey's tap on. */
function morningStartFor(mode: FareMode, tapOn: FareStop): number | null {
  if (mode !== 'rail') return MORNING_PEAK_START;
  if (!tapOn.location) return null;
  return earlyMorningPeak(tapOn.location) ? EARLY_MORNING_PEAK_START : MORNING_PEAK_START;
}

/** The Opal day (from 4am) a moment falls in, and whether its cap is the lower Friday-to-Sunday one. */
function capFor(epochMs: number, table: OpalFareTable): { cents: number; weekend: boolean | null } {
  const at = sydney(epochMs - 4 * 3_600_000);
  if (at.weekday > 4) return { cents: table.dailyCapWeekend, weekend: true };
  if (at.date < HOLIDAYS_KNOWN_FROM || at.date > HOLIDAYS_KNOWN_TO) return { cents: table.dailyCapWeekday, weekend: null };
  return PUBLIC_HOLIDAYS.has(at.date) ? { cents: table.dailyCapWeekend, weekend: true } : { cents: table.dailyCapWeekday, weekend: false };
}

const bandIndex = (bands: Band[], distance: number) => Math.max(0, bands.findIndex((band) => distance < band.belowKm));

/** Fares for every band a distance between `low` and `high` km could fall in, at peak, off-peak, or both. */
function fareRange(bands: Band[], low: number, high: number, peak: boolean | null): { min: number; max: number } {
  const lowBand = bands[bandIndex(bands, low)]!;
  const highBand = bands[bandIndex(bands, high)]!;
  return {
    min: peak === true ? lowBand.peak : lowBand.offPeak,
    max: peak === false ? highBand.offPeak : highBand.peak,
  };
}

type AirportLinkStation = 'domestic' | 'international' | 'mascot' | 'green_square';

/** Which Airport Link station a stop is, by the station's name (before any ", suburb"). */
function airportLinkStation(stop: FareStop): AirportLinkStation | null {
  const name = (stop.name ?? '').split(',')[0]!.trim();
  if (/\bdomestic airport\b/i.test(name)) return 'domestic';
  if (/\binternational airport\b/i.test(name)) return 'international';
  if (/^mascot\b/i.test(name)) return 'mascot';
  if (/^green square\b/i.test(name)) return 'green_square';
  return null;
}
const isAirportStation = (station: AirportLinkStation | null) => station === 'domestic' || station === 'international';
const isAirport = (stop: FareStop) => isAirportStation(airportLinkStation(stop));

/** The Sydney Airport station access fee for a train trip from `a` to `b`, in cents. */
export function airportFeeFor(a: FareStop, b: FareStop, card: OpalCard = 'adult'): number {
  const table = OPAL_FARE_TABLES[card];
  const from = airportLinkStation(a);
  const to = airportLinkStation(b);
  if (!isAirportStation(from) && !isAirportStation(to)) return 0;
  if (isAirportStation(from) && isAirportStation(to)) return from === to ? 0 : table.airportFeeBetweenAirports;
  const other = isAirportStation(from) ? to : from;
  if (other === 'green_square') return table.airportFeeGreenSquare;
  if (other === 'mascot') return table.airportFeeMascot;
  return table.airportFee;
}

function metres(a: FareStop, b: FareStop): number | null {
  return a.location && b.location ? straightMetres(a.location, b.location) : null;
}

/** Groups legs into Opal journeys: one fare per run of the same mode, a discount when switching. */
function groupLegs(legs: FareLeg[]): Group[] {
  const groups: Group[] = [];
  for (const leg of legs) {
    const mode = leg.mode!;
    const last = groups[groups.length - 1];
    const lastLeg = last?.legs[last.legs.length - 1];
    const within = lastLeg ? leg.startAt - lastLeg.endAt <= TRANSFER_MINUTES * 60_000 : false;
    // The 60-minute transfer doesn't apply at the airport stations.
    const airportBreak = lastLeg ? isAirport(lastLeg.to) || isAirport(leg.from) : false;
    if (last && within && !airportBreak && last.mode === mode) last.legs.push(leg);
    else groups.push({ mode, legs: [leg], transfer: Boolean(last && within && !airportBreak) });
  }
  return groups;
}

interface Priced {
  min: number;
  max: number;
  line: string;
  /** Airport station access fees for this part. */
  airportFee: number;
}

function priceGroup(group: Group, rail: RailDistances | null, card: OpalCard): Priced | { unknown: string } {
  const table = OPAL_FARE_TABLES[card];
  const first = group.legs[0]!;
  const last = group.legs[group.legs.length - 1]!;
  const peak = group.mode === 'ferry' && !first.stockton ? false : peakAt(first.startAt, morningStartFor(group.mode, first.from));
  const when = peak === null ? 'peak or off-peak' : peak ? 'peak' : 'off-peak';

  if (group.mode === 'rail') {
    let low: number;
    let high: number;
    let how: string;
    const official = rail?.km(first.from, last.to) ?? null;
    if (official !== null) {
      low = high = official;
      how = `${km(official)} km by TfNSW's track distance table`;
    } else {
      const straight = metres(first.from, last.to);
      const path = group.legs.every((leg) => leg.pathKm !== null) ? group.legs.reduce((sum, leg) => sum + leg.pathKm!, 0) : null;
      if (straight === null && path === null) return { unknown: "MoveAU couldn't work out how far the train goes." };
      // The track can't be shorter than the straight line, and the shortest track is no longer than the line the train follows.
      const straightKm = straight === null ? null : straight / 1000;
      high = path ?? straightKm! * 1.5;
      low = Math.max(straightKm ?? 0, path === null ? 0 : path * 0.92);
      if (low > high) low = high;
      how = path === null ? `about ${km(low)}–${km(high)} km` : `about ${km(path)} km along the line`;
    }
    const { min, max } = fareRange(table.rail, low, high, peak);
    const airportFee = airportFeeFor(first.from, last.to, card);
    return { min, max, line: `${MODE_WORD.rail} ${how}, ${when}: ${range(min, max)}`, airportFee };
  }

  // Bus, light rail and ferry: the longest straight line from any tap on to any later tap off.
  let longest = 0;
  for (let i = 0; i < group.legs.length; i++) {
    for (let j = i; j < group.legs.length; j++) {
      const distance = metres(group.legs[i]!.from, group.legs[j]!.to);
      if (distance === null) return { unknown: `MoveAU doesn't know where the ${MODE_WORD[group.mode].toLowerCase()} stops are.` };
      longest = Math.max(longest, distance / 1000);
    }
  }
  const bands = group.mode === 'ferry' ? (first.stockton ? table.stockton : table.ferry) : table.busAndLightRail;
  // Readers record where the vehicle is when you tap, so allow a little either side of a band's edge.
  const { min, max } = fareRange(bands, Math.max(0, longest - 0.2), longest + 0.2, peak);
  const word = first.stockton ? 'Stockton ferry' : MODE_WORD[group.mode];
  return { min, max, line: `${word} ${km(longest)} km, ${group.mode === 'ferry' && !first.stockton ? 'same fare all day' : when}: ${range(min, max)}`, airportFee: 0 };
}

/**
 * The Opal fare for a journey's legs, walking legs left out, for one card type.
 * Null when the journey has no public transport.
 */
export function estimateOpalFare(legs: FareLeg[], rail: RailDistances | null, card: OpalCard = 'adult'): FareEstimate | null {
  const table = OPAL_FARE_TABLES[card];
  if (!legs.length) return null;
  const notOpal = legs.find((leg) => leg.mode === null);
  if (notOpal) return { minCents: null, maxCents: null, explanation: notOpal.notOpal ?? 'Part of this trip is not on Opal, so its fare is unknown.' };

  const groups = groupLegs(legs);
  let min = 0;
  let max = 0;
  let airport = 0;
  const lines: string[] = [];
  for (const group of groups) {
    const priced = priceGroup(group, rail, card);
    if ('unknown' in priced) return { minCents: null, maxCents: null, explanation: priced.unknown };
    let partMin = priced.min;
    let partMax = priced.max;
    let line = priced.line;
    if (group.transfer) {
      partMin = Math.max(0, partMin - table.transferDiscount);
      partMax = Math.max(0, partMax - table.transferDiscount);
      line += ` less the ${money(table.transferDiscount)} transfer discount`;
    }
    min += partMin;
    max += partMax;
    airport += priced.airportFee;
    lines.push(line);
  }

  const cap = capFor(legs[0]!.startAt, table);
  const notes: string[] = [];
  if (max > cap.cents) {
    notes.push(`capped at ${money(cap.cents)} a day`);
    max = cap.cents;
    min = Math.min(min, cap.cents);
  }
  if (airport) {
    airport = Math.min(airport, table.airportFeeWeeklyCap);
    notes.push(`plus the ${money(airport)} airport station access fee`);
    min += airport;
    max += airport;
  }
  if (cap.weekend === null) notes.push("MoveAU's public holiday list ends in 2027");
  const sure = min === max;
  const explanation = [`${OPAL_CARD_LABELS[card]} Opal ${sure ? 'fare' : 'fare range'} from TfNSW's published fares.`, `${lines.join('; ')}.`, notes.length ? `${notes.join('; ')}.` : '', 'Less if you have already travelled today.']
    .filter(Boolean)
    .join(' ');
  return { minCents: min, maxCents: max, explanation: explanation.length > 300 ? `${explanation.slice(0, 297)}…` : explanation };
}

/** The fare for every Opal card type. Null when the journey has no public transport. */
export function estimateOpalFares(legs: FareLeg[], rail: RailDistances | null): Record<OpalCard, FareEstimate> | null {
  if (!legs.length) return null;
  return Object.fromEntries(OPAL_CARDS.map((card) => [card, estimateOpalFare(legs, rail, card)!])) as Record<OpalCard, FareEstimate>;
}

/** Bus areas on Opal, as TfNSW names them: Sydney, the Blue Mountains, Central Coast, Hunter and Illawarra. MoveAU's own outline of them. */
const OPAL_BUS_AREAS: Array<[south: number, north: number, west: number, east: number]> = [
  [-34.76, -33.15, 150.25, 151.65], // Sydney, Blue Mountains, Central Coast, Illawarra
  [-33.15, -32.55, 151.25, 152.2], // Newcastle, Lake Macquarie, Maitland, Cessnock, Port Stephens
];
/** The Opal rail network's reach, for when the official distance table isn't loaded: Scone, Dungog, Bathurst, Goulburn, Bomaderry. */
const OPAL_RAIL_AREA: [number, number, number, number] = [-35.0, -32.0, 149.5, 152.0];

const inside = (point: LngLat | null, [south, north, west, east]: [number, number, number, number]) =>
  Boolean(point && point.lat >= south && point.lat <= north && point.lng >= west && point.lng <= east);

/** Which Opal mode a planner leg is, or why it isn't on Opal. */
export function opalModeOf(input: {
  productClass: number | null;
  productName: string | null;
  line: string | null;
  operator: string | null;
  from: FareStop;
  to: FareStop;
}): { mode: FareMode | null; notOpal: string | null; stockton: boolean } {
  const { productClass, productName, line, operator, from, to } = input;
  const no = (why: string) => ({ mode: null, notOpal: why, stockton: false });
  if (productName && /replacement|temporary/i.test(productName)) return no('Replacement buses are charged as the train trip they replace, which MoveAU cannot price yet.');
  switch (productClass) {
    case 1:
    case 2: {
      if (![from, to].every((stop) => !stop.location || inside(stop.location, OPAL_RAIL_AREA))) return no('This train runs outside the Opal network, so it is booked and priced separately.');
      return { mode: 'rail', notOpal: null, stockton: false };
    }
    case 4:
      return { mode: 'light_rail', notOpal: null, stockton: false };
    case 5:
    case 11:
      if (![from, to].every((stop) => OPAL_BUS_AREAS.some((area) => inside(stop.location, area)))) return no('This bus is outside the Opal area, so its fare is unknown.');
      return { mode: 'bus', notOpal: null, stockton: false };
    case 9: {
      const stockton = [from, to].every((stop) => stop.location !== null && stop.location.lat > -33.2);
      if (stockton) return { mode: 'ferry', notOpal: null, stockton: true };
      // Sydney Ferries run the F lines; private ferries charge their own (OpalPay) fares.
      if (/^F\d+$/i.test(line ?? '') || /sydney ferries/i.test(operator ?? '')) return { mode: 'ferry', notOpal: null, stockton: false };
      return no('This ferry sets its own fares, so the fare is unknown.');
    }
    case 7:
      return no('NSW TrainLink coaches are booked separately, so the fare is unknown.');
    default:
      return no('Part of this trip is not on Opal, so its fare is unknown.');
  }
}
