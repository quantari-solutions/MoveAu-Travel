import { describe, expect, it } from 'vitest';
import {
  findPlace,
  parseRequest,
  parseTime,
  placePhrase,
  resolveLocalTime,
  runAssistant,
  toSpeech,
  combineHeard,
  describeLocalTime,
  readingsToOffer,
  soundAlikes,
  suggestPlaces,
  understand,
  type ApiCaller,
  type AssistantQuery,
  type AssistantRun,
} from '../src/index';

const NOW = Date.parse('2026-12-07T22:00:00.000Z'); // 9:00 am Tuesday 8 December in Sydney (AEDT, UTC+11)

describe('understanding requests (built-in parser)', () => {
  it.each([
    ['Where can I park at Tallawong at 8am tomorrow?', { intent: 'find_parking', place: 'Tallawong', time: { hour: 8, minute: 0, dayOffset: 1 } }],
    ['Park and ride spots at Kelly Ville', { intent: 'find_parking', place: 'Kellyville', parkAndRideOnly: true }],
    ['Cheapest E10 near Castle Hill', { intent: 'cheapest_fuel', place: 'Castle Hill', fuelType: 'E10' }],
    ['cheapest petrol near me for 40 litres', { intent: 'cheapest_fuel', place: null, litres: 40, fuelType: null }],
    ['diesel prices in Blacktown', { intent: 'cheapest_fuel', place: 'Blacktown', fuelType: 'DL' }],
    ['premium 98 near norwest', { intent: 'cheapest_fuel', place: 'Norwest', fuelType: 'P98' }],
    ['Fastest way to Martin Place', { intent: 'plan_trip', place: 'Martin Place', origin: null, priority: 'fastest' }],
    ['cheapest way to work', { intent: 'plan_trip', place: null, priority: 'cheapest' }],
    ['should I drive or take the metro to the city by 9', { intent: 'plan_trip', place: 'Martin Place', time: { hour: 9, minute: 0, dayOffset: 0 }, timeKind: 'arrive' }],
    ['Trip from Kellyville to Parramatta leaving at 7:30', { intent: 'plan_trip', origin: 'Kellyville', place: 'Parramatta', timeKind: 'depart', time: { hour: 7, minute: 30, dayOffset: 0 } }],
    ['how do I get to chatswood from rose hill', { intent: 'plan_trip', origin: 'Rosehill', place: 'Chatswood' }],
    ['take me to Bondi Beach', { intent: 'plan_trip', place: 'Bondi Beach' }],
    ["I'm vegan and gluten free", { intent: 'set_food_preferences', place: null, food: { diets: ['vegan', 'gluten_free', 'vegetarian'], likes: [], avoid: [], maxPriceLevel: null } }],
    ['I love sushi and curry but not seafood, cheap eats please', { intent: 'set_food_preferences', food: { diets: [], likes: ['indian', 'japanese'], avoid: ['seafood'], maxPriceLevel: 2 } }],
    ['Any traffic near Glenhaven?', { intent: 'traffic', place: 'Glenhaven' }],
    ['is there traffic on the way to the city', { intent: 'traffic', place: null }],
    ['Is the M2 closed?', { intent: 'traffic' }],
    ['parking in Bondi', { intent: 'find_parking', place: 'Bondi' }],
    ['hello there', { intent: 'unknown' }],
    // Said the way people say it: where to end up, where from, a break on the way, "7 Hills", and "when do I need to start".
    [
      "I want to reach Parramatta from Schofields, in between I had to take a break of 10 minutes at 7 Hills. I just want to see tomorrow if I want to reach at 10 o'clock. When do I need to start from Schofields?",
      { intent: 'plan_trip', origin: 'Schofields', place: 'Parramatta', via: { place: 'Seven Hills', minutes: 10 }, time: { hour: 10, minute: 0, dayOffset: 1 }, timeKind: 'arrive' },
    ],
    ['when do I need to leave Schofields to be at Central by 9am', { intent: 'plan_trip', origin: 'Schofields', place: 'Central', via: null, time: { hour: 9, minute: 0, dayOffset: 0 }, timeKind: 'arrive' }],
    ['from Kellyville to Parramatta via Blacktown leaving at 7:30', { intent: 'plan_trip', origin: 'Kellyville', place: 'Parramatta', via: { place: 'Blacktown', minutes: 0 }, timeKind: 'depart' }],
    ['stop at Blacktown for 15 minutes on the way from Penrith to Central', { intent: 'plan_trip', origin: 'Penrith', place: 'Central', via: { place: 'Blacktown', minutes: 15 } }],
  ] as Array<[string, Partial<AssistantQuery>]>)('%s', (text, expected) => {
    expect(parseRequest(text)).toMatchObject(expected);
  });

  it('forgives small slips from speech recognition, but not for short or common words', () => {
    expect(findPlace('where can i park at tallowong')?.place.name).toBe('Tallawong');
    expect(findPlace('parking at kelly ville')?.place.name).toBe('Kellyville');
    expect(findPlace('the nearest station')).toBeNull();
    // Rosehill is a real suburb, distinct from Rouse Hill.
    expect(findPlace('parking near rose hill')?.place.name).toBe('Rosehill');
  });

  it('keeps unknown place names instead of guessing a location', () => {
    expect(placePhrase('parking at Bondi Beach tomorrow')).toBe('Bondi Beach');
    expect(placePhrase('parking near me')).toBeNull();
    expect(placePhrase('parking at 8am')).toBeNull();
  });
});

describe('times', () => {
  it('reads common spoken and written times', () => {
    expect(parseTime('at 8am')).toEqual({ hour: 8, minute: 0, dayOffset: 0 });
    expect(parseTime('7:30 p.m. tomorrow')).toEqual({ hour: 19, minute: 30, dayOffset: 1 });
    expect(parseTime('arrive by 9')).toEqual({ hour: 9, minute: 0, dayOffset: 0 });
    expect(parseTime('at 3')).toEqual({ hour: 15, minute: 0, dayOffset: 0 });
    expect(parseTime('around noon')).toEqual({ hour: 12, minute: 0, dayOffset: 0 });
  });

  it('does not read litres, fuel grades or prices as times', () => {
    expect(parseTime('cheapest fuel for 50 litres')).toBeNull();
    expect(parseTime('91 unleaded near me')).toBeNull();
    expect(parseTime('is 179.9 cheap')).toBeNull();
  });

  it('converts Sydney time to an instant, rolling a time already past to tomorrow', () => {
    expect(new Date(resolveLocalTime({ hour: 8, minute: 0, dayOffset: 1 }, NOW).at).toISOString()).toBe('2026-12-08T21:00:00.000Z');
    expect(resolveLocalTime({ hour: 8, minute: 0, dayOffset: 0 }, NOW)).toEqual({ at: Date.parse('2026-12-08T21:00:00.000Z'), rolled: true });
    expect(resolveLocalTime({ hour: 17, minute: 30, dayOffset: 0 }, NOW)).toEqual({ at: Date.parse('2026-12-08T06:30:00.000Z'), rolled: false });
  });

  it('handles the daylight-saving change', () => {
    // Saturday 3 October 2026, 9:00 AEST; daylight saving starts early on Sunday 4 October.
    const saturday = Date.parse('2026-10-02T23:00:00.000Z');
    expect(new Date(resolveLocalTime({ hour: 8, minute: 0, dayOffset: 1 }, saturday).at).toISOString()).toBe('2026-10-03T21:00:00.000Z');
  });
});

describe('speech', () => {
  it('writes units and symbols the way they are said', () => {
    expect(toSpeech('[Demo] Park&Ride – Tallawong P2, 160 m away, 1 min ago, 1 h 5 min, 167.1 c/L, 19.9 km, 50 L')).toBe(
      'Park and Ride, Tallawong P 2, 160 metres away, 1 minute ago, 1 hour 5 minutes, 167.1 cents a litre, 19.9 kilometres, 50 litres',
    );
    expect(toSpeech('the fuel for a 17.4 km round trip')).toBe('the fuel for a 17.4 kilometre round trip');
  });

  it('reads fuel codes, road names, times, prices and screen symbols as words', () => {
    expect(toSpeech('Cheapest U91 · P95 or DL near Old Northern Rd (burst water main).')).toBe('Cheapest unleaded 91, premium 95 or diesel near Old Northern Road, burst water main.');
    expect(toSpeech('Leave at 8:23 am to arrive by 9:00 am, $12.00 early bird (in before 9:30 am)')).toBe('Leave at 8:23 AM to arrive by 9 AM, 12 dollars early bird, in before 9:30 AM');
    expect(toSpeech('Kellyville → Parramatta')).toBe('Kellyville to Parramatta');
  });
});

describe('understanding as it is said', () => {
  const shown = (text: string) => understand(text).slots.map((slot) => `${slot.label}: ${slot.value}${slot.known ? '' : '?'}`);

  it('shows each part of a request as soon as it is heard', () => {
    expect(shown('from Kellyville to')).toEqual(['Asking for: Trip', 'From: Kellyville']);
    expect(shown('from Kellyville to Parramatta')).toEqual(['Asking for: Trip', 'From: Kellyville', 'To: Parramatta']);
    expect(shown('fastest way from Kellyville to Parramatta arriving by 9am tomorrow')).toEqual([
      'Asking for: Trip', 'From: Kellyville', 'To: Parramatta', 'When: Arrive by 9:00 am tomorrow', 'How: Fastest',
    ]);
    expect(shown('cheapest e10 near Castle Hill for 40 litres')).toEqual(['Asking for: Cheapest fuel', 'Near: Castle Hill', 'Fuel: E10', 'Fill: 40 L']);
    expect(shown("I'm vegetarian and I love Thai")).toEqual(['Asking for: Food preferences', 'Food: Vegetarian; you like Thai']);
  });

  it('is sure only when it knows what is asked and every place in it', () => {
    expect(understand('from Kellyville to Parramatta').sure).toBe(true);
    expect(understand('from Kellyville to').sure).toBe(false);
    expect(understand('hello there').sure).toBe(false);
    const misheard = understand('from Kellyville to Paramatter');
    expect(misheard.sure).toBe(false);
    expect(misheard.doubts).toEqual([{ role: 'to', heard: 'Paramatter', options: ['Parramatta'] }]);
  });

  it('suggests the known places a misheard name sounds or looks like', () => {
    expect(suggestPlaces('Paramatter')).toEqual(['Parramatta']);
    expect(suggestPlaces('Hornsbee')).toEqual(['Hornsby']);
    expect(suggestPlaces('Epin')).toEqual(['Epping']);
    expect(suggestPlaces('Chatsword')).toEqual(['Chatswood']);
    expect(suggestPlaces('Liverpole')).toEqual(['Liverpool']);
    expect(suggestPlaces('Macquarie')).toEqual(['Macquarie Park', 'Macquarie University']);
    // Real places MoveAU doesn't know are not pulled towards ones it does.
    for (const unknown of ['Bondi', 'Bondi Beach', 'Manly', 'Surry Hills', 'Newtown', 'Strathfield', 'Ryde']) expect(suggestPlaces(unknown)).toEqual([]);
    expect(soundAlikes('Rouse Hill')).toEqual(['Rosehill']);
    expect(soundAlikes('Chatswood')).toEqual([]);
  });

  it('offers other readings that mean something different, with the misheard place corrected', () => {
    expect(readingsToOffer(['from Kellyville to Paramatter tomorrow at 8am'])).toEqual([
      { text: 'from Kellyville to Parramatta tomorrow at 8am', label: 'Trip from Kellyville to Parramatta, arrive by 8:00 am tomorrow', changed: ['Parramatta'] },
    ]);
    expect(readingsToOffer(['cheapest e10 near castle']).map((reading) => reading.label)).toEqual(['Cheapest E10 near Castle Hill', 'Cheapest E10 near Hills Showground']);
    // The recogniser's other guesses count only when they mean something else.
    expect(readingsToOffer(['from Kellyville to Paramatta', 'from Kelly Ville to Parramatta'])).toEqual([]);
    expect(readingsToOffer(['parking at Tallawong', 'parking at Rouse Hill', 'parking at Tallawong please']).map((reading) => reading.label)).toEqual(['Parking near Rouse Hill']);
    // A corrected spelling of the most likely words beats the recogniser's own spelling of the same thing.
    expect(readingsToOffer(['from Kellyville to Paramatter', 'from Kelly Ville to Paramatta']).map((reading) => reading.text)).toEqual(['from Kellyville to Parramatta']);
    // Spoken, a place that sounds like another is offered too; typed, it is not.
    expect(readingsToOffer(['from rose hill to chatswood'], { soundAlikes: true }).map((reading) => reading.text)).toEqual(['from Rouse Hill to chatswood']);
    expect(readingsToOffer(['from rose hill to chatswood'])).toEqual([]);
    expect(readingsToOffer(['take me to Bondi'])).toEqual([]);
    expect(readingsToOffer([])).toEqual([]);
  });

  it('puts the guesses for each stretch of speech together', () => {
    expect(combineHeard([['from kellyville', 'from kelly ville'], [' to paramatter', ' to parramatta']])).toEqual([
      'from kellyville to paramatter',
      'from kellyville to parramatta',
      'from kelly ville to paramatter',
    ]);
    expect(combineHeard([['  parking at tallawong ']])).toEqual(['parking at tallawong']);
  });

  it('writes times the way the screen does', () => {
    expect(describeLocalTime({ hour: 0, minute: 5, dayOffset: 0 })).toBe('12:05 am');
    expect(describeLocalTime({ hour: 12, minute: 0, dayOffset: 1 })).toBe('12:00 pm tomorrow');
    expect(describeLocalTime({ hour: 19, minute: 30, dayOffset: 0 })).toBe('7:30 pm');
  });
});

/** A stand-in for the API that answers from fixed bodies, so edge cases can be set up exactly. */
function fakeApi(routes: Record<string, unknown>): { call: ApiCaller; paths: string[] } {
  const paths: string[] = [];
  return {
    paths,
    call: async (_method, path) => {
      paths.push(path);
      const key = Object.keys(routes).find((prefix) => path.startsWith(prefix));
      if (!key) return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found.' } } };
      const body = routes[key];
      return body instanceof Error ? { status: 503, body: { error: { code: 'UNAVAILABLE', message: body.message } } } : { status: 200, body: { data: body, meta: { notices: [] } } };
    },
  };
}

const source = { providerId: 'p', providerName: 'P', synthetic: false, observedAt: null, ingestedAt: new Date(NOW).toISOString() };
const facility = (id: string, name: string, metres: number, state: string, available: number | null) => ({
  facility: { id, name, location: { lng: 150.9, lat: -33.69 }, totalSpaces: 100, prices: { confirmedFree: false, dailyMaxCents: null }, source },
  occupancy: { state, available, approximate: false, source: { ...source, observedAt: new Date(NOW - 120_000).toISOString() } },
  indicator: { label: 'P ?', description: state === 'CONFIRMED_AVAILABLE' ? `${available} spaces reported free.` : 'Parking exists here. Live availability is unknown.', almostFull: false },
  distanceMetres: metres,
});

function run(text: string, call: ApiCaller, extra: Partial<AssistantRun> = {}): Promise<ReturnType<typeof runAssistant> extends Promise<infer T> ? T : never> {
  return runAssistant({ text, query: parseRequest(text), engine: 'rules', call, now: NOW, dataMode: 'live', near: null, defaults: { fuelType: 'U91', litres: 50, consumption: 8 }, ...extra });
}

describe('answers come only from MoveAU data', () => {
  it('never invents a count when no car park reports one', async () => {
    const api = fakeApi({ '/parking/nearby': [facility('a', 'Station car park', 200, 'LOCATION_ONLY', null), facility('b', 'Street parking', 400, 'STALE', null)] });
    const answer = await run('parking at Tallawong', api.call);
    expect(answer.status).toBe('ANSWERED');
    expect(answer.answer).toContain('None of the car parks near Tallawong Station reports free spaces right now');
    expect(answer.answer).toContain('without a live count');
    expect(answer.answer).not.toMatch(/\d+ spaces/);
  });

  it('prefers a car park with room over a closer one that is full', async () => {
    const api = fakeApi({ '/parking/nearby': [facility('full', 'Near car park', 100, 'CONFIRMED_OCCUPIED', 0), facility('room', 'Next car park', 300, 'CONFIRMED_AVAILABLE', 80)] });
    const answer = await run('parking at Tallawong', api.call);
    expect(answer.best?.id).toBe('room');
    expect(answer.answer).toContain('with 80 spaces free');
    expect(answer.answer).toContain('The closer Near car park is reported full.');
  });

  it('says when it could not reach the data instead of guessing', async () => {
    const api = fakeApi({ '/fuel/cheapest': new Error('Provider unavailable.') });
    const answer = await run('cheapest E10 near Castle Hill', api.call);
    expect(answer.status).toBe('NO_RESULTS');
    expect(answer.best).toBeNull();
    expect(answer.answer).toMatch(/couldn't get that/);
  });

  it('asks where to look in live mode when no place is named and location is not shared', async () => {
    const api = fakeApi({});
    const answer = await run('where can I park', api.call);
    expect(answer.status).toBe('NEEDS_PLACE');
    expect(api.paths).toEqual([]);
  });

  it('uses the shared location when there is one', async () => {
    const api = fakeApi({ '/parking/nearby': [facility('a', 'Car park', 50, 'CONFIRMED_AVAILABLE', 12)] });
    const answer = await run('where can I park', api.call, { near: { lng: 151.0, lat: -33.7 } });
    expect(api.paths[0]).toContain('lng=151&lat=-33.7');
    expect(answer.understood.placeSource).toBe('your_location');
    expect(answer.answer).toContain('from you');
  });

  it('asks where a trip starts in live mode, rather than assuming', async () => {
    const api = fakeApi({});
    const answer = await run('fastest way to Martin Place', api.call);
    expect(answer.status).toBe('NEEDS_PLACE');
    expect(answer.answer).toContain('Where are you starting from?');
    expect(api.paths).toEqual([]);
    // With a shared location it plans from there.
    await run('fastest way to Martin Place', api.call, { near: { lng: 151.0, lat: -33.73 } });
    expect(api.paths).toEqual(['/trips/plan']);
  });

  it('plans a trip with a break on the way as two legs: the last leg to arrive on time, the first to reach the stop before the break', async () => {
    const minute = 60_000;
    const arriveBy = NOW + 60 * minute; // 10:00 am Sydney
    const journey = (departAt: number, arriveAt: number) => ({ departAt, arriveAt, totalMinutes: Math.round((arriveAt - departAt) / minute), legs: [], cost: { totalCents: 450, knownSubtotalCents: 450, unknownRequired: [], items: [] } });
    const briefing = (from: string, to: string, departAt: number, arriveAt: number) => ({
      from: { name: from }, to: { name: to }, at: new Date(arriveAt).toISOString(), timeKind: 'arrive', straightKm: 10,
      modes: [{ kind: 'public_transport', title: 'Train', available: true, reason: null, journey: journey(departAt, arriveAt), lines: ['T1'], disruptions: [], basis: 'live', synthetic: false }],
      recommended: 'public_transport', fastest: 'public_transport', cheapest: 'public_transport', recommendation: '', disruptions: [], fuel: null, food: null, parking: { closest: null, cheapest: null, options: [], note: null }, notices: [], synthetic: false,
    });
    const bodies: Array<{ from: { name: string }; to: { name: string }; at?: string; timeKind?: string }> = [];
    const call: ApiCaller = async (_method, path, body) => {
      // Known stations are not searched for; anything else would be.
      if (path.startsWith('/places/search')) return { status: 200, body: { data: [], meta: { notices: [] } } };
      const asked = body as (typeof bodies)[number];
      bodies.push(asked);
      // Seven Hills to Parramatta: the planner's last train arriving by 10:00 leaves at 9:35. Schofields to Seven Hills, arriving by 9:25: leaves 9:02.
      const data = asked.from.name === 'Seven Hills' ? briefing('Seven Hills', 'Parramatta', arriveBy - 25 * minute, arriveBy - 3 * minute) : briefing('Schofields', 'Seven Hills', arriveBy - 58 * minute, arriveBy - 37 * minute);
      return { status: 200, body: { data, meta: { notices: [] } } };
    };
    const answer = await run('I want to reach Parramatta from Schofields with a 10 minute break at Seven Hills, there by 10. When do I need to leave?', call);
    expect(answer.status).toBe('ANSWERED');
    expect(bodies.map((body) => `${body.from.name}>${body.to.name} ${body.timeKind} ${body.at}`)).toEqual([
      `Seven Hills>Parramatta arrive ${new Date(arriveBy).toISOString()}`,
      // The first leg must arrive 10 minutes before the second leg leaves at 9:35.
      `Schofields>Seven Hills arrive ${new Date(arriveBy - 35 * minute).toISOString()}`,
    ]);
    expect(answer.answer).toContain('Leave Schofields Station at 9:02 am today');
    expect(answer.answer).toContain('reach Seven Hills Station about 9:23 am');
    expect(answer.answer).toContain('leave Seven Hills Station at 9:35 am');
    expect(answer.answer).toContain('arrive Parramatta Station about 9:57 am');
    expect(answer.answer).toContain('$9.00');
    expect(answer.understood.summary).toContain('via Seven Hills Station (10 min break)');
    expect(answer.options.map((option) => option.id)).toEqual(['leg-1', 'leg-2']);
  });

  it('plans the trip with the traveller’s Opal card, and leaves it out for Adult', async () => {
    const bodies: unknown[] = [];
    const call: ApiCaller = async (_method, _path, body) => {
      bodies.push(body);
      return { status: 503, body: { error: { code: 'UNAVAILABLE', message: 'Down.' } } };
    };
    await run('fastest way to Martin Place', call, { near: { lng: 151.0, lat: -33.73 }, opalCard: 'concession' });
    await run('fastest way to Martin Place', call, { near: { lng: 151.0, lat: -33.73 }, opalCard: 'adult' });
    expect(bodies[0]).toMatchObject({ opalCard: 'concession' });
    expect(bodies[1]).not.toHaveProperty('opalCard');
  });

  it('finds a restaurant or any suburb through the place search, and plans a trip with stops leg by leg', async () => {
    const minute = 60_000;
    const journey = (departAt: number, arriveAt: number) => ({ departAt, arriveAt, totalMinutes: Math.round((arriveAt - departAt) / minute), legs: [], cost: { totalCents: 400, knownSubtotalCents: 400, unknownRequired: [], items: [] } });
    const briefing = (from: string, to: string, departAt: number) => ({
      from: { name: from }, to: { name: to }, at: new Date(departAt).toISOString(), timeKind: 'depart', straightKm: 10,
      modes: [{ kind: 'public_transport', title: 'Train', available: true, reason: null, journey: journey(departAt + 5 * minute, departAt + 35 * minute), lines: ['T1'], disruptions: [], basis: 'live', synthetic: false }],
      recommended: 'public_transport', fastest: 'public_transport', cheapest: 'public_transport', recommendation: '', disruptions: [], fuel: null, food: null, parking: { closest: null, cheapest: null, options: [], note: null }, notices: [], synthetic: false,
    });
    const asked: string[] = [];
    const bodies: Array<{ from: { name: string }; to: { name: string }; at?: string; timeKind?: string }> = [];
    const call: ApiCaller = async (_method, path, body) => {
      asked.push(path);
      if (path.startsWith('/places/search')) {
        const q = decodeURIComponent(path.split('q=')[1]!.split('&')[0]!);
        const data = /chatkazz/i.test(q) ? [{ name: 'Chatkazz Harris Park', address: '14 Station St E, Harris Park NSW', location: { lng: 151.009, lat: -33.823 }, kind: 'indian_restaurant', source: 'google' }] : /bondi/i.test(q) ? [{ name: 'Bondi Beach', address: 'NSW 2026', location: { lng: 151.2744, lat: -33.8915 }, kind: 'suburb' }] : [];
        return { status: 200, body: { data, meta: { notices: ['Powered by Google.'] } } };
      }
      const trip = body as (typeof bodies)[number];
      bodies.push(trip);
      return { status: 200, body: { data: briefing(trip.from.name, trip.to.name, trip.at ? Date.parse(trip.at) : NOW), meta: { notices: [] } } };
    };
    const answer = await run('I want to go to Chatkazz in Harris Park, then from there to Bondi', call, { near: { lng: 151.0, lat: -33.73 } });
    expect(answer.status).toBe('ANSWERED');
    expect(asked.filter((path) => path.startsWith('/places/search'))).toHaveLength(2);
    expect(bodies.map((body) => `${body.from.name}>${body.to.name}`)).toEqual(['Your location>Chatkazz Harris Park', 'Chatkazz Harris Park>Bondi Beach']);
    // The second leg leaves when the first arrives.
    expect(bodies[1]!.at).toBe(new Date(NOW + 35 * minute).toISOString());
    expect(answer.understood.place).toMatchObject({ name: 'Chatkazz Harris Park' });
    expect(answer.understood.stops).toEqual([{ name: 'Bondi Beach', location: { lng: 151.2744, lat: -33.8915 } }]);
    expect(answer.trips).toHaveLength(2);
    expect(answer.trip).toBe(answer.trips![0]);
    expect(answer.options.map((option) => option.id)).toEqual(['leg-1', 'leg-2']);
    expect(answer.speech).toContain("I've planned 2 legs.");
    expect(answer.speech).toContain('Then Bondi Beach by public transport');
    expect(answer.answer).toContain('$8.00');
  });

  it('answers an unknown place honestly', async () => {
    const answer = await run('parking in Bondi', fakeApi({}).call, { dataMode: 'demo' });
    expect(answer.status).toBe('UNKNOWN_PLACE');
    expect(answer.understood.placeSource).toBeNull();
    expect(answer.notices.join(' ')).not.toMatch(/demo home/);
  });
});
