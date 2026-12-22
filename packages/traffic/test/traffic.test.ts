import { describe, expect, it } from 'vitest';
import type { SourceInfo, TrafficIncident } from '@moveau/shared-types';
import { activeIncidents, CONGESTION_STYLE, congestionLevel, dedupeIncidents } from '../src';

const gov: SourceInfo = { providerId: 'tfnsw-hazards', providerName: 'Transport for NSW Live Traffic', synthetic: false, observedAt: null, ingestedAt: '2026-12-07T00:00:00Z' };
const tomtom: SourceInfo = { providerId: 'tomtom-incidents', providerName: 'TomTom', synthetic: false, observedAt: null, ingestedAt: '2026-12-07T00:00:00Z' };

function incident(overrides: Partial<TrafficIncident>): TrafficIncident {
  return {
    id: 'x', category: 'crash', severity: 'moderate', title: 'Crash', description: null,
    location: { lng: 151.0, lat: -33.8 }, roads: ['M2 Motorway'], direction: null, isClosure: false,
    startedAt: '2026-12-07T07:00:00Z', lastUpdatedAt: '2026-12-07T07:10:00Z', expectedClearanceAt: null,
    ended: false, sourceRecordIds: ['a'], sources: [gov], ...overrides,
  };
}

describe('congestionLevel', () => {
  it.each([
    [80, 80, 'FREE_FLOW'], [60, 80, 'MODERATE'], [40, 80, 'SLOW'], [25, 80, 'HEAVY'], [10, 80, 'SEVERE'],
    [null, 80, 'UNKNOWN'], [50, null, 'UNKNOWN'], [50, 0, 'UNKNOWN'],
  ] as const)('%s of %s km/h is %s', (current, free, level) => {
    expect(congestionLevel(current, free)).toBe(level);
  });

  it('gives every level a non-colour cue', () => {
    const symbols = Object.values(CONGESTION_STYLE).map((style) => style.symbol);
    expect(new Set(symbols).size).toBe(symbols.length);
  });
});

describe('activeIncidents', () => {
  const now = Date.parse('2026-12-07T08:00:00Z');
  it('drops ended incidents', () => expect(activeIncidents([incident({ ended: true })], now)).toHaveLength(0));
  it('drops incidents the provider has not listed for more than a day', () => {
    const unseen = { ...gov, ingestedAt: '2026-12-06T07:59:00Z' };
    expect(activeIncidents([incident({ sources: [unseen] })], now)).toHaveLength(0);
    expect(activeIncidents([incident({ sources: [unseen, gov] })], now)).toHaveLength(1); // one provider still lists it
  });
  it('keeps a week-long closure the provider still lists but has not edited', () =>
    expect(activeIncidents([incident({ category: 'roadworks', isClosure: true, startedAt: '2026-11-30T08:00:00Z', lastUpdatedAt: '2026-11-30T08:00:00Z' })], now)).toHaveLength(1));
  it('honours an expected clearance time', () => {
    expect(activeIncidents([incident({ expectedClearanceAt: '2026-12-07T07:59:00Z' })], now)).toHaveLength(0);
    expect(activeIncidents([incident({ expectedClearanceAt: '2026-12-07T09:00:00Z' })], now)).toHaveLength(1);
  });
  it('keeps current incidents', () => expect(activeIncidents([incident({})], now)).toHaveLength(1));
});

describe('dedupeIncidents', () => {
  it('merges a government and a commercial record of the same crash', () => {
    const merged = dedupeIncidents([
      incident({ id: 'tt', title: 'Accident', sourceRecordIds: ['tomtom:9'], sources: [tomtom], location: { lng: 151.0005, lat: -33.8 }, severity: 'major', expectedClearanceAt: '2026-12-07T09:00:00Z' }),
      incident({ id: 'gov', title: 'Crash - M2 Motorway', sourceRecordIds: ['tfnsw:1'] }),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.title).toBe('Crash - M2 Motorway'); // government wording wins
    expect(merged[0]!.severity).toBe('major'); // worst severity kept
    expect(merged[0]!.sourceRecordIds.sort()).toEqual(['tfnsw:1', 'tomtom:9']);
    expect(merged[0]!.expectedClearanceAt).toBe('2026-12-07T09:00:00Z');
  });

  it('keeps incidents apart when they are far away', () => {
    expect(dedupeIncidents([incident({ sourceRecordIds: ['1'] }), incident({ sourceRecordIds: ['2'], location: { lng: 151.05, lat: -33.8 } })])).toHaveLength(2);
  });

  it('keeps incidents apart when categories are unrelated', () => {
    expect(dedupeIncidents([incident({ sourceRecordIds: ['1'] }), incident({ sourceRecordIds: ['2'], category: 'roadworks' })])).toHaveLength(2);
  });

  it('keeps incidents apart when they started hours apart', () => {
    expect(dedupeIncidents([incident({ sourceRecordIds: ['1'] }), incident({ sourceRecordIds: ['2'], startedAt: '2026-12-07T12:00:00Z' })])).toHaveLength(2);
  });

  it('merges repeated records with the same provider ID', () => {
    expect(dedupeIncidents([incident({ sourceRecordIds: ['tfnsw:1'] }), incident({ sourceRecordIds: ['tfnsw:1'], location: { lng: 152, lat: -30 } })])).toHaveLength(1);
  });
});
