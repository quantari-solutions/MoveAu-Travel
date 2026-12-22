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

  it('keeps every word of the place, and reads "drive" only as the way to go', () => {
    expect(spokenTrip('take me to 12 Aerodrome Drive')).toEqual({ query: '12 Aerodrome Drive', travel: null });
    expect(spokenTrip('take me to Olympic Drive Lidcombe by train')).toEqual({ query: 'Olympic Drive Lidcombe', travel: 'transit' });
    expect(spokenTrip('drive me to Olympic Drive Lidcombe')).toEqual({ query: 'Olympic Drive Lidcombe', travel: 'drive' });
    expect(spokenTrip('12 Aerodrome Drive')).toEqual({ query: '12 Aerodrome Drive', travel: null });
    expect(spokenTrip('take me to the driving range')).toEqual({ query: 'the driving range', travel: null });
    expect(spokenTrip('Metro Hotel Marlow')).toEqual({ query: 'Metro Hotel Marlow', travel: null });
  });

  it('hears the way to go before or after the place', () => {
    expect(spokenTrip('take me to Manly by car please')).toEqual({ query: 'Manly', travel: 'drive' });
    expect(spokenTrip("I'm driving to Katoomba")).toEqual({ query: 'Katoomba', travel: 'drive' });
    expect(spokenTrip('I want to drive to Katoomba now')).toEqual({ query: 'Katoomba', travel: 'drive' });
    expect(spokenTrip('catch the ferry to Manly')).toEqual({ query: 'Manly', travel: 'transit' });
    expect(spokenTrip('take me by train from here to Burwood')).toEqual({ query: 'Burwood', travel: 'transit' });
    expect(spokenTrip('hey MoveAU, how do I get to Bondi Beach?')).toEqual({ query: 'Bondi Beach', travel: null });
  });
});
