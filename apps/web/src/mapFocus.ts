import { useCallback, useSyncExternalStore } from 'react';
import type { LngLat } from '@moveau/shared-types';
import type { TripBriefing } from './api';

/** A place the Live Map should show next: it flies there and opens the details. */
export interface MapFocus {
  kind: 'parking' | 'fuel' | 'incident';
  id: string;
  location: LngLat;
}

let pending: MapFocus | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

/** Opens the Live Map on one place. */
export function showOnMap(focus: MapFocus): void {
  pending = focus;
  notify();
  location.hash = 'map';
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The place waiting to be shown, and a way to mark it handled. */
export function useMapFocus(): [MapFocus | null, () => void] {
  const focus = useSyncExternalStore(subscribe, () => pending);
  const clear = useCallback(() => {
    pending = null;
    notify();
  }, []);
  return [focus, clear];
}

/** A trip briefing handed from Ask MoveAU to the Trips screen. */
let pendingTrip: TripBriefing | null = null;
const tripListeners = new Set<() => void>();

export function openTrip(briefing: TripBriefing): void {
  pendingTrip = briefing;
  tripListeners.forEach((listener) => listener());
  location.hash = 'trips';
}

export function useTripFocus(): [TripBriefing | null, () => void] {
  const trip = useSyncExternalStore(
    (listener) => {
      tripListeners.add(listener);
      return () => tripListeners.delete(listener);
    },
    () => pendingTrip,
  );
  const clear = useCallback(() => {
    pendingTrip = null;
    tripListeners.forEach((listener) => listener());
  }, []);
  return [trip, clear];
}

/** A request to open Directions on the map, from another screen. */
let pendingDirections = false;
const directionListeners = new Set<() => void>();

export function requestDirections(): void {
  pendingDirections = true;
  directionListeners.forEach((listener) => listener());
  location.hash = 'map';
}

export function useDirectionsRequest(): [boolean, () => void] {
  const wanted = useSyncExternalStore(
    (listener) => {
      directionListeners.add(listener);
      return () => directionListeners.delete(listener);
    },
    () => pendingDirections,
  );
  const clear = useCallback(() => {
    pendingDirections = false;
    directionListeners.forEach((listener) => listener());
  }, []);
  return [wanted, clear];
}
