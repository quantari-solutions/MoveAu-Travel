# Credentials checklist

All keys go in the server's environment (`.env` locally, the host's secret store in production). Never put a key in the web app, the mobile app, a commit or a chat message. `.env` is ignored by Git. `/api/v1/providers` never returns key names or values.

To get them, paste the [API keys prompt](GET-API-KEYS-PROMPT.md) into Claude or another assistant that can browse with you. It walks through every sign-up below without the keys passing through the chat.

The Phase 1 keys are done. For what comes next (a database, then optional paid keys), use the [next keys prompt](NEXT-KEYS-PROMPT.md).

To test the keys before a server exists, add them as GitHub repository secrets (Settings > Secrets and variables > Actions) with the same names. The **Live feed check** workflow (`.github/workflows/live-feeds.yml`) then calls each provider through MoveAU's adapters and reports the results without printing the keys. The City of Melbourne sensors need no key and are checked on every run.

## Needed for Phase 1 live data

| Variable | Provider | How to get it | Cost | Status |
| --- | --- | --- | --- | --- |
| `TFNSW_API_KEY` | Transport for NSW Open Data | Register at opendata.transport.nsw.gov.au, create an application, create a key, subscribe to Car Park, Live Traffic hazards and GTFS-Realtime | Free (60,000 requests/day per key) | Key created by the owner. ☑ On the Render test server since 8 Dec 2026 ([details](../deployment/RENDER.md)); called live successfully. |
| `NSW_FUELCHECK_API_KEY`, `NSW_FUELCHECK_API_SECRET` | NSW FuelCheck via API.NSW | Register at api.nsw.gov.au, subscribe to the Fuel API (product 22) on the free plan | Free (2,500 calls/month) | Key and secret created by the owner. ☑ On the Render test server since 8 Dec 2026; called live successfully. |
| None | City of Melbourne parking sensors | Open data, no registration | Free | Dataset and CC BY 4.0 licence confirmed by the owner on 7 Dec 2026. ☑ Switched on on the Render test server since 8 Dec 2026. |

## Needed to run the service

| Variable | Purpose | Notes |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL 16 with PostGIS | Supabase or any managed Postgres with PostGIS. Without it, data is held in memory. ☑ On the Render test server from 8 Dec 2026: the owner's Supabase project, session pooler, with TLS checked ([details](../deployment/RENDER.md#database)). |
| `ADMIN_API_TOKEN` | Protects `/api/v1/admin/*` | At least 24 random characters. Required in production; admin endpoints return 503 when it is unset. |
| `CORS_ORIGINS` | Which web origins may call the API | Set to the real web address in production. |

## Optional: Claude for Ask MoveAU

| Variable | Provider | How to get it | Cost | Status |
| --- | --- | --- | --- | --- |
| `ANTHROPIC_API_KEY` | Anthropic (Claude) | Sign in to the Claude Console (platform.claude.com), add billing, create an API key | Per token; see [pricing](../financials/PRICING.md). Bounded by `AI_ASSISTANT_MONTHLY_REQUEST_LIMIT`. | ☐ Not needed: the built-in parser works without it |

It is used only when `ENABLE_AI_ASSISTANT=true`, `ENABLE_PAID_APIS=true` and `MONTHLY_API_BUDGET_AUD` is above 0.

## Later phases

| Variable(s) | Provider | Phase | Before you get it |
| --- | --- | --- | --- |
| `TOMTOM_API_KEY` | TomTom live-traffic routing and incidents | 3 (built 20 Dec 2026) | Set on Render. Free use approved (issue #8): no budget needed; monthly caps keep it inside the free allowances. Tiles are not used. |
| `MAPTILER_API_KEY` or a TomTom map style | Basemap tiles | 3 | Choose a provider; set `VITE_BASEMAP_STYLE_URL` to its style. A browser-visible key must be domain-restricted at the provider. |
| `VIC_TRANSPORT_API_KEY`, `WA_TRANSPORT_API_KEY`, `SA_TRANSPORT_API_KEY`, `ACT_TRANSPORT_API_KEY` | State transport data | 4 | Adapters not built yet |
| `VIC_FUEL_API_KEY`, `QLD_FUEL_API_KEY`, `SA_FUEL_API_KEY`, `NT_FUEL_API_KEY` | State fuel data | 4 | Adapters not built yet; confirm entitlement |
| `PARKOPEDIA_API_KEY`, `WILSON_PARKING_API_KEY`, `SECURE_PARKING_API_KEY`, `CARE_PARK_API_KEY` | Private car parks | 5 | Signed data agreement first (see the [commercial agreements checklist](../legal/COMMERCIAL-AGREEMENTS.md)) |
| `PLANET_API_KEY`, `SATELLITE_PROVIDER_API_KEY` | Satellite imagery | 6 | Quote and written approval per order |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Accounts | Later | Not used by Phase 1 code. The service role key must never leave the server. |

## Android signing

The existing Android app (Codex v0.1.0, package `dev.moveau.integration`) was signed with a key kept outside the repository, on the original Windows PC (`..\moveau-signing`). Every future Android release **must be signed with that same key**, or phones that installed 0.1.0 cannot upgrade. Back it up somewhere safe. See the [mobile plan](../mobile/MOBILE-PLAN.md).
