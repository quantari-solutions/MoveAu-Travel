# Implementation status

Last updated 7 December 2026, on branch `claude/zen-hopper-ijicfx`.

**Summary:** Phase 1 foundation plus a working demo. **Not production-ready.** Every screen works on demonstration data, and that data is labelled DEMO wherever it appears. No live provider has been called from the app server yet, because this build environment had no provider keys and its network blocked the provider hosts.

## Verified in this build

These were run, and passed, on 7 December 2026:

| Check | Result |
| --- | --- |
| `npm test` with `TEST_DATABASE_URL` set (PostGIS 3.4 on PostgreSQL 16) | 295 tests in 15 files passed, including the database contract and migration tests |
| `npm run typecheck` (all packages, services and the web app) | No errors |
| `npm run lint` | No errors or warnings |
| `npm run build -w @moveau/web` | Builds |
| API against PostGIS (`npm run db:migrate`, then the API on that database) | Served every endpoint |
| Web app in Chromium (Playwright), at 390 px mobile and 1280 px desktop, dark and light | No console errors; screenshots checked by eye |
| Prototype build (`npm run build:prototype`) from a static host, in Chromium | Every screen works, no outside requests; the in-page API matches the server on 26 requests, errors and Ask MoveAU included |
| Ask MoveAU in Chromium (Playwright), 390 px and 1280 px, dark and light | Typed questions, example chips, "Show on map" (flies to the place and opens its details), Escape to close. Voice checked with a stand-in recogniser: the heard words are asked and the answer is passed to speech synthesis; a refused microphone shows a clear message. Not tried with a real microphone. |

## Status by area

| Area | Built | Tested | Live |
| --- | --- | --- | --- |
| Web app: home, live map, details panels, trips, saved, profile, operations views | Yes | Formatting unit tests; browser screenshots | Demo data only |
| API, `/api/v1` with OpenAPI at `/api/v1/openapi.json` | Yes | 26 HTTP tests | Demo data only |
| Ingestion worker with shared TfNSW budget and FuelCheck monthly cap | Yes | 8 tests, including failure, backoff and quarantine | Demo feed only |
| PostGIS schema (44 tables), migration runner with checksums and lock | Yes | Contract tests against both stores | Local and CI databases |
| Parking states, display rules and arrival prediction | Yes | Unit tests | n/a |
| Fuel cheapest-after-detour and savings | Yes | Unit tests | n/a |
| Traffic incidents, merging and congestion legend | Yes | Unit tests | n/a |
| Journey comparison and commute cost | Yes | Unit tests | n/a |
| Cost engine: pricing register, quota plans, projections | Yes | Unit tests | Generated CSV and JSON in `docs/financials` |
| Admin endpoints (usage, budget, runs, data quality, polling plan) | Yes | Tests, including token checks | Off unless `ADMIN_API_TOKEN` is set |
| Ask MoveAU: built-in parser, answers from MoveAU data, `POST /api/v1/assistant/query` | Yes | 28 unit tests and 19 HTTP tests | Demo data only |
| Ask MoveAU: Claude understanding (optional, paid) | Yes | HTTP tests with a stand-in for Claude: gate, cap, fallback, metering | **Not yet called with a real key** |
| Ask MoveAU bar: typing, voice input (en-AU), spoken answers, "Show on map" | Yes | Browser checks (see above) | Uses the browser's speech services |

## Provider adapters

| Provider | Adapter | Evidence | Called live by this app? |
| --- | --- | --- | --- |
| Demo provider | Built | Contract-tested | n/a (synthetic) |
| TfNSW Car Park API | Built | Mapping tested against the sample in the TfNSW Car Park API document | **No.** Needs `TFNSW_API_KEY`. |
| TfNSW Live Traffic hazards | Built | Contract-tested against the GeoJSON shape | **No.** Needs `TFNSW_API_KEY`. |
| TfNSW GTFS-Realtime vehicle positions | Built | Protobuf decoding tested; feed paths **unverified** | **No.** Needs `TFNSW_API_KEY`. |
| NSW FuelCheck (API.NSW) | Built | Field names and paths **unverified** against the Postman collection | **No.** Needs a key and secret. |
| City of Melbourne parking bay sensors | Built | A real response from 7 Dec 2026 parses correctly | **No.** The build network blocked the host. |

## Known limitations

- **No live data yet.** See above. The first live run for each provider should be watched in **Profile → Providers and costs** and `/api/v1/admin/ingestion-runs`.
- **Schematic map.**
  - The default map draws no basemap tiles: you see a dark grid with roads drawn from data.
  - This avoids third-party tile requests and costs.
  - Set `VITE_BASEMAP_STYLE_URL` to a MapLibre style (for example from MapTiler or TomTom) for a real basemap. That provider's terms and costs then apply.
- **Trip planning is a fixed demo commute.** The TfNSW Trip Planner, GTFS static timetables and trip updates are not connected. Live mode says so instead of showing timetables.
- **Departures are demo only.** In live mode `/transport/stops/:id/departures` returns "not connected yet".
- **Parking predictions** use the stored history for that car park. Until a live feed has run for some weeks, predictions use demo history and say so.
- **No user accounts.** Saved places and preferences live in the browser's local storage. The `users` tables exist, but nothing writes to them yet.
- **No notifications.** Tables exist; nothing sends notifications.
- **No mobile app in this branch.** See the [mobile plan](mobile/MOBILE-PLAN.md).
- **Private parking operators, TomTom and satellite imagery** are registered as planned only. They need commercial agreements or budgets first.
- **Dependency advisory.**
  - `npm audit` reports 3 moderate advisories, one root cause: `glob` (GHSA-c6wh-w8c3-cv3g).
  - The chain is `gtfs-realtime-bindings` → `protobufjs-cli` → `glob`.
  - `protobufjs-cli` is a code-generation tool. MoveAU never runs it, so the issue is not reachable at run time.
  - The suggested fix downgrades `gtfs-realtime-bindings` to 0.0.6, which breaks the decoder. Leave it and recheck when a new version ships.
- **Ask MoveAU understands four kinds of request**: parking (now or at a time), cheapest fuel, the demo commute and traffic. It knows the Metro North West stations, nearby suburbs and a few city centres; other places get "I don't know where that is yet" rather than a guess. A geocoder would widen this.
- **Claude has not been called with a real key from this build** (none was available). The request follows the SDK's structured-output interface and is tested with a stand-in. Watch the first real requests in the admin usage view.
- **Voice depends on the browser.** Chrome, Edge and Safari support speech input; Firefox does not, and the bar then asks you to type. Some browsers send the audio to their vendor's speech service. iPhones may only read an answer aloud after a tap on the speaker button.
- **The shared prototype link** runs inside a sandboxed frame that may block the microphone and location. Typing works there; voice needs the app opened from a normal web address.
- **Browsers without WebGL2** cannot draw the map. Live Map then says so and the rest of the app keeps working.
- **Web bundle size.** The main JavaScript bundle is about 384 kB gzipped, mostly MapLibre. Code-splitting the map would speed up the first load on phones.
- **In-memory mode** keeps data only while the process runs. Use PostgreSQL for anything beyond a demo.

## Before production

1. Get keys and switch on each provider in `mixed` mode. Confirm the first real fetches, and fix any field mappings marked unverified.
2. Confirm each provider's licence and attribution terms (see the [commercial agreements checklist](legal/COMMERCIAL-AGREEMENTS.md)).
3. Choose and pay for a basemap, or accept the schematic view.
4. Host PostgreSQL with backups (Supabase Pro or similar), and set `ADMIN_API_TOKEN`, `CORS_ORIGINS` and HTTPS.
5. Add accounts, privacy notice and data deletion before collecting any personal data (see [security and privacy](security/SECURITY-AND-PRIVACY.md)).
6. Load-test the API and the worker against the quotas.
7. Build the mobile app, signed with the existing Android key (see the [mobile plan](mobile/MOBILE-PLAN.md)).
