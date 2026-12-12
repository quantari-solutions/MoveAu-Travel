import { describe, expect, it } from 'vitest';
import { loadSuburbs, parseSuburbs, SuburbIndex } from '../src/suburbs';

const index = new SuburbIndex(
  parseSuburbs(['postcode,suburb,state,lat,lng', '2762,Schofields,NSW,-33.7006,150.8801', '2155,Rouse Hill,NSW,-33.6841,150.9124', '3000,Melbourne,VIC,-37.8142,144.9632', '2000,Sydney,NSW,-33.86,151.2566', '4350,Mount Lofty,QLD,-27.54,151.97', '5000,Scholz Park,SA,-34.9,138.6', '2560,Campbelltown,NSW,-34.07,150.82', '5074,Campbelltown,SA,-34.88,138.66'].join('\n')),
);

describe('suburb search', () => {
  it('finds suburbs by the start of the name, NSW first without a position', () => {
    expect(index.search('sch', null).map((place) => `${place.name}, ${place.address}`)).toEqual(['Schofields, NSW 2762', 'Scholz Park, SA 5000']);
    expect(index.search('campbell', null).map((place) => place.address)).toEqual(['NSW 2560', 'SA 5074']);
  });

  it('puts the nearest first when the traveller\'s position is known', () => {
    expect(index.search('campbell', { lng: 138.6, lat: -34.9 }).map((place) => place.address)).toEqual(['SA 5074', 'NSW 2560']);
  });

  it('matches a later word, a state, a postcode and a postcode prefix', () => {
    expect(index.search('hill', null).map((place) => place.name)).toEqual(['Rouse Hill']);
    expect(index.search('lofty', null).map((place) => place.name)).toEqual(['Mount Lofty']);
    expect(index.search('campbelltown sa', null).map((place) => place.address)).toEqual(['SA 5074']);
    expect(index.search('schofields 27', null)).toHaveLength(1);
    expect(index.search('schofields 28', null)).toHaveLength(0);
    expect(index.search('2762', null).map((place) => place.name)).toEqual(['Schofields']);
    expect(index.search('30', null).map((place) => place.name)).toEqual(['Melbourne']);
    expect(index.search('', null)).toEqual([]);
  });

  it('looks a suburb up by name for its postcode, nearest when the name is shared', () => {
    expect(index.find('schofields')?.postcode).toBe('2762');
    expect(index.find('Campbelltown', 'SA')?.postcode).toBe('5074');
    expect(index.find('Campbelltown', '', { lng: 138.7, lat: -34.9 })?.postcode).toBe('5074');
    expect(index.find('Nowhere')).toBeNull();
  });

  it('loads the whole table from the repository', async () => {
    const all = await loadSuburbs();
    expect(all.size).toBeGreaterThan(17_000);
    expect(all.find('Schofields', 'NSW')?.postcode).toBe('2762');
    expect(all.find('Galston', 'NSW')?.postcode).toBe('2159');
    expect(all.search('scho', { lng: 151.2, lat: -33.87 })[0]).toMatchObject({ name: 'Schofields', address: 'NSW 2762' });
    expect(all.suburbs.every((suburb) => /^\d{4}$/.test(suburb.postcode))).toBe(true);
  });
});
