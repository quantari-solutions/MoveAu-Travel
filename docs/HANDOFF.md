# MoveAU project handoff

This is the starting point for continuing MoveAU in another workspace. The application, tests, and current notes are in `moveau/implementation` in `quantari-solutions/MoveAu-Travel`. GitHub’s default `main` branch contains the original README. Clone the implementation branch explicitly.

```sh
git clone --branch moveau/implementation --single-branch https://github.com/quantari-solutions/MoveAu-Travel.git
cd MoveAu-Travel
npm test
```

## Signed Android APK

[Download MoveAU-Android-0.1.0.apk from GitHub](https://github.com/quantari-solutions/MoveAu-Travel/raw/2751f5d3e3388a30dbda12833ae468f8b57f4a6c/MoveAU-Android-0.1.0.apk?download=1). On Android, open the link in Chrome, then open the saved APK from Downloads.

- Package `dev.moveau.integration`, version `0.1.0`, version code `1`.
- Requires Android 7.0 (API 24) or later on `arm64-v8a` devices.
- File size `23151948` bytes. SHA-256 `5ce5d902fa245e59b92f0793e0fdf58ee97bfdb7c89477bcdbd73e17c48e8017`.
- The download was verified byte-for-byte. Android Build Tools verified the v2/v3 signatures and alignment. The public certificate SHA-256 is tracked in [`mobile/release-signer.sha256`](../mobile/release-signer.sha256).
- This APK runs the Sydney fixture planner on-device. It was built from source commit `6feeb73e24f62beb339087d17aef3bff72a21068`, before the native live mode work in this branch.
- The APK is distributed directly from the `android-downloads` branch at commit `2751f5d3e3388a30dbda12833ae468f8b57f4a6c`. As of 4 December 2026 (Sydney), GitHub had a `v0.1.0` draft release with no assets. GitHub’s release upload host was blocked in the cloud environment. Android’s in-app updater reads published stable GitHub Releases with both the APK and manifest.

[Update manifest for this exact APK](releases/v0.1.0/moveau-update.json) · [Android release guide](ANDROID-RELEASE.md)

## Source and verification

- `b54dfd8` is the initial MoveAU implementation with a shared TypeScript journey engine, local web planner, Expo native client, synthetic scenarios, and provider interfaces. `6feeb73` adds Android signing and in-app updates. Both commits are reachable from the implementation branch. The earlier v0.3 app source was unavailable.
- The current Android source has an opt-in **Use live provider data** mode when built with an approved HTTPS origin in `EXPO_PUBLIC_MOVEAU_API_ORIGIN`. It sends planner requests to `POST /api/agent` and passes location only when the user attaches it. It shows data source and observation times, and rejects fixture responses in live mode.
- Node 24 is required. Run `npm start` in the root to open the web planner on port `4173`. Install native dependencies in `mobile` with `npm ci --ignore-scripts`, then run `npm run typecheck`. Use the runbook for native builds and browser QA.
- The current source passed all 42 root tests, the mobile typecheck, and the Android Hermes bundle export with a placeholder HTTPS origin. The live client integration test used an injected Melbourne provider response through the real planner API. The cloud network blocked external tests of the providers in this session. A native build with live settings and a physical-device upgrade still need validation.

[Runbook](RUNBOOK.md) · [Original acceptance results](ACCEPTANCE.md) · [Architecture and privacy](ARCHITECTURE.md) · [Provider coverage](PROVIDERS.md) · [Costs and quotas](COSTS.md)

## Live data and release work remaining

1. Melbourne CBD parking sensors use a public CC BY feed and require `MOVEAU_MELBOURNE_PARKING_ENABLED=true`. NSW open road incidents require an authorised server-side `TFNSW_API_KEY`, `MOVEAU_TFNSW_HAZARDS_ENABLED=true`, and a confirmed `MOVEAU_TFNSW_DAILY_REQUEST_LIMIT`. `10` was proposed as a conservative app-side test cap, subject to the actual account terms. The cloud environment settings draft proposed access to `data.melbourne.vic.gov.au`, `api.transport.nsw.gov.au`, and `uploads.github.com`. Check the active environment’s access and credentials before running live tests.
2. Put the loopback backend behind a private HTTPS endpoint that the test phone can reach. Build a new native package with that origin. Use the original signer and a higher Android version code for an upgrade. The release guide documents the signing workflow and GitHub Actions secret names. Store credential values in the host or CI secret store.
3. Real routing, tolls, fares, official fuel feeds, transit and wider coverage need provider selection, access and additional integrations. Private parking needs an operator agreement. Approved external spend is **$0 AUD**.
4. The requested TheatreSync-inspired theme is pending. Obtain the TheatreSync source, URL or screenshots the project owner can share before designing the MoveAU theme.

Example checks for the pilot are `Show live parking near Melbourne` and `Are any roads closed near Town Hall?`. Use the Sydney sample prompts to exercise driving/refuelling, train replanning, and mode comparisons in fixture mode.
