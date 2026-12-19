import { describe, expect, it } from 'vitest';
import { suburbCount, suburbsMatching } from './suburbs';
import { farWords, isFar, mergePlaces } from './places';

describe('suburbs carried in the app', () => {
  it('carries every Australian suburb and finds Schofields from four letters, nearest first', () => {
    expect(suburbCount()).toBeGreaterThan(17_900);
    const near = { lng: 150.88, lat: -33.7 }; // Rouse Hill
    const found = suburbsMatching('Schof', near);
    expect(found[0]).toEqual({ name: 'Schofields', address: 'NSW 2762', location: { lng: 150.8801, lat: -33.7006 }, kind: 'suburb' });
    expect(suburbsMatching('2762', null)[0]?.name).toBe('Schofields');
    // Wynyard is a station, not a suburb: the only suburb of that name is in Tasmania, and the station comes from the server.
    expect(suburbsMatching('wynyard', { lng: 151.2, lat: -33.87 })[0]?.address).toBe('TAS 7325');
    expect(suburbsMatching('zzzz', null)).toEqual([]);
  });
});

describe('merging instant suburbs with the server', () => {
  it('keeps the instant suburb once and adds the server’s stations and streets after it', () => {
    const instant = [{ name: 'Schofields', address: 'NSW 2762', location: { lng: 150.8801, lat: -33.7006 }, kind: 'suburb' }];
    const server = [
      { name: 'Schofields', address: 'NSW 2762', location: { lng: 150.8801, lat: -33.7006 }, kind: 'suburb' },
      { name: 'Schofields Station', address: 'Schofields NSW 2762', location: { lng: 150.8697, lat: -33.6966 }, kind: 'station' },
      { name: 'Schofields Road', address: 'Rouse Hill NSW 2155', location: { lng: 150.9, lat: -33.69 }, kind: 'street' },
    ];
    expect(mergePlaces(instant, server).map((place) => place.name)).toEqual(['Schofields', 'Schofields Station', 'Schofields Road']);
  });

  it('puts the server’s nearby station before a far-away suburb of the same name, and says how far it is', () => {
    const sydney = { lng: 151.2, lat: -33.87 };
    const instant = suburbsMatching('wynyard', sydney); // only Wynyard, TAS
    const station = { name: 'Wynyard Station', address: 'Sydney NSW 2000', location: { lng: 151.2058, lat: -33.8658 }, kind: 'station' };
    const merged = mergePlaces(instant, [station], 8, sydney);
    expect(merged.map((place) => place.name)).toEqual(['Wynyard Station', 'Wynyard']);
    expect(isFar(instant[0]!, sydney)).toBe(true);
    expect(isFar(station, sydney)).toBe(false);
    expect(farWords(instant[0]!, sydney)).toMatch(/^about \d{3},?\d* km away$/);
    expect(farWords(station, sydney)).toBeNull();
    // Without a position nothing is "far", and a nearby suburb stays first.
    expect(mergePlaces(instant, [station]).map((place) => place.name)).toEqual(['Wynyard', 'Wynyard Station']);
    const near = suburbsMatching('Schof', { lng: 150.88, lat: -33.7 });
    expect(mergePlaces(near, [station], 8, { lng: 150.88, lat: -33.7 })[0]?.name).toBe('Schofields');
  });
});

describe('a suburb listed under a post-box postcode as well', () => {
  it('shows once, under its street postcode', async () => {
    const { dedupeSuburbs, isPostOfficeBoxPostcode, suburbsMatching } = await import('./suburbs');
    expect(isPostOfficeBoxPostcode('1485')).toBe(true);
    expect(isPostOfficeBoxPostcode('2217')).toBe(false);
    const loc = { lat: -33.9744, lng: 151.1403 };
    expect(dedupeSuburbs([{ name: 'Kogarah', state: 'NSW', postcode: '1485', location: loc }, { name: 'Kogarah', state: 'NSW', postcode: '2217', location: loc }])).toEqual([{ name: 'Kogarah', state: 'NSW', postcode: '2217', location: loc }]);
    const kogarah = suburbsMatching('kogarah', null, 5).filter((place) => place.name === 'Kogarah');
    expect(kogarah).toHaveLength(1);
    expect(kogarah[0]!.address).toBe('NSW 2217');
  });
});
