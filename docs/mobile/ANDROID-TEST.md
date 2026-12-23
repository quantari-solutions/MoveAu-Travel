# Android test build

Every push that changes the app builds an Android test app on GitHub (`.github/workflows/android-apk.yml`) and publishes it as **MoveAU-Test.apk** on the `android-test` pre-release:

https://github.com/quantari-solutions/MoveAu-Travel/releases/download/android-test/MoveAU-Test.apk

The repository is public, so the link works on a phone without signing in.

## What it is

| | |
| --- | --- |
| Name on the phone | MoveAU Test |
| App ID | `dev.moveau.integration.test` |
| Version | `0.2.<build number>`, the same number as the iPhone build of the same commit (see [Version numbers](#version-numbers)) |
| Data | Live, from the MoveAU server on Render: parking, fuel, traffic and transport, directions with live incidents on the route. The server runs in live mode, so no demonstration data is shown. |
| Permissions | Internet, precise and approximate location (asked the first time), and, in this test build only, installing updates |
| Kind | Debug build, signed with a test key. Not for the Play Store. |

It has its own app ID so it installs **next to** the MoveAU 0.1.0 app instead of replacing it. Android only lets an app update another that was signed with the same key, and the 0.1.0 key stays on the original Windows PC for real releases (see the [credentials checklist](../api-integrations/CREDENTIALS-CHECKLIST.md#android-signing)).

## Installing

1. On the Android phone, open the link above in Chrome (or download the APK on a computer and copy it over).
2. Open the downloaded file. Android asks once to allow installs from Chrome or the Files app: allow it for that app only.
3. Google Play Protect may warn that the app is unknown, because it isn't from the Play Store. Choose to install anyway only if the file came from the link above.
4. Open **MoveAU Test**. The first request after the test server has been idle for 15 minutes can take up to a minute.

## Updating

**From inside the app (from this version on):** MoveAU checks for a new build a few seconds after it opens, and again when you come back to it (at most every 30 minutes). When there is one, a strip says so; tap it, or go to **Profile, App updates**, and tap **Download and install**. MoveAU downloads the APK from this repository's `android-test` release, checks its SHA-256 against the one the build published, and hands it to Android's own install screen. The first time, Android asks to allow installs from **MoveAU Test**: allow it. Your settings are kept.

How it works: each build also publishes `android-version.json` (version, build number, commit, SHA-256, size, address) on the release. The MoveAU server reads it at `/api/v1/app/latest`, caches it for 5 minutes, and only ever offers a download from this repository's release. The app's `AppUpdate` plugin (`apps/web/android/app/src/main/java/dev/moveau/integration/AppUpdatePlugin.java`) refuses any other address and any file whose checksum doesn't match. The permission to install updates (`REQUEST_INSTALL_PACKAGES`) is only in the test build's manifest (`src/debug`), not in the release build.

**By hand:** download and open the new APK; it installs over the old one and keeps its settings. The first build with in-app updates has to be installed this way.

The test key is kept in GitHub's build cache, never in the repository. GitHub drops a cache that goes unused for 7 days. If that happens, the next build makes a new key, its run summary says so, and Android refuses the update ("App not installed" or "package conflicts"): uninstall MoveAU Test once, then install the new APK. GitHub keeps a cache per branch, so the app is built from the working branch only (`claude/zen-hopper-ijicfx`), where the key is; from 20 to 22 Dec 2026 it was also built from `main`, which made a second key and published updates that phones refused. The build now compares its key with the installed one (`INSTALLED_KEY_SHA256` in the workflow, a public fingerprint) and publishes nothing if they differ. **The key still exists only in that cache.** To make it permanent, the owner can save a keystore as a repository secret and have the workflow read it; that needs the owner's GitHub access.

## Version numbers

Android and iPhone builds share one number: `0.2.<number of commits on the branch>`, so the same commit is the same version on both phones. If that count is ever lower than the build already published (for example after a squash merge into `main`), the build continues from the published number instead, so updates never go backwards. Builds before this change were numbered per platform (iPhone up to 0.2.12, Android 0.2.1); the shared numbers start higher than both.

## Location

MoveAU asks for precise location the first time it opens. It follows your position while the app is open (about once a second, like a navigation app), and stops when the app goes to the background. The one exception (from 23 Dec 2026) is a trip being guided: turn-by-turn directions and a live ride carry on with the app in the background or the screen off, behind Android's "MoveAU is guiding your trip" notice, and stop when the trip ends. **Not yet tried on a real phone.** Some phones' battery savers stop background apps regardless; if directions stop, set MoveAU's battery use to Unrestricted in Android settings.

## Not done yet

- A signed release build for the Play Store. It needs the original signing key and a Google Play developer account; see the [App Store and Google Play release guide](APP-STORE-RELEASE.md).
- Testing on a real Android phone.
