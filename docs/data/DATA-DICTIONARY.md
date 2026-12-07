# Data dictionary and source-to-target mappings

The schema is in `database/migrations` (PostgreSQL 16 + PostGIS 3.4). Locations are `geography(Point, 4326)` (longitude, latitude), with GiST indexes. Times are `timestamptz` in UTC; the app shows them in the user's local time.

Every stored fact carries its source: provider, observed time, ingested time, whether it is synthetic, attribution and licence. The API passes these through, so each screen can say where a value came from and how old it is.

## Tables

### Foundation (`0001_foundation.sql`)

| Table | Holds | Key columns |
| --- | --- | --- |
| `providers` | Every data provider, built or planned | `id`, `kind`, `jurisdictions`, `paid`, `enable_flag`, `quota_limit`, `quota_period`, `verification` |
| `provider_capabilities` | What each provider supplies, per state | `provider_id`, `capability`, `jurisdiction`, `realtime` |
| `provider_health` | Last success and error per provider | `status`, `last_success_at`, `last_error_at`, `last_error` (sanitised; never the provider's raw body) |
| `ingestion_runs` | One row per worker poll | `provider_id`, `capability`, `ok`, `records_in`, `records_rejected`, `error`, `notes` |
| `api_usage` | Requests per provider, price line and day | `provider_id`, `sku`, `usage_date`, `requests` (billing units: requests, or tokens for token-priced lines such as `anthropic-claude-opus-5-5-input`), `failed` |
| `api_pricing` | Price lines from the pricing register | `sku`, `currency`, `tiers` (JSON; a null price means unknown), `source_url`, `verified_on` |
| `api_cost_ledger` | Estimates and real invoices | `kind` (ESTIMATE or INVOICE), `amount`, `currency`, `amount_aud`, `fx_rate`, `fx_as_of` |
| `data_quality_issues` | Rejected or suspicious records | `rule`, `detail`, `quarantined`, `resolved_at` |
| `feature_flags` | Switches by state | `key`, `enabled`, `jurisdictions` |
| `audit_logs` | Admin actions | `actor`, `action`, `target`, `detail` |

### Public transport (`0002_transport.sql`)

| Table | Holds | Notes |
| --- | --- | --- |
| `transport_routes`, `transport_stops`, `transport_trips`, `transport_stop_times` | GTFS static timetable | Stops have a location; trips have an optional shape |
| `transport_service_calendars`, `transport_service_calendar_dates` | Which days each service runs, plus exceptions | |
| `vehicle_positions` | Latest vehicle positions per provider | `position_source` (GPS or ESTIMATED) and `state` say how far to trust each position |
| `trip_updates` | Real-time delays and cancellations per stop | |
| `service_alerts` | Disruption notices | |

### Parking (`0003_parking.sql`)

| Table | Holds | Notes |
| --- | --- | --- |
| `parking_operators` | Who runs a car park | |
| `parking_facilities` | Car parks and Park&Ride sites | `category`, `total_spaces`, `linked_stop_id`, `eligibility`, `restrictions`, `operator_name` |
| `parking_spaces` | Individual bays (for example Melbourne sensors) | |
| `parking_restrictions` | Time limits and rules | |
| `parking_prices` | Prices by type | Missing means unknown. Free only when `confirmed_free` is true. |
| `parking_occupancy` | Latest reading per facility | `available`, `capacity`, `state`, `approximate`, `observed_at`. `available` null means unknown, never zero. |
| `parking_occupancy_history` | Every reading | Used for history charts and arrival predictions |
| `parking_predictions` | Stored predictions | Always marked as an estimate |

Parking `state` values:

- `CONFIRMED_AVAILABLE`: a fresh reading from an operator, government or sensor source shows at least one free space.
- `CONFIRMED_OCCUPIED`: a fresh reading shows no free spaces.
- `ESTIMATED_AVAILABLE`: no fresh reading; a labelled prediction expects spaces.
- `STALE`: the reading is older than the freshness limit (20 minutes for TfNSW). This is checked again on every read, not just when stored.
- `UNAVAILABLE`: the reading cannot be trusted (for example, it is timestamped in the future).
- `LOCATION_ONLY`: the car park is known but there is no availability data.

"Almost full" (under 10% free, as TfNSW recommends) is a display rule on top of these states, not a state of its own.

### Fuel and traffic (`0004_fuel_traffic.sql`)

| Table | Holds | Notes |
| --- | --- | --- |
| `fuel_types` | Fuel codes and names | U91, E10, P95, P98, E85, DL, PDL, LPG |
| `fuel_stations` | Stations | `brand`, `address`, `jurisdiction` |
| `fuel_prices` | Current and upcoming price per station and fuel | `cents_per_litre`, `reported_at`, `effective_from` (WA publishes tomorrow's prices) |
| `fuel_price_history` | Every price seen | |
| `traffic_incidents` | Incidents, roadworks and closures | `category`, `severity`, `is_closure`, `roads`, `direction`, `expected_clearance_at` (null when the source gives none), `sources` (JSON, so merged incidents keep every source), `ended` |
| `traffic_segments` | Road segments with a congestion level | `level` (FREE_FLOW, MODERATE, SLOW, HEAVY, SEVERE, UNKNOWN), `current_speed_kmh`, `free_flow_speed_kmh`, `geometry` LineString |
| `toll_rates`, `transport_fares` | Tolls and fares | Used by journey costs; unknown values stay unknown |

### Users and journeys (`0005_users_journeys.sql`)

Not written to by Phase 1 code. Saved places and preferences live in the browser until accounts exist.

| Table | Holds |
| --- | --- |
| `users`, `user_preferences` | Accounts and settings |
| `saved_locations`, `favourite_routes` | Saved places and trips |
| `journey_plans`, `journey_cost_breakdowns` | Planned journeys and their costs |
| `notification_subscriptions`, `notification_history` | Alerts a user asked for |
| `satellite_imagery_metadata` | Imagery orders (Phase 6; off by default) |

## Source-to-target mappings

### TfNSW Car Park API → `parking_facilities`, `parking_occupancy`

| Source field | Target | Rule |
| --- | --- | --- |
| `facility_id` | `id` = `tfnsw-carpark:<facility_id>` | Required; record rejected without it |
| `facility_name` | `name` | "Park&Ride - X" becomes "Park&Ride – X" |
| `location.latitude`, `location.longitude` | `location` | Must be inside Australia, or the record is rejected and logged as a data quality issue |
| `location.address`, `location.suburb` | `address` | Joined with a comma |
| `tsn` | `linked_stop_id` | Transport stop number |
| `spots` | `total_spaces`, `capacity` | Standard bays only; accessible, EV and motorcycle bays are not counted |
| `occupancy.total` | `occupied`; `available` = `spots` − `occupied` | Marked `approximate` because TfNSW counts are estimates; the app shows "~" |
| `MessageDate` | `observed_at` | Sydney local time, converted to UTC. In the repeated hour when clocks go back, the time is left unknown rather than guessed. |
| n/a | `prices` | Unknown. Park&Ride conditions are shown as text. |

### TfNSW Live Traffic hazards → `traffic_incidents`

| Source field | Target | Rule |
| --- | --- | --- |
| Feature `id` | `id` | Required |
| `geometry` (Point) | `location` | Must be inside Australia |
| `properties.headline`, else `displayName`, else the first road's `mainStreet` | `title` | Rejected without a title |
| `properties.roads[].impactedLanes[]` | `direction`, `is_closure` | A closure needs a lane extent of exactly "closed", `impactingNetwork` true, and not an initial report |
| `properties.created`, `lastUpdated` | `started_at`, `last_updated_at` | Epoch milliseconds |
| `properties.ended` | Skipped when true | Incidents missing from the next poll get `ended` = true |
| Feed type (incident, roadwork, fire, flood, major event) | `category` | |

### City of Melbourne sensors → `parking_spaces`, `parking_occupancy`

| Source field | Target | Rule |
| --- | --- | --- |
| `kerbsideid` | Bay id | Required |
| `location.lat`, `location.lon` | `location` | Must be inside Australia |
| `status_description` | Occupied or free | Presence only; no price or time limits in this feed |
| `status_timestamp` | `observed_at` | When the status last changed. Over 72 hours old is shown as out of date (likely a faulty sensor). |
| `lastupdated` | Ingest check | When the council last refreshed the row |

### NSW FuelCheck → `fuel_stations`, `fuel_prices` (paths and fields unverified)

| Source field | Target | Rule |
| --- | --- | --- |
| `stations[].code` (or `stationcode`) | `id` = `fuelcheck:<code>` | Required |
| `stations[].brand`, `name`, `address` | Same | |
| `stations[].location` | `location` | Must be inside Australia; NSW and TAS only |
| `prices[].fueltype` | `fuel_type` | Mapped to MoveAU fuel codes |
| `prices[].price` | `cents_per_litre` | |
| `prices[].lastupdated` | `reported_at` | "dd/MM/yyyy HH:mm:ss" in NSW local time |

### TfNSW GTFS-Realtime → `vehicle_positions` (feed paths unverified)

Decoded with `gtfs-realtime-bindings`. Vehicle id, trip id, route id, position, bearing, speed and timestamp are mapped. A vehicle without its own timestamp takes the feed header's time and its `state` is set to ESTIMATED. The map shows estimated positions faded.
