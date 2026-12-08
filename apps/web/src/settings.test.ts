import { describe, expect, it } from 'vitest';
import { foodToSend, NO_FOOD_PREFERENCES } from './settings';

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
