import { createHash } from 'node:crypto';

/**
 * A natural, human-sounding voice for the answers MoveAU reads aloud. The
 * phones' built-in voices are small and sound robotic; a neural voice from
 * Google Cloud Text-to-Speech or ElevenLabs sounds like a person. Both are
 * paid, so this stays off until the key, ENABLE_SPOKEN_VOICE, ENABLE_PAID_APIS
 * and a budget are set, and a monthly character cap bounds the spend.
 *
 * Privacy: the words of the answer go to the voice service, nothing else: no
 * location, no account, no device details. Answers are cached by their text so
 * a repeated sentence ("Starting directions to Central") is bought once. Logs
 * carry counts and timings only, never the words.
 */

export type SpokenVoiceProvider = 'google' | 'elevenlabs';

export interface SpokenVoiceOptions {
  provider: SpokenVoiceProvider;
  apiKey: string;
  /** Google: a voice name such as en-AU-Chirp3-HD-Aoede. ElevenLabs: a voice id. Empty picks the default below. */
  voice?: string;
  /** Characters allowed per calendar month (UTC); 0 stops it. */
  monthlyCharacters: number;
  /** ElevenLabs model: eleven_v3 (default, the most natural), eleven_multilingual_v2, eleven_turbo_v2_5, eleven_flash_v2_5. Google ignores it. */
  model?: string;
  fetch: typeof fetch;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
}

export interface SpokenAudio {
  audio: Buffer;
  contentType: string;
  cached: boolean;
}

/** The most answer text that is read in one go; longer answers are cut at a sentence. */
export const MAX_SPOKEN_CHARACTERS = 600;

/** Australian English voices that sound natural: Google's Chirp 3 HD "Aoede"; ElevenLabs' premade "Rachel" (any voice id can be set). */
export const DEFAULT_VOICE: Record<SpokenVoiceProvider, string> = { google: 'en-AU-Chirp3-HD-Aoede', elevenlabs: '21m00Tcm4TlvDq8ikWAM' };
/** ElevenLabs' most natural, expressive model, and the one the server falls back to when an account cannot use it. */
export const DEFAULT_ELEVENLABS_MODEL = 'eleven_v3';
const FALLBACK_ELEVENLABS_MODEL = 'eleven_multilingual_v2';

/** Voice settings that suit each ElevenLabs model: v3 takes stability only as Creative (0), Natural (0.5) or Robust (1). */
export function elevenLabsSettings(model: string): Record<string, number | boolean> {
  if (/^eleven_v3/.test(model)) return { stability: 0.5, similarity_boost: 0.8, use_speaker_boost: true };
  return { stability: 0.45, similarity_boost: 0.8, style: 0.2, use_speaker_boost: true };
}

const CACHE_ENTRIES = 300;
const CACHE_BYTES = 24 * 1024 * 1024;

export class SpokenVoiceError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
    this.name = 'SpokenVoiceError';
  }
}

/** Cuts text to the cap at a sentence end, so the voice never stops mid-word. */
export function trimForSpeech(text: string, max = MAX_SPOKEN_CHARACTERS): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const head = clean.slice(0, max);
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
  return (end > max / 3 ? head.slice(0, end + 1) : head.replace(/\s+\S*$/, '')).trim();
}

export class SpokenVoice {
  private readonly cache = new Map<string, { audio: Buffer; contentType: string }>();
  private elevenLabsModel: string;
  private cacheBytes = 0;
  private month = '';
  private charactersThisMonth = 0;

  constructor(private readonly options: SpokenVoiceOptions) {
    this.elevenLabsModel = options.model?.trim() || DEFAULT_ELEVENLABS_MODEL;
  }

  /** The ElevenLabs model in use (after any fallback); Google has one voice model per voice name. */
  get model(): string | null {
    return this.options.provider === 'elevenlabs' ? this.elevenLabsModel : null;
  }

  get provider(): SpokenVoiceProvider {
    return this.options.provider;
  }

  get voice(): string {
    return this.options.voice?.trim() || DEFAULT_VOICE[this.options.provider];
  }

  /** How much of the month's allowance is used; for the status endpoint and tests. */
  usage(): { month: string; characters: number; limit: number } {
    this.rollMonth();
    return { month: this.month, characters: this.charactersThisMonth, limit: this.options.monthlyCharacters };
  }

  private rollMonth(): void {
    const month = new Date((this.options.now ?? Date.now)()).toISOString().slice(0, 7);
    if (month !== this.month) {
      this.month = month;
      this.charactersThisMonth = 0;
    }
  }

  async speak(rawText: string): Promise<SpokenAudio> {
    const text = trimForSpeech(rawText);
    if (!text) throw new SpokenVoiceError(400, 'EmptyText', 'There is nothing to read.');
    const key = createHash('sha256').update(`${this.options.provider}|${this.voice}|${text}`).digest('hex');
    const hit = this.cache.get(key);
    if (hit) {
      // Most recently used last, so the oldest is dropped first.
      this.cache.delete(key);
      this.cache.set(key, hit);
      return { ...hit, cached: true };
    }
    this.rollMonth();
    if (this.charactersThisMonth + text.length > this.options.monthlyCharacters) {
      throw new SpokenVoiceError(503, 'MonthlyCapReached', 'This month’s allowance for the natural voice is used up; the phone’s own voice reads instead.');
    }
    const started = (this.options.now ?? Date.now)();
    try {
      const result = this.options.provider === 'google' ? await this.google(text) : await this.elevenLabs(text);
      this.charactersThisMonth += text.length;
      this.remember(key, result);
      this.options.log?.({ event: 'spoken-voice', provider: this.options.provider, ok: true, characters: text.length, bytes: result.audio.length, ms: (this.options.now ?? Date.now)() - started });
      return { ...result, cached: false };
    } catch (error) {
      const failure = error instanceof SpokenVoiceError ? error : new SpokenVoiceError(502, 'VoiceUnavailable', 'The natural voice did not answer; the phone’s own voice reads instead.');
      this.options.log?.({ event: 'spoken-voice', provider: this.options.provider, ok: false, characters: text.length, code: failure.code, status: error instanceof SpokenVoiceError ? error.status : null, ms: (this.options.now ?? Date.now)() - started });
      throw failure;
    }
  }

  private remember(key: string, entry: { audio: Buffer; contentType: string }): void {
    this.cache.set(key, entry);
    this.cacheBytes += entry.audio.length;
    while (this.cache.size > CACHE_ENTRIES || this.cacheBytes > CACHE_BYTES) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.cacheBytes -= this.cache.get(oldest)!.audio.length;
      this.cache.delete(oldest);
    }
  }

  private async google(text: string): Promise<{ audio: Buffer; contentType: string }> {
    const response = await this.options.fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(this.options.apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode: this.voice.slice(0, 5), name: this.voice },
        audioConfig: { audioEncoding: 'MP3', speakingRate: 1.0 },
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new SpokenVoiceError(response.status === 429 ? 503 : 502, `GoogleHttp${response.status}`, 'The natural voice did not answer.');
    const body = (await response.json()) as { audioContent?: string };
    if (!body.audioContent) throw new SpokenVoiceError(502, 'GoogleNoAudio', 'The natural voice sent no audio.');
    return { audio: Buffer.from(body.audioContent, 'base64'), contentType: 'audio/mpeg' };
  }

  private async elevenLabs(text: string): Promise<{ audio: Buffer; contentType: string }> {
    const model = this.elevenLabsModel;
    const response = await this.options.fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(this.voice)}?output_format=mp3_44100_64`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'xi-api-key': this.options.apiKey, Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: model, voice_settings: elevenLabsSettings(model) }),
      signal: AbortSignal.timeout(15_000),
    });
    // An account that cannot use the model asked for gets the proven one, for this and every later sentence.
    if ((response.status === 400 || response.status === 404 || response.status === 422) && model !== FALLBACK_ELEVENLABS_MODEL) {
      this.options.log?.({ event: 'spoken-voice-model-fallback', from: model, to: FALLBACK_ELEVENLABS_MODEL, status: response.status });
      this.elevenLabsModel = FALLBACK_ELEVENLABS_MODEL;
      return this.elevenLabs(text);
    }
    if (!response.ok) throw new SpokenVoiceError(response.status === 429 ? 503 : 502, `ElevenLabsHttp${response.status}`, 'The natural voice did not answer.');
    const audio = Buffer.from(await response.arrayBuffer());
    if (!audio.length) throw new SpokenVoiceError(502, 'ElevenLabsNoAudio', 'The natural voice sent no audio.');
    return { audio, contentType: 'audio/mpeg' };
  }
}
