# Run and verify MoveAU

## Local web and tests

Use Node 24 or later. Start the server from the repository root and run the tests in a second terminal.

```powershell
npm start
npm test
```

Run `npm test` in another terminal while the front end is open, or stop the front end first. The tests use their own ephemeral loopback ports. A desktop execution sandbox may require loopback approval. The test requests use synthetic data or injected responses, so they do not consume vendor quotas.

To rerun the browser checks and root typecheck, install the QA dependencies and point the test runner at Chrome if it is installed elsewhere.

```powershell
cd qa
npm ci --ignore-scripts
node web.mjs
cd ..
node qa/node_modules/typescript/bin/tsc -p tsconfig.json --typeRoots qa/node_modules/@types
```

`MOVEAU_CHROME_PATH` accepts the absolute path of a locally installed Chrome or Chromium executable. The browser check blocks outbound page requests. The basemap consent flow can be exercised manually with an approved connection. Validate downloaded GTFS files with `node qa/validate-gtfs.ts <unpacked-licensed-GTFS-directory>`.

## Optional local live adapters

Copy `.env.example` to a private `.env`. For City of Melbourne data set `MOVEAU_MELBOURNE_PARKING_ENABLED=true`. For TfNSW supply `TFNSW_API_KEY`, set `MOVEAU_TFNSW_HAZARDS_ENABLED=true` and set `MOVEAU_TFNSW_DAILY_REQUEST_LIMIT` to a conservative limit within the authorised account cap. Start with `node --env-file=.env src/server.ts`. Check `GET /health`, select **Authorised provider mode** in the UI, and query `Show live parking near Melbourne` or `Are any roads closed near Town Hall?`. Compare every enabled adapter with the reference feed and times before release. Keep keys in the server configuration and outside commits, apps and links.

The loopback server also supports optional `POST /api/operator/parking`. Register a real operator under authorised terms before setting `MOVEAU_PARKING_OPERATOR_ID` and supplying a random secret token as `MOVEAU_PARKING_OPERATOR_TOKEN`. The request uses bearer auth, `application/json` and a recent epoch-millisecond `observedAt`. The expected payload is `facilityId`, `jurisdiction`, `name`, `coordinate` as `[longitude, latitude]`, `capacity`, `available`, `feeCents`, `observedAt`, `accessible` and `rules`. Use `null` for unknown optional facts. Reports expire after ten minutes. Verify on loopback with an approved sample before considering external access.

For multi-user staging, keep the loopback implementation behind an authenticated private boundary. Review its Host and Origin validation, connect authorized operator identities under TLS and add durable tenant limits and facility ownership before changing the listener. Deploy private HTTPS, per-account quota storage and redacted observability as part of the integration. Worker-driven push, background refresh and alerts require a connected worker, permitted feed polling and device consent.

### Android live-data pilot

Enable and verify the desired feeds on the server first. Melbourne CBD bay sensors are keyless. The NSW open-incident feed requires `TFNSW_API_KEY` and a confirmed request cap. In a managed environment, permit outbound HTTPS to each enabled feed host (`data.melbourne.vic.gov.au` and `api.transport.nsw.gov.au`) and start Node with `NODE_USE_ENV_PROXY=1` when egress uses the environment proxy.

Set `EXPO_PUBLIC_MOVEAU_API_ORIGIN` to the pilot's private HTTPS origin when exporting or building the native app. Protect the origin with a private network that the test device has joined. Route `POST /api/agent` to the loopback service with its expected local `Host` header. The device sends requests to that endpoint without an app-wide credential. Keep provider keys in the server's secret settings. `EXPO_PUBLIC_` values are visible in the client bundle.

The app starts in synthetic mode. On **Plan**, turn on **Use live provider data**, send **Melbourne parking** or **NSW road incidents**, and compare the source and observed time with the upstream feed. Denied or unavailable feeds should show a limitation. With no pilot origin configured, the device continues to use offline fixtures. Live turn-by-turn routing, fuel prices, transit and fares require additional integrations.

## Android and iOS

The native client imports the parent TypeScript engine. Keep both directories in the same checkout. `dev.moveau.integration` is the package identifier for the Android sideload release track and its updates. Confirm the iOS bundle identifier before signing an iOS release.

```powershell
cd mobile
npm ci --ignore-scripts
npm run typecheck
$env:EXPO_NO_TELEMETRY='1'
$env:EXPO_OFFLINE='1'
$env:EXPO_NO_CACHE='1'
npm run bundle -- --max-workers 2
```

The export creates platform Metro/Hermes bundles. To build and run the Android app locally on a workstation that has the Android SDK, Java and an emulator or USB device, run `npm run android`. For iOS dev builds use a compatible Mac with Xcode and `npm run ios`. The speech recogniser plugin needs the native build.

For an approved internal release use the `internal` profile in `mobile/eas.json`. It builds an Android APK and requests physical-device iOS distribution. EAS requires account/project access and appropriate Android signing material or registered Apple devices and provisioning. For a TestFlight build use the `testflight` profile, an active Apple Developer membership and an App Store Connect record. Run cloud build or submission commands only with the appropriate account, approved spend and private distribution scope. [Expo internal distribution](https://docs.expo.dev/build/internal-distribution/)

```text
npx eas-cli build --platform android --profile internal
npx eas-cli build --platform ios --profile internal
npx eas-cli build --platform ios --profile testflight
```

On signed physical builds verify microphone allow/deny, on-device language support, transcript review, audio output, headphone or silent-mode behaviour, one-time GPS and denial fallback, map/VoiceOver/TalkBack access and preference deletion. Push and background tests follow worker and notification provisioning. See the [Android release guide](ANDROID-RELEASE.md) for the separate APK signing and verification workflow.
