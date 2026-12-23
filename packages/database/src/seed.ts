import {
  createAdapters,
  demoAlerts,
  demoDescriptor,
  demoFuel,
  demoIncidents,
  demoParking,
  demoTrafficSegments,
  demoVehicles,
  AI_ASSISTANT_DESCRIPTOR,
  SPOKEN_VOICE_DESCRIPTOR,
  GOOGLE_PLACES_DESCRIPTOR,
  TOMTOM_DESCRIPTOR,
  PLANNED_PROVIDERS,
} from '@moveau/provider-adapters';
import type { DataStore, HistoryRow } from './store';

export interface SeedOptions {
  /** Days of synthetic occupancy history, so predictions have something to work with. */
  historyDays?: number;
  /** Step between synthetic history readings. */
  historyStepMinutes?: number;
}

export interface SeedSummary {
  providers: number;
  facilities: number;
  historyReadings: number;
  fuelStations: number;
  incidents: number;
  segments: number;
  vehicles: number;
  alerts: number;
}

/**
 * Registers every provider descriptor (implemented and planned). Needed before any data row,
 * and before any usage is counted: a provider missing here cannot have its requests recorded.
 */
export async function syncAllProviders(store: DataStore): Promise<number> {
  const descriptors = [...createAdapters().map((adapter) => adapter.descriptor), AI_ASSISTANT_DESCRIPTOR, SPOKEN_VOICE_DESCRIPTOR, GOOGLE_PLACES_DESCRIPTOR, TOMTOM_DESCRIPTOR, ...PLANNED_PROVIDERS];
  await store.syncProviders(descriptors);
  return descriptors.length;
}

/**
 * Loads the synthetic demonstration data set. Every row is marked synthetic and
 * belongs to the `moveau-demo` provider, so it can be filtered or deleted as a
 * block and is never mistaken for live data.
 */
export async function seedStore(store: DataStore, now: number, options: SeedOptions = {}): Promise<SeedSummary> {
  const providers = await syncAllProviders(store);
  const parking = demoParking(now);
  await store.saveParking(parking.facilities, parking.occupancy);

  const days = options.historyDays ?? 42;
  const step = (options.historyStepMinutes ?? 15) * 60_000;
  const history: HistoryRow[] = [];
  for (let t = now - days * 86_400_000; t < now - step; t += step) {
    for (const reading of demoParking(t).occupancy) {
      if (reading.available === null) continue;
      history.push({ facilityId: reading.facilityId, observedAt: t - 45_000, available: reading.available, synthetic: true });
    }
  }
  await store.appendOccupancyHistory(history);

  const fuel = demoFuel(now);
  await store.saveFuel(fuel.stations, fuel.prices);
  const incidents = demoIncidents(now);
  await store.saveIncidents(demoDescriptor.id, incidents);
  const segments = demoTrafficSegments(now);
  await store.saveSegments(demoDescriptor.id, segments);
  const vehicles = demoVehicles(now);
  await store.saveVehicles(demoDescriptor.id, vehicles);
  const alerts = demoAlerts(now);
  await store.saveAlerts(demoDescriptor.id, alerts);

  return {
    providers, facilities: parking.facilities.length, historyReadings: history.length, fuelStations: fuel.stations.length,
    incidents: incidents.length, segments: segments.length, vehicles: vehicles.length, alerts: alerts.length,
  };
}
