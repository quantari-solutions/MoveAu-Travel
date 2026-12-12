import { CARPARK_HISTORY_PATH, DEFAULT_FACILITY_IDS, parseCarparkHistory } from '@moveau/provider-adapters';
import { roadTime } from './live-trips';
import { sydneyDate } from './routes/parking';
import { USER_AGENT } from './routing';
import type { RailDistances } from './opal-fares';
import type { FoodPlaces } from './food-places';
import { fareStop, journeysFromTrip, networkCode, placesFromStopFinder, shapeOf, stopFinderParams, TfnswError, tripParams, type TfnswClient } from './tfnsw';

/**
 * A check of the outside services the trip and search features use, run once
 * when the server starts: one place search, one trip, one day of car park
 * history, one road route and one Photon search. Each is logged as a
 * `provider-check` event with counts, status and timing only. The places used
 * are fixed public landmarks (Central and Parramatta stations), never a
 * traveller's. It answers "is the key subscribed and does the answer parse?"
 * without waiting for someone to use the app.
 */

export interface ProviderCheckDeps {
  fetch: typeof fetch;
  tfnsw: TfnswClient | null;
  valhallaUrl: string | null;
  geocoderUrl: string | null;
  now: () => number;
  log: (event: Record<string, unknown>) => void;
  /** TfNSW's station track distances, once downloaded, to check that Opal fares can be worked out. */
  rail?: () => Promise<RailDistances | null>;
  /** Places to eat from OpenStreetMap, to check that the Overpass server answers. */
  foodPlaces?: FoodPlaces | null;
}

const CENTRAL = { lng: 151.2063, lat: -33.8832 };
const PARRAMATTA = { lng: 151.0045, lat: -33.817 };
const TOWN_HALL = { lng: 151.2068, lat: -33.8731 };

const failureOf = (error: unknown) =>
  error instanceof TfnswError ? { failure: error.failure, status: error.status, code: error.cause_code } : { failure: 'error', status: null, code: networkCode(error) ?? (error as Error).name };

export async function checkProviders(deps: ProviderCheckDeps): Promise<void> {
  const run = async (check: string, work: () => Promise<Record<string, unknown>>) => {
    const started = Date.now();
    try {
      deps.log({ event: 'provider-check', check, ok: true, ...(await work()), ms: Date.now() - started });
    } catch (error) {
      deps.log({ event: 'provider-check', check, ok: false, ...failureOf(error), ms: Date.now() - started });
    }
  };
  const tfnsw = deps.tfnsw;
  if (tfnsw) {
    await run('tfnsw-place-finder', async () => {
      const body = await tfnsw.get('/v1/tp/stop_finder', stopFinderParams('Schofields'));
      const places = placesFromStopFinder(body);
      // The kinds TfNSW sent (stop, suburb, street…), counted: names are not logged.
      const rawTypes: Record<string, number> = {};
      for (const item of (body as { locations?: Array<{ type?: unknown }> } | null)?.locations ?? []) {
        const type = typeof item?.type === 'string' ? item.type.slice(0, 20) : typeof item?.type;
        rawTypes[type] = (rawTypes[type] ?? 0) + 1;
      }
      return { places: places.length, kinds: [...new Set(places.map((place) => place.kind))], rawTypes, ...(places.length ? {} : { shape: shapeOf(body) }) };
    });
    await run('tfnsw-trip-planner', async () => {
      const body = await tfnsw.get('/v1/tp/trip', tripParams(CENTRAL, PARRAMATTA, deps.now() + 10 * 60_000, 'depart'));
      const rail = (await deps.rail?.()) ?? null;
      const { journeys, skipped } = journeysFromTrip(body, { rail });
      deps.log({ event: 'provider-check', check: 'opal-fares', ok: journeys.some((journey) => journey.fareCents !== null || journey.fareEstimates?.adult.maxCents != null), ...opalFareCheck(body, journeys, rail) });
      // Where fares are in the answer, by field names and types only.
      const first = (body as { journeys?: Array<Record<string, unknown>> } | null)?.journeys?.[0];
      const firstTicket = (first?.fare as { tickets?: Array<Record<string, unknown>> } | undefined)?.tickets?.[0];
      const fareLayout = first
        ? {
            journeyFields: Object.keys(first).slice(0, 30),
            fareShape: shapeOf(first.fare),
            ticketFields: firstTicket ? Object.keys(firstTicket).slice(0, 40) : null,
            // Rider categories are fixed words such as ADULT; prices are not logged.
            ticketPersons: [...new Set(((first.fare as { tickets?: Array<{ person?: unknown }> } | undefined)?.tickets ?? []).map((ticket) => (typeof ticket.person === 'string' ? ticket.person.slice(0, 20) : typeof ticket.person)))].slice(0, 8),
            priceType: firstTicket ? typeof firstTicket.priceBrutto : null,
          }
        : {};
      return {
        journeys: journeys.length,
        skipped,
        withFare: journeys.filter((journey) => journey.fareCents !== null).length,
        realTimeLegs: journeys.flatMap((journey) => journey.legs).filter((leg) => leg.live).length,
        ...(journeys.length ? {} : { shape: shapeOf(body) }),
        ...(journeys.length && journeys.every((journey) => journey.fareCents === null) ? fareLayout : {}),
      };
    });
    await run('tfnsw-carpark-history', async () => {
      const body = await tfnsw.get(CARPARK_HISTORY_PATH, { facility: DEFAULT_FACILITY_IDS[0]!, eventdate: sydneyDate(deps.now() - 7 * 86_400_000) });
      const { readings, skipped } = parseCarparkHistory(body);
      return { readings: readings.length, skipped, ...(readings.length || skipped ? {} : { shape: shapeOf(body) }) };
    });
  }
  if (deps.valhallaUrl) {
    await run('valhalla-route', async () => {
      const road = await roadTime({ fetch: deps.fetch, tfnsw: null, valhallaUrl: deps.valhallaUrl, log: () => undefined }, CENTRAL, TOWN_HALL, 'drive');
      // roadTime gives null for a refusal, an error status or no connection alike.
      if (!road) throw Object.assign(new Error('The router gave no route.'), { name: 'NoRoute' });
      return { minutes: road.minutes, km: road.km };
    });
  }
  if (deps.foodPlaces) {
    await run('food-places', async () => {
      const places = await deps.foodPlaces!.near(TOWN_HALL, 400);
      if (!places) throw Object.assign(new Error('The Overpass server gave no answer.'), { name: 'NoAnswer' });
      return { places: places.length, withHours: places.filter((place) => place.openingHours).length, withDiets: places.filter((place) => Object.keys(place.diets).length).length };
    });
  }
  if (deps.geocoderUrl) {
    await run('photon-search', async () => {
      const response = await deps.fetch(`${deps.geocoderUrl!.replace(/\/$/, '')}/api/?q=Parramatta&limit=1`, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(6_000) });
      return { status: response.status };
    });
  }
}

/**
 * Whether MoveAU could work out Opal fares for the check trip, as counts and
 * field names: how many journeys got a fare, a range or none (with the fixed
 * reason), and whether the planner's stations were found in TfNSW's track
 * distance table by station number or by name. Prices and stop names are not
 * logged; ids are summarised as their digit counts.
 */
export function opalFareCheck(body: unknown, journeys: ReturnType<typeof journeysFromTrip>['journeys'], rail: RailDistances | null): Record<string, unknown> {
  const count = (values: string[]) => Object.fromEntries([...values.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map<string, number>())].slice(0, 12));
  const estimates = journeys.map((journey) => journey.fareEstimates?.adult ?? null);
  const reduced = journeys.map((journey) => journey.fareEstimates?.child ?? null);
  type RawLeg = { origin?: Record<string, unknown>; destination?: Record<string, unknown>; coords?: unknown; transportation?: { disassembledName?: unknown; product?: Record<string, unknown>; operator?: Record<string, unknown> } };
  const legs = ((body as { journeys?: Array<{ legs?: RawLeg[] }> } | null)?.journeys ?? []).flatMap((journey) => journey.legs ?? []);
  const rides = legs.filter((leg) => typeof leg.transportation?.product?.class === 'number' && ![99, 100, 107].includes(leg.transportation.product.class as number));
  const railStops = rides.filter((leg) => [1, 2].includes(leg.transportation!.product!.class as number)).flatMap((leg) => [fareStop((leg.origin ?? null) as never), fareStop((leg.destination ?? null) as never)]);
  const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 40) : typeof value);
  const first = rides[0];
  const keys = (value: unknown) => (value && typeof value === 'object' ? Object.keys(value).slice(0, 30) : null);
  return {
    distanceTable: rail ? 'loaded' : 'not loaded',
    journeys: journeys.length,
    fromPlanner: journeys.filter((journey) => journey.fareCents !== null).length,
    exact: estimates.filter((estimate) => estimate?.maxCents != null && estimate.minCents === estimate.maxCents).length,
    ranges: estimates.filter((estimate) => estimate?.maxCents != null && estimate.minCents !== estimate.maxCents).length,
    // Child/Youth and Concession fares (one table): how many came out exact, and whether each is below the adult fare.
    childExact: reduced.filter((estimate) => estimate?.maxCents != null && estimate.minCents === estimate.maxCents).length,
    childBelowAdult: reduced.filter((estimate, index) => estimate?.maxCents != null && estimates[index]?.maxCents != null && estimate.maxCents < estimates[index]!.maxCents!).length,
    // Unknown fares carry a fixed sentence (no places or prices).
    unknown: count(estimates.filter((estimate) => estimate && estimate.maxCents == null).map((estimate) => estimate!.explanation.slice(0, 120))),
    railStops: {
      total: railStops.length,
      byId: rail ? railStops.filter((stop) => rail.has({ ...stop, name: null })).length : null,
      byName: rail ? railStops.filter((stop) => rail.has({ ...stop, ids: [] })).length : null,
      matched: rail ? railStops.filter((stop) => rail.has(stop)).length : null,
      idDigits: count(railStops.map((stop) => stop.ids.map((id) => (/^\d+$/.test(id) ? `${id.length}d` : 'text')).join('>') || 'none')),
    },
    ridesWithPath: rides.filter((leg) => Array.isArray(leg.coords) && leg.coords.length > 1).length,
    rides: rides.length,
    operators: count(rides.map((leg) => text(leg.transportation?.operator?.name))),
    products: count(rides.map((leg) => text(leg.transportation?.product?.name))),
    lines: count(rides.map((leg) => text(leg.transportation?.disassembledName))),
    legFields: first
      ? { origin: keys(first.origin), originParent: keys(first.origin?.parent), operator: keys(first.transportation?.operator), product: keys(first.transportation?.product) }
      : null,
  };
}

/**
 * What the live vehicle feeds send, as counts: which route-code prefixes, and
 * whether occupancy, bearing and labels are filled. The app turns route codes
 * into line names; this shows whether the codes it knows are the ones arriving.
 * Public timetable codes only: nothing about any traveller.
 */
export function summariseVehicles(vehicles: ReadonlyArray<{ mode: string; operator?: string | null; routeId: string | null; label: string | null; occupancy: string | null; bearing: number | null; positionSource: string; state: string }>): Record<string, unknown> {
  const count = (values: string[]) => Object.fromEntries([...values.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]).slice(0, 25));
  const prefix = (routeId: string | null) => (routeId ? routeId.split(/[_\s-]/)[0]!.slice(0, 12) : '(none)');
  const modes = [...new Set(vehicles.map((vehicle) => vehicle.mode))];
  const sample = (pick: (vehicle: (typeof vehicles)[number]) => string | null, size: number) =>
    Object.fromEntries(modes.map((mode) => [mode, [...new Set(vehicles.filter((vehicle) => vehicle.mode === mode).map(pick).filter(Boolean))].slice(0, size).map((value) => String(value).trim().slice(0, 60))]));
  return {
    check: 'vehicle-fields',
    total: vehicles.length,
    modes: count(vehicles.map((vehicle) => vehicle.mode)),
    operators: count(vehicles.map((vehicle) => vehicle.operator ?? '(none)')),
    routePrefixes: count(vehicles.map((vehicle) => `${vehicle.mode}:${prefix(vehicle.routeId)}`)),
    sampleRouteIds: sample((vehicle) => vehicle.routeId, 4),
    sampleLabels: sample((vehicle) => vehicle.label, 3),
    withOccupancy: vehicles.filter((vehicle) => vehicle.occupancy).length,
    withBearing: vehicles.filter((vehicle) => vehicle.bearing !== null).length,
    estimated: vehicles.filter((vehicle) => vehicle.positionSource === 'ESTIMATED').length,
    states: count(vehicles.map((vehicle) => vehicle.state)),
  };
}
