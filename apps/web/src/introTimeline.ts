/**
 * The opening's timing, and the rule for when it plays. Pure functions, so
 * the timeline can be tested without a screen.
 *
 * One continuous shot, about seven and a half seconds: the Earth turns out of
 * the dark and the camera closes on Australia as gold lines join its cities;
 * it passes through cloud into Sydney Harbour at night, where cars, trains and
 * ferries move; gold routes light up across the roads, rails and water; they
 * run together into the MoveAU emblem; the app is underneath.
 */

/** The whole opening, ms. A tap or Skip ends it at any time. */
export const INTRO_MS = 7_600;
/** The cut from the Earth to the harbour, hidden inside a pass through cloud. */
export const CITY_AT = 2_100;
/** The gold routes start to light. */
export const ROUTES_AT = 3_900;
/** The routes run together toward the emblem. */
export const CONVERGE_AT = 5_500;
/** The emblem arrives. */
export const LOGO_AT = 5_950;
/** The last fade to the app. */
export const FADE_AT = 6_950;
/** The short branded moment on later launches, ms. */
export const SHORT_MS = 900;
/** The still card shown instead when motion is reduced or the phone cannot draw the scene, ms. */
export const STILL_MS = 1_500;
/** Away from the app this long and the short moment plays again when it comes back. */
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
  /** Which world is on screen. */
  world: 'earth' | 'city';
  /** The approach to Australia, 0 far to 1 close. */
  earth: number;
  /** The gold lines between the cities on the globe, 0 to 1 drawn. */
  arcs: number;
  /** The glide over the harbour, 0 to 1. */
  city: number;
  /** The gold routes over the harbour, 0 to 1 drawn. */
  routes: number;
  /** The routes running together toward the emblem, 0 to 1. */
  converge: number;
  /** How bright the 3D scene is: it dims behind the emblem. */
  scene: number;
  /** The emblem: 0 hidden to 1 in place. */
  mark: number;
  /** The light sweeping across the emblem, 0 to 1 across; outside that range it is not drawn. */
  sheen: number;
  title: number;
  line: number;
  tag: number;
  by: number;
  /** The veil: 1 is black. It closes for the pass through cloud and at the end. */
  veil: number;
  /** 1 while visible, falling to 0 at the end. */
  out: number;
}

/** Where everything is at time `t` (ms). */
export function frameAt(t: number): IntroFrame {
  const out = 1 - seg(t, FADE_AT, INTRO_MS - FADE_AT);
  const cloud = bell(t, CITY_AT - 320, 640);
  const logo = t - LOGO_AT;
  return {
    world: t < CITY_AT ? 'earth' : 'city',
    earth: seg(t, 0, CITY_AT + 200, gentle),
    arcs: seg(t, 500, 1_400),
    city: seg(t, CITY_AT - 100, CONVERGE_AT + 600 - CITY_AT, gentle),
    routes: seg(t, ROUTES_AT, 1_500),
    converge: seg(t, CONVERGE_AT, 650, soft),
    scene: 1 - 0.86 * seg(t, CONVERGE_AT + 150, 700),
    mark: seg(logo, 0, 650, soft),
    sheen: (logo - 350) / 900,
    title: seg(logo, 200, 550, soft),
    line: seg(logo, 380, 500),
    tag: seg(logo, 480, 450, soft),
    by: seg(logo, 550, 400, soft),
    veil: Math.max(1 - seg(t, 0, 700), cloud * 0.92, 0.5 * seg(logo, -200, 700), 1 - out),
    out,
  };
}

/** The short moment on later launches: the emblem and the name, in and out. */
export function shortFrameAt(t: number, length = SHORT_MS): { mark: number; title: number; out: number } {
  const out = 1 - seg(t, length * 0.62, length * 0.38);
  return { mark: seg(t, 0, length * 0.4, soft), title: seg(t, length * 0.12, length * 0.4, soft), out };
}

export interface IntroGate {
  /** Whether an opening has played since the app was started. */
  played: boolean;
  /** When the app last left the screen, or null while it is on screen. */
  hiddenAt: number | null;
}

export type IntroMode = 'full' | 'short';

/**
 * The whole film plays once, the first time MoveAU is opened on this phone.
 * After that a start, or a return after 30+ minutes away, gets only the short
 * branded moment, and a quick switch gets nothing. The film can be played
 * again from Profile, About MoveAU.
 */
export function introMode(gate: IntroGate, now: number, seenBefore: boolean): IntroMode | null {
  if (!gate.played) return seenBefore ? 'short' : 'full';
  return gate.hiddenAt !== null && now - gate.hiddenAt >= REPLAY_AFTER_MS ? 'short' : null;
}

/** Why a phone gets the still card instead of the 3D film, or null when it gets the film. */
export type StillReason = 'motion' | 'slight';
export function stillReason(device: { reducedMotion: boolean; cores: number | undefined; memoryGb: number | undefined }): StillReason | null {
  if (device.reducedMotion) return 'motion';
  // Browsers round memory down to 0.25, 0.5, 1, 2, 4 or 8: "2" covers ordinary 3 GB phones, which draw the film fine.
  if (device.memoryGb !== undefined && device.memoryGb < 2) return 'slight';
  return device.cores !== undefined && device.cores <= 2 ? 'slight' : null;
}
/** Whether the phone should get the still card instead of the 3D film. */
export function wantsStill(device: { reducedMotion: boolean; cores: number | undefined; memoryGb: number | undefined }): boolean {
  return stillReason(device) !== null;
}
