import { describe, expect, it } from 'vitest';
import { applyProfileWords, daysIn, profileReply, profileWordsIn } from './profileVoice';
import { DEFAULT_DASHBOARD, DEFAULT_EV_NEEDS, DEFAULT_ROUTINE, NO_FOOD_PREFERENCES, type Settings } from './settings';

const base: Settings = { theme: 'dark', name: '', car: '', fuelType: 'U91', consumption: 8, litres: 50, speakAnswers: 'voice', voice: null, food: NO_FOOD_PREFERENCES, mealBudget: null, favouriteCuisine: null, suggestFood: true, autoReports: true, navVoice: true, mapStyle: 'light', carColour: 'red', transitModes: [], opalCard: 'adult', accessibleParking: false, routine: null, vehicleKind: 'fuel', ev: DEFAULT_EV_NEEDS, travelStyle: 'mixed', recordTrips: true, weeklyBudget: null, dashboard: DEFAULT_DASHBOARD, onboarded: true, introSound: false, introAlways: false, shareUsage: false };

describe('setting up the profile by voice', () => {
  it('reads the name, car, fuel, tank, Opal card and food from one description', () => {
    const words = profileWordsIn("My name is Manan. I drive a white Toyota Corolla on 95, it's got a 50 litre tank. I've got a concession Opal card. I'm vegetarian and I love Indian and Thai, but I don't like seafood.");
    expect(words.name).toBe('Manan');
    expect(words.car).toBe('Toyota Corolla');
    expect(words.carColour).toBe('white');
    expect(words.fuelType).toBe('P95');
    expect(words.litres).toBe(50);
    expect(words.opalCard).toBe('concession');
    expect(words.food?.diets).toEqual(['vegetarian']);
    expect([...(words.food?.likes ?? [])].sort()).toEqual(['indian', 'thai']);
    expect(words.food?.avoid).toEqual(['seafood']);
    expect(words.routine).toBeUndefined();
  });

  it('reads the work routine: days, arrival time, home, work, how and getting ready', () => {
    const words = profileWordsIn('I work Monday to Friday and I need to be at work by 9. Home is Schofields and work is Parramatta. I take the train and I need 45 minutes to get ready.');
    expect(words.routine).toEqual({ days: [1, 2, 3, 4, 5], arriveBy: '09:00', home: 'Schofields', work: 'Parramatta', mode: 'public_transport', readyMinutes: 45 });
    expect(daysIn('tuesday through saturday')).toEqual([2, 3, 4, 5, 6]);
    expect(daysIn('monday wednesday and friday')).toEqual([1, 3, 5]);
    expect(profileWordsIn('I start work at 8:30 am, I drive in, getting ready takes about an hour. I live in Kellyville.').routine).toEqual({ arriveBy: '08:30', home: 'Kellyville', mode: 'drive', readyMinutes: 60 });
  });

  it('applies the words to the profile, finds home and work on the map, and says what was set', async () => {
    const found = async (name: string) => (name === 'Nowhere Special' ? null : { name: `${name} Station`, address: '', location: { lng: 150.9, lat: -33.8 }, kind: 'station', stopId: `stop-${name}` });
    const result = await applyProfileWords(profileWordsIn('Call me Sam. I drive a red Mazda 3. Adult Opal. I work weekdays, be at Parramatta by nine, home is Schofields, I catch the train.'), base, found);
    expect(result.patch.name).toBe('Sam');
    expect(result.patch.car).toBe('Mazda 3');
    expect(result.patch.routine).toEqual({ ...DEFAULT_ROUTINE, days: [1, 2, 3, 4, 5], arriveBy: '09:00', mode: 'public_transport', home: { name: 'Schofields Station', location: { lng: 150.9, lat: -33.8 }, stopId: 'stop-Schofields' }, work: { name: 'Parramatta Station', location: { lng: 150.9, lat: -33.8 }, stopId: 'stop-Parramatta' } });
    expect(result.missing).toEqual([]);
    expect(profileReply(result, true)).toMatch(/^I've set your name, Sam, your car, a red Mazda 3, Adult Opal card, work days Monday to Friday, at work by 9 am, public transport to work, home at Schofields Station, work at Parramatta Station\. Tap Save profile to keep it\.$/);

    const partial = await applyProfileWords(profileWordsIn('I work Monday to Friday, home is Nowhere Special'), base, found);
    expect(partial.unfound).toEqual(['Nowhere Special']);
    expect(partial.missing).toEqual(['where home is', 'where work is']);
    expect(profileReply(partial, true)).toMatch(/couldn't find Nowhere Special on the map/);
    expect(profileReply(await applyProfileWords(profileWordsIn('hello there'), base, found), true)).toMatch(/didn't catch anything for your profile/);
  });
});
