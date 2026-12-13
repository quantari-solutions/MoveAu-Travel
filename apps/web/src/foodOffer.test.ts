import { describe, expect, it } from 'vitest';
import type { FoodPick } from './api';
import { foodToOffer, placeOfPick } from './foodOffer';

const pick = (id: string, liked: boolean, lng = 150.9): FoodPick =>
  ({ place: { id, providerId: id, name: id, location: { lng, lat: -33.7 }, cuisines: [], diets: {}, priceLevel: null, openingHours: null, takeaway: null, source: { synthetic: false } }, why: [], open: 'open', closesAt: null, distanceMetres: 100, passAt: null, liked }) as unknown as FoodPick;

describe('foodToOffer', () => {
  it('offers the first liked pick in the server order (first choice before second)', () => {
    expect(foodToOffer([pick('Pizza Place', false), pick('Indian Curry', true), pick('Thai Two', true)], [])?.place.name).toBe('Indian Curry');
  });
  it('moves on when the best one is already a stop, and offers nothing without a liked cuisine', () => {
    const curry = pick('Indian Curry', true);
    expect(foodToOffer([curry, pick('Thai Two', true, 151)], [placeOfPick(curry)])?.place.name).toBe('Thai Two');
    expect(foodToOffer([pick('Pizza Place', false)], [])).toBeNull();
    expect(foodToOffer([], [])).toBeNull();
  });
});
