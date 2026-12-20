import { describe, expect, it } from 'vitest';
import type { ParkingZone } from './api';
import { bestLevel, headFor, levelLabels, levelStack, levelTone, styleFont } from './parkingLevels';

const zone = (id: string, available: number | null, capacity = 100): ParkingZone => ({ id, name: `Level ${id}`, available, capacity } as ParkingZone);
const at = { lng: 150.9244, lat: -33.6913 };

describe('which level to head for', () => {
  it('is the level with the most free spaces', () => {
    const zones = [zone('1', 3), zone('2', 62), zone('3', 20)];
    expect(bestLevel(zones)?.id).toBe('2');
    expect(headFor(zones, false)).toBe('Head for Level 2: 62 free, the most of any level.');
    expect(headFor(zones, true)).toBe('Head for Level 2: ~62 free, the most of any level.');
  });

  it('says so when every level is full, and nothing when the counts are unknown or there is only one level', () => {
    expect(headFor([zone('1', 0), zone('2', 0)], false)).toBe('Every level is reported full right now.');
    expect(headFor([zone('1', null), zone('2', null)], false)).toBeNull();
    expect(headFor([zone('1', 40)], false)).toBeNull();
    expect(headFor(undefined, false)).toBeNull();
  });

  it('does not claim one level is best when two tie', () => {
    expect(headFor([zone('1', 40), zone('2', 40)], false)).toBe('Head for Level 1: 40 free.');
  });

  it('colours a level by how full it is', () => {
    expect(levelTone(zone('1', 60))).toBe('good');
    expect(levelTone(zone('1', 10))).toBe('warn');
    expect(levelTone(zone('1', 2))).toBe('bad');
    expect(levelTone(zone('1', null))).toBe('neutral');
  });

  it('stacks one slab per level, each above the last, and labels them beside the stack', () => {
    const zones = [zone('1', 3), zone('2', 62)];
    const stack = levelStack(at, zones, false);
    expect(stack.features).toHaveLength(2);
    expect(stack.features[0]!.properties!.base).toBe(0);
    expect(stack.features[1]!.properties!.base).toBeGreaterThan(stack.features[0]!.properties!.top);
    expect(stack.features[1]!.properties!.best).toBe(true);
    expect(stack.features[0]!.properties!.label).toBe('Level 1: 3 free');
    const labels = levelLabels(at, zones, true);
    expect(labels.features.map((feature) => feature.properties!.label)).toEqual(['Level 1: ~3 free', 'Level 2: ~62 free']);
    expect(labels.features[0]!.geometry.coordinates[0]).toBeGreaterThan(at.lng); // east of the pin
  });

  it('takes the label font from the basemap, and uses none when the basemap has no text', () => {
    expect(styleFont([{ type: 'fill' }, { type: 'symbol', layout: { 'text-font': ['Noto Sans Regular'] } }])).toEqual(['Noto Sans Regular']);
    expect(styleFont([{ type: 'fill' }])).toBeNull();
  });
});
