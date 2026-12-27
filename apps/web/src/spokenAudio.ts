import { registerPlugin } from '@capacitor/core';
import { isNative } from './native';

/**
 * Spoken guidance that behaves like a car navigation app: while MoveAU speaks,
 * other audio (music, a podcast, a YouTube video) ducks — drops in volume for a
 * moment and then comes back — instead of being stopped. This is the bridge to
 * the native SpokenAudio plugin (SpokenAudioPlugin.swift / .java). In a browser
 * every function here is a no-op, because there is no other app's audio to
 * manage and no plugin to call.
 */
interface SpokenAudioPlugin {
  /** Lower other apps' audio while MoveAU speaks. */
  duck(): Promise<void>;
  /** Let other apps' audio return to full volume. */
  unduck(): Promise<void>;
  /** Play one spoken clip (MP3 as base64) through the phone's own player. Resolves when it ends. */
  play(options: { data: string; type: string }): Promise<void>;
  /** Stop the clip playing now. */
  stop(): Promise<void>;
}

const plugin = registerPlugin<SpokenAudioPlugin>('SpokenAudio');

/** Lowers other apps' audio while MoveAU speaks, the way a car navigation app does. Nothing in a browser. */
export function duckOthers(): void {
  if (isNative()) void plugin.duck().catch(() => undefined);
}

/** Lets the other app's audio return to full volume once MoveAU has finished speaking. */
export function endDuck(): void {
  if (isNative()) void plugin.unduck().catch(() => undefined);
}

/** The base64 of a blob, without the leading `data:...;base64,` of the data URL. */
function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the audio.'));
    reader.readAsDataURL(blob);
  });
}

export interface SpokenPlayback {
  /** Settles when the clip has finished; rejects if it could not play or was stopped before the end. */
  done: Promise<void>;
  /** Stops the clip early. */
  stop: () => void;
}

/**
 * Plays a spoken clip through the phone's own audio player, so other audio
 * ducks instead of stopping. For the app only; the caller keeps to the browser's
 * own audio otherwise.
 */
export async function playSpoken(blob: Blob): Promise<SpokenPlayback> {
  const data = await toBase64(blob);
  const done = plugin.play({ data, type: blob.type || 'audio/mpeg' });
  return { done, stop: () => void plugin.stop().catch(() => undefined) };
}
