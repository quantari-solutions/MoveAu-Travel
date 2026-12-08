import { useCallback, useEffect, useState } from 'react';
import type { Cuisine, FoodPreferences, FuelType } from '@moveau/shared-types';
import { setStatusBar } from './native';

export type ThemeChoice = 'dark' | 'light' | 'system';
/** When Ask MoveAU reads its answer aloud: after a spoken question, after every question, or never. */
export type SpeakChoice = 'voice' | 'always' | 'never';

export interface Settings {
  theme: ThemeChoice;
  fuelType: FuelType;
  consumption: number;
  litres: number;
  speakAnswers: SpeakChoice;
  /** The voice answers are read in, by its id; null picks the most natural one installed. */
  voice: string | null;
  /** What the traveller eats and likes, for food suggestions on trips. Kept on this device. */
  food: FoodPreferences;
  /** The cuisine picked as first choice in Profile, or null. Places serving it are suggested before the other liked cuisines. */
  favouriteCuisine: Cuisine | null;
  suggestFood: boolean;
}

export const NO_FOOD_PREFERENCES: FoodPreferences = { diets: [], likes: [], avoid: [], maxPriceLevel: null };
const DEFAULTS: Settings = {
  theme: 'dark', fuelType: 'U91', consumption: 8, litres: 50, speakAnswers: 'voice', voice: null, food: NO_FOOD_PREFERENCES, favouriteCuisine: null, suggestFood: true,
};

/**
 * The preferences to send with a trip, or null when none are set (the server then suggests without filtering).
 * Liked cuisines go in order of preference: the first choice, then the others in the order they were picked.
 */
export function foodToSend(settings: Pick<Settings, 'food' | 'favouriteCuisine'>): FoodPreferences | null {
  const favourite = settings.favouriteCuisine && !settings.food.avoid.includes(settings.favouriteCuisine) ? settings.favouriteCuisine : null;
  const food = favourite ? { ...settings.food, likes: [favourite, ...settings.food.likes.filter((cuisine) => cuisine !== favourite)] } : settings.food;
  return food.diets.length || food.likes.length || food.avoid.length || food.maxPriceLevel !== null ? food : null;
}
const KEY = 'moveau.settings.v1';
const SAVED_KEY = 'moveau.saved.v1';

/** Storage can be missing or refuse writes (private browsing, sandboxed frames); the app then keeps settings for this visit only. */
function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not saved between visits; the in-memory state still applies.
  }
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

/** Preferences live on this device only. Nothing is sent to the server. */
export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const [settings, setSettings] = useState<Settings>(() => read(KEY, DEFAULTS));
  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      write(KEY, next);
      return next;
    });
  }, []);
  useEffect(() => {
    const apply = () => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#050508' : '#f7f5ef');
      setStatusBar(dark ? 'dark' : 'light');
    };
    apply();
    if (settings.theme !== 'system') return;
    const media = matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [settings.theme]);
  return [settings, update];
}

export interface SavedItem {
  id: string;
  kind: 'car_park' | 'fuel_station';
  name: string;
  savedAt: string;
}

export function useSaved(): [SavedItem[], (item: Omit<SavedItem, 'savedAt'>) => void, (id: string) => boolean] {
  const [saved, setSaved] = useState<SavedItem[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]') as SavedItem[];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== SAVED_KEY) return;
      try {
        setSaved(JSON.parse(event.newValue ?? '[]') as SavedItem[]);
      } catch {
        setSaved([]);
      }
    };
    addEventListener('storage', sync);
    return () => removeEventListener('storage', sync);
  }, []);
  const toggle = useCallback((item: Omit<SavedItem, 'savedAt'>) => {
    setSaved((current) => {
      const next = current.some((entry) => entry.id === item.id) ? current.filter((entry) => entry.id !== item.id) : [...current, { ...item, savedAt: new Date().toISOString() }];
      write(SAVED_KEY, next);
      return next;
    });
  }, []);
  const isSaved = useCallback((id: string) => saved.some((entry) => entry.id === id), [saved]);
  return [saved, toggle, isSaved];
}

/** Loads an API call, refreshing on an interval. Errors are shown, not hidden. */
export function useApi<T>(load: () => Promise<T>, deps: unknown[], refreshMs?: number): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    load()
      .then((data) => !cancelled && setState({ data, error: null, loading: false }))
      .catch((error: Error) => !cancelled && setState((current) => ({ data: current.data, error: error.message, loading: false })));
    return () => {
      cancelled = true;
    };
  }, [...deps, tick]);
  useEffect(() => {
    if (!refreshMs) return;
    const timer = setInterval(() => setTick((value) => value + 1), refreshMs);
    return () => clearInterval(timer);
  }, [refreshMs]);
  return { ...state, reload: () => setTick((value) => value + 1) };
}
