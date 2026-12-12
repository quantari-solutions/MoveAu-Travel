/**
 * The opening: timing for the MoveAU intro (the Quantari Signature card,
 * as TheatreSync plays it, with MoveAU's own 3D scene), and the rule for
 * when it plays. Pure functions, so the timeline can be tested.
 */

/** Total length, ms. Slow on purpose: the glow leads, the title blooms, one swell, then the fade. */
export const INTRO_MS = 6_600;
/** Away from the app this long and the opening plays again when it comes back (TheatreSync's rule). */
export const REPLAY_AFTER_MS = 30 * 60_000;

/** 0 before `start`, 1 after `start + length`, eased in between. */
export function seg(t: number, start: number, length: number, ease: (x: number) => number = gentle): number {
  return ease(Math.min(1, Math.max(0, (t - start) / length)));
}

/** A rise and fall centred on `start + length / 2`. */
export function bell(t: number, start: number, length: number): number {
  const x = Math.min(1, Math.max(0, (t - start) / length));
  return Math.sin(Math.PI * x);
}

/** Sine-like easing with no sudden starts or stops. */
export const gentle = (x: number): number => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));
/** Softer start, settles gently. */
export const soft = (x: number): number => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;

export interface IntroFrame {
  /** Overall glow strength behind everything. */
  glow: number;
  /** The Quantari mark: 0 hidden to 1 in place. */
  mark: number;
  /** The light sweeping across the mark, 0 to 1 across; outside that range it is not drawn. */
  sheen: number;
  eyebrow: number;
  title: number;
  /** The title's own halo. */
  bloom: number;
  line: number;
  tag: number;
  /** One slow swell of the whole glow. */
  swell: number;
  /** The scene: the road grid and route drawing in, 0 to 1. */
  scene: number;
  /** 1 while visible, falling to 0 at the end. */
  out: number;
  /** The veil: 1 is black. */
  veil: number;
}

/** Where everything is at time `t` (ms). Timeline as TheatreSync's: glow 0–1.8 s, mark 0.3–1.8 s, sheen 1.4–3.3 s, eyebrow 2.3 s, title 2.7–3.9 s, bloom 2.9–4.6 s, line 3.5–4.9 s, tagline 3.9 s, swell peaking at 5.05 s, fade 5.7–6.6 s. */
export function frameAt(t: number): IntroFrame {
  const swell = bell(t, 4_300, 1_500);
  const out = 1 - seg(t, 5_700, 900);
  return {
    glow: seg(t, 0, 1_800) * (1 + 0.6 * swell),
    mark: seg(t, 300, 1_500, soft),
    sheen: (t - 1_400) / 1_900,
    eyebrow: seg(t, 2_300, 900, soft),
    title: seg(t, 2_700, 1_200, soft),
    bloom: seg(t, 2_900, 1_700),
    line: seg(t, 3_500, 1_400),
    tag: seg(t, 3_900, 900, soft),
    swell,
    scene: seg(t, 200, 2_600),
    out,
    veil: Math.max(1 - seg(t, 0, 900), seg(t, 5_700, 900)),
  };
}

export interface IntroGate {
  /** Whether the opening has played since the app was started. */
  played: boolean;
  /** When the app last left the screen, or null while it is on screen. */
  hiddenAt: number | null;
}

/**
 * Plays when the app starts fresh, and again when it comes back after 30+
 * minutes away. Never on a quick switch. It plays whatever the device's
 * motion setting says: the opening is the app's signature, it runs on its own
 * clock rather than system animations, and a tap ends it at once.
 */
export function shouldPlay(gate: IntroGate, now: number): boolean {
  if (!gate.played) return true;
  return gate.hiddenAt !== null && now - gate.hiddenAt >= REPLAY_AFTER_MS;
}
