import { describe, expect, it } from 'vitest';
import { cleanKey, eateriesFromGoogle, googleErrorReason, GooglePlaces, GooglePlacesError, hoursFromGoogle, kindWords, placesFromGoogle } from '../src/google-places';

const ANSWER = {
  places: [
    { id: 'ChIJ1', displayName: { text: 'Chatkazz' }, formattedAddress: '14/20 Station St E, Harris Park NSW 2150, Australia', location: { latitude: -33.8233, longitude: 151.0092 }, primaryType: 'indian_restaurant', types: ['indian_restaurant', 'restaurant', 'food'] },
    { id: 'ChIJ2', displayName: { text: 'Chatkazz Bella Vista' }, formattedAddress: 'Lexington Dr, Bella Vista NSW 2153, Australia', location: { latitude: -33.7327, longitude: 150.9519 }, primaryType: 'indian_restaurant', types: ['indian_restaurant', 'restaurant'] },
    // A shop, not a place to eat.
    { id: 'ChIJ3', displayName: { text: 'Chatkazz Grocer' }, formattedAddress: 'Harris Park NSW 2150, Australia', location: { latitude: -33.82, longitude: 151.0 }, primaryType: 'grocery_store', types: ['grocery_store', 'store'] },
    // Not in Australia.
    { id: 'ChIJ4', displayName: { text: 'Chatkazz' }, formattedAddress: 'Auckland 1010, New Zealand', location: { latitude: -36.8, longitude: 174.7 }, primaryType: 'restaurant', types: ['restaurant'] },
    { id: 'ChIJ5', displayName: { text: '' }, location: { latitude: -33.8, longitude: 151.0 }, types: ['restaurant'] },
  ],
};

describe('Google Places restaurant search', () => {
  it('keeps places to eat in Australia, without the country, with Google ids to save by', () => {
    expect(eateriesFromGoogle(ANSWER)).toEqual([
      { id: 'g:ChIJ1', name: 'Chatkazz', address: '14/20 Station St E, Harris Park NSW 2150', location: { lng: 151.0092, lat: -33.8233 }, kind: 'indian_restaurant' },
      { id: 'g:ChIJ2', name: 'Chatkazz Bella Vista', address: 'Lexington Dr, Bella Vista NSW 2153', location: { lng: 150.9519, lat: -33.7327 }, kind: 'indian_restaurant' },
    ]);
    expect(kindWords('indian_restaurant')).toBe('Indian restaurant');
    expect(kindWords(null)).toBe('Restaurant');
  });

  it('asks Text Search for Australia with the Pro fields only, biased to the position, and stops at the monthly cap', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init! });
      return Response.json(ANSWER);
    }) as typeof fetch;
    const places = new GooglePlaces({ apiKey: 'test-key', monthlySearches: 2, fetch: fetchImpl, now: () => Date.parse('2026-12-10T08:00:00Z') });
    const found = await places.search('chatkazz', { lng: 150.92, lat: -33.69 });
    expect(found).toHaveLength(2);
    expect(calls[0]!.url).toBe('https://places.googleapis.com/v1/places:searchText');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers['X-Goog-Api-Key']).toBe('test-key');
    expect(headers['X-Goog-FieldMask']).toBe('places.id,places.displayName,places.formattedAddress,places.location,places.primaryType,places.types');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ textQuery: 'chatkazz', regionCode: 'AU', languageCode: 'en-AU', pageSize: 12, locationBias: { circle: { center: { latitude: -33.69, longitude: 150.92 }, radius: 50_000 } } });
    await places.search('honest', null);
    expect(JSON.parse(calls[1]!.init.body as string)).not.toHaveProperty('locationBias');
    expect(places.usage()).toEqual({ month: '2026-12', searches: 2, limit: 2, ratingSearches: 0, ratingLimit: 0 });
    await expect(places.search('again', null)).rejects.toMatchObject({ code: 'MonthlyCapReached' } satisfies Partial<GooglePlacesError>);
    expect(calls).toHaveLength(2);
  });
});

describe('ratings', () => {
  it('asks for ratings while the rating allowance lasts, then carries on without them', async () => {
    const calls: Array<{ init: RequestInit }> = [];
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls.push({ init: init! });
      return Response.json({ places: [{ ...ANSWER.places[0]!, rating: 4.9, userRatingCount: 1204 }, { ...ANSWER.places[1]!, rating: 4.2 }] });
    }) as typeof fetch;
    const places = new GooglePlaces({ apiKey: 'k', monthlySearches: 5, monthlyRatingSearches: 1, fetch: fetchImpl, now: () => Date.parse('2026-12-12T08:00:00Z') });
    const first = await places.search('chatkazz', null);
    expect((calls[0]!.init.headers as Record<string, string>)['X-Goog-FieldMask']).toContain(',places.rating,places.userRatingCount');
    expect(first[0]).toMatchObject({ name: 'Chatkazz', rating: 4.9, ratings: 1204 });
    expect(first[1]).toMatchObject({ rating: 4.2, ratings: 0 });
    await places.places('chatkazz', null);
    expect((calls[1]!.init.headers as Record<string, string>)['X-Goog-FieldMask']).not.toContain('rating');
    expect(places.usage()).toEqual({ month: '2026-12', searches: 2, limit: 5, ratingSearches: 1, ratingLimit: 1 });
  });

  it('never invents a rating', () => {
    expect(placesFromGoogle({ places: [{ id: 'x', displayName: { text: 'Shop' }, formattedAddress: 'Epping NSW', location: { latitude: -33.7, longitude: 151.0 } }] })[0]).not.toHaveProperty('rating');
  });
});

describe('Google Places for every kind of place', () => {
  it('keeps every Australian business, shop and landmark, the name not repeated in the address', () => {
    const answer = {
      places: [
        { id: 'ChIJa', displayName: { text: 'Koala Living' }, formattedAddress: 'Koala Living, Camden Valley Way, Casula NSW 2170, Australia', location: { latitude: -33.95, longitude: 150.9 }, primaryType: 'furniture_store', types: ['furniture_store', 'store'] },
        { id: 'ChIJb', displayName: { text: 'Koala Living Auburn' }, formattedAddress: '300 Parramatta Rd, Auburn NSW 2144, Australia', location: { latitude: -33.85, longitude: 151.03 }, primaryType: 'furniture_store', types: ['furniture_store'] },
        { id: 'ChIJc', displayName: { text: 'Koala Living' }, formattedAddress: 'Auckland 1010, New Zealand', location: { latitude: -36.8, longitude: 174.7 }, primaryType: 'furniture_store' },
      ],
    };
    expect(placesFromGoogle(answer)).toEqual([
      { name: 'Koala Living', address: 'Camden Valley Way, Casula NSW 2170', location: { lng: 150.9, lat: -33.95 }, kind: 'furniture_store', source: 'google', googleId: 'ChIJa' },
      { name: 'Koala Living Auburn', address: '300 Parramatta Rd, Auburn NSW 2144', location: { lng: 151.03, lat: -33.85 }, kind: 'furniture_store', source: 'google', googleId: 'ChIJb' },
    ]);
  });

  it('asks the same Text Search question for places as for restaurants, counted against the same monthly cap', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return Response.json(ANSWER);
    }) as typeof fetch;
    const google = new GooglePlaces({ apiKey: 'test-key', monthlySearches: 1, fetch: fetchImpl, now: () => Date.parse('2026-12-10T08:00:00Z') });
    const found = await google.places('chatkazz', null);
    expect(found.map((place) => place.name)).toEqual(['Chatkazz', 'Chatkazz Bella Vista', 'Chatkazz Grocer']);
    await expect(google.places('chatkazz', null)).rejects.toBeInstanceOf(GooglePlacesError);
    expect(calls).toHaveLength(1);
  });
});

describe('when Google refuses', () => {
  it('logs why, without the words typed or the key', () => {
    const body = JSON.stringify({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key. koala living AIzaSyA1234567890abcdef', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }] } });
    expect(googleErrorReason(body, 'koala living')).toEqual({ googleStatus: 'INVALID_ARGUMENT', reason: 'API_KEY_INVALID', message: 'API key not valid. Please pass a valid API key. … [key]' });
    expect(googleErrorReason('not json', 'x')).toEqual({});
  });

  it('cleans a key pasted with quotes or spaces', () => {
    expect(cleanKey('  "AIzaABC"  ')).toBe('AIzaABC');
    expect(cleanKey('key=AIzaABC')).toBe('AIzaABC');
    expect(cleanKey('AIzaABC')).toBe('AIzaABC');
  });
});

describe('opening hours from Google', () => {
  it('reads open now, the next close and open, and closed for good; unknown stays unknown', () => {
    expect(hoursFromGoogle({ businessStatus: 'OPERATIONAL', currentOpeningHours: { openNow: true, nextCloseTime: '2026-12-16T11:30:00Z', weekdayDescriptions: ['Monday: 11:00 AM – 10:30 PM'] } })).toEqual({ openNow: true, nextCloseAt: Date.parse('2026-12-16T11:30:00Z'), nextOpenAt: null, businessStatus: 'OPERATIONAL', week: ['Monday: 11:00 AM – 10:30 PM'] });
    expect(hoursFromGoogle({})).toEqual({ openNow: null, nextCloseAt: null, nextOpenAt: null, businessStatus: null, week: [] });
  });

  it('asks Place Details for hours only, by id, once per half hour, within the monthly cap', async () => {
    const seen: Array<{ url: string; mask: string | null }> = [];
    let now = Date.parse('2026-12-16T12:00:00Z');
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      seen.push({ url, mask: new Headers(init?.headers).get('X-Goog-FieldMask') });
      return Response.json({ businessStatus: 'OPERATIONAL', currentOpeningHours: { openNow: false, nextOpenTime: '2026-12-17T00:00:00Z' } });
    }) as typeof fetch;
    const google = new GooglePlaces({ apiKey: 'k', monthlySearches: 5, monthlyHoursLookups: 2, fetch: fetchImpl, now: () => now });
    expect((await google.hours('ChIJ2')).openNow).toBe(false);
    await google.hours('ChIJ2');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('https://places.googleapis.com/v1/places/ChIJ2');
    expect(seen[0]!.mask).toBe('businessStatus,currentOpeningHours,regularOpeningHours');
    await google.hours('ChIJ1');
    now += 31 * 60_000;
    await expect(google.hours('ChIJ2')).rejects.toMatchObject({ code: 'MonthlyCapReached' });
  });

  it('keeps Google\'s id on places, so the app can ask for hours', () => {
    expect(placesFromGoogle(ANSWER).find((place) => place.name === 'Chatkazz Bella Vista')?.googleId).toBe('ChIJ2');
  });
});
