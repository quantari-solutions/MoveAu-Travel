# Implementation plan

The phases follow the MoveAU master development prompt. Each phase ends with working software, tests that were actually run, and an updated [implementation status](IMPLEMENTATION-STATUS.md).

## Phase 1: Foundation and NSW pilot (this branch)

**Done:**

- Monorepo, shared types, configuration validation.
- PostGIS schema.
- API with OpenAPI.
- Quota-aware worker.
- Cost engine and pricing register.
- Adapters for the TfNSW Car Park API, Live Traffic hazards, GTFS-Realtime vehicle positions, NSW FuelCheck and City of Melbourne sensors.
- Map-first web app in the Quantari theme.
- Demo mode.
- CI with PostGIS.

**Still to do to finish Phase 1:**

1. Get the TfNSW and FuelCheck keys (see the [credentials checklist](api-integrations/CREDENTIALS-CHECKLIST.md)).
2. Run `DATA_MODE=mixed` with each provider and confirm real fetches.
3. Fix any field mappings marked unverified (FuelCheck paths and fields, GTFS-Realtime feed paths).
4. Deploy to a host with a managed PostGIS database, HTTPS and an admin token.
5. Run a small pilot with Park&Ride commuters on the Metro North West line.

## Phase 2: NSW journeys

- TfNSW GTFS static timetables (daily download) and trip updates and alerts.
- TfNSW Trip Planner for real journeys, replacing the demo commute.
- Departures from real timetables plus delays.
- Accounts (Supabase Auth or similar). Saved places move from the browser to the account.
- Notifications for saved trips and Park&Ride (disruptions, car park nearly full).
- Parking predictions from collected live history.

## Phase 3: Commercial traffic and maps (needs a budget)

- Choose a basemap: self-hosted OpenStreetMap tiles, MapTiler or TomTom.
- TomTom traffic flow and incidents, merged with Live Traffic NSW.
- Routing and geocoding for driving journeys.
- All behind the paid-API switches and monthly budget.

## Phase 4: Other states

Transport, traffic and fuel adapters for VIC, QLD, WA, SA, TAS, ACT and NT, from the official sources in the [provider register](api-integrations/PROVIDERS.md).

## Phase 5: Private car parks (needs agreements)

Facility, price and occupancy feeds from private operators. This happens only after written agreements on data use, display, attribution and cost (see the [commercial agreements checklist](legal/COMMERCIAL-AGREEMENTS.md)).

## Phase 6: Satellite imagery (optional)

Imagery for car park mapping and planning only. It is never a source of live availability, and it is off by default.

## Mobile, in parallel from Phase 2

An Expo app sharing the TypeScript packages, signed with the existing Android key (see the [mobile plan](mobile/MOBILE-PLAN.md)).
