import { describe, expect, it } from 'vitest';
import type { Place } from './api';
import { bestMatchFirst, rankPlaces, ratingLine, ratingWord, kindLabel, matchScore, mergePlaces, placeIcon, placeKind, placeLine, placesCredit, stationsFirst, stopMode } from './places';

describe('place words', () => {
  it('writes a place the way other apps do', () => {
    expect(placeLine({ name: 'Schofields', address: 'NSW 2762' })).toBe('Schofields, NSW 2762');
    expect(placeLine({ name: 'School Rd', address: 'Galston NSW 2159' })).toBe('School Rd, Galston NSW 2159');
    expect(placeLine({ name: 'Somewhere', address: '' })).toBe('Somewhere');
  });

  it('names kinds of place', () => {
    expect(kindLabel('suburb')).toBe('Suburb');
    expect(kindLabel('arts_centre')).toBe('Arts centre');
    expect(kindLabel('place_of_worship')).toBe('Place of worship');
    expect(kindLabel(null)).toBe('Place');
  });
});

describe('the Trips tab puts stations first', () => {
  it('ranks stations, then stops, then places, then suburbs, keeping each group in its order', () => {
    const kinds = ['suburb', 'street', 'stop', 'station', 'place', 'bus_stop', 'halt', 'suburb'];
    expect(stationsFirst(kinds.map((kind) => ({ kind }))).map((place) => place.kind)).toEqual(['station', 'halt', 'stop', 'bus_stop', 'street', 'place', 'suburb', 'suburb']);
  });
});

describe('a business named for the words typed comes first', () => {
  const place = (name: string, kind: string | null = null) => ({ name, address: 'NSW', location: { lng: 151, lat: -33.9 }, kind });
  it('ranks by name match, keeping the order within a band', () => {
    expect(matchScore(place('Koala Living'), 'koala living')).toBe(3);
    expect(matchScore(place('Koala Living Auburn'), 'koala living')).toBe(2);
    expect(matchScore(place('Kogarah'), 'koala living')).toBe(0);
    expect(bestMatchFirst([place('Kogarah', 'suburb'), place('Koala Living Auburn'), place('Koala Living')], 'koala living').map((p) => p.name)).toEqual(['Koala Living Auburn', 'Koala Living', 'Kogarah']);
    expect(bestMatchFirst([place('Kogarah'), place('Koala Living')], '').map((p) => p.name)).toEqual(['Kogarah', 'Koala Living']);
  });
  it('merges the instant suburbs with the server places, then puts the shop typed before a suburb that only sounds like it', () => {
    const merged = mergePlaces([place('Kogarah', 'suburb')], [place('Koala Living', 'furniture_store')], 12, null, 'koala living');
    expect(merged.map((p) => p.name)).toEqual(['Koala Living', 'Kogarah']);
    // With a position, the nearest branch first; a typed suburb matches the address.
    const casula = { ...place('Koala Living', 'furniture_store'), address: 'Casula NSW 2170', location: { lng: 150.9, lat: -33.95 } };
    const auburn = { ...place('Koala Living', 'furniture_store'), address: 'Auburn NSW 2144', location: { lng: 151.03, lat: -33.85 } };
    expect(mergePlaces([], [casula, auburn], 12, { lng: 151.0, lat: -33.815 }, 'koala living').map((p) => p.address)).toEqual(['Auburn NSW 2144', 'Casula NSW 2170']);
    expect(mergePlaces([], [casula, auburn], 12, { lng: 151.0, lat: -33.815 }, 'koala living casula').map((p) => p.address)).toEqual(['Casula NSW 2170', 'Auburn NSW 2144']);
  });
});

describe('stop icons', () => {
  it('gives a stop the icon of what stops there, as Transport for NSW says', () => {
    expect(placeIcon({ kind: 'station', modes: ['train', 'bus'] })).toBe('train');
    expect(placeIcon({ kind: 'station', modes: ['metro'] })).toBe('metro');
    expect(placeIcon({ kind: 'stop', modes: ['bus'] })).toBe('bus');
    expect(placeIcon({ kind: 'station', modes: ['ferry'] })).toBe('ferry');
    expect(placeIcon({ kind: 'station', modes: ['light_rail'] })).toBe('light_rail');
  });

  it('reads the kind, then the name, when no modes came with the place', () => {
    expect(stopMode({ kind: 'bus_stop' })).toBe('bus');
    expect(stopMode({ kind: 'ferry_terminal' })).toBe('ferry');
    expect(stopMode({ kind: 'tram_stop' })).toBe('light_rail');
    expect(stopMode({ kind: 'station', name: 'Circular Quay Wharf' })).toBe('ferry');
    expect(stopMode({ kind: 'station', name: 'Tallawong Metro' })).toBe('metro');
    expect(stopMode({ kind: 'station', name: 'Schofields Station' })).toBe('train');
    expect(stopMode({ kind: 'stop', name: 'School Rd at Galston Rd' })).toBe('bus');
  });

  it('keeps a pin for places that are not stops, and fuel, food and parking icons for those', () => {
    expect(stopMode({ kind: 'suburb' })).toBeNull();
    expect(placeIcon({ kind: 'suburb' })).toBe('pin');
    expect(placeIcon({ kind: null })).toBe('pin');
    expect(placeIcon({ kind: 'fuel' })).toBe('fuel');
    expect(placeIcon({ kind: 'cafe' })).toBe('food');
    expect(placeIcon({ kind: 'parking' })).toBe('parking');
  });

  it('says what kind of stop it is, and what else stops there', () => {
    expect(placeKind({ kind: 'station', modes: ['train', 'metro', 'bus'] })).toBe('Train station · also Metro, bus');
    expect(placeKind({ kind: 'stop', modes: ['bus'] })).toBe('Bus stop');
    expect(placeKind({ kind: 'ferry_terminal' })).toBe('Ferry wharf');
    expect(placeKind({ kind: 'suburb' })).toBe('Suburb');
  });
});

describe('places credit', () => {
  it('says Powered by Google whenever Google gave a place', () => {
    expect(placesCredit([{ source: 'google' }, {}])).toMatch(/^Places: Powered by Google/);
    expect(placesCredit([{}])).toBe('Places: Transport for NSW · © OpenStreetMap contributors');
    expect(placesCredit(null)).toBe('Places: Transport for NSW · © OpenStreetMap contributors');
  });
});

describe('ratingWord', () => {
  it('reads Google ratings as Excellent, Good or Moderate, and nothing without one', () => {
    expect(ratingWord({ rating: 4.9 })).toBe('Excellent');
    expect(ratingWord({ rating: 4.85 })).toBe('Excellent');
    expect(ratingWord({ rating: 4.8 })).toBe('Good');
    expect(ratingWord({ rating: 4.0 })).toBe('Good');
    expect(ratingWord({ rating: 3.9 })).toBe('Moderate');
    expect(ratingWord({})).toBeNull();
    expect(ratingWord({ rating: 0 })).toBeNull();
    expect(ratingLine({ rating: 4.9, ratings: 1204 })).toBe('Excellent · 4.9 ★ (1,204)');
    expect(ratingLine({ kind: 'cafe' } as { rating?: number })).toBe('');
  });
});

describe('rankPlaces', () => {
  const P = (name: string, kind: string | null, lng: number, extra: Partial<Place> = {}): Place => ({ name, address: 'NSW', location: { lng, lat: -33.8 }, kind, ...extra });
  const results = [
    P('Kogarah', 'suburb', 151.13),
    P('Koala Living Marsden Park', 'furniture_store', 150.84, { source: 'google' }),
    P('Koala Park Sanctuary', 'zoo', 151.0, { source: 'google' }),
    P('Koala Way', 'street', 150.85),
  ];
  it('drops the provider\'s loose guesses when anything matched, and keeps them when nothing did', () => {
    expect(rankPlaces(results, 'Koala', null, 'drive').map((p) => p.name)).toEqual(['Koala Living Marsden Park', 'Koala Park Sanctuary', 'Koala Way']);
    expect(rankPlaces([results[0]!], 'Koala', null, 'drive').map((p) => p.name)).toEqual(['Kogarah']);
    expect(rankPlaces(results, '', null, 'drive')).toBe(results);
  });
  it('keeps Google\'s answers for a misspelling, and reads an apostrophe the way people type it', () => {
    const typo = [P('Parramatta Park', 'park', 151.0, { source: 'google' }), P('Parramatta Rd', 'street', 151.1), P('Parraweena', 'suburb', 151.2)];
    expect(rankPlaces(typo, 'Parramata Park', null, 'drive').map((p) => p.name)).toEqual(['Parramatta Park']);
    expect(matchScore({ name: "McDonald's Parramatta", address: 'NSW' }, 'mcdonalds')).toBe(2);
    expect(matchScore({ name: 'McDonald\u2019s', address: 'NSW' }, "mcdonald's")).toBe(3);
  });
  it('puts the business typed first when driving, and the station first for public transport', () => {
    const mixed = [P('Epping', 'suburb', 151.08), P('Epping Hotel', 'bar', 151.08, { source: 'google' }), P('Epping Station', 'station', 151.08, { stopId: '1', modes: ['train'] })];
    expect(rankPlaces(mixed, 'Epping', null, 'drive').map((p) => p.name)).toEqual(['Epping Hotel', 'Epping Station', 'Epping']);
    expect(rankPlaces(mixed, 'Epping', null, 'transit').map((p) => p.name)).toEqual(['Epping Station', 'Epping', 'Epping Hotel']);
    // The whole name typed beats a name that only starts with it, whatever the kind.
    expect(rankPlaces(mixed, 'Epping Station', null, 'drive')[0]!.name).toBe('Epping Station');
  });
  it('orders the same kind nearest first when the position is known', () => {
    const near = { lng: 150.84, lat: -33.8 };
    expect(rankPlaces([results[2]!, results[1]!], 'Koala', near, 'drive')[0]!.name).toBe('Koala Living Marsden Park');
  });
});

describe('stations the server has named before show at once', () => {
  const station: Place = { name: 'Schofields Station', address: 'Schofields, NSW 2762', location: { lng: 150.87, lat: -33.7 }, kind: 'station', stopId: '276210', modes: ['train'] };
  const shop: Place = { name: 'Schofields Village', address: 'NSW', location: { lng: 150.87, lat: -33.7 }, kind: 'place' };

  it('remembers stations and stops only, and finds them however the name is typed', async () => {
    const { forgetStops, knownStopsMatching, rememberStops } = await import('./places');
    forgetStops();
    rememberStops([station, shop]);
    expect(knownStopsMatching('sch', null).map((place) => place.name)).toEqual(['Schofields Station']);
    expect(knownStopsMatching('Schofield station', null).map((place) => place.name)).toEqual(['Schofields Station']);
    expect(knownStopsMatching('schofields stn', null).map((place) => place.name)).toEqual(['Schofields Station']);
    expect(knownStopsMatching('parramatta', null)).toEqual([]);
    // Told of again, a station is kept once.
    rememberStops([station]);
    expect(knownStopsMatching('schofields', null)).toHaveLength(1);
    forgetStops();
  });

  it('shows "Schofield station" as the station, never the suburb alone', async () => {
    const { forgetStops, instantPlaces, rankPlaces, rememberStops } = await import('./places');
    forgetStops();
    rememberStops([station]);
    const shown = rankPlaces(instantPlaces('Schofield station', { lng: 150.9, lat: -33.7 }), 'Schofield station', null, 'transit');
    expect(shown.map((place) => place.name)).toEqual(['Schofields Station']);
    const typing = rankPlaces(instantPlaces('schofield', { lng: 150.9, lat: -33.7 }), 'schofield', null, 'transit');
    expect(typing[0]!.name).toBe('Schofields Station');
    expect(typing.map((place) => place.kind)).toContain('suburb');
    forgetStops();
  });
});

describe('the one place a spoken request acts on', () => {
  const at = (name: string, kind: string, address = 'NSW'): Place => ({ name, address, location: { lng: 151, lat: -33.8 }, kind });
  const found = [at('Pizza Hut', 'restaurant', '12 Parramatta Road'), at('Parramatta Park', 'park'), at('Parramatta Station', 'station'), at('Parramatta', 'suburb', 'NSW 2150')];
  it('drives to the place named exactly, and rides to the station', async () => {
    const { bestPlace } = await import('./places');
    expect(bestPlace(found, 'parramatta', null, 'drive')!.name).toBe('Parramatta');
    expect(bestPlace(found, 'parramatta', null, 'transit')!.name).toBe('Parramatta Station');
    expect(bestPlace(found, 'parramatta park', null, 'drive')!.name).toBe('Parramatta Park');
    expect(bestPlace([], 'parramatta', null, 'drive')).toBeNull();
  });
});

describe('typing a station the app has not been told of yet', () => {
  it('still offers the suburb it is in, with or without the last letter', async () => {
    const { forgetStops, instantPlaces } = await import('./places');
    forgetStops();
    const near = { lng: 150.9, lat: -33.7 };
    expect(instantPlaces('Schofield station', near).map((place) => place.name)).toContain('Schofields');
    expect(instantPlaces('schofields train station', near).map((place) => place.name)).toContain('Schofields');
    expect(instantPlaces('station', near)).toBeDefined();
  });
});
