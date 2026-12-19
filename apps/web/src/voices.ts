/**
 * Picks the most human-sounding voice the phone or browser has. MoveAU can
 * only use voices that are installed: an iPhone's "Premium" and "Enhanced"
 * voices sound far more natural than the small default ones, but the person
 * has to download them in Settings first.
 */

/** A voice as the platform lists it. */
export interface VoiceInfo {
  /** The iOS identifier ("com.apple.voice.premium.en-AU.Lee"), Android's voice name, or the browser's voiceURI. */
  id: string;
  name: string;
  lang: string;
  /** Its place in the platform's list: the app's speech plugin picks a voice by it. */
  index: number;
}

/** natural: premium, neural or network voices; enhanced: better than the default; standard: the small built-in voices. */
export type VoiceQuality = 'natural' | 'enhanced' | 'standard';

export interface RankedVoice extends VoiceInfo {
  quality: VoiceQuality;
  /** "Lee", "Natasha". */
  shortName: string;
  /** "Australian", "British". */
  accent: string;
}

// Joke and robot voices that ship with Apple systems, and the old "Eloquence" ones: never picked.
const NOVELTY_ID = /com\.apple\.speech\.synthesis\.voice\.|com\.apple\.eloquence\./i;
const NOVELTY_NAMES = new Set(
  'albert bad bahh bells boing bubbles cellos good jester organ superstar trinoids whisper wobble zarvox junior ralph fred kathy eddy flo grandma grandpa reed rocko sandy shelley'.split(' '),
);

const ACCENTS: Record<string, string> = {
  'en-au': 'Australian',
  'en-gb': 'British',
  'en-nz': 'New Zealand',
  'en-ie': 'Irish',
  'en-za': 'South African',
  'en-in': 'Indian',
  'en-us': 'American',
};
// Australian first, then the accents closest to it.
const ACCENT_ORDER = ['en-au', 'en-nz', 'en-gb', 'en-ie', 'en-za', 'en-us', 'en-in'];

const langOf = (voice: VoiceInfo) => voice.lang.replace('_', '-').toLowerCase();

export function voiceQuality(voice: VoiceInfo): VoiceQuality {
  const text = `${voice.id} ${voice.name}`;
  if (/\.premium\.|\bpremium\b|\bnatural\b|\bneural\b|\bonline\b|-network$/i.test(text)) return 'natural';
  if (/\.enhanced\.|\benhanced\b|siri/i.test(text) || /^google\b/i.test(voice.name)) return 'enhanced';
  return 'standard';
}

function shortNameOf(voice: VoiceInfo): string {
  const android = /^[a-z]{2,3}-[a-z]{2}-x-([a-z]{3})-(?:network|local)$/i.exec(voice.name);
  if (android) return `Voice ${android[1]!.toUpperCase()}`;
  // "Microsoft Natasha Online (Natural) - English (Australia)" → "Natasha"; "Karen (Enhanced)" → "Karen".
  return voice.name.replace(/^(?:Microsoft|Google|Apple)\s+/i, '').replace(/\s*[-–(].*$/, '').replace(/\s+(?:Online|Premium|Enhanced)$/i, '').trim() || voice.name;
}

function isNovelty(voice: VoiceInfo): boolean {
  if (NOVELTY_ID.test(voice.id)) return true;
  const first = voice.name.toLowerCase().split(/[\s(]/)[0] ?? '';
  return NOVELTY_NAMES.has(first) && voiceQuality(voice) === 'standard';
}

const QUALITY_ORDER: VoiceQuality[] = ['natural', 'enhanced', 'standard'];

/** English voices worth using, best first: the most natural sound, then the closest accent to Australian. */
export function rankVoices(voices: VoiceInfo[]): RankedVoice[] {
  return voices
    .filter((voice) => langOf(voice).startsWith('en') && !isNovelty(voice))
    .map((voice) => ({ ...voice, quality: voiceQuality(voice), shortName: shortNameOf(voice), accent: ACCENTS[langOf(voice).slice(0, 5)] ?? 'English' }))
    .sort((a, b) => {
      const accent = (voice: RankedVoice) => {
        const at = ACCENT_ORDER.indexOf(langOf(voice).slice(0, 5));
        return at < 0 ? ACCENT_ORDER.length : at;
      };
      return QUALITY_ORDER.indexOf(a.quality) - QUALITY_ORDER.indexOf(b.quality) || accent(a) - accent(b) || a.shortName.localeCompare(b.shortName) || a.index - b.index;
    });
}

/** The chosen voice when it is still installed, otherwise the best one. */
/** The Profile choice for the natural voice made on MoveAU's server. */
export const SERVER_VOICE_ID = 'moveau:server';
/** The Profile choice for the phone's own best voice, even when the server voice is available. */
export const PHONE_VOICE_ID = 'moveau:phone';

export function pickVoice(ranked: RankedVoice[], preferredId: string | null): RankedVoice | null {
  return (preferredId ? ranked.find((voice) => voice.id === preferredId) : undefined) ?? ranked[0] ?? null;
}

/**
 * Whether the server's natural voice should read: chosen outright, or left
 * automatic (null) while the server has it. A phone voice chosen by name, or
 * "phone", keeps to the phone.
 */
export function useServerVoice(preferredId: string | null, serverAvailable: boolean): boolean {
  if (!serverAvailable) return false;
  return preferredId === null || preferredId === SERVER_VOICE_ID;
}

export const QUALITY_LABEL: Record<VoiceQuality, string> = { natural: 'Natural', enhanced: 'Enhanced', standard: 'Basic' };

export const describeVoice = (voice: RankedVoice) => `${voice.shortName} · ${voice.accent} · ${QUALITY_LABEL[voice.quality]}`;

/** Splits text into sentences, so a browser reads it with natural pauses and doesn't cut off a long answer. */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=["“A-Z0-9])/)
    .map((part) => part.trim())
    .filter(Boolean);
}
