import { describe, expect, it } from 'vitest';
import { kindLabel, placeLine, stationsFirst } from './places';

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
