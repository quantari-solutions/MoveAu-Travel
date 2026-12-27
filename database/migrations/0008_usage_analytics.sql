-- Anonymous, aggregate usage counts, for the owner's usage dashboard (which
-- areas MoveAU is used in, to understand the user base). Privacy by design:
-- there is no account and no device identifier, and this table never holds an
-- IP address or a precise location. It keeps only a count per day, coarse area
-- (an Australian state/territory and a suburb or region name), platform and app
-- version. The app adds to a count only when the traveller has turned on
-- "Share anonymous usage" (off by default). The dashboard suppresses any area
-- with only a few counts, so no single person can be singled out.
create table if not exists usage_pings (
  usage_date date not null,
  state text not null default '',
  region text not null default '',
  platform text not null default '',
  app_version text not null default '',
  count integer not null default 0,
  primary key (usage_date, state, region, platform, app_version)
);
