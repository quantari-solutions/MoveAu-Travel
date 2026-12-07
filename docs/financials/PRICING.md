# Pricing register and cost projections

Prices are in `packages/cost-engine/src/register.ts`. Projections are generated from it and the usage profiles in `packages/cost-engine/src/projections.ts`:

```bash
npm run costs:project
```

That writes `api-cost-projections.csv` and `api-cost-projections.json` in this folder. CI fails if they are out of date.

**A price the vendor does not publish is stored as unknown, never as zero.** A projection that needs an unknown price lists it under "unknown" instead of adding a guess to the total.

## Prices

"Checked" is the date the price was read from the vendor's own page.

| Item | Vendor | Free allowance | Beyond the allowance | Checked |
| --- | --- | --- | --- | --- |
| Open Data APIs (all endpoints, one key) | Transport for NSW | 60,000 requests/day, 5/second | Not sold; over-limit returns 403. Higher limits by arrangement. | 7 Dec 2026 |
| Fuel API | API.NSW (FuelCheck) | 2,500 calls/month | Premium plan: contact API.NSW | 7 Dec 2026 |
| Map Display vector tiles | TomTom | 200,000/month | Not shown on the page | 7 Dec 2026 |
| Traffic flow and incident tiles | TomTom | 200,000/month | Not shown | 7 Dec 2026 |
| Traffic incident details | TomTom | 2,500/month | Not shown | 7 Dec 2026 |
| Traffic flow segment data | TomTom | 20,000/month | Not shown | 7 Dec 2026 |
| Routing | TomTom | 20,000/month | Not shown | 7 Dec 2026 |
| Geocoding | TomTom | 20,000/month | Not shown | 7 Dec 2026 |
| Search suggest (type-ahead) | TomTom | 10,000/month | Not shown | 7 Dec 2026 |
| Parking API | TomTom | None | Automotive customers only; contact sales | 7 Dec 2026 |
| Pro plan | Supabase | 100,000 auth MAU, 8 GB disk, 250 GB egress | US$25/month base; US$0.00325/MAU; US$0.125/GB disk; US$0.09/GB egress | 7 Dec 2026 |
| Starter plan | Expo (mobile builds and updates) | Free plan: 15 Android + 15 iOS builds/month | US$19/month plus usage; Production US$199/month | 7 Dec 2026 |
| Apple Developer Program | Apple | n/a | US$99/year | 4 Dec 2026, recheck at enrolment |
| Google Play registration | Google | n/a | US$25 once | 4 Dec 2026, recheck at registration |
| Parking bay sensors | City of Melbourne | Free, CC BY 4.0 | n/a | 4 Dec 2026 |
| Claude Opus 5.5 (Ask MoveAU, optional) | Anthropic | None | US$4 per million input tokens; US$20 per million output tokens | 7 Dec 2026 |
| Claude Sonnet 5.5 | Anthropic | None | US$2 input; US$10 output (per million tokens) | 7 Dec 2026 |
| Claude Haiku 5.5 | Anthropic | None | US$0.10 input; US$0.50 output (per million tokens, prompts up to 100,000 tokens) | 7 Dec 2026 |
| Private car park feeds (Wilson, Secure, Care Park, First, Parkopedia, EasyPark) | Each operator | None | Quote required | Not available |
| Satellite tasking | Planet and others | None | Quote per order | Not available |

## What Phase 1 costs to run

Phase 1, as built, uses only free government data:

| Item | Monthly cost |
| --- | --- |
| TfNSW, FuelCheck free tier, Melbourne sensors | $0 within quotas (the worker enforces them) |
| Basemap | $0 with the schematic map; a commercial basemap adds that provider's tile charges |
| Database | $0 locally; Supabase Pro US$25/month or similar for a hosted database |
| App hosting | Depends on the host. One small Node service runs the API, worker and web app. |
| Ask MoveAU | $0 with the built-in parser (the default). Claude is optional; see below. |

## Projections

The projections assume TomTom for maps, search and routing, and Supabase for accounts and the database. The usage profiles are **planning assumptions, not measurements**; replace them with pilot data.

| Profile | Sessions per user per month | Map tiles per session | Searches per session | Routes per session | Users who sign in |
| --- | --- | --- | --- | --- | --- |
| Light | 4 | 25 | 1 | 0.3 | 20% |
| Typical | 12 | 40 | 2 | 1 | 35% |
| Heavy | 40 | 60 | 3 | 2 | 50% |

Results (US dollars, per month, known prices only, without Claude):

| Monthly users | Light | Typical | Heavy |
| --- | --- | --- | --- |
| 100 | US$25 | US$25 | US$25 + TomTom tiles and search over the free tier (price unknown) |
| 1,000 | US$25 | US$25 + TomTom tiles and search (unknown) | US$25 + all TomTom lines (unknown) |
| 10,000 | US$25 + TomTom tiles and search (unknown) | US$25 + all TomTom lines (unknown) | US$55.24 + all TomTom lines (unknown) |
| 100,000 | US$25 + all TomTom lines (unknown) | US$86.92 + all TomTom lines (unknown) | US$529.81 + all TomTom lines (unknown) |
| 1,000,000 | US$468.17 + all TomTom lines (unknown) | US$1,658.75 + all TomTom lines (unknown) | US$6,575.96 + all TomTom lines (unknown) |

The full table, with the 50,000-user level and each line, is in `api-cost-projections.csv`.

### What this means

- **Map tiles are the first cost to arrive.** At about 1,000 typical users, map tiles pass TomTom's free 200,000 a month. TomTom does not publish its pay-as-you-grow rate, so get a written quote before launch.
- **Cheaper options for tiles:**
  - keep the schematic map;
  - self-host vector tiles from OpenStreetMap data, for hosting cost only;
  - or compare MapTiler and other tile providers.
- **Supabase stays small** until hundreds of thousands of users. Egress is the line to watch.
- **TfNSW and FuelCheck do not grow with users.** The worker polls them on a schedule, and the app serves users from its own database. Their cost stays $0 however many people use the app, as long as the quotas hold.

## Ask MoveAU with Claude (optional)

Claude is off by default, and Ask MoveAU then costs nothing. Switched on, each request is one short call: about 1,500 input tokens (mostly the fixed instructions) and, as a planning assumption, about 400 output tokens including Claude's brief thinking. Replace these with the token counts recorded in `api_usage` once it runs.

| Model | Cost per request (planning figure) | Worst case per request |
| --- | --- | --- |
| Claude Opus 5.5 (default) | about US$0.014 | about US$0.047 (output capped at 2,048 tokens) |
| Claude Sonnet 5.5 | about US$0.007 | about US$0.024 |
| Claude Haiku 5.5 | about US$0.00035 | about US$0.0012 |

**The monthly cap is the real limit.** `AI_ASSISTANT_MONTHLY_REQUEST_LIMIT` defaults to 1,000 requests, so Claude Opus 5.5 costs at most about US$14 a month at the planning figure and US$47 in the worst case. After the cap, the built-in parser answers for free.

Without a cap, with Opus 5.5 answering every request (requests per session: light 0.2, typical 0.5, heavy 1):

| Monthly users | Light | Typical | Heavy |
| --- | --- | --- | --- |
| 100 | US$1.12 | US$8.40 | US$56 |
| 1,000 | US$11.20 | US$84 | US$560 |
| 10,000 | US$112 | US$840 | US$5,600 |
| 100,000 | US$1,120 | US$8,400 | US$56,000 |

Claude Haiku 5.5 would cost about one fortieth of these figures (US$21 a month for 10,000 typical users). These lines are in `api-cost-projections.csv` as `anthropic-claude-opus-5-5-input` and `-output`.

## Currency

TomTom's page shows euros (confirm the billing currency in the contract); Supabase, Expo and Anthropic bill in US dollars. The cost engine converts to AUD only with a dated exchange rate you supply. Without one, AUD is shown as unknown rather than guessed. Record actual invoices in the `api_cost_ledger` table.
