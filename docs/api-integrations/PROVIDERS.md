# Providers: feasibility, coverage and onboarding

The source of truth is the code:

- `packages/provider-adapters/src/registry.ts` lists the providers;
- `packages/cost-engine/src/register.ts` holds the prices.

The app shows the same information under **Profile → Providers and costs** and at `/api/v1/providers` and `/api/v1/providers/coverage`.

## How to read the status

| Status | Meaning |
| --- | --- |
| Live | A real fetch succeeded within the last 30 minutes. Only the worker can set this. |
| Configured | Key and flag are set, but there has been no successful fetch yet. |
| Demo | Only synthetic data. |
| Built, not enabled | Adapter exists, but its flag or key is missing. |
| Planned | Researched; no adapter yet. |

Verification levels for an adapter:

- **Verified live**: a real response from the provider was parsed correctly.
- **Contract-tested**: tested against the provider's documented sample or shape.
- **Unverified**: built from documentation that still needs checking against the real feed.

## Built adapters

| Provider | Data | States | Cost | Quota | Verification | Key |
| --- | --- | --- | --- | --- | --- | --- |
| Google Places (Text Search) | The default place search in the search bar (every business, shop and landmark in Australia, nearest first, from 3 letters; its results come first, Transport for NSW and OpenStreetMap fill in) and restaurant search by name on the Saved tab, with Google's id to save by. No ratings, prices or offers are shown | All | Paid; 5,000 Text Search Pro calls a month free, then US$32 per 1,000 (Google's price list, read 10 December 2026) | `GOOGLE_PLACES_MONTHLY_SEARCHES` a month (default 4,000), each name cached a day; OpenStreetMap answers when it is off, over its cap or down | Unit-tested with fakes; not yet called live | `GOOGLE_MAPS_API_KEY` (Places API (New) enabled), `ENABLE_GOOGLE_PLACES` (on by default) + paid guard |
| Google Routes (computeRoutes) | Driving, walking and cycling directions and step-by-step turns (added 13 Dec 2026), and the road times in trip planning. Up to 3 driving routes, fastest first or shortest first, taking or avoiding toll roads; with tolls allowed, Google's TOLLS computation prices each route for a car with an Australian toll tag (`travelAdvisory.tollInfo.estimatedPrice`), shown as an estimate (added 14 Dec 2026). Driving times are on Google's live traffic and known closures for leaving now (14 Dec 2026, `ENABLE_GOOGLE_TRAFFIC`, the Advanced tier); NSW incidents stay live from Transport for NSW, and a Google route through a reported closure is dropped for one that keeps clear. The route sheet says "Route: Powered by Google" | All | Paid; Google's price list could not be read from this machine on 13 Dec 2026, so the free allowance and price are **unverified**: check the Routes API (Essentials) line in Google Cloud before raising the cap | `GOOGLE_ROUTES_MONTHLY_REQUESTS` a month (default 9,000), each answer cached; the free OpenStreetMap router (Valhalla) answers when Google is off, over its cap or refuses | Unit-tested with fakes; not yet called live. Speed limits still come from the OpenStreetMap router only | `GOOGLE_MAPS_API_KEY` (Routes API enabled), `ENABLE_GOOGLE_ROUTES` (on by default), `ENABLE_GOOGLE_TOLLS` (on by default; toll pricing is Google's dearer Advanced tier, price **unverified**) + paid guard |
| Natural voice: Google Cloud Text-to-Speech or ElevenLabs | Reads Ask MoveAU answers and voice-command replies in a human-sounding neural voice (default `en-AU-Chirp3-HD-Aoede`) | All | Paid; Google has a free monthly allowance, check its pricing page | `SPOKEN_VOICE_MONTHLY_CHARACTERS` characters a month (default 300,000), each sentence cached on the server | Unit-tested with fakes; not yet called live | `GOOGLE_TTS_API_KEY` or `ELEVENLABS_API_KEY`, `ENABLE_SPOKEN_VOICE` + paid guard |
| NSW Spatial Services aerial imagery (SIX Maps) | The aerial photo under the car park view, loaded by the phone as map tiles; not live imagery | NSW | Free, CC BY 4.0 | Public tile service; the app loads tiles only while the view is open | Not yet checked against the live service (the development container cannot reach it) | None |
| TfNSW Car Park API | Park&Ride occupancy (counts are estimates), and per-zone counts (levels or areas) where the car park has more than one zone; never single bays | NSW | Free | 60,000 requests/day and 5/second per key, **shared by all TfNSW APIs** | Contract-tested | `TFNSW_API_KEY` |
| TfNSW Live Traffic hazards | Incidents, roadworks, closures, floods, fires, major events | NSW | Free | Shared TfNSW quota | Contract-tested | `TFNSW_API_KEY` |
| TfNSW GTFS-Realtime vehicle positions | Every vehicle-position feed in the TfNSW catalogue: Sydney Trains and Metro (every 15 s); buses, Sydney Ferries, Manly Fast Ferry and the four light rail networks (every 30 s); NSW TrainLink and 13 regional bus feeds (every 3 min) | NSW | Free | Shared TfNSW quota (about 32,000 requests a day for all of them) | Trains and Metro verified live 8 Dec 2026; the others' feed paths are checked by the server's start-up log (`vehicle-fields` lists each operator) | `TFNSW_API_KEY` |
| NSW FuelCheck (API.NSW) | Fuel prices by station | NSW, TAS | Free tier | 2,500 calls/month | Unverified (paths and fields) | `NSW_FUELCHECK_API_KEY`, `NSW_FUELCHECK_API_SECRET` |
| City of Melbourne parking bay sensors | On-street bay occupied or free | VIC (Melbourne CBD) | Free, CC BY 4.0 | No published limit; kept to one query every 5 minutes | Verified live (recorded response) | None |
| OpenStreetMap accessible bays (Overpass API) | Where accessible (disabled) parking bays are: car parks tagged `capacity:disabled` and bays tagged `parking_space=disabled`, with the number mapped. **Never a live count**: no connected feed counts accessible bays (TfNSW counts standard bays only) | All | Free, ODbL (credit shown) | Public Overpass fair use; one query per square kilometre and radius step, cached six hours, the next server tried when one fails | Unit-tested with fakes; not yet called live from the server | None (`ENABLE_ACCESSIBLE_PARKING`, on by default; `OVERPASS_URL`) |

### How the quotas are respected

- **TfNSW.** One key quota covers every TfNSW API.
  - The worker plans all TfNSW feeds against one daily budget. The default is 48,000 requests, which leaves 20% spare under the 60,000 quota.
  - Each poll counts every request it makes. The car park feed makes one request per facility.
  - The 5-per-second limit answers a burst with HTTP 429 and no Retry-After. The car park feed spaces its calls 120 ms apart, asks a rate-limited car park again after 1.5 s (twice), keeps the car parks it has already read, and waits 20 s before the next poll rather than five minutes. Before 31 Dec 2026 one 429 threw the whole poll away for five minutes, which showed the Park&Ride pins as out of date ("P ?") right after the server woke up.
  - If the plan does not fit, polling is stretched or a feed is dropped. The plan is never allowed to exceed the cap.
  - The plan is at `/api/v1/admin/polling-plan`.
- **FuelCheck.** With 2,500 calls a month, the worker loads all prices once a day and then asks only for new prices about every 30 minutes (about 1,500 calls a month). It stops at the local monthly cap (`NSW_FUELCHECK_MONTHLY_REQUEST_LIMIT`, default 2,400).
- **Metering.** Every request is metered per provider, price line and day in the `api_usage` table, and shown at `/api/v1/admin/api-usage`.

## AI understanding for Ask MoveAU (optional)

| Provider | Use | Cost | Limit | Verification | Key |
| --- | --- | --- | --- | --- | --- |
| Anthropic Claude (Messages API, structured output) | Turns the words of a request into a structured query. It never writes the answer. | Paid per token (see [pricing](../financials/PRICING.md)) | `AI_ASSISTANT_MONTHLY_REQUEST_LIMIT`, default 1,000 a month | Tested with a stand-in; **not yet called with a real key** | `ANTHROPIC_API_KEY` |

Off by default. Without it the built-in parser answers, at no cost.

## Places for food suggestions

Trip briefings suggest something to eat on the way (driving) or near the destination (other ways). In demo mode they use synthetic places labelled DEMO. **In live mode the provider is OpenStreetMap through the Overpass API** (`ENABLE_FOOD_PLACES`, on by default; `OVERPASS_URL`, default the public `overpass-api.de`): restaurants, cafés, fast food, pubs, bars, food courts and ice cream within about 500 m of the route or 900 m of the destination, cached for an hour per square kilometre, one request per trip. OpenStreetMap has no ratings or price levels, so none are shown; diets come from `diet:*` tags and are a hard filter. The public server has fair-use limits (the server sends a MoveAU user agent and backs off on errors); many users mean hosting a copy or choosing a paid provider below. Attribution "© OpenStreetMap contributors" is returned with every answer and shown in the app. Logs carry counts only, never place names or positions.

A provider has to give, for places along a route: name, location, cuisine, opening hours, price level, and ideally whether it caters for vegetarian, vegan, halal, kosher and gluten-free diets. Diets are a hard filter: a place that doesn't say is left out, so dietary data decides how useful suggestions are.

| Candidate | Diet information | Cost | Notes |
| --- | --- | --- | --- |
| OpenStreetMap (Overpass API, or an own copy of the data) | `diet:*` tags where mappers added them; coverage varies by suburb | Free data (ODbL, attribution required). Public Overpass servers have fair-use limits, so production use means hosting a copy. | Cheapest; patchy hours and diet tags. |
| Google Places API (New) | Some fields, such as `servesVegetarianFood`; no halal or kosher field known | Paid per request; check the current price list | Best coverage of hours and price levels. Google's terms limit storing and mixing its data. |
| Foursquare Places API | Category and attribute data | Paid; check the current price list and any free tier | |
| TomTom Search API | Categories and opening hours | Paid beyond a free tier; check the current price list | Could share a contract with TomTom traffic and routing (Phase 3). |

A paid provider is a cost decision for Quantari Solutions. Whichever is chosen becomes a provider adapter like the Overpass one and is metered in the pricing register; nothing paid is called until it is chosen, budgeted and switched on.

## Coverage by state today

Demo data covers Sydney only. "Built" means an adapter exists but is switched off.

| State | Transport | Parking | Traffic | Fuel |
| --- | --- | --- | --- | --- |
| NSW | Built (vehicles); timetables planned | Built (TfNSW Park&Ride) | Built (hazards) | Built (FuelCheck) |
| VIC | Planned | Built (Melbourne CBD sensors) | Planned | Planned (Servo Saver) |
| QLD | Planned | Planned | Planned (QLDTraffic) | Planned |
| WA | Planned | Planned | Planned | Planned (FuelWatch) |
| SA | Planned | Planned | Planned | Planned |
| TAS | Planned | Planned | Planned | Built (FuelCheck v2 covers TAS) |
| ACT | Planned | Planned | Planned | None identified |
| NT | Planned | Planned | Planned | Planned (MyFuel NT) |

## Planned providers

| Provider | Data | Phase | Notes |
| --- | --- | --- | --- |
| TfNSW Trip Planner and Stop Finder | Journeys, place search | 2 | Same key and quota as the other TfNSW APIs. **Connected in code on 8 Dec 2026** (`services/api/src/tfnsw.ts`): live public transport and Park&Ride trips with real-time times, alerts and adult Opal fares, and place search as you type (suburbs, stations, stops, streets). Tested against fixtures shaped like TfNSW's documented answers, **not yet against the live API**. The key's Open Data Hub application must include the Trip Planner APIs; without it the Trips screen says the key isn't subscribed. The server logs `trip-planner` events (counts only, no places or times). |
| TfNSW NSW Speed Cameras (Open Data Hub, CC BY 4.0) | Fixed and red-light speed camera positions, mobile camera roads | 1 | **Connected on 8 Dec 2026** (`services/api/src/cameras.ts`). Downloads without a login; copies kept in `services/api/data/cameras` and refreshed weekly. Routes carry the cameras within 45 m and the mobile-camera roads they follow; the app warns the driver. No camera direction in the data. NSW only. |
| Australian Postcodes table (matthewproctor.com, community data) | Every suburb with postcode and position | 1 | **Connected on 8 Dec 2026** (`services/api/src/suburbs.ts`), copy in `services/api/data/suburbs`. Suburb search answers at once and TfNSW places get postcodes. |
| TfNSW Opal Fares (Open Data Hub) and transportnsw.info fare pages | Adult, Child/Youth and Concession Opal fares for planned trips | 1 | The Trip Planner API stopped returning fares on 16 Oct 2023, so MoveAU applies TfNSW's published fares, peak times, transfers, caps and airport fee (`services/api/src/opal-fares.ts`). Train and Metro distances come from TfNSW's station-to-station track distance spreadsheet (CC BY 4.0). It needs an Open Data Hub login to download (the server got 403 on 8 Dec 2026), so a copy (17 June 2026) is kept in `services/api/data/`; stations not in it use the planned route's length. Ranges when unsure, unknown when a leg isn't on Opal. See `OPAL-FARES.md`. |
| TfNSW Car Park history | Past occupancy for arrival estimates | 1 | `/v1/carpark/history`, same key. Read when an arrival estimate has too few readings: the same weekday on up to four past weeks, kept in the database. Not yet checked against the live API; the server logs `carpark-history` events. |
| TfNSW GTFS static | Timetables | 2 | Large ZIP. Download daily, not per request. |
| TfNSW trip updates and alerts | Delays, cancellations, alerts | 2 | Decoder and timetable join built and tested; feed paths to confirm. |
| Transport Victoria open data | Timetables, real-time, disruptions | 4 | Key and licence terms identified. |
| Translink Queensland | GTFS and GTFS-Realtime | 4 | |
| QLDTraffic | Incidents (GeoJSON) | 4 | |
| Transperth | Timetables | 4 | PTA terms apply. |
| Adelaide Metro | Timetables, vehicle positions | 4 | |
| Tasmania GTFS | Timetables | 4 | Static only. |
| Transport Canberra | Timetables, vehicle positions | 4 | |
| NT bus data | Timetables | 4 | Static ZIPs passed parser checks in v0.1. |
| Victoria Servo Saver | Fuel prices | 4 | Key required. |
| Queensland fuel reporting | Fuel prices | 4 | Confirm subscriber entitlement. |
| WA FuelWatch | Fuel prices | 4 | Tomorrow's prices from 06:00 AWST; logic built and tested. |
| SA fuel pricing scheme | Fuel prices | 4 | |
| MyFuel NT | Fuel prices | 4 | Confirm a licensed bulk feed. |
| TomTom | Routing on live traffic (drivers, after Google), slow stretches on routes, incidents for every state | 3 (built 20 Dec 2026) | Free use approved (issue #8). Capped per month inside the free allowances (routing 18,000 of 20,000; incidents 2,200 of 2,500), spread over the days. Tiles, geocoding and search are not used. TomTom's Parking API is for automotive customers only. |
| Private car park operators (Wilson, Secure, Care Park, First, Parkopedia, EasyPark) | Facilities, prices, occupancy | 5 | No public APIs confirmed. Each needs a written agreement. |
| Satellite imagery (Planet and others) | Imagery | 6 | Off by default; quoted per order. Cannot see underground car parks, so it is not a source of live availability. |

## Onboarding a provider

### Transport for NSW Open Data

1. Register at https://opendata.transport.nsw.gov.au and create an application.
2. Create an API key. The free Bronze plan gives 60,000 requests a day and 5 a second, shared by every TfNSW API on that key.
3. Subscribe the application to the Car Park API, Live Traffic hazards and the GTFS-Realtime feeds you need.
4. On the server, set `TFNSW_API_KEY`, then `ENABLE_TFNSW_CARPARK`, `ENABLE_TFNSW_HAZARDS` or `ENABLE_TFNSW_VEHICLE_POSITIONS` to `true`, and `DATA_MODE=mixed`.
5. Watch the first runs at `/api/v1/admin/ingestion-runs`. For vehicle positions, confirm the feed paths in `packages/provider-adapters/src/tfnsw-vehicles.ts` against the developer portal.
6. Show "Data: Transport for NSW" wherever the data appears. The app already does this.

### NSW FuelCheck (API.NSW)

1. Register at https://api.nsw.gov.au and subscribe to the Fuel API (product 22) on the free plan.
2. Copy the API key and secret. The app exchanges them for an OAuth token on the server; the token lasts about 12 hours.
3. Download the Postman collection from the product page. Check the paths and field names against `packages/provider-adapters/src/nsw-fuelcheck.ts` and fix any differences.
4. On the server, set `NSW_FUELCHECK_API_KEY`, `NSW_FUELCHECK_API_SECRET` and `ENABLE_NSW_FUELCHECK=true`.
5. Check monthly usage at `/api/v1/admin/budget`. The free tier is 2,500 calls a month.

### City of Melbourne parking sensors

1. No key is needed. The data is CC BY 4.0 (licence confirmed on 7 Dec 2026). No attribution wording is set by the council, so the app shows "Data: City of Melbourne (CC BY 4.0)" with the licence link https://creativecommons.org/licenses/by/4.0/ wherever it appears.
2. Set `ENABLE_MELBOURNE_PARKING_SENSORS=true`.
3. Sensor readings that have not changed for over 72 hours are shown as out of date. Some bays in the 7 Dec 2026 sample had not changed for months.
4. The council's own caveats, shown on each bay: sensors do not operate on public holidays, and a bay blocked by works can show as free. Updates travel over network relays that can drop out, so every reading's `lastupdated` time is checked; readings more than 15 minutes old are shown as out of date.
5. Two related datasets can be joined later: On-street Parking Bays (by `marker_id`) and On-street Car Park Bay Restrictions (by `bay_id`), which would add time limits and rules. Yearly history files (2017 onwards) are published separately, also CC BY.

### Adding a new provider

1. Write an adapter in `packages/provider-adapters/src` that returns the shared types and sets `synthetic: false`, plus attribution and licence on every record.
2. Add a descriptor with quota, verification level, docs and pricing links.
3. Add its price lines to the pricing register (`unitPrice: null` when a price is not published, so cost shows as unknown).
4. Add polling settings in `services/ingestion-worker/src/worker.ts`.
5. Add contract tests with a recorded or documented response.
