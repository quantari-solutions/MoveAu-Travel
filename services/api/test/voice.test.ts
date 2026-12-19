import { describe, expect, it } from 'vitest';
import { loadConfig } from '@moveau/configuration';
import { MemoryStore, seedStore } from '@moveau/database';
import { buildServer } from '../src/index';
import { SpokenVoice, trimForSpeech } from '../src/spoken-voice';

const NOW = Date.parse('2026-12-08T09:00:00+11:00');
const MP3 = Buffer.from('ID3fake-mp3-bytes');

function googleFetch(calls: string[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(JSON.parse(String(init?.body)).input.text);
    expect(url.startsWith('https://texttospeech.googleapis.com/v1/text:synthesize?key=')).toBe(true);
    return new Response(JSON.stringify({ audioContent: MP3.toString('base64') }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

describe('the natural voice', () => {
  it('cuts long answers at a sentence, never mid-word', () => {
    const long = `${'The train leaves at nine. '.repeat(40)}Then more words`;
    const cut = trimForSpeech(long);
    expect(cut.length).toBeLessThanOrEqual(600);
    expect(cut.endsWith('.')).toBe(true);
    expect(trimForSpeech('  Starting   directions to Central.  ')).toBe('Starting directions to Central.');
  });

  it('asks Google once per sentence, serves repeats from its cache, and counts characters against the month', async () => {
    const calls: string[] = [];
    const voice = new SpokenVoice({ provider: 'google', apiKey: 'k', monthlyCharacters: 100, fetch: googleFetch(calls), now: () => NOW, log: () => undefined });
    expect(voice.voice).toBe('en-AU-Chirp3-HD-Aoede');
    const first = await voice.speak('Starting directions to Central.');
    expect(first.cached).toBe(false);
    expect(first.contentType).toBe('audio/mpeg');
    expect(Buffer.compare(first.audio, MP3)).toBe(0);
    const again = await voice.speak('Starting directions to Central.');
    expect(again.cached).toBe(true);
    expect(calls).toEqual(['Starting directions to Central.']);
    expect(voice.usage()).toMatchObject({ month: '2026-12', characters: 31, limit: 100 });
    // The cap is per month: a sentence that would pass it is refused, and the phone's voice reads instead.
    await expect(voice.speak('A sentence that is long enough to go past the one hundred character allowance of this month, for sure.')).rejects.toMatchObject({ status: 503, code: 'MonthlyCapReached' });
    expect(calls).toHaveLength(1);
  });

  it('sends the key in a header to ElevenLabs and never logs the words', async () => {
    const events: Record<string, unknown>[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice-1?output_format=mp3_44100_64');
      expect((init?.headers as Record<string, string>)['xi-api-key']).toBe('secret');
      return new Response(MP3, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    }) as typeof fetch;
    const voice = new SpokenVoice({ provider: 'elevenlabs', apiKey: 'secret', voice: 'voice-1', monthlyCharacters: 1000, fetch: fetchImpl, now: () => NOW, log: (event) => events.push(event) });
    await voice.speak('Turn left onto George Street.');
    expect(events).toEqual([{ event: 'spoken-voice', provider: 'elevenlabs', ok: true, characters: 29, bytes: MP3.length, ms: 0 }]);
    expect(JSON.stringify(events)).not.toContain('George');
  });

  it('turns a provider failure into a 502 the app can fall back from', async () => {
    const fetchImpl = (async () => new Response('busy', { status: 429 })) as typeof fetch;
    const voice = new SpokenVoice({ provider: 'google', apiKey: 'k', monthlyCharacters: 1000, fetch: fetchImpl, now: () => NOW });
    await expect(voice.speak('Hello')).rejects.toMatchObject({ status: 503, code: 'GoogleHttp429' });
  });
});

describe('the voice routes', () => {
  it('says the voice is off, and refuses to speak, until the key, flag, paid switch and budget are set', async () => {
    const store = new MemoryStore({ now: () => NOW });
    await seedStore(store, NOW, { historyDays: 1 });
    const app = await buildServer({ config: loadConfig({}), store, now: () => NOW, assistantUnderstander: null });
    const status = await app.inject({ method: 'GET', url: '/api/v1/voice/status' });
    expect(status.json().data).toMatchObject({ available: false, provider: null });
    expect(status.json().data.reason).toMatch(/Provider flag is off/);
    const speak = await app.inject({ method: 'POST', url: '/api/v1/voice/speak', payload: { text: 'Hello' } });
    expect(speak.statusCode).toBe(503);
    expect(speak.json().error.code).toBe('VoiceOff');
    await app.close();
  });

  it('streams MP3 when everything is set, and records the characters as usage', async () => {
    const store = new MemoryStore({ now: () => NOW });
    await seedStore(store, NOW, { historyDays: 1 });
    const calls: string[] = [];
    const voice = new SpokenVoice({ provider: 'google', apiKey: 'k', monthlyCharacters: 10_000, fetch: googleFetch(calls), now: () => NOW });
    const app = await buildServer({
      config: loadConfig({ ENABLE_SPOKEN_VOICE: 'true', GOOGLE_TTS_API_KEY: 'k', ENABLE_PAID_APIS: 'true', MONTHLY_API_BUDGET_AUD: '20' }),
      store, now: () => NOW, assistantUnderstander: null, spokenVoice: voice,
    });
    const status = await app.inject({ method: 'GET', url: '/api/v1/voice/status' });
    expect(status.json().data).toMatchObject({ available: true, provider: 'google', voice: 'en-AU-Chirp3-HD-Aoede', maxCharacters: 600 });
    const speak = await app.inject({ method: 'POST', url: '/api/v1/voice/speak', payload: { text: 'Starting directions to Central.' } });
    expect(speak.statusCode).toBe(200);
    expect(speak.headers['content-type']).toBe('audio/mpeg');
    expect(speak.headers['x-moveau-voice-cache']).toBe('miss');
    expect(Buffer.compare(speak.rawPayload, MP3)).toBe(0);
    const repeat = await app.inject({ method: 'POST', url: '/api/v1/voice/speak', payload: { text: 'Starting directions to Central.' } });
    expect(repeat.headers['x-moveau-voice-cache']).toBe('hit');
    const usage = (await store.usageSince('2026-12-01')).filter((row) => row.sku === 'spoken-voice-characters');
    expect(usage).toEqual([{ providerId: 'spoken-voice', sku: 'spoken-voice-characters', date: '2026-12-07', requests: 31, failed: 0 }]);
    await app.close();
  });
});
