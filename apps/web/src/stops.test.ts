import { describe, expect, it } from 'vitest';
import type { Place } from './api';
import { alongQuery, bestStopAlong, dragTarget, insertByRoute, movePoint, moveStop, pointAlong, stopLetter, stopsReached } from './stops';

const place = (name: string, lng: number, lat: number): Place => ({ name, address: '', location: { lng, lat }, kind: 'restaurant' });
// A road heading east for about 9 km.
const LINE: Array<[number, number]> = [[150.9, -33.7], [150.93, -33.7], [150.96, -33.7], [151.0, -33.7]];

describe('stops', () => {
  it('letters stops A, B, C and moves them up and down', () => {
    expect([0, 1, 2].map(stopLetter)).toEqual(['A', 'B', 'C']);
    expect(moveStop(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveStop(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(moveStop(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
  });

  it('moves any point of the trip, the destination included', () => {
    // One stop and the destination swapped: the stop becomes the destination.
    expect(movePoint(['stop', 'destination'], 0, 1)).toEqual(['destination', 'stop']);
    expect(movePoint(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(movePoint(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    const same = ['a', 'b'];
    expect(movePoint(same, 0, 0)).toBe(same);
    expect(movePoint(same, 0, 5)).toBe(same);
  });

  it('finds the row a dragged row is over, and never leaves the list', () => {
    expect(dragTarget(0, 10, 46, 3)).toBe(0);
    expect(dragTarget(0, 30, 46, 3)).toBe(1);
    expect(dragTarget(0, 500, 46, 3)).toBe(2);
    expect(dragTarget(2, -70, 46, 3)).toBe(0);
    expect(dragTarget(1, -500, 46, 3)).toBe(0);
    expect(dragTarget(1, 40, 0, 3)).toBe(1);
  });

  it('picks the place ahead that is closest to the road, not one already passed or far away', () => {
    const passed = place('Behind', 150.905, -33.7);
    const near = place('Right on the road', 150.97, -33.7005);
    const sooner = place('Sooner but 3 km off', 150.94, -33.727);
    const far = place('Too far', 150.95, -33.8);
    const best = bestStopAlong([passed, sooner, far, near], LINE, 2_000);
    expect(best?.place.name).toBe('Right on the road');
    expect(bestStopAlong([passed, far], LINE, 2_000)).toBeNull();
  });

  it('puts a new stop where the route reaches it', () => {
    const a = place('A', 150.92, -33.7);
    const c = place('C', 150.99, -33.7);
    const b = place('B', 150.95, -33.7);
    expect(insertByRoute([a, c], b, LINE).map((stop) => stop.name)).toEqual(['A', 'B', 'C']);
    expect(insertByRoute([a, b], c, LINE).map((stop) => stop.name)).toEqual(['A', 'B', 'C']);
  });

  it('finds the point some way along the route', () => {
    expect(pointAlong(LINE, 0)).toEqual({ lng: 150.9, lat: -33.7 });
    expect(pointAlong(LINE, 1e9)).toEqual({ lng: 151.0, lat: -33.7 });
  });

  it('counts the stops already reached from the legs', () => {
    const legs = [{ endMetres: 3_000 }, { endMetres: 6_000 }, { endMetres: 9_000 }];
    expect(stopsReached(legs, 1_000)).toBe(0);
    expect(stopsReached(legs, 2_980)).toBe(1);
    expect(stopsReached(legs, 8_999)).toBe(2);
    expect(stopsReached(undefined, 5_000)).toBe(0);
  });

  it('hears what to find along the way', () => {
    expect(alongQuery('On the way find me an Indian restaurant')).toBe('indian restaurant');
    expect(alongQuery('find me an Indian restaurant on the way')).toBe('indian restaurant');
    expect(alongQuery('Find an Indian restaurant')).toBe('indian restaurant');
    expect(alongQuery('I need petrol on the way')).toBe('petrol station');
    expect(alongQuery('add a stop at Woolworths')).toBe('woolworths');
    expect(alongQuery('stop at a McDonalds on the way please')).toBe('mcdonalds');
    expect(alongQuery('find the nearest coffee')).toBe('coffee');
    expect(alongQuery('find me toilets on the route')).toBe('public toilet');
    // Not a request for something along the way.
    expect(alongQuery('take me to Chatswood')).toBeNull();
    expect(alongQuery('Find somewhere for coffee')).toBeNull();
    expect(alongQuery('On the way find somewhere for coffee')).toBe('coffee');
    expect(alongQuery('how long to go')).toBeNull();
    expect(alongQuery('find my car')).toBeNull();
  });
});
