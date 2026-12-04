import { jurisdictions, type Coordinate, type Geometry, type Jurisdiction, type Place, type Source } from './model.ts';
import { notConnected, unavailable, type DriveRoute, type Incident, type Parking, type Providers, type Station } from './provider.ts';
import { addDate, localDate, MINUTE, SECOND } from './time.ts';
import type { Access, Stop, StopTime, TimetableTrip, TransitInventory } from './transit.ts';

export type FixtureScenario = 'normal' | 'disrupted' | 'unavailable';
export const fixtureClock = Date.parse('2026-12-04T07:30:00Z');
const zone = jurisdictions.NSW[1];

function place(id: string, name: string, coordinate: Coordinate, jurisdiction: Jurisdiction): Place {
  return { id, name, coordinate, jurisdiction, timeZone: jurisdictions[jurisdiction][1] };
}

// Sample centres for a limited, offline resolver. No inferred address or GPS match.
const schofields = place('schofields', 'Schofields', [150.8759, -33.7044], 'NSW');
const townHall = place('town-hall', 'Town Hall, Sydney', [151.2063, -33.8732], 'NSW');
const tallawong = place('tallawong', 'Tallawong', [150.9055, -33.6908], 'NSW');
const cities = [
  place('melbourne', 'Melbourne', [144.9631, -37.8136], 'VIC'),
  place('brisbane', 'Brisbane', [153.0260, -27.4705], 'QLD'),
  place('perth', 'Perth', [115.8605, -31.9505], 'WA'),
  place('adelaide', 'Adelaide', [138.6007, -34.9285], 'SA'),
  place('hobart', 'Hobart', [147.3272, -42.8821], 'TAS'),
  place('canberra', 'Canberra', [149.1287, -35.2814], 'ACT'),
  place('darwin', 'Darwin', [130.8444, -12.4634], 'NT'),
];

export function samplePlace(input: string): Place | null {
  const key = input.toLowerCase().trim().replace(/[.,]/g, ' ').replace(/\s+/g, ' ');
  if (/^schofields(?: station| nsw)?$/.test(key)) return schofields;
  if (/^(?:town hall(?: station| sydney)?|sydney(?: cbd)?)$/.test(key)) return townHall;
  if (/^tallawong(?: station)?$/.test(key)) return tallawong;
  return cities.find(city => city.id === key) ?? null;
}

function source(name: string, now: number, observedAt = now): Source {
  return { name, kind: 'synthetic', coverage: 'Sydney acceptance fixtures', observedAt, fetchedAt: now, expiresAt: null };
}

const west: Coordinate = [150.913, -33.742];
const split: Coordinate = [150.967, -33.766];
const east: Coordinate = [151.108, -33.839];
const cityLink: Coordinate = [151.164, -33.858];
const garage: Coordinate = [151.2039, -33.8709];

function fuelStations(now: number): Station[] {
  const stations = [
    { id: 'river', name: 'River Service Centre', coordinate: [150.963, -33.764], rates: [1949, 2089], hours: [0, 1440] },
    { id: 'orchard', name: 'Orchard Fuel', coordinate: [150.906, -33.745], rates: [1819, 1969], hours: [360, 1380] },
    { id: 'closed', name: 'Corner Petrol', coordinate: [151.094, -33.831], rates: [1759, 1899], hours: [360, 900] },
    { id: 'hours-unknown', name: 'West Side Fuel', coordinate: [151.109, -33.841], rates: [1799, 1909], hours: null },
    { id: 'far', name: 'Northern Fuel', coordinate: [151.145, -33.634], rates: [1699, 1889], hours: [0, 1440] },
  ];
  return stations.map(station => ({
    id: station.id, name: station.name, coordinate: station.coordinate as Coordinate, brand: 'Fictional retailer',
    address: 'Fictional station in the Sydney test network', stopSeconds: 180,
    openingHours: station.hours ? { openMinute: station.hours[0], closeMinute: station.hours[1] } : null,
    prices: station.rates.map((rate, index) => ({
      fuel: index === 0 ? 'U91' : 'U95', tenthsOfCentPerLitre: rate, effectiveFrom: now - MINUTE,
      effectiveUntil: now + 12 * 60 * MINUTE,
    })),
  }));
}

function roadRoutes(now: number, via: Station | null, disrupted: boolean, arriveAtGarage: boolean): DriveRoute[] {
  const finish = arriveAtGarage ? garage : townHall.coordinate;
  const routeSource = source('Synthetic road router', now);
  const detours: Record<string, [metres: number, seconds: number, beforeMetres: number, beforeSeconds: number]> = {
    river: [700, 100, 12800, 900], orchard: [3400, 470, 6400, 500], closed: [500, 70, 24000, 1800],
    'hours-unknown': [750, 110, 26600, 1900],
  };
  const detour = via ? detours[via.id] : null;
  if (via && !detour) return [];
  const variants = [
    { id: 'express', name: 'Motorway route', metres: 46900, seconds: 3030, toll: 892, line: [west, split, cityLink] },
    { id: 'local', name: 'Toll-free route', metres: 49600, seconds: disrupted ? 3720 : 3420, toll: 0, line: [west, split, east] },
  ];
  return variants.map(variant => {
    const base: Omit<DriveRoute, 'legs'> = {
      id: `${variant.id}/${via?.id ?? 'direct'}`, comparisonKey: variant.id, name: variant.name, tollsCents: variant.toll,
      tolled: variant.toll > 0, closed: disrupted && variant.id === 'express', source: routeSource,
    };
    if (!via || !detour) return { ...base, legs: [{
      metres: variant.metres, seconds: variant.seconds, geometry: [schofields.coordinate, ...variant.line, finish],
      directions: [`Leave Schofields on the ${variant.name.toLowerCase()}`, 'Continue to the destination parking area'],
    }] };
    const [metres, seconds, firstMetres, firstSeconds] = detour;
    return { ...base, legs: [
      { metres: firstMetres, seconds: firstSeconds, geometry: [schofields.coordinate, west, via.coordinate],
        directions: [`Follow the ${variant.name.toLowerCase()} towards ${via.name}`, 'Enter the test station driveway'] },
      { metres: variant.metres + metres - firstMetres, seconds: variant.seconds + seconds - firstSeconds,
        geometry: [via.coordinate, ...variant.line.slice(1), finish],
        directions: [`Leave ${via.name} and rejoin the road towards Sydney`, 'Continue to the destination parking area'] },
    ] };
  });
}

function parkingList(now: number): Parking[] {
  const src = source('Synthetic parking operator', now, now - 2 * MINUTE);
  return [
    { id: 'city-garage', name: 'Town Hall Test Garage', coordinate: garage, capacity: 120, available: 28,
      feeCents: 2800, walkSeconds: 300, accessible: true, hours: '06:00–midnight in the fixture',
      rules: 'Illustrative evening fee covers a two-hour stay. Verify physical signs in live operation.', source: src },
    { id: 'kerbside', name: 'Civic Street Test Bays', coordinate: [151.211, -33.876], capacity: null, available: null,
      feeCents: null, walkSeconds: null, accessible: null, hours: null, rules: 'Restrictions unavailable.', source: src },
    { id: 'tallawong-pnr', name: 'Tallawong Test Park&Ride', coordinate: [150.9049, -33.6908], capacity: 850,
      available: 90, feeCents: 0, walkSeconds: 180, accessible: true, hours: 'All day in the fixture',
      rules: 'The sample fare and parking combination assumes the qualifying transit trip.', source: src },
  ];
}

const stops: Stop[] = [
  { id: 'S', name: 'Schofields', coordinate: schofields.coordinate, platform: '2', parent: 'schofields-station', accessible: true },
  { id: 'S1', name: 'Schofields', coordinate: schofields.coordinate, platform: '1', parent: 'schofields-station', accessible: true },
  { id: 'Q', name: 'Quakers Hill', coordinate: [150.8915, -33.7297], platform: '2', parent: null, accessible: true },
  { id: 'B', name: 'Blacktown', coordinate: [150.9061, -33.7684], platform: '2', parent: null, accessible: true },
  { id: 'C', name: 'Town Hall', coordinate: townHall.coordinate, platform: '1', parent: null, accessible: true },
  { id: 'M', name: 'Tallawong', coordinate: tallawong.coordinate, platform: '1', parent: null, accessible: true },
  { id: 'R', name: 'Rouse Hill', coordinate: [150.9142, -33.6902], platform: '1', parent: null, accessible: true },
  { id: 'G', name: 'Gadigal', coordinate: [151.2075, -33.8738], platform: null, parent: null, accessible: true },
];

function times(keys: string[], clocks: string[]): StopTime[] {
  return keys.map((stopId, i) => ({ stopId, sequence: i + 1, arrival: `${clocks[i]}:00`, departure: `${clocks[i]}:00`, canBoard: true, canAlight: true }));
}

function service(id: string, metro: boolean, keys: string[], clocks: string[], inbound: boolean): TimetableTrip {
  return {
    id, routeId: metro ? 'M1-test' : 'T1-test', line: metro ? 'M1 Metro · fixture' : 'Western line · fixture',
    direction: inbound ? (metro ? 'Gadigal' : 'Town Hall') : (metro ? 'Tallawong' : 'Schofields'),
    mode: metro ? 'metro' : 'train', serviceId: 'daily', fareCents: metro ? 563 : 518, accessible: true,
    stops: times(keys, clocks), geometry: keys.map(key => stops.find(stop => stop.id === key)!.coordinate),
  };
}

function transitInventory(now: number, scenario: FixtureScenario): TransitInventory {
  const rail = ['S', 'Q', 'B', 'C'];
  const metro = ['M', 'R', 'G'];
  const trips = [
    service('early', false, rail, ['19:42', '19:49', '19:59', '20:32'], true),
    service('middle', false, rail, ['19:50', '19:57', '20:07', '20:41'], true),
    service('last-viable', false, rail, ['19:55', '20:02', '20:11', '20:46'], true),
    service('late', false, rail, ['20:10', '20:17', '20:26', '21:00'], true),
    service('m-early', true, metro, ['19:34', '19:38', '20:25'], true),
    service('m-later', true, metro, ['19:55', '19:59', '20:46'], true),
    service('m-return', true, [...metro].reverse(), ['24:15', '25:02', '25:06'], false),
    service('return', false, [...rail].reverse(), ['24:45', '25:17', '25:28', '25:34'], false),
  ];
  const currentDate = localDate(now, zone);
  const observedAt = now - 30 * SECOND;
  const realtimeSource = source('Synthetic GTFS-RT updates', now, observedAt);
  const updates = scenario === 'disrupted' ? [
    { tripId: 'last-viable', routeId: 'T1-test', serviceDate: currentDate, observedAt, delaySeconds: 840 },
    { tripId: 'middle', routeId: 'T1-test', serviceDate: currentDate, observedAt, cancelled: true },
    { tripId: 'early', routeId: 'T1-test', serviceDate: currentDate, observedAt, stops: [
      { stopId: 'S', sequence: 1, assignedStopId: 'S1', departureSeconds: 120 },
    ] },
  ] : [{ tripId: 'last-viable', routeId: 'T1-test', serviceDate: currentDate, observedAt, delaySeconds: 0 }];
  const walk = (id: string, label: string, seconds: number, geometry: Geometry): Access => ({
    stopId: id, label, kind: 'walk', seconds, walkSeconds: seconds, accessible: true, geometry,
  });
  return {
    table: { timeZone: zone, stops: Object.fromEntries(stops.map(stop => [stop.id, stop])), services: {
      daily: { start: addDate(currentDate, -1), end: addDate(currentDate, 30), weekdays: Array(7).fill(true), exceptions: {} },
    }, trips },
    access: {
      schofields: [walk('S', 'Walk to Schofields station', 540, [schofields.coordinate, [150.8752, -33.7048]]),
        walk('M', 'Walk to Tallawong in the test network', 900, [schofields.coordinate, tallawong.coordinate]),
        { stopId: 'M', label: 'Drive to Tallawong Test Park&Ride', kind: 'park and ride', seconds: 900,
          walkSeconds: 180, accessible: true, geometry: [schofields.coordinate, [150.891, -33.700], tallawong.coordinate],
          driveMetres: 4850, tollCents: 0, parkingCents: 0 }],
      'town-hall': [walk('C', 'Walk between Town Hall station and the destination', 240, [townHall.coordinate, [151.206, -33.8729]]),
        walk('G', 'Walk between Gadigal and the destination', 240, [townHall.coordinate, [151.2075, -33.8738]])],
      tallawong: [walk('M', 'Walk between Tallawong station and the destination', 180, [tallawong.coordinate, [150.9049, -33.6908]])],
    },
    transfers: [], updates, realtimeSource,
    alerts: scenario === 'disrupted' ? [{ text: 'Test service cancelled, later train delayed, earlier train changed platform.', source: realtimeSource }] : [],
  };
}

export function fixtureProviders(scenario: FixtureScenario = 'normal', clock = fixtureClock): Providers {
  const feed = <T,>(feature: string, centre: Place, now: number, data: () => T) => {
    if (centre.jurisdiction !== 'NSW') return notConnected(centre.jurisdiction, feature);
    if (scenario === 'unavailable') return unavailable(`Simulated ${feature.toLowerCase()} outage. No fallback values were supplied.`);
    return { data: data(), source: source(`Synthetic ${feature.toLowerCase()}`, now) };
  };
  const disrupted = scenario === 'disrupted';
  return {
    mode: 'fixture', place: samplePlace,
    async drive(from, to, via) {
      if (from.id !== 'schofields' || (to.id !== 'town-hall' && to.id !== 'city-garage')) {
        return unavailable('The test road router covers Schofields to the Town Hall destination and its test garage.');
      }
      return feed('Road router', from, clock, () => roadRoutes(clock, via, disrupted, to.id === 'city-garage'));
    },
    async fuel(centre, now) { return feed('Fuel prices', centre, now, () => fuelStations(now)); },
    async parking(centre, now) { return feed('Parking', centre, now, () => parkingList(now)); },
    async traffic(centre, now) {
      return feed<Incident[]>('Road hazards', centre, now, () => [
        { id: 'works', title: 'Test roadworks near Town Hall', coordinate: [151.201, -33.874], severity: 'Minor',
          closure: false, direction: 'Eastbound', advice: 'Simulated lane restriction.', source: source('Synthetic road hazards', now) },
        ...(disrupted ? [{ id: 'closure', title: 'Simulated motorway closure', coordinate: [151.184, -33.857] as Coordinate,
          severity: 'Major', closure: true, direction: 'Inbound', advice: 'Fixture engine excludes the affected route.',
          source: source('Synthetic road hazards', now) }] : []),
      ]);
    },
    async vehicles(centre, now) {
      return feed('Vehicle positions', centre, now, () => [{ id: 'test-bus-745', route: '745', destination: 'Schofields',
        coordinate: [150.887, -33.709] as Coordinate, occupancy: null, positionType: 'synthetic' as const,
        source: source('Synthetic bus position', now, now - 15 * SECOND) }]);
    },
    async transit(from, to, now) {
      if (from.jurisdiction !== 'NSW' || to.jurisdiction !== 'NSW') return notConnected(from.jurisdiction !== 'NSW' ? from.jurisdiction : to.jurisdiction, 'Transit');
      return feed('Timetables', from, now, () => transitInventory(now, scenario));
    },
  };
}
