import { describe, expect, it } from 'vitest';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore } from '@moveau/database';
import { buildServer } from '../src/index';
import { issueBody, scrub } from '../src/routes/reports';

const NOW = Date.parse('2026-12-07T22:00:00.000Z');
const FAKE_TOKEN = 'github_pat_test_only_not_real';

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: { title: string; body: string; labels?: string[] };
}

async function server(env: Record<string, string>, reply: (sent: Sent, attempt: number) => Response) {
  const sent: Sent[] = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const item = { url: String(input), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) };
    sent.push(item);
    return reply(item, sent.length);
  }) as typeof fetch;
  const app = await buildServer({ config: loadConfig(env), store: new MemoryStore(), now: () => NOW, assistantUnderstander: null, fetch: fakeFetch });
  const send = async (payload: object) => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/reports', payload });
    return { status: response.statusCode, body: response.json() };
  };
  return { app, sent, send };
}

const REPORT = {
  kind: 'manual',
  appVersion: '0.2.40',
  platform: 'android',
  os: 'Android 16',
  screen: 'map',
  summary: 'The map is blank',
  note: 'It stays grey after opening.',
  errors: [{ message: 'Style failed to load', where: 'LiveMap', count: 2 }],
  requests: [{ path: '/parking/nearby?lng=151.00123&lat=-33.81789', status: 502, ms: 15000, error: 'timed out' }],
  checks: { online: true, location: 'granted' },
};

describe('problem reports', () => {
  it('logs the report and says GitHub is not set up when there is no token', async () => {
    const { app, sent, send } = await server({}, () => new Response('{}', { status: 500 }));
    const { status, body } = await send(REPORT);
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ received: true, issue: null });
    expect(body.data.githubProblem).toMatch(/GITHUB_REPORTS_TOKEN/);
    expect(sent).toHaveLength(0);
    await app.close();
  });

  it('files a labelled GitHub issue with the token, and no coordinates in it', async () => {
    const { app, sent, send } = await server({ GITHUB_REPORTS_TOKEN: FAKE_TOKEN }, () => Response.json({ number: 42, html_url: 'https://github.com/quantari-solutions/MoveAu-Travel/issues/42' }, { status: 201 }));
    const { body } = await send(REPORT);
    expect(body.data.issue).toEqual({ number: 42, url: 'https://github.com/quantari-solutions/MoveAu-Travel/issues/42' });
    expect(sent[0]!.url).toBe('https://api.github.com/repos/quantari-solutions/MoveAu-Travel/issues');
    expect(sent[0]!.headers.Authorization).toBe(`Bearer ${FAKE_TOKEN}`);
    expect(sent[0]!.body.title).toBe('App report: The map is blank');
    expect(sent[0]!.body.labels).toEqual(['app-report', 'from-app-user']);
    expect(sent[0]!.body.body).toContain('> It stays grey after opening.');
    expect(sent[0]!.body.body).toContain('/parking/nearby');
    expect(sent[0]!.body.body).not.toMatch(/151\.00123|33\.81789/);
    await app.close();
  });

  it('sends the issue again without labels when the token may not add them', async () => {
    const { app, sent, send } = await server({ GITHUB_REPORTS_TOKEN: FAKE_TOKEN }, (_sent, attempt) =>
      attempt === 1 ? Response.json({ message: 'Validation Failed' }, { status: 422 }) : Response.json({ number: 7, html_url: 'https://github.com/x/y/issues/7' }, { status: 201 }),
    );
    const { body } = await send(REPORT);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.body.labels).toBeUndefined();
    expect(body.data.issue.number).toBe(7);
    await app.close();
  });

  it('files the same automatic error once a day per app version', async () => {
    const { app, sent, send } = await server({ GITHUB_REPORTS_TOKEN: FAKE_TOKEN }, () => Response.json({ number: 9, html_url: 'https://github.com/x/y/issues/9' }, { status: 201 }));
    const automatic = { kind: 'automatic', appVersion: '0.2.40', platform: 'ios', summary: 'Error on the map', errors: [{ message: 'TypeError: x is undefined' }] };
    expect((await send(automatic)).body.data.issue.number).toBe(9);
    expect((await send(automatic)).body.data.issue).toBeNull();
    expect((await send({ ...automatic, appVersion: '0.2.41' })).body.data.issue.number).toBe(9);
    expect(sent).toHaveLength(2);
    expect(sent[0]!.body.title).toBe('App error: Error on the map');
    expect(sent[0]!.body.labels).toEqual(['app-report', 'automatic']);
    await app.close();
  });

  it('rejects reports with unexpected fields or no summary', async () => {
    const { app, send } = await server({}, () => new Response('{}'));
    expect((await send({ ...REPORT, location: { lat: -33.8, lng: 151 } })).status).toBe(400);
    expect((await send({ ...REPORT, summary: '' })).status).toBe(400);
    await app.close();
  });

  it('strips query strings and coordinates, and escapes the issue text', () => {
    expect(scrub('/trips/plan?from=-33.81789,151.00123')).toBe('/trips/plan');
    expect(scrub('Failed near -33.81789 151.00123')).toBe('Failed near … …');
    const body = issueBody({ ...REPORT, kind: 'manual', summary: 'x', note: '<script>alert(1)</script>\nsecond line', checks: { 'a|b': 'c\nd' } } as never, '2026-12-07T22:00:00.000Z');
    expect(body).not.toContain('<script>');
    expect(body).toContain('> second line');
    expect(body).toContain('| a b | c d |');
  });
});

describe('in-app updates', () => {
  it('reads the newest Android and iPhone builds, and only offers downloads from this repository', async () => {
    const seen: string[] = [];
    const fakeFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      seen.push(url);
      if (url.endsWith('/android-version.json')) {
        return Response.json({ version: '0.2.40', build: 40, url: 'https://evil.example/MoveAU.apk', sha256: 'A'.repeat(64), size: 18_000_000, publishedAt: '2026-12-08T04:00:00Z' });
      }
      return Response.json({ apps: [{ version: '0.2.40', versions: [{ version: '0.2.40', buildVersion: '40', date: '2026-12-08T04:05:00Z' }] }] });
    }) as typeof fetch;
    const app = await buildServer({ config: loadConfig({}), store: new MemoryStore(), now: () => NOW, assistantUnderstander: null, fetch: fakeFetch });
    const response = await app.inject({ method: 'GET', url: '/api/v1/app/latest' });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({
      android: { version: '0.2.40', build: 40, url: 'https://github.com/quantari-solutions/MoveAu-Travel/releases/download/android-test/MoveAU-Test.apk', sha256: 'a'.repeat(64), size: 18_000_000, publishedAt: '2026-12-08T04:00:00Z' },
      ios: { version: '0.2.40', build: 40, sourceUrl: 'https://github.com/quantari-solutions/MoveAu-Travel/releases/download/sideload/source.json', publishedAt: '2026-12-08T04:05:00Z' },
    });
    // Cached for five minutes.
    await app.inject({ method: 'GET', url: '/api/v1/app/latest' });
    expect(seen).toHaveLength(2);
    await app.close();
  });

  it('answers with nothing rather than failing when GitHub cannot be reached', async () => {
    const app = await buildServer({ config: loadConfig({}), store: new MemoryStore(), now: () => NOW, assistantUnderstander: null, fetch: (async () => { throw new TypeError('fetch failed'); }) as typeof fetch });
    const response = await app.inject({ method: 'GET', url: '/api/v1/app/latest' });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({ android: null, ios: null });
    await app.close();
  });
});
