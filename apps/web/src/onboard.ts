import { useEffect, useRef, useState } from 'react';
import type { TransportMode } from '@moveau/shared-types';
import { api, type VehiclePosition } from './api';
import type { Fix } from './location';

/**
 * Working out that the traveller is on board a train, metro, bus, ferry or
 * light rail, from the phone alone and Transport for NSW's live vehicle
 * positions. The phone says how fast it is moving and which way; the feed
 * says where each service is, how fast and which way. When the phone keeps
 * pace with one service for a while, the traveller is on it.
 *
 * Nothing is guessed from speed alone: a car on a road beside the line moves
 * at train speeds too. A service is named only when its reported position,
 * speed and direction match the phone's, twice in a row. The phone's
 * position is compared on the phone; it is never sent to the server for this
 * (the vehicles request carries a box of about a kilometre, rounded).
 */

/** Below this the phone is walking or standing: nothing is checked. */
const MOVING_MPS = 3.5;
/** A matched service's reported position may be this far from the phone (feed lag, GPS in a tunnel or a cutting). */
const NEAR_METRES: Record<TransportMode, number> = { train: 350, metro: 350, light_rail: 200, bus: 150, coach: 150, ferry: 400, replacement_bus: 150 };
/** How different the speeds may be, as a share of the faster one, with a floor in metres a second. */
const SPEED_SHARE = 0.45;
const SPEED_FLOOR_MPS = 5;
/** How far apart the headings may be, in degrees, when both are known. */
const HEADING_DEGREES = 55;
/** How often the live positions are asked for while the phone is moving. */
const CHECK_EVERY_MS = 12_000;
/** A match must hold this many checks in a row before the traveller is told. */
const CONFIRM_CHECKS = 2;
/** Misses in a row before an on-board service is dropped (a station stop, a tunnel, a late feed). */
const DROP_AFTER_MISSES = 5;
/** Standing still for this long ends the ride (the traveller got off). */
const STILL_FOR_MS = 4 * 60_000;

export interface OnBoard {
  mode: TransportMode;
  /** The service as the feed labels it ("T1 North Shore Line", "M1", "732"), or null. */
  label: string | null;
  operator: string | null;
  /** The phone's speed, km/h, rounded; null when the phone does not say. */
  speedKmh: number | null;
  /** The vehicle's key in the feed, so the map can mark it. */
  vehicleKey: string;
  since: number;
}

export const metresBetween = (a: { lng: number; lat: number }, b: { lng: number; lat: number }): number => {
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
};

const headingGap = (a: number, b: number): number => {
  const gap = Math.abs(((a - b) % 360) + 360) % 360;
  return gap > 180 ? 360 - gap : gap;
};

export const vehicleKeyOf = (vehicle: VehiclePosition): string => vehicle.vehicleId ?? vehicle.tripId ?? `${vehicle.mode}:${vehicle.label ?? ''}:${vehicle.location.lng.toFixed(4)},${vehicle.location.lat.toFixed(4)}`;

/**
 * The live service the phone is keeping pace with, or null. A candidate must
 * have a live (not estimated) position within the mode's distance, a speed
 * within the allowance of the phone's, and a heading within the allowance
 * when both are known. The closest in distance and speed wins.
 */
export function matchVehicle(fix: Fix, vehicles: VehiclePosition[]): VehiclePosition | null {
  if (fix.speed === null || fix.speed < MOVING_MPS) return null;
  let best: { vehicle: VehiclePosition; score: number } | null = null;
  for (const vehicle of vehicles) {
    if (vehicle.state !== 'LIVE' || vehicle.positionSource === 'ESTIMATED') continue;
    const metres = metresBetween(fix, vehicle.location);
    if (metres > NEAR_METRES[vehicle.mode]) continue;
    if (vehicle.speedMetresPerSecond !== null) {
      const allowance = Math.max(SPEED_FLOOR_MPS, Math.max(fix.speed, vehicle.speedMetresPerSecond) * SPEED_SHARE);
      if (Math.abs(fix.speed - vehicle.speedMetresPerSecond) > allowance) continue;
      // A service the feed says is standing still is not what a moving phone is on.
      if (vehicle.speedMetresPerSecond < 1 && fix.speed > 6) continue;
    }
    if (fix.heading !== null && vehicle.bearing !== null && headingGap(fix.heading, vehicle.bearing) > HEADING_DEGREES) continue;
    const score = metres / NEAR_METRES[vehicle.mode] + (vehicle.speedMetresPerSecond === null ? 0.5 : Math.abs(fix.speed - vehicle.speedMetresPerSecond) / 10);
    if (!best || score < best.score) best = { vehicle, score };
  }
  return best?.vehicle ?? null;
}

/** A box of about a kilometre around the phone, rounded so the server sees a grid cell, not the exact spot. */
export function boxAround(fix: { lng: number; lat: number }): string {
  const lng = Math.round(fix.lng * 100) / 100;
  const lat = Math.round(fix.lat * 100) / 100;
  return [lng - 0.012, lat - 0.01, lng + 0.012, lat + 0.01].map((value) => value.toFixed(3)).join(',');
}

/**
 * What the ride looks like from inside: the same service matched over and
 * over. Kept between checks so one missed position (a tunnel, a late feed)
 * does not end the ride, and a stop at a station does not either.
 */
export interface RideState {
  onBoard: OnBoard | null;
  /** The candidate being confirmed and how many checks in a row it has matched. */
  candidate: { key: string; hits: number } | null;
  misses: number;
  stillSince: number | null;
}

export const NO_RIDE: RideState = { onBoard: null, candidate: null, misses: 0, stillSince: null };

/** One check: the phone's fix and the live vehicles near it. Pure, so it can be tested. */
export function step(state: RideState, fix: Fix | null, vehicles: VehiclePosition[] | null, now: number): RideState {
  if (!fix) return NO_RIDE;
  const moving = fix.speed !== null && fix.speed >= 0.7;
  const stillSince = moving ? null : (state.stillSince ?? now);
  if (stillSince !== null && now - stillSince >= STILL_FOR_MS) return NO_RIDE;
  if (!vehicles) return { ...state, stillSince };
  const match = matchVehicle(fix, vehicles);
  const speedKmh = fix.speed === null ? null : Math.round(fix.speed * 3.6);
  if (match) {
    const key = vehicleKeyOf(match);
    const hits = state.candidate?.key === key ? state.candidate.hits + 1 : 1;
    if (state.onBoard?.vehicleKey === key || hits >= CONFIRM_CHECKS) {
      const since = state.onBoard?.vehicleKey === key ? state.onBoard.since : now;
      return { onBoard: { mode: match.mode, label: match.label, operator: match.operator ?? null, speedKmh, vehicleKey: key, since }, candidate: { key, hits }, misses: 0, stillSince };
    }
    return { ...state, candidate: { key, hits }, misses: 0, stillSince };
  }
  if (state.onBoard) {
    const misses = state.misses + 1;
    if (misses >= DROP_AFTER_MISSES) return { ...NO_RIDE, stillSince };
    return { ...state, onBoard: { ...state.onBoard, speedKmh }, misses, stillSince };
  }
  return { ...state, candidate: null, misses: 0, stillSince };
}

/**
 * The service the traveller is on board, worked out from the phone's speed
 * and direction against the live positions, or null. Checks only while the
 * phone is moving at more than walking pace, and never in a browser tab that
 * is hidden.
 */
export function useOnBoard(fix: Fix | null, enabled = true): OnBoard | null {
  const [state, setState] = useState<RideState>(NO_RIDE);
  const fixRef = useRef(fix);
  fixRef.current = fix;
  const stateRef = useRef(state);
  stateRef.current = state;
  const moving = fix !== null && fix.speed !== null && fix.speed >= MOVING_MPS;
  const riding = state.onBoard !== null;
  useEffect(() => {
    if (!enabled) {
      setState(NO_RIDE);
      return;
    }
    if (!moving && !riding) return;
    let stopped = false;
    const check = async () => {
      const current = fixRef.current;
      if (!current || document.visibilityState === 'hidden') return;
      let vehicles: VehiclePosition[] | null = null;
      try {
        vehicles = (await api.vehicles(boxAround(current))).data;
      } catch {
        vehicles = null;
      }
      if (!stopped) setState((previous) => step(previous, fixRef.current, vehicles, Date.now()));
    };
    void check();
    const timer = setInterval(() => void check(), CHECK_EVERY_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [enabled, moving, riding]);
  // A phone that stops reporting (location off) ends the ride.
  useEffect(() => {
    if (fix === null) setState(NO_RIDE);
  }, [fix === null]);
  return state.onBoard;
}
