/**
 * Place search over Google Places (the "New" Places API, Text Search): it
 * knows practically every business, shop and landmark in Australia, where
 * OpenStreetMap knows only the ones volunteers have mapped. It is a paid service, so it runs
 * only when its key, ENABLE_GOOGLE_PLACES, ENABLE_PAID_APIS and a budget are
 * set, and a monthly cap on searches bounds the spend. Only the words typed
 * and a rounded position go to Google, never who asked.
 *
 * Pricing as Google publishes it (read 10 December 2026): Text Search Pro,
 * 5,000 calls a month free, then USD 32 per 1,000. The field mask below asks
 * only for what the Pro tier includes.
 */
import type { Eatery, Place } from './routing';

/** Google place types a traveller calls a restaurant. */
const EATERY_TYPES = new Set([
  'restaurant', 'cafe', 'coffee_shop', 'bakery', 'bar', 'pub', 'meal_takeaway', 'meal_delivery', 'fast_food_restaurant', 'food_court', 'ice_cream_shop', 'dessert_shop', 'sandwich_shop', 'pizza_restaurant',
  'indian_restaurant', 'italian_restaurant', 'chinese_restaurant', 'thai_restaurant', 'japanese_restaurant', 'korean_restaurant', 'vietnamese_restaurant', 'mexican_restaurant', 'lebanese_restaurant', 'middle_eastern_restaurant',
  'greek_restaurant', 'turkish_restaurant', 'seafood_restaurant', 'steak_house', 'hamburger_restaurant', 'vegetarian_restaurant', 'vegan_restaurant', 'sushi_restaurant', 'ramen_restaurant', 'american_restaurant', 'brunch_restaurant',
  'breakfast_restaurant', 'barbecue_restaurant', 'mediterranean_restaurant', 'spanish_restaurant', 'french_restaurant', 'indonesian_restaurant', 'asian_restaurant', 'african_restaurant', 'brazilian_restaurant', 'afghani_restaurant',
  'diner', 'tea_house', 'juice_shop', 'wine_bar', 'food', 'bagel_shop', 'donut_shop', 'cafeteria', 'buffet_restaurant', 'fine_dining_restaurant', 'dog_cafe', 'cat_cafe', 'candy_store', 'chocolate_shop', 'acai_shop',
]);

/** How a Google primary type reads in the app: "indian_restaurant" is "Indian restaurant". */
export function kindWords(type: string | null | undefined): string {
  if (!type) return 'Restaurant';
  const words = type.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

interface GooglePlace {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  primaryType?: string;
  types?: string[];
  /** Google's average rating, 1 to 5, and how many people gave one. Only when asked for. */
  rating?: number;
  userRatingCount?: number;
}

/** Google's rating as the app shows it; absent when Google gave none. Never invented. */
export function ratingOf(place: GooglePlace): { rating: number; ratings: number } | null {
  if (typeof place.rating !== 'number' || !(place.rating > 0)) return null;
  return { rating: place.rating, ratings: typeof place.userRatingCount === 'number' ? place.userRatingCount : 0 };
}

export interface GooglePlacesResponse {
  places?: GooglePlace[];
}

export class GooglePlacesError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

/** When a place is open, from Google: open now, the next close and open times, and whether it has closed for good. */
export interface PlaceHours {
  /** null when Google does not say (no hours listed). */
  openNow: boolean | null;
  /** Epoch ms of the next closing and opening, when Google gives them. */
  nextCloseAt: number | null;
  nextOpenAt: number | null;
  /** 'OPERATIONAL', 'CLOSED_TEMPORARILY' or 'CLOSED_PERMANENTLY', when Google says. */
  businessStatus: string | null;
  /** "Monday: 11:00 am – 10:30 pm" and so on, as Google writes them. */
  week: string[];
}

interface GoogleHoursAnswer {
  businessStatus?: string;
  currentOpeningHours?: { openNow?: boolean; nextCloseTime?: string; nextOpenTime?: string; weekdayDescriptions?: string[] };
  regularOpeningHours?: { weekdayDescriptions?: string[] };
}

/** Google's answer as the app's hours; unknown stays unknown (null), never guessed. */
export function hoursFromGoogle(answer: GoogleHoursAnswer): PlaceHours {
  const current = answer.currentOpeningHours;
  const time = (iso: string | undefined) => {
    const at = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(at) ? at : null;
  };
  return {
    openNow: typeof current?.openNow === 'boolean' ? current.openNow : null,
    nextCloseAt: time(current?.nextCloseTime),
    nextOpenAt: time(current?.nextOpenTime),
    businessStatus: typeof answer.businessStatus === 'string' ? answer.businessStatus : null,
    week: (current?.weekdayDescriptions ?? answer.regularOpeningHours?.weekdayDescriptions ?? []).filter((line) => typeof line === 'string').slice(0, 7),
  };
}

export interface GooglePlacesOptions {
  apiKey: string;
  /** Searches per calendar month (UTC); 0 stops it. */
  monthlySearches: number;
  /**
   * Of those, how many may ask for ratings too (Google's dearer "Enterprise"
   * answer); 0 never asks. Once used up, searches carry on without ratings.
   */
  monthlyRatingSearches?: number;
  /** Opening-hours lookups (Place Details) per calendar month; 0 never asks. */
  monthlyHoursLookups?: number;
  fetch: typeof fetch;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
}

/** Google's answer as the app's eateries: Australian places to eat only, each with Google's id ("g:ChIJ…") to save by. */
export function eateriesFromGoogle(response: GooglePlacesResponse): Eatery[] {
  const eateries: Eatery[] = [];
  for (const place of response.places ?? []) {
    const name = place.displayName?.text?.trim();
    if (!name || !place.location || !place.id) continue;
    const types = place.types ?? [];
    if (!types.some((type) => EATERY_TYPES.has(type)) && !(place.primaryType && EATERY_TYPES.has(place.primaryType))) continue;
    const address = (place.formattedAddress ?? '').replace(/,?\s*Australia$/i, '').trim();
    if (!/\b(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\b/.test(address) && place.formattedAddress && !/Australia$/i.test(place.formattedAddress)) continue;
    const rated = ratingOf(place);
    eateries.push({ id: `g:${place.id}`, name, address, location: { lng: place.location.longitude, lat: place.location.latitude }, kind: place.primaryType ?? 'restaurant', ...(rated ?? {}) });
  }
  return eateries;
}

/** Google's answer as the app's places: every kind of business or landmark, Australian ones only, Google's id kept so the app can tell it from an OpenStreetMap place. */
export function placesFromGoogle(response: GooglePlacesResponse): Place[] {
  const places: Place[] = [];
  for (const place of response.places ?? []) {
    const name = place.displayName?.text?.trim();
    if (!name || !place.location) continue;
    const full = place.formattedAddress ?? '';
    if (full && !/Australia$/i.test(full) && !/\b(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\b/.test(full)) continue;
    // "Koala Living, Camden Valley Way, Casula NSW 2170": the name is not repeated in the address.
    const address = full.replace(/,?\s*Australia$/i, '').replace(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')},\\s*`, 'i'), '').trim();
    const rated = ratingOf(place);
    places.push({ name, address, location: { lng: place.location.longitude, lat: place.location.latitude }, kind: place.primaryType ?? (place.types?.[0] ?? null), source: 'google', ...(place.id ? { googleId: place.id } : {}), ...(rated ?? {}) });
  }
  return places;
}

/** The key as Google expects it: no surrounding spaces or quotes, no "key=" prefix. */
export function cleanKey(key: string): string {
  return key.trim().replace(/^key\s*=\s*/i, '').replace(/^["'`]+|["'`]+$/g, '').trim();
}

/**
 * Why Google refused, safe to log: its status ("INVALID_ARGUMENT"), its reason
 * ("API_KEY_INVALID") and its message cut short, with the words typed and
 * anything that looks like a key taken out.
 */
export function googleErrorReason(text: string, q: string): { googleStatus?: string; reason?: string; message?: string } {
  let error: { status?: unknown; message?: unknown; details?: Array<{ reason?: unknown }> } | undefined;
  try {
    error = (JSON.parse(text) as { error?: typeof error }).error;
  } catch {
    return {};
  }
  if (!error) return {};
  const reason = error.details?.find((detail) => typeof detail.reason === 'string')?.reason as string | undefined;
  let message = typeof error.message === 'string' ? error.message : '';
  if (q.trim()) message = message.split(q.trim()).join('…');
  message = message.replace(/AIza[0-9A-Za-z_-]{10,}/g, '[key]').slice(0, 200);
  return {
    ...(typeof error.status === 'string' ? { googleStatus: error.status } : {}),
    ...(reason ? { reason } : {}),
    ...(message ? { message } : {}),
  };
}

export class GooglePlaces {
  private month = '';
  private searchesThisMonth = 0;
  private ratingSearchesThisMonth = 0;
  private hoursThisMonth = 0;
  /** Hours already asked for, by Google id, for half an hour: the same place opened again is free. */
  private readonly hoursCache = new Map<string, { at: number; hours: PlaceHours }>();

  private readonly options: GooglePlacesOptions;

  constructor(options: GooglePlacesOptions) {
    // A key pasted with quotes or spaces around it is rejected by Google as invalid (HTTP 400).
    this.options = { ...options, apiKey: cleanKey(options.apiKey) };
  }

  /** How much of the month's allowance is used; for the status endpoint and tests. */
  usage(): { month: string; searches: number; limit: number; ratingSearches: number; ratingLimit: number } {
    this.rollMonth();
    return { month: this.month, searches: this.searchesThisMonth, limit: this.options.monthlySearches, ratingSearches: this.ratingSearchesThisMonth, ratingLimit: this.options.monthlyRatingSearches ?? 0 };
  }

  private rollMonth(): void {
    const month = new Date((this.options.now ?? Date.now)()).toISOString().slice(0, 7);
    if (month !== this.month) {
      this.month = month;
      this.searchesThisMonth = 0;
      this.ratingSearchesThisMonth = 0;
      this.hoursThisMonth = 0;
    }
  }

  /**
   * When a place is open, from Google's Place Details (opening hours and
   * business status only). Billed as Place Details Enterprise, so it is capped
   * each month and cached for half an hour per place. Only Google's id goes.
   */
  async hours(googleId: string): Promise<PlaceHours> {
    const now = (this.options.now ?? Date.now)();
    const cached = this.hoursCache.get(googleId);
    if (cached && now - cached.at < 30 * 60_000) return cached.hours;
    this.rollMonth();
    if (this.hoursThisMonth >= (this.options.monthlyHoursLookups ?? 0)) {
      throw new GooglePlacesError(503, 'MonthlyCapReached', 'This month’s allowance for opening hours is used up.');
    }
    let response: Response;
    try {
      response = await this.options.fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(googleId)}`, {
        headers: { 'X-Goog-Api-Key': this.options.apiKey, 'X-Goog-FieldMask': 'businessStatus,currentOpeningHours,regularOpeningHours' },
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      this.options.log?.({ event: 'google-hours', ok: false, code: 'Unreachable', ms: (this.options.now ?? Date.now)() - now });
      throw new GooglePlacesError(502, 'Unreachable', 'Google Places did not answer.');
    }
    this.hoursThisMonth += 1;
    if (!response.ok) {
      const why = googleErrorReason(await response.text().catch(() => ''), '');
      this.options.log?.({ event: 'google-hours', ok: false, code: 'HttpError', status: response.status, ...why, ms: (this.options.now ?? Date.now)() - now });
      throw new GooglePlacesError(response.status === 404 ? 404 : 502, 'HttpError', `Google Places could not answer (HTTP ${response.status}).`);
    }
    const hours = hoursFromGoogle((await response.json()) as GoogleHoursAnswer);
    this.options.log?.({ event: 'google-hours', ok: true, known: hours.openNow !== null, ms: (this.options.now ?? Date.now)() - now });
    if (this.hoursCache.size > 300) this.hoursCache.clear();
    this.hoursCache.set(googleId, { at: now, hours });
    return hours;
  }

  /** Places to eat matching the words typed, anywhere in Australia, nearest the rounded position first when one is given. */
  async search(q: string, near: { lng: number; lat: number } | null): Promise<Eatery[]> {
    return eateriesFromGoogle(await this.textSearch(q, near));
  }

  /** Any business, shop or landmark matching the words typed: the same question, every kind of place kept. */
  async places(q: string, near: { lng: number; lat: number } | null): Promise<Place[]> {
    return placesFromGoogle(await this.textSearch(q, near));
  }

  private async textSearch(q: string, near: { lng: number; lat: number } | null): Promise<GooglePlacesResponse> {
    this.rollMonth();
    if (this.searchesThisMonth >= this.options.monthlySearches) {
      throw new GooglePlacesError(503, 'MonthlyCapReached', 'This month’s allowance for restaurant search is used up.');
    }
    const started = (this.options.now ?? Date.now)();
    // Ratings come from Google's dearer answer: asked for only while this month's allowance for them lasts.
    const withRatings = this.ratingSearchesThisMonth < (this.options.monthlyRatingSearches ?? 0);
    const body: Record<string, unknown> = { textQuery: q, regionCode: 'AU', languageCode: 'en-AU', pageSize: 12 };
    // A bias, not a fence: a Melbourne restaurant is still found from Sydney, after the nearer ones.
    if (near) body.locationBias = { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 50_000 } };
    let response: Response;
    try {
      response = await this.options.fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.options.apiKey,
          'X-Goog-FieldMask': `places.id,places.displayName,places.formattedAddress,places.location,places.primaryType,places.types${withRatings ? ',places.rating,places.userRatingCount' : ''}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      this.options.log?.({ event: 'google-places', ok: false, code: 'Unreachable', ms: (this.options.now ?? Date.now)() - started });
      throw new GooglePlacesError(502, 'Unreachable', 'Google Places did not answer.');
    }
    // A call that reached Google is billed whatever it answered.
    this.searchesThisMonth += 1;
    if (withRatings) this.ratingSearchesThisMonth += 1;
    if (!response.ok) {
      const why = googleErrorReason(await response.text().catch(() => ''), q);
      this.options.log?.({ event: 'google-places', ok: false, code: 'HttpError', status: response.status, ...why, ms: (this.options.now ?? Date.now)() - started });
      throw new GooglePlacesError(502, 'HttpError', `Google Places could not answer (HTTP ${response.status}).`);
    }
    const answer = (await response.json()) as GooglePlacesResponse;
    // Counts only: the words typed are never logged.
    this.options.log?.({ event: 'google-places', ok: true, results: answer.places?.length ?? 0, ratings: withRatings, ms: (this.options.now ?? Date.now)() - started });
    return answer;
  }
}
