import { useCallback, useEffect, useRef, useState } from 'react';
import { OPAL_CARDS, type Cuisine, type FoodPreferences, type FuelType, type OpalCard, type PriceLevel, type TransportMode } from '@moveau/shared-types';
import { isNative, setStatusBar } from './native';
import { onRefresh, trackRefresh } from './refresh';

export type ThemeChoice = 'dark' | 'light' | 'system';
/** When Ask MoveAU reads its answer aloud: after a spoken question, after every question, or never. */
export type SpeakChoice = 'voice' | 'always' | 'never';

export interface Settings {
  theme: ThemeChoice;
  /** What the traveller likes to be called; shown in greetings. Kept on this device, never sent. */
  name: string;
  /** The traveller's car, as they describe it ("Toyota Corolla"); shown with fuel prices. Kept on this device, never sent. */
  car: string;
  fuelType: FuelType;
  consumption: number;
  /** The tank, in litres: what a fill costs is worked out for it. */
  litres: number;
  speakAnswers: SpeakChoice;
  /** The voice answers are read in, by its id; null picks the most natural one installed. */
  voice: string | null;
  /** What the traveller eats and likes, for food suggestions on trips. Kept on this device. */
  food: FoodPreferences;
  /** The most to spend on a meal, in dollars a person, or null for any price. Kept on this device; sent only as a price band. */
  mealBudget: number | null;
  /** The cuisine picked as first choice in Profile, or null. Places serving it are suggested before the other liked cuisines. */
  favouriteCuisine: Cuisine | null;
  suggestFood: boolean;
  /** Send a problem report by itself when the app hits an error. No location is ever included. */
  autoReports: boolean;
  /** Speak turn-by-turn directions while navigating. */
  navVoice: boolean;
  /** The street map's colours, separate from the app's theme: light by default, because the dark map is hard to read outdoors. */
  mapStyle: 'light' | 'dark' | 'satellite';
  /** The colour of the car drawn on the map while driving. Kept on this device, never sent. */
  carColour: string;
  /** Which kinds of transport the map's Transport layer shows. */
  transitModes: TransportMode[];
  /** The Opal card public transport fares are worked out for. Kept on this device; sent only with a trip. */
  opalCard: OpalCard;
  /** Show accessible (disabled) bays first in parking lists and on the map, for a Mobility Parking Scheme permit holder. Kept on this device, never sent. */
  accessibleParking: boolean;
  /**
   * The traveller's work routine, for the morning plan: which days, when to be
   * at work, where home and work are, and how long getting ready takes. Kept on
   * this device; only the two places and the arrival time are sent, as a trip
   * to plan, never the days or the name of either place.
   */
  routine: Routine | null;
  /** What the car runs on: fuel, electric or a plug-in hybrid. The map shows fuel, chargers or both to match. */
  vehicleKind: VehicleKind;
  /** What the car needs from a charger, for filtering chargers on the phone. Kept on this device, never sent. */
  ev: EvNeeds;
  /** How the traveller usually gets about, from the welcome questions: puts the matching insights first. Kept on this device, never sent. */
  travelStyle: TravelStyle;
  /** Whether finished trips go into the trip log on this phone (the Dashboard's figures). */
  recordTrips: boolean;
  /** The most to spend on travel in a week, dollars, or null for no budget. Kept on this device, never sent. */
  weeklyBudget: number | null;
  /** The Dashboard's sections in the order chosen, and the ones turned off. */
  dashboard: DashboardLayout;
  /** The welcome questions were answered or skipped. */
  onboarded: boolean;
  /** Play the opening film's sound. Off until the traveller turns it on. */
  introSound: boolean;
  /** Play the opening film even when the phone has animations turned off or is light on memory. */
  introAlways: boolean;
  /**
   * Share anonymous usage: off by default. When on, the app adds one to a count
   * for a coarse area (the suburb or region the phone is already near, worked
   * out on the device), the platform and the app version, so the maker can see
   * which areas MoveAU is used in. No account, no identifier, no precise
   * location and no IP address is sent or stored; the count is not tied to this
   * phone.
   */
  shareUsage: boolean;
}

export type TravelStyle = 'mixed' | 'drive' | 'transit' | 'active';
export type DashSection = 'today' | 'numbers' | 'forecast' | 'tip' | 'modes' | 'safety' | 'details' | 'nearby' | 'places';
export const DASH_SECTIONS: DashSection[] = ['today', 'numbers', 'forecast', 'tip', 'modes', 'safety', 'details', 'nearby', 'places'];
export interface DashboardLayout {
  order: DashSection[];
  hidden: DashSection[];
}
export const DEFAULT_DASHBOARD: DashboardLayout = { order: DASH_SECTIONS, hidden: [] };

/** The saved layout made whole: unknown names dropped, sections added since put back in their usual place. */
export function dashboardLayout(saved: Partial<DashboardLayout> | null | undefined): DashboardLayout {
  const order = (saved?.order ?? []).filter((section, index, all) => DASH_SECTIONS.includes(section) && all.indexOf(section) === index);
  for (const section of DASH_SECTIONS) if (!order.includes(section)) order.splice(Math.min(DASH_SECTIONS.indexOf(section), order.length), 0, section);
  const hidden = (saved?.hidden ?? []).filter((section) => DASH_SECTIONS.includes(section));
  return { order, hidden: [...new Set(hidden)] };
}

export type VehicleKind = 'fuel' | 'electric' | 'hybrid';
export interface EvNeeds {
  /** The plug the car takes; 'any' shows every charger. */
  plug: 'any' | 'type2' | 'ccs2' | 'chademo' | 'tesla' | 'type1';
  /** The least power worth stopping for, kW (0 = any). */
  minKw: number;
  /** The most to pay a kWh in dollars, or null for any price. */
  maxPricePerKwh: number | null;
  /** Show chargers whose price is not listed (they cannot be checked against the most to pay). */
  showUnpriced: boolean;
  /** The battery's usable size, kWh: what a 10 to 80% charge costs is worked out for it. */
  batteryKwh: number;
}
export const DEFAULT_EV_NEEDS: EvNeeds = { plug: 'any', minKw: 0, maxPricePerKwh: null, showUnpriced: true, batteryKwh: 60 };

export interface RoutinePlace {
  name: string;
  location: { lng: number; lat: number };
  stopId?: string | null;
}

export interface Routine {
  /** Days at work: 1 Monday to 7 Sunday. */
  days: number[];
  /** When to be at work, "08:30", in the phone's time zone. */
  arriveBy: string;
  home: RoutinePlace | null;
  work: RoutinePlace | null;
  /** Minutes between waking and leaving the house. */
  readyMinutes: number;
  /** How to get there: whatever MoveAU recommends, or always public transport or the car. */
  mode: 'auto' | 'public_transport' | 'drive';
  /** Wake-up and leave-now alerts on the phone. */
  alerts: boolean;
}

export const DEFAULT_ROUTINE: Routine = { days: [1, 2, 3, 4, 5], arriveBy: '09:00', home: null, work: null, readyMinutes: 45, mode: 'auto', alerts: true };

export const NO_FOOD_PREFERENCES: FoodPreferences = { diets: [], likes: [], avoid: [], maxPriceLevel: null };
const DEFAULTS: Settings = {
  theme: 'dark', name: '', car: '', fuelType: 'U91', consumption: 8, litres: 50, speakAnswers: 'voice', voice: null, food: NO_FOOD_PREFERENCES, mealBudget: null, favouriteCuisine: null, suggestFood: true, autoReports: true, navVoice: true, mapStyle: 'light', carColour: 'red',
  transitModes: ['train', 'metro', 'bus', 'ferry', 'light_rail', 'coach', 'replacement_bus'],
  opalCard: 'adult',
  routine: null,
  accessibleParking: false,
  vehicleKind: 'fuel',
  ev: DEFAULT_EV_NEEDS,
  travelStyle: 'mixed',
  recordTrips: true,
  weeklyBudget: null,
  dashboard: DEFAULT_DASHBOARD,
  onboarded: false,
  introSound: false,
  introAlways: false,
  shareUsage: false,
};

/** The Opal card to send with a trip or a question: nothing for Adult, which the server assumes. */
export function opalCardToSend(settings: Pick<Settings, 'opalCard'>): { opalCard?: OpalCard } {
  return (OPAL_CARDS as readonly string[]).includes(settings.opalCard) && settings.opalCard !== 'adult' ? { opalCard: settings.opalCard } : {};
}

/**
 * The preferences to send with a trip, or null when none are set (the server then suggests without filtering).
 * Liked cuisines go in order of preference: the first choice, then the others in the order they were picked.
 */
/** The food side of the profile in words: "Indian first, then Italian and Pizza · vegetarian · up to $$", or null when nothing is set. */
/**
 * The price band a dollar budget falls in, as food places are rated (1 cheap to 4 very expensive): up to $20 a meal is
 * 1, up to $40 is 2, up to $80 is 3, anything more is 4. A place that does not say its prices is not ruled out.
 */
export function priceLevelFor(mealBudget: number | null): PriceLevel | null {
  if (mealBudget === null || !Number.isFinite(mealBudget) || mealBudget <= 0) return null;
  return mealBudget <= 20 ? 1 : mealBudget <= 40 ? 2 : mealBudget <= 80 ? 3 : 4;
}

/** The dollar budget if one is set, else the band Ask MoveAU was told ("cheap eats"), as a price band. */
function maxPriceLevelOf(settings: Pick<Settings, 'food' | 'mealBudget'>): PriceLevel | null {
  return settings.mealBudget !== null ? priceLevelFor(settings.mealBudget) : settings.food.maxPriceLevel;
}

export function foodProfileText(settings: Pick<Settings, 'food' | 'favouriteCuisine' | 'mealBudget'>, labels: { cuisine: Record<string, string>; diet: Record<string, string> }): string | null {
  const { food, favouriteCuisine } = settings;
  const budget = settings.mealBudget !== null && settings.mealBudget > 0 ? `up to $${Math.round(settings.mealBudget)} a meal` : food.maxPriceLevel ? `up to ${'$'.repeat(food.maxPriceLevel)}` : null;
  const likes = food.likes.filter((item) => item !== favouriteCuisine).map((item) => labels.cuisine[item] ?? item);
  const joined = likes.length <= 1 ? likes.join('') : `${likes.slice(0, -1).join(', ')} and ${likes[likes.length - 1]}`;
  const parts = [
    favouriteCuisine ? `${labels.cuisine[favouriteCuisine] ?? favouriteCuisine} first${likes.length ? `, then ${joined}` : ''}` : likes.length ? joined : null,
    food.avoid.length ? `not ${food.avoid.map((item) => labels.cuisine[item] ?? item).join(', ')}` : null,
    food.diets.length ? food.diets.map((item) => (labels.diet[item] ?? item).toLowerCase()).join(', ') : null,
    budget,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

export function foodToSend(settings: Pick<Settings, 'food' | 'favouriteCuisine' | 'mealBudget'>): FoodPreferences | null {
  const favourite = settings.favouriteCuisine && !settings.food.avoid.includes(settings.favouriteCuisine) ? settings.favouriteCuisine : null;
  const base = { ...settings.food, maxPriceLevel: maxPriceLevelOf(settings) };
  const food = favourite ? { ...base, likes: [favourite, ...base.likes.filter((cuisine) => cuisine !== favourite)] } : base;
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

/**
 * In the phone app the profile is also kept in the app's own storage (Capacitor Preferences), which the system never
 * clears the way it can clear a web view's storage. Whatever is there wins at start-up, so a saved profile comes back
 * even after the web storage was wiped. In a browser there is only web storage.
 */
async function readDurable(): Promise<Partial<Settings> | null> {
  if (!isNative()) return null;
  try {
    const { Preferences } = await import('@capacitor/preferences');
    const { value } = await Preferences.get({ key: KEY });
    return value ? (JSON.parse(value) as Partial<Settings>) : null;
  } catch {
    return null;
  }
}
function writeDurable(settings: Settings): void {
  if (!isNative()) return;
  void import('@capacitor/preferences')
    .then(({ Preferences }) => Preferences.set({ key: KEY, value: JSON.stringify(settings) }))
    .catch(() => undefined);
}

/** Someone who set up a profile before the welcome questions existed is not asked them. */
export function settled(settings: Settings): Settings {
  const before = !settings.onboarded && (settings.name.trim() !== '' || settings.routine !== null || settings.car.trim() !== '');
  return before ? { ...settings, onboarded: true } : settings;
}

/** Preferences live on this device only, until changed and saved again. Nothing is sent to the server. */
export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const [settings, setSettings] = useState<Settings>(() => settled(read(KEY, DEFAULTS)));
  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      write(KEY, next);
      writeDurable(next);
      return next;
    });
  }, []);
  useEffect(() => {
    let cancelled = false;
    void readDurable().then((durable) => {
      if (cancelled || !durable) return;
      setSettings((current) => {
        const next = settled({ ...current, ...durable });
        write(KEY, next);
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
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
  kind: 'car_park' | 'fuel_station' | 'restaurant';
  name: string;
  /** Street and suburb, for a restaurant. */
  address?: string;
  /** Where it is, so Saved can open it on the map. Items saved before this was kept have none. */
  location?: { lng: number; lat: number };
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

/** Waits between tries after a failed request: quick at first, then every minute. */
const RETRY_MS = [4_000, 10_000, 30_000, 60_000];

/**
 * Loads an API call, refreshing on an interval and when the app comes back to
 * the screen. A failed request is tried again by itself, and the last good
 * answer stays on screen meanwhile; `error` says what went wrong, for a calm
 * note, and the failure is recorded for "Send report". Refresh loads it
 * again at once.
 */
export function useApi<T>(load: () => Promise<T>, deps: unknown[], refreshMs?: number): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const failures = useRef(0);
  useEffect(() => {
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    setState((current) => (current.loading ? current : { ...current, loading: true }));
    trackRefresh(load())
      .then((data) => {
        if (cancelled) return;
        failures.current = 0;
        setState({ data, error: null, loading: false });
      })
      .catch((error: Error) => {
        if (cancelled) return;
        setState((current) => ({ data: current.data, error: error.message, loading: false }));
        retry = setTimeout(() => setTick((value) => value + 1), RETRY_MS[Math.min(failures.current, RETRY_MS.length - 1)]);
        failures.current++;
      });
    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
    };
  }, [...deps, tick]);
  useEffect(() => {
    if (!refreshMs) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setTick((value) => value + 1);
    }, refreshMs);
    // Back from the background: fetch at once rather than showing old data until the next refresh.
    const onVisible = () => {
      if (document.visibilityState === 'visible') setTick((value) => value + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshMs]);
  // Refresh (the button at the top) fetches everything again.
  useEffect(() => onRefresh(() => setTick((value) => value + 1)), []);
  return { ...state, reload: useCallback(() => setTick((value) => value + 1), []) };
}
