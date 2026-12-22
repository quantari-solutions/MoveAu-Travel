import type { EvCharger, EvPrice, PlugKind } from './api';
import type { EvNeeds, VehicleKind } from './settings';

/**
 * EV chargers on the phone: which suit the traveller's car, what a charge costs at each, and the colour each price
 * gets on the map (green the cheapest, amber middling, red the dearest, grey not listed).
 */

export const PLUG_LABELS: Record<PlugKind | 'any', string> = { any: 'Any plug', type2: 'Type 2', ccs2: 'CCS2 (fast DC)', chademo: 'CHAdeMO', tesla: 'Tesla / NACS', type1: 'Type 1', other: 'Other' };
export const MIN_KW_CHOICES = [0, 7, 22, 50, 150, 250];
/** 50 kW and over is a fast (DC) charger. */
export const FAST_KW = 50;

export const showsFuel = (kind: VehicleKind) => kind !== 'electric';
export const showsChargers = (kind: VehicleKind) => kind !== 'fuel';
/** What the energy layer is called for the car: fuel, charging, or both for a plug-in hybrid. */
export const energyLabel = (kind: VehicleKind) => (kind === 'electric' ? 'Charging' : kind === 'hybrid' ? 'Fuel & EV' : 'Fuel');

/** Prices on Open Charge Map are typed in by volunteers. One not touched for this long is treated as out of date. */
export const STALE_PRICE_DAYS = 365;
/** Whether the charger's listed price is too old to rely on. A price with no date is taken as it stands. */
export function priceIsStale(charger: Pick<EvCharger, 'price' | 'updatedAt'>, now: number = Date.now()): boolean {
  if (charger.price.kind === 'not_listed' || !charger.updatedAt) return false;
  const at = Date.parse(charger.updatedAt);
  return Number.isFinite(at) && now - at > STALE_PRICE_DAYS * 86_400_000;
}
/** "3 years ago", "14 months ago": how old a listing is, in round words. */
export function listingAge(updatedAt: string, now: number = Date.now()): string {
  const months = Math.max(1, Math.round((now - Date.parse(updatedAt)) / (30.44 * 86_400_000)));
  if (months < 24) return `${months} month${months === 1 ? '' : 's'} ago`;
  return `${Math.round(months / 12)} years ago`;
}

/** "$0.45/kWh", "$0.30–0.69/kWh", "Free", "$0.30/min", "Price not listed". */
export function evPriceText(price: EvPrice): string {
  const money = (value: number) => `$${value.toFixed(2)}`;
  if (price.kind === 'free') return 'Free';
  if (price.kind === 'per_kwh') return price.min === price.max ? `${money(price.min)}/kWh` : `${money(price.min)}–${price.max.toFixed(2)}/kWh`;
  if (price.kind === 'per_minute') return price.min === price.max ? `${money(price.min)}/min` : `${money(price.min)}–${price.max.toFixed(2)}/min`;
  return 'Price not listed';
}

/** The short price on a map pin: "45¢", "Free", "30¢/m" or "—". */
export function evPinPrice(price: EvPrice): string {
  if (price.kind === 'free') return 'Free';
  if (price.kind === 'per_kwh') return `${Math.round(price.min * 100)}¢`;
  if (price.kind === 'per_minute') return `${Math.round(price.min * 100)}¢/m`;
  return '—';
}

/** Whether a charger suits the car: its plug, enough power, and within the most to pay. A site said to be down never does. */
export function suitsCar(charger: EvCharger, needs: EvNeeds): boolean {
  if (charger.operational === false) return false;
  const plugs = needs.plug === 'any' ? charger.plugs : charger.plugs.filter((plug) => plug.kind === needs.plug);
  if (needs.plug !== 'any' && !plugs.length) return false;
  if (needs.minKw > 0) {
    const powers = plugs.map((plug) => plug.kw).filter((kw): kw is number => kw !== null);
    if (!powers.length || Math.max(...powers) < needs.minKw) return false;
  }
  // A price per minute, no price at all, or a price too old to rely on cannot be checked against the most to pay a kWh.
  if (charger.price.kind === 'not_listed' || charger.price.kind === 'per_minute' || priceIsStale(charger)) return needs.showUnpriced;
  if (needs.maxPricePerKwh !== null && charger.price.kind === 'per_kwh' && charger.price.min > needs.maxPricePerKwh) return false;
  return true;
}

export type PriceTier = 'cheap' | 'mid' | 'dear' | 'unknown';

/**
 * Colours by price among the chargers shown: free and the cheapest third green, the middle third amber, the dearest
 * third red. With fewer than three priced, the cheapest is green and the rest amber. Unlisted prices are grey, and so
 * are prices too old to rely on: an old price is never called cheap.
 */
export function priceTiers(chargers: EvCharger[], now: number = Date.now()): Map<string, PriceTier> {
  const tiers = new Map<string, PriceTier>();
  const value = (item: EvCharger) => (item.price.kind === 'per_kwh' ? item.price.min : 0);
  const sorted = chargers.filter((item) => (item.price.kind === 'free' || item.price.kind === 'per_kwh') && !priceIsStale(item, now)).sort((a, b) => value(a) - value(b));
  for (const item of chargers) tiers.set(item.id, 'unknown');
  if (!sorted.length) return tiers;
  const low = value(sorted[0]!);
  sorted.forEach((item, index) => {
    if (item.price.kind === 'free' || value(item) === low) tiers.set(item.id, 'cheap');
    else if (sorted.length < 3) tiers.set(item.id, 'mid');
    else {
      const share = index / sorted.length;
      tiers.set(item.id, share < 1 / 3 ? 'cheap' : share < 2 / 3 ? 'mid' : 'dear');
    }
  });
  return tiers;
}

/** Cheapest first (free, then the lowest per kWh), then the most powerful; prices too old to rely on next, unlisted prices last. */
export function cheapestFirst(chargers: EvCharger[], now: number = Date.now()): EvCharger[] {
  const rank = (item: EvCharger) => (priceIsStale(item, now) ? 75 : item.price.kind === 'free' ? 0 : item.price.kind === 'per_kwh' ? item.price.min : item.price.kind === 'per_minute' ? 50 : 100);
  return [...chargers].sort((a, b) => rank(a) - rank(b) || (b.maxKw ?? 0) - (a.maxKw ?? 0));
}

/** What topping up from 10% to 80% costs, in dollars, at the listed per-kWh price; null when it cannot be said. */
export function chargeCost(price: EvPrice, batteryKwh: number): { kwh: number; min: number; max: number } | null {
  if (!(batteryKwh > 0)) return null;
  const kwh = Math.round(batteryKwh * 0.7 * 10) / 10;
  if (price.kind === 'free') return { kwh, min: 0, max: 0 };
  if (price.kind !== 'per_kwh') return null;
  return { kwh, min: Math.round(kwh * price.min * 100) / 100, max: Math.round(kwh * price.max * 100) / 100 };
}
