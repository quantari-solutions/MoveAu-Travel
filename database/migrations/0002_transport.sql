-- MoveAU 0002: public transport (GTFS static + realtime).
-- Identifiers are scoped by provider because trip IDs are only unique within a feed.

create type transport_mode as enum ('train', 'metro', 'bus', 'ferry', 'light_rail', 'coach', 'replacement_bus');

create table transport_routes (
  provider_id  text not null references providers(id),
  route_id     text not null,
  short_name   text,
  long_name    text,
  mode         transport_mode not null,
  colour       text,
  primary key (provider_id, route_id)
);

create table transport_stops (
  provider_id        text not null references providers(id),
  stop_id            text not null,
  name               text not null,
  location           geography(Point, 4326) not null,
  parent_station_id  text,
  platform_code      text,
  wheelchair_boarding boolean,
  modes              transport_mode[] not null default '{}',
  primary key (provider_id, stop_id)
);
create index transport_stops_location_gix on transport_stops using gist (location);

create table transport_service_calendars (
  provider_id text not null references providers(id),
  service_id  text not null,
  start_date  date not null,
  end_date    date not null check (end_date >= start_date),
  -- index 1 = Sunday ... 7 = Saturday (Postgres arrays are 1-based)
  weekdays    boolean[7] not null,
  primary key (provider_id, service_id)
);

create table transport_service_calendar_dates (
  provider_id text not null,
  service_id  text not null,
  service_date date not null,
  added       boolean not null,
  primary key (provider_id, service_id, service_date),
  foreign key (provider_id, service_id) references transport_service_calendars (provider_id, service_id) on delete cascade
);

create table transport_trips (
  provider_id  text not null,
  trip_id      text not null,
  route_id     text not null,
  service_id   text not null,
  headsign     text,
  direction_id smallint check (direction_id in (0, 1)),
  wheelchair_accessible boolean,
  shape        geography(LineString, 4326),
  primary key (provider_id, trip_id),
  foreign key (provider_id, route_id) references transport_routes (provider_id, route_id)
);

create table transport_stop_times (
  provider_id    text not null,
  trip_id        text not null,
  stop_sequence  integer not null check (stop_sequence >= 0),
  stop_id        text not null,
  -- GTFS times can exceed 24:00:00, so store seconds since the service-day origin.
  arrival_secs   integer not null check (arrival_secs between 0 and 172800),
  departure_secs integer not null check (departure_secs between 0 and 172800),
  pickup_allowed boolean not null default true,
  dropoff_allowed boolean not null default true,
  primary key (provider_id, trip_id, stop_sequence),
  foreign key (provider_id, trip_id) references transport_trips (provider_id, trip_id) on delete cascade,
  foreign key (provider_id, stop_id) references transport_stops (provider_id, stop_id),
  check (departure_secs >= arrival_secs)
);
create index transport_stop_times_stop_idx on transport_stop_times (provider_id, stop_id, departure_secs);

-- Latest known position per vehicle. History, if kept, goes to a partitioned table later.
create table vehicle_positions (
  provider_id     text not null references providers(id),
  vehicle_key     text not null,          -- vehicle id, else trip id, else a positional key
  vehicle_id      text,
  trip_id         text,
  route_id        text,
  service_date    date,
  mode            transport_mode not null,
  label           text,
  location        geography(Point, 4326) not null,
  bearing         real check (bearing is null or (bearing >= 0 and bearing < 360)),
  speed_mps       real check (speed_mps is null or speed_mps >= 0),
  occupancy       text,
  position_source text not null check (position_source in ('GPS', 'ESTIMATED')),
  state           data_state not null,
  observed_at     timestamptz,
  ingested_at     timestamptz not null default now(),
  synthetic       boolean not null default false,
  primary key (provider_id, vehicle_key)
);
create index vehicle_positions_location_gix on vehicle_positions using gist (location);

create table trip_updates (
  provider_id   text not null references providers(id),
  trip_id       text not null,
  service_date  date not null,
  cancelled     boolean not null default false,
  delay_secs    integer,
  stop_updates  jsonb not null default '[]',
  observed_at   timestamptz,
  ingested_at   timestamptz not null default now(),
  primary key (provider_id, trip_id, service_date)
);

create table service_alerts (
  provider_id  text not null references providers(id),
  alert_id     text not null,
  title        text not null,
  description  text,
  severity     text not null check (severity in ('info', 'warning', 'severe')),
  modes        transport_mode[] not null default '{}',
  route_ids    text[] not null default '{}',
  stop_ids     text[] not null default '{}',
  active_from  timestamptz,
  active_until timestamptz,
  ingested_at  timestamptz not null default now(),
  synthetic    boolean not null default false,
  primary key (provider_id, alert_id),
  check (active_until is null or active_from is null or active_until >= active_from)
);
