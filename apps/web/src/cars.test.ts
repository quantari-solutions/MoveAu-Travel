import { describe, expect, it } from 'vitest';
import { CARS, CAR_MAKES, suggestCars } from './cars';

describe('car picker', () => {
  it('knows the makes sold in Australia, new and old', () => {
    const makes = CAR_MAKES.map(([make]) => make);
    for (const make of ['Toyota', 'Mazda', 'Kia', 'BYD', 'Jaecoo', 'Chery', 'GWM', 'MG', 'Tesla', 'Zeekr']) expect(makes).toContain(make);
    expect(CARS.length).toBeGreaterThan(400);
    expect(new Set(CARS).size).toBe(CARS.length);
  });
  it('lists every model once the make is typed', () => {
    expect(suggestCars('jaecoo', 20)).toEqual(['Jaecoo J5', 'Jaecoo J7', 'Jaecoo J7 SHS', 'Jaecoo J8']);
    expect(suggestCars('jaec')).toEqual(['Jaecoo J5', 'Jaecoo J7', 'Jaecoo J7 SHS', 'Jaecoo J8']);
  });
  it('finds a model without its make, and narrows with both', () => {
    expect(suggestCars('corolla')[0]).toBe('Toyota Corolla');
    expect(suggestCars('mazda cx-5')).toEqual(['Mazda CX-5']);
    expect(suggestCars('cx5')).toEqual([]);
    expect(suggestCars('model y')[0]).toBe('Tesla Model Y');
  });
  it('gives nothing for nothing', () => {
    expect(suggestCars('')).toEqual([]);
    expect(suggestCars('   ')).toEqual([]);
  });
});
