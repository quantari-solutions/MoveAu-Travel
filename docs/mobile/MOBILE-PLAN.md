# Mobile plan

## What exists

Codex built the first MoveAU mobile app before this rebuild. It lives on two branches of this repository:

| Branch | Contents |
| --- | --- |
| `moveau/implementation` | Expo SDK 58 app (Android and iOS), conversation-first trip planner, Android release workflow, in-app update check, `docs/ANDROID-RELEASE.md`, `docs/HANDOFF.md` |
| `android-downloads` | `MoveAU-Android-0.1.0.apk`: signed, 64-bit ARM, Android 7.0 or later |

Identity of the existing app:

- Android package and iOS bundle id: `dev.moveau.integration`
- Version 0.1.0, Android `versionCode` 1
- Signed with a key kept **outside** the repository, on the original Windows PC (`..\moveau-signing`, set up with `mobile/scripts/windows-signing.ps1`)
- The in-app updater checks the latest GitHub Release of `quantari-solutions/MoveAu-Travel`

## What this branch adds

This branch has no mobile app yet. It adds what a mobile app needs:

- the API it should call;
- the shared TypeScript packages for parking, fuel, traffic, journeys and costs;
- the Quantari theme tokens in `apps/web/src/styles.css`.

The web app works on phones in the browser, but it is not an installed app.

## Plan

1. **Keep the identity.** Build the new app as `apps/mobile` (Expo). Keep:
   - the package `dev.moveau.integration`;
   - the same signing key;
   - a `versionCode` above 1.

   Android will only install an update over 0.1.0 if the package name and signing key match.
2. **Back up the signing key now.** Keep it, and its passwords, in two safe places such as a password manager and an encrypted offline copy. **If the key is lost, phones with 0.1.0 cannot upgrade; users would have to uninstall first.**
3. **Reuse the screens** from `apps/web`: same API, theme, labels and rules. Use MapLibre Native (`@maplibre/maplibre-react-native`) for the map.
4. **Keep keys off the phone.** The app calls only the MoveAU API.
5. **Releases.**
   - Keep the Codex release workflow and update check: tag `v0.2.0`, sign, publish to GitHub Releases.
   - Move to Google Play and TestFlight once the accounts exist (US$25 once and US$99 a year).
6. **Test the upgrade on a real phone:** install 0.1.0, then upgrade to the new build without uninstalling. This upgrade has not been tested yet, for 0.1.0 or anything later.

## Cost

Expo's free plan gives 15 Android and 15 iOS builds a month. Starter is US$19 a month plus usage. See the [pricing register](../financials/PRICING.md).
