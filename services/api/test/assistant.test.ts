import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { parseRequest } from '@moveau/assistant';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore, seedStore } from '@moveau/database';
import { cleanQuery, createClaudeUnderstander, type Understander } from '../src/assistant-claude';
import { buildServer } from '../src/index';

const NOW = Date.parse('2026-12-07T22:00:00.000Z'); // Tuesday 9 am in Sydney
const TOKEN = 'test-admin-token-0123456789abcdef';
const CLAUDE_ON = {
  ADMIN_API_TOKEN: TOKEN,
  ENABLE_AI_ASSISTANT: 'true',
  ANTHROPIC_API_KEY: 'test-key-not-real',
  ENABLE_PAID_APIS: 'true',
  MONTHLY_API_BUDGET_AUD: '50',
};

let app: FastifyInstance;
let store: MemoryStore;
/** No upstream at all: a place the bundled list does not know stays unknown, whatever the network allows. */
const noNetwork: typeof fetch = async () => {
  throw new Error('no network in tests');
};

beforeAll(async () => {
  store = new MemoryStore({ now: () => NOW });
  await seedStore(store, NOW, { historyDays: 28 });
  app = await buildServer({ config: loadConfig({ ADMIN_API_TOKEN: TOKEN }), store, now: () => NOW, assistantUnderstander: null, fetch: noNetwork });
});
afterAll(async () => app.close());

const ask = async (server: FastifyInstance, payload: unknown) => {
  const response = await server.inject({ method: 'POST', url: '/api/v1/assistant/query', payload: payload as object });
  return { status: response.statusCode, body: response.json() };
};

/** A stand-in for Claude that reads the words with the built-in parser and counts its calls. */
function fakeClaude(options: { fail?: boolean; place?: string } = {}): { understander: Understander; texts: string[] } {
  const texts: string[] = [];
  return {
    texts,
    understander: async (text) => {
      texts.push(text);
      if (options.fail) throw Object.assign(new Error('Claude declined the request.'), { inputTokens: 900, outputTokens: 12 });
      const query = parseRequest(text);
      return { query: options.place ? { ...query, place: options.place } : query, model: 'claude-opus-5-5', inputTokens: 1500, outputTokens: 220 };
    },
  };
}

async function claudeServer(understander: Understander, env: Record<string, string> = {}) {
  const own = new MemoryStore({ now: () => NOW });
  // These questions ask about now, so a day of history is enough.
  await seedStore(own, NOW, { historyDays: 1 });
  const server = await buildServer({ config: loadConfig({ ...CLAUDE_ON, ...env }), store: own, now: () => NOW, assistantUnderstander: understander, fetch: noNetwork });
  return { server, store: own };
}

describe('Ask MoveAU with the built-in parser', () => {
  it('finds the best car park for a time, as an estimate', async () => {
    const { status, body } = await ask(app, { text: 'Where can I park at Tallawong at 8am tomorrow?' });
    expect(status).toBe(200);
    const data = body.data;
    expect(data.engine).toBe('rules');
    expect(data.status).toBe('ANSWERED');
    expect(data.understood).toMatchObject({ intent: 'find_parking', placeSource: 'named', time: '8:00 am tomorrow' });
    expect(data.best).toMatchObject({ kind: 'parking', best: true, synthetic: true });
    expect(data.answer).toMatch(/estimate from past days, not a live count/);
    expect(data.speech).toMatch(/This is demonstration data, not live\.$/);
    expect(body.meta.containsSyntheticData).toBe(true);
  });

  it('ranks fuel by the cost of the fill including the detour', async () => {
    const { body } = await ask(app, { text: 'cheapest E10 near Castle Hill', defaults: { litres: 40 } });
    expect(body.data.understood).toMatchObject({ intent: 'cheapest_fuel', fuelType: 'E10', litres: 40 });
    expect(body.data.answer).toContain('Filling 40 L comes to about $');
    expect(body.data.options.length).toBeGreaterThan(1);
  });

  it('plans a trip from the demo home, with every way to go', async () => {
    const { body } = await ask(app, { text: 'Fastest way to Martin Place' });
    expect(body.data.understood).toMatchObject({ intent: 'plan_trip', priority: 'fastest', originSource: 'demo_home', place: { name: 'Martin Place' } });
    expect(body.data.best.kind).toBe('journey');
    expect(body.data.answer).toMatch(/^From Rouse Hill Station to Martin Place\. Fastest: .+ Other ways: /);
    expect(body.data.trip.modes).toHaveLength(6);
    expect(body.data.notices.join(' ')).toContain('the demo home');
  });

  it('plans a trip between two named places, with delays, fuel, food and parking', async () => {
    const { body } = await ask(app, { text: 'From Castle Hill to Chatswood', food: { diets: ['vegetarian'], likes: ['thai'] } });
    const data = body.data;
    expect(data.understood).toMatchObject({ intent: 'plan_trip', originSource: 'named', origin: { name: 'Castle Hill' }, place: { name: 'Chatswood' } });
    expect(data.answer).toMatch(/Heads up: .*Trackwork/);
    // Said aloud it is shorter, as a person would say it; the detail stays on screen.
    expect(data.speech).toMatch(/^From Castle Hill to Chatswood, your best option is public transport: about \d+ minutes and .+\. .+ takes about .+\. Heads up: Trackwork/);
    expect(data.speech).toMatch(/on screen\. This is demonstration data, not live\.$/);
    expect(data.speech.length).toBeLessThan(data.answer.length);
    expect(data.trip.food.preferencesUsed).toBe(true);
    expect(data.trip.parking.options.length).toBeGreaterThan(0);
  });

  it('hears eating preferences and hands them back for the device to keep', async () => {
    const { body } = await ask(app, { text: "I'm vegetarian and I love Thai but I don't eat seafood" });
    expect(body.data).toMatchObject({ status: 'ANSWERED', understood: { intent: 'set_food_preferences' } });
    expect(body.data.preferences).toEqual({ diets: ['vegetarian'], likes: ['thai'], avoid: ['seafood'], maxPriceLevel: null });
    expect(body.data.answer).toContain('kept on this device only');
  });

  it('lists traffic incidents with closures first', async () => {
    const { body } = await ask(app, { text: 'Any traffic near Glenhaven?' });
    expect(body.data.status).toBe('ANSWERED');
    expect(body.data.notices).toContain('Only incidents reported by connected providers are listed. A short list does not guarantee clear roads.');
  });

  it('uses the shared location, and the demo home only when there is none', async () => {
    const shared = await ask(app, { text: 'where can I park', near: { lng: 150.906022, lat: -33.69163 } });
    expect(shared.body.data.understood.placeSource).toBe('your_location');
    const none = await ask(app, { text: 'where can I park' });
    expect(none.body.data.understood.placeSource).toBe('demo_home');
    expect(none.body.data.notices.join(' ')).toContain('the demo home');
  });

  it('says plainly when it does not know a place or a request', async () => {
    expect((await ask(app, { text: 'parking at Bondi' })).body.data.status).toBe('UNKNOWN_PLACE');
    const unknown = (await ask(app, { text: 'tell me a joke' })).body.data;
    expect(unknown.status).toBe('NOT_UNDERSTOOD');
    expect(unknown.suggestions.length).toBeGreaterThan(0);
  });

  it('rejects empty, overlong and out-of-area requests', async () => {
    expect((await ask(app, { text: '' })).status).toBe(400);
    expect((await ask(app, { text: '   ' })).status).toBe(400);
    expect((await ask(app, { text: 'x'.repeat(301) })).status).toBe(400);
    expect((await ask(app, { text: 'parking', near: { lng: -0.12, lat: 51.5 } })).status).toBe(400);
    expect((await ask(app, { text: 'parking', extra: true })).status).toBe(400);
  });

  it('reports Claude as switched off in the provider list', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/providers' });
    const claude = response.json().data.find((p: { id: string }) => p.id === 'anthropic-claude');
    expect(claude.status).toBe('DISABLED');
    expect(JSON.stringify(response.json())).not.toContain('ANTHROPIC_API_KEY');
  });
});

describe('Ask MoveAU with Claude', () => {
  it('uses Claude when everything allows it, and meters requests and tokens', async () => {
    const claude = fakeClaude();
    const { server } = await claudeServer(claude.understander);
    const { body } = await ask(server, { text: '  parking  at   Tallawong ', near: { lng: 150.9, lat: -33.7 } });
    expect(body.data.engine).toBe('claude');
    // Claude gets the words only, tidied; never the location.
    expect(claude.texts).toEqual(['parking at Tallawong']);
    const usage = await server.inject({ method: 'GET', url: '/api/v1/admin/api-usage', headers: { authorization: `Bearer ${TOKEN}` } });
    const lines = Object.fromEntries(usage.json().data.lines.map((line: { sku: string; units: number }) => [line.sku, line.units]));
    expect(lines).toMatchObject({ 'anthropic-assistant-request': 1, 'anthropic-claude-opus-5-5-input': 1500, 'anthropic-claude-opus-5-5-output': 220 });
    const cost = usage.json().data.lines.find((line: { sku: string }) => line.sku === 'anthropic-claude-opus-5-5-input').billing;
    // 1,500 tokens at US$4 per million is US$0.006, billed to the cent.
    expect(cost).toMatchObject({ currency: 'USD', amount: '0.01' });
    await server.close();
  });

  it('answers a place Claude names that MoveAU does not know honestly', async () => {
    const { server } = await claudeServer(fakeClaude({ place: 'Bondi Beach' }).understander);
    const { body } = await ask(server, { text: 'parking at the beach' });
    expect(body.data).toMatchObject({ engine: 'claude', status: 'UNKNOWN_PLACE' });
    await server.close();
  });

  it('falls back to the built-in parser when Claude fails, and still meters the tokens spent', async () => {
    const { server, store: own } = await claudeServer(fakeClaude({ fail: true }).understander);
    const { status, body } = await ask(server, { text: 'cheapest diesel near Kellyville' });
    expect(status).toBe(200);
    expect(body.data.engine).toBe('rules');
    expect(body.data.understood.fuelType).toBe('DL');
    expect(body.data.notices).toContain('AI understanding was unavailable, so the built-in parser answered.');
    const usage = await own.usageSince('2026-12-01');
    expect(usage.find((row) => row.sku === 'anthropic-assistant-request')).toMatchObject({ requests: 1, failed: 1 });
    expect(usage.find((row) => row.sku === 'anthropic-claude-opus-5-5-input')?.requests).toBe(900);
    await server.close();
  });

  it('stops calling Claude once the monthly request cap is reached', async () => {
    const claude = fakeClaude();
    const { server } = await claudeServer(claude.understander, { AI_ASSISTANT_MONTHLY_REQUEST_LIMIT: '2' });
    const engines = [];
    for (let i = 0; i < 4; i += 1) engines.push((await ask(server, { text: 'parking at Norwest' })).body.data.engine);
    expect(engines).toEqual(['claude', 'claude', 'rules', 'rules']);
    expect(claude.texts).toHaveLength(2);
    await server.close();
  });

  it.each([
    ['the assistant flag is off', { ENABLE_AI_ASSISTANT: 'false' }],
    ['paid APIs are off', { ENABLE_PAID_APIS: 'false' }],
    ['no budget is approved', { MONTHLY_API_BUDGET_AUD: '0' }],
    ['the model has no price in the register', { AI_ASSISTANT_MODEL: 'claude-unknown-model' }],
  ])('never calls Claude when %s', async (_why, env) => {
    const claude = fakeClaude();
    const { server, store: own } = await claudeServer(claude.understander, env);
    const { body } = await ask(server, { text: 'parking at Norwest' });
    expect(body.data.engine).toBe('rules');
    expect(claude.texts).toEqual([]);
    expect((await own.usageSince('2026-12-01')).filter((row) => row.providerId === 'anthropic-claude')).toEqual([]);
    await server.close();
  });
});

describe('limits', () => {
  it('limits questions per minute, while its own reads of other endpoints are not counted', async () => {
    const own = new MemoryStore({ now: () => NOW });
    // Estimates for a time need about four weeks of recorded history.
    await seedStore(own, NOW, { historyDays: 28 });
    // A general limit of 3 a minute: a timed parking question makes more internal reads than that.
    const server = await buildServer({ config: loadConfig({}), store: own, now: () => NOW, rateLimitPerMinute: 3, assistantUnderstander: null });
    const first = await ask(server, { text: 'parking at Tallawong at 8am tomorrow' });
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe('ANSWERED');
    const statuses = [];
    for (let i = 0; i < 30; i += 1) statuses.push((await ask(server, { text: 'traffic near Norwest' })).status);
    expect(statuses.slice(0, 29).every((code) => code === 200)).toBe(true);
    expect(statuses[29]).toBe(429);
    await server.close();
  });
});

describe('Claude set-up', () => {
  it('is not built without a key', () => {
    expect(createClaudeUnderstander(loadConfig({ ENABLE_AI_ASSISTANT: 'true' }))).toBeNull();
  });

  it('drops values MoveAU cannot use', () => {
    const base = { intent: 'find_parking' as const, origin: 'Kellyville', via: null, stops: [' Penrith ', ''], timeKind: 'arrive' as const, food: null, fuelType: null, priority: null, parkAndRideOnly: false };
    expect(cleanQuery({ ...base, place: '  ', litres: 0, time: { hour: 25, minute: 0, dayOffset: 0 } })).toMatchObject({ place: null, litres: null, time: null });
    expect(cleanQuery({ ...base, place: ' Tallawong ', litres: 45, time: { hour: 8, minute: 15, dayOffset: 1 } })).toMatchObject({ place: 'Tallawong', litres: 45, time: { hour: 8, minute: 15, dayOffset: 1 } });
    // Trip fields only belong to trips; empty food is no food; budgets stay within 1 to 4.
    expect(cleanQuery({ ...base, place: 'Tallawong', litres: null, time: null })).toMatchObject({ origin: null, timeKind: null, food: null });
    const trip = cleanQuery({ ...base, intent: 'plan_trip', place: 'Parramatta', litres: null, time: { hour: 9, minute: 0, dayOffset: 0 }, food: { diets: ['halal'], likes: [], avoid: [], maxPriceLevel: 9 } });
    expect(trip).toMatchObject({ origin: 'Kellyville', timeKind: 'arrive', food: { diets: ['halal'], maxPriceLevel: null }, stops: ['Penrith'] });
    expect(cleanQuery({ ...base, place: 'Tallawong', litres: null, time: null }).stops).toEqual([]);
    expect(cleanQuery({ ...base, litres: null, time: null, place: null, food: { diets: [], likes: [], avoid: [], maxPriceLevel: null } }).food).toBeNull();
  });
});
