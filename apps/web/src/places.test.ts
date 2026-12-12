import { describe, expect, it } from 'vitest';
import { bestMatchFirst, kindLabel, matchScore, mergePlaces, placeIcon, placeKind, placeLine, placesCredit, stationsFirst, stopMode } from './places';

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
