import type { Coordinate, TransitMode } from './model.ts';
import { coordinate } from './spatial.ts';
import { addDate, gtfsElapsed, wallTime } from './time.ts';
import type { Service, Stop, StopTime, Timetable, TimetableTrip, TripUpdate } from './transit.ts';

type Row = Record<string, string>;
type Tables = Record<string, string | undefined>;

export function csv(input: string): Row[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let mode: 'plain' | 'quoted' | 'closed' = 'plain';
  const pushField = () => { row.push(field); field = ''; mode = 'plain'; };
  const pushRow = () => {
    pushField();
    if (row.length !== 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  const source = input.replace(/^\uFEFF/, '');
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (mode === 'quoted') {
      if (char === '"' && source[index + 1] === '"') { field += '"'; index++; }
      else if (char === '"') mode = 'closed';
      else field += char;
    } else if (char === ',') pushField();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index++;
      pushRow();
    } else if (mode === 'closed') throw new Error('Unexpected text after a quoted CSV field.');
    else if (char === '"') {
      if (field.length) throw new Error('Unexpected quote in an unquoted CSV field.');
      mode = 'quoted';
    } else field += char;
  }
  if (mode === 'quoted') throw new Error('Unclosed CSV field.');
  pushRow();
  const headers = rows.shift() ?? [];
  if (new Set(headers).size !== headers.length || headers.some(header => !header)) throw new Error('Invalid CSV header.');
  return rows.map(values => {
    if (values.length !== headers.length) throw new Error('CSV row does not match its header.');
    return Object.fromEntries(headers.map((header, index) => [header, values[index]]));
  });
}

function iso(date: string) {
  if (!/^20\d{6}$/.test(date)) throw new Error('Invalid GTFS date.');
  return addDate(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`, 0);
}

function accessible(code: string | undefined) { return code === '1' ? true : code === '2' ? false : null; }
function nonNegativeInteger(value: string | undefined) {
  return value && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

const standardModes: Record<string, TransitMode> = { '0': 'light rail', '1': 'metro', '2': 'train', '3': 'bus', '4': 'ferry',
  '100': 'train', '200': 'coach', '401': 'metro', '700': 'bus', '900': 'light rail', '1000': 'ferry' };

export function parseGtfs(tables: Tables, routeOverrides: Partial<Record<string, TransitMode>> = {}) {
  const needed = (name: string) => {
    if (tables[name] === undefined) throw new Error(`${name} is required.`);
    return csv(tables[name]!);
  };
  const agencies = new Set(needed('agency.txt').map(row => row.agency_timezone));
  if (agencies.size !== 1) throw new Error('A timetable inventory needs one agency time zone.');
  const [timeZone] = agencies;
  new Intl.DateTimeFormat('en-AU', { timeZone }).format(0);
  if (!timeZone) throw new Error('Missing agency time zone.');

  const stops: Record<string, Stop> = Object.create(null);
  for (const row of needed('stops.txt')) {
    const point = row.stop_lon && row.stop_lat ? coordinate([Number(row.stop_lon), Number(row.stop_lat)]) : null;
    if (!row.stop_id || !row.stop_name || !point) continue;
    if (stops[row.stop_id]) throw new Error('Duplicate stop identifier.');
    stops[row.stop_id] = { id: row.stop_id, name: row.stop_name, coordinate: point, accessible: accessible(row.wheelchair_boarding),
      parent: row.parent_station || null, platform: row.platform_code || null };
  }
  for (const item of Object.values(stops)) if (item.accessible === null && item.parent) item.accessible = stops[item.parent]?.accessible ?? null;

  const services: Record<string, Service> = Object.create(null);
  for (const row of csv(tables['calendar.txt'] ?? '')) {
    if (!row.service_id || services[row.service_id]) throw new Error('Invalid or duplicate service identifier.');
    services[row.service_id] = { start: iso(row.start_date), end: iso(row.end_date), exceptions: Object.create(null),
      weekdays: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map(day => row[day] === '1') };
  }
  for (const row of csv(tables['calendar_dates.txt'] ?? '')) {
    if (!row.service_id || !['1', '2'].includes(row.exception_type)) throw new Error('Invalid calendar exception.');
    const day = iso(row.date);
    services[row.service_id] ??= { start: day, end: day, weekdays: Array(7).fill(false), exceptions: Object.create(null) };
    if (Object.hasOwn(services[row.service_id].exceptions, day)) throw new Error('Duplicate calendar exception.');
    services[row.service_id].exceptions[day] = row.exception_type === '1';
  }
  if (!Object.keys(services).length) throw new Error('No service calendar is available.');

  const routes = new Map(needed('routes.txt').map(row => [row.route_id, row]));
  const unsupportedTrips = new Set(csv(tables['frequencies.txt'] ?? '').map(row => row.trip_id));
  const stopTimes = new Map<string, StopTime[]>();
  for (const row of needed('stop_times.txt')) {
    const sequence = nonNegativeInteger(row.stop_sequence);
    if (!row.trip_id || !stops[row.stop_id] || sequence === null || !row.arrival_time || !row.departure_time) {
      unsupportedTrips.add(row.trip_id);
      continue;
    }
    if (gtfsElapsed(row.departure_time) < gtfsElapsed(row.arrival_time)) throw new Error('A GTFS stop departs before it arrives.');
    if (!stopTimes.has(row.trip_id)) stopTimes.set(row.trip_id, []);
    stopTimes.get(row.trip_id)!.push({ stopId: row.stop_id, sequence, arrival: row.arrival_time, departure: row.departure_time,
      canBoard: !row.pickup_type || row.pickup_type === '0', canAlight: !row.drop_off_type || row.drop_off_type === '0' });
  }
  const shapes = new Map<string, { order: number; point: Coordinate }[]>();
  for (const row of csv(tables['shapes.txt'] ?? '')) {
    const order = nonNegativeInteger(row.shape_pt_sequence);
    const point = row.shape_pt_lon && row.shape_pt_lat ? coordinate([Number(row.shape_pt_lon), Number(row.shape_pt_lat)]) : null;
    if (order === null || !point || !row.shape_id) continue;
    if (!shapes.has(row.shape_id)) shapes.set(row.shape_id, []);
    shapes.get(row.shape_id)!.push({ order, point });
  }
  const trips: TimetableTrip[] = [];
  const usedIds = new Set<string>();
  for (const row of needed('trips.txt')) {
    if (!row.trip_id || usedIds.has(row.trip_id)) throw new Error('Invalid or duplicate trip identifier.');
    usedIds.add(row.trip_id);
    const route = routes.get(row.route_id);
    const mode = Object.hasOwn(routeOverrides, row.route_id) ? routeOverrides[row.route_id] : route && standardModes[route.route_type];
    const visits = stopTimes.get(row.trip_id)?.sort((a, b) => a.sequence - b.sequence);
    if (!route || !mode || !services[row.service_id] || !visits || visits.length < 2 || unsupportedTrips.has(row.trip_id)) {
      unsupportedTrips.add(row.trip_id);
      continue;
    }
    if (visits.some((stop, i) => i > 0 && (stop.sequence === visits[i - 1].sequence
      || gtfsElapsed(stop.arrival) < gtfsElapsed(visits[i - 1].departure)))) throw new Error('GTFS stop times are out of sequence.');
    trips.push({ id: row.trip_id, routeId: row.route_id, serviceId: row.service_id, accessible: accessible(row.wheelchair_accessible),
      line: route.route_short_name || route.route_long_name || route.route_id, direction: row.trip_headsign || 'Direction not supplied',
      mode, fareCents: null, stops: visits, geometry: shapes.get(row.shape_id)?.sort((a, b) => a.order - b.order).map(item => item.point) });
  }
  const timetable: Timetable = { stops, trips, services, timeZone };
  return { timetable, omittedTrips: [...unsupportedTrips].filter(Boolean).sort() };
}

export function fuelWatchEffectiveWindow(date: string) {
  const zone = 'Australia/Perth';
  return { effectiveFrom: wallTime(date, 6, 0, zone), effectiveUntil: wallTime(addDate(date, 1), 6, 0, zone) };
}

// Convert the decoded protobuf JSON representation. Frequency-based and added trips
// need a separate identity and are omitted rather than attached to the wrong run.
export function staticTripUpdates(decoded: unknown): TripUpdate[] {
  type Message = Record<string, unknown>;
  const object = (value: unknown): Message => value && typeof value === 'object' && !Array.isArray(value) ? value as Message : {};
  const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
  const integer = (value: unknown) => {
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^-?\d+$/.test(value))) return undefined;
    return Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
  };
  const milliseconds = (value: unknown) => {
    const seconds = integer(value);
    return seconds === undefined || seconds < 0 || seconds > 4102444800 ? undefined : seconds * 1000;
  };
  const message = object(decoded);
  if (object(message.header).incrementality === 'DIFFERENTIAL') throw new Error('Differential GTFS-RT needs retained state.');
  return array(message.entity).flatMap(raw => {
    const entity = object(raw);
    const update = object(entity.tripUpdate);
    const trip = object(update.trip);
    const relationship = trip.scheduleRelationship;
    if (entity.isDeleted || (relationship && relationship !== 'SCHEDULED' && relationship !== 'CANCELED')) return [];
    const { tripId, routeId, startDate } = trip;
    const observedAt = milliseconds(update.timestamp);
    if (typeof tripId !== 'string' || !tripId || typeof routeId !== 'string' || !routeId || typeof startDate !== 'string' || observedAt === undefined) return [];
    let serviceDate: string;
    try { serviceDate = iso(startDate); } catch { return []; }
    return [{
      tripId, routeId, serviceDate, observedAt, cancelled: relationship === 'CANCELED', delaySeconds: integer(update.delay),
      stops: array(update.stopTimeUpdate).flatMap(rawStop => {
        const update = object(rawStop);
        const sequence = integer(update.stopSequence);
        if (typeof update.stopId !== 'string' || sequence === undefined || sequence < 0) return [];
        const arrival = object(update.arrival);
        const departure = object(update.departure);
        const assignedStopId = object(update.stopTimeProperties).assignedStopId;
        const status = update.scheduleRelationship;
        const relationship = status === 'SKIPPED' ? 'skipped' as const : status === 'NO_DATA' ? 'no data' as const : 'scheduled' as const;
        return [{ stopId: update.stopId, sequence, relationship, arrivalSeconds: integer(arrival.delay),
          arrivalAt: milliseconds(arrival.time), departureSeconds: integer(departure.delay), departureAt: milliseconds(departure.time),
          assignedStopId: typeof assignedStopId === 'string' ? assignedStopId : undefined }];
      }),
    }];
  });
}
