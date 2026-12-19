# Architecture decisions

Short records of the main choices, why they were made, and what would change them. Newest last.

## ADR-001: Rebuild as a typed monorepo on a fresh branch

- **Decision:** Rebuild MoveAU in `quantari-solutions/MoveAu-Travel` as an npm workspaces monorepo:
  - `apps/` for user interfaces;
  - `services/` for the API and worker;
  - `packages/` for domain logic and adapters.
  Logic from the Codex v0.1 branch (`moveau/implementation`) is reused where it fits.
- **Why:**
  - The master prompt asks for a map-first super app with live parking, traffic and fuel, on PostGIS behind a server-side API.
  - The v0.1 code was a conversation-first trip planner with no server or database.
  - Shared packages let the web app, API, worker and a future mobile app use the same rules.
- **Consequence:** The v0.1 Android APK and its signing key stay valid and must be kept (ADR-010).

## ADR-002: TypeScript everywhere, Node 22

- **Decision:** TypeScript in strict mode for all code. Node.js 22.12 or later. Packages export their source directly, with no build step between packages.
- **Why:** One language from database to screen. Strict types catch the "unknown versus zero" mistakes the product rules forbid.

## ADR-003: PostgreSQL with PostGIS, behind a store interface

- **Decision:** PostgreSQL 16 with PostGIS 3.4 for storage.
  - Geography columns with GiST indexes; plain SQL migrations with checksums.
  - Code talks to a `DataStore` interface.
  - A memory store implements the same interface for demos and tests.
  - Both stores pass the same contract tests.
- **Why:** Nearby-parking and bounding-box queries need spatial indexes. The memory store lets anyone run the demo without a database.
- **Would change if:** Supabase is chosen for hosting. It is still Postgres with PostGIS, so the store stays the same.

## ADR-004: Fastify API with JSON-schema validation and OpenAPI

- **Decision:**
  - Fastify 5 under `/api/v1`, with request schemas, an OpenAPI 3.1 document, rate limiting (300 a minute per client), security headers and CORS limited to configured origins.
  - Every response is an envelope: `{ data, meta: { mode, containsSyntheticData, generatedAt, notices } }`.
- **Why:** Validation at the edge. A generated contract for future clients. The envelope lets every screen know whether it is showing demo data.

## ADR-005: Provider adapters with one shared shape

- **Decision:** Each data source is an adapter that:
  - returns shared types, each with source details (provider, observed and ingested times, synthetic flag, attribution, licence);
  - reports its own configuration status;
  - never throws raw provider bodies to callers.
- **Why:** The master prompt requires replaceable providers and honest provenance. Swapping a provider touches one adapter.

## ADR-006: A separate, quota-aware ingestion worker

- **Decision:** A worker polls providers on a schedule and writes to the store. The API reads only from the store.
  - Quotas are planned up front. All TfNSW feeds share one daily budget, because TfNSW applies one quota per key.
  - Every request is metered.
  - Failures back off, and the last good data is kept.
  - Rejected records are logged as data quality issues.
- **Why:** Users never trigger provider calls, so cost and quota do not grow with users. The worker can run inside the API process for a simple deployment (`RUN_WORKER_IN_API`) or on its own. **Since 14 Dec 2026 polling pauses while nobody uses the app** (`WORKER_IDLE_AFTER_SECONDS`, default 300): each feed is polled only while the app has asked for its kind of data (parking, fuel, traffic, transport) in the last five minutes, and the first request after a pause fetches it at once. The free Render plan allows 5 GB of network traffic a month; from 8 to 14 Dec 2026 the server used 6.6 GB, of which 6.45 GB was its own round-the-clock downloads from Transport for NSW (vehicle positions every 10 to 30 seconds) and only 0.16 GB was the app's own traffic, so Render suspended it. Requests still never set the polling rate: that stays the planned interval whatever the number of users.

## ADR-007: Demo mode by default, never mixed silently

- **Decision:** `DATA_MODE` is `demo` (default), `live` or `mixed`.
  - Demo data is synthetic and always labelled.
  - In `mixed` mode each item keeps its own label.
  - Live mode never falls back to demo data.
- **Why:** The product must never present made-up data as real.

## ADR-008: Unknown is a value

- **Decision:** Prices, availability, clearance times and costs use `null` for unknown.
  - Totals that include an unknown are unknown.
  - "Free" needs explicit confirmation from the source.
  - Unpublished vendor prices are `null` in the pricing register.
- **Why:** The master prompt forbids treating unknown as zero.

## ADR-009: React + Vite + MapLibre for the web, schematic map by default

- **Decision:**
  - React 19, Vite and MapLibre GL JS, in the Quantari Solutions theme: black and gold, Inter, dark by default with a light variant.
  - The default map style draws no third-party tiles.
  - A real basemap is one setting (`VITE_BASEMAP_STYLE_URL`).
  - Map symbols carry text and pattern as well as colour.
- **Why:**
  - MapLibre is open source with no per-load fee.
  - The schematic style costs nothing and leaks nothing to tile providers until a basemap is chosen and paid for.
  - Text and patterns keep the map readable for colour-blind users.

## ADR-010: Keep the existing Android identity and signing key

- **Decision:** The mobile app, when rebuilt, keeps:
  - the Android package `dev.moveau.integration`;
  - the signing key used for the Codex v0.1.0 APK.
- **Why:** Android only installs an update over an existing app when the package name and signing key match. Changing either strands existing installs.

## ADR-012: Ask MoveAU is a fixed workflow, and Claude only reads the words

- **Decision:** Ask MoveAU runs two steps.
  1. **Understand:** turn the request into a structured query (what, where, when, fuel type, priority). The free built-in parser does this by default; Claude can do it instead, with structured output so the result always fits the schema.
  2. **Answer:** look up MoveAU's own endpoints (parking, predictions, fuel, the demo commute, traffic), pick the best option by fixed rules, and write the answer and the spoken version.
- **Why:**
  - Every number in an answer comes from an API response, so the assistant cannot make up a count, a price or a time.
  - It is cheap and quick: one short Claude call at most, with no tools and no agent loop.
  - It works with Claude switched off, so the paid service stays optional.
- **Default model:** Claude Opus 5.5, the most capable. `AI_ASSISTANT_MODEL` switches to Sonnet 5.5 or Haiku 5.5 at lower cost; that choice is the operator's.
- **Voice** uses the browser's speech recognition and speech synthesis in a browser, and the phone's own speech services in the iOS and Android apps, in Australian English. MoveAU's server never receives audio.

## ADR-011: Paid services need three switches

- **Decision:** A paid integration runs only when all three are set: `ENABLE_PAID_APIS=true`, a non-zero `MONTHLY_API_BUDGET_AUD`, and its own `ENABLE_…` flag.
  - `/api/v1/admin/budget` reports spend against the budget, with warnings at 50, 75, 90 and 100% and a month-end forecast.
  - The cost engine's gate (`decidePaidRequest`) pauses non-essential paid calls above 90% and stops all of them at 100%. The app then serves cached data labelled as old, or says the feature is unavailable.
  - Claude for Ask MoveAU is the first paid service. It needs `ENABLE_AI_ASSISTANT` as its own flag, and it pauses with other non-essential paid calls above 90% of the budget. Claude bills in US dollars, which the budget cannot add up without a dated exchange rate, so its own spend is bounded by `AI_ASSISTANT_MONTHLY_REQUEST_LIMIT`.
- **Why:** The master prompt requires paid services to be off by default and costs to be controlled.

## ADR-013: A trip is a briefing, built from MoveAU's own data

- **Decision:** `POST /api/v1/trips/plan` (package `@moveau/trips`) answers "from A to B" with a briefing:
  - every way to go (drive, public transport, Park&Ride, walk, cycle), each with leave and arrive times, a cost and the reason when it doesn't suit;
  - service alerts on the lines it uses and road incidents and heavy traffic along the road corridor;
  - the cheapest fuel on the way after the detour;
  - something to eat that fits the traveller's food preferences: on the way when driving, near the destination by public transport;
  - the closest car park near the destination with spaces counted, and the cheapest by known day prices.
  - The recommendation is the quickest everyday option, stepping past one with a closure or major disruption when another is close.
- **Why:**
  - One request gives the whole picture the traveller asked for, on screen and in Ask MoveAU.
  - Every figure comes from a provider record or a stated estimate. A delay is listed with what the source says, never with a made-up number of minutes; tolls stay unknown until a routing engine is connected.
- **Limits, stated in every briefing:** public transport uses a simplified demo network until the TfNSW Trip Planner is connected; drive times come from distance and time of day, not live traffic; food needs a places provider in live mode.
- **Food preferences** live on the phone. They are sent with a trip request to filter suggestions and are not stored or logged. A diet is a hard filter: a place that doesn't say it caters for a diet is left out.

## ADR-014: The phone apps are the web app in Capacitor

- **Decision:** The iOS and Android apps wrap `apps/web` with Capacitor 9 (`apps/web/ios`, `apps/web/android`). Native plugins handle speech, location, haptics, the status bar, the keyboard, the splash screen and the Android back button. The interface is laid out as an app: a fixed top bar with Ask MoveAU, large screen titles, grouped lists, a bottom tab bar (a side rail on tablets), and safe areas for the notch and home indicator.
- **Why:**
  - One code base for web, iOS and Android, so every screen, rule and DEMO label stays the same everywhere.
  - The earlier plan, an Expo app in `apps/mobile`, would have meant rebuilding every screen.
  - MapLibre GL JS already runs in the phone's web view; MapLibre Native can replace it later if the map needs to be faster.
- **Identity:** the app keeps `dev.moveau.integration` (ADR-010).
- **Trade-offs:**
  - The app's look comes from CSS rather than native controls, so it needs testing on real phones.
  - Apple can reject apps that feel like a website (Guideline 4.2); native speech, location, haptics and the app layout address this, and the store build must show live data.
  - The two community speech plugins are built for Capacitor 8.
- See the [App Store and Google Play release guide](../mobile/APP-STORE-RELEASE.md).
