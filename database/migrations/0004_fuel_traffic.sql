-- MoveAU 0004: fuel prices and road traffic.

create table fuel_types (
  code  text primary key check (code in ('U91', 'E10', 'P95', 'P98', 'E85', 'DL', 'PDL', 'LPG')),
  label text not null
);
insert into fuel_types (code, label) values
  ('U91', 'Unleaded 91'), ('E10', 'Ethanol 94 (E10)'), ('P95', 'Premium Unleaded 95'), ('P98', 'Premium Unleaded 98'),
  ('E85', 'Ethanol 105 (E85)'), ('DL', 'Diesel'), ('PDL', 'Premium Diesel'), ('LPG', 'LPG');

create table fuel_stations (
  id                  text primary key,
  provider_id         text not null references providers(id),
  provider_station_id text not null,
  brand               text,
  name                text not null,
  address             text,
  location            geography(Point, 4326) not null,
  jurisdiction        jurisdiction not null,
  opening_hours       text,
  amenities           text[] not null default '{}',
  synthetic           boolean not null default false,
  ingested_at         timestamptz not null default now(),
  unique (provider_id, provider_station_id)
);
create index fuel_stations_location_gix on fuel_stations using gist (location);

-- Current prices. A price that has not started yet (WA next-day) is kept with its effective_from in the future.
create table fuel_prices (
  station_id       text not null references fuel_stations(id) on delete cascade,
  fuel_type        text not null references fuel_types(code),
  cents_per_litre  numeric(5, 1) not null check (cents_per_litre between 50 and 500),
  effective_from   timestamptz not null,
  effective_until  timestamptz,
  reported_at      timestamptz,
  state            data_state not null,
  ingested_at      timestamptz not null default now(),
  synthetic        boolean not null default false,
  primary key (station_id, fuel_type, effective_from),
  check (effective_until is null or effective_until > effective_from)
);
create index fuel_prices_type_idx on fuel_prices (fuel_type, cents_per_litre);

create table fuel_price_history (
  station_id      text not null references fuel_stations(id) on delete cascade,
  fuel_type       text not null references fuel_types(code),
  cents_per_litre numeric(5, 1) not null check (cents_per_litre between 50 and 500),
  effective_from  timestamptz not null,
  primary key (station_id, fuel_type, effective_from)
);

create type incident_category as enum ('crash', 'breakdown', 'hazard', 'roadworks', 'closure', 'flooding', 'fire', 'major_event', 'weather', 'other');
create type congestion_level as enum ('FREE_FLOW', 'MODERATE', 'SLOW', 'HEAVY', 'SEVERE', 'UNKNOWN');

create table traffic_incidents (
  id                     text primary key,
  category               incident_category not null,
  severity               text not null check (severity in ('minor', 'moderate', 'major', 'unknown')),
  title                  text not null,
  description            text,
  location               geography(Point, 4326) not null,
  roads                  text[] not null default '{}',
  direction              text,
  is_closure             boolean not null default false,
  started_at             timestamptz,
  last_updated_at        timestamptz,
  expected_clearance_at  timestamptz,
  ended                  boolean not null default false,
  source_record_ids      text[] not null,
  provider_ids           text[] not null,
  -- SourceInfo for every merged provider record, as served by the API.
  sources                jsonb not null default '[]',
  synthetic              boolean not null default false,
  ingested_at            timestamptz not null default now()
);
create index traffic_incidents_location_gix on traffic_incidents using gist (location);
create index traffic_incidents_active_idx on traffic_incidents (last_updated_at desc) where not ended;

create table traffic_segments (
  id                  text primary key,
  provider_id         text not null references providers(id),
  road_name           text,
  geometry            geography(LineString, 4326) not null,
  current_speed_kmh   numeric(5, 1) check (current_speed_kmh is null or current_speed_kmh >= 0),
  free_flow_speed_kmh numeric(5, 1) check (free_flow_speed_kmh is null or free_flow_speed_kmh > 0),
  level               congestion_level not null,
  observed_at         timestamptz,
  ingested_at         timestamptz not null default now(),
  synthetic           boolean not null default false
);
create index traffic_segments_geometry_gix on traffic_segments using gist (geometry);

create view road_closures as
  select * from traffic_incidents where is_closure and not ended;

create table toll_rates (
  id             bigint generated always as identity primary key,
  road           text not null,
  gantry         text,
  vehicle_class  text not null,
  weekday        boolean,
  start_local    time,
  end_local      time,
  amount_cents   bigint not null check (amount_cents >= 0),
  effective_from date not null,
  effective_until date,
  source_url     text not null,
  verified_on    date not null
);

create table transport_fares (
  id             bigint generated always as identity primary key,
  jurisdiction   jurisdiction not null,
  fare_product   text not null,
  rider_class    text not null default 'adult',
  mode           text,
  distance_band  text,
  peak           boolean,
  amount_cents   bigint not null check (amount_cents >= 0),
  effective_from date not null,
  effective_until date,
  source_url     text not null,
  verified_on    date not null
);
