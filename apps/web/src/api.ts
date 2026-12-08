import type {
  CongestionLevel,
  CostItem,
  DataState,
  FuelStation,
  FuelType,
  JourneyLeg,
  ParkingFacility,
  ParkingOccupancy,
  ResponseMeta,
  ServiceAlert,
  TrafficIncident,
  TrafficSegment,
  TransportStop,
  VehiclePosition,
} from '@moveau/shared-types';
import type { AssistantAnswer, AssistantOption } from '@moveau/assistant';
import type { FoodPick, FuelPick, ParkingPick, TripBriefing, TripDisruption, TripMode, TripModeKind } from '@moveau/trips';

export type { AssistantAnswer, AssistantOption };
export type { FoodPick, FuelPick, ParkingPick, TripBriefing, TripDisruption, TripMode, TripModeKind };

export interface TripPlanBody {
  from: { name?: string; location: { lng: number; lat: number } };
  to: { name?: string; location: { lng: number; lat: number } };
  at?: string;
  timeKind?: 'depart' | 'arrive';
  vehicle?: { fuelType?: FuelType; litres?: number; consumption?: number };
  food?: import('@moveau/shared-types').FoodPreferences;
  suggestFood?: boolean;
}
export type { CongestionLevel, CostItem, DataState, FuelType, ParkingFacility, ParkingOccupancy, ServiceAlert, TrafficIncident, TrafficSegment, VehiclePosition };

export interface Envelope<T> {
  data: T;
  meta: ResponseMeta;
}

export interface Indicator {
  label: string;
  description: string;
  pattern: 'solid' | 'striped' | 'outline' | 'dotted';
  tone: 'available' | 'limited' | 'full' | 'predicted' | 'unknown';
  almostFull: boolean;
}

export interface ParkingItem {
  facility: ParkingFacility;
  occupancy: ParkingOccupancy | null;
  indicator: Indicator;
  distanceMetres: number | null;
  walkingMinutes: number | null;
}

export interface PriceView {
  centsPerLitre: number;
  effectiveFrom: string;
  effectiveUntil: string | null;
  reportedAt: string | null;
  state: DataState;
  synthetic: boolean;
}

export interface FuelItem {
  station: FuelStation;
  distanceMetres: number | null;
  prices: Array<{ fuelType: FuelType; label: string; current: PriceView | null; upcoming: PriceView | null }>;
}

export interface RankedStation {
  stationId: string;
  name: string;
  location: { lng: number; lat: number };
  centsPerLitre: number;
  detourKm: number;
  fillCostCents: number;
  detourFuelCostCents: number;
  effectiveCostCents: number;
  savingsVersusNearestCents: number;
}

export type Prediction =
  | { status: 'OK'; expectedAvailable: number; lowerAvailable: number; upperAvailable: number; probabilityAtLeastOne: number; sampleSize: number; confidence: 'low' | 'medium' | 'high'; modelVersion: string; method: string }
  | { status: 'INSUFFICIENT_DATA'; message: string; sampleSize: number; modelVersion: string };

export interface Journey {
  id: string;
  title: string;
  kind: string;
  legs: JourneyLeg[];
  departAt: number;
  arriveAt: number;
  totalMinutes: number;
  walkingMinutes: number;
  transfers: number;
  labels: string[];
  dataState: DataState;
  parking: { facilityId: string; availableSpaces: number | null; state: DataState } | null;
  cost: { items: CostItem[]; knownSubtotalCents: number; totalCents: number | null; unknownRequired: string[]; certainty: string };
  commute: { oneWayCents: number | null; dailyCents: number | null; weeklyCents: number | null; monthlyCents: number | null; annualCents: number | null; basis: string };
}

export interface SavingsResult {
  grossSavingsCents: number;
  additionalFuelLitres: number;
  additionalFuelCostCents: number;
  additionalTollsCents: number | null;
  additionalRunningCostCents: number;
  netSavingsCents: number | null;
  breakEvenLitres: number | null;
  worthwhile: boolean | null;
  explanation: string[];
}

export interface ProviderRow {
  id: string;
  name: string;
  kind: string;
  jurisdictions: string[];
  capabilities: string[];
  paid: boolean;
  status: string;
  reason: string;
  implemented: boolean;
  verification: string;
  docsUrl: string | null;
  lastSuccessAt: string | null;
}

export type Coverage = Record<string, Record<'transport' | 'parking' | 'traffic' | 'fuel', { status: string; providers: string[] }>>;

export interface PriceSchedule {
  sku: string;
  vendor: string;
  billingUnit: string;
  currency: string;
  period: string;
  baseFee: string;
  perUnits: number;
  tiers: Array<{ upTo: number | null; unitPrice: string | null }>;
  quotationRequired: boolean;
  sourceUrl: string;
  verifiedOn: string | null;
  notes: string;
}

export interface Projection {
  monthlyActiveUsers: number;
  profile: string;
  knownByCurrency: Record<string, string>;
  knownAud: string | null;
  unknownSkus: string[];
}

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api/v1';
/** A full address on the API, for links (in the phone apps the API is on another host). */
export const apiUrl = (path: string): string => `${BASE}${path}`;

/** Shown when the server can't be reached. The test server sleeps when idle and takes up to a minute to wake. */
export const SERVER_UNREACHABLE = "Can't reach the MoveAU server. If nobody has used it for a while it takes up to a minute to wake up, so try again shortly.";

async function request<T>(path: string, init: RequestInit = {}): Promise<Envelope<T>> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, { ...init, headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers } });
  } catch {
    // fetch only rejects when no answer came back at all (offline, or the server is still starting).
    throw new ApiRequestError(0, SERVER_UNREACHABLE);
  }
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  if (!response.ok) throw new ApiRequestError(response.status, body?.error?.message ?? `Request failed (${response.status}).`);
  return body as Envelope<T>;
}

export const api = {
  meta: () => request<{ version: string; dataMode: string; store: string; environment: string }>('/meta'),
  parkingNearby: (lng: number, lat: number, radius = 2500, categories?: string) =>
    request<ParkingItem[]>(`/parking/nearby?lng=${lng}&lat=${lat}&radius=${radius}${categories ? `&categories=${categories}` : ''}`),
  facility: (id: string) => request<ParkingItem>(`/parking/facilities/${encodeURIComponent(id)}`),
  prediction: (id: string, arriveAt: string) =>
    request<{ facilityId: string; arriveAt: string; prediction: Prediction }>(`/parking/facilities/${encodeURIComponent(id)}/prediction?arriveAt=${encodeURIComponent(arriveAt)}`),
  history: (id: string, hours = 24) => request<{ readings: Array<{ observedAt: string; available: number }> }>(`/parking/facilities/${encodeURIComponent(id)}/history?hours=${hours}`),
  fuelStations: (lng: number, lat: number, radius = 15000, fuelType?: FuelType) =>
    request<FuelItem[]>(`/fuel/stations?lng=${lng}&lat=${lat}&radius=${radius}${fuelType ? `&fuelType=${fuelType}` : ''}`),
  cheapest: (lng: number, lat: number, fuelType: FuelType, litres: number, consumption: number, radius = 15000) =>
    request<{ stations: RankedStation[] }>(`/fuel/cheapest?lng=${lng}&lat=${lat}&radius=${radius}&fuelType=${fuelType}&litres=${litres}&consumption=${consumption}`),
  savings: (input: Record<string, number | null>) => request<SavingsResult>('/fuel/savings', { method: 'POST', body: JSON.stringify(input) }),
  incidents: (bbox?: string) => request<TrafficIncident[]>(`/traffic/incidents${bbox ? `?bbox=${bbox}` : ''}`),
  flow: (bbox?: string) =>
    request<{ segments: TrafficSegment[]; legend: Record<CongestionLevel, { colour: string; dash: number[]; symbol: string; label: string }> }>(`/traffic/flow${bbox ? `?bbox=${bbox}` : ''}`),
  vehicles: (bbox?: string) => request<VehiclePosition[]>(`/transport/vehicles${bbox ? `?bbox=${bbox}` : ''}`),
  stops: (lng: number, lat: number, radius = 20000) => request<Array<TransportStop & { distanceMetres: number }>>(`/transport/stops?lng=${lng}&lat=${lat}&radius=${radius}`),
  alerts: () => request<ServiceAlert[]>('/transport/alerts'),
  demoCommute: (sortBy?: string) => request<{ journeys: Journey[]; excluded: Array<{ id: string; reason: string }>; notes: string[] }>(`/journeys/demo-commute${sortBy ? `?sortBy=${sortBy}` : ''}`),
  providers: () => request<ProviderRow[]>('/providers'),
  coverage: () => request<Coverage>('/providers/coverage'),
  register: () => request<PriceSchedule[]>('/costs/register'),
  projections: () => request<Projection[]>('/costs/projections'),
  /** Ask MoveAU. `near` is sent only when the traveller chose to share their location. */
  planTrip: (body: TripPlanBody) => request<TripBriefing>('/trips/plan', { method: 'POST', body: JSON.stringify(body) }),
  assistant: (body: { text: string; near?: { lng: number; lat: number }; defaults?: { fuelType: FuelType; litres: number; consumption: number }; food?: import('@moveau/shared-types').FoodPreferences; suggestFood?: boolean }) =>
    request<AssistantAnswer>('/assistant/query', { method: 'POST', body: JSON.stringify(body) }),
  admin: <T,>(path: string, token: string) => request<T>(`/admin/${path}`, { headers: { Authorization: `Bearer ${token}` } }),
};
