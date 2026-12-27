import type {
  FuelPrice,
  FuelStation,
  ParkingFacility,
  ParkingOccupancy,
  ProviderDescriptor,
  ServiceAlert,
  TrafficIncident,
  TrafficSegment,
  VehiclePosition,
} from '@moveau/shared-types';
import {
  haversineMetres,
  inBox,
  type BoxQuery,
  type DataStore,
  type VehicleQuery,
  type FuelRecord,
  type HistoryRow,
  type IngestionRun,
  type NearbyQuery,
  type OccupancyReading,
  type ParkingRecord,
  type QualityIssue,
  type StoredHealth,
  type UsageRow,
  type UsagePing,
  type UsagePingRow,
} from './store';

const copy = <T>(value: T): T => structuredClone(value);

/** History kept per facility in memory. Postgres keeps everything. */
const MAX_HISTORY_PER_FACILITY = 20_000;

/**
 * In-process store for demo mode and tests. Data is lost on restart, which the
 * API reports in its notices.
 */
export class MemoryStore implements DataStore {
  readonly kind = 'memory' as const;
  private readonly now: () => number;
  private providers = new Map<string, ProviderDescriptor>();
  private facilities = new Map<string, ParkingFacility>();
  private occupancy = new Map<string, ParkingOccupancy>();
  private history = new Map<string, OccupancyReading[]>();
  private stations = new Map<string, FuelStation>();
  private prices = new Map<string, FuelPrice[]>();
  private incidentById = new Map<string, TrafficIncident>();
  private segmentsByProvider = new Map<string, TrafficSegment[]>();
  private vehiclesByProvider = new Map<string, VehiclePosition[]>();
  private alertsByProvider = new Map<string, ServiceAlert[]>();
  private runs: IngestionRun[] = [];
  private healthById = new Map<string, StoredHealth>();
  private usage = new Map<string, UsageRow>();
  private usagePings = new Map<string, UsagePingRow>();
  private issues: QualityIssue[] = [];

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? Date.now;
  }

  async syncProviders(descriptors: ProviderDescriptor[]): Promise<void> {
    for (const descriptor of descriptors) this.providers.set(descriptor.id, copy(descriptor));
  }

  async saveParking(facilities: ParkingFacility[], occupancy: ParkingOccupancy[]): Promise<void> {
    for (const facility of facilities) this.facilities.set(facility.id, copy(facility));
    for (const reading of occupancy) {
      if (!this.facilities.has(reading.facilityId)) throw new Error(`Unknown facility ${reading.facilityId}`);
      this.occupancy.set(reading.facilityId, copy(reading));
      const observedAt = reading.source.observedAt ? Date.parse(reading.source.observedAt) : NaN;
      if (reading.available === null || Number.isNaN(observedAt)) continue;
      await this.appendOccupancyHistory([{ facilityId: reading.facilityId, observedAt, available: reading.available, synthetic: reading.source.synthetic }]);
    }
  }

  async appendOccupancyHistory(readings: HistoryRow[]): Promise<void> {
    const touched = new Set<string>();
    for (const reading of readings) {
      if (!this.facilities.has(reading.facilityId)) throw new Error(`Unknown facility ${reading.facilityId}`);
      const list = this.history.get(reading.facilityId) ?? [];
      if (!list.some((item) => item.observedAt === reading.observedAt)) list.push({ observedAt: reading.observedAt, available: reading.available });
      this.history.set(reading.facilityId, list);
      touched.add(reading.facilityId);
    }
    for (const id of touched) {
      const list = this.history.get(id)!;
      list.sort((a, b) => a.observedAt - b.observedAt);
      if (list.length > MAX_HISTORY_PER_FACILITY) list.splice(0, list.length - MAX_HISTORY_PER_FACILITY);
    }
  }

  async nearbyParking(query: NearbyQuery & { categories?: ParkingFacility['category'][] }): Promise<ParkingRecord[]> {
    const categories = query.categories && query.categories.length > 0 ? new Set(query.categories) : null;
    return [...this.facilities.values()]
      .filter((facility) => categories === null || categories.has(facility.category))
      .map((facility) => ({ facility, distanceMetres: haversineMetres(query.center, facility.location) }))
      .filter((item) => item.distanceMetres <= query.radiusMetres)
      .sort((a, b) => a.distanceMetres - b.distanceMetres)
      .slice(0, query.limit ?? 200)
      .map(({ facility, distanceMetres }) => ({ facility: copy(facility), occupancy: copy(this.occupancy.get(facility.id) ?? null), distanceMetres }));
  }

  async parkingFacility(id: string): Promise<ParkingRecord | null> {
    const facility = this.facilities.get(id);
    if (!facility) return null;
    return { facility: copy(facility), occupancy: copy(this.occupancy.get(id) ?? null), distanceMetres: null };
  }

  async occupancyHistory(facilityId: string, sinceMs: number): Promise<OccupancyReading[]> {
    return (this.history.get(facilityId) ?? []).filter((item) => item.observedAt >= sinceMs).map(copy);
  }

  async saveFuel(stations: FuelStation[], prices: FuelPrice[]): Promise<void> {
    for (const station of stations) this.stations.set(station.id, copy(station));
    const now = this.now();
    for (const price of prices) {
      if (!this.stations.has(price.stationId)) throw new Error(`Unknown station ${price.stationId}`);
      const key = `${price.stationId}|${price.fuelType}`;
      const list = (this.prices.get(key) ?? []).filter((item) => item.effectiveFrom !== price.effectiveFrom);
      list.push(copy(price));
      const started = list.filter((item) => Date.parse(item.effectiveFrom) <= now).map((item) => Date.parse(item.effectiveFrom));
      const latestStarted = started.length > 0 ? Math.max(...started) : -Infinity;
      this.prices.set(
        key,
        list.filter((item) => Date.parse(item.effectiveFrom) >= latestStarted).sort((a, b) => Date.parse(a.effectiveFrom) - Date.parse(b.effectiveFrom)),
      );
    }
  }

  async nearbyFuel(query: NearbyQuery & { fuelType?: FuelPrice['fuelType'] }): Promise<FuelRecord[]> {
    return [...this.stations.values()]
      // Before the limit, so the nearest stations are the nearest that sell this fuel.
      .filter((station) => query.fuelType === undefined || (this.prices.get(`${station.id}|${query.fuelType}`)?.length ?? 0) > 0)
      .map((station) => ({ station, distanceMetres: haversineMetres(query.center, station.location) }))
      .filter((item) => item.distanceMetres <= query.radiusMetres)
      .sort((a, b) => a.distanceMetres - b.distanceMetres)
      .slice(0, query.limit ?? 200)
      .map(({ station, distanceMetres }) => {
        const prices = [...this.prices.entries()]
          .filter(([key]) => key.startsWith(`${station.id}|`))
          .flatMap(([, list]) => list)
          .filter((price) => query.fuelType === undefined || price.fuelType === query.fuelType);
        return { station: copy(station), prices: copy(prices), distanceMetres };
      });
  }

  async saveIncidents(providerId: string, incidents: TrafficIncident[]): Promise<void> {
    const current = new Set(incidents.map((incident) => incident.id));
    for (const [id, incident] of this.incidentById) {
      if (!current.has(id) && incident.sources.some((source) => source.providerId === providerId)) {
        this.incidentById.set(id, { ...incident, ended: true });
      }
    }
    for (const incident of incidents) this.incidentById.set(incident.id, copy(incident));
  }

  async incidents(query: BoxQuery & { includeEnded?: boolean }): Promise<TrafficIncident[]> {
    return [...this.incidentById.values()]
      .filter((incident) => (query.includeEnded ?? false) || !incident.ended)
      .filter((incident) => inBox(incident.location, query.bbox))
      .sort((a, b) => (b.lastUpdatedAt ?? '').localeCompare(a.lastUpdatedAt ?? ''))
      .slice(0, query.limit ?? 500)
      .map(copy);
  }

  async saveSegments(providerId: string, segments: TrafficSegment[]): Promise<void> {
    this.segmentsByProvider.set(providerId, copy(segments));
  }

  async segments(query: BoxQuery): Promise<TrafficSegment[]> {
    return [...this.segmentsByProvider.values()]
      .flat()
      .filter((segment) => segment.geometry.some((point) => inBox(point, query.bbox)))
      .slice(0, query.limit ?? 2000)
      .map(copy);
  }

  async saveVehicles(providerId: string, vehicles: VehiclePosition[]): Promise<void> {
    this.vehiclesByProvider.set(providerId, copy(vehicles));
  }

  async vehicles(query: VehicleQuery): Promise<VehiclePosition[]> {
    const box = query.bbox;
    const centre = box ? { lng: (box.west + box.east) / 2, lat: (box.south + box.north) / 2 } : null;
    const away = (vehicle: VehiclePosition) => (centre ? (vehicle.location.lng - centre.lng) ** 2 + ((vehicle.location.lat - centre.lat) * 1.2) ** 2 : 0);
    return [...this.vehiclesByProvider.values()]
      .flat()
      .filter((vehicle) => inBox(vehicle.location, query.bbox) && (!query.modes?.length || query.modes.includes(vehicle.mode)))
      .sort((a, b) => away(a) - away(b))
      .slice(0, query.limit ?? 5000)
      .map(copy);
  }

  async saveAlerts(providerId: string, alerts: ServiceAlert[]): Promise<void> {
    this.alertsByProvider.set(providerId, copy(alerts));
  }

  async alerts(): Promise<ServiceAlert[]> {
    return [...this.alertsByProvider.values()].flat().map(copy);
  }

  async recordRun(run: IngestionRun): Promise<void> {
    this.runs.unshift(copy(run));
    this.runs.length = Math.min(this.runs.length, 1000);
  }

  async recentRuns(limit: number): Promise<IngestionRun[]> {
    return this.runs.slice(0, limit).map(copy);
  }

  async saveHealth(health: StoredHealth): Promise<void> {
    this.healthById.set(health.providerId, copy(health));
  }

  async health(): Promise<StoredHealth[]> {
    return [...this.healthById.values()].map(copy);
  }

  async recordUsage(providerId: string, sku: string, date: string, ok: boolean, units = 1): Promise<void> {
    if (!Number.isInteger(units) || units < 0) throw new Error('Usage units must be a non-negative integer.');
    const key = `${providerId}|${sku}|${date}`;
    const row = this.usage.get(key) ?? { providerId, sku, date, requests: 0, failed: 0 };
    row.requests += units;
    if (!ok) row.failed += 1;
    this.usage.set(key, row);
  }

  async usageSince(date: string): Promise<UsageRow[]> {
    return [...this.usage.values()].filter((row) => row.date >= date).sort((a, b) => a.date.localeCompare(b.date) || a.sku.localeCompare(b.sku)).map(copy);
  }

  async recordUsagePing(ping: UsagePing): Promise<void> {
    const key = `${ping.date}|${ping.state}|${ping.region}|${ping.platform}|${ping.version}`;
    const row = this.usagePings.get(key) ?? { ...ping, count: 0 };
    row.count += 1;
    this.usagePings.set(key, row);
  }

  async usagePingsSince(date: string): Promise<UsagePingRow[]> {
    return [...this.usagePings.values()].filter((row) => row.date >= date).sort((a, b) => a.date.localeCompare(b.date) || a.region.localeCompare(b.region) || a.platform.localeCompare(b.platform)).map(copy);
  }

  async recordQualityIssue(issue: QualityIssue): Promise<void> {
    this.issues.unshift(copy(issue));
    this.issues.length = Math.min(this.issues.length, 1000);
  }

  async qualityIssues(limit: number): Promise<QualityIssue[]> {
    return this.issues.slice(0, limit).map(copy);
  }

  async removeSynthetic(): Promise<number> {
    let removed = 0;
    const drop = <T>(map: Map<string, T>, synthetic: (value: T) => boolean) => {
      for (const [key, value] of map) {
        if (!synthetic(value)) continue;
        map.delete(key);
        removed++;
      }
    };
    drop(this.facilities, (facility) => facility.source.synthetic);
    for (const id of [...this.occupancy.keys(), ...this.history.keys()]) {
      if (this.facilities.has(id)) continue;
      if (this.occupancy.delete(id)) removed++;
      this.history.delete(id);
    }
    drop(this.occupancy, (reading) => reading.source.synthetic);
    for (const [id, list] of this.history) {
      const kept = list.filter((reading) => !(reading as { synthetic?: boolean }).synthetic);
      removed += list.length - kept.length;
      this.history.set(id, kept);
    }
    drop(this.stations, (station) => station.source.synthetic);
    for (const [id, list] of this.prices) {
      const kept = this.stations.has(id) ? list.filter((price) => !price.source.synthetic) : [];
      removed += list.length - kept.length;
      if (kept.length) this.prices.set(id, kept);
      else this.prices.delete(id);
    }
    drop(this.incidentById, (incident) => incident.sources.some((source) => source.synthetic));
    for (const map of [this.segmentsByProvider, this.vehiclesByProvider, this.alertsByProvider] as Map<string, Array<{ source: { synthetic: boolean } }>>[]) {
      for (const [id, list] of map) {
        const kept = list.filter((item) => !item.source.synthetic);
        removed += list.length - kept.length;
        map.set(id, kept);
      }
    }
    return removed;
  }

  async close(): Promise<void> {}
}
