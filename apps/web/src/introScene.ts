/**
 * The journey in the opening: a traveller gets into a car, then boards a
 * train, a metro, a light rail and a ferry, and steps off at a suburb by the
 * water in the rain. Pure timing: where everyone is at time `t`, so the
 * canvas can draw it and the tests can check it.
 */
import { seg, soft, gentle } from './introTimeline';

export const LEG_KINDS = ['car', 'train', 'metro', 'light_rail', 'ferry'] as const;
export type LegKind = (typeof LEG_KINDS)[number];
export const LEG_LABELS: Record<LegKind, string> = { car: 'Car', train: 'Train', metro: 'Metro', light_rail: 'Light rail', ferry: 'Ferry' };

/** When the journey starts, how long each leg takes, and the arrival at the end. */
export const JOURNEY_AT = 400;
export const LEG_MS = 1_400;
export const ARRIVAL_AT = JOURNEY_AT + LEG_MS * LEG_KINDS.length;
export const ARRIVAL_MS = 2_600;
export const JOURNEY_END = ARRIVAL_AT + ARRIVAL_MS;

/** Where the traveller walks from and where the vehicle's door is, in metres across the scene. */
export const WALK_FROM = -2.6;
export const DOOR_X = -0.55;

export interface LegFrame {
  phase: 'leg';
  kind: LegKind;
  index: number;
  /** 0 to 1 through this leg. */
  u: number;
  /** How visible the scene is: wipes in and out at each end. */
  wipe: number;
  /** The vehicle's position across the scene, metres; 0 is its stop. */
  vehicleX: number;
  /** The traveller's position, metres, and how visible they are (they vanish into the vehicle). */
  personX: number;
  personAlpha: number;
  /** Stepping through the door, 0 on the platform to 1 inside. */
  board: number;
  /** Walking cycle, radians, for the legs and arms. */
  stride: number;
  /** The door, 0 closed to 1 open. */
  door: number;
  /** The wheels' and water's travel, metres, for rolling wheels and a wake. */
  travel: number;
}

export interface ArrivalFrame {
  phase: 'arrival';
  u: number;
  wipe: number;
  /** The ferry easing up to the wharf, metres. */
  vehicleX: number;
  personX: number;
  personAlpha: number;
  stride: number;
  /** Rain strength 0 to 1. */
  rain: number;
  /** Rings on the water strength 0 to 1. */
  ripples: number;
  travel: number;
}

export interface IdleFrame {
  phase: 'before' | 'after';
}

export type JourneyFrame = LegFrame | ArrivalFrame | IdleFrame;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Within a leg: the vehicle arrives, the traveller walks up and boards, the vehicle leaves. */
export function legAt(kind: LegKind, index: number, u: number): LegFrame {
  const arrive = seg(u, 0, 0.18, soft);
  const walk = seg(u, 0.14, 0.34, gentle);
  const board = seg(u, 0.5, 0.12, gentle);
  const depart = seg(u, 0.64, 0.36, (x) => x * x);
  // The vehicle comes in from one side and leaves by the other.
  const vehicleX = (arrive - 1) * 9 + depart * 14;
  const personX = WALK_FROM + (DOOR_X - WALK_FROM) * walk;
  const wipe = Math.min(seg(u, 0, 0.1), 1 - seg(u, 0.9, 0.1));
  return {
    phase: 'leg',
    kind,
    index,
    u,
    wipe,
    vehicleX,
    personX,
    personAlpha: 1 - board,
    board,
    stride: walk > 0 && walk < 1 ? u * 46 : 0,
    door: Math.min(seg(u, 0.4, 0.1), 1 - seg(u, 0.6, 0.06)),
    travel: vehicleX,
  };
}

/** The last stretch: the ferry comes alongside, the traveller steps onto the wharf, the rain falls on the water. */
export function arrivalAt(u: number): ArrivalFrame {
  const dock = seg(u, 0, 0.3, soft);
  const step = seg(u, 0.3, 0.3, gentle);
  return {
    phase: 'arrival',
    u,
    wipe: seg(u, 0, 0.1),
    vehicleX: (1 - dock) * -8,
    personX: DOOR_X + (1.9 - DOOR_X) * step,
    personAlpha: seg(u, 0.3, 0.08),
    stride: step > 0 && step < 1 ? u * 46 : 0,
    rain: seg(u, 0.1, 0.5),
    ripples: seg(u, 0.2, 0.5),
    travel: (1 - dock) * -8,
  };
}

/** Everything at time `t` (ms since the opening began). */
export function journeyAt(t: number): JourneyFrame {
  if (t < JOURNEY_AT) return { phase: 'before' };
  if (t >= JOURNEY_END) return { phase: 'after' };
  if (t >= ARRIVAL_AT) return arrivalAt(clamp01((t - ARRIVAL_AT) / ARRIVAL_MS));
  const index = Math.min(LEG_KINDS.length - 1, Math.floor((t - JOURNEY_AT) / LEG_MS));
  return legAt(LEG_KINDS[index]!, index, clamp01((t - JOURNEY_AT - index * LEG_MS) / LEG_MS));
}
