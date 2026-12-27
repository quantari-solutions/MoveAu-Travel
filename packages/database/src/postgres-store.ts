import pg from 'pg';
import type {
  FuelPrice,
  FuelStation,
  FuelType,
  ParkingCategory,
  ParkingFacility,
  ParkingOccupancy,
  ProviderDescriptor,
  ServiceAlert,
  SourceInfo,
  TrafficIncident,
  TrafficSegment,
  VehiclePosition,
} from '@moveau/shared-types';
import {
  vehicleKey,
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

type Row = Record<string, unknown>;

/** pg returns bigint and numeric as strings and timestamptz as Date. */
const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
const int = (value: unknown): number => Number(value);
const iso = (value: unknown): string | null => (value instanceof Date ? value.toISOString() : value === null || value === undefined ? null : String(value));
const str = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
const isoDate = (value: unknown): string => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value));

function source(row: Row, prefix = ''): SourceInfo {
  return {
    providerId: String(row[`${prefix}provider_id`] ?? row.provider_id),
    providerName: String(row.provider_name ?? row.provider_id),
    synthetic: Boolean(row[`${prefix}synthetic`]),
    observedAt: iso(row[`${prefix}observed_at`]),
    ingestedAt: iso(row[`${prefix}ingested_at`]) ?? new Date(0).toISOString(),
    attribution: str(row.attribution),
    licence: str(row.licence),
  };
}

const POINT = (lng: string, lat: string) => `ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;

/** Builds a WKT LINESTRING. Coordinates are numbers, so no quoting issues. */
function lineWkt(points: { lng: number; lat: number }[]): string {
  return `LINESTRING(${points.map((p) => `${Number(p.lng)} ${Number(p.lat)}`).join(', ')})`;
}

/** Give up on a database that does not accept a connection in this long. */
export const CONNECTION_TIMEOUT_MS = 10_000;
/** A rollback that has not answered in this long means the connection is still busy: it is closed, not reused. */
export const ROLLBACK_TIMEOUT_MS = 5_000;
/** Give up on a query that has not answered in this long. Migrations use their own client, so this never cuts one short. */
export const QUERY_TIMEOUT_MS = 15_000;
/** Clearing demonstration records scans whole tables, the history among them, once at start-up. */
const CLEAR_TIMEOUT_MS = 5 * 60_000;

/** A lost connection is logged by its code only: the message can name the database host. */
function logLostConnection(error: Error): void {
  console.warn(JSON.stringify({ event: 'store', message: 'A database connection was lost; the next query opens a new one.', code: (error as { code?: string }).code ?? error.name }));
}

export interface PostgresStoreOptions {
  connectionString: string;
  now?: () => number;
  /** Small pools are enough: the API is read-mostly and the worker is single-threaded. */
  maxConnections?: number;
  /** Schema for MoveAU tables (tests use a throwaway schema). PostGIS stays in `public`. */
  schema?: string;
}

/** Connection settings that put `schema` first on the search path. */
export function connectionConfig(connectionString: string, schema?: string): pg.ClientConfig {
  if (schema === undefined) return { connectionString };
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid schema name');
  return { connectionString, options: `-c search_path=${schema},public` };
}

export class PostgresStore implements DataStore {
  readonly kind = 'postgres' as const;
  readonly pool: pg.Pool;
  private readonly now: () => number;

  constructor(options: PostgresStoreOptions) {
    // The query limit is kept by the client, not sent as a start-up setting, which connection poolers can refuse.
    this.pool = new pg.Pool({
      ...connectionConfig(options.connectionString, options.schema), max: options.maxConnections ?? 5,
      connectionTimeoutMillis: CONNECTION_TIMEOUT_MS, query_timeout: QUERY_TIMEOUT_MS,
    });
    // Without a listener, the database closing an idle connection would end the whole process.
    this.pool.on('error', logLostConnection);
    this.now = options.now ?? Date.now;
  }

  private async tx<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    // The pool's own listener does not cover a connection while it is in use here.
    client.on('error', logLostConnection);
    let broken: Error | undefined;
    try {
      await client.query('begin');
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (error) {
      // A connection that cannot roll back (lost, or still busy with a query that timed out) is closed, not reused.
      await client.query({ text: 'rollback', query_timeout: ROLLBACK_TIMEOUT_MS } as pg.QueryConfig).catch((failure: Error) => { broken = failure; });
      throw error;
    } finally {
      client.off('error', logLostConnection);
      client.release(broken);
    }
  }

  async syncProviders(descriptors: ProviderDescriptor[]): Promise<void> {
    const rows = descriptors.map((d) => ({
      id: d.id, name: d.name, kind: d.kind, jurisdictions: d.jurisdictions, docs_url: d.docsUrl, pricing_url: d.pricingUrl, licence: d.licence,
      attribution: d.attribution, paid: d.paid, enable_flag: d.enableFlag, credential_env_vars: d.credentialEnvVars, refresh_seconds: d.refreshSeconds,
      quota_limit: d.quota?.limit ?? null, quota_period: d.quota?.period ?? null, verification: d.verification, notes: d.notes,
    }));
    const capabilities = descriptors.flatMap((d) => d.capabilities.flatMap((capability) => d.jurisdictions.map((jurisdiction) => ({
      provider_id: d.id, capability, jurisdiction, realtime: /vehicle_positions|trip_updates|occupancy|street_sensors|incidents|flow|prices/.test(capability),
    }))));
    await this.tx(async (client) => {
      await client.query(
        `insert into providers (id, name, kind, jurisdictions, docs_url, pricing_url, licence, attribution, paid, enable_flag, credential_env_vars, refresh_seconds, quota_limit, quota_period, verification, notes, updated_at)
         select id, name, kind::provider_kind, jurisdictions::jurisdiction[], docs_url, pricing_url, licence, attribution, paid, enable_flag, credential_env_vars, refresh_seconds, quota_limit, quota_period, verification::verification_level, notes, now()
         from jsonb_to_recordset($1::jsonb) as x(id text, name text, kind text, jurisdictions text[], docs_url text, pricing_url text, licence text, attribution text, paid boolean, enable_flag text, credential_env_vars text[], refresh_seconds int, quota_limit int, quota_period text, verification text, notes text)
         on conflict (id) do update set name = excluded.name, kind = excluded.kind, jurisdictions = excluded.jurisdictions, docs_url = excluded.docs_url,
           pricing_url = excluded.pricing_url, licence = excluded.licence, attribution = excluded.attribution, paid = excluded.paid, enable_flag = excluded.enable_flag,
           credential_env_vars = excluded.credential_env_vars, refresh_seconds = excluded.refresh_seconds, quota_limit = excluded.quota_limit,
           quota_period = excluded.quota_period, verification = excluded.verification, notes = excluded.notes, updated_at = now()`,
        [JSON.stringify(rows)],
      );
      await client.query('delete from provider_capabilities where provider_id = any($1::text[])', [descriptors.map((d) => d.id)]);
      await client.query(
        `insert into provider_capabilities (provider_id, capability, jurisdiction, realtime)
         select provider_id, capability, jurisdiction::jurisdiction, realtime from jsonb_to_recordset($1::jsonb) as x(provider_id text, capability text, jurisdiction text, realtime boolean)`,
        [JSON.stringify(capabilities)],
      );
    });
  }

  async saveParking(facilities: ParkingFacility[], occupancy: ParkingOccupancy[]): Promise<void> {
    const facilityRows = facilities.map((f) => ({
      id: f.id, provider_id: f.providerId, provider_facility_id: f.providerFacilityId, operator_name: f.operator, name: f.name, category: f.category,
      address: f.address, lng: f.location.lng, lat: f.location.lat, linked_stop_id: f.linkedStopId, total_spaces: f.totalSpaces,
      accessible_spaces: f.accessibleSpaces, ev_spaces: f.evSpaces, max_height_metres: f.maxHeightMetres, opening_hours: f.openingHours,
      restrictions: f.restrictions, eligibility: f.eligibility, booking_url: f.bookingUrl, synthetic: f.source.synthetic,
      observed_at: f.source.observedAt, ingested_at: f.source.ingestedAt,
      hourly_cents: f.prices.hourlyCents, daily_max_cents: f.prices.dailyMaxCents, early_bird_cents: f.prices.earlyBirdCents,
      weekend_cents: f.prices.weekendCents, overnight_cents: f.prices.overnightCents, confirmed_free: f.prices.confirmedFree,
    }));
    const occupancyRows = occupancy.map((o) => ({
      facility_id: o.facilityId, capacity: o.capacity, occupied: o.occupied, available: o.available, occupancy_percent: o.occupancyPercent,
      approximate: o.approximate, state: o.state, observed_at: o.source.observedAt, ingested_at: o.source.ingestedAt, synthetic: o.source.synthetic,
      zones: o.zones && o.zones.length ? o.zones : null,
    }));
    await this.tx(async (client) => {
      if (facilityRows.length > 0) {
        const json = JSON.stringify(facilityRows);
        await client.query(
          `insert into parking_facilities (id, provider_id, provider_facility_id, operator_name, name, category, address, location, linked_stop_id, total_spaces,
             accessible_spaces, ev_spaces, max_height_metres, opening_hours, restrictions, eligibility, booking_url, synthetic, observed_at, ingested_at)
           select id, provider_id, provider_facility_id, operator_name, name, category::parking_category, address, ${POINT('lng', 'lat')}, linked_stop_id, total_spaces,
             accessible_spaces, ev_spaces, max_height_metres, opening_hours, restrictions, eligibility, booking_url, synthetic, observed_at, ingested_at
           from jsonb_to_recordset($1::jsonb) as x(id text, provider_id text, provider_facility_id text, operator_name text, name text, category text, address text,
             lng float8, lat float8, linked_stop_id text, total_spaces int, accessible_spaces int, ev_spaces int, max_height_metres numeric, opening_hours text,
             restrictions text, eligibility text, booking_url text, synthetic boolean, observed_at timestamptz, ingested_at timestamptz)
           on conflict (id) do update set operator_name = excluded.operator_name, name = excluded.name, category = excluded.category, address = excluded.address,
             location = excluded.location, linked_stop_id = excluded.linked_stop_id, total_spaces = excluded.total_spaces, accessible_spaces = excluded.accessible_spaces,
             ev_spaces = excluded.ev_spaces, max_height_metres = excluded.max_height_metres, opening_hours = excluded.opening_hours, restrictions = excluded.restrictions,
             eligibility = excluded.eligibility, booking_url = excluded.booking_url, synthetic = excluded.synthetic, observed_at = excluded.observed_at, ingested_at = excluded.ingested_at`,
          [json],
        );
        await client.query(
          `insert into parking_prices (facility_id, hourly_cents, daily_max_cents, early_bird_cents, weekend_cents, overnight_cents, confirmed_free, certainty, observed_at, ingested_at)
           select id, hourly_cents, daily_max_cents, early_bird_cents, weekend_cents, overnight_cents, confirmed_free,
             case when confirmed_free or hourly_cents is not null or daily_max_cents is not null then 'CONFIRMED' else 'UNKNOWN' end, observed_at, ingested_at
           from jsonb_to_recordset($1::jsonb) as x(id text, hourly_cents bigint, daily_max_cents bigint, early_bird_cents bigint, weekend_cents bigint,
             overnight_cents bigint, confirmed_free boolean, observed_at timestamptz, ingested_at timestamptz)
           on conflict (facility_id) do update set hourly_cents = excluded.hourly_cents, daily_max_cents = excluded.daily_max_cents, early_bird_cents = excluded.early_bird_cents,
             weekend_cents = excluded.weekend_cents, overnight_cents = excluded.overnight_cents, confirmed_free = excluded.confirmed_free, certainty = excluded.certainty,
             observed_at = excluded.observed_at, ingested_at = excluded.ingested_at`,
          [json],
        );
      }
      if (occupancyRows.length > 0) {
        const json = JSON.stringify(occupancyRows);
        await client.query(
          `insert into parking_occupancy (facility_id, capacity, occupied, available, occupancy_percent, approximate, state, observed_at, ingested_at, synthetic, zones)
           select facility_id, capacity, occupied, available, occupancy_percent, approximate, state::parking_availability_state, observed_at, ingested_at, synthetic, zones
           from jsonb_to_recordset($1::jsonb) as x(facility_id text, capacity int, occupied int, available int, occupancy_percent numeric, approximate boolean,
             state text, observed_at timestamptz, ingested_at timestamptz, synthetic boolean, zones jsonb)
           on conflict (facility_id) do update set capacity = excluded.capacity, occupied = excluded.occupied, available = excluded.available,
             occupancy_percent = excluded.occupancy_percent, approximate = excluded.approximate, state = excluded.state, observed_at = excluded.observed_at,
             ingested_at = excluded.ingested_at, synthetic = excluded.synthetic, zones = excluded.zones`,
          [json],
        );
        await client.query(
          `insert into parking_occupancy_history (facility_id, observed_at, available, occupied, capacity, synthetic)
           select facility_id, observed_at, available, occupied, capacity, synthetic
           from jsonb_to_recordset($1::jsonb) as x(facility_id text, observed_at timestamptz, available int, occupied int, capacity int, synthetic boolean)
           where available is not null and observed_at is not null
           on conflict (facility_id, observed_at) do nothing`,
          [json],
        );
      }
    });
  }

  private static readonly PARKING_SELECT = `
    select f.*, ST_X(f.location::geometry) as lng, ST_Y(f.location::geometry) as lat, p.name as provider_name, p.attribution, p.licence,
      pr.hourly_cents, pr.daily_max_cents, pr.early_bird_cents, pr.weekend_cents, pr.overnight_cents, coalesce(pr.confirmed_free, false) as confirmed_free,
      o.facility_id as o_facility_id, o.capacity as o_capacity, o.occupied as o_occupied, o.available as o_available, o.occupancy_percent as o_occupancy_percent,
      o.approximate as o_approximate, o.state as o_state, o.observed_at as o_observed_at, o.ingested_at as o_ingested_at, o.synthetic as o_synthetic, o.zones as o_zones`;
  private static readonly PARKING_FROM = `
    from parking_facilities f
    join providers p on p.id = f.provider_id
    left join parking_prices pr on pr.facility_id = f.id
    left join parking_occupancy o on o.facility_id = f.id`;

  private parkingRecord(row: Row): ParkingRecord {
    const facility: ParkingFacility = {
      id: String(row.id), providerId: String(row.provider_id), providerFacilityId: String(row.provider_facility_id), name: String(row.name),
      category: row.category as ParkingCategory, operator: str(row.operator_name), address: str(row.address),
      location: { lng: Number(row.lng), lat: Number(row.lat) }, linkedStopId: str(row.linked_stop_id), totalSpaces: num(row.total_spaces),
      accessibleSpaces: num(row.accessible_spaces), evSpaces: num(row.ev_spaces), maxHeightMetres: num(row.max_height_metres),
      openingHours: str(row.opening_hours), restrictions: str(row.restrictions), eligibility: str(row.eligibility), bookingUrl: str(row.booking_url),
      prices: {
        hourlyCents: num(row.hourly_cents), dailyMaxCents: num(row.daily_max_cents), earlyBirdCents: num(row.early_bird_cents),
        weekendCents: num(row.weekend_cents), overnightCents: num(row.overnight_cents), confirmedFree: Boolean(row.confirmed_free),
      },
      source: source(row),
    };
    const occupancy: ParkingOccupancy | null =
      row.o_facility_id === null || row.o_facility_id === undefined
        ? null
        : {
            facilityId: String(row.o_facility_id), capacity: num(row.o_capacity), occupied: num(row.o_occupied), available: num(row.o_available),
            occupancyPercent: num(row.o_occupancy_percent), approximate: Boolean(row.o_approximate), state: row.o_state as ParkingOccupancy['state'],
            source: { ...source(row, 'o_'), providerId: facility.providerId },
            ...(Array.isArray(row.o_zones) && row.o_zones.length ? { zones: row.o_zones as ParkingOccupancy['zones'] } : {}),
          };
    return { facility, occupancy, distanceMetres: num(row.distance_metres) };
  }

  async nearbyParking(query: NearbyQuery & { categories?: ParkingCategory[] }): Promise<ParkingRecord[]> {
    const categories = query.categories && query.categories.length > 0 ? query.categories : null;
    const { rows } = await this.pool.query(
      `${PostgresStore.PARKING_SELECT}, ST_Distance(f.location, ${POINT('$1', '$2')}) as distance_metres
       ${PostgresStore.PARKING_FROM}
       where ST_DWithin(f.location, ${POINT('$1', '$2')}, $3) and ($4::text[] is null or f.category::text = any($4::text[]))
       order by distance_metres, f.id limit $5`,
      [query.center.lng, query.center.lat, query.radiusMetres, categories, query.limit ?? 200],
    );
    return rows.map((row) => this.parkingRecord(row));
  }

  async parkingFacility(id: string): Promise<ParkingRecord | null> {
    const { rows } = await this.pool.query(`${PostgresStore.PARKING_SELECT} ${PostgresStore.PARKING_FROM} where f.id = $1`, [id]);
    return rows[0] ? this.parkingRecord(rows[0]) : null;
  }

  async occupancyHistory(facilityId: string, sinceMs: number): Promise<OccupancyReading[]> {
    const { rows } = await this.pool.query(
      'select observed_at, available from parking_occupancy_history where facility_id = $1 and observed_at >= $2 order by observed_at',
      [facilityId, new Date(sinceMs)],
    );
    return rows.map((row) => ({ observedAt: (row.observed_at as Date).getTime(), available: int(row.available) }));
  }

  async appendOccupancyHistory(readings: HistoryRow[]): Promise<void> {
    // Chunked so one statement never carries an unbounded JSON document.
    for (let start = 0; start < readings.length; start += 5000) {
      const chunk = readings.slice(start, start + 5000).map((r) => ({
        facility_id: r.facilityId, observed_at: new Date(r.observedAt).toISOString(), available: r.available, synthetic: r.synthetic,
      }));
      await this.pool.query(
        `insert into parking_occupancy_history (facility_id, observed_at, available, synthetic)
         select facility_id, observed_at, available, synthetic from jsonb_to_recordset($1::jsonb) as x(facility_id text, observed_at timestamptz, available int, synthetic boolean)
         on conflict (facility_id, observed_at) do nothing`,
        [JSON.stringify(chunk)],
      );
    }
  }

  async saveFuel(stations: FuelStation[], prices: FuelPrice[]): Promise<void> {
    const stationRows = stations.map((s) => ({
      id: s.id, provider_id: s.providerId, provider_station_id: s.providerStationId, brand: s.brand, name: s.name, address: s.address,
      lng: s.location.lng, lat: s.location.lat, jurisdiction: s.jurisdiction, opening_hours: s.openingHours, synthetic: s.source.synthetic, ingested_at: s.source.ingestedAt,
    }));
    const priceRows = prices.map((p) => ({
      station_id: p.stationId, fuel_type: p.fuelType, cents_per_litre: p.centsPerLitre, effective_from: p.effectiveFrom, effective_until: p.effectiveUntil,
      reported_at: p.reportedAt, state: p.state, ingested_at: p.source.ingestedAt, synthetic: p.source.synthetic,
    }));
    await this.tx(async (client) => {
      if (stationRows.length > 0) {
        await client.query(
          `insert into fuel_stations (id, provider_id, provider_station_id, brand, name, address, location, jurisdiction, opening_hours, synthetic, ingested_at)
           select id, provider_id, provider_station_id, brand, name, address, ${POINT('lng', 'lat')}, jurisdiction::jurisdiction, opening_hours, synthetic, ingested_at
           from jsonb_to_recordset($1::jsonb) as x(id text, provider_id text, provider_station_id text, brand text, name text, address text, lng float8, lat float8,
             jurisdiction text, opening_hours text, synthetic boolean, ingested_at timestamptz)
           on conflict (id) do update set brand = excluded.brand, name = excluded.name, address = excluded.address, location = excluded.location,
             jurisdiction = excluded.jurisdiction, opening_hours = excluded.opening_hours, synthetic = excluded.synthetic, ingested_at = excluded.ingested_at`,
          [JSON.stringify(stationRows)],
        );
      }
      if (priceRows.length > 0) {
        const json = JSON.stringify(priceRows);
        await client.query(
          `insert into fuel_prices (station_id, fuel_type, cents_per_litre, effective_from, effective_until, reported_at, state, ingested_at, synthetic)
           select station_id, fuel_type, cents_per_litre, effective_from, effective_until, reported_at, state::data_state, ingested_at, synthetic
           from jsonb_to_recordset($1::jsonb) as x(station_id text, fuel_type text, cents_per_litre numeric, effective_from timestamptz, effective_until timestamptz,
             reported_at timestamptz, state text, ingested_at timestamptz, synthetic boolean)
           on conflict (station_id, fuel_type, effective_from) do update set cents_per_litre = excluded.cents_per_litre, effective_until = excluded.effective_until,
             reported_at = excluded.reported_at, state = excluded.state, ingested_at = excluded.ingested_at, synthetic = excluded.synthetic`,
          [json],
        );
        await client.query(
          `insert into fuel_price_history (station_id, fuel_type, cents_per_litre, effective_from)
           select station_id, fuel_type, cents_per_litre, effective_from
           from jsonb_to_recordset($1::jsonb) as x(station_id text, fuel_type text, cents_per_litre numeric, effective_from timestamptz, synthetic boolean)
           where not synthetic
           on conflict do nothing`,
          [json],
        );
        await client.query(
          `delete from fuel_prices fp using (
             select station_id, fuel_type, max(effective_from) as latest from fuel_prices where effective_from <= $1 group by station_id, fuel_type
           ) cur
           where fp.station_id = cur.station_id and fp.fuel_type = cur.fuel_type and fp.effective_from < cur.latest`,
          [new Date(this.now())],
        );
      }
    });
  }

  async nearbyFuel(query: NearbyQuery & { fuelType?: FuelType }): Promise<FuelRecord[]> {
    const { rows } = await this.pool.query(
      `select s.*, ST_X(s.location::geometry) as lng, ST_Y(s.location::geometry) as lat, p.name as provider_name, p.attribution, p.licence,
         ST_Distance(s.location, ${POINT('$1', '$2')}) as distance_metres
       from fuel_stations s join providers p on p.id = s.provider_id
       where ST_DWithin(s.location, ${POINT('$1', '$2')}, $3)
         and ($5::text is null or exists (select 1 from fuel_prices sold where sold.station_id = s.id and sold.fuel_type = $5))
       order by distance_metres, s.id limit $4`,
      [query.center.lng, query.center.lat, query.radiusMetres, query.limit ?? 200, query.fuelType ?? null],
    );
    if (rows.length === 0) return [];
    const ids = rows.map((row) => String(row.id));
    const priceResult = await this.pool.query(
      `select fp.*, s.provider_id, p.name as provider_name, p.attribution, p.licence
       from fuel_prices fp join fuel_stations s on s.id = fp.station_id join providers p on p.id = s.provider_id
       where fp.station_id = any($1::text[]) and ($2::text is null or fp.fuel_type = $2)
       order by fp.station_id, fp.fuel_type, fp.effective_from`,
      [ids, query.fuelType ?? null],
    );
    const pricesByStation = new Map<string, FuelPrice[]>();
    for (const row of priceResult.rows) {
      const list = pricesByStation.get(row.station_id) ?? [];
      list.push({
        stationId: String(row.station_id), fuelType: row.fuel_type as FuelType, centsPerLitre: Number(row.cents_per_litre),
        effectiveFrom: iso(row.effective_from)!, effectiveUntil: iso(row.effective_until), reportedAt: iso(row.reported_at), state: row.state,
        source: { ...source(row), observedAt: iso(row.reported_at), effectiveAt: iso(row.effective_from) },
      });
      pricesByStation.set(row.station_id, list);
    }
    return rows.map((row) => ({
      station: {
        id: String(row.id), providerId: String(row.provider_id), providerStationId: String(row.provider_station_id), brand: str(row.brand),
        name: String(row.name), address: str(row.address), location: { lng: Number(row.lng), lat: Number(row.lat) }, jurisdiction: row.jurisdiction,
        openingHours: str(row.opening_hours), source: { ...source(row), observedAt: null },
      },
      prices: pricesByStation.get(String(row.id)) ?? [],
      distanceMetres: num(row.distance_metres),
    }));
  }

  async saveIncidents(providerId: string, incidents: TrafficIncident[]): Promise<void> {
    const rows = incidents.map((i) => ({
      id: i.id, category: i.category, severity: i.severity, title: i.title, description: i.description, lng: i.location.lng, lat: i.location.lat,
      roads: i.roads, direction: i.direction, is_closure: i.isClosure, started_at: i.startedAt, last_updated_at: i.lastUpdatedAt,
      expected_clearance_at: i.expectedClearanceAt, ended: i.ended, source_record_ids: i.sourceRecordIds,
      provider_ids: [...new Set(i.sources.map((s) => s.providerId))], sources: i.sources, synthetic: i.sources.some((s) => s.synthetic),
    }));
    await this.tx(async (client) => {
      await client.query('update traffic_incidents set ended = true where $1 = any(provider_ids) and not ended and not (id = any($2::text[]))', [
        providerId,
        incidents.map((i) => i.id),
      ]);
      if (rows.length === 0) return;
      await client.query(
        `insert into traffic_incidents (id, category, severity, title, description, location, roads, direction, is_closure, started_at, last_updated_at,
           expected_clearance_at, ended, source_record_ids, provider_ids, sources, synthetic)
         select id, category::incident_category, severity, title, description, ${POINT('lng', 'lat')}, roads, direction, is_closure, started_at, last_updated_at,
           expected_clearance_at, ended, source_record_ids, provider_ids, sources, synthetic
         from jsonb_to_recordset($1::jsonb) as x(id text, category text, severity text, title text, description text, lng float8, lat float8, roads text[],
           direction text, is_closure boolean, started_at timestamptz, last_updated_at timestamptz, expected_clearance_at timestamptz, ended boolean,
           source_record_ids text[], provider_ids text[], sources jsonb, synthetic boolean)
         on conflict (id) do update set category = excluded.category, severity = excluded.severity, title = excluded.title, description = excluded.description,
           location = excluded.location, roads = excluded.roads, direction = excluded.direction, is_closure = excluded.is_closure, started_at = excluded.started_at,
           last_updated_at = excluded.last_updated_at, expected_clearance_at = excluded.expected_clearance_at, ended = excluded.ended,
           source_record_ids = excluded.source_record_ids, provider_ids = excluded.provider_ids, sources = excluded.sources, synthetic = excluded.synthetic,
           ingested_at = now()`,
        [JSON.stringify(rows)],
      );
    });
  }

  async incidents(query: BoxQuery & { includeEnded?: boolean }): Promise<TrafficIncident[]> {
    const box = query.bbox;
    const { rows } = await this.pool.query(
      `select *, ST_X(location::geometry) as lng, ST_Y(location::geometry) as lat from traffic_incidents
       where ($1::boolean or not ended)
         and ($2::float8 is null or location && ST_MakeEnvelope($2, $3, $4, $5, 4326)::geography)
       order by last_updated_at desc nulls last, id limit $6`,
      [query.includeEnded ?? false, box?.west ?? null, box?.south ?? null, box?.east ?? null, box?.north ?? null, query.limit ?? 500],
    );
    return rows.map((row) => ({
      id: String(row.id), category: row.category, severity: row.severity, title: String(row.title), description: str(row.description),
      location: { lng: Number(row.lng), lat: Number(row.lat) }, roads: row.roads as string[], direction: str(row.direction), isClosure: Boolean(row.is_closure),
      startedAt: iso(row.started_at), lastUpdatedAt: iso(row.last_updated_at), expectedClearanceAt: iso(row.expected_clearance_at), ended: Boolean(row.ended),
      sourceRecordIds: row.source_record_ids as string[], sources: row.sources as SourceInfo[],
    }));
  }

  async saveSegments(providerId: string, segments: TrafficSegment[]): Promise<void> {
    const rows = segments
      .filter((s) => s.geometry.length >= 2)
      .map((s) => ({
        id: s.id, provider_id: providerId, road_name: s.roadName, wkt: lineWkt(s.geometry), current_speed_kmh: s.currentSpeedKmh,
        free_flow_speed_kmh: s.freeFlowSpeedKmh, level: s.level, observed_at: s.source.observedAt, ingested_at: s.source.ingestedAt, synthetic: s.source.synthetic,
      }));
    await this.tx(async (client) => {
      await client.query('delete from traffic_segments where provider_id = $1', [providerId]);
      if (rows.length === 0) return;
      await client.query(
        `insert into traffic_segments (id, provider_id, road_name, geometry, current_speed_kmh, free_flow_speed_kmh, level, observed_at, ingested_at, synthetic)
         select id, provider_id, road_name, ST_GeogFromText('SRID=4326;' || wkt), current_speed_kmh, free_flow_speed_kmh, level::congestion_level, observed_at, ingested_at, synthetic
         from jsonb_to_recordset($1::jsonb) as x(id text, provider_id text, road_name text, wkt text, current_speed_kmh numeric, free_flow_speed_kmh numeric,
           level text, observed_at timestamptz, ingested_at timestamptz, synthetic boolean)`,
        [JSON.stringify(rows)],
      );
    });
  }

  async segments(query: BoxQuery): Promise<TrafficSegment[]> {
    const box = query.bbox;
    const { rows } = await this.pool.query(
      `select t.*, ST_AsGeoJSON(t.geometry) as geojson, p.name as provider_name, p.attribution, p.licence
       from traffic_segments t join providers p on p.id = t.provider_id
       where ($1::float8 is null or t.geometry && ST_MakeEnvelope($1, $2, $3, $4, 4326)::geography)
       order by t.id limit $5`,
      [box?.west ?? null, box?.south ?? null, box?.east ?? null, box?.north ?? null, query.limit ?? 2000],
    );
    return rows.map((row) => ({
      id: String(row.id), roadName: str(row.road_name),
      geometry: (JSON.parse(String(row.geojson)) as { coordinates: [number, number][] }).coordinates.map(([lng, lat]) => ({ lng, lat })),
      currentSpeedKmh: num(row.current_speed_kmh), freeFlowSpeedKmh: num(row.free_flow_speed_kmh), level: row.level, source: source(row),
    }));
  }

  async saveVehicles(providerId: string, vehicles: VehiclePosition[]): Promise<void> {
    const rows = vehicles.map((v, index) => ({
      provider_id: providerId, vehicle_key: vehicleKey(v, index), vehicle_id: v.vehicleId, trip_id: v.tripId, route_id: v.routeId, mode: v.mode, operator: v.operator ?? null, label: v.label,
      lng: v.location.lng, lat: v.location.lat, bearing: v.bearing, speed_mps: v.speedMetresPerSecond, occupancy: v.occupancy, position_source: v.positionSource,
      state: v.state, observed_at: v.source.observedAt, ingested_at: v.source.ingestedAt, synthetic: v.source.synthetic,
    }));
    await this.tx(async (client) => {
      await client.query('delete from vehicle_positions where provider_id = $1', [providerId]);
      if (rows.length === 0) return;
      await client.query(
        `insert into vehicle_positions (provider_id, vehicle_key, vehicle_id, trip_id, route_id, mode, operator, label, location, bearing, speed_mps, occupancy, position_source, state, observed_at, ingested_at, synthetic)
         select provider_id, vehicle_key, vehicle_id, trip_id, route_id, mode::transport_mode, operator, label, ${POINT('lng', 'lat')}, bearing, speed_mps, occupancy, position_source, state::data_state, observed_at, ingested_at, synthetic
         from jsonb_to_recordset($1::jsonb) as x(provider_id text, vehicle_key text, vehicle_id text, trip_id text, route_id text, mode text, operator text, label text, lng float8, lat float8,
           bearing real, speed_mps real, occupancy text, position_source text, state text, observed_at timestamptz, ingested_at timestamptz, synthetic boolean)
         on conflict (provider_id, vehicle_key) do nothing`,
        [JSON.stringify(rows)],
      );
    });
  }

  async vehicles(query: VehicleQuery): Promise<VehiclePosition[]> {
    const box = query.bbox;
    // With a box, the nearest to its centre come first, so a limit keeps the ones in the middle of the screen.
    const { rows } = await this.pool.query(
      `select v.*, ST_X(v.location::geometry) as lng, ST_Y(v.location::geometry) as lat, p.name as provider_name, p.attribution, p.licence
       from vehicle_positions v join providers p on p.id = v.provider_id
       where ($1::float8 is null or v.location && ST_MakeEnvelope($1, $2, $3, $4, 4326)::geography)
         and ($6::text[] is null or v.mode::text = any($6::text[]))
       order by case when $1::float8 is null then 0 else ST_Distance(v.location, ST_SetSRID(ST_MakePoint(($1 + $3) / 2, ($2 + $4) / 2), 4326)::geography) end, v.provider_id, v.vehicle_key
       limit $5`,
      [box?.west ?? null, box?.south ?? null, box?.east ?? null, box?.north ?? null, query.limit ?? 5000, query.modes?.length ? query.modes : null],
    );
    return rows.map((row) => ({
      vehicleId: str(row.vehicle_id),
      tripId: str(row.trip_id), routeId: str(row.route_id), mode: row.mode, operator: str(row.operator), label: str(row.label), location: { lng: Number(row.lng), lat: Number(row.lat) },
      bearing: num(row.bearing), speedMetresPerSecond: num(row.speed_mps), occupancy: str(row.occupancy), positionSource: row.position_source, state: row.state,
      source: source(row),
    }));
  }

  async saveAlerts(providerId: string, alerts: ServiceAlert[]): Promise<void> {
    const rows = alerts.map((a) => ({
      provider_id: providerId, alert_id: a.id, title: a.title, description: a.description, severity: a.severity, modes: a.modes, route_ids: a.routeIds,
      stop_ids: a.stopIds, active_from: a.activeFrom, active_until: a.activeUntil, ingested_at: a.source.ingestedAt, synthetic: a.source.synthetic,
    }));
    await this.tx(async (client) => {
      await client.query('delete from service_alerts where provider_id = $1', [providerId]);
      if (rows.length === 0) return;
      await client.query(
        `insert into service_alerts (provider_id, alert_id, title, description, severity, modes, route_ids, stop_ids, active_from, active_until, ingested_at, synthetic)
         select provider_id, alert_id, title, description, severity, modes::transport_mode[], route_ids, stop_ids, active_from, active_until, ingested_at, synthetic
         from jsonb_to_recordset($1::jsonb) as x(provider_id text, alert_id text, title text, description text, severity text, modes text[], route_ids text[],
           stop_ids text[], active_from timestamptz, active_until timestamptz, ingested_at timestamptz, synthetic boolean)`,
        [JSON.stringify(rows)],
      );
    });
  }

  async alerts(): Promise<ServiceAlert[]> {
    const { rows } = await this.pool.query(
      `select a.*, a.modes::text[] as mode_list, p.name as provider_name, p.attribution, p.licence
       from service_alerts a join providers p on p.id = a.provider_id order by a.active_from desc nulls last, a.alert_id`,
    );
    return rows.map((row) => ({
      id: String(row.alert_id), title: String(row.title), description: str(row.description), severity: row.severity, modes: row.mode_list,
      routeIds: row.route_ids, stopIds: row.stop_ids, activeFrom: iso(row.active_from), activeUntil: iso(row.active_until), source: { ...source(row), observedAt: null },
    }));
  }

  async recordRun(run: IngestionRun): Promise<void> {
    await this.pool.query(
      `insert into ingestion_runs (provider_id, capability, started_at, finished_at, ok, records_in, records_rejected, error, notes)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [run.providerId, run.capability, run.startedAt, run.finishedAt, run.ok, run.recordsIn, run.recordsRejected, run.error, run.notes],
    );
  }

  async recentRuns(limit: number): Promise<IngestionRun[]> {
    const { rows } = await this.pool.query('select * from ingestion_runs order by started_at desc, id desc limit $1', [limit]);
    return rows.map((row) => ({
      providerId: String(row.provider_id), capability: String(row.capability), startedAt: iso(row.started_at)!, finishedAt: iso(row.finished_at)!,
      ok: Boolean(row.ok), recordsIn: int(row.records_in), recordsRejected: int(row.records_rejected), error: str(row.error), notes: row.notes,
    }));
  }

  async saveHealth(health: StoredHealth): Promise<void> {
    await this.pool.query(
      `insert into provider_health (provider_id, status, last_success_at, last_error_at, last_error, updated_at) values ($1, $2, $3, $4, $5, now())
       on conflict (provider_id) do update set status = excluded.status, last_success_at = excluded.last_success_at, last_error_at = excluded.last_error_at,
         last_error = excluded.last_error, updated_at = now()`,
      [health.providerId, health.status, health.lastSuccessAt, health.lastErrorAt, health.lastError],
    );
  }

  async health(): Promise<StoredHealth[]> {
    const { rows } = await this.pool.query('select * from provider_health order by provider_id');
    return rows.map((row) => ({
      providerId: String(row.provider_id), status: row.status, lastSuccessAt: iso(row.last_success_at), lastErrorAt: iso(row.last_error_at), lastError: str(row.last_error),
    }));
  }

  async recordUsage(providerId: string, sku: string, date: string, ok: boolean, units = 1): Promise<void> {
    if (!Number.isInteger(units) || units < 0) throw new Error('Usage units must be a non-negative integer.');
    await this.pool.query(
      `insert into api_usage (provider_id, sku, usage_date, requests, failed) values ($1, $2, $3, $5, $4)
       on conflict (provider_id, sku, usage_date) do update set requests = api_usage.requests + excluded.requests, failed = api_usage.failed + excluded.failed`,
      [providerId, sku, date, ok ? 0 : 1, units],
    );
  }

  async usageSince(date: string): Promise<UsageRow[]> {
    const { rows } = await this.pool.query('select * from api_usage where usage_date >= $1 order by usage_date, sku', [date]);
    return rows.map((row) => ({ providerId: String(row.provider_id), sku: String(row.sku), date: isoDate(row.usage_date), requests: int(row.requests), failed: int(row.failed) }));
  }

  async recordUsagePing(ping: UsagePing): Promise<void> {
    await this.pool.query(
      `insert into usage_pings (usage_date, state, region, platform, app_version, count) values ($1, $2, $3, $4, $5, 1)
       on conflict (usage_date, state, region, platform, app_version) do update set count = usage_pings.count + 1`,
      [ping.date, ping.state, ping.region, ping.platform, ping.version],
    );
  }

  async usagePingsSince(date: string): Promise<UsagePingRow[]> {
    const { rows } = await this.pool.query('select * from usage_pings where usage_date >= $1 order by usage_date, region, platform', [date]);
    return rows.map((row) => ({ date: isoDate(row.usage_date), state: String(row.state), region: String(row.region), platform: String(row.platform), version: String(row.app_version), count: int(row.count) }));
  }

  async recordQualityIssue(issue: QualityIssue): Promise<void> {
    await this.pool.query(
      `insert into data_quality_issues (provider_id, entity, entity_id, rule, detail, quarantined, detected_at) values ($1, $2, $3, $4, $5, $6, $7)`,
      [issue.providerId, issue.entity, issue.entityId, issue.rule, issue.detail, issue.quarantined, issue.detectedAt],
    );
  }

  async qualityIssues(limit: number): Promise<QualityIssue[]> {
    const { rows } = await this.pool.query('select * from data_quality_issues order by detected_at desc, id desc limit $1', [limit]);
    return rows.map((row) => ({
      providerId: str(row.provider_id), entity: String(row.entity), entityId: str(row.entity_id), rule: String(row.rule), detail: str(row.detail),
      quarantined: Boolean(row.quarantined), detectedAt: iso(row.detected_at)!,
    }));
  }

  async removeSynthetic(): Promise<number> {
    // Children first, then the places they belong to (whose other rows cascade).
    const tables = ['parking_occupancy_history', 'parking_occupancy', 'fuel_prices', 'vehicle_positions', 'service_alerts', 'traffic_segments', 'traffic_incidents', 'parking_facilities', 'fuel_stations'];
    return this.tx(async (client) => {
      let removed = 0;
      for (const table of tables) removed += (await client.query({ text: `delete from ${table} where synthetic`, query_timeout: CLEAR_TIMEOUT_MS } as pg.QueryConfig)).rowCount ?? 0;
      return removed;
    });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
