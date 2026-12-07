import { useCallback, useEffect, useRef, useState } from 'react';
import { isNative } from './native';

/**
 * Voice for Ask MoveAU. In the iOS and Android apps it uses the phone's own
 * speech recognition and text to speech; in a browser, the browser's. Nothing
 * here calls MoveAU's server. Some browsers (Chrome, Edge) and phones send the
 * recorded audio to their vendor's speech service to turn it into text.
 */

// The DOM library types the recognition events but not the recogniser itself.
interface Recogniser extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}
type RecogniserClass = new () => Recogniser;

function recogniserClass(): RecogniserClass | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as { SpeechRecognition?: RecogniserClass; webkitSpeechRecognition?: RecogniserClass };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export const LISTEN_LANGUAGE = 'en-AU';

const ERROR_TEXT: Partial<Record<SpeechRecognitionErrorCode, string>> = {
  'not-allowed': 'Microphone access was refused. Allow the microphone for this site in your browser, or type your question.',
  'service-not-allowed': 'This browser does not allow speech input here. Type your question instead.',
  'audio-capture': 'No microphone was found. Type your question instead.',
  'no-speech': "I didn't hear anything. Tap the microphone and try again, or type.",
  network: 'Speech input needs a network connection in this browser. Type your question instead.',
  'language-not-supported': 'This browser cannot listen in Australian English. Type your question instead.',
};

export interface VoiceInput {
  supported: boolean;
  listening: boolean;
  /** What has been heard so far, while listening. */
  interim: string;
  error: string | null;
  start: () => void;
  stop: () => void;
}

/** The phone's own recogniser, in the app. Listens until a pause, then hands over the words. */
function useNativeVoiceInput(onFinal: (text: string) => void): VoiceInput {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const finalRef = useRef(onFinal);
  finalRef.current = onFinal;
  const session = useRef<{ stop: () => Promise<void> } | null>(null);

  const stop = useCallback(() => void session.current?.stop(), []);
  const start = useCallback(() => {
    void (async () => {
      const { SpeechRecognition } = await import('@capacitor-community/speech-recognition');
      setError(null);
      setInterim('');
      try {
        if (!(await SpeechRecognition.available()).available) {
          setError('Speech recognition is not available on this phone. Type your question instead.');
          return;
        }
        const permission = await SpeechRecognition.requestPermissions();
        if (permission.speechRecognition !== 'granted') {
          setError('Microphone or speech access was refused. Allow it for MoveAU in Settings, or type your question.');
          return;
        }
        let heard = '';
        let ended = false;
        let silence: ReturnType<typeof setTimeout> | undefined;
        const handles = await Promise.all([
          SpeechRecognition.addListener('partialResults', (data) => {
            heard = (data.matches[0] ?? '').trim();
            setInterim(heard);
            // iOS keeps listening until told to stop, so a pause ends the question.
            clearTimeout(silence);
            silence = setTimeout(() => void finish(), 1600);
          }),
          SpeechRecognition.addListener('listeningState', (data) => {
            if (data.status === 'stopped') void finish(false);
          }),
        ]);
        const limit = setTimeout(() => void finish(), 12_000);
        const finish = async (stopRecogniser = true) => {
          if (ended) return;
          ended = true;
          clearTimeout(silence);
          clearTimeout(limit);
          if (stopRecogniser) await SpeechRecognition.stop().catch(() => undefined);
          await Promise.all(handles.map((handle) => handle.remove()));
          session.current = null;
          setListening(false);
          setInterim('');
          if (heard) finalRef.current(heard);
          else setError("I didn't hear anything. Tap the microphone and try again, or type.");
        };
        session.current = { stop: () => finish() };
        setListening(true);
        await SpeechRecognition.start({ language: LISTEN_LANGUAGE, maxResults: 1, partialResults: true, popup: false });
      } catch {
        setListening(false);
        setError('Speech input could not start. Type your question instead.');
      }
    })();
  }, []);
  useEffect(() => () => void session.current?.stop(), []);
  return { supported: true, listening, interim, error, start, stop };
}

/** Listens for one spoken question and hands over the final words. */
export function useVoiceInput(onFinal: (text: string) => void): VoiceInput {
  const native = useNativeVoiceInput(onFinal);
  const web = useWebVoiceInput(onFinal);
  return isNative() ? native : web;
}

function useWebVoiceInput(onFinal: (text: string) => void): VoiceInput {
  const Recognition = recogniserClass();
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const active = useRef<Recogniser | null>(null);
  const finalRef = useRef(onFinal);
  finalRef.current = onFinal;

  const stop = useCallback(() => active.current?.stop(), []);
  const start = useCallback(() => {
    if (!Recognition) {
      setError('Speech input is not available in this browser. Type your question instead.');
      return;
    }
    active.current?.abort();
    const recogniser = new Recognition();
    recogniser.lang = LISTEN_LANGUAGE;
    recogniser.continuous = false;
    recogniser.interimResults = true;
    recogniser.maxAlternatives = 1;
    let delivered = false;
    recogniser.onresult = (event) => {
      let heard = '';
      let final = false;
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index]!;
        heard += result[0]?.transcript ?? '';
        final ||= result.isFinal;
      }
      setInterim(heard.trim());
      if (final && !delivered && heard.trim()) {
        delivered = true;
        finalRef.current(heard.trim());
      }
    };
    recogniser.onerror = (event) => {
      if (event.error !== 'aborted') setError(ERROR_TEXT[event.error] ?? 'Speech input stopped unexpectedly. Type your question instead.');
    };
    recogniser.onend = () => {
      setListening(false);
      setInterim('');
      if (active.current === recogniser) active.current = null;
    };
    active.current = recogniser;
    setError(null);
    setInterim('');
    try {
      recogniser.start();
      setListening(true);
    } catch {
      setError('Speech input could not start. Type your question instead.');
    }
  }, [Recognition]);

  useEffect(() => () => active.current?.abort(), []);
  return { supported: Recognition !== null, listening, interim, error, start, stop };
}

function pickVoice(): SpeechSynthesisVoice | null {
  const voices = speechSynthesis.getVoices();
  return voices.find((voice) => voice.lang === 'en-AU') ?? voices.find((voice) => voice.lang.replace('_', '-').startsWith('en-AU')) ?? voices.find((voice) => voice.lang.startsWith('en-GB')) ?? voices.find((voice) => voice.lang.startsWith('en')) ?? null;
}

export interface VoiceOutput {
  supported: boolean;
  speaking: boolean;
  speak: (text: string) => void;
  cancel: () => void;
}

/** Reads answers aloud in an Australian voice when there is one: the phone's in the app, the browser's otherwise. */
export function useSpeech(): VoiceOutput {
  const native = isNative();
  const supported = native || (typeof window !== 'undefined' && 'speechSynthesis' in window);
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    if (!supported || native) return;
    // Some browsers load their voice list late; asking once starts that.
    speechSynthesis.getVoices();
    return () => speechSynthesis.cancel();
  }, [supported, native]);
  const cancel = useCallback(() => {
    if (!supported) return;
    if (native) void import('@capacitor-community/text-to-speech').then(({ TextToSpeech }) => TextToSpeech.stop()).catch(() => undefined);
    else speechSynthesis.cancel();
    setSpeaking(false);
  }, [supported, native]);
  const speak = useCallback(
    (text: string) => {
      if (!supported || !text) return;
      if (native) {
        setSpeaking(true);
        void import('@capacitor-community/text-to-speech')
          .then(async ({ TextToSpeech }) => {
            await TextToSpeech.stop().catch(() => undefined);
            await TextToSpeech.speak({ text, lang: LISTEN_LANGUAGE, rate: 1, pitch: 1, volume: 1, category: 'playback' });
          })
          .catch(() => undefined)
          .finally(() => setSpeaking(false));
        return;
      }
      speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      const voice = pickVoice();
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang ?? LISTEN_LANGUAGE;
      utterance.rate = 1;
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      setSpeaking(true);
      speechSynthesis.speak(utterance);
    },
    [supported, native],
  );
  return { supported, speaking, speak, cancel };
}
