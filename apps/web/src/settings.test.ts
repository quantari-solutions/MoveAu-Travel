import { describe, expect, it } from 'vitest';
import { foodProfileText, foodToSend, NO_FOOD_PREFERENCES, opalCardToSend } from './settings';

describe('food preferences sent with a trip', () => {
  it('sends nothing when nothing is set', () => {
    expect(foodToSend({ food: NO_FOOD_PREFERENCES, favouriteCuisine: null })).toBeNull();
  });

  it('puts the first choice ahead of the other liked cuisines, once', () => {
    const food = { ...NO_FOOD_PREFERENCES, likes: ['thai', 'indian', 'italian'] as const };
    expect(foodToSend({ food: { ...food, likes: [...food.likes] }, favouriteCuisine: 'indian' })?.likes).toEqual(['indian', 'thai', 'italian']);
    expect(foodToSend({ food: NO_FOOD_PREFERENCES, favouriteCuisine: 'indian' })).toEqual({ ...NO_FOOD_PREFERENCES, likes: ['indian'] });
  });

  it('keeps the other likes in the order they were picked without a first choice', () => {
    expect(foodToSend({ food: { ...NO_FOOD_PREFERENCES, likes: ['thai', 'japanese'] }, favouriteCuisine: null })?.likes).toEqual(['thai', 'japanese']);
  });

  it('never sends a first choice that is also avoided', () => {
    expect(foodToSend({ food: { ...NO_FOOD_PREFERENCES, avoid: ['indian'] }, favouriteCuisine: 'indian' })).toEqual({ ...NO_FOOD_PREFERENCES, avoid: ['indian'] });
  });
});

describe('the Opal card sent with a trip', () => {
  it('sends Child/Youth and Concession, and nothing for Adult or an unknown value', () => {
    expect(opalCardToSend({ opalCard: 'child' })).toEqual({ opalCard: 'child' });
    expect(opalCardToSend({ opalCard: 'concession' })).toEqual({ opalCard: 'concession' });
    expect(opalCardToSend({ opalCard: 'adult' })).toEqual({});
    // A value saved by a later version that this one doesn't know.
    expect(opalCardToSend({ opalCard: 'senior' as never })).toEqual({});
  });
});

describe('the food profile in words, for the Nearby card', () => {
  const labels = { cuisine: { indian: 'Indian', italian: 'Italian', pizza: 'Pizza', thai: 'Thai' }, diet: { vegetarian: 'Vegetarian' } };
  it('names the first choice, the other likes, avoids, diets and budget', () => {
    expect(foodProfileText({ favouriteCuisine: 'indian', food: { diets: ['vegetarian'], likes: ['italian', 'pizza'], avoid: ['thai'], maxPriceLevel: 2 } }, labels)).toBe('Indian first, then Italian and Pizza · not Thai · vegetarian · up to $$');
    expect(foodProfileText({ favouriteCuisine: null, food: { diets: [], likes: ['italian'], avoid: [], maxPriceLevel: null } }, labels)).toBe('Italian');
  });
  it('is null when nothing is set', () => {
    expect(foodProfileText({ favouriteCuisine: null, food: NO_FOOD_PREFERENCES }, labels)).toBeNull();
  });
});
