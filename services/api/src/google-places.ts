/**
 * Restaurant search over Google Places (the "New" Places API, Text Search):
 * it knows practically every restaurant in Australia, where OpenStreetMap
 * knows only the ones volunteers have mapped. It is a paid service, so it runs
 * only when its key, ENABLE_GOOGLE_PLACES, ENABLE_PAID_APIS and a budget are
 * set, and a monthly cap on searches bounds the spend. Only the words typed
 * and a rounded position go to Google, never who asked.
 *
 * Pricing as Google publishes it (read 10 December 2026): Text Search Pro,
 * 5,000 calls a month free, then USD 32 per 1,000. The field mask below asks
 * only for what the Pro tier includes.
 */
import type { Eatery } from './routing';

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
}

export interface GooglePlacesResponse {
  places?: GooglePlace[];
}

export class GooglePlacesError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

export interface GooglePlacesOptions {
  apiKey: string;
  /** Searches per calendar month (UTC); 0 stops it. */
  monthlySearches: number;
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
    eateries.push({ id: `g:${place.id}`, name, address, location: { lng: place.location.longitude, lat: place.location.latitude }, kind: place.primaryType ?? 'restaurant' });
  }
  return eateries;
}

export class GooglePlaces {
  private month = '';
  private searchesThisMonth = 0;

  constructor(private readonly options: GooglePlacesOptions) {}

  /** How much of the month's allowance is used; for the status endpoint and tests. */
  usage(): { month: string; searches: number; limit: number } {
    this.rollMonth();
    return { month: this.month, searches: this.searchesThisMonth, limit: this.options.monthlySearches };
  }

  private rollMonth(): void {
    const month = new Date((this.options.now ?? Date.now)()).toISOString().slice(0, 7);
    if (month !== this.month) {
      this.month = month;
      this.searchesThisMonth = 0;
    }
  }

  /** Places to eat matching the words typed, anywhere in Australia, nearest the rounded position first when one is given. */
  async search(q: string, near: { lng: number; lat: number } | null): Promise<Eatery[]> {
    this.rollMonth();
    if (this.searchesThisMonth >= this.options.monthlySearches) {
      throw new GooglePlacesError(503, 'MonthlyCapReached', 'This month’s allowance for restaurant search is used up.');
    }
    const started = (this.options.now ?? Date.now)();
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
          'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location,places.primaryType,places.types',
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
    if (!response.ok) {
      this.options.log?.({ event: 'google-places', ok: false, code: 'HttpError', status: response.status, ms: (this.options.now ?? Date.now)() - started });
      throw new GooglePlacesError(502, 'HttpError', `Google Places could not answer (HTTP ${response.status}).`);
    }
    const eateries = eateriesFromGoogle((await response.json()) as GooglePlacesResponse);
    // Counts only: the words typed are never logged.
    this.options.log?.({ event: 'google-places', ok: true, results: eateries.length, ms: (this.options.now ?? Date.now)() - started });
    return eateries;
  }
}
