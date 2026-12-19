-- MoveAU 0001: extensions, providers, feature flags, operational tables.
-- Conventions:
--   * WGS84 geography(…, 4326) for every location, GiST-indexed.
--   * timestamptz (UTC) everywhere; provider-observed, provider-effective and
--     ingestion times are separate columns.
--   * Money as bigint AUD cents (>= 0) or numeric for c/L. No floats for money.
--   * NULL means unknown. Unknown is never stored as 0.

create extension if not exists postgis;
create extension if not exists pgcrypto;

create type jurisdiction as enum ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT');
create type data_state as enum ('LIVE', 'SCHEDULED', 'ESTIMATED', 'REPORTED', 'COMMUNITY_REPORTED', 'STALE', 'CANCELLED', 'UNKNOWN', 'UNAVAILABLE');
create type provider_kind as enum ('government', 'council', 'commercial', 'operator', 'demo');
create type provider_status as enum ('CONNECTED', 'DISABLED', 'MISSING_CREDENTIALS', 'NOT_IMPLEMENTED', 'ERROR', 'DEMO');
create type verification_level as enum ('VERIFIED_LIVE', 'CONTRACT_TESTED', 'UNVERIFIED');

-- One row per data provider (transport, parking, fuel, traffic, maps, imagery).
create table providers (
  id                 text primary key,
  name               text not null,
  kind               provider_kind not null,
  jurisdictions      jurisdiction[] not null default '{}',
  docs_url           text,
  pricing_url        text,
  licence            text,
  attribution        text,
  paid               boolean not null default false,
  enable_flag        text,
  credential_env_vars text[] not null default '{}',
  refresh_seconds    integer check (refresh_seconds is null or refresh_seconds > 0),
  quota_limit        integer check (quota_limit is null or quota_limit > 0),
  quota_period       text check (quota_period in ('second', 'day', 'month')),
  verification       verification_level not null default 'UNVERIFIED',
  notes              text not null default '',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table provider_capabilities (
  provider_id  text not null references providers(id) on delete cascade,
  capability   text not null,
  jurisdiction jurisdiction not null,
  realtime     boolean not null default false,
  primary key (provider_id, capability, jurisdiction)
);

create table provider_health (
  provider_id     text primary key references providers(id) on delete cascade,
  status          provider_status not null,
  last_success_at timestamptz,
  last_error_at   timestamptz,
  last_error      text,
  updated_at      timestamptz not null default now()
);

create table ingestion_runs (
  id             bigint generated always as identity primary key,
  provider_id    text not null references providers(id),
  capability     text not null,
  started_at     timestamptz not null,
  finished_at    timestamptz,
  ok             boolean,
  records_in     integer not null default 0 check (records_in >= 0),
  records_rejected integer not null default 0 check (records_rejected >= 0),
  error          text,
  notes          text[] not null default '{}'
);
create index ingestion_runs_provider_started_idx on ingestion_runs (provider_id, started_at desc);

create table api_usage (
  provider_id  text not null references providers(id),
  sku          text not null,
  usage_date   date not null,
  requests     integer not null default 0 check (requests >= 0),
  failed       integer not null default 0 check (failed >= 0),
  primary key (provider_id, sku, usage_date)
);

create table api_pricing (
  sku              text primary key,
  provider_id      text references providers(id),
  vendor           text not null,
  billing_unit     text not null,
  currency         text not null check (currency in ('AUD', 'USD', 'EUR')),
  period           text not null check (period in ('day', 'month', 'year', 'once')),
  base_fee         numeric(14, 4) not null default 0 check (base_fee >= 0),
  per_units        integer not null check (per_units > 0),
  tiers            jsonb not null default '[]',
  quotation_required boolean not null default false,
  source_url       text not null,
  verified_on      date,
  notes            text not null default ''
);

-- Recorded or estimated spend. Estimates and invoices are kept apart.
create table api_cost_ledger (
  id            bigint generated always as identity primary key,
  sku           text not null references api_pricing(sku),
  period_start  date not null,
  period_end    date not null check (period_end >= period_start),
  kind          text not null check (kind in ('ESTIMATE', 'INVOICE')),
  amount        numeric(14, 2) not null check (amount >= 0),
  currency      text not null check (currency in ('AUD', 'USD', 'EUR')),
  amount_aud    numeric(14, 2) check (amount_aud >= 0),
  fx_rate       numeric(12, 6),
  fx_as_of      date,
  gst_included  boolean,
  note          text,
  created_at    timestamptz not null default now()
);

create table data_quality_issues (
  id           bigint generated always as identity primary key,
  provider_id  text references providers(id),
  entity       text not null,
  entity_id    text,
  rule         text not null,
  detail       text,
  quarantined  boolean not null default false,
  detected_at  timestamptz not null default now(),
  resolved_at  timestamptz
);
create index data_quality_open_idx on data_quality_issues (detected_at desc) where resolved_at is null;

create table feature_flags (
  key          text primary key,
  enabled      boolean not null default false,
  jurisdictions jurisdiction[] not null default '{}',
  description  text not null,
  updated_at   timestamptz not null default now()
);

create table audit_logs (
  id          bigint generated always as identity primary key,
  actor       text not null,
  action      text not null,
  target      text,
  detail      jsonb not null default '{}',
  occurred_at timestamptz not null default now()
);
create index audit_logs_occurred_idx on audit_logs (occurred_at desc);
