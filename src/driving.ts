import type { Intent } from './conversation.ts';
import { consumedCost, fillCost, freshness, totalOf, type Feed, type FuelType, type Geometry, type Place, type Source, type TripCost } from './model.ts';
import { unavailable, type DriveRoute, type Parking, type Price, type Providers, type Station } from './provider.ts';
import { distanceMetres, inCorridor } from './spatial.ts';
import { localMinute, MINUTE, resolveTime, SECOND } from './time.ts';

export type TemporalConstraint = ReturnType<typeof resolveTime> | null;

export interface FuelStop {
  station: Station;
  stationArrival: number;
  price: Price;
  litres: number;
  opening: 'open' | 'unknown';
  extraMetres: number;
  extraTravelSeconds: number;
  extraSecondsWithRefuel: number;
  extraFuelCents: number | null;
  extraTollsCents: number | null;
  fillCents: number;
  effectiveCents: number | null;
  source: Source;
}

export interface DriveJourney {
  id: string;
  kind: 'drive';
  title: string;
  route: DriveRoute;
  geometry: Geometry[];
  metres: number;
  seconds: number;
  leaveAt: number;
  arrivalAt: number;
  parking: Parking | null;
  fuelStop: FuelStop | null;
  cost: TripCost;
  warnings: string[];
  sources: Source[];
}

export async function safeFeed<T>(get: () => Promise<Feed<T>>, failure: string): Promise<Feed<T>> {
  try { return await get(); } catch { return unavailable(failure); }
}

export function effectivePrice(station: Station, fuel: FuelType, at: number): Price | null {
  return station.prices.filter(price => price.fuel === fuel && price.effectiveFrom <= at
    && (price.effectiveUntil === null || at < price.effectiveUntil))
    .sort((a, b) => b.effectiveFrom - a.effectiveFrom)[0] ?? null;
}

export function referencePrice(stations: Station[], from: Place, fuel: FuelType, at: number): number | null {
  return stations.map(station => ({ distance: distanceMetres(station.coordinate, from.coordinate), price: effectivePrice(station, fuel, at) }))
    .filter(item => item.price !== null && item.distance <= 10000)
    .sort((a, b) => a.distance - b.distance)[0]?.price?.tenthsOfCentPerLitre ?? null;
}

function opening(station: Station, at: number, zone: string) {
  if (!station.openingHours) return 'unknown';
  const { openMinute, closeMinute } = station.openingHours;
  if (openMinute === 0 && closeMinute === 1440) return 'open';
  const minute = localMinute(at, zone);
  const elapsed = (minute - openMinute + 1440) % 1440;
  const span = (closeMinute - openMinute + 1440) % 1440;
  return elapsed + Math.ceil(station.stopSeconds / 60) <= span && elapsed < span ? 'open' : 'closed';
}

function measures(route: DriveRoute) {
  return route.legs.reduce((result, item) => ({ metres: result.metres + item.metres, seconds: result.seconds + item.seconds }), { metres: 0, seconds: 0 });
}

interface DriveInput {
  providers: Providers;
  from: Place;
  to: Place;
  intent: Intent;
  time: TemporalConstraint;
  now: number;
}

export async function planDriving({ providers, from, to, intent, time, now }: DriveInput) {
  const issues: string[] = [];
  const prefs = intent.prefs;
  const plannedAt = time?.at ?? now;
  const [parkingFeed, fuelFeed] = await Promise.all([
    safeFeed(() => providers.parking(to, now), 'Parking provider failed.'),
    safeFeed(() => providers.fuel(from, now), 'Fuel provider failed.'),
  ]);
  const facilities = (parkingFeed.data ?? []).filter(item => distanceMetres(to.coordinate, item.coordinate) <= 2000);
  const parking = facilities.filter(item => item.available !== 0 && (!prefs.accessible || item.accessible === true)
    && item.walkSeconds !== null && item.walkSeconds <= prefs.maxWalkMinutes * 60)
    .sort((a, b) => (a.feeCents ?? Infinity) - (b.feeCents ?? Infinity) || a.walkSeconds! - b.walkSeconds!)[0] ?? null;
  if (!parking) issues.push(parkingFeed.issue ?? 'No destination parking with a known walking time meets the constraints.');
  const endpoint = parking ? { ...to, id: parking.id, name: parking.name, coordinate: parking.coordinate } : to;
  const routing = await safeFeed(() => providers.drive(from, endpoint, null, prefs, plannedAt), 'Road routing provider failed.');
  if (!routing.data) return { options: [] as DriveJourney[], issues: [...issues, routing.issue] };
  const eligible = (route: DriveRoute) => route.legs.length > 0
    && route.legs.every(item => Number.isSafeInteger(item.metres) && item.metres >= 0 && Number.isSafeInteger(item.seconds) && item.seconds >= 0)
    && (route.source.expiresAt === null || route.source.expiresAt > now)
    && !route.closed && (!prefs.avoidTolls || route.tolled === false);
  const baselines = routing.data.filter(eligible).sort((a, b) => measures(a).seconds - measures(b).seconds);
  if (!baselines.length) return { options: [] as DriveJourney[], issues: [...issues, 'No open road route meets the toll restriction.'] };
  const fuelStatus = fuelFeed.source ? freshness(fuelFeed.source, now) : null;
  const freshFuel = fuelStatus === 'observed' || fuelStatus === 'synthetic';
  const priceReference = freshFuel ? referencePrice(fuelFeed.data ?? [], from, prefs.fuelType, plannedAt) : null;
  // A confirmed destination walk is needed for any strict arrival or step-free constraint.
  if (!parking && (time?.kind === 'arrive' || prefs.accessible)) return { options: [] as DriveJourney[], issues };

  function build(route: DriveRoute, via: Station | null): DriveJourney | null {
    if (via && route.legs.length !== 2) return null;
    const metrics = measures(route);
    const stopSeconds = via?.stopSeconds ?? 0;
    const seconds = metrics.seconds + (parking?.walkSeconds ?? 0) + stopSeconds;
    const leaveAt = time?.kind === 'arrive' ? time.at - prefs.bufferMinutes * MINUTE - seconds * SECOND : plannedAt;
    if (leaveAt < now) return null;
    const range = prefs.rangeKm;
    if (range !== null && (via ? route.legs[0].metres : metrics.metres) > range * 1000) return null;
    const warnings = parking ? [] : ['Travel time ends at the address. Parking and the final walk are unknown.'];
    let fuelStop: FuelStop | null = null;
    if (via && fuelFeed.source) {
      const baseline = baselines.find(item => item.comparisonKey === route.comparisonKey);
      if (!baseline) return null;
      const counterfactual = measures(baseline);
      const extraMetres = metrics.metres - counterfactual.metres;
      const extraTravelSeconds = metrics.seconds - counterfactual.seconds;
      const extraSecondsWithRefuel = extraTravelSeconds + stopSeconds;
      if (extraSecondsWithRefuel > 60 * prefs.maxDetourMinutes) return null;
      const stationArrival = leaveAt + route.legs[0].seconds * SECOND;
      const price = effectivePrice(via, prefs.fuelType, stationArrival);
      const status = opening(via, stationArrival, from.timeZone);
      if (!price || status === 'closed') return null;
      if (status === 'unknown') warnings.push('Station hours are unknown. Check that it is open before diverting.');
      if (range !== null) warnings.push('Entered remaining range is checked to the station. Range after refuelling depends on the vehicle.');
      const extraFuel = consumedCost(Math.abs(extraMetres), prefs.consumption, priceReference ?? price.tenthsOfCentPerLitre);
      const extraFuelCents = extraFuel === null ? null : extraFuel * Math.sign(extraMetres);
      const extraTollsCents = route.tollsCents === null || baseline.tollsCents === null ? null : route.tollsCents - baseline.tollsCents;
      const fillCents = fillCost(prefs.litres, price.tenthsOfCentPerLitre);
      fuelStop = { station: via, stationArrival, price, litres: prefs.litres, opening: status,
        extraMetres, extraTravelSeconds, extraSecondsWithRefuel, extraFuelCents, extraTollsCents, fillCents,
        effectiveCents: extraFuelCents === null || extraTollsCents === null ? null : fillCents + extraFuelCents + extraTollsCents,
        source: fuelFeed.source };
    }
    const tripFuel = consumedCost(metrics.metres, prefs.consumption, fuelStop?.price.tenthsOfCentPerLitre ?? priceReference);
    const cost = totalOf([
      { name: 'Fuel consumed', cents: tripFuel }, { name: 'Tolls', cents: route.tollsCents },
      { name: 'Destination parking', cents: parking?.feeCents ?? null },
    ]);
    if (prefs.budgetCents !== null && (cost.total ?? cost.knownSubtotal) > prefs.budgetCents) return null;
    if (prefs.budgetCents !== null && cost.total === null) warnings.push('Costs are incomplete. Budget compliance is unknown.');
    const sources = [route.source, ...(parking ? [parking.source] : []), ...(tripFuel !== null && fuelFeed.source ? [fuelFeed.source] : [])];
    return { id: route.id, kind: 'drive', title: fuelStop ? `${route.name} via ${fuelStop.station.name}` : route.name,
      route, geometry: route.legs.map(item => item.geometry), ...metrics, seconds, leaveAt, arrivalAt: leaveAt + seconds * SECOND,
      parking, fuelStop, cost, sources, warnings };
  }

  if (!intent.fill) {
    if (!freshFuel) issues.push(fuelFeed.issue ?? 'A usable fuel price is missing. Total drive cost may be incomplete.');
    return { options: baselines.map(route => build(route, null)).filter(item => item !== null), issues };
  }
  if (!fuelFeed.data || !freshFuel) {
    issues.push(fuelFeed.issue ?? 'No current price feed is available for refuelling.');
    return { options: [], issues };
  }
  const corridor = fuelFeed.data.filter(station => baselines.some(route => route.legs.some(item => inCorridor(station.coordinate, item.geometry, 3500))));
  const cap = 10;
  const candidates = corridor.sort((a, b) =>
    (effectivePrice(a, prefs.fuelType, plannedAt)?.tenthsOfCentPerLitre ?? Infinity)
    - (effectivePrice(b, prefs.fuelType, plannedAt)?.tenthsOfCentPerLitre ?? Infinity)).slice(0, cap);
  const quotes = await Promise.all(candidates.map(station => safeFeed(
    () => providers.drive(from, endpoint, station, prefs, plannedAt), 'Waypoint routing provider failed.',
  )));
  const options = quotes.flatMap((quote, index) => (quote.data ?? []).filter(eligible)
    .map(route => build(route, candidates[index])).filter(item => item !== null));
  issues.push(`Compared ${candidates.length} corridor station${candidates.length === 1 ? '' : 's'} from the available feed. Other stations may be cheaper.`);
  if (corridor.length > cap) issues.push(`Waypoint quotes were limited to ${cap} stations.`);
  if (quotes.some(quote => quote.data === null)) issues.push('Some station detours could not be routed.');
  if (!options.length) issues.push('No priced fuel stop meets the current deadline, range, opening hours and detour limits.');
  return { options, issues };
}
