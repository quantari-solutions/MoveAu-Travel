import { describe, expect, it } from 'vitest';
import { describeVoice, pickVoice, rankVoices, sentences, voiceQuality, type VoiceInfo } from './voices';

const voice = (id: string, name: string, lang: string, index = 0): VoiceInfo => ({ id, name, lang, index });

// A typical iPhone list: default compact voices, one downloaded Premium voice, and Apple's novelty voices.
const IPHONE = [
  voice('com.apple.speech.synthesis.voice.Albert', 'Albert', 'en-US', 0),
  voice('com.apple.voice.compact.en-AU.Karen', 'Karen', 'en-AU', 1),
  voice('com.apple.voice.compact.en-GB.Daniel', 'Daniel', 'en-GB', 2),
  voice('com.apple.eloquence.en-US.Eddy', 'Eddy', 'en-US', 3),
  voice('com.apple.voice.premium.en-AU.Lee', 'Lee', 'en-AU', 4),
  voice('com.apple.voice.compact.fr-FR.Thomas', 'Thomas', 'fr-FR', 5),
  voice('com.apple.voice.enhanced.en-US.Evan', 'Evan (Enhanced)', 'en-US', 6),
];

describe('choosing a voice', () => {
  it('puts natural voices first, then the accent closest to Australian, and drops novelty and other-language voices', () => {
    expect(rankVoices(IPHONE).map((item) => item.id)).toEqual([
      'com.apple.voice.premium.en-AU.Lee',
      'com.apple.voice.enhanced.en-US.Evan',
      'com.apple.voice.compact.en-AU.Karen',
      'com.apple.voice.compact.en-GB.Daniel',
    ]);
  });

  it('keeps the index the speech plugin picks a voice by', () => {
    expect(rankVoices(IPHONE)[0]).toMatchObject({ index: 4, shortName: 'Lee', accent: 'Australian', quality: 'natural' });
  });

  it('recognises natural voices in browsers and on Android', () => {
    expect(voiceQuality(voice('Microsoft Natasha Online (Natural) - English (Australia)', 'Microsoft Natasha Online (Natural) - English (Australia)', 'en-AU'))).toBe('natural');
    expect(voiceQuality(voice('en-au-x-aub-network', 'en-au-x-aub-network', 'en-AU'))).toBe('natural');
    expect(voiceQuality(voice('en-au-x-aua-local', 'en-au-x-aua-local', 'en-AU'))).toBe('standard');
    expect(voiceQuality(voice('Google UK English Female', 'Google UK English Female', 'en-GB'))).toBe('enhanced');
    expect(describeVoice(rankVoices([voice('Microsoft Natasha Online (Natural) - English (Australia)', 'Microsoft Natasha Online (Natural) - English (Australia)', 'en-AU')])[0]!)).toBe(
      'Natasha · Australian · Natural',
    );
    expect(rankVoices([voice('en-au-x-aub-network', 'en-au-x-aub-network', 'en_AU')])[0]).toMatchObject({ shortName: 'Voice AUB', accent: 'Australian' });
  });

  it('uses the chosen voice while it is installed, and the best one otherwise', () => {
    const ranked = rankVoices(IPHONE);
    expect(pickVoice(ranked, 'com.apple.voice.compact.en-GB.Daniel')?.shortName).toBe('Daniel');
    expect(pickVoice(ranked, 'a voice that was deleted')?.shortName).toBe('Lee');
    expect(pickVoice(ranked, null)?.shortName).toBe('Lee');
    expect(pickVoice([], null)).toBeNull();
  });

  it('splits an answer into sentences for the browser', () => {
    expect(sentences('From Kellyville to Parramatta, drive: about 37 minutes. Leave at 8:23 AM. "Heads up" too.')).toEqual([
      'From Kellyville to Parramatta, drive: about 37 minutes.',
      'Leave at 8:23 AM.',
      '"Heads up" too.',
    ]);
    expect(sentences('167.1 cents a litre')).toEqual(['167.1 cents a litre']);
  });
});

describe('the server voice choice', () => {
  it('reads with the server when it is available and the traveller left it automatic or chose it', async () => {
    const { useServerVoice, SERVER_VOICE_ID, PHONE_VOICE_ID } = await import('./voices');
    expect(useServerVoice(null, true)).toBe(true);
    expect(useServerVoice(SERVER_VOICE_ID, true)).toBe(true);
    expect(useServerVoice(PHONE_VOICE_ID, true)).toBe(false);
    expect(useServerVoice('com.apple.voice.premium.en-AU.Lee', true)).toBe(false);
    expect(useServerVoice(null, false)).toBe(false);
    expect(useServerVoice(SERVER_VOICE_ID, false)).toBe(false);
  });
});
