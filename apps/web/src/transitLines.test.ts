import { describe, expect, it } from 'vitest';
import { headingText, lineName, modeColour, modeName, occupancyText, speedKmh, vehicleKey } from './transitLines';

describe('live vehicle wording', () => {
  it('names Sydney Trains and Metro lines from route codes, and leaves unknown codes unnamed', () => {
    expect(lineName('train', 'BMT_1a')).toBe('Blue Mountains Line');
    expect(lineName('train', 'APS_2')).toBe('T8 Airport & South Line');
    expect(lineName('train', 'IWL_1c')).toBe('T2 Leppington & Inner West Line');
    expect(lineName('train', 'T3_1a')).toBe('T3 line');
    expect(lineName('train', 'RTTA_DEF')).toBeNull();
    expect(lineName('train', 'CTY_1')).toBeNull();
    expect(lineName('metro', 'SMNW_1')).toBe('M1 Metro line');
    // NSW TrainLink has codes of its own: Sydney Trains names are not applied to them.
    expect(lineName('train', 'BMT_1a', 'NSW TrainLink')).toBeNull();
    expect(lineName('train', 'BMT_1a', 'Sydney Trains')).toBe('Blue Mountains Line');
    expect(modeColour('replacement_bus')).toBe(modeColour('coach'));
    expect(lineName('train', 'XYZ_1')).toBeNull();
    expect(lineName('metro', 'SMNW_M1')).toBe('M1 Metro line');
    expect(lineName('metro', 'unknown')).toBeNull();
    expect(lineName('bus', '2441_333')).toBeNull();
    expect(lineName('train', null)).toBeNull();
    expect(modeName('light_rail')).toBe('Light rail');
  });

  it('says how full a vehicle is, from names or numbers, and nothing when unknown', () => {
    expect(occupancyText('MANY_SEATS_AVAILABLE')).toBe('Many seats free');
    expect(occupancyText('5')).toBe('Full');
    expect(occupancyText('NO_DATA_AVAILABLE')).toBeNull();
    expect(occupancyText(null)).toBeNull();
  });

  it('turns bearings and speeds into words', () => {
    expect(headingText(0)).toBe('heading north');
    expect(headingText(44)).toBe('heading north-east');
    expect(headingText(-90)).toBe('heading west');
    expect(headingText(359)).toBe('heading north');
    expect(headingText(null)).toBeNull();
    expect(speedKmh(15)).toBe(54);
    expect(speedKmh(null)).toBeNull();
    expect(speedKmh(-1)).toBeNull();
  });

  it('keeps one key per vehicle across refreshes', () => {
    const at = { lng: 151, lat: -33.8 };
    expect(vehicleKey({ vehicleId: '1234', tripId: 'x', mode: 'train', location: at }, 3)).toBe('train:v:1234');
    expect(vehicleKey({ vehicleId: null, tripId: 'T1.2', mode: 'metro', location: at }, 3)).toBe('metro:t:T1.2');
    expect(vehicleKey({ vehicleId: null, tripId: null, mode: 'bus', location: at }, 3)).toBe('bus:i:3');
  });
});
