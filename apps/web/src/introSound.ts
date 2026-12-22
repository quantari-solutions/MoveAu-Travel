/**
 * The opening's sound, made in the phone by Web Audio: no recordings. A soft
 * pad of air, three quiet navigation pings as the routes light, a swell as
 * they gather, and MoveAU's three-note sign-off as the emblem lands.
 *
 * It is off unless the traveller turns it on in Profile, and quiet when on.
 * A phone or browser that will not start sound without a touch stays silent.
 */
import { CONVERGE_AT, INTRO_MS, LOGO_AT, ROUTES_AT } from './introTimeline';

/** The three notes of the sign-off, Hz: D5, A5, D6. */
export const SONIC_LOGO = [587.33, 880, 1174.66];
/** The loudest the opening ever gets, out of 1. */
export const INTRO_VOLUME = 0.14;

export interface IntroSound {
  stop(): void;
}

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

/** Starts the sound for an opening that began just now. Returns null when sound cannot play. */
export function playIntroSound(): IntroSound | null {
  const Context = window.AudioContext ?? (window as AudioWindow).webkitAudioContext;
  if (!Context) return null;
  let ctx: AudioContext;
  try {
    ctx = new Context();
  } catch {
    return null;
  }
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  const start = () => {
    const now = ctx.currentTime;
    const at = (ms: number) => now + ms / 1000;
    master.gain.setValueAtTime(0, now);
    master.gain.linearRampToValueAtTime(INTRO_VOLUME, at(900));
    master.gain.setValueAtTime(INTRO_VOLUME, at(INTRO_MS - 700));
    master.gain.linearRampToValueAtTime(0, at(INTRO_MS));

    // Air: two low notes a fifth apart, slightly out of tune with themselves, opening slowly.
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(220, now);
    filter.frequency.exponentialRampToValueAtTime(1_400, at(CONVERGE_AT + 500));
    filter.connect(master);
    for (const [frequency, detune] of [[73.42, -6], [73.42, 7], [110, -4], [146.83, 5]] as Array<[number, number]>) {
      const voice = ctx.createOscillator();
      voice.type = 'sawtooth';
      voice.frequency.value = frequency;
      voice.detune.value = detune;
      const level = ctx.createGain();
      level.gain.value = 0.16;
      voice.connect(level).connect(filter);
      voice.start(now);
      voice.stop(at(INTRO_MS));
    }
    const ping = (ms: number, frequency: number, level: number, length = 0.9) => {
      const tone = ctx.createOscillator();
      tone.type = 'sine';
      tone.frequency.value = frequency;
      const envelope = ctx.createGain();
      envelope.gain.setValueAtTime(0, at(ms));
      envelope.gain.linearRampToValueAtTime(level, at(ms) + 0.012);
      envelope.gain.exponentialRampToValueAtTime(0.0001, at(ms) + length);
      tone.connect(envelope).connect(master);
      tone.start(at(ms));
      tone.stop(at(ms) + length + 0.05);
    };
    // Navigation pings as the routes light.
    ping(ROUTES_AT, 1_174.66, 0.18, 0.5);
    ping(ROUTES_AT + 420, 1_318.5, 0.14, 0.5);
    ping(ROUTES_AT + 840, 1_760, 0.12, 0.5);
    // The swell: filtered noise rising as the routes gather.
    const length = Math.floor(ctx.sampleRate * 1.4);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    const rush = ctx.createBufferSource();
    rush.buffer = buffer;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 0.8;
    band.frequency.setValueAtTime(300, at(CONVERGE_AT - 700));
    band.frequency.exponentialRampToValueAtTime(3_200, at(LOGO_AT));
    const rise = ctx.createGain();
    rise.gain.setValueAtTime(0, at(CONVERGE_AT - 700));
    rise.gain.linearRampToValueAtTime(0.5, at(LOGO_AT - 60));
    rise.gain.linearRampToValueAtTime(0, at(LOGO_AT + 220));
    rush.connect(band).connect(rise).connect(master);
    rush.start(at(CONVERGE_AT - 700));
    // The sign-off, with a low note under it.
    SONIC_LOGO.forEach((frequency, index) => {
      ping(LOGO_AT + index * 130, frequency, 0.5, 1.6);
      ping(LOGO_AT + index * 130, frequency * 2, 0.08, 0.8);
    });
    ping(LOGO_AT, 73.42, 0.7, 1.4);
  };
  if (ctx.state === 'running') start();
  else void ctx.resume().then(() => (ctx.state === 'running' ? start() : undefined)).catch(() => undefined);
  return {
    stop() {
      try {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
        setTimeout(() => void ctx.close().catch(() => undefined), 300);
      } catch {
        // Already closed.
      }
    },
  };
}
