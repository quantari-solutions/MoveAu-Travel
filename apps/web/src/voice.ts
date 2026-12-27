import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { combineHeard } from '@moveau/assistant';
import { isNative } from './native';
import { api, hearAudio, speakAudio, type VoiceStatus } from './api';
import { pickVoice, rankVoices, sentences, useServerVoice, type RankedVoice, type VoiceInfo } from './voices';
import { speakable } from './speakable';
import { duckOthers, endDuck, playSpoken, type SpokenPlayback } from './spokenAudio';

/**
 * Voice for Ask MoveAU. Hearing: when the server has cloud hearing switched on,
 * the request is recorded and sent to MoveAU's server, which hands it to the
 * speech-to-text service and returns the words (nothing is kept). Otherwise
 * the phone's own speech recognition in the apps, or the browser's. Some
 * browsers (Chrome, Edge) and phones send the recorded audio to their vendor's
 * speech service to turn it into text. Speaking: the server's natural voice
 * when it is on, else the phone's or browser's own.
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
/** How many guesses to ask the recogniser for, so a misheard word can be offered another way. */
const GUESSES = 5;
/** A pause this long ends the request. Long enough to think between "from Kellyville" and "to Parramatta". */
const PAUSE_MS = 2200;
/** The longest a request may run. */
const LIMIT_MS = 30_000;
/** With nothing heard at all after this long, listening ends and says so, rather than waiting on "Listening…". */
const SILENCE_MS = 8_000;

/**
 * Safari on iPhone and iPad: its recogniser often hands back nothing when asked
 * to keep listening through pauses, so there it listens for one phrase and ends
 * at the first pause by itself. (iPads report themselves as Macs with touch.)
 */
export function isAppleTouch(agent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent, touchPoints: number = typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints): boolean {
  return /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touchPoints > 1);
}

/** True while the microphone is listening: spoken announcements wait, so the phone does not hear itself. */
let hushed = false;
const quieters = new Set<() => void>();
/** Stops every voice that is reading and keeps them quiet while listening. */
export function hush(on: boolean): void {
  hushed = on;
  if (on) quieters.forEach((quiet) => quiet());
}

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

/** What was heard: the recogniser's guesses for the whole request, most likely first. */
export type OnHeard = (guesses: string[]) => void;

const clean = (guesses: string[]) => [...new Set(guesses.map((guess) => guess.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, GUESSES);

/** The phone's own recogniser, in the app. Listens until a pause, then hands over the words. */
function useNativeVoiceInput(onHeard: OnHeard): VoiceInput {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const heardRef = useRef(onHeard);
  heardRef.current = onHeard;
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
        let guesses: string[] = [];
        let ended = false;
        let pause: ReturnType<typeof setTimeout> | undefined;
        const handles = await Promise.all([
          SpeechRecognition.addListener('partialResults', (data) => {
            // The phone sends its guesses for everything said so far, most likely first.
            guesses = clean(data.matches ?? []);
            setInterim(guesses[0] ?? '');
            // iOS keeps listening until told to stop, so a pause ends the request.
            clearTimeout(pause);
            pause = setTimeout(() => void finish(), PAUSE_MS);
          }),
          SpeechRecognition.addListener('listeningState', (data) => {
            if (data.status === 'stopped') void finish(false);
          }),
        ]);
        const limit = setTimeout(() => void finish(), LIMIT_MS);
        const finish = async (stopRecogniser = true) => {
          if (ended) return;
          ended = true;
          clearTimeout(pause);
          clearTimeout(limit);
          if (stopRecogniser) await SpeechRecognition.stop().catch(() => undefined);
          await Promise.all(handles.map((handle) => handle.remove()));
          session.current = null;
          hush(false);
          setListening(false);
          setInterim('');
          if (guesses.length) heardRef.current(guesses);
          else setError("I didn't hear anything. Tap the microphone and try again, or type.");
        };
        session.current = { stop: () => finish() };
        hush(true);
        setListening(true);
        await SpeechRecognition.start({ language: LISTEN_LANGUAGE, maxResults: GUESSES, partialResults: true, popup: false });
      } catch {
        hush(false);
        setListening(false);
        setError('Speech input could not start. Type your question instead.');
      }
    })();
  }, []);
  useEffect(() => () => void session.current?.stop(), []);
  return { supported: true, listening, interim, error, start, stop };
}

/** A recording this quiet, for `CLOUD_PAUSE_MS` after speech, ends the request. Microphone level, 0 to 1. */
const QUIET_LEVEL = 0.02;
const CLOUD_PAUSE_MS = 1600;
/** The longest a cloud recording may run; the server refuses longer ones. */
const CLOUD_LIMIT_MS = 28_000;
/** Without a level meter, how long a request is recorded for (a tap on the microphone ends it sooner). */
const UNMETERED_MS = 7_000;

/** The recording format this browser can make that the hearing service reads, or null. */
export function recordingType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/mpeg'].find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

/** Whether cloud hearing can be used here: the server offers it and this browser can record. */
export function cloudHearingReady(status: VoiceStatus | null, canRecord: boolean = recordingType() !== null, hasMedia: boolean = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia): boolean {
  return !!status?.hearing?.available && canRecord && hasMedia;
}

/**
 * Cloud hearing: records the request with the microphone until a pause, sends
 * the recording to MoveAU's server, which hands it to the speech service
 * (ElevenLabs Scribe or Google), and gets the words back. Better with
 * Australian and Indian accents than most phones' own recognisers. Only the
 * recording goes; it is not kept. On any failure the caller falls back to the
 * phone's recogniser.
 */
function useCloudVoiceInput(onHeard: OnHeard, onFailed: () => void): VoiceInput {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const heardRef = useRef(onHeard);
  heardRef.current = onHeard;
  const failedRef = useRef(onFailed);
  failedRef.current = onFailed;
  const session = useRef<{ stop: () => void } | null>(null);

  const stop = useCallback(() => session.current?.stop(), []);
  const start = useCallback(() => {
    // The level meter's audio context is made here, inside the tap: Safari on iPhone keeps one made
    // later (after the microphone prompt) paused, so it reads silence and the request never ends well.
    const AudioCtx = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    let audio: AudioContext | null = null;
    try {
      audio = AudioCtx ? new AudioCtx() : null;
      void audio?.resume().catch(() => undefined);
    } catch {
      audio = null;
    }
    void (async () => {
      setError(null);
      setInterim('');
      const type = recordingType();
      if (!type) {
        void audio?.close().catch(() => undefined);
        failedRef.current();
        return;
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch {
        void audio?.close().catch(() => undefined);
        setError(ERROR_TEXT['not-allowed'] ?? null);
        return;
      }
      const recorder = new MediaRecorder(stream, { mimeType: type });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
      const started = Date.now();
      let spoke = false;
      let lastSound = started;
      let ended = false;
      // The microphone level, read a few times a second: speech, then a pause, ends the recording.
      let analyser: AnalyserNode | null = null;
      if (audio) {
        try {
          await audio.resume();
          analyser = audio.createAnalyser();
          analyser.fftSize = 512;
          audio.createMediaStreamSource(stream).connect(analyser);
        } catch {
          analyser = null;
        }
      }
      // When the level cannot be read (no meter, or the browser keeps it paused), the recording runs
      // for a fixed stretch instead, or until the microphone is tapped again, and is always sent.
      const metered = !!analyser && audio?.state === 'running';
      const samples = analyser ? new Uint8Array(analyser.fftSize) : null;
      const level = () => {
        if (!analyser || !samples) return 1;
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
        return Math.sqrt(sum / samples.length);
      };
      const finish = (send = true) => {
        if (ended) return;
        ended = true;
        clearInterval(meter);
        clearTimeout(limit);
        session.current = null;
        recorder.onstop = async () => {
          stream.getTracks().forEach((track) => track.stop());
          void audio?.close().catch(() => undefined);
          hush(false);
          const seconds = (Date.now() - started) / 1000;
          if (!send || !chunks.length || !spoke) {
            setListening(false);
            setInterim('');
            setError("I didn't hear anything. Tap the microphone and try again, or type.");
            return;
          }
          setInterim('Working out what you said…');
          try {
            const heard = await hearAudio(new Blob(chunks, { type: recorder.mimeType || type }), seconds);
            setListening(false);
            setInterim('');
            const guesses = clean([heard.text, ...heard.alternatives]);
            if (guesses.length) heardRef.current(guesses);
            else setError("I didn't catch any words. Tap the microphone and try again, or type.");
          } catch {
            // The server could not hear this time: the phone's own recogniser takes over from the next tap.
            setListening(false);
            setInterim('');
            setError('Cloud hearing is not answering. Tap the microphone to try with your phone’s own recogniser, or type.');
            failedRef.current();
          }
        };
        if (recorder.state !== 'inactive') recorder.stop();
        else void recorder.onstop?.(new Event('stop'));
      };
      if (!metered) spoke = true;
      const meter = setInterval(() => {
        const now = Date.now();
        if (!metered) {
          if (now - started > UNMETERED_MS) finish();
          return;
        }
        if (level() > QUIET_LEVEL) {
          spoke = true;
          lastSound = now;
          setInterim('Listening…');
        } else if (spoke && now - lastSound > CLOUD_PAUSE_MS) finish();
        else if (!spoke && now - started > SILENCE_MS) finish(false);
      }, 100);
      const limit = setTimeout(() => finish(), CLOUD_LIMIT_MS);
      session.current = { stop: () => finish() };
      hush(true);
      setListening(true);
      setInterim('Listening…');
      recorder.start(250);
    })();
  }, []);
  useEffect(() => () => session.current?.stop(), []);
  return { supported: true, listening, interim, error, start, stop };
}

/**
 * Listens for one spoken request and hands over what was heard. Cloud hearing
 * is used when the server offers it and this browser or phone can record;
 * otherwise, or after it fails, the phone's or browser's own recogniser.
 */
export function useVoiceInput(onHeard: OnHeard): VoiceInput {
  const status = useServerVoiceStatus();
  const [cloudFailed, setCloudFailed] = useState(false);
  const cloud = useCloudVoiceInput(onHeard, () => setCloudFailed(true));
  const native = useNativeVoiceInput(onHeard);
  const web = useWebVoiceInput(onHeard);
  if (!cloudFailed && cloudHearingReady(status)) return cloud;
  return isNative() ? native : web;
}

function useWebVoiceInput(onHeard: OnHeard): VoiceInput {
  const Recognition = recogniserClass();
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const active = useRef<Recogniser | null>(null);
  const heardRef = useRef(onHeard);
  heardRef.current = onHeard;

  const stop = useCallback(() => active.current?.stop(), []);
  const start = useCallback(() => {
    if (!Recognition) {
      setError('Speech input is not available in this browser. Type your question instead.');
      return;
    }
    active.current?.abort();
    const recogniser = new Recognition();
    recogniser.lang = LISTEN_LANGUAGE;
    // Keep listening through short pauses; MoveAU ends the request after a longer one. Not on iPhone Safari, which then hears nothing.
    const apple = isAppleTouch();
    recogniser.continuous = !apple;
    recogniser.interimResults = true;
    recogniser.maxAlternatives = GUESSES;
    let guesses: string[] = [];
    let pause: ReturnType<typeof setTimeout> | undefined;
    let heardAnything = false;
    let failed = false;
    const limit = setTimeout(() => recogniser.stop(), LIMIT_MS);
    // Nothing at all heard: stop, and say so, instead of leaving "Listening…" on screen.
    const silence = setTimeout(() => {
      if (!heardAnything) recogniser.stop();
    }, SILENCE_MS);
    recogniser.onresult = (event) => {
      const stretches: string[][] = [];
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index]!;
        const options: string[] = [];
        for (let guess = 0; guess < result.length; guess += 1) options.push(result[guess]!.transcript);
        stretches.push(options);
      }
      guesses = clean(combineHeard(stretches, GUESSES));
      if (guesses.length) heardAnything = true;
      setInterim(guesses[0] ?? '');
      clearTimeout(pause);
      // iPhone Safari ends by itself at the pause; elsewhere MoveAU does.
      if (!apple) pause = setTimeout(() => recogniser.stop(), PAUSE_MS);
    };
    recogniser.onerror = (event) => {
      if (event.error === 'aborted') return;
      failed = true;
      setError(ERROR_TEXT[event.error] ?? 'Speech input stopped unexpectedly. Type your question instead.');
    };
    recogniser.onend = () => {
      clearTimeout(pause);
      clearTimeout(limit);
      clearTimeout(silence);
      hush(false);
      setListening(false);
      setInterim('');
      const current = active.current === recogniser;
      if (current) active.current = null;
      if (current && guesses.length) heardRef.current(guesses);
      else if (current && !failed) setError("I didn't hear anything. Tap the microphone and speak straight after the tone, or type.");
    };
    active.current = recogniser;
    setError(null);
    setInterim('');
    try {
      hush(true);
      recogniser.start();
      setListening(true);
    } catch {
      hush(false);
      clearTimeout(limit);
      clearTimeout(silence);
      setError('Speech input could not start. Type your question instead.');
    }
  }, [Recognition]);

  useEffect(
    () => () => {
      const recogniser = active.current;
      active.current = null;
      recogniser?.abort();
    },
    [],
  );
  return { supported: Recognition !== null, listening, interim, error, start, stop };
}

const browserSpeech = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

async function loadVoices(): Promise<VoiceInfo[]> {
  if (isNative()) {
    const { TextToSpeech } = await import('@capacitor-community/text-to-speech');
    const { voices } = await TextToSpeech.getSupportedVoices();
    return voices.map((voice, index) => ({ id: voice.voiceURI || voice.name, name: voice.name, lang: voice.lang, index }));
  }
  if (!browserSpeech()) return [];
  return speechSynthesis.getVoices().map((voice, index) => ({ id: voice.voiceURI || voice.name, name: voice.name, lang: voice.lang, index }));
}

/**
 * The English voices this phone or browser has, best first. Read again when
 * the app comes back to the front, so a voice downloaded in Settings shows up.
 */
export function useVoices(): RankedVoice[] {
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  useEffect(() => {
    let live = true;
    const refresh = () => void loadVoices().then((list) => live && setVoices(list)).catch(() => undefined);
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    refresh();
    document.addEventListener('visibilitychange', onVisible);
    if (!isNative() && browserSpeech()) speechSynthesis.addEventListener('voiceschanged', refresh);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
      if (!isNative() && browserSpeech()) speechSynthesis.removeEventListener('voiceschanged', refresh);
    };
  }, []);
  return useMemo(() => rankVoices(voices), [voices]);
}

/**
 * The server's natural voice, asked about once and again every ten minutes, so
 * a key switched on in Render is picked up without reopening the app.
 */
let serverVoice: VoiceStatus | null = null;
let serverVoiceAskedAt = 0;
const serverVoiceListeners = new Set<() => void>();
const SERVER_VOICE_RECHECK_MS = 10 * 60_000;

function refreshServerVoice(force = false): void {
  if (!force && Date.now() - serverVoiceAskedAt < SERVER_VOICE_RECHECK_MS) return;
  serverVoiceAskedAt = Date.now();
  void api
    .voiceStatus()
    .then((response) => {
      serverVoice = response.data;
      serverVoiceListeners.forEach((listener) => listener());
    })
    .catch(() => undefined);
}

/** Whether MoveAU's server reads answers in a natural voice right now, and why not when it doesn't. */
export function useServerVoiceStatus(): VoiceStatus | null {
  const [status, setStatus] = useState(serverVoice);
  useEffect(() => {
    const listener = () => setStatus(serverVoice);
    serverVoiceListeners.add(listener);
    refreshServerVoice();
    const onVisible = () => document.visibilityState === 'visible' && refreshServerVoice();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      serverVoiceListeners.delete(listener);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return status;
}

/** Spoken sentences already fetched, so a repeated one ("Starting directions to Central") plays at once and costs nothing. */
const spokenCache = new Map<string, string>();
const SPOKEN_CACHE_SIZE = 40;
async function spokenUrl(text: string): Promise<string> {
  const hit = spokenCache.get(text);
  if (hit) return hit;
  const url = URL.createObjectURL(await speakAudio(text));
  spokenCache.set(text, url);
  if (spokenCache.size > SPOKEN_CACHE_SIZE) {
    const oldest = spokenCache.keys().next().value as string;
    URL.revokeObjectURL(spokenCache.get(oldest)!);
    spokenCache.delete(oldest);
  }
  return url;
}

export interface VoiceOutput {
  supported: boolean;
  speaking: boolean;
  /** True while the server's natural voice reads, rather than the phone's. */
  natural: boolean;
  /** The voice answers are read in, or null while none is known. */
  voice: RankedVoice | null;
  voices: RankedVoice[];
  /** Reads text aloud, in the chosen voice or in `using` when given. */
  speak: (text: string, using?: RankedVoice | null) => void;
  /**
   * Reads text aloud after whatever is being read now has finished, instead of
   * cutting it off: turn-by-turn guidance, where "turn right onto Aerodrome
   * Drive" must end before "at the roundabout, take the first exit" begins.
   * Up to three lines wait; an older waiting line gives way to a newer one.
   */
  queue: (text: string, using?: RankedVoice | null) => void;
  cancel: () => void;
}

/** How many spoken lines may wait their turn. */
export const SPEECH_QUEUE_MAX = 3;

/**
 * Reads answers aloud in the most natural voice installed, or the one the
 * traveller chose in Profile: the phone's own voices in the app, the
 * browser's otherwise.
 */
export function useSpeech(preferredVoice: string | null = null): VoiceOutput {
  const native = isNative();
  const server = useServerVoiceStatus();
  const natural = useServerVoice(preferredVoice, server?.available ?? false);
  const supported = native || browserSpeech() || natural;
  const [speaking, setSpeaking] = useState(false);
  const voices = useVoices();
  const voice = pickVoice(voices, preferredVoice);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const naturalRef = useRef(natural);
  naturalRef.current = natural;
  // The audio element playing the natural voice, so Stop can stop it.
  const player = useRef<HTMLAudioElement | null>(null);
  // In the app the natural voice plays through the phone's own player, so other audio ducks instead of stopping.
  const nativePlayer = useRef<SpokenPlayback | null>(null);
  // True while other apps' audio is ducked for an announcement, so it is lowered once and restored once.
  const ducking = useRef(false);
  // Each new answer replaces the one being read; a finished older one must not clear the flag.
  const turn = useRef(0);
  // Lines waiting for the current one to finish (see `queue`), and whether one is being read now.
  const waiting = useRef<Array<{ text: string; using?: RankedVoice | null }>>([]);
  const busy = useRef(false);

  useEffect(() => {
    if (!supported || native) return;
    return () => speechSynthesis.cancel();
  }, [supported, native]);
  // Quietened when the microphone starts listening.
  const cancelRef = useRef<() => void>(() => undefined);
  const speakRef = useRef<(text: string, using?: RankedVoice | null) => void>(() => undefined);
  useEffect(() => {
    const quiet = () => cancelRef.current();
    quieters.add(quiet);
    return () => {
      quieters.delete(quiet);
    };
  }, []);

  // Lower other apps' audio (music, a podcast, YouTube) once at the start of an announcement; restore it once at the end.
  const beginDuck = useCallback(() => {
    if (ducking.current) return;
    ducking.current = true;
    duckOthers();
  }, []);
  const finishDuck = useCallback(() => {
    if (!ducking.current) return;
    ducking.current = false;
    endDuck();
  }, []);
  const stopNative = useCallback(() => {
    if (nativePlayer.current) {
      nativePlayer.current.stop();
      nativePlayer.current = null;
    }
  }, []);

  const cancel = useCallback(() => {
    if (!supported) return;
    turn.current += 1;
    waiting.current = [];
    busy.current = false;
    if (player.current) {
      player.current.pause();
      player.current = null;
    }
    stopNative();
    if (native) void import('@capacitor-community/text-to-speech').then(({ TextToSpeech }) => TextToSpeech.stop()).catch(() => undefined);
    else if (browserSpeech()) speechSynthesis.cancel();
    setSpeaking(false);
    finishDuck();
  }, [supported, native, stopNative, finishDuck]);

  const speak = useCallback(
    (written: string, using?: RankedVoice | null) => {
      // While the microphone listens, nothing is read aloud: the phone would hear itself.
      if (!supported || !written || hushed) return;
      // "Swordfish St" is said "Swordfish Street", "Mt Druitt" "Mount Druitt": road words in full for every voice.
      const text = speakable(written);
      const chosen = using ?? voiceRef.current;
      const mine = ++turn.current;
      const done = () => {
        if (turn.current !== mine) return;
        busy.current = false;
        const next = waiting.current.shift();
        if (next) speakRef.current(next.text, next.using);
        else {
          setSpeaking(false);
          finishDuck();
        }
      };
      busy.current = true;
      setSpeaking(true);
      if (player.current) {
        player.current.pause();
        player.current = null;
      }
      stopNative();
      // Lower other apps' audio for this announcement; it is restored when the queue empties, is cancelled, or an error ends it.
      beginDuck();
      const phone = () => {
        if (!native && !browserSpeech()) return done();
        if (native) {
          void import('@capacitor-community/text-to-speech')
            .then(async ({ TextToSpeech }) => {
              await TextToSpeech.stop().catch(() => undefined);
              await TextToSpeech.speak({ text, lang: chosen?.lang ?? LISTEN_LANGUAGE, rate: 1, pitch: 1, volume: 1, category: 'playback', ...(chosen ? { voice: chosen.index } : {}) });
            })
            .catch(() => undefined)
            .finally(done);
          return;
        }
        speechSynthesis.cancel();
        const browserVoice = chosen ? speechSynthesis.getVoices().find((item) => (item.voiceURI || item.name) === chosen.id) : undefined;
        const parts = sentences(text);
        parts.forEach((part, index) => {
          const utterance = new SpeechSynthesisUtterance(part);
          if (browserVoice) utterance.voice = browserVoice;
          utterance.lang = browserVoice?.lang ?? LISTEN_LANGUAGE;
          utterance.rate = 1;
          if (index === parts.length - 1) utterance.onend = done;
          utterance.onerror = done;
          speechSynthesis.speak(utterance);
        });
      };
      // The natural voice first; the phone's own reads if the server is off, slow or out of allowance.
      if (naturalRef.current) {
        void spokenUrl(text)
          .then(async (url) => {
            if (turn.current !== mine) return;
            // In the app, play through the phone's own player so other audio ducks instead of stopping.
            if (isNative()) {
              const blob = await fetch(url).then((response) => response.blob());
              if (turn.current !== mine) return;
              const playing = await playSpoken(blob);
              nativePlayer.current = playing;
              void playing.done.then(
                () => {
                  if (turn.current === mine) done();
                },
                () => {
                  if (turn.current === mine) phone();
                },
              );
              return;
            }
            const audio = new Audio(url);
            player.current = audio;
            audio.onended = done;
            audio.onerror = () => {
              if (turn.current === mine) phone();
            };
            return audio.play().catch(() => {
              if (turn.current === mine) phone();
            });
          })
          .catch(() => {
            if (turn.current === mine) phone();
          });
        return;
      }
      if (native) {
        void import('@capacitor-community/text-to-speech')
          .then(async ({ TextToSpeech }) => {
            await TextToSpeech.stop().catch(() => undefined);
            await TextToSpeech.speak({ text, lang: chosen?.lang ?? LISTEN_LANGUAGE, rate: 1, pitch: 1, volume: 1, category: 'playback', ...(chosen ? { voice: chosen.index } : {}) });
          })
          .catch(() => undefined)
          .finally(done);
        return;
      }
      speechSynthesis.cancel();
      const browserVoice = chosen ? speechSynthesis.getVoices().find((item) => (item.voiceURI || item.name) === chosen.id) : undefined;
      const parts = sentences(text);
      parts.forEach((part, index) => {
        const utterance = new SpeechSynthesisUtterance(part);
        if (browserVoice) utterance.voice = browserVoice;
        utterance.lang = browserVoice?.lang ?? LISTEN_LANGUAGE;
        utterance.rate = 1;
        if (index === parts.length - 1) utterance.onend = done;
        utterance.onerror = done;
        speechSynthesis.speak(utterance);
      });
    },
    [supported, native, beginDuck, finishDuck, stopNative],
  );
  cancelRef.current = cancel;
  speakRef.current = speak;
  // Leaving the screen mid-announcement: stop the phone's player and let other audio back to full volume.
  useEffect(
    () => () => {
      stopNative();
      finishDuck();
    },
    [stopNative, finishDuck],
  );
  const queue = useCallback(
    (text: string, using?: RankedVoice | null) => {
      if (!supported || !text || hushed) return;
      if (!busy.current) return speak(text, using);
      waiting.current.push({ text, using });
      while (waiting.current.length > SPEECH_QUEUE_MAX) waiting.current.shift();
    },
    [supported, speak],
  );
  return { supported, speaking, natural, voice, voices, speak, queue, cancel };
}
