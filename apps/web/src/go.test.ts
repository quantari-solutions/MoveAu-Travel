import { describe, expect, it } from 'vitest';
import { spokenTrip } from './go';

describe('a spoken destination', () => {
  it('finds the place and how to go', () => {
    expect(spokenTrip('Take me to Burwood station by train')).toEqual({ query: 'Burwood station', travel: 'transit' });
    expect(spokenTrip("I want to go to Honest Restaurant Bella Vista")).toEqual({ query: 'Honest Restaurant Bella Vista', travel: null });
    expect(spokenTrip('Drive to Parramatta please')).toEqual({ query: 'Parramatta', travel: 'drive' });
    expect(spokenTrip('Chatswood')).toEqual({ query: 'Chatswood', travel: null });
    expect(spokenTrip('navigate to Castle Hill by public transport.')).toEqual({ query: 'Castle Hill', travel: 'transit' });
  });
});
