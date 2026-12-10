import { describe, expect, it } from 'vitest';
import { eateriesFromGoogle, GooglePlaces, GooglePlacesError, kindWords } from '../src/google-places';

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
    expect(places.usage()).toEqual({ month: '2026-12', searches: 2, limit: 2 });
    await expect(places.search('again', null)).rejects.toMatchObject({ code: 'MonthlyCapReached' } satisfies Partial<GooglePlacesError>);
    expect(calls).toHaveLength(2);
  });
});
