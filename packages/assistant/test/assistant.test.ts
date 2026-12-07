import { describe, expect, it } from 'vitest';
import {
  findPlace,
  parseRequest,
  parseTime,
  placePhrase,
  resolveLocalTime,
  runAssistant,
  toSpeech,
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

  it('answers an unknown place honestly', async () => {
    const answer = await run('parking in Bondi', fakeApi({}).call, { dataMode: 'demo' });
    expect(answer.status).toBe('UNKNOWN_PLACE');
    expect(answer.understood.placeSource).toBeNull();
    expect(answer.notices.join(' ')).not.toMatch(/demo home/);
  });
});
