# Architecture, data and privacy

## Running components

The browser and Expo client use deterministic intent and journey models. The web client sends bounded requests to the Node server. The native client runs fixtures on-device and can opt into live lookups through the server when built with a private HTTPS pilot origin. Both use `answer()` to select routes and build a result from typed providers. Source metadata travels with prices, trips, parking and hazard observations. Upstream provider fetches run on the server, behind explicit configuration.

```mermaid
flowchart LR
  W[Browser planner] --> A[Local API]
  N[Expo client] -->|Live mode via private HTTPS| A
  A --> J[Shared journey engine]
  N -->|Offline fixtures| J
  J --> P[Preferences and time constraints]
  J --> F[Offline fixtures]
  J --> L[Server-only provider adapters]
  L --> M[Melbourne bay sensors]
  L --> T[TfNSW incidents]
  L --> O[Authenticated operator intake]
```

The local resolver recognises sample places and the eight jurisdiction capitals. A user-entered precise address requires an authorised geocoder or an imported stop index. Sydney routes, price data, platform, traffic, fares and schedules in fixture mode are deliberately synthetic. Journey preferences constrain available routes. Timing distinguishes scheduled and estimated transit and includes access, transfer and egress. The road assembler checks eligible driving paths before ranking fuel stops. The comparison reports unpriced components and retains earlier feasible transit options. Transit currently searches a bounded static timetable with up to one supplied transfer and a limited service-day horizon.

## Logical data model

```mermaid
erDiagram
  SOURCE ||--o{ OBSERVATION : publishes
  PLACE ||--o{ FACILITY : locates
  FACILITY ||--o{ OBSERVATION : reports
  FACILITY ||--o{ FUEL_PRICE : posts
  SOURCE ||--o{ FUEL_PRICE : supplies
  SERVICE ||--o{ TIMETABLE_TRIP : schedules
  TIMETABLE_TRIP ||--|{ STOP_VISIT : contains
  STOP ||--o{ STOP_VISIT : identifies
  TIMETABLE_TRIP ||--o{ TRIP_UPDATE : revises
  SOURCE ||--o{ TRIP_UPDATE : supplies
  PREFERENCE_SET ||--o{ SAVED_TRIP : informs
```

- `Place` carries a provider-scoped identifier, WGS84 longitude/latitude and IANA timezone. Timezone is selected from the actual place model, with eight jurisdiction defaults for the pilot.
- `Source` carries kind, coverage, last observation, publication when available, retrieval time and expiry. `FuelPrice` carries fuel code, unit and effective window. An unavailable number is `null`.
- Static transit uses service calendars and exceptions, a static `tripId`, `routeId`, ordered stop visits and agency timezone. Realtime adds the service date, timestamp and per-visit changes. Source and trip identifiers must share the same dataset namespace in a multi-provider deployment.
- Facility observations store an operator-scoped ID, coordinates and ingest time. The pilot validates and retains the latest report in memory. Derived statistics need stored lineage and appropriately licensed history.
- The preference set and explicitly saved route live on the user’s device. A saved trip is a limited replay template. It carries origins, destinations and selected trip controls without a raw transcript or a GPS fix.

For a persistent pilot, introduce PostgreSQL/PostGIS only after reviewing the actual v0.3 schema and provider terms. Use `geography(Point, 4326)` with GiST indexing for places/facilities, optional line geometry for roads and shapes, and a uniqueness constraint on provider/ID/effective time for observations. Key transit updates by provider, service date, route, trip and stop sequence. Store intended retention by source and keep retractable records. Store any payment or partner pricing outside the public configuration.

## Security and privacy controls exercised

- The server checks same-origin loopback requests, caps bodies at 32 KiB, rejects unknown scenario values, validates preferences and rate-limits local mutations and planning calls. Responses use a restrictive content policy and no-store. Browser content is rendered as text.
- TfNSW uses a fixed HTTPS host and server-side credentials, a timeout, bounded response parsing, a quota counter, stale marking and backoff. The Melbourne query uses a fixed public search centre and does any further user-location filtering locally. The adapter never forwards user prompt text or exact device coordinates to the council.
- The local operator endpoint authenticates a configured bearer token with a constant-time comparison. It accepts strictly bounded facility reports with a fresh timestamp, protects ordering and idempotency, and returns no credential or raw request for logging. One local process retains at most 100 facilities. This in-memory control is reset by restart.
- Location is opt-in per request with notice and an explicit clear action. The clients clear the attachment after calculation. Foreground inputs and transcripts are held in memory. Explicit browser and native saves use platform storage and may be readable by someone with access to the unlocked profile. No account sync or audio file storage is present.
- The web speech service may process audio through the browser or device vendor after consent. Native push-to-talk requires supported on-device recognition and the user can review the final transcript. The local web read-aloud uses a device voice flagged local. Native device TTS behaviour needs assurance on the target OS and installed voices.
- The API avoids transcript, exact location and key logging. Operating metrics record attempts and status. Delete controls remove saved preferences and saved trip templates from the current platform store.

Before a private multi-user pilot, add HTTPS, identity and session authorization, per-user/provider quotas, a secrets manager, redacted audit events, opt-in notification consent and a deletion path that includes backups. Verify retention against each provider’s licence and the applicable privacy obligations. Review location, speech and analytics data flows against [OAIC APP 11 guidance](https://www.oaic.gov.au/privacy/australian-privacy-principles/australian-privacy-principles-guidelines/chapter-11-app-11-security-of-personal-information).

The current recalculation is foreground and request-driven. Persistent ingestion, production PostGIS, background alert monitoring, navigation and push delivery are pending components.
