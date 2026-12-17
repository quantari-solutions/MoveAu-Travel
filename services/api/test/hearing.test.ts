import { describe, expect, it } from 'vitest';
import { hearingChoice, loadConfig } from '@moveau/configuration';
import { MemoryStore, seedStore } from '@moveau/database';
import { buildServer } from '../src/index';
import { HEARING_HINT, SpokenHearing, fileNameFor, googleEncoding } from '../src/spoken-hearing';
import { createSpokenHearing } from '../src/server';
import { SpokenVoice } from '../src/spoken-voice';

const NOW = Date.parse('2026-12-12T09:00:00+11:00');
const WEBM = Buffer.from('\x1aE\xdf\xa3fake-webm-opus-bytes', 'binary');

describe('cloud hearing', () => {
  it('sends the recording to ElevenLabs Scribe as a file with the key in a header, and never logs the words', async () => {
    const events: Record<string, unknown>[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.elevenlabs.io/v1/speech-to-text');
      expect((init?.headers as Record<string, string>)['xi-api-key']).toBe('secret');
      const form = init?.body as FormData;
      expect(form.get('model_id')).toBe('scribe_v2');
      expect(form.get('language_code')).toBe('en');
      const file = form.get('file') as File;
      expect(file.name).toBe('said.webm');
      expect(file.size).toBe(WEBM.length);
      return new Response(JSON.stringify({ language_code: 'eng', text: '  Take me to Chatkazz in Harris Park, then from there to Parramatta. ' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const hearing = new SpokenHearing({ provider: 'elevenlabs', apiKey: 'secret', monthlySeconds: 600, fetch: fetchImpl, now: () => NOW, log: (event) => events.push(event) });
    const heard = await hearing.hear(WEBM, 'audio/webm;codecs=opus', 6.4);
    expect(heard).toEqual({ text: 'Take me to Chatkazz in Harris Park, then from there to Parramatta.', alternatives: ['Take me to Chatkazz in Harris Park, then from there to Parramatta.'], provider: 'elevenlabs', model: 'scribe_v2' });
    expect(events).toEqual([{ event: 'spoken-hearing', provider: 'elevenlabs', model: 'scribe_v2', ok: true, seconds: 7, bytes: WEBM.length, words: 12, ms: 0 }]);
    expect(JSON.stringify(events)).not.toContain('Parramatta');
    expect(hearing.usage()).toEqual({ month: '2026-12', seconds: 7, limit: 600 });
  });

  it('sends an iPhone recording to OpenAI (as in ChatGPT) with Sydney place hints, and drops the trailing full stop', async () => {
    const M4A = Buffer.from('fake-m4a-bytes');
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.openai.com/v1/audio/transcriptions');
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
      const form = init?.body as FormData;
      expect(form.get('model')).toBe('gpt-4o-transcribe');
      expect(form.get('language')).toBe('en');
      expect(form.get('prompt')).toBe(HEARING_HINT);
      expect((form.get('file') as File).name).toBe('said.m4a');
      return new Response(JSON.stringify({ text: ' Drive to Tallawong station. ' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const hearing = new SpokenHearing({ provider: 'openai', apiKey: 'sk-test', monthlySeconds: 600, fetch: fetchImpl, now: () => NOW });
    expect(await hearing.hear(M4A, 'audio/mp4', 3)).toEqual({ text: 'Drive to Tallawong station', alternatives: ['Drive to Tallawong station'], provider: 'openai', model: 'gpt-4o-transcribe' });
  });

  it('falls back to whisper-1 when the account cannot use gpt-4o-transcribe', async () => {
    const models: string[] = [];
    const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
      const model = String((init?.body as FormData).get('model'));
      models.push(model);
      if (model === 'gpt-4o-transcribe') return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ text: 'Bella Vista' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const hearing = new SpokenHearing({ provider: 'openai', apiKey: 'k', monthlySeconds: 600, fetch: fetchImpl, now: () => NOW });
    expect((await hearing.hear(WEBM, 'audio/webm', 2)).model).toBe('whisper-1');
    expect(models).toEqual(['gpt-4o-transcribe', 'whisper-1']);
  });

  it('picks OpenAI first when its key is set, then ElevenLabs, then Google; hearing is on unless switched off', () => {
    expect(loadConfig({}).ENABLE_SPOKEN_HEARING).toBe(true);
    expect(hearingChoice(loadConfig({}))).toMatchObject({ provider: 'openai', key: null, keyName: 'OPENAI_API_KEY' });
    expect(hearingChoice(loadConfig({ OPENAI_API_KEY: 'o', ELEVENLABS_API_KEY: 'e' }))).toMatchObject({ provider: 'openai', key: 'o' });
    expect(hearingChoice(loadConfig({ ELEVENLABS_API_KEY: 'e', GOOGLE_TTS_API_KEY: 'g' }))).toMatchObject({ provider: 'elevenlabs', key: 'e' });
    expect(hearingChoice(loadConfig({ GOOGLE_TTS_API_KEY: 'g' }))).toMatchObject({ provider: 'google', key: 'g' });
    expect(hearingChoice(loadConfig({ SPOKEN_HEARING_PROVIDER: 'google', OPENAI_API_KEY: 'o', GOOGLE_SPEECH_API_KEY: 's' }))).toMatchObject({ provider: 'google', key: 's' });
    expect(createSpokenHearing(loadConfig({}), fetch, () => undefined)).toBeNull();
    expect(createSpokenHearing(loadConfig({ OPENAI_API_KEY: 'o' }), fetch, () => undefined)?.provider).toBe('openai');
  });

  it('falls back to scribe_v1 when the account cannot use the newer model, and keeps using it', async () => {
    const models: string[] = [];
    const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
      const model = String((init?.body as FormData).get('model_id'));
      models.push(model);
      if (model === 'scribe_v2') return new Response(JSON.stringify({ detail: { status: 'invalid_model_id' } }), { status: 422 });
      return new Response(JSON.stringify({ text: 'Parking at Tallawong' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const hearing = new SpokenHearing({ provider: 'elevenlabs', apiKey: 'k', monthlySeconds: 600, fetch: fetchImpl, now: () => NOW });
    expect((await hearing.hear(WEBM, 'audio/webm', 3)).model).toBe('scribe_v1');
    expect((await hearing.hear(WEBM, 'audio/webm', 3)).model).toBe('scribe_v1');
    expect(models).toEqual(['scribe_v2', 'scribe_v1', 'scribe_v1']);
    expect(hearing.model).toBe('scribe_v1');
  });

  it('asks Google with the right encoding and joins the readings of each stretch of speech', async () => {
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input).startsWith('https://speech.googleapis.com/v1/speech:recognize?key=')).toBe(true);
      const body = JSON.parse(String(init?.body));
      expect(body.config).toMatchObject({ encoding: 'WEBM_OPUS', sampleRateHertz: 48_000, languageCode: 'en-AU', maxAlternatives: 3, model: 'latest_short' });
      expect(body.audio.content).toBe(WEBM.toString('base64'));
      return new Response(JSON.stringify({ results: [
        { alternatives: [{ transcript: 'Take me to Koala Living', confidence: 0.9 }, { transcript: 'Take me to Kogarah living' }] },
        { alternatives: [{ transcript: ' in Castle Hill' }] },
      ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const hearing = new SpokenHearing({ provider: 'google', apiKey: 'k', monthlySeconds: 600, fetch: fetchImpl, now: () => NOW });
    const heard = await hearing.hear(WEBM, 'audio/webm', 4);
    expect(heard.text).toBe('Take me to Koala Living in Castle Hill');
    expect(heard.alternatives).toEqual(['Take me to Koala Living in Castle Hill', 'Take me to Kogarah living in Castle Hill']);
    expect(googleEncoding('audio/mp4')).toBeNull();
    expect(fileNameFor('audio/mp4')).toBe('said.m4a');
    await expect(hearing.hear(WEBM, 'audio/mp4', 4)).rejects.toMatchObject({ status: 415, code: 'UnsupportedAudio' });
  });

  it('refuses a recording past the monthly cap, and turns a provider failure into something the app falls back from', async () => {
    const busy = (async () => new Response('busy', { status: 429 })) as typeof fetch;
    const hearing = new SpokenHearing({ provider: 'elevenlabs', apiKey: 'k', monthlySeconds: 10, fetch: busy, now: () => NOW });
    await expect(hearing.hear(WEBM, 'audio/webm', 11)).rejects.toMatchObject({ status: 503, code: 'MonthlyCapReached' });
    await expect(hearing.hear(WEBM, 'audio/webm', 5)).rejects.toMatchObject({ status: 503, code: 'ElevenLabsHttp429' });
    await expect(hearing.hear(Buffer.alloc(0), 'audio/webm', 5)).rejects.toMatchObject({ status: 400, code: 'EmptyAudio' });
  });
});

describe('the hearing route', () => {
  it('says hearing is off, and refuses a recording, until the flag, key, paid switch and budget are set', async () => {
    const store = new MemoryStore({ now: () => NOW });
    await seedStore(store, NOW, { historyDays: 1 });
    const app = await buildServer({ config: loadConfig({}), store, now: () => NOW, assistantUnderstander: null });
    const status = await app.inject({ method: 'GET', url: '/api/v1/voice/status' });
    expect(status.json().data.hearing).toMatchObject({ available: false, provider: null, maxSeconds: 30 });
    const hear = await app.inject({ method: 'POST', url: '/api/v1/voice/hear', headers: { 'content-type': 'audio/webm' }, payload: WEBM });
    expect(hear.statusCode).toBe(503);
    expect(hear.json().error.code).toBe('HearingOff');
    await app.close();
  });

  it('transcribes a raw audio body when everything is set, and records the seconds as usage', async () => {
    const store = new MemoryStore({ now: () => NOW });
    await seedStore(store, NOW, { historyDays: 1 });
    const fetchImpl = (async () => new Response(JSON.stringify({ text: 'Cheapest E10 near Castle Hill' }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
    const hearing = new SpokenHearing({ provider: 'elevenlabs', apiKey: 'k', monthlySeconds: 600, fetch: fetchImpl, now: () => NOW });
    const app = await buildServer({
      config: loadConfig({ ENABLE_SPOKEN_HEARING: 'true', ELEVENLABS_API_KEY: 'k', ENABLE_PAID_APIS: 'true', MONTHLY_API_BUDGET_AUD: '20' }),
      store, now: () => NOW, assistantUnderstander: null, spokenVoice: null, spokenHearing: hearing,
    });
    const status = await app.inject({ method: 'GET', url: '/api/v1/voice/status' });
    expect(status.json().data.hearing).toMatchObject({ available: true, provider: 'elevenlabs', model: 'scribe_v2' });
    const hear = await app.inject({ method: 'POST', url: '/api/v1/voice/hear', headers: { 'content-type': 'audio/webm;codecs=opus', 'x-moveau-audio-seconds': '4.2' }, payload: WEBM });
    expect(hear.statusCode).toBe(200);
    expect(hear.json().data).toMatchObject({ text: 'Cheapest E10 near Castle Hill', provider: 'elevenlabs' });
    const usage = (await store.usageSince('2026-12-01')).filter((row) => row.sku === 'spoken-hearing-seconds');
    expect(usage).toEqual([{ providerId: 'spoken-voice', sku: 'spoken-hearing-seconds', date: '2026-12-11', requests: 5, failed: 0 }]);
    await app.close();
  });

  it('the natural voice asks ElevenLabs for eleven_v3 and falls back to multilingual v2 when refused', async () => {
    const models: string[] = [];
    const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      models.push(body.model_id);
      if (body.model_id === 'eleven_v3') {
        expect(body.voice_settings).toEqual({ stability: 0.5, similarity_boost: 0.8, use_speaker_boost: true });
        return new Response('no', { status: 400 });
      }
      return new Response(Buffer.from('ID3mp3'), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    }) as typeof fetch;
    const voice = new SpokenVoice({ provider: 'elevenlabs', apiKey: 'k', monthlyCharacters: 1000, fetch: fetchImpl, now: () => NOW });
    expect(voice.model).toBe('eleven_v3');
    await voice.speak('Hello there.');
    await voice.speak('Second line.');
    expect(models).toEqual(['eleven_v3', 'eleven_multilingual_v2', 'eleven_multilingual_v2']);
    expect(voice.model).toBe('eleven_multilingual_v2');
  });
});
