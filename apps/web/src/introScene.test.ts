import { describe, expect, it } from 'vitest';
import { ARRIVAL_AT, DOOR_X, JOURNEY_AT, JOURNEY_END, LEG_KINDS, LEG_MS, WALK_FROM, journeyAt, legAt } from './introScene';
import { BRAND_AT, INTRO_MS, frameAt } from './introTimeline';

describe('the journey in the opening', () => {
  it('goes car, train, metro, light rail, ferry, then the arrival, inside the opening', () => {
    expect(LEG_KINDS).toEqual(['car', 'train', 'metro', 'light_rail', 'ferry']);
    expect(journeyAt(0)).toEqual({ phase: 'before' });
    for (const [i, kind] of LEG_KINDS.entries()) {
      const frame = journeyAt(JOURNEY_AT + i * LEG_MS + LEG_MS / 2);
      expect(frame).toMatchObject({ phase: 'leg', kind, index: i });
    }
    expect(journeyAt(ARRIVAL_AT + 100)).toMatchObject({ phase: 'arrival' });
    expect(journeyAt(JOURNEY_END)).toEqual({ phase: 'after' });
    expect(JOURNEY_END).toBeLessThan(INTRO_MS);
    expect(BRAND_AT).toBeGreaterThan(ARRIVAL_AT);
  });

  it('in each leg the vehicle arrives, the traveller walks up and boards, and the vehicle leaves', () => {
    const start = legAt('train', 1, 0);
    expect(start.vehicleX).toBeCloseTo(-9, 5);
    expect(start.personX).toBeCloseTo(WALK_FROM, 5);
    expect(start.wipe).toBe(0);
    const waiting = legAt('train', 1, 0.5);
    expect(waiting.vehicleX).toBeCloseTo(0, 5);
    expect(waiting.personX).toBeCloseTo(DOOR_X, 5);
    expect(waiting.personAlpha).toBe(1);
    expect(waiting.door).toBe(1);
    expect(waiting.board).toBe(0);
    const gone = legAt('train', 1, 0.95);
    expect(gone.personAlpha).toBe(0);
    expect(gone.board).toBe(1);
    expect(gone.vehicleX).toBeGreaterThan(8);
    expect(gone.door).toBe(0);
    expect(legAt('train', 1, 1).wipe).toBe(0);
  });

  it('at the arrival the ferry docks, the traveller steps onto the wharf and the rain comes', () => {
    const docking = journeyAt(ARRIVAL_AT);
    expect(docking).toMatchObject({ phase: 'arrival', personAlpha: 0, rain: 0 });
    const late = journeyAt(JOURNEY_END - 1);
    expect(late).toMatchObject({ phase: 'arrival', personAlpha: 1, rain: 1, ripples: 1 });
    if (late.phase === 'arrival') {
      expect(late.vehicleX).toBeCloseTo(0, 5);
      expect(late.personX).toBeGreaterThan(1.5);
    }
  });

  it('the card waits for the journey and the scene gives way to it', () => {
    expect(frameAt(BRAND_AT - 1).mark).toBe(0);
    expect(frameAt(BRAND_AT - 1).scene).toBe(1);
    expect(frameAt(BRAND_AT + 5_050).scene).toBeCloseTo(0.45, 5);
    expect(frameAt(BRAND_AT + 5_050).out).toBe(1);
    expect(frameAt(INTRO_MS).scene).toBe(0);
  });
});
