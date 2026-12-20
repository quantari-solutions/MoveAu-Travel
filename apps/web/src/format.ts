import type { DataState, ParkingAvailabilityState } from '@moveau/shared-types';

/** AUD from cents. Unknown stays unknown: never "$0.00". */
export function money(cents: number | null | undefined, unknown = 'Unknown'): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return unknown;
  const sign = cents < 0 ? '-' : '';
  const value = Math.abs(cents) / 100;
  return `${sign}$${value.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A price that may be a range: "$5.38–$6.20" when MoveAU can't be sure, else one amount. */
export function priceText(item: { amountCents: number | null; minCents?: number }, unknown = 'Unknown'): string {
  if (item.amountCents !== null && item.minCents !== undefined && item.minCents < item.amountCents) return `${money(item.minCents)}–${money(item.amountCents)}`;
  return money(item.amountCents, unknown);
}

export function centsPerLitre(value: number | null | undefined): string {
  return value === null || value === undefined ? 'Unknown' : `${value.toFixed(1)} c/L`;
}

/**
 * What is known about a car park's accessible (disabled) bays, in a short line.
 * A provider's own count comes first; otherwise what OpenStreetMap maps there;
 * otherwise an honest "not counted". Never a live free count.
 */
export function accessibleBaysText(accessible: { bays: number | null; source: string | null } | null, providerCount: number | null): string {
  if (providerCount !== null) return `${providerCount} accessible bay${providerCount === 1 ? '' : 's'} · no live count`;
  if (!accessible) return 'Accessible bays: not counted by this source';
  if (accessible.source === null) return 'Accessible bays: none mapped here on OpenStreetMap';
  if (accessible.bays === null) return 'Accessible bays: some mapped on OpenStreetMap, number unknown · no live count';
  return `${accessible.bays} accessible bay${accessible.bays === 1 ? '' : 's'} mapped on OpenStreetMap · no live count`;
}

export function distance(metres: number | null | undefined): string {
  if (metres === null || metres === undefined) return '';
  return metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`;
}

export function duration(minutes: number): string {
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded} min`;
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** "just now", "4 min ago", "3 h ago", or "2 days ago". */
export function age(iso: string | null | undefined, now: number): string {
  if (!iso) return 'time unknown';
  const seconds = Math.round((now - Date.parse(iso)) / 1000);
  if (Number.isNaN(seconds)) return 'time unknown';
  if (seconds < -60) return 'in the future (check clock)';
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  const days = Math.round(seconds / 86_400);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export function clock(ms: number | string, timeZone = 'Australia/Sydney'): string {
  return new Intl.DateTimeFormat('en-AU', { hour: 'numeric', minute: '2-digit', timeZone }).format(typeof ms === 'string' ? Date.parse(ms) : ms);
}

/** "Tue 8 Dec, 3:05 pm" in Sydney time. */
export function dayTime(iso: string, timeZone = 'Australia/Sydney'): string {
  return new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone }).format(Date.parse(iso));
}

const STATE_LABELS: Record<DataState, { label: string; tone: 'good' | 'neutral' | 'bad' | 'accent' }> = {
  LIVE: { label: 'Live', tone: 'good' },
  SCHEDULED: { label: 'Scheduled', tone: 'neutral' },
  ESTIMATED: { label: 'Estimated', tone: 'accent' },
  REPORTED: { label: 'Reported', tone: 'good' },
  COMMUNITY_REPORTED: { label: 'Community reported', tone: 'accent' },
  STALE: { label: 'Out of date', tone: 'bad' },
  CANCELLED: { label: 'Cancelled', tone: 'bad' },
  UNKNOWN: { label: 'Unknown', tone: 'neutral' },
  UNAVAILABLE: { label: 'Unavailable', tone: 'neutral' },
};

export function stateLabel(state: DataState): { label: string; tone: 'good' | 'neutral' | 'bad' | 'accent' } {
  return STATE_LABELS[state] ?? { label: state, tone: 'neutral' };
}

const LABEL_TEXT: Record<string, string> = {
  fastest: 'Fastest',
  cheapest: 'Cheapest',
  fewest_transfers: 'Fewest transfers',
  least_walking: 'Least walking',
  most_reliable: 'Most reliable',
  best_park_and_ride: 'Best Park&Ride',
};
export const journeyLabel = (label: string) => LABEL_TEXT[label] ?? label;

export function greeting(now: number, timeZone = 'Australia/Sydney'): string {
  const hour = Number(new Intl.DateTimeFormat('en-AU', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(now));
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

/** The welcome when the app opens: "Good evening, Manan. Welcome back." or, with no name saved, "Good evening. Welcome to MoveAU." */
export function welcome(now: number, name: string, timeZone = 'Australia/Sydney'): string {
  const who = name.trim();
  return who ? `${greeting(now, timeZone)}, ${who}. Welcome back.` : `${greeting(now, timeZone)}. Welcome to MoveAU.`;
}

/** The time of day as a clock reads it: "7:12 pm". */
export function clockTime(now: number, timeZone = 'Australia/Sydney'): string {
  return new Intl.DateTimeFormat('en-AU', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone }).format(now).replace(/\s?(am|pm)$/i, ' $1');
}

const PARKING_STATE_TEXT: Record<ParkingAvailabilityState, string> = {
  CONFIRMED_AVAILABLE: 'Reported by source',
  CONFIRMED_OCCUPIED: 'Reported full',
  ESTIMATED_AVAILABLE: 'Forecast',
  LOCATION_ONLY: 'Location only',
  STALE: 'Out of date',
  UNAVAILABLE: 'Unavailable',
};
export const parkingStateText = (state: ParkingAvailabilityState) => PARKING_STATE_TEXT[state] ?? state;
