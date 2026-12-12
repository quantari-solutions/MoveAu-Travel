-- MoveAU 0005: users, saved places, journeys, notifications, imagery metadata.
-- Personal data is minimised: no location history is stored unless a user
-- saves a place. Deleting a user cascades to everything they own.

create table users (
  id           uuid primary key default gen_random_uuid(),
  auth_subject text unique,               -- Supabase auth user id, when accounts are enabled
  created_at   timestamptz not null default now(),
  deleted_at   timestamptz
);

create table user_preferences (
  user_id             uuid primary key references users(id) on delete cascade,
  home_jurisdiction   jurisdiction,
  fuel_type           text references fuel_types(code),
  consumption_l_per_100km numeric(4, 1) check (consumption_l_per_100km is null or consumption_l_per_100km between 2 and 40),
  avoid_tolls         boolean not null default false,
  max_walk_minutes    smallint check (max_walk_minutes is null or max_walk_minutes between 0 and 120),
  accessibility_needs boolean not null default false,
  theme               text not null default 'dark' check (theme in ('dark', 'light', 'system')),
  personalisation     boolean not null default true,
  quiet_hours_start   time,
  quiet_hours_end     time,
  updated_at          timestamptz not null default now()
);

create table saved_locations (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id) on delete cascade,
  kind       text not null check (kind in ('home', 'work', 'station', 'car_park', 'fuel_station', 'other')),
  label      text not null check (length(label) <= 80),
  location   geography(Point, 4326) not null,
  ref_id     text,
  created_at timestamptz not null default now()
);
create index saved_locations_user_idx on saved_locations (user_id);

create table favourite_routes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id) on delete cascade,
  label       text not null check (length(label) <= 80),
  origin      geography(Point, 4326) not null,
  destination geography(Point, 4326) not null,
  arrive_by_local time,
  weekdays    smallint[] not null default '{1,2,3,4,5}',
  preferences jsonb not null default '{}',
  created_at  timestamptz not null default now()
);

create table journey_plans (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references users(id) on delete cascade,
  requested_at timestamptz not null default now(),
  depart_at    timestamptz,
  arrive_by    timestamptz,
  options      jsonb not null,
  data_mode    text not null check (data_mode in ('demo', 'live', 'mixed'))
);

create table journey_cost_breakdowns (
  plan_id        uuid not null references journey_plans(id) on delete cascade,
  option_id      text not null,
  items          jsonb not null,
  known_subtotal_cents bigint not null check (known_subtotal_cents >= 0),
  total_cents    bigint check (total_cents >= 0),
  certainty      text not null check (certainty in ('CONFIRMED', 'ESTIMATED', 'PROMOTIONAL', 'UNKNOWN')),
  primary key (plan_id, option_id)
);

create table notification_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  topic         text not null check (topic in ('train_delay', 'metro_delay', 'bus_delay', 'ferry_delay', 'cancellation', 'trackwork', 'road_closure', 'congestion', 'parking_available', 'parking_full', 'parking_shortage_predicted', 'fuel_price_drop', 'fuel_price_threshold', 'departure_time')),
  target_ref    text,
  threshold     numeric(10, 2),
  cooldown_minutes smallint not null default 30 check (cooldown_minutes between 0 and 1440),
  enabled       boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (user_id, topic, target_ref)
);

create table notification_history (
  id              bigint generated always as identity primary key,
  subscription_id uuid not null references notification_subscriptions(id) on delete cascade,
  dedupe_key      text not null,
  sent_at         timestamptz not null default now(),
  channel         text not null check (channel in ('push', 'email', 'in_app')),
  unique (subscription_id, dedupe_key)
);

create table satellite_imagery_metadata (
  id              bigint generated always as identity primary key,
  provider_id     text not null references providers(id),
  scene_id        text not null,
  captured_at     timestamptz not null,
  delivered_at    timestamptz,
  footprint       geography(Polygon, 4326) not null,
  resolution_m    numeric(6, 2) not null check (resolution_m > 0),
  cloud_cover_pct numeric(5, 2) check (cloud_cover_pct between 0 and 100),
  licence         text not null,
  cost_amount     numeric(12, 2),
  cost_currency   text,
  unique (provider_id, scene_id)
);
create index satellite_footprint_gix on satellite_imagery_metadata using gist (footprint);
