import { describe, expect, it } from 'vitest';
import { openingWarning } from './hours';

const night = Date.parse('2026-12-16T22:00:00+11:00');
const at = (hhmm: string, day = '2026-12-16') => Date.parse(`${day}T${hhmm}:00+11:00`);
const hours = (fields: Partial<Parameters<typeof openingWarning>[0] & object>) => ({ openNow: null, nextCloseAt: null, nextOpenAt: null, businessStatus: 'OPERATIONAL', week: [], ...fields });

describe('opening hours before a trip', () => {
  it('says when a place is closed now, and when it opens', () => {
    expect(openingWarning(hours({ openNow: false, nextOpenAt: at('11:00', '2026-12-17') }), at('23:25'))).toEqual({ tone: 'bad', text: expect.stringMatching(/^Closed now\. Opens tomorrow 11:00/) });
  });
  it('warns when it closes before you get there, or soon after', () => {
    expect(openingWarning(hours({ openNow: true, nextCloseAt: at('22:30') }), night, at('22:40'))?.text).toMatch(/^Closes at 10:30.*before you'd get there \(about 10:40/);
    expect(openingWarning(hours({ openNow: true, nextCloseAt: at('22:30') }), night, at('22:10'))).toEqual({ tone: 'warn', text: expect.stringMatching(/^Closes soon, at 10:30/) });
    expect(openingWarning(hours({ openNow: true, nextCloseAt: at('23:59') }), night, at('22:20'))).toBeNull();
  });
  it('says closed for good or for now, and nothing when Google has no hours', () => {
    expect(openingWarning(hours({ businessStatus: 'CLOSED_PERMANENTLY' }), night)?.tone).toBe('bad');
    expect(openingWarning(hours({ businessStatus: 'CLOSED_TEMPORARILY' }), night)?.text).toMatch(/temporarily/);
    expect(openingWarning(hours({}), night)).toBeNull();
    expect(openingWarning(null, night)).toBeNull();
  });
  it('stays quiet when it opens before you arrive', () => {
    expect(openingWarning(hours({ openNow: false, nextOpenAt: at('22:15'), nextCloseAt: at('23:30') }), night, at('22:30'))).toBeNull();
  });
});
