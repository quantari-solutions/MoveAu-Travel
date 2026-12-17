/**
 * Cloud hearing: a recording of what the traveller said, transcribed by a
 * speech-to-text service that knows Australian accents and place names far
 * better than the phones' own recognisers. OpenAI's transcription model (the
 * one behind ChatGPT's voice typing) and ElevenLabs Scribe take almost any
 * recording, iPhone m4a included; Google Cloud Speech-to-Text takes Opus in
 * WebM or Ogg.
 *
 * Both are paid, so this stays off until the key, ENABLE_SPOKEN_HEARING,
 * ENABLE_PAID_APIS and a budget are set, and a monthly cap on seconds of
 * audio bounds the spend.
 *
 * Privacy: the recording goes to the service, nothing else: no location, no
 * account, no device details. Nothing is kept once the words are back. Logs
 * carry counts and timings only, never the words or the audio.
 */

export type SpokenHearingProvider = 'openai' | 'elevenlabs' | 'google';

export interface SpokenHearingOptions {
  provider: SpokenHearingProvider;
  apiKey: string;
  /** OpenAI: gpt-4o-transcribe (default), gpt-4o-mini-transcribe, whisper-1. ElevenLabs: scribe_v2 (default), scribe_v1. Google: latest_short (default) or default. */
  model?: string;
  /** Seconds of audio allowed per calendar month (UTC); 0 stops it. */
  monthlySeconds: number;
  fetch: typeof fetch;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
}

export interface Heard {
  /** What was said, most likely reading. Empty when nothing was heard. */
  text: string;
  /** Other readings, most likely first (Google offers some; ElevenLabs one). */
  alternatives: string[];
  provider: SpokenHearingProvider;
  model: string;
}

/** The longest recording accepted, in seconds, and in bytes: one spoken request, not a dictation. */
export const MAX_HEARING_SECONDS = 30;
export const MAX_HEARING_BYTES = 2 * 1024 * 1024;

export const DEFAULT_HEARING_MODEL: Record<SpokenHearingProvider, string> = { openai: 'gpt-4o-transcribe', elevenlabs: 'scribe_v2', google: 'latest_short' };
/** The model each provider is retried with when the configured one is refused (an account without the newer model). */
const FALLBACK_HEARING_MODEL: Record<SpokenHearingProvider, string | null> = { openai: 'whisper-1', elevenlabs: 'scribe_v1', google: 'default' };

export class SpokenHearingError extends Error {
  /** Set when the provider refused the request in a way that may mean the model is not available to the account. */
  modelRefused = false;
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
    this.name = 'SpokenHearingError';
  }
}

/** Google's name for the recording's encoding, or null for one it cannot take. */
export function googleEncoding(contentType: string): { encoding: 'WEBM_OPUS' | 'OGG_OPUS' | 'MP3' | 'FLAC' | 'LINEAR16'; sampleRateHertz?: number } | null {
  const type = contentType.toLowerCase().split(';')[0]!.trim();
  if (type === 'audio/webm' || type === 'video/webm') return { encoding: 'WEBM_OPUS', sampleRateHertz: 48_000 };
  if (type === 'audio/ogg' || type === 'application/ogg') return { encoding: 'OGG_OPUS', sampleRateHertz: 48_000 };
  if (type === 'audio/mpeg' || type === 'audio/mp3') return { encoding: 'MP3' };
  if (type === 'audio/flac') return { encoding: 'FLAC' };
  if (type === 'audio/wav' || type === 'audio/x-wav' || type === 'audio/wave') return { encoding: 'LINEAR16' };
  return null;
}

/** A file name with the extension the recording's type suggests, for a multipart upload. */
export function fileNameFor(contentType: string): string {
  const type = contentType.toLowerCase().split(';')[0]!.trim();
  const extension = type.includes('webm') ? 'webm' : type.includes('mp4') || type.includes('m4a') || type.includes('aac') ? 'm4a' : type.includes('ogg') ? 'ogg' : type.includes('wav') ? 'wav' : type.includes('mpeg') || type.includes('mp3') ? 'mp3' : type.includes('flac') ? 'flac' : 'audio';
  return `said.${extension}`;
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Words the transcriber is primed with, so Sydney place names come out spelt
 * right ("Tallawong", not "tall a wrong"). Fixed text: nothing about the traveller.
 */
export const HEARING_HINT =
  'Someone in Sydney, Australia, saying where they want to go, sometimes by car or public transport. Places like Parramatta, Schofields, Tallawong, Bella Vista, Kellyville, Rouse Hill, Castle Hill, Blacktown, Burwood, Chatswood, Strathfield, Liverpool, Penrith, Wynyard, Circular Quay, Westmead.';

export class SpokenHearing {
  private month = '';
  private secondsThisMonth = 0;
  private modelInUse: string;

  constructor(private readonly options: SpokenHearingOptions) {
    this.modelInUse = options.model?.trim() || DEFAULT_HEARING_MODEL[options.provider];
  }

  get provider(): SpokenHearingProvider {
    return this.options.provider;
  }

  get model(): string {
    return this.modelInUse;
  }

  /** How much of the month's allowance is used; for the status endpoint and tests. */
  usage(): { month: string; seconds: number; limit: number } {
    this.rollMonth();
    return { month: this.month, seconds: this.secondsThisMonth, limit: this.options.monthlySeconds };
  }

  private rollMonth(): void {
    const month = new Date((this.options.now ?? Date.now)()).toISOString().slice(0, 7);
    if (month !== this.month) {
      this.month = month;
      this.secondsThisMonth = 0;
    }
  }

  /**
   * Transcribes one recording. `seconds` is how long it is, as the app
   * measured it; it counts against the month and is capped, so a wrong figure
   * can only shorten the allowance.
   */
  async hear(audio: Buffer, contentType: string, seconds: number): Promise<Heard> {
    if (!audio.length) throw new SpokenHearingError(400, 'EmptyAudio', 'There is no recording to transcribe.');
    if (audio.length > MAX_HEARING_BYTES) throw new SpokenHearingError(413, 'AudioTooLong', 'The recording is too long. Say one request at a time.');
    const length = Math.min(MAX_HEARING_SECONDS, Math.max(1, Math.ceil(Number.isFinite(seconds) ? seconds : MAX_HEARING_SECONDS)));
    this.rollMonth();
    if (this.secondsThisMonth + length > this.options.monthlySeconds) {
      throw new SpokenHearingError(503, 'MonthlyCapReached', 'This month’s allowance for cloud hearing is used up; the phone’s own recogniser listens instead.');
    }
    const started = (this.options.now ?? Date.now)();
    try {
      const heard = await this.ask(audio, contentType, this.modelInUse);
      this.secondsThisMonth += length;
      this.options.log?.({ event: 'spoken-hearing', provider: this.options.provider, model: this.modelInUse, ok: true, seconds: length, bytes: audio.length, words: heard.text ? heard.text.split(' ').length : 0, ms: (this.options.now ?? Date.now)() - started });
      return heard;
    } catch (error) {
      const failure = error instanceof SpokenHearingError ? error : new SpokenHearingError(502, 'HearingUnavailable', 'Cloud hearing did not answer; the phone’s own recogniser listens instead.');
      this.options.log?.({ event: 'spoken-hearing', provider: this.options.provider, model: this.modelInUse, ok: false, seconds: length, bytes: audio.length, code: failure.code, status: error instanceof SpokenHearingError ? error.status : null, ms: (this.options.now ?? Date.now)() - started });
      throw failure;
    }
  }

  /** Asks the provider; a model the account cannot use is swapped for the fallback once, for this and later requests. */
  private async ask(audio: Buffer, contentType: string, model: string): Promise<Heard> {
    try {
      const provider = this.options.provider;
      return provider === 'openai' ? await this.openAi(audio, contentType, model) : provider === 'google' ? await this.google(audio, contentType, model) : await this.elevenLabs(audio, contentType, model);
    } catch (error) {
      const fallback = FALLBACK_HEARING_MODEL[this.options.provider];
      const refused = error instanceof SpokenHearingError && error.modelRefused;
      if (refused && fallback && model !== fallback) {
        this.options.log?.({ event: 'spoken-hearing-model-fallback', provider: this.options.provider, from: model, to: fallback });
        this.modelInUse = fallback;
        return this.ask(audio, contentType, fallback);
      }
      throw error;
    }
  }

  private async openAi(audio: Buffer, contentType: string, model: string): Promise<Heard> {
    const form = new FormData();
    form.set('model', model);
    form.set('language', 'en');
    form.set('prompt', HEARING_HINT);
    form.set('response_format', 'json');
    form.set('file', new Blob([new Uint8Array(audio)], { type: contentType.split(';')[0]!.trim() || 'application/octet-stream' }), fileNameFor(contentType));
    const response = await this.options.fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.options.apiKey}`, Accept: 'application/json' },
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      const refused = response.status === 400 || response.status === 403 || response.status === 404;
      throw Object.assign(new SpokenHearingError(response.status === 429 ? 503 : 502, `OpenAiHttp${response.status}`, 'Cloud hearing did not answer.'), { modelRefused: refused });
    }
    const body = (await response.json()) as { text?: string };
    // A spoken destination is not a sentence: drop the full stop the model adds.
    const text = tidy(body.text ?? '').replace(/[.!?]+$/, '');
    return { text, alternatives: text ? [text] : [], provider: 'openai', model };
  }

  private async elevenLabs(audio: Buffer, contentType: string, model: string): Promise<Heard> {
    const form = new FormData();
    form.set('model_id', model);
    form.set('language_code', 'en');
    form.set('tag_audio_events', 'false');
    form.set('diarize', 'false');
    form.set('file', new Blob([new Uint8Array(audio)], { type: contentType.split(';')[0]!.trim() || 'application/octet-stream' }), fileNameFor(contentType));
    const response = await this.options.fetch('https://api.elevenlabs.io/v1/speech-to-text', {
      method: 'POST',
      headers: { 'xi-api-key': this.options.apiKey, Accept: 'application/json' },
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      const refused = response.status === 400 || response.status === 404 || response.status === 422;
      throw Object.assign(new SpokenHearingError(response.status === 429 ? 503 : 502, `ElevenLabsHttp${response.status}`, 'Cloud hearing did not answer.'), { modelRefused: refused });
    }
    const body = (await response.json()) as { text?: string };
    const text = tidy(body.text ?? '');
    return { text, alternatives: text ? [text] : [], provider: 'elevenlabs', model };
  }

  private async google(audio: Buffer, contentType: string, model: string): Promise<Heard> {
    const encoding = googleEncoding(contentType);
    if (!encoding) throw new SpokenHearingError(415, 'UnsupportedAudio', 'Google Cloud Speech-to-Text cannot take this recording format.');
    const response = await this.options.fetch(`https://speech.googleapis.com/v1/speech:recognize?key=${encodeURIComponent(this.options.apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: { ...encoding, languageCode: 'en-AU', alternativeLanguageCodes: ['en-IN', 'en-GB', 'en-US'], maxAlternatives: 3, enableAutomaticPunctuation: true, ...(model === 'default' ? {} : { model, useEnhanced: true }) },
        audio: { content: audio.toString('base64') },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      throw Object.assign(new SpokenHearingError(response.status === 429 ? 503 : 502, `GoogleHttp${response.status}`, 'Cloud hearing did not answer.'), { modelRefused: response.status === 400 });
    }
    const body = (await response.json()) as { results?: Array<{ alternatives?: Array<{ transcript?: string; confidence?: number }> }> };
    const results = body.results ?? [];
    // Each result is a stretch of speech; the best reading of each joined is the request, and the second readings give the alternatives.
    const reading = (index: number) => tidy(results.map((result) => result.alternatives?.[index]?.transcript ?? result.alternatives?.[0]?.transcript ?? '').join(' '));
    const text = reading(0);
    const alternatives = [...new Set([text, reading(1), reading(2)].filter(Boolean))];
    return { text, alternatives, provider: 'google', model };
  }
}

