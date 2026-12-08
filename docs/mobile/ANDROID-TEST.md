# Android test build

Every push that changes the app builds an Android test app on GitHub (`.github/workflows/android-apk.yml`) and publishes it as **MoveAU-Test.apk** on the `android-test` pre-release:

https://github.com/quantari-solutions/MoveAu-Travel/releases/download/android-test/MoveAU-Test.apk

The repository is public, so the link works on a phone without signing in.

## What it is

| | |
| --- | --- |
| Name on the phone | MoveAU Test |
| App ID | `dev.moveau.integration.test` |
| Version | `0.2.<build number>-test` (Android's build numbers are counted separately from the iPhone's) |
| Data | The MoveAU test server on Render: live parking, fuel, traffic and transport data where a provider is connected; everything else is demonstration data, labelled DEMO |
| Kind | Debug build, signed with a test key. Not for the Play Store. |

It has its own app ID so it installs **next to** the MoveAU 0.1.0 app instead of replacing it. Android only lets an app update another that was signed with the same key, and the 0.1.0 key stays on the original Windows PC for real releases (see the [credentials checklist](../api-integrations/CREDENTIALS-CHECKLIST.md#android-signing)).

## Installing

1. On the Android phone, open the link above in Chrome (or download the APK on a computer and copy it over).
2. Open the downloaded file. Android asks once to allow installs from Chrome or the Files app: allow it for that app only.
3. Google Play Protect may warn that the app is unknown, because it isn't from the Play Store. Choose to install anyway only if the file came from the link above.
4. Open **MoveAU Test**. The first request after the test server has been idle for 15 minutes can take up to a minute.

## Updating

Download and open the new APK; it installs over the old one and keeps its settings.

The test key is kept in GitHub's build cache, never in the repository. GitHub drops a cache that goes unused for 7 days. If that happens, the next build makes a new key, its run summary says so, and Android refuses the update ("App not installed" or "package conflicts"): uninstall MoveAU Test once, then install the new APK. Builds on `main` use their own cache, so the first one after merging also needs that one uninstall.

## Not done yet

- A signed release build for the Play Store. It needs the original signing key and a Google Play developer account; see the [App Store and Google Play release guide](APP-STORE-RELEASE.md).
- Testing on a real Android phone.
