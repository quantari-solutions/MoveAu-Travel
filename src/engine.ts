import { conversation, type Intent } from './conversation.ts';
import { effectivePrice, planDriving, referencePrice, safeFeed, type DriveJourney, type TemporalConstraint } from './driving.ts';
import { consumedCost, freshness, jurisdictions, totalOf, type Coordinate, type Feed, type Geometry, type Jurisdiction,
  type Place, type Preferences, type Source, type TripCost } from './model.ts';
import type { Providers } from './provider.ts';
import { distanceMetres } from './spatial.ts';
import { localDate, resolveTime, SECOND } from './time.ts';
import { currentUpdates, searchTransit, type TransitJourney } from './transit.ts';

export interface LocationUse {
  coordinate: Coordinate;
  jurisdiction: Jurisdiction;
}

interface TransitOption {
  id: string;
  kind: 'transit' | 'park and ride';
  title: string;
  journey: TransitJourney;
  geometry: Geometry[];
  leaveAt: number;
  arrivalAt: number;
  seconds: number;
  cost: TripCost;
  warnings: string[];
  sources: Source[];
}

export type Option = DriveJourney | TransitOption;
export interface LayerItem {
  id: string;
  name: string;
  coordinate?: Coordinate;
  details: string[];
  source: Source;
}

export interface Reply {
  environment: Providers['mode'];
  intent: Intent;
  now: number;
  from: Place | null;
  to: Place | null;
  time: TemporalConstraint;
  summary: string;
  question: string | null;
  notes: string[];
  options: Option[];
  lastReturn: TransitJourney | null;
  items: LayerItem[];
  sources: Source[];
}

function currency(cents: number | null) {
  return cents === null ? 'Unknown' : `$${(cents / 100).toFixed(2)} AUD`;
}

function near(place: Place, point: Coordinate, km: number) {
  return distanceMetres(place.coordinate, point) <= km * 1000;
}

function workOrder(options: Option[], intent: Intent, time: TemporalConstraint) {
  const cents = (value: number | null) => value ?? Infinity;
  return options.sort((a, b) => {
    if (a.kind === 'drive' && b.kind === 'drive' && a.fuelStop && b.fuelStop && !intent.compare) {
      return Number(a.fuelStop.opening !== 'open') - Number(b.fuelStop.opening !== 'open')
        || cents(a.fuelStop.effectiveCents) - cents(b.fuelStop.effectiveCents) || a.seconds - b.seconds;
    }
    if (intent.prefs.priority === 'cheapest') {
      const priceOrder = cents(a.cost.total) - cents(b.cost.total);
      if (priceOrder) return priceOrder;
    }
    if (intent.prefs.priority === 'reliable' && time?.kind === 'arrive') return a.arrivalAt - b.arrivalAt || a.seconds - b.seconds;
    if (time?.kind === 'arrive' && a.kind === b.kind) return b.leaveAt - a.leaveAt || a.seconds - b.seconds;
    return a.seconds - b.seconds || a.arrivalAt - b.arrivalAt;
  });
}

function transitOption(journey: TransitJourney, source: Source, live: Source | null, fuel: Source | null,
  price: number | null, prefs: Preferences): TransitOption {
  const park = journey.access.kind === 'park and ride';
  const cost = totalOf([
    { name: 'Public transport fare', cents: journey.fareCents },
    ...(park ? [{ name: 'Fuel consumed to station', cents: journey.access.driveMetres === undefined ? null
      : consumedCost(journey.access.driveMetres, prefs.consumption, price) },
    { name: 'Station access tolls', cents: journey.access.tollCents ?? null },
    { name: 'Station parking', cents: journey.access.parkingCents ?? null }] : []),
  ]);
  const geometry = [journey.access.geometry, ...journey.legs.map(leg => leg.geometry), [...journey.egress.geometry].reverse()];
  const title = journey.legs.map(leg => leg.line).join(' → ');
  return {
    id: journey.id, kind: park ? 'park and ride' : 'transit', title: park ? `Park&Ride · ${title}` : title, geometry, journey,
    leaveAt: journey.leaveAt, arrivalAt: journey.arrivalAt, seconds: (journey.arrivalAt - journey.leaveAt) / SECOND,
    cost, warnings: prefs.budgetCents !== null && cost.total === null ? ['Costs are incomplete. Budget compliance is unknown.'] : [],
    sources: [source, ...(journey.updated && live ? [live] : []), ...(park && fuel ? [fuel] : [])],
  };
}

function usable<T>(feed: Feed<T>, now: number): feed is { data: T; source: Source; issue?: string } {
  if (feed.data === null || feed.source === null) return false;
  return freshness(feed.source, now) !== 'unknown';
}

async function lookupReply(reply: Reply, providers: Providers, location: Place | null): Promise<Reply> {
  const { intent, from, to, now } = reply;
  const explicit = intent.focus ? providers.place(intent.focus) : null;
  if (intent.focus && !explicit) return { ...reply, question: 'Which supported suburb or city should I search near?' };
  const originFirst = intent.action === 'fuel' || intent.action === 'vehicle';
  const anchor = explicit ?? (intent.useLocation ? location : null) ?? (originFirst ? from ?? to : to ?? from);
  if (!anchor) return { ...reply, question: 'Which suburb or city should I search near?' };
  const collect = <T,>(feed: Feed<T>, mapper: (data: T, source: Source) => LayerItem[]) => {
    if (usable(feed, now)) {
      reply.sources.push(feed.source);
      reply.items = mapper(feed.data, feed.source);
      if (freshness(feed.source, now) === 'stale') reply.notes.push('The source is stale. Treat these as last reported records.');
    }
    if (feed.issue) reply.notes.push(feed.issue);
    if (!reply.items.length && feed.data !== null) reply.notes.push('No matching records in the available coverage.');
  };
  switch (intent.action) {
    case 'parking': {
      const feed = await safeFeed(() => providers.parking(anchor, now), 'Parking provider failed.');
      collect(feed, data => data.filter(item => near(anchor, item.coordinate, 2))
        .sort((a, b) => (b.available ?? -1) - (a.available ?? -1) || distanceMetres(anchor.coordinate, a.coordinate) - distanceMetres(anchor.coordinate, b.coordinate))
        .slice(0, 12).map(item => {
          const observation = freshness(item.source, now);
          const available = observation === 'observed' || observation === 'synthetic' ? item.available : null;
          return { id: item.id, name: item.name, coordinate: item.coordinate, source: item.source,
            details: [available === null ? 'Spaces unknown' : `${available} of ${item.capacity ?? 'unknown'} spaces reported`,
              `Parking fee ${currency(item.feeCents)}`, `Hours ${item.hours ?? 'unknown'}`, item.rules ?? 'Restrictions unknown'] };
        }));
      break;
    }
    case 'fuel': {
      const feed = await safeFeed(() => providers.fuel(anchor, now), 'Fuel provider failed.');
      collect(feed, (data, source) => data.filter(station => near(anchor, station.coordinate, 8))
        .map(station => ({ station, price: effectivePrice(station, intent.prefs.fuelType, now) }))
        .filter(row => row.price !== null).sort((a, b) => a.price!.tenthsOfCentPerLitre - b.price!.tenthsOfCentPerLitre)
        .slice(0, 8).map(({ station, price }) => ({ id: station.id, name: station.name, coordinate: station.coordinate,
          details: [`${(price!.tenthsOfCentPerLitre / 10).toFixed(1)}¢/L ${price!.fuel}`, station.address,
            `${(distanceMetres(anchor.coordinate, station.coordinate) / 1000).toFixed(1)} km away by straight line`], source })));
      if (feed.data) reply.notes.push('Ranking covers nearby reported prices in this feed.');
      break;
    }
    case 'traffic': {
      const feed = await safeFeed(() => providers.traffic(anchor, now), 'Road hazards provider failed.');
      collect(feed, data => data.filter(item => near(anchor, item.coordinate, 8)).map(item => ({
        id: item.id, name: item.title, coordinate: item.coordinate, source: item.source,
        details: [item.closure === null ? 'Closure status unknown' : item.closure ? 'Closure reported' : 'Other road impact',
          item.severity, item.direction, item.advice].filter((value): value is string => Boolean(value)),
      })));
      break;
    }
    case 'vehicle': {
      if (!intent.bus) return { ...reply, question: 'What is the bus route number?' };
      const feed = await safeFeed(() => providers.vehicles(anchor, now), 'Vehicle position provider failed.');
      collect(feed, data => data.filter(item => item.route.toUpperCase() === intent.bus && near(anchor, item.coordinate, 8)).map(item => ({
        id: item.id, name: `Route ${item.route} towards ${item.destination}`, coordinate: item.coordinate,
        details: [`${item.positionType} position`, `Occupancy ${item.occupancy ?? 'unknown'}`], source: item.source,
      })));
      break;
    }
    case 'delays': {
      const feed = await safeFeed(() => providers.transit(anchor, anchor, now), 'Transit provider failed.');
      collect(feed, data => {
        const realtime = data.realtimeSource;
        if (!realtime || !currentUpdates(data, now).length) reply.notes.push('No current trip updates are available for this query.');
        return [...data.alerts.map((alert, index) => ({ id: `alert-${index}`, name: 'Service alert', details: [alert.text], source: alert.source })),
          ...currentUpdates(data, now).filter(update => realtime && (update.cancelled || (update.delaySeconds ?? 0) !== 0))
            .map(update => ({ id: `${update.routeId}/${update.tripId}`, name: update.routeId, details: [update.cancelled
              ? 'Cancelled service' : `Reported delay ${Math.round(update.delaySeconds! / 60)} min`], source: realtime! }))];
      });
      break;
    }
  }
  reply.summary = reply.items.length ? `${reply.items.length} matching record${reply.items.length === 1 ? '' : 's'} near ${anchor.name}.`
    : `No usable ${intent.action === 'vehicle' ? 'vehicle positions' : intent.action} result near ${anchor.name}.`;
  return reply;
}

export async function answer(turns: string[], saved: Preferences, providers: Providers, now: number,
  permittedLocation: LocationUse | null = null): Promise<Reply> {
  const intent = conversation(turns, saved);
  const home = !intent.from || /^(home|my saved origin)$/i.test(intent.from);
  const location = permittedLocation ? {
    id: 'current-location', name: 'Current location', coordinate: permittedLocation.coordinate,
    jurisdiction: permittedLocation.jurisdiction, timeZone: jurisdictions[permittedLocation.jurisdiction][1],
  } : null;
  const fromText = home ? intent.prefs.savedOrigin : intent.from;
  const from = (!intent.from ? location : null) ?? (fromText ? providers.place(fromText) : null);
  const to = intent.to ? providers.place(intent.to) : null;
  const result: Reply = { environment: providers.mode, intent, now, from, to, time: null, summary: '', question: null,
    notes: [], options: [], lastReturn: null, items: [], sources: [] };
  if (intent.issue) return { ...result, question: intent.issue };
  if (intent.action !== 'plan') return lookupReply(result, providers, location);
  if (!to) return { ...result, question: intent.to ? 'Which supported destination did you mean?' : 'Where would you like to go?' };
  if (!from) return { ...result, question: fromText ? 'Which supported suburb or station is your origin?' : 'Where are you starting from?' };
  if (from.id === to.id) return { ...result, question: 'Your origin and destination resolve to the same place. What is your destination?' };
  try {
    if (intent.time) result.time = resolveTime(intent.time, intent.time.kind === 'arrive' ? to.timeZone : from.timeZone, now);
  } catch (error) {
    return { ...result, question: `${(error as Error).message} What time should I use?` };
  }

  const prefs = intent.prefs;
  const compare = intent.compare || (prefs.mode === null && !intent.fill);
  const drive = compare || prefs.mode === 'drive' || (prefs.mode === null && intent.fill);
  const transit = compare || !drive;
  const [road, publicTransport, transitFuel] = await Promise.all([
    drive ? planDriving({ providers, from, to, intent, time: result.time, now }) : null,
    transit ? safeFeed(() => providers.transit(from, to, now), 'Transit provider failed.') : null,
    transit && (compare || prefs.parking === 'park and ride') ? safeFeed(() => providers.fuel(from, now), 'Station-access fuel price failed.') : null,
  ]);
  if (road) {
    result.options.push(...road.options);
    result.notes.push(...road.issues);
  }
  if (publicTransport && usable(publicTransport, now)) {
    const inventory = publicTransport.data;
    const at = result.time?.at ?? now;
    const transitPrefs = { ...prefs, mode: compare ? 'transit' as const : prefs.mode };
    const going = searchTransit(inventory, {
      fromId: from.id, toId: to.id, now, at, kind: result.time?.kind ?? 'depart', prefs: transitPrefs,
      permitParkAndRide: compare || prefs.parking === 'park and ride',
    });
    const fuelSource = transitFuel?.source;
    const fuelStatus = fuelSource ? freshness(fuelSource, now) : null;
    const price = (fuelStatus === 'synthetic' || fuelStatus === 'observed') && transitFuel?.data
      ? referencePrice(transitFuel.data, from, prefs.fuelType, at) : null;
    const transitOptions = going.map(journey => transitOption(journey, publicTransport.source, inventory.realtimeSource,
      price === null ? null : fuelSource ?? null, price, prefs)).filter(item => prefs.budgetCents === null
        || (item.cost.total ?? item.cost.knownSubtotal) <= prefs.budgetCents);
    // Retain backups for each access mode, even when another mode has many services.
    result.options.push(...transitOptions.filter(item => item.kind === 'transit').slice(0, 5),
      ...transitOptions.filter(item => item.kind === 'park and ride').slice(0, 5));
    if (transitOptions.length) {
      const reference = result.time?.kind === 'arrive' ? at : Math.min(...transitOptions.map(item => item.arrivalAt));
      const candidates = searchTransit(inventory, {
        fromId: to.id, toId: from.id, now, at: reference, kind: 'depart', prefs: { ...transitPrefs, parking: 'any' },
        permitParkAndRide: false, onlyBoardServiceDate: localDate(reference, inventory.table.timeZone),
      });
      result.lastReturn = candidates.sort((a, b) => b.leaveAt - a.leaveAt)[0] ?? null;
    } else result.notes.push('No timetable itinerary matches the places, mode and constraints in this feed.');
    if (!inventory.realtimeSource || !currentUpdates(inventory, now).length) result.notes.push('No current trip updates. Timetable times are scheduled.');
    result.notes.push(...inventory.alerts.map(alert => alert.text));
    result.sources.push(publicTransport.source, ...inventory.alerts.map(alert => alert.source));
  } else if (publicTransport?.issue) result.notes.push(publicTransport.issue);

  result.options = workOrder(result.options, intent, result.time);
  const known = result.options.filter(option => option.cost.total !== null);
  if (intent.compare && prefs.priority === 'cheapest' && known.length < result.options.length) {
    result.notes.push('Incomplete costs are shown as known subtotals. They cannot establish the cheapest overall option.');
  }
  result.sources = [...new Map([...result.sources, ...result.options.flatMap(option => option.sources)]
    .map(source => [`${source.name}/${source.fetchedAt}`, source])).values()];
  result.summary = result.options.length ? `${result.options.length} ${result.options.length === 1 ? 'option' : 'options'} from ${from.name} to ${to.name}.`
    : `No confirmed option from ${from.name} to ${to.name} under the current constraints and coverage.`;
  return result;
}
