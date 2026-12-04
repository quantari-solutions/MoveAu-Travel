import type { Coordinate, Feed, FuelType, Geometry, Jurisdiction, Place, Preferences, Source } from './model.ts';
import type { TransitInventory } from './transit.ts';

export interface Parking {
  id: string;
  name: string;
  coordinate: Coordinate;
  capacity: number | null;
  available: number | null;
  feeCents: number | null;
  walkSeconds: number | null;
  accessible: boolean | null;
  hours: string | null;
  rules: string | null;
  source: Source;
}

export interface Price {
  fuel: FuelType;
  tenthsOfCentPerLitre: number;
  effectiveFrom: number;
  effectiveUntil: number | null;
}

export interface Station {
  id: string;
  name: string;
  brand: string;
  address: string;
  coordinate: Coordinate;
  prices: Price[];
  openingHours: { openMinute: number; closeMinute: number } | null;
  stopSeconds: number;
}

export interface DriveLeg {
  metres: number;
  seconds: number;
  geometry: Geometry;
  directions: string[];
}

export interface DriveRoute {
  id: string;
  comparisonKey: string;
  name: string;
  legs: DriveLeg[];
  tollsCents: number | null;
  tolled: boolean | null;
  closed: boolean;
  source: Source;
}

export interface Incident {
  id: string;
  title: string;
  coordinate: Coordinate;
  severity: string | null;
  closure: boolean | null;
  direction: string | null;
  advice: string | null;
  source: Source;
}

export interface Vehicle {
  id: string;
  route: string;
  destination: string;
  coordinate: Coordinate;
  occupancy: string | null;
  positionType: 'measured' | 'interpolated' | 'synthetic';
  source: Source;
}

export interface Providers {
  mode: 'fixture' | 'live';
  place(input: string): Place | null;
  drive(from: Place, to: Place, via: Station | null, prefs: Preferences, requestedAt: number): Promise<Feed<DriveRoute[]>>;
  fuel(centre: Place, at: number): Promise<Feed<Station[]>>;
  parking(centre: Place, at: number): Promise<Feed<Parking[]>>;
  traffic(centre: Place, at: number): Promise<Feed<Incident[]>>;
  vehicles(centre: Place, at: number): Promise<Feed<Vehicle[]>>;
  transit(from: Place, to: Place, at: number): Promise<Feed<TransitInventory>>;
}

export function unavailable(issue: string): Feed<never> {
  return { data: null, source: null, issue };
}

export function notConnected(state: Jurisdiction, feature: string): Feed<never> {
  return unavailable(`${feature} has no connected provider for ${state} in this local package.`);
}
