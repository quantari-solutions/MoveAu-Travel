import { describe, expect, it } from 'vitest';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore } from '@moveau/database';
import { buildServer } from '../src/index';
import { chargerFromOcm, EvChargers, parsePrice, plugKind, sortChargers } from '../src/ev-chargers';

const site = (id: number, cost: string | null, kw: number[], extra: Record<string, unknown> = {}) => ({
  ID: id,
  UsageCost: cost,
  AddressInfo: { Title: `Site ${id}`, AddressLine1: '1 Main St', Town: 'Wollongong', StateOrProvince: 'NSW', Postcode: '2500', Latitude: -34.42, Longitude: 150.89, Distance: 1.25 },
  OperatorInfo: { Title: 'Evie Networks' },
  Connections: kw.map((power) => ({ ConnectionType: { Title: power >= 50 ? 'CCS (Type 2)' : 'Type 2 (Socket Only)' }, PowerKW: power, Quantity: 2 })),
  StatusType: { IsOperational: true },
  ...extra,
});

describe('EV chargers', () => {
  it('reads the price only when it is certain', () => {
    expect(parsePrice('$0.60/kWh')).toEqual({ kind: 'per_kwh', min: 0.6, max: 0.6 });
    expect(parsePrice('60c per kWh')).toEqual({ kind: 'per_kwh', min: 0.6, max: 0.6 });
    expect(parsePrice('AUD 0.45 per kWh, plus $1 connection fee')).toEqual({ kind: 'per_kwh', min: 0.45, max: 0.45 });
    expect(parsePrice('AC $0.30/kWh, DC $0.69/kWh')).toEqual({ kind: 'per_kwh', min: 0.3, max: 0.69 });
    expect(parsePrice('$0.30 per min')).toEqual({ kind: 'per_minute', min: 0.3, max: 0.3 });
    expect(parsePrice('Free')).toEqual({ kind: 'free' });
    expect(parsePrice('Free for customers 24/7')).toEqual({ kind: 'free' });
    expect(parsePrice('See app')).toEqual({ kind: 'not_listed' });
    expect(parsePrice('$45 per kWh')).toEqual({ kind: 'not_listed' }); // not believable
    expect(parsePrice(null)).toEqual({ kind: 'not_listed' });
  });

  it('counts only clear words as free; anything ambiguous is not listed, and never ranks cheapest', () => {
    for (const text of ['free', 'FREE!', 'Free charging', 'Free to use', 'No charge', 'Free of charge', 'Free, 24/7', 'Free for customers', 'Complimentary']) expect(parsePrice(text), text).toEqual({ kind: 'free' });
    for (const text of ['Not free', 'Free parking, charging fees apply', 'Free parking', 'Free for members, others pay', 'Free for first hour', 'First hour free', 'No longer free', 'Free?? see app', 'Free with parking fee', 'Charging not free of charge', 'No charge for parking'])
      expect(parsePrice(text), text).toEqual({ kind: 'not_listed' });
    const sorted = sortChargers([chargerFromOcm(site(1, 'Not free', [150]))!, chargerFromOcm(site(2, '$0.60/kWh', [50]))!]);
    expect(sorted.map((item) => item.id)).toEqual(['ocm-2', 'ocm-1']);
  });

  it('names plugs and puts the cheapest working charger first, unlisted prices last', () => {
    expect(plugKind('CCS (Type 2)')).toBe('ccs2');
    expect(plugKind('Type 2 (Socket Only)')).toBe('type2');
    expect(plugKind('CHAdeMO')).toBe('chademo');
    expect(plugKind('NACS / Tesla Supercharger')).toBe('tesla');
    const charger = chargerFromOcm(site(1, '$0.60/kWh', [7, 150]))!;
    expect(charger).toMatchObject({ id: 'ocm-1', name: 'Site 1', operator: 'Evie Networks', maxKw: 150, distanceMetres: 1250, operational: true });
    expect(charger.plugs[1]).toEqual({ kind: 'ccs2', name: 'CCS (Type 2)', kw: 150, count: 2 });
    const sorted = sortChargers([
      chargerFromOcm(site(1, null, [50]))!,
      chargerFromOcm(site(2, '$0.60/kWh', [150]))!,
      chargerFromOcm(site(3, '$0.40/kWh', [22]))!,
      chargerFromOcm(site(4, '$0.20/kWh', [22], { StatusType: { IsOperational: false } }))!,
      chargerFromOcm(site(5, 'Free', [7]))!,
    ]);
    expect(sorted.map((item) => item.id)).toEqual(['ocm-5', 'ocm-3', 'ocm-2', 'ocm-1', 'ocm-4']);
    expect(chargerFromOcm({ ID: 9, AddressInfo: { Title: 'Nowhere' } })).toBeNull();
  });

  it('serves chargers near a point, keeps them 15 minutes, and says when the key is missing', async () => {
    const asked: string[] = [];
    const fetcher = (async (input: string | URL | Request) => {
      asked.push(String(input));
      return Response.json([site(1, '$0.60/kWh', [150]), site(2, '$0.35/kWh', [22])]);
    }) as typeof fetch;
    const chargers = new EvChargers({ apiKey: 'test-key', fetch: fetcher, now: () => 1_000 });
    const app = await buildServer({ config: loadConfig({ APP_ENV: 'development', DATA_MODE: 'live' }), store: new MemoryStore(), now: () => 1_000, assistantUnderstander: null, evChargers: chargers });
    const response = await app.inject({ method: 'GET', url: '/api/v1/ev/chargers?lng=150.89&lat=-34.42&radius=5000' });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.chargers.map((item: { id: string }) => item.id)).toEqual(['ocm-2', 'ocm-1']);
    expect(body.meta.notices.some((notice: string) => notice.includes('Open Charge Map'))).toBe(true);
    expect(asked[0]).toContain('countrycode=AU');
    expect(asked[0]).toContain('distance=5');
    await app.inject({ method: 'GET', url: '/api/v1/ev/chargers?lng=150.891&lat=-34.421&radius=5000' });
    expect(asked).toHaveLength(1);
    await app.close();
    const none = await buildServer({ config: loadConfig({ APP_ENV: 'development', DATA_MODE: 'live' }), store: new MemoryStore(), now: () => 1_000, assistantUnderstander: null, evChargers: null });
    const missing = await none.inject({ method: 'GET', url: '/api/v1/ev/chargers?lng=150.89&lat=-34.42' });
    expect(missing.statusCode).toBe(503);
    expect(missing.json().error.message).toMatch(/Open Charge Map key/);
    await none.close();
  });
});
