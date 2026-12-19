import { describe, expect, it } from 'vitest';
import { airportFeeFor, earlyMorningPeak, EARLY_MORNING_PEAK_START, estimateOpalFare, estimateOpalFares, opalModeOf, peakAt, type FareLeg, type FareMode, type FareStop, type RailDistances } from '../src/opal-fares';

const stop = (name: string, lat: number | null, lng: number | null, ids: string[] = []): FareStop => ({ ids, name, location: lat === null || lng === null ? null : { lat, lng } });
const CENTRAL = stop('Central Station', -33.8832, 151.2063, ['2000334', '200060']);
const PARRAMATTA = stop('Parramatta Station', -33.817, 151.0045, ['215020']);
const DOMESTIC = stop('Domestic Airport Station', -33.9337, 151.1813, ['202020']);
const MASCOT = stop('Mascot Station', -33.9213, 151.1878, ['202010']);
const INTERNATIONAL = stop('International Airport Station, Sydney International Airport', -33.9354, 151.1662, ['202030']);
const GREEN_SQUARE = stop('Green Square Station, Zetland', -33.9055, 151.2028, ['201710']);
const CIRCULAR_QUAY = stop('Circular Quay, Wharf 3', -33.8615, 151.2108);
const MANLY = stop('Manly Wharf', -33.8003, 151.2846);

const MINUTE = 60_000;
/** Sydney is UTC+11 in December. */
const TUESDAY_8AM = Date.parse('2026-12-07T21:00:00Z');
const FRIDAY_8AM = Date.parse('2026-12-10T21:00:00Z');
const LABOUR_DAY_8AM = Date.parse('2026-10-04T21:00:00Z');

const leg = (mode: FareMode, from: FareStop, to: FareStop, startAt: number, minutes: number, extra: Partial<FareLeg> = {}): FareLeg => ({
  mode, notOpal: null, stockton: false, startAt, endAt: startAt + minutes * MINUTE, from, to, pathKm: null, ...extra,
});

/** A stand-in for TfNSW's track distance table, by station number. */
function table(pairs: Record<string, number>): RailDistances {
  const find = (a: FareStop, b: FareStop) => {
    for (const x of a.ids) for (const y of b.ids) {
      const value = pairs[`${x}:${y}`] ?? pairs[`${y}:${x}`];
      if (value !== undefined) return value;
    }
    return null;
  };
  return { km: find, has: (s) => s.ids.some((id) => Object.keys(pairs).some((key) => key.split(':').includes(id))) };
}
const RAIL = table({ '200060:215020': 23.23, '200060:202020': 6.63, '200060:202010': 6.3, '202010:202020': 1.6, '200060:999999': 70.1 });

describe('Opal fares from TfNSW’s published fares', () => {
  it('charges a train trip by TfNSW’s track distance, at peak', () => {
    const fare = estimateOpalFare([leg('rail', CENTRAL, PARRAMATTA, TUESDAY_8AM, 25)], RAIL)!;
    expect(fare).toMatchObject({ minCents: 620, maxCents: 620 });
    expect(fare.explanation).toMatch(/Train\/Metro 23 km by TfNSW's track distance table, peak: \$6\.20/);
  });

  it('takes 30% off on Fridays and public holidays', () => {
    expect(estimateOpalFare([leg('rail', CENTRAL, PARRAMATTA, FRIDAY_8AM, 25)], RAIL)).toMatchObject({ minCents: 434, maxCents: 434 });
    expect(estimateOpalFare([leg('rail', CENTRAL, PARRAMATTA, LABOUR_DAY_8AM, 25)], RAIL)).toMatchObject({ minCents: 434, maxCents: 434 });
  });

  it('gives both fares when the tap on could fall either side of the end of the peak', () => {
    const fare = estimateOpalFare([leg('rail', CENTRAL, PARRAMATTA, TUESDAY_8AM + 125 * MINUTE, 25)], RAIL)!;
    expect(fare).toMatchObject({ minCents: 434, maxCents: 620 });
    expect(fare.explanation).toMatch(/peak or off-peak: \$4\.34–\$6\.20/);
  });

  it('takes $2 off when switching from a bus to a train within 60 minutes', () => {
    const busStart = stop('Bus stop', -33.78, 151.004);
    const fare = estimateOpalFare([leg('bus', busStart, PARRAMATTA, TUESDAY_8AM, 12), leg('rail', PARRAMATTA, CENTRAL, TUESDAY_8AM + 20 * MINUTE, 25)], RAIL)!;
    // Bus 4.1 km at peak $4.49, then the train $6.20 less $2.
    expect(fare).toMatchObject({ minCents: 449 + 420, maxCents: 449 + 420 });
    expect(fare.explanation).toMatch(/less the \$2\.00 transfer discount/);
  });

  it('charges two buses within 60 minutes as one trip, by the longest straight line', () => {
    const a = stop('A', -33.78, 151.0);
    const b = stop('B', -33.762, 151.0);
    const c = stop('C', -33.744, 151.0);
    // 2 km and 2 km: one 4 km fare ($4.49), not two short ones ($6.60).
    expect(estimateOpalFare([leg('bus', a, b, TUESDAY_8AM, 6), leg('bus', b, c, TUESDAY_8AM + 10 * MINUTE, 6)], null)).toMatchObject({ minCents: 449, maxCents: 449 });
  });

  it('charges ferries the same all day', () => {
    const fare = estimateOpalFare([leg('ferry', CIRCULAR_QUAY, MANLY, TUESDAY_8AM, 30)], null)!;
    expect(fare).toMatchObject({ minCents: 920, maxCents: 920 });
    expect(fare.explanation).toMatch(/same fare all day/);
  });

  it('adds the airport station access fee, outside the cap', () => {
    const fare = estimateOpalFare([leg('rail', CENTRAL, DOMESTIC, TUESDAY_8AM, 12)], RAIL)!;
    expect(fare).toMatchObject({ minCents: 433 + 1861, maxCents: 433 + 1861 });
    expect(fare.explanation).toMatch(/plus the \$18\.61 airport station access fee/);
  });

  it('charges the flat fee between Airport Link stations', () => {
    const fare = estimateOpalFare([leg('rail', MASCOT, DOMESTIC, TUESDAY_8AM, 4)], RAIL)!;
    expect(fare).toMatchObject({ minCents: 433 + 1034, maxCents: 433 + 1034 });
    expect(fare.explanation).toMatch(/plus the \$10\.34 airport station access fee/);
    expect(airportFeeFor(GREEN_SQUARE, INTERNATIONAL)).toBe(1274);
    expect(airportFeeFor(DOMESTIC, MASCOT)).toBe(1034);
    expect(airportFeeFor(DOMESTIC, INTERNATIONAL)).toBe(520);
    expect(airportFeeFor(INTERNATIONAL, CENTRAL)).toBe(1861);
    // Neither end at the airport: no fee, even on the Airport Link.
    expect(airportFeeFor(MASCOT, GREEN_SQUARE)).toBe(0);
    expect(airportFeeFor(CENTRAL, PARRAMATTA)).toBe(0);
  });

  it('stops at the daily cap', () => {
    const far = stop('Far Station', -34.4, 150.9, ['999999']);
    const wharf = stop('Wharf', -33.8615, 151.2108);
    const manly = stop('Manly Wharf', -33.8003, 151.2846);
    const busEnd = stop('Bus stop', -33.72, 151.29);
    const fare = estimateOpalFare(
      [
        leg('rail', far, CENTRAL, TUESDAY_8AM, 70, { from: { ...far }, to: { ...CENTRAL } }),
        leg('ferry', wharf, manly, TUESDAY_8AM + 80 * MINUTE, 30),
        leg('bus', manly, busEnd, TUESDAY_8AM + 115 * MINUTE, 20),
      ],
      RAIL,
    )!;
    // $10.66 + $9.20 − $2 + $5.77 − $2 = $21.63, more than the $19.30 weekday cap.
    expect(fare).toMatchObject({ minCents: 1930, maxCents: 1930 });
    expect(fare.explanation).toMatch(/capped at \$19\.30 a day/);
  });

  it('works from the route’s length when TfNSW’s table isn’t loaded, as a range near a band edge', () => {
    const a = stop('Somewhere Station', null, null);
    const b = stop('Elsewhere Station', null, null);
    // 21 km along the line: the shortest track could be a little less, so 10–20 km or 20–35 km.
    expect(estimateOpalFare([leg('rail', a, b, TUESDAY_8AM, 25, { pathKm: 21 })], null)).toMatchObject({ minCents: 538, maxCents: 620 });
    expect(estimateOpalFare([leg('rail', CENTRAL, PARRAMATTA, TUESDAY_8AM, 25, { pathKm: 23.4 })], null)).toMatchObject({ minCents: 620, maxCents: 620 });
  });

  it('says the fare is unknown, never free, when part of the trip is not on Opal', () => {
    const coach = { ...leg('bus', CENTRAL, PARRAMATTA, TUESDAY_8AM, 60), mode: null, notOpal: 'NSW TrainLink coaches are booked separately, so the fare is unknown.' };
    expect(estimateOpalFare([leg('rail', CENTRAL, PARRAMATTA, TUESDAY_8AM, 25), coach], RAIL)).toEqual({ minCents: null, maxCents: null, explanation: 'NSW TrainLink coaches are booked separately, so the fare is unknown.' });
    expect(estimateOpalFare([], RAIL)).toBeNull();
  });

  it('is unsure of peak on weekdays past its public holiday list', () => {
    const fare = estimateOpalFare([leg('rail', CENTRAL, PARRAMATTA, Date.parse('2028-03-06T21:00:00Z'), 25)], RAIL)!;
    expect(fare).toMatchObject({ minCents: 434, maxCents: 620 });
    expect(fare.explanation).toMatch(/public holiday list ends in 2027/);
  });
});

describe('Child/Youth and Concession fares', () => {
  it('charges their own fare for the same band, with the same peak and off-peak rules', () => {
    const peak = estimateOpalFare([leg('rail', CENTRAL, PARRAMATTA, TUESDAY_8AM, 25)], RAIL, 'child')!;
    expect(peak).toMatchObject({ minCents: 310, maxCents: 310 });
    expect(peak.explanation).toMatch(/^Child\/Youth Opal fare from TfNSW's published fares\. Train\/Metro 23 km by TfNSW's track distance table, peak: \$3\.10/);
    expect(estimateOpalFare([leg('rail', CENTRAL, PARRAMATTA, TUESDAY_8AM, 25)], RAIL, 'concession')).toMatchObject({ minCents: 310, maxCents: 310, explanation: expect.stringMatching(/^Concession Opal fare/) });
    expect(estimateOpalFare([leg('rail', CENTRAL, PARRAMATTA, FRIDAY_8AM, 25)], RAIL, 'child')).toMatchObject({ minCents: 217, maxCents: 217 });
  });

  it('takes $1 off when switching modes', () => {
    const busStart = stop('Bus stop', -33.78, 151.004);
    const fare = estimateOpalFare([leg('bus', busStart, PARRAMATTA, TUESDAY_8AM, 12), leg('rail', PARRAMATTA, CENTRAL, TUESDAY_8AM + 20 * MINUTE, 25)], RAIL, 'concession')!;
    // Bus 4.1 km at peak $2.24, then the train $3.10 less $1.
    expect(fare).toMatchObject({ minCents: 224 + 210, maxCents: 224 + 210 });
    expect(fare.explanation).toMatch(/less the \$1\.00 transfer discount/);
  });

  it('charges their ferry fares, and the Stockton ferry like a short bus trip', () => {
    expect(estimateOpalFare([leg('ferry', CIRCULAR_QUAY, MANLY, TUESDAY_8AM, 30)], null, 'child')).toMatchObject({ minCents: 460, maxCents: 460 });
    const newcastle = stop('Queens Wharf', -32.926, 151.781);
    const stockton = stop('Stockton', -32.912, 151.785);
    expect(estimateOpalFare([{ ...leg('ferry', newcastle, stockton, FRIDAY_8AM, 5), stockton: true }], null, 'child')).toMatchObject({ minCents: 115, maxCents: 115 });
  });

  it('adds their airport station access fee; the Airport Link flat fees are the same for every card', () => {
    expect(estimateOpalFare([leg('rail', CENTRAL, DOMESTIC, TUESDAY_8AM, 12)], RAIL, 'child')).toMatchObject({ minCents: 216 + 1664, maxCents: 216 + 1664, explanation: expect.stringMatching(/plus the \$16\.64 airport station access fee/) });
    expect(estimateOpalFare([leg('rail', MASCOT, DOMESTIC, TUESDAY_8AM, 4)], RAIL, 'concession')).toMatchObject({ minCents: 216 + 1034, maxCents: 216 + 1034 });
    expect(airportFeeFor(INTERNATIONAL, CENTRAL, 'concession')).toBe(1664);
    expect(airportFeeFor(GREEN_SQUARE, INTERNATIONAL, 'child')).toBe(1274);
    expect(airportFeeFor(DOMESTIC, INTERNATIONAL, 'child')).toBe(520);
  });

  it('stops at their daily caps: $9.65 Monday to Thursday, $4.80 Friday to Sunday', () => {
    const far = stop('Far Station', -34.4, 150.9, ['999999']);
    const manly = stop('Manly Wharf', -33.8003, 151.2846);
    const busEnd = stop('Bus stop', -33.72, 151.29);
    const day = (start: number) => [
      leg('rail', far, CENTRAL, start, 70),
      leg('ferry', CIRCULAR_QUAY, manly, start + 80 * MINUTE, 30),
      leg('bus', manly, busEnd, start + 115 * MINUTE, 20),
    ];
    // $5.33 + $4.60 − $1 + $2.88 − $1 = $10.81, more than the $9.65 cap.
    expect(estimateOpalFare(day(TUESDAY_8AM), RAIL, 'child')).toMatchObject({ minCents: 965, maxCents: 965, explanation: expect.stringMatching(/capped at \$9\.65 a day/) });
    // Friday, off-peak: $3.73 + $4.60 − $1 + $2.01 − $1 = $8.34, more than the $4.80 cap.
    expect(estimateOpalFare(day(FRIDAY_8AM), RAIL, 'concession')).toMatchObject({ minCents: 480, maxCents: 480, explanation: expect.stringMatching(/capped at \$4\.80 a day/) });
  });

  it('prices every card at once, and says unknown for each when part of the trip is not on Opal', () => {
    const fares = estimateOpalFares([leg('rail', CENTRAL, PARRAMATTA, TUESDAY_8AM, 25)], RAIL)!;
    expect([fares.adult.maxCents, fares.child.maxCents, fares.concession.maxCents]).toEqual([620, 310, 310]);
    const coach = { ...leg('bus', CENTRAL, PARRAMATTA, TUESDAY_8AM, 60), mode: null, notOpal: 'NSW TrainLink coaches are booked separately, so the fare is unknown.' };
    const unknown = estimateOpalFares([coach], RAIL)!;
    expect([unknown.adult.maxCents, unknown.child.maxCents, unknown.concession.maxCents]).toEqual([null, null, null]);
    expect(estimateOpalFares([], RAIL)).toBeNull();
  });
});

describe('peak times', () => {
  it('is peak 6:30–10am and 3–7pm Monday to Thursday', () => {
    expect(peakAt(TUESDAY_8AM)).toBe(true);
    expect(peakAt(TUESDAY_8AM + 4 * 60 * MINUTE)).toBe(false); // noon
    expect(peakAt(TUESDAY_8AM + 9 * 60 * MINUTE)).toBe(true); // 5pm
    expect(peakAt(FRIDAY_8AM)).toBe(false);
  });

  it('starts the morning peak at 6am at stations only Intercity trains serve', () => {
    const quarterPastSix = TUESDAY_8AM - 105 * MINUTE;
    expect(peakAt(quarterPastSix)).toBe(false);
    expect(peakAt(quarterPastSix, EARLY_MORNING_PEAK_START)).toBe(true);
    expect(peakAt(quarterPastSix, null)).toBeNull(); // the station isn't known
    expect(peakAt(TUESDAY_8AM - 150 * MINUTE, EARLY_MORNING_PEAK_START)).toBe(false); // 5:30am
  });

  it('knows which stations have the 6am peak, as their transportnsw.info pages say', () => {
    const at = (lat: number, lng: number) => earlyMorningPeak({ lat, lng });
    // 6.30am: the ends of the Sydney Trains network, and Richmond.
    expect([at(-33.6236, 151.1511), at(-33.7456, 150.6725), at(-34.1353, 150.9949), at(-34.0718, 150.7962), at(-33.5995, 150.752), at(-33.8832, 151.2063)]).toEqual([false, false, false, false, false, false]);
    // 6am: Cowan, Gosford, Newcastle Interchange, Lapstone, Katoomba, Helensburgh, Wollongong, Menangle Park, Picton.
    expect([at(-33.5947, 151.1717), at(-33.4245, 151.3418), at(-32.9258, 151.7569), at(-33.7741, 150.6379), at(-33.7121, 150.3118), at(-34.1786, 150.9943), at(-34.4247, 150.8933), at(-34.0989, 150.7473), at(-34.1696, 150.6113)]).toEqual([true, true, true, true, true, true, true, true, true]);
  });

  it('prices an Intercity morning by where you tap on', () => {
    const gosford = stop('Gosford Station', -33.4245, 151.3418);
    const hornsby = stop('Hornsby Station', -33.7031, 151.0991);
    const quarterPastSix = TUESDAY_8AM - 105 * MINUTE;
    // Gosford: peak from 6am. Hornsby, on the same train: off-peak until 6:30am.
    expect(estimateOpalFare([leg('rail', gosford, CENTRAL, quarterPastSix, 80, { pathKm: 79 })], null)).toMatchObject({ minCents: 1066, maxCents: 1066 });
    expect(estimateOpalFare([leg('rail', hornsby, CENTRAL, quarterPastSix, 35, { pathKm: 25.5 })], null)).toMatchObject({ minCents: 434, maxCents: 434 });
  });
});

describe('which legs are on Opal', () => {
  const base = { productName: null, line: null, operator: null, from: CENTRAL, to: PARRAMATTA };
  it('knows trains, Metro, light rail and buses in the Opal area', () => {
    expect(opalModeOf({ ...base, productClass: 1 }).mode).toBe('rail');
    expect(opalModeOf({ ...base, productClass: 2 }).mode).toBe('rail');
    expect(opalModeOf({ ...base, productClass: 4 }).mode).toBe('light_rail');
    expect(opalModeOf({ ...base, productClass: 5 }).mode).toBe('bus');
    expect(opalModeOf({ ...base, productClass: 1, line: 'CCN', operator: 'NSW Trains' }).mode).toBe('rail');
  });

  it('leaves out coaches, private ferries, replacement buses and buses outside the Opal area', () => {
    expect(opalModeOf({ ...base, productClass: 7 })).toMatchObject({ mode: null, notOpal: expect.stringMatching(/coaches are booked separately/) });
    expect(opalModeOf({ ...base, productClass: 9, line: 'MFF', operator: 'Manly Fast Ferry', from: CIRCULAR_QUAY, to: MANLY }).mode).toBeNull();
    expect(opalModeOf({ ...base, productClass: 9, line: 'F1', from: CIRCULAR_QUAY, to: MANLY }).mode).toBe('ferry');
    expect(opalModeOf({ ...base, productClass: 5, productName: 'Temporary buses' }).mode).toBeNull();
    const wagga = stop('Wagga Wagga', -35.11, 147.37);
    expect(opalModeOf({ ...base, productClass: 5, from: wagga, to: wagga }).mode).toBeNull();
  });

  it('prices Newcastle’s Stockton ferry like a short bus trip', () => {
    const newcastle = stop('Queens Wharf', -32.926, 151.781);
    const stockton = stop('Stockton', -32.912, 151.785);
    const mode = opalModeOf({ ...base, productClass: 9, from: newcastle, to: stockton });
    expect(mode).toMatchObject({ mode: 'ferry', stockton: true });
    expect(estimateOpalFare([{ ...leg('ferry', newcastle, stockton, FRIDAY_8AM, 5), stockton: true }], null)).toMatchObject({ minCents: 231, maxCents: 231 });
  });
});
