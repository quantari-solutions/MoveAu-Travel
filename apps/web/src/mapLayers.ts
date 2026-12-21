import { useSyncExternalStore } from 'react';

/**
 * What the Drive map shows besides the road: car parks, fuel, traffic and live
 * public transport. The Dashboard tab switches them; the Drive map draws them.
 * Kept on this phone only.
 */

export type LayerKey = 'parking' | 'fuel' | 'traffic' | 'transport';
/** Which bays the Parking layer shows: the live-counted standard bays, or the accessible (disabled) bays OpenStreetMap maps. */
export type BayKind = 'standard' | 'accessible';

export interface MapLayers {
  parking: boolean;
  fuel: boolean;
  traffic: boolean;
  transport: boolean;
  /** Null until chosen here: the Profile's accessible-parking choice decides. */
  bays: BayKind | null;
}

export const LAYER_KEYS: LayerKey[] = ['parking', 'fuel', 'traffic', 'transport'];
export const LAYER_LABELS: Record<LayerKey, string> = { parking: 'Parking', fuel: 'Fuel', traffic: 'Traffic', transport: 'Transport' };
export const LAYER_ICONS: Record<LayerKey, string> = { parking: 'parking', fuel: 'fuel', traffic: 'alert', transport: 'public_transport' };
export const DEFAULT_LAYERS: MapLayers = { parking: true, fuel: false, traffic: true, transport: false, bays: null };
export const MAP_LAYERS_KEY = 'moveau.mapLayers.v1';

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const local = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage);

/** The saved choice, or the defaults for anything missing or odd. */
export function readLayers(storage: Pick<Storage, 'getItem'> | null = local()): MapLayers {
  try {
    const raw = JSON.parse(storage?.getItem(MAP_LAYERS_KEY) ?? 'null') as Partial<MapLayers> | null;
    if (!raw || typeof raw !== 'object') return DEFAULT_LAYERS;
    const flag = (key: LayerKey) => (typeof raw[key] === 'boolean' ? raw[key] : DEFAULT_LAYERS[key]);
    return { parking: flag('parking'), fuel: flag('fuel'), traffic: flag('traffic'), transport: flag('transport'), bays: raw.bays === 'standard' || raw.bays === 'accessible' ? raw.bays : null };
  } catch {
    return DEFAULT_LAYERS;
  }
}

let current: MapLayers = readLayers();
const listeners = new Set<() => void>();

export function setLayers(change: Partial<MapLayers> | ((layers: MapLayers) => Partial<MapLayers>), storage: Store | null = local()): MapLayers {
  current = { ...current, ...(typeof change === 'function' ? change(current) : change) };
  try {
    storage?.setItem(MAP_LAYERS_KEY, JSON.stringify(current));
  } catch {
    // Kept for this visit only.
  }
  listeners.forEach((listener) => listener());
  return current;
}

export const toggleLayer = (key: LayerKey) => setLayers((layers) => ({ [key]: !layers[key] }));

/** The layers as they are now, updating when the Dashboard tab or the map changes them. */
export function useMapLayers(): MapLayers {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
