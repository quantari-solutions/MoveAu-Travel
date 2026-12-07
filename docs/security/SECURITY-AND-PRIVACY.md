# Security and privacy (draft)

**Draft for review before launch. It is not legal advice.** It describes what the Phase 1 code does today and what must be added before MoveAU collects personal information. Australian Privacy Principles (APPs) are cited where they apply.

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

### API hardening

- Every request is validated against a JSON schema; unexpected input is rejected.
- Coordinates must be inside Australia, and map boxes are limited to 2 degrees.
- Request bodies are capped at 256 kB.
- Rate limit: 300 requests a minute per client.
- CORS is limited to `CORS_ORIGINS`.
- Response headers:
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `X-Frame-Options: DENY`
- Request logs keep the method and path only. Query strings, which carry the user's location, are not logged.

### Database

- Migrations are checksum-locked, so an applied migration cannot be silently changed.
- All queries use parameters; no query is built from user input.

### Third parties

- The default map loads no third-party tiles.
- The browser talks only to the MoveAU server, which talks to providers.
- Providers therefore never see a user's location or IP address.

## Personal information in Phase 1

Phase 1 has no accounts, so MoveAU does not store personal information on its servers.

| Data | Where it lives | Notes |
| --- | --- | --- |
| Saved places, preferences, theme | The user's browser (local storage) | Never sent to the server. Cleared by clearing site data. |
| Location for "near me" queries | Sent with each request, not stored | Not written to logs or the database. |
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

## Before production

- [ ] Serve over HTTPS only; add HSTS and a Content-Security-Policy suited to MapLibre (worker and blob URLs).
- [ ] Set `APP_ENV=production`, `ADMIN_API_TOKEN` and `CORS_ORIGINS`.
- [ ] Put admin endpoints behind a private network or allow-list as well as the token.
- [ ] Turn on dependency and secret scanning in GitHub.
- [ ] Review `npm audit`. Today it has 3 moderate advisories from one root cause, `glob` inside a build tool that MoveAU never runs. See the [implementation status](../IMPLEMENTATION-STATUS.md).
- [ ] Penetration test before public launch.
- [ ] Back up the Android signing key in two safe places (see the [mobile plan](../mobile/MOBILE-PLAN.md)).

Contact for privacy questions: Quantari Solutions, 0413 799 594.
