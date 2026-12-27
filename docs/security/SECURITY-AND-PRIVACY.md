# Security and privacy (draft)

**Draft for review before launch. It is not legal advice.** It describes what the Phase 1 code does today and what must be added before MoveAU collects personal information. Australian Privacy Principles (APPs) are cited where they apply. The app's ownership and the rules against copying and reverse engineering are in the [LICENSE](../../LICENSE), [Terms of Use](../legal/TERMS-OF-USE.md) and [copyright and IP notes](../legal/COPYRIGHT-AND-IP.md); vulnerability reporting is in [SECURITY.md](../../SECURITY.md).

## What the code does today

### Secrets

- Provider keys are read from the server environment only.
  - `.env` is ignored by Git.
  - `.env.example` holds names, never values.
- The web app is built without keys and calls only the MoveAU API.
- `/api/v1/providers` hides credential variable names.
- Provider error bodies are never passed to clients or stored. Only a short, sanitised message is kept.
- Admin endpoints need a bearer token of at least 24 characters, compared in constant time.
  - Without a token set, admin endpoints are switched off (503).
  - The `Authorization` header is redacted from logs.
  - Every admin request is logged for audit (`admin-access`: method and path, allowed or refused), never the token.

### API hardening

- Every request is validated against a JSON schema; unexpected input is rejected.
- Coordinates must be inside Australia, and map boxes are limited to 2 degrees.
- Request bodies are capped at 256 kB.
- Rate limit: 300 requests a minute per client, and 30 a minute for Ask MoveAU.
- Ask MoveAU reads other endpoints through in-process calls. Those carry a random per-process token, so they do not count against the caller's limit; outside callers cannot know the token.
- CORS is limited to `CORS_ORIGINS`.
- Response headers on every response (API and, where the server serves it, the web app):
  - `Content-Security-Policy` suited to MapLibre (map workers and tiles use `blob:` and `data:` URLs); the built app loads only its own scripts and styles, with no inline scripts.
  - `Strict-Transport-Security: max-age=63072000; includeSubDomains`
  - `Permissions-Policy: geolocation=(self), microphone=(self), camera=(), payment=(), usb=()`
  - `Cross-Origin-Opener-Policy: same-origin`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `X-Frame-Options: DENY`, `X-Permitted-Cross-Domain-Policies: none`
  - The native iOS and Android apps load from Capacitor's own origin, so this policy does not restrict them.
- Request logs keep the method and path only. Query strings, which carry the user's location, are not logged.

### Database

- Migrations are checksum-locked, so an applied migration cannot be silently changed.
- All queries use parameters; no query is built from user input.

### Third parties

- The default map loads no third-party tiles.
- The browser talks only to the MoveAU server, which talks to providers.
- Providers therefore never see a user's location or IP address.
- **Ask MoveAU and Claude.** With Claude switched on, the words of a request go to Anthropic's API from the server. Claude never receives the user's location, IP address or anything else. The request text is not written to logs or the database; only a count of requests and tokens is kept. Check Anthropic's data retention terms for the account before switching it on.
- **Speech.** Voice input and spoken answers use the browser's own speech features, or in the iOS and Android apps the phone's own speech services. Some browsers (Chrome and Edge, for example), Apple and Google may send the recorded audio to their own speech service to turn it into text. MoveAU receives only the resulting words. The Profile screen and the iOS permission text say this.
- **Food preferences.** Diets, liked and avoided cuisines and a budget are kept on the device. They go to the MoveAU API with a trip request, only to pick food suggestions, and are not written to logs or the database. A diet such as halal or kosher can reveal religious belief, which the Privacy Act treats as sensitive information (APP 3.3): if food preferences are ever stored on a server, that needs consent first.

### Anonymous usage (opt-in)

- **Off by default.** The app sends a usage count only when the traveller turns on "Share anonymous usage" in Profile, under a plain collection notice (APP 5).
- **What is counted.** One count per session for a coarse area (the nearest bundled suburb to a position the phone already has, worked out on the device — no new location prompt), the platform ('ios'/'android'/'web') and the app version. If the phone has no position, only the platform goes.
- **What is never collected or stored.** No account, no device identifier, no IP address and no precise location. The count is a bare counter (`usage_pings`: date, state, region, platform, version, count); it is not tied to a phone and cannot be traced to a person. The ping endpoint logs nothing identifying. This follows data minimisation (APP 3) and keeps coordinates out of analytics.
- **Who can see it.** The owner's usage dashboard (tap the MoveAU logo three times, then the admin token — the same `ADMIN_API_TOKEN` that gates every admin endpoint). It shows aggregates only, and areas with fewer than five counts are held back (k-anonymity) so no single person can be singled out.

## Personal information in Phase 1

Phase 1 has no accounts, so MoveAU does not store personal information on its servers.

| Data | Where it lives | Notes |
| --- | --- | --- |
| Saved places, preferences, theme | The user's browser or the app's storage on the phone | Never sent to the server. Cleared by clearing site data or the app's data. In the phone apps it is part of the phone's own backup (iCloud or Google) if the user has one. |
| Food preferences (diets, cuisines, budget) | On the device | Sent with each trip request to pick suggestions; not stored or logged. Diets can be sensitive information (see above). |
| Start and destination of a trip | Sent with the trip request, not stored | Not written to logs or the database. |
| Location for "near me" queries | Sent with each request, not stored | Not written to logs or the database. |
| Ask MoveAU questions | Sent to the MoveAU server; with Claude on, the words alone go on to Anthropic | Not logged or stored by MoveAU. |
| Location for Ask MoveAU | Asked for only when the user taps "Use my location"; kept in the page's memory for that visit | Never sent to Claude. |
| Voice | Handled by the browser, or by the phone's speech service in the apps | May be processed by Apple, Google or the browser vendor. |
| IP address | Held in memory by the rate limiter for one minute | Hosting providers may log IPs; check the host's settings. |

## Required before accounts or analytics

1. **Privacy policy (APP 1)** explaining:
   - what is collected and why;
   - where it is stored;
   - who it is shared with;
   - how to access, correct or delete it.
2. **Collection notice (APP 5)** shown at sign-up and when asking for location permission.
3. **Location consent.** Ask only when the user taps a location feature. Allow "approximate" location. Never collect location in the background without a clear, separate opt-in.
4. **Data minimisation (APP 3).**
   - Store saved places only, not location history.
   - Round or drop coordinates in analytics.
5. **Storage location.** Prefer Australian hosting. If data leaves Australia, say where (APP 8).
6. **Security (APP 11).**
   - Encryption at rest and in transit, backups, least-privilege database roles.
   - The Supabase service role key must stay on the server.
   - Row-level security on all user tables.
7. **Deletion.** One action in the app deletes the account and all its data.
8. **Breach response.** A written plan for the Notifiable Data Breaches scheme: assess within 30 days, and notify the OAIC and affected users when serious harm is likely.
9. **Children.** Decide on a minimum age; app stores ask.
10. **Store privacy forms.** Apple's App Privacy answers and Google's Data safety form must match the privacy policy. A draft is in the [release guide](../mobile/APP-STORE-RELEASE.md).

## Before production

- [x] Security headers set on every response: HSTS, a Content-Security-Policy suited to MapLibre (worker and blob URLs), Permissions-Policy, Cross-Origin-Opener-Policy, and the existing nosniff / no-referrer / DENY headers. HTTPS itself is enforced by the host.
- [ ] Set `APP_ENV=production`, `ADMIN_API_TOKEN` and `CORS_ORIGINS`.
- [ ] Put admin endpoints behind a private network or allow-list as well as the token.
- [ ] Turn on dependency and secret scanning in GitHub.
- [ ] Review `npm audit`. Today it has 3 moderate advisories from one root cause, `glob` inside a build tool that MoveAU never runs. See the [implementation status](../IMPLEMENTATION-STATUS.md).
- [ ] Penetration test before public launch.
- [ ] Back up the Android signing key in two safe places (see the [mobile plan](../mobile/MOBILE-PLAN.md)).

Contact for privacy questions: Quantari Solutions, 0413 799 594.
