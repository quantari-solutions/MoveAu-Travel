import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer } from '../src/engine.ts';
import { fixtureClock, fixtureProviders, samplePlace, type FixtureScenario } from '../src/fixtures.ts';
import { csv, fuelWatchEffectiveWindow, parseGtfs, staticTripUpdates } from '../src/gtfs.ts';
import { consumedCost, defaultPreferences, fillCost, freshness, preferences, totalOf, type Preferences } from '../src/model.ts';
import { unavailable } from '../src/provider.ts';
import { effectivePrice } from '../src/driving.ts';
import { distanceMetres, inCorridor } from '../src/spatial.ts';
import { gtfsTime, MINUTE, wallTime } from '../src/time.ts';
import { serviceRuns } from '../src/transit.ts';

const A = 'Drive from Schofields to Town Hall, fill up with the cheapest petrol on my way.';
const B = 'Take the train from Schofields to Town Hall; I need to be in the city by 9 pm.';
const C = "Find the cheapest way to get there by 9 pm. I'm happy to drive or take public transport.";
const zone = 'Australia/Sydney';

function run(turns: string[], scenario: FixtureScenario = 'normal', values: Partial<Preferences> = {}) {
  return answer(turns, preferences(values), fixtureProviders(scenario), fixtureClock);
}

test('A routes to a waystation and ranks effective fill costs for known opening hours', async () => {
  const plan = await run([A]);
  assert.equal(plan.environment, 'fixture');
  assert.equal(plan.from?.name, 'Schofields');
  assert.equal(plan.to?.id, 'town-hall');
  const first = plan.options[0];
  assert.equal(first.kind, 'drive');
  assert.equal(first.fuelStop?.station.id, 'orchard');
  assert.equal(first.fuelStop?.price.tenthsOfCentPerLitre, 1819);
  assert.equal(first.fuelStop?.extraMetres, 3400);
  assert.equal(first.fuelStop?.extraSecondsWithRefuel, 650);
  assert.equal(first.route.legs.length, 2);
  assert.deepEqual(first.route.legs[0].geometry.at(-1), first.fuelStop?.station.coordinate);
  assert.deepEqual(first.route.legs[1].geometry[0], first.fuelStop?.station.coordinate);
  assert.equal(first.fuelStop?.fillCents, 7276);
  assert.ok((first.fuelStop?.effectiveCents ?? 0) > 7276);
  assert.equal(first.cost.total, first.cost.lines.reduce((sum, line) => sum + line.cents!, 0));
  assert.ok(first.parking?.rules);
  assert.equal(first.parking?.walkSeconds, 300);
  assert.ok(plan.sources.every(source => source.kind === 'synthetic'));
  assert.match(plan.notes.join(' '), /Other stations may be cheaper/);
  assert.ok(plan.options.every(item => item.kind === 'drive' && !['closed', 'far'].includes(item.fuelStop!.station.id)));
});

test('A keeps origin and destination while applying three trip overrides', async () => {
  const plan = await run([A, 'Avoid tolls', 'I need 50 litres of U95', 'No more than 5 minutes detour']);
  assert.equal(plan.from?.id, 'schofields');
  assert.equal(plan.to?.id, 'town-hall');
  assert.equal(plan.intent.prefs.maxDetourMinutes, 5);
  const first = plan.options[0];
  assert.equal(first.kind, 'drive');
  assert.equal(first.fuelStop?.station.id, 'river');
  assert.equal(first.fuelStop?.price.fuel, 'U95');
  assert.equal(first.fuelStop?.litres, 50);
  assert.equal(first.fuelStop?.fillCents, 10445);
  assert.equal(first.fuelStop?.effectiveCents, 10456);
  assert.ok(plan.options.every(item => item.kind === 'drive' && !item.route.tolled && item.fuelStop!.extraSecondsWithRefuel <= 300));
  assert.equal(defaultPreferences.fuelType, 'U91');
});

test('A checks remaining range to the station and leaves impossible detours empty', async () => {
  const range = await run([A, 'I have 10 km of range']);
  assert.ok(range.options.length);
  assert.ok(range.options.every(item => item.kind === 'drive' && item.route.legs[0].metres <= 10000));
  const cannot = await run([A, 'No more than 1 minute detour']);
  assert.equal(cannot.options.length, 0);
  assert.match(cannot.notes.join(' '), /No priced fuel stop/);
});

test('A detects invalid input without corrupting persisted preferences', async () => {
  const plan = await run([A, 'I need 500 litres of U95']);
  assert.match(plan.question!, /Invalid litres/);
  assert.equal(plan.intent.prefs.litres, 40);
  assert.equal((await run([A, 'I need 500 litres of U95', 'I need 50 litres of U95'])).intent.prefs.litres, 50);
});

test('B works backwards from the Sydney local deadline and exposes return service date', async () => {
  const plan = await run([B]);
  assert.equal(plan.time?.at, Date.parse('2026-12-04T10:00:00Z'));
  assert.equal(plan.time?.date, '2026-12-04');
  assert.equal(plan.time?.zone, zone);
  const first = plan.options[0];
  assert.equal(first.kind, 'transit');
  assert.equal(first.leaveAt, wallTime('2026-12-04', 19, 46, zone));
  assert.equal(first.arrivalAt, plan.time!.at - 10 * MINUTE);
  assert.equal(first.journey.legs[0].tripId, 'last-viable');
  assert.equal(first.journey.legs[0].visits[0].estimatedDeparture, true);
  assert.equal(first.journey.legs[0].visits[0].platformStatus, 'scheduled');
  assert.equal(plan.options.length, 3);
  const back = plan.lastReturn?.legs[0];
  assert.equal(back?.serviceDate, '2026-12-04');
  assert.equal(back?.visits[0].departure, wallTime('2026-12-05', 0, 45, zone));
});

test('B switches to Metro and retains deadline and origin', async () => {
  const first = await run([B]);
  const changed = await run([B, 'Actually take the Metro']);
  assert.deepEqual(changed.time, first.time);
  assert.deepEqual(changed.from, first.from);
  for (const option of changed.options) {
    assert.equal(option.kind, 'transit');
    assert.ok(option.journey.legs.every(leg => leg.mode === 'metro'));
  }
});

test('B replans for a missed deadline, cancellation and reported platform change', async () => {
  const plan = await run([B], 'disrupted');
  assert.equal(plan.options.length, 1);
  const first = plan.options[0];
  assert.equal(first.kind, 'transit');
  assert.equal(first.journey.legs[0].tripId, 'early');
  assert.equal(first.journey.legs[0].visits[0].stop.platform, '1');
  assert.equal(first.journey.legs[0].visits[0].platformStatus, 'reported');
  assert.match(plan.notes.join(' '), /cancelled/);
});

test('B cannot attach an old cancellation or platform to another dated run', async () => {
  const providers = fixtureProviders('disrupted');
  const actual = providers.transit.bind(providers);
  providers.transit = async (...args) => {
    const feed = await actual(...args);
    if (feed.data) for (const item of feed.data.updates) item.serviceDate = '2026-12-03';
    return feed;
  };
  const plan = await answer([B], preferences(), providers, fixtureClock);
  const first = plan.options[0];
  assert.equal(first.kind, 'transit');
  assert.equal(first.journey.legs[0].tripId, 'last-viable');
  assert.equal(first.journey.legs[0].visits[0].estimatedDeparture, false);
});

test('B respects a published transfer time and keeps the combined fare unknown', async () => {
  const providers = fixtureProviders();
  const original = providers.transit.bind(providers);
  providers.transit = async (...args) => {
    const feed = await original(...args);
    if (!feed.data) return feed;
    const base = feed.data.table.trips.find(trip => trip.id === 'early')!;
    feed.data.table.trips = [
      { ...base, id: 'part-a', geometry: undefined, stops: base.stops.slice(0, -1) },
      { ...base, id: 'part-b', geometry: undefined, stops: [
        { ...base.stops[2], arrival: '20:08:00', departure: '20:08:00' }, base.stops[3],
      ] },
    ];
    feed.data.transfers = [{ fromStopId: 'B', toStopId: 'B', seconds: 240, accessible: true }];
    return feed;
  };
  const plan = await answer([B], preferences(), providers, fixtureClock);
  const first = plan.options[0];
  assert.equal(first.kind, 'transit');
  assert.deepEqual(first.journey.legs.map(leg => leg.tripId), ['part-a', 'part-b']);
  assert.equal(first.journey.connectionSeconds, 9 * 60);
  assert.equal(first.cost.total, null);
  assert.deepEqual(first.cost.unknown, ['Public transport fare']);
});

test('B falls back to labelled static schedule when trip update timestamps expire', async () => {
  const providers = fixtureProviders('disrupted');
  const actual = providers.transit.bind(providers);
  providers.transit = async (...args) => {
    const feed = await actual(...args);
    if (feed.data?.realtimeSource) feed.data.realtimeSource.observedAt = fixtureClock - 2 * MINUTE;
    return feed;
  };
  const plan = await answer([B], preferences(), providers, fixtureClock);
  assert.match(plan.notes.join(' '), /Timetable times are scheduled/);
  const first = plan.options[0];
  assert.equal(first.kind, 'transit');
  assert.equal(first.journey.legs[0].visits[0].stop.platform, '2');
  assert.equal(first.journey.legs[0].visits[0].estimatedDeparture, false);
});

test('C compares all three path categories and preserves the existing journey', async () => {
  const plan = await run([B, C], 'normal', { mode: 'metro' });
  assert.deepEqual(new Set(plan.options.map(item => item.kind)), new Set(['transit', 'park and ride', 'drive']));
  assert.equal(plan.options[0].cost.total, 518);
  assert.equal(plan.time?.zone, zone);
  assert.ok(plan.options.every(option => option.arrivalAt <= plan.time!.at - 10 * MINUTE));
});

test('C excludes a known closed route from choices without treating anonymous toll status as toll-free', async () => {
  const disruption = await run([B, C], 'disrupted');
  assert.ok(disruption.options.some(option => option.kind === 'drive'));
  assert.ok(disruption.options.every(option => option.kind !== 'drive' || option.route.tolled === false));
  const providers = fixtureProviders();
  const baseline = providers.drive.bind(providers);
  providers.drive = async (...args) => {
    const feed = await baseline(...args);
    if (feed.data) feed.data.forEach(route => { route.tolled = null; });
    return feed;
  };
  const unknown = await answer([A, 'Avoid tolls'], preferences(), providers, fixtureClock);
  assert.equal(unknown.options.length, 0);
});

test('C keeps unknown fuel and parking out of claimed total', async () => {
  const providers = fixtureProviders();
  const parking = providers.parking.bind(providers);
  providers.parking = async (...args) => {
    const feed = await parking(...args);
    if (feed.data) feed.data.forEach(item => { item.feeCents = null; });
    return feed;
  };
  providers.fuel = async () => unavailable('Fuel unavailable');
  const plan = await answer([B, C], preferences(), providers, fixtureClock);
  const drive = plan.options.find(option => option.kind === 'drive');
  assert.equal(plan.options[0].cost.total, 518);
  assert.equal(drive?.cost.total, null);
  assert.deepEqual(drive?.cost.unknown, ['Fuel consumed', 'Destination parking']);
  assert.match(plan.notes.join(' '), /Incomplete costs/);
});

test('Outage returns availability limitations with no timetable, vehicle or price invention', async () => {
  const failed = await run([B, C], 'unavailable');
  assert.equal(failed.options.length, 0);
  assert.match(failed.notes.join(' '), /outage/);
  const live = await run(['Show live parking near Town Hall'], 'unavailable');
  assert.equal(live.items.length, 0);
  assert.match(live.notes.join(' '), /outage/);
});

test('D returns spatially filtered parking, incidents, prices, bus positions and disruptions', async () => {
  const park = await run([B, 'Show live parking near my destination']);
  assert.equal(park.items.length, 2);
  assert.ok(park.items.some(item => item.details[0] === 'Spaces unknown'));
  const road = await run(['Are any roads closed near Town Hall?'], 'disrupted');
  assert.ok(road.items.some(item => item.details.includes('Closure reported')));
  const fuel = await run(['What is the cheapest fuel near Schofields?']);
  assert.ok(fuel.items.length);
  assert.ok(fuel.items.every(item => !item.name.includes('Northern')));
  const bus = await run(['Where is my bus near Schofields?', '745']);
  assert.equal(bus.items[0]?.id, 'test-bus-745');
  assert.ok(bus.items[0].details.includes('synthetic position'));
  const delays = await run(['Are trains delayed near Town Hall?'], 'disrupted');
  assert.ok(delays.items.some(item => item.details.includes('Cancelled service')));
});

test('Non-NSW fixture queries show source limitations and resolve all capital jurisdictions', async () => {
  for (const [city, state] of [['Melbourne', 'VIC'], ['Brisbane', 'QLD'], ['Perth', 'WA'], ['Adelaide', 'SA'], ['Hobart', 'TAS'], ['Canberra', 'ACT'], ['Darwin', 'NT']]) {
    assert.equal(samplePlace(city)?.jurisdiction, state);
    const plan = await run([`Show live parking near ${city}`]);
    assert.equal(plan.items.length, 0);
    assert.match(plan.notes.join(' '), new RegExp(state));
  }
});

test('Uses a saved origin and asks a single location question when necessary', async () => {
  const one = await run(['Take the train to Town Hall by 9 pm']);
  assert.equal(one.question, 'Where are you starting from?');
  assert.ok((await run(['Take the train to Town Hall by 9 pm', 'Schofields'])).options.length);
  assert.ok((await run(['Take the train to Town Hall by 9 pm'], 'normal', { savedOrigin: 'Schofields' })).options.length);
});

test('Step-free and walking constraints exclude inaccessible legs and excessive walking', async () => {
  const plan = await run([B], 'normal', { maxWalkMinutes: 12, accessible: true });
  assert.equal(plan.options.length, 0);
  const providers = fixtureProviders();
  const original = providers.transit.bind(providers);
  providers.transit = async (...args) => {
    const feed = await original(...args);
    if (feed.data) feed.data.table.stops.S.accessible = null;
    return feed;
  };
  assert.equal((await answer([B], preferences({ accessible: true }), providers, fixtureClock)).options.length, 0);
});

test('Money calculations round in cents and preserve null for unknown components', () => {
  assert.equal(fillCost(50, 2089), 10445);
  assert.equal(fillCost(0.25, 1979), 49);
  assert.equal(consumedCost(50000, 8, 2000), 800);
  assert.equal(consumedCost(1000, 8, null), null);
  assert.equal(totalOf([{ name: 'Tolls', cents: 0 }, { name: 'Parking', cents: null }]).total, null);
});

test('GTFS CSV reader joins service calendars, sequences, platform codes and after-midnight schedules', () => {
  assert.deepEqual(csv('\uFEFFid,label\r\nA,"one, ""two"""\r\n'), [{ id: 'A', label: 'one, "two"' }]);
  const { timetable } = parseGtfs({
    'agency.txt': `agency_id,agency_timezone\nM,${zone}\n`,
    'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,platform_code\nA,Origin,-33,150,2\nB,Destination,-33.1,150.1,\n',
    'routes.txt': 'route_id,route_short_name,route_type\nT,T1,2\n',
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign\nT,Weekdays,Night,Destination\n',
    'stop_times.txt': 'trip_id,stop_id,stop_sequence,arrival_time,departure_time\nNight,B,20,25:03:00,25:03:00\nNight,A,10,24:04:00,24:05:00\n',
    'calendar.txt': 'service_id,start_date,end_date,monday,tuesday,wednesday,thursday,friday,saturday,sunday\nWeekdays,20260101,20261231,1,1,1,1,1,0,0\n',
    'calendar_dates.txt': 'service_id,date,exception_type\nWeekdays,20261204,2\nWeekdays,20261205,1\n',
  });
  assert.equal(timetable.stops.A.platform, '2');
  assert.equal(timetable.stops.B.platform, null);
  assert.equal(timetable.trips[0].stops[0].stopId, 'A');
  assert.equal(timetable.trips[0].fareCents, null);
  assert.equal(serviceRuns(timetable.services.Weekdays, '2026-12-04'), false);
  assert.equal(serviceRuns(timetable.services.Weekdays, '2026-12-05'), true);
  assert.equal(gtfsTime('2026-12-05', '25:03:00', zone), wallTime('2026-12-06', 1, 3, zone));
});

test('Realtime normalisation keeps identifiers, explicit zero delay, timestamps and cancellation', () => {
  const entity = { trip: { tripId: 'A', routeId: 'M1', startDate: '20261204', scheduleRelationship: 'CANCELED' },
    timestamp: '1796369400', delay: 0, stopTimeUpdate: [{ stopId: 'S', stopSequence: 1, departure: { delay: 0 }, stopTimeProperties: { assignedStopId: 'S2' } }] };
  const [one] = staticTripUpdates({ entity: [{ tripUpdate: entity }, { tripUpdate: { ...entity, trip: { ...entity.trip, startDate: '20261304' } } }] });
  assert.equal(one.serviceDate, '2026-12-04');
  assert.equal(one.delaySeconds, 0);
  assert.equal(one.cancelled, true);
  assert.equal(one.stops?.[0].assignedStopId, 'S2');
  assert.equal(one.stops?.[0].departureSeconds, 0);
  assert.throws(() => staticTripUpdates({ header: { incrementality: 'DIFFERENTIAL' } }), /Differential/);
});

test('Local DST gaps and overlaps are surfaced and GTFS elapsed time is monotonic', () => {
  assert.throws(() => wallTime('2026-10-04', 2, 30, zone), /does not exist/);
  assert.throws(() => wallTime('2026-04-05', 2, 30, zone), /occurs twice/);
  assert.equal(gtfsTime('2026-10-04', '03:30:00', zone), wallTime('2026-10-04', 3, 30, zone));
  assert.equal(gtfsTime('2026-04-05', '03:00:00', zone) - gtfsTime('2026-04-05', '01:00:00', zone), 120 * MINUTE);
});

test('FuelWatch prices begin at Perth 06:00 and stop at the next effective boundary', async () => {
  const window = fuelWatchEffectiveWindow('2026-12-04');
  assert.equal(new Date(window.effectiveFrom).toISOString(), '2026-12-03T22:00:00.000Z');
  const place = samplePlace('Schofields')!;
  const feed = await fixtureProviders().fuel(place, fixtureClock);
  const station = { ...feed.data![0], prices: [{ fuel: 'U91' as const, tenthsOfCentPerLitre: 1900, ...window }] };
  assert.equal(effectivePrice(station, 'U91', window.effectiveFrom - 1), null);
  assert.equal(effectivePrice(station, 'U91', window.effectiveFrom)?.tenthsOfCentPerLitre, 1900);
  assert.equal(effectivePrice(station, 'U91', window.effectiveUntil), null);
});

test('Spatial prefilter works over route segments and provenance distinguishes stale observation', () => {
  assert.ok(inCorridor([151, -33], [[150.95, -33], [151.05, -33]], 500));
  assert.equal(inCorridor([151, -32], [[150.95, -33], [151.05, -33]], 500), false);
  assert.ok(distanceMetres([151, -33], [151, -33.01]) >= 1100);
  const source = { name: 'Example', kind: 'observed' as const, coverage: 'Example', fetchedAt: 20, observedAt: 10, expiresAt: 25 };
  assert.equal(freshness(source, 23), 'observed');
  assert.equal(freshness(source, 25), 'stale');
  assert.equal(freshness({ ...source, observedAt: null }, 23), 'unknown');
});
