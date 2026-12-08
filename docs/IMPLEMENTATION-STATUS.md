# Implementation status

Last updated 8 December 2026, on branch `claude/zen-hopper-ijicfx`.

**Summary:** Phase 1 foundation plus a working demo. **Not production-ready.** Since 8 Dec 2026 a test server on Render's free plan ([details](deployment/RENDER.md)) calls the real providers: Transport for NSW car parks, traffic hazards and train and Metro positions, NSW FuelCheck prices, and the City of Melbourne parking sensors. The iPhone (SideStore) and Android test builds get their data from it. From 8 Dec 2026 it runs in **live mode**: nothing is demonstration data, and features without a connected provider (public transport trips and departures, food places, traffic flow) show nothing rather than samples. The phone app opens on a full-screen map that follows your location, with turn-by-turn directions, in-app updates and Send report ([details](mobile/NAVIGATION-AND-REPORTS.md)).

## Verified in this build

These were run, and passed, on 7 December 2026:

| Check | Result |
| --- | --- |
| `npm test` with `TEST_DATABASE_URL` set (PostGIS 3.4 on PostgreSQL 16) | 392 tests in 24 files passed on 8 Dec 2026 (locally against PostGIS on PostgreSQL 16), including the database contract, migration and row-level security tests, directions (13), reports and in-app updates (8), and navigation (8) |
| `npm run typecheck` (all packages, services and the web app) | No errors |
| `npm run lint` | No errors or warnings |
| `npm run build -w @moveau/web` | Builds |
| API against PostGIS (`npm run db:migrate`, then the API on that database) | Served every endpoint |
| Web app in Chromium (Playwright), at 390 px mobile and 1280 px desktop, dark and light | No console errors; screenshots checked by eye |
| Prototype build (`npm run build:prototype`) from a static host, in Chromium | Every screen works, no outside requests; the in-page API matches the server on 34 checks, trip briefings, errors and Ask MoveAU included |
| App layout in Chromium (Playwright) at 390 × 844 with touch, and at 1280 px | Home, Trips (plan a trip, arrive-by, swap), Ask MoveAU full screen with a trip briefing and "Open in Trips", a food preference said to Ask MoveAU and saved to the Profile, Map, light theme, the desktop side rail. No console errors and no outside requests; screenshots checked by eye. |
| iOS and Android projects (`cap add`, `cap sync`, icons and splash screens generated) | Generated and synced. **Not run on a phone or simulator.** Android compiles on GitHub: a test APK (`dev.moveau.integration.test`) is built and published on every push from 8 Dec 2026 ([Android test build](mobile/ANDROID-TEST.md)). |
| Shared version and in-app update files (GitHub Actions, 8 Dec 2026, commit fa58795) | Android and iPhone both built as **0.2.28** (build 28). The published `android-version.json` matched the downloaded APK's SHA-256 and size (18,352,896 bytes); the APK holds the update plugin, precise location, the test-only install permission and the server's address. The SideStore source lists 0.2.28, build 28. |
| Live mode on Render (8 Dec 2026) | The server started with "MoveAU API live mode (store: postgres)", removed 52,470 demonstration records left from mixed mode, and its worker runs only the real feeds. The next deploy removed 85 more, written by the old server while it shut down; from then on no server runs in mixed mode. |
| iOS build for SideStore (GitHub Actions, macOS 26, Xcode 26.6) | Compiled unsigned for iPhone (arm64) and published as 0.2.1 with a SideStore source. The downloaded .ipa matched the source's checksum, size, version, build number, bundle ID and permissions, and holds all eight native plugins. **Not yet installed on a phone.** |
| Map, directions and navigation in Chromium (Playwright) at iPhone 13 size with a stand-in GPS position, stand-in routes and place search (8 Dec 2026) | Full-screen map with the blue dot, layer chips, "Where to?", route preview with the route above the panel, the navigation banner and bottom bar, Nearby and Profile (App updates, Report a problem). Screenshots checked by eye. OpenFreeMap tiles could not be reached from the test machine, so the map fell back to MoveAU's own style, as designed. **Not run on a phone, and Valhalla and Photon not called for real.** |
| Ask MoveAU in Chromium (Playwright), 390 px and 1280 px, dark and light | Typed questions, example chips, "Show on map" (flies to the place and opens its details), Escape to close. Voice checked with a stand-in recogniser: the heard words are asked and the answer is passed to speech synthesis; a refused microphone shows a clear message. Not tried with a real microphone. |
| Live understanding and "Did you mean" in Chromium (Playwright), 320 px, stand-in recogniser and speech engine | While "from Kellyville to Paramatter tomorrow at 8" is said, the screen shows Trip, From Kellyville and To Paramatter (marked unsure). After the pause it asks, aloud and on screen, "Did you mean Parramatta?"; picking it answers the trip and reads a short spoken answer. "From rose hill to chatswood" is answered with Rouse Hill offered as "Did you mean". A typed unknown place offers the same choices, and "Ask as I said it" still asks. Profile lists the voices, best first, and previews one. No page errors, nothing scrolls sideways. |

## Status by area

| Area | Built | Tested | Live |
| --- | --- | --- | --- |
| Web app: home, live map, details panels, trips, saved, profile, operations views | Yes | Formatting unit tests; browser screenshots | Demo data only |
| API, `/api/v1` with OpenAPI at `/api/v1/openapi.json` | Yes | 26 HTTP tests | Demo data only |
| Ingestion worker with shared TfNSW budget and FuelCheck monthly cap | Yes | 8 tests, including failure, backoff and quarantine | Demo feed only |
| PostGIS schema (44 tables), migration runner with checksums and lock; row-level security on every table | Yes | Contract tests against both stores; a role other than the owner reads no rows | Local and CI databases; the owner's Supabase project from 8 Dec 2026 |
| Parking states, display rules and arrival prediction | Yes | Unit tests | n/a |
| Instant place search: the suburb list bundled in the app, matched on each keystroke in every place picker (map search, Directions, Trips, spoken destinations); server results merged after | Yes | Unit tests (matching, merging) | Suburbs only are instant; stations, streets and addresses still come from the server |
| Natural voice: `GET /voice/status`, `POST /voice/speak` (MP3 from Google Cloud Text-to-Speech or ElevenLabs), key-gated with the paid guard and a monthly character cap; the app plays it first and falls back to the phone's voice | Yes | 6 HTTP and unit tests with fakes | **Not switched on** on the test server: no voice key set, so phones still use their own voices. The price per character is not in the pricing register (count-only SKU) |
| Where the spaces are: TfNSW car park zones (levels/areas) kept with each reading, listed in the car park sheet; 3D view with the NSW Spatial Services aerial photo (CC BY 4.0) under the labels at zoom 19+, so the bays can be seen, plus map building heights | Yes | Adapter test (zone names and counts), 3D layer and aerial tests | Per level, never per bay: TfNSW counts zones only. Melbourne bay sensors are per bay but not drawn on the map yet. No satellite imagery. |
| Fuel cheapest-after-detour and savings | Yes | Unit tests | n/a |
| Traffic incidents, merging and congestion legend | Yes | Unit tests | n/a |
| Journey comparison and commute cost | Yes | Unit tests | n/a |
| Trip briefing, `POST /api/v1/trips/plan`: every mode with times and costs, delays on the way, fuel on the way, food, destination parking, depart or arrive by | Yes | 18 unit tests and 5 HTTP tests | Demo network and demo places only; driving uses distance estimates |
| Directions on the map: driving only (fastest/shortest, fuel cost + "tolls?", incidents, cameras, guidance); spoken requests for other ways open the Trips tab | Yes | 2 trips unit tests (options, trackwork), 6 ways unit tests, typecheck and build | Tolls unknown |
| Trips tab: a Next card (countdown, leave-by time, journey strip, platforms and times, status, labels), later journeys with why they might beat the next (earlier arrival, fewer changes, cheaper, less walking), legs as a timeline on tap, other ways (Park&Ride, Walk, Cycle) below, recent trips on the device | Yes | 7 board unit tests, 2 recent-trips tests, TfNSW parsing test for platforms and lateness, typecheck and build; not yet seen with live TfNSW data from this container | Platforms only when TfNSW names them; a service it does not track says "Real-time data unavailable"; no vehicle details (car count, run number) because the Trip Planner API does not give them |
| Trackwork: journeys with trackwork or replacement buses flagged, alternatives marked "Avoids trackwork", each with its fare | Yes | Unit test with a trackwork alert fixture | Depends on TfNSW publishing the alert on the journey |
| Food on the way (driving) and near the destination (other ways): 3 picks from OpenStreetMap by the Profile preferences, `POST /api/v1/trips/food`, spoken while driving 3 km ahead | Yes | 6 Overpass adapter tests, 7 HTTP tests, trips corridor tests | **Overpass not yet called for real** (blocked from the build container); verify on Render |
| Voice commands: microphone on the map and while navigating, quick phrases on the phone (navigate, mode, start/stop, repeat, status, switch/keep, food, fuel, mute), the rest through Ask MoveAU (rules, or Claude when enabled) | Yes | 4 parser tests, build and lint; not tried with a real microphone | Browser speech services; Claude needs the paid gate on Render |
| Trips screen: plan a trip (places, "My location", leave now, leave at, arrive by), Next card, later journeys and other ways | Yes | Browser checks (see above), board unit tests | Live TfNSW data where the key is set |
| Food preferences (diets, a first-choice cuisine picked from a list, other liked and avoided cuisines, budget), set in Profile or by telling Ask MoveAU. Suggestions put the first choice first, then the other liked cuisines in order | Yes | Parser, ranking and HTTP tests; browser check at 375 px (Indian as first choice, then Thai and Japanese: the trip's food suggestions list the Indian places first) | Kept on the device |
| iOS and Android apps (Capacitor 9): native speech, location, haptics, status bar, keyboard, splash, back button | iOS builds (SideStore); Android test APK builds | **Not run on a phone yet** | n/a |
| iOS test builds for SideStore, with updates through a SideStore source | Yes | 7 unit tests for the source; workflow run checked | Demo build only |
| Cost engine: pricing register, quota plans, projections | Yes | Unit tests | Generated CSV and JSON in `docs/financials` |
| Admin endpoints (usage, budget, runs, data quality, polling plan) | Yes | Tests, including token checks | Off unless `ADMIN_API_TOKEN` is set |
| Full-screen map: OpenFreeMap basemap with a fallback style, follows the phone's location about once a second while open (blue dot, accuracy circle, heading), follow and compass modes, layers for the area on screen | Yes | Browser checks (see above) | Live data; **not yet on a phone** |
| Directions and turn-by-turn navigation: place search, up to 3 driving routes or a walking or cycling route, live NSW incidents on each route, spoken turns, rerouting, incidents ahead, screen kept on | Yes | 13 HTTP tests, 8 navigation unit tests, browser checks | Valhalla and Photon public servers, **not yet called for real or tested on a phone**; route times are typical, not live traffic |
| Driving like a navigation app (8 Dec 2026): Fastest or Shortest routes, route cards labelled Fastest / Shortest / Fewest cameras, spoken and on-screen warnings before each fixed and red-light speed camera (TfNSW list, Vela's timing), mobile-camera roads, a better-route check every ~2 minutes that offers a route around a reported closure or one saving 90 s or more (driver chooses) | Yes | 10 camera tests, 17 navigation unit tests, 3 HTTP tests | **No live traffic speeds** (no free NSW source), so "faster" means the router's estimate from here plus live closures. **Police sightings cannot be offered** (Waze and Google terms). Not driven on the road yet |
| The opening (8 Dec 2026): Quantari Signature card as in TheatreSync, with a 3D road grid, route and embers; plays on a fresh start and after 30 min away; tap to skip; replay from Profile | Yes | 3 timeline tests; screenshots at 1.5, 3.4 and 5 s checked by eye in a phone-sized browser | Not yet seen on a phone |
| Place search everywhere (8 Dec 2026): "Schofields, NSW 2762" style, suburbs from the server's own 18,076-row table at once and nearest first, outside services waited for at most 2.5 s, 150 ms debounce, results cached in the app, position always sent (rounded) | Yes | 5 suburb tests, 2 HTTP tests | Postcodes come from a community table, not Australia Post |
| In-app updates: the server reads the newest builds from GitHub; Android downloads, checks and installs the APK; iPhone opens SideStore | Yes | HTTP tests, unit tests; the Android plugin compiled on GitHub in 0.2.28 | **Not yet tried on a phone** |
| Send report: the app's own record of errors and failed requests, sent by hand or by itself; filed as GitHub issues | Yes | 6 HTTP tests (no coordinates, escaping, once a day per version) | Reports go to the Render log; GitHub issues need `GITHUB_REPORTS_TOKEN` on Render |
| Ask MoveAU: built-in parser, answers from MoveAU data, `POST /api/v1/assistant/query` | Yes | 33 unit tests and 21 HTTP tests | Demo data only |
| Ask MoveAU: Claude understanding (optional, paid) | Yes | HTTP tests with a stand-in for Claude: gate, cap, fallback, metering | **Not yet called with a real key** |
| Ask MoveAU bar: typing, voice input (en-AU), spoken answers, "Show on map" | Yes | Browser checks (see above) | Uses the browser's speech services |
| Live understanding while speaking or typing; "Did you mean" choices for misheard places (by spelling and by sound, with Australian English's silent "r"); recogniser alternatives (up to 5) | Yes | Unit tests and browser checks | On the device, no network |
| Natural voice: the most natural installed voice is picked (Premium, then Enhanced, then the closest accent to Australian), or the one chosen in Profile; spoken answers are short and conversational | Yes | Unit tests and browser checks | **Not yet heard on a real phone.** The phone can only use voices that are installed; a Premium voice must be downloaded in the phone's Settings |

## Provider adapters

| Provider | Adapter | Evidence | Called live by this app? |
| --- | --- | --- | --- |
| Demo provider | Built | Contract-tested | n/a (synthetic) |
| TfNSW Car Park API | Built | Mapping tested against the sample in the TfNSW Car Park API document | **Yes**, from the test server since 8 Dec 2026: all 12 default Park&Ride car parks parsed, none rejected |
| TfNSW Live Traffic hazards | Built | Contract-tested against the GeoJSON shape | **Yes**, since 8 Dec 2026: 421 open hazards parsed, none rejected |
| TfNSW GTFS-Realtime vehicle positions | Built, every feed polled | Protobuf decoding tested; one failing feed leaves the others | **Trains and Metro yes** (8 Dec 2026: 300 vehicles, none rejected). Buses, ferries, light rail, NSW TrainLink and regional buses polled from 8 Dec 2026 (third round): feed paths are from the TfNSW catalogue and confirmed by the start-up log (`vehicle-fields`, counts per operator). Trip ID joins not yet checked |
| NSW FuelCheck (API.NSW) | Built | Field names confirmed by the live load | **Yes**, since 8 Dec 2026: the first load rejected every record (station codes come as numbers); after the fix, 9,659 prices parsed and 903 were for fuels MoveAU doesn't show (EV charging 902, B20 1) |
| City of Melbourne parking bay sensors | Built | A real response from 7 Dec 2026 parses correctly | **Yes**, since 8 Dec 2026: 100 CBD bays, about half shown as stale because their status had not changed in over 72 hours |

## Known limitations

- **The live data comes from a free test server.** It sleeps after 15 minutes without use and takes up to a minute to wake; while asleep it fetches nothing. From 8 Dec 2026 it keeps its data in the owner's Supabase project (free plan), so history and the counters that keep FuelCheck under its monthly limit survive restarts. Nothing deletes old parking history yet. See [the Render notes](deployment/RENDER.md).
- **Schematic map.**
  - The default map draws no basemap tiles: you see a dark grid with roads drawn from data.
  - This avoids third-party tile requests and costs.
  - Set `VITE_BASEMAP_STYLE_URL` to a MapLibre style (for example from MapTiler or TomTom) for a real basemap. That provider's terms and costs then apply.
- **Public transport trips: TfNSW Trip Planner in live mode, demo network in sample mode.** Since 8 Dec 2026 live mode plans public transport and Park&Ride with the TfNSW Trip Planner (real-time times, alerts, Adult, Child/Youth and Concession Opal fares, chosen in Profile) and asks the Valhalla router for driving, walking and cycling times. It is tested with fixtures and was checked against the live API on Render on 8 Dec 2026 (5 journeys with real-time legs; place finder and car park history answered too). **Fares:** TfNSW stopped returning fares to the public Trip Planner API on 16 October 2023 (the live answer's fare tickets list is empty). Since 8 Dec 2026 MoveAU works out the adult Opal fare itself from what TfNSW publishes: the fare values, peak times, transfers and caps, the airport station fee, and the official station-to-station track distances. When it can't be sure of a band or of peak, it shows a range. A leg Opal doesn't cover makes the fare unknown.

Tested with fixtures and checked live on Render on 8 Dec 2026: all 5 Central to Parramatta journeys were priced (2 exact, 3 ranges). TfNSW's distance spreadsheet needs an Open Data Hub login to download (the server got 403), so a copy (17 June 2026) is kept in `services/api/data/`. Train and Metro fares use its 2026 track distances; its fare values match MoveAU's. Also from transportnsw.info, read with TinyFish on 8 Dec 2026: the flat airport fees between Airport Link stations ($12.74 Green Square, $10.34 Mascot, $5.20 between the terminals), and the 6am morning peak at stations only Intercity trains serve (checked station by station). See `docs/api-integrations/OPAL-FARES.md`. Sample mode keeps the simplified demo network (M1 Metro, T1, T5, T9 with typical frequencies and demo fares). GTFS static timetables and the "stops and departures" screen are not connected.
- **Arrival estimates** need several readings for the same weekday and time. For TfNSW car parks the server now loads past weeks from TfNSW's car park history the first time an estimate is asked for (not yet checked against the live API); other car parks need a few weeks of MoveAU's own readings, recorded since 8 Dec 2026. The estimate always shows the live count beside it.
- **Driving times are estimates** from the distance and the time of day (with a weekday peak factor), not live traffic, because there is no routing engine. **Tolls are unknown** for the same reason, so a drive's total cost says "plus tolls (not known)".
- **Delays are listed, not predicted.** A trip shows the service alerts, road incidents and heavy traffic on its way, with what the source says. MoveAU does not add minutes for them; a closure or major disruption only changes which option it recommends.
- **Food places come from OpenStreetMap** (Overpass API) in live mode since 8 Dec 2026: no ratings or prices, and opening hours and diet tags only where mappers added them. Demo mode still uses synthetic places labelled DEMO. Not yet seen answering from Render at the time of writing (the public Overpass server could not be reached from the build container).
- **Departures are demo only.** In live mode `/transport/stops/:id/departures` returns "not connected yet".
- **Parking predictions** use the stored history for that car park. Until a live feed has run for some weeks, predictions use demo history and say so.
- **No user accounts.** Saved places and preferences live in the browser's local storage. The `users` tables exist, but nothing writes to them yet.
- **No notifications.** Tables exist; nothing sends notifications.
- **The phone apps have not been run on a phone yet.** iOS compiles on a GitHub-hosted Mac and is published for SideStore (see [SideStore](mobile/SIDESTORE.md)); Android builds on GitHub as a test APK that installs next to the 0.1.0 app (see [Android test build](mobile/ANDROID-TEST.md)); a signed release still needs the original key. The two community speech plugins are built for Capacitor 8 and need testing on real phones. See the [release guide](mobile/APP-STORE-RELEASE.md).
- **The Capacitor command-line tool needs Node.js 24**; the rest of the repository runs on 22.12 or later.
- **Private parking operators, TomTom and satellite imagery** are registered as planned only. They need commercial agreements or budgets first.
- **Dependency advisory.**
  - `npm audit` reports 3 moderate advisories, one root cause: `glob` (GHSA-c6wh-w8c3-cv3g).
  - The chain is `gtfs-realtime-bindings` → `protobufjs-cli` → `glob`.
  - `protobufjs-cli` is a code-generation tool. MoveAU never runs it, so the issue is not reachable at run time.
  - The suggested fix downgrades `gtfs-realtime-bindings` to 0.0.6, which breaks the decoder. Leave it and recheck when a new version ships.
- **Ask MoveAU understands six kinds of request**: trips from one place to another, parking (now or at a time), cheapest fuel, traffic, and food preferences ("I'm vegetarian and I love Thai"). It knows the Metro North West stations, nearby suburbs and a few city centres; other places get "I don't know where that is yet" rather than a guess. A geocoder would widen this.
- **Claude has not been called with a real key from this build** (none was available). The request follows the SDK's structured-output interface and is tested with a stand-in. Watch the first real requests in the admin usage view.
- **How natural the voice sounds depends on the voices installed.** MoveAU picks the best one, but an iPhone's small built-in voices still sound robotic. Downloading a Premium or Enhanced English voice in the phone's Settings (Profile explains how) makes the biggest difference. A cloud voice (such as Azure, Google or ElevenLabs neural voices) would sound more human everywhere, but it costs money per character, needs a server key and sends the answer text to that provider, so it is not built.
- **Voice depends on the browser** on the web; the phone apps use the phone's own speech services. Chrome, Edge and Safari support speech input; Firefox does not, and the bar then asks you to type. Some browsers send the audio to their vendor's speech service. iPhones may only read an answer aloud after a tap on the speaker button.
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
7. Build and test the iOS and Android apps on real phones, sign Android with the existing key, and submit the live build (see the [release guide](mobile/APP-STORE-RELEASE.md)).
8. Choose a places provider for food suggestions, replace TfNSW's Opal distance spreadsheet in `services/api/data/` when TfNSW publishes a new one, and confirm what the Sydney Trains route codes `RTTA` and `CTY` mean (Render log: `vehicle-fields`).
