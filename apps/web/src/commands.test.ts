import { describe, expect, it } from 'vitest';
import { localCommand } from './commands';

describe('quick voice commands', () => {
  it('hears where to go, and how', () => {
    expect(localCommand('Take me to Schofields Station')).toEqual({ type: 'navigate-to', query: 'schofields station' });
    expect(localCommand('Navigate to Circular Quay by train')).toEqual({ type: 'navigate-to', query: 'circular quay', travel: 'transit' });
    expect(localCommand("let's go to Bondi Beach by car")).toEqual({ type: 'navigate-to', query: 'bondi beach', travel: 'drive' });
    expect(localCommand('Directions to 12 Main Street, Blacktown.')).toEqual({ type: 'navigate-to', query: '12 main street blacktown' });
  });

  it('hears the commands for a trip in progress', () => {
    expect(localCommand('Stop navigation')).toEqual({ type: 'end' });
    expect(localCommand('End the trip')).toEqual({ type: 'end' });
    expect(localCommand('Mute')).toEqual({ type: 'mute' });
    expect(localCommand('Talk to me')).toEqual({ type: 'unmute' });
    expect(localCommand('Say that again')).toEqual({ type: 'repeat' });
    expect(localCommand("What's next?")).toEqual({ type: 'repeat' });
    expect(localCommand('How long until we get there')).toEqual({ type: 'status' });
    expect(localCommand('Switch to the faster route')).toEqual({ type: 'switch' });
    expect(localCommand('Keep this route')).toEqual({ type: 'keep' });
    expect(localCommand('Shortest route please')).toEqual({ type: 'preference', preference: 'shortest' });
    expect(localCommand('Start navigation')).toEqual({ type: 'start' });
  });

  it('hears a change of mode, food and fuel', () => {
    expect(localCommand('Switch to public transport')).toEqual({ type: 'mode', travel: 'transit' });
    expect(localCommand('Show train options')).toEqual({ type: 'mode', travel: 'transit' });
    expect(localCommand('Take the bus instead')).toEqual({ type: 'mode', travel: 'transit' });
    expect(localCommand("Let's walk")).toEqual({ type: 'mode', travel: 'walk' });
    expect(localCommand("I'm hungry")).toEqual({ type: 'food' });
    expect(localCommand('Find somewhere for coffee')).toEqual({ type: 'food' });
    expect(localCommand('Where is the cheapest petrol')).toEqual({ type: 'fuel' });
  });

  it('leaves questions and preferences to Ask MoveAU', () => {
    expect(localCommand("I'm vegetarian and I love Thai food")).toBeNull();
    expect(localCommand('Where can I park near Chatswood at 6 pm')).toBeNull();
    expect(localCommand('What is the traffic like on the M2')).toBeNull();
    expect(localCommand('')).toBeNull();
  });
});

describe('requests with more than one place', () => {
  it('go to Ask MoveAU, never to a quick command', async () => {
    const { isItinerary, localCommand } = await import('./commands');
    expect(isItinerary('Take me to Chatkazz in Harris Park, then from there to Parramatta')).toBe(true);
    expect(isItinerary('plan my trip to the city')).toBe(true);
    expect(isItinerary('take me to Parramatta')).toBe(false);
    expect(localCommand('Take me to Chatkazz in Harris Park and then to Parramatta')).toBeNull();
    expect(localCommand('take me to Parramatta')).toEqual({ type: 'navigate-to', query: 'parramatta' });
  });
});

describe('routine questions', () => {
  it('are answered from the remembered plan, not sent anywhere', async () => {
    const { localCommand } = await import('./commands');
    expect(localCommand("What's my routine?")).toEqual({ type: 'routine' });
    expect(localCommand('When do I need to leave tomorrow')).toEqual({ type: 'routine' });
    expect(localCommand('what time should I wake up')).toEqual({ type: 'routine' });
  });
});
