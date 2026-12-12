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

The iOS and Android apps, made from the web app with Capacitor 9 (ADR-014):

- `apps/web/ios`: Xcode project (Swift Package Manager), bundle ID `dev.moveau.integration`, iPhone and iPad.
- `apps/web/android`: Android Studio project, application ID `dev.moveau.integration`, `versionCode` 2.
- Native speech, location, haptics, status bar, keyboard, splash screen and back-button handling.
- Icons and launch screens made from the Quantari cube, in `apps/web/assets/`.
- An app layout: Ask MoveAU at the top, large screen titles, grouped lists and a bottom tab bar.

**Neither app has been run on a phone yet.** The iOS app compiles: a GitHub-hosted Mac builds it on every push and publishes it for [SideStore](SIDESTORE.md). Android builds on GitHub too: every push publishes a test APK with its own ID that installs next to the 0.1.0 app (see [Android test build](ANDROID-TEST.md)). A signed release build has not been made.

The [App Store and Google Play release guide](APP-STORE-RELEASE.md) covers building, signing, store accounts, privacy answers, review risks and a test checklist.

## Plan

1. **Keep the identity.** The app keeps:
   - the package `dev.moveau.integration`;
   - the same signing key;
   - a `versionCode` above 1 (it is 2).

   Android will only install an update over 0.1.0 if the package name and signing key match. Decide before the first store upload whether to keep this ID; it cannot change after that.
2. **Back up the signing key now.** Keep it, and its passwords, in two safe places such as a password manager and an encrypted offline copy. **If the key is lost, phones with 0.1.0 cannot upgrade; users would have to uninstall first.**
3. **Build on a developer machine.** Follow the release guide: a Mac with Xcode for iOS, Android Studio for Android.
4. **Keep keys off the phone.** The app calls only the MoveAU API (`VITE_API_BASE`).
5. **Releases.** TestFlight and Google Play internal testing first, then the stores (US$99 a year and US$25 once). Submit the live build, not the demo build.
6. **Test the upgrade on a real phone:** install 0.1.0, then the new build over it without uninstalling. This has not been tested yet.

The Expo app on `moveau/implementation` is no longer the plan; its release workflow and update check can still be reused for builds shared outside the stores.

Contact: Quantari Solutions, 0413 799 594.
