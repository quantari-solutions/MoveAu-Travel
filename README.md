# MoveAU

MoveAU is an Australian travel app from Quantari Solutions for iPhone, Android and the web. It puts public transport, Park&Ride and car park availability, live traffic and fuel prices into one app, styled in the Quantari black-and-gold theme.

**Status: Phase 1 foundation with a working demo. It is not ready for production.**

- The app runs end to end on demonstration data, and every demo value is labelled.
- Live adapters are built for Transport for NSW, NSW FuelCheck and City of Melbourne parking sensors. They are tested against recorded or documented responses. None has been switched on with a real key yet.
- **Plan a trip** from one place to another and MoveAU briefs you on it: every way to go with times and costs, track, Metro and road incidents on the way, the cheapest fuel on the way, something to eat that suits your diet, and the closest and cheapest parking near where you're going.
- **Ask MoveAU** sits at the top of every screen. Type or tap the microphone and say what you need, for example "From Kellyville to Parramatta" or "Where can I park at Tallawong at 8am tomorrow?". It answers with the best option from MoveAU's own data and can read the answer aloud.
- **iOS and Android apps** are generated with Capacitor from the same code. They have not been built on a phone yet: see the [release guide](docs/mobile/APP-STORE-RELEASE.md).
- See [implementation status](docs/IMPLEMENTATION-STATUS.md) for details.

## What works today

| Area | Status |
| --- | --- |
| App screens (home, map, trips, saved, profile), laid out as a phone app | Working on demo data, in dark and light Quantari themes. |
| Trip briefing (every way to go, delays, fuel, food, parking) | Working on a simplified demo network and demo places. Live public transport needs the TfNSW Trip Planner; live food needs a places provider. |
| Ask MoveAU (type or speak a request, get the best option) | Working on demo data with the free built-in parser: trips, parking, fuel, traffic and food preferences. While you speak or type, the screen shows what it has picked up (from, to, when, how). When a place isn't one it knows but sounds like one ("Paramatter"), it asks which you meant before answering. Answers are read aloud in short sentences, in the most natural voice the phone has. Claude can do the understanding step instead; it is off by default. |
| API (`/api/v1`, OpenAPI 3.1) | Working. Every response says whether it holds demo data. |
| Ingestion worker | Working. Polls each provider within its quota and records every request. |
| Database | PostgreSQL 16 + PostGIS 3.4 schema with 44 tables. Migrations are tested. Without a database, data is held in memory. |
| Parking, fuel, traffic, journey and cost logic | Built and unit-tested. |
| Live providers | Built but switched off. They need keys (see the [credentials checklist](docs/api-integrations/CREDENTIALS-CHECKLIST.md), and the [prompt for getting them](docs/api-integrations/GET-API-KEYS-PROMPT.md)). |
| iOS and Android apps | Projects generated in `apps/web/ios` and `apps/web/android` (Capacitor 9), with native speech, location and back-button handling. **Not built or run on a phone yet** (see the [release guide](docs/mobile/APP-STORE-RELEASE.md)). |

## Run it

You need Node.js 22.12 or later.

```bash
npm ci
```

```bash
npm run build -w @moveau/web
```

```bash
npm run dev:api
```

Open http://127.0.0.1:8787.

- The API serves the web app and runs the worker in the same process.
- With no database and no keys it starts in demo mode, holds data in memory and labels everything **DEMO**.

To get hot reload while you change the web app, also run `npm run dev:web` and open http://127.0.0.1:5173. It forwards `/api` to port 8787.

### Shareable prototype (no server)

```bash
npm run build:prototype -w @moveau/web
```

This writes `apps/web/dist-prototype/`, a static copy of the app that runs the real API code inside the page on demonstration data. Open it from any static host to show the app without running a server. A test sends the same requests to it and to the Fastify server and checks that the answers match. Admin tools are not included.

### Phone apps (iOS and Android)

The phone apps are the same app wrapped by Capacitor. The Capacitor tool needs Node.js 24.

```bash
VITE_API_BASE=https://api.example.com/api/v1 npm run cap:sync -w @moveau/web
```

Then open `apps/web/ios` in Xcode on a Mac (`npm run cap:ios -w @moveau/web`) or `apps/web/android` in Android Studio (`npm run cap:android -w @moveau/web`). Without `VITE_API_BASE`, the app is the demo and runs the API inside itself on demonstration data. Signing, store accounts, privacy answers and review risks are in the [App Store and Google Play release guide](docs/mobile/APP-STORE-RELEASE.md).

**iPhone with SideStore:** every push that changes the app builds a new iOS test build on a GitHub-hosted Mac and publishes it to a SideStore source, so SideStore can install MoveAU and update it. See [MoveAU on an iPhone with SideStore](docs/mobile/SIDESTORE.md).

### Switch on Claude for Ask MoveAU (optional, paid)

Ask MoveAU works without any AI service: a built-in parser understands requests about trips, parking, fuel, traffic and food preferences. Claude understands looser wording and misheard speech better. It only turns the words into a structured request; MoveAU still writes the answer from its own data.

1. Create an API key in the Claude Console and put it in `.env` on the server as `ANTHROPIC_API_KEY`.
2. Set `ENABLE_AI_ASSISTANT=true`, `ENABLE_PAID_APIS=true` and a `MONTHLY_API_BUDGET_AUD` above 0.
3. Optionally change `AI_ASSISTANT_MONTHLY_REQUEST_LIMIT` (default 1,000 requests a month) and `AI_ASSISTANT_MODEL` (default `claude-opus-5-5`; `claude-haiku-5-5` costs about 40 times less per request).
4. Restart. Answers then say "Understood by Claude". Requests and tokens appear in **Profile → Providers and costs → Admin**.

If Claude fails, is over the cap, or the budget is paused, the built-in parser answers and the app says so. See [pricing](docs/financials/PRICING.md) for costs.

### With PostgreSQL and PostGIS

```bash
cp .env.example .env
```

```bash
docker compose -f infrastructure/docker/docker-compose.yml up -d db
```

In `.env`, set `DATABASE_URL=postgresql://moveau:moveau-local-only@127.0.0.1:5432/moveau`. That password is for the local container only. Then:

```bash
npm run db:migrate
```

```bash
npm run dev:api
```

The whole stack (database and app) also runs in Docker:

```bash
docker compose -f infrastructure/docker/docker-compose.yml up --build
```

### Switch on a live provider

1. Get the key (see [providers and onboarding](docs/api-integrations/PROVIDERS.md)).
2. Put it in `.env` on the server only, never in the web or mobile app.
3. Set `DATA_MODE`:
   - `mixed` shows live and demo data, each labelled;
   - `live` shows live data only.
4. Set the provider's `ENABLE_…` flag to `true`.
5. Restart. **Profile → Providers and costs** shows the provider as live only after a real fetch has succeeded.

## Checks

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run lint
```

```bash
npm run check:devices
```

- The database tests run when `TEST_DATABASE_URL` points at a PostGIS database. Each run uses its own throwaway schema.
- CI runs every check against PostGIS.
- `check:devices` is the device sweep: it opens the app as every iPhone size from the SE to the 15 Pro Max (portrait and landscape), the iPad Mini and iPad Pro (both ways), and a desktop Chrome and Safari window, visits every tab, and fails when a screen scrolls sideways, throws an error, or pushes the tab bar, the search bar or the map buttons off the screen. It needs the demo API on port 8787 and the app on port 5173 (`npm run dev -w @moveau/web` or a build served with `npm run preview -w @moveau/web`); screenshots land in `apps/web/device-shots`. CI runs it on every push and pull request, with Safari checked in real WebKit (`npx playwright install --with-deps chromium webkit`); where WebKit is not installed it says so and checks the Safari sizes in Chromium instead.

## Repository layout

```
apps/web                    React + Vite + MapLibre app (Quantari theme), for the web and the phone apps
apps/web/ios, apps/web/android  Capacitor projects for the App Store and Google Play
services/api                Fastify API, /api/v1, OpenAPI, admin endpoints
services/ingestion-worker   Quota-aware polling of each provider
packages/shared-types       Shared types and enums
packages/configuration      Environment parsing and validation (Zod)
packages/provider-adapters  Demo, TfNSW, FuelCheck and Melbourne adapters
packages/transport          GTFS-Realtime decoding, departures
packages/parking            Availability states, display rules, predictions
packages/traffic            Incidents, congestion levels and legend
packages/fuel               Fuel prices and cheapest-after-detour savings
packages/journey-planner    Journey comparison and ranking, demo network routing, drive/walk/cycle estimates
packages/trips              Trip briefing: every mode, delays, fuel and food on the way, parking at the end
packages/cost-engine        Pricing register, quota planning, cost projections
packages/assistant          Ask MoveAU: understands requests, answers from MoveAU data
packages/database           Migrations, Postgres and memory stores, seed data
database/migrations         SQL schema (PostGIS)
infrastructure/docker       Dockerfile and Compose file
docs/                       Plans, registers, data dictionary, checklists
```

## Rules the code follows

- Live data, parking availability and prices are never made up. Anything unknown is shown as unknown, never as zero or free.
- Demo data is always labelled as demo, both in the API and on screen.
- Paid services are off by default. Each one needs `ENABLE_PAID_APIS`, a budget and its own flag.
- Keys stay on the server. The web and phone apps never see them.
- Food preferences, saved places and settings stay on the device.
- Each provider sits behind an adapter, so it can be swapped without touching the app.

## Documents

- [Implementation status and known limitations](docs/IMPLEMENTATION-STATUS.md)
- [Implementation plan](docs/IMPLEMENTATION-PLAN.md)
- [Architecture decisions](docs/architecture/DECISIONS.md)
- [Providers: feasibility, coverage and onboarding](docs/api-integrations/PROVIDERS.md)
- [Credentials checklist](docs/api-integrations/CREDENTIALS-CHECKLIST.md)
- [Pricing register and cost projections](docs/financials/PRICING.md)
- [Data dictionary and source-to-target mappings](docs/data/DATA-DICTIONARY.md)
- [Commercial agreements checklist](docs/legal/COMMERCIAL-AGREEMENTS.md)
- [Security and privacy (draft)](docs/security/SECURITY-AND-PRIVACY.md)
- [Mobile plan](docs/mobile/MOBILE-PLAN.md)
- [App Store and Google Play release guide](docs/mobile/APP-STORE-RELEASE.md)
- [MoveAU on an iPhone with SideStore](docs/mobile/SIDESTORE.md)

Contact: Quantari Solutions, 0413 799 594.
