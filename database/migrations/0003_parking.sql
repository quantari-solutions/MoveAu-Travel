-- MoveAU 0003: parking facilities, occupancy, history and predictions.

create type parking_category as enum (
  'train_station', 'metro_station', 'park_and_ride', 'council', 'street_free', 'street_paid', 'underground',
  'multi_storey', 'outdoor_private', 'shopping_centre', 'airport', 'hospital', 'university', 'accessible',
  'motorcycle', 'ev_charging'
);
create type parking_availability_state as enum ('CONFIRMED_AVAILABLE', 'CONFIRMED_OCCUPIED', 'ESTIMATED_AVAILABLE', 'LOCATION_ONLY', 'STALE', 'UNAVAILABLE');

create table parking_operators (
  id            text primary key,
  name          text not null,
  provider_id   text references providers(id),
  contact_url   text,
  agreement_status text not null default 'NONE' check (agreement_status in ('NONE', 'NEGOTIATING', 'SIGNED', 'ENDED')),
  created_at    timestamptz not null default now()
);

create table parking_facilities (
  id                   text primary key,
  provider_id          text not null references providers(id),
  provider_facility_id text not null,
  operator_id          text references parking_operators(id),
  operator_name        text,
  name                 text not null,
  category             parking_category not null,
  address              text,
  location             geography(Point, 4326) not null,
  boundary             geography(Polygon, 4326),
  entrance             geography(Point, 4326),
  exit                 geography(Point, 4326),
  linked_stop_id       text,
  total_spaces         integer check (total_spaces is null or total_spaces >= 0),
  accessible_spaces    integer check (accessible_spaces is null or accessible_spaces >= 0),
  ev_spaces            integer check (ev_spaces is null or ev_spaces >= 0),
  reserved_spaces      integer check (reserved_spaces is null or reserved_spaces >= 0),
  max_height_metres    numeric(4, 2) check (max_height_metres is null or max_height_metres > 0),
  max_stay_minutes     integer check (max_stay_minutes is null or max_stay_minutes > 0),
  opening_hours        text,
  restrictions         text,
  eligibility          text,
  booking_url          text,
  payment_methods      text[] not null default '{}',
  synthetic            boolean not null default false,
  observed_at          timestamptz,
  ingested_at          timestamptz not null default now(),
  unique (provider_id, provider_facility_id)
);
create index parking_facilities_location_gix on parking_facilities using gist (location);
create index parking_facilities_category_idx on parking_facilities (category);

create table parking_spaces (
  id           text primary key,
  facility_id  text not null references parking_facilities(id) on delete cascade,
  bay_type     text not null default 'standard' check (bay_type in ('standard', 'accessible', 'ev', 'motorcycle', 'loading', 'permit')),
  location     geography(Point, 4326),
  geometry     geography(Polygon, 4326)
);
create index parking_spaces_location_gix on parking_spaces using gist (location);

create table parking_restrictions (
  id            bigint generated always as identity primary key,
  facility_id   text not null references parking_facilities(id) on delete cascade,
  rule          text not null check (rule in ('time_limit', 'clearway', 'loading_zone', 'permit', 'accessible', 'no_stopping', 'no_parking', 'event', 'street_cleaning', 'school_zone')),
  weekdays      smallint[] not null default '{}',
  start_local   time,
  end_local     time,
  max_minutes   integer check (max_minutes is null or max_minutes > 0),
  public_holidays boolean,
  source_note   text not null,
  verified_on   date
);

-- Prices in AUD cents. NULL = unknown. confirmed_free distinguishes "free" from "unknown".
create table parking_prices (
  facility_id      text primary key references parking_facilities(id) on delete cascade,
  hourly_cents     bigint check (hourly_cents >= 0),
  daily_max_cents  bigint check (daily_max_cents >= 0),
  early_bird_cents bigint check (early_bird_cents >= 0),
  weekend_cents    bigint check (weekend_cents >= 0),
  overnight_cents  bigint check (overnight_cents >= 0),
  event_cents      bigint check (event_cents >= 0),
  booking_fee_cents bigint check (booking_fee_cents >= 0),
  confirmed_free   boolean not null default false,
  certainty        text not null default 'UNKNOWN' check (certainty in ('CONFIRMED', 'ESTIMATED', 'PROMOTIONAL', 'UNKNOWN')),
  observed_at      timestamptz,
  ingested_at      timestamptz not null default now(),
  check (not confirmed_free or coalesce(hourly_cents, 0) = 0)
);

-- Latest occupancy per facility.
create table parking_occupancy (
  facility_id       text primary key references parking_facilities(id) on delete cascade,
  capacity          integer check (capacity is null or capacity >= 0),
  occupied          integer check (occupied is null or occupied >= 0),
  available         integer check (available is null or available >= 0),
  occupancy_percent numeric(5, 1) check (occupancy_percent is null or occupancy_percent between 0 and 100),
  approximate       boolean not null default false,
  state             parking_availability_state not null,
  observed_at       timestamptz,
  ingested_at       timestamptz not null default now(),
  synthetic         boolean not null default false
);

-- History for trends and predictions. Keep only where the provider licence allows reuse.
create table parking_occupancy_history (
  facility_id text not null references parking_facilities(id) on delete cascade,
  observed_at timestamptz not null,
  available   integer not null check (available >= 0),
  occupied    integer check (occupied >= 0),
  capacity    integer check (capacity >= 0),
  synthetic   boolean not null default false,
  primary key (facility_id, observed_at)
);
create index parking_history_observed_idx on parking_occupancy_history (observed_at);

create table parking_predictions (
  id                  bigint generated always as identity primary key,
  facility_id         text not null references parking_facilities(id) on delete cascade,
  target_time         timestamptz not null,
  status              text not null check (status in ('OK', 'INSUFFICIENT_DATA')),
  expected_available  integer check (expected_available >= 0),
  lower_available     integer check (lower_available >= 0),
  upper_available     integer check (upper_available >= 0),
  probability_at_least_one numeric(3, 2) check (probability_at_least_one between 0 and 1),
  sample_size         integer not null check (sample_size >= 0),
  confidence          text check (confidence in ('low', 'medium', 'high')),
  model_version       text not null,
  predicted_at        timestamptz not null default now(),
  actual_available    integer check (actual_available >= 0),
  check (status = 'INSUFFICIENT_DATA' or expected_available is not null)
);
create index parking_predictions_facility_idx on parking_predictions (facility_id, target_time desc);
