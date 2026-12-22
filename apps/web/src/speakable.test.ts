import { describe, expect, it } from 'vitest';
import { speakable } from './speakable';

describe('speakable', () => {
  it('says Street, not "state" or "saint", after a name', () => {
    expect(speakable('Turn left onto Swordfish St')).toBe('Turn left onto Swordfish Street');
    expect(speakable('12 Swordfish St, Schofields')).toBe('12 Swordfish Street, Schofields');
    expect(speakable('Head north on George St.')).toBe('Head north on George Street');
    expect(speakable('George St North')).toBe('George Street North');
    expect(speakable('Turn right at Church St then left')).toBe('Turn right at Church Street then left');
  });

  it('says Saint before a place name', () => {
    expect(speakable('St Marys Station')).toBe('Saint Marys Station');
    expect(speakable('Turn left onto St Leonards Rd')).toBe('Turn left onto Saint Leonards Road');
    expect(speakable('You have arrived at St Ives.')).toBe('You have arrived at Saint Ives.');
  });

  it('spells out other road words after a name', () => {
    expect(speakable('Continue on Windsor Rd for 2 km')).toBe('Continue on Windsor Road for 2 kilometres');
    expect(speakable('Take the M2 Hills Mwy')).toBe('Take the M2 Hills Motorway');
    expect(speakable('Old Northern Rd. then Showground Pde')).toBe('Old Northern Road then Showground Parade');
    expect(speakable('Turn onto Schofields Farm Ave, then Railway Tce')).toBe('Turn onto Schofields Farm Avenue, then Railway Terrace');
    expect(speakable('Keep right onto Great Western Hwy')).toBe('Keep right onto Great Western Highway');
    expect(speakable('Turn left onto Pacific Hwy then Elizabeth Dr')).toBe('Turn left onto Pacific Highway then Elizabeth Drive');
    expect(speakable('Wattle Cres, Acacia Pl and Banksia Ct')).toBe('Wattle Crescent, Acacia Place and Banksia Court');
  });

  it('says Mount, North and South, and postcodes digit by digit', () => {
    expect(speakable('Mt Druitt Station')).toBe('Mount Druitt Station');
    expect(speakable('North Sydney via Pacific Hwy Nth')).toBe('North Sydney via Pacific Highway North');
    expect(speakable('Schofields NSW 2762')).toBe('Schofields NSW 2 7 6 2');
    expect(speakable('3/12 Swordfish St')).toBe('unit 3, 12 Swordfish Street');
  });

  it('says units in full', () => {
    expect(speakable('Continue for 2.5 km')).toBe('Continue for 2.5 kilometres');
    expect(speakable('Continue for 1 km')).toBe('Continue for 1 kilometre');
    expect(speakable('In 300 m, turn right')).toBe('In 300 metres, turn right');
    expect(speakable('The limit is 60 km/h')).toBe('The limit is 60 kilometres an hour');
    expect(speakable('Take the M4')).toBe('Take the M4');
  });

  it('leaves ordinary sentences alone', () => {
    const plain = 'In 300 metres, turn left. You have arrived. Fuel is about 1.95 dollars a litre around here.';
    expect(speakable(plain)).toBe(plain);
    expect(speakable('Start driving')).toBe('Start driving');
    expect(speakable('Stop, Revive, Survive')).toBe('Stop, Revive, Survive');
    expect(speakable('The road ahead is closed')).toBe('The road ahead is closed');
  });
});
