# Releasing MoveAU on the App Store and Google Play

**Status:** the iOS and Android projects exist (`apps/web/ios` and `apps/web/android`), with icons, splash screens, permission texts and native plugins. **Neither has been run on a phone or simulator yet.**

- iOS can only be built on a Mac with Xcode. A GitHub-hosted Mac now builds an unsigned iOS test build on every push and publishes it for SideStore ([guide](SIDESTORE.md)), so the iOS project compiles (Xcode 26.6, iOS 26.5 SDK). App Store builds still need signing with the Quantari Solutions team.
- Android compiles on GitHub as a debug test APK with its own ID ([Android test build](ANDROID-TEST.md)). A signed release bundle has not been built: it needs the original signing key.

The first signed build of each must be done on a developer machine. Use the checklist at the end of this page.

## How the app is made

MoveAU's phone app is the same React app as the web app, wrapped by [Capacitor](https://capacitorjs.com) 9 in a native iOS and Android shell (see ADR-014). Native plugins replace the browser where it matters:

| Plugin | Used for |
| --- | --- |
| `@capacitor-community/speech-recognition` | Voice questions in Australian English, through the phone's own speech recogniser |
| `@capacitor-community/text-to-speech` | Reading answers aloud |
| `@capacitor/geolocation` | "My location", approximate only, when the traveller asks |
| `@capacitor/app` | Android back button: closes what is open, then goes to Home, then leaves |
| `@capacitor/status-bar`, `@capacitor/splash-screen`, `@capacitor/keyboard`, `@capacitor/haptics` | Status bar colour per theme, launch screen, keyboard resizing, light taps |

### Two builds

| Build | How | What it shows |
| --- | --- | --- |
| Demo | `VITE_API_BASE` not set | The API runs inside the app on demonstration data, labelled DEMO everywhere. Good for showing the app. **Not for the stores** (see "Review risks"). |
| Live | `VITE_API_BASE=https://<your API host>/api/v1` | The app calls the hosted MoveAU API. Keys stay on the server. |

### Commands

The Capacitor command-line tool needs **Node.js 24**. The rest of the repository needs Node.js 22.12 or later, so Node 24 works for everything.

```bash
npm ci
```

Build the web layer and copy it into both native projects (live build shown; leave out `VITE_API_BASE` for the demo build):

```bash
VITE_API_BASE=https://api.example.com/api/v1 npm run cap:sync -w @moveau/web
```

Open the iOS project in Xcode (Mac only):

```bash
npm run cap:ios -w @moveau/web
```

Open the Android project in Android Studio:

```bash
npm run cap:android -w @moveau/web
```

If you change the icon or splash pictures in `apps/web/assets/`, regenerate every size:

```bash
npm run cap:assets -w @moveau/web
```

The API must allow the app's origins. `CORS_ORIGINS` already includes `capacitor://localhost` (iOS) and `https://localhost` (Android) by default.

## App identity

| Item | Value | Notes |
| --- | --- | --- |
| Name on the home screen | MoveAU | |
| Bundle ID (iOS) and application ID (Android) | `dev.moveau.integration` | Kept from the Codex v0.1.0 APK so phones with it can upgrade in place (ADR-010). **Decide before the first store upload**: it can never change afterwards. If nobody needs to upgrade from 0.1.0, a new ID such as `au.com.quantari.moveau` is possible now and only now. |
| Android signing key | The key that signed 0.1.0 | Needed for the in-place upgrade. With Play App Signing, choose to upload your existing key. Back it up in two safe places first. |
| Version | 0.2.0; Android `versionCode` 2 | `versionCode` must be above 0.1.0's (1). Every upload to either store needs a higher build number. |
| Devices | iPhone and iPad; Android phones and tablets | Phones are portrait only on iOS. iPad and tablets turn the tab bar into a side rail. |
| Minimum OS | iOS 16; Android 8.0 (API 26) | From Capacitor 9's templates. |

## What you need

| Need | For | Notes |
| --- | --- | --- |
| Apple Developer Program membership | App Store and TestFlight | US$99 a year. An organisation account needs a D-U-N-S number for Quantari Solutions. |
| Google Play developer account | Google Play | US$25 once. Organisation accounts need a D-U-N-S number. New personal accounts must run a closed test before they can publish to production; check the current rules in Play Console. |
| A Mac with a current Xcode | Building and uploading the iOS app | Apple sets the minimum Xcode version for uploads. A cloud Mac build service also works. |
| Android Studio with JDK 21 | Building the Android app bundle | Gradle and the Android Gradle Plugin download on first open. |
| The MoveAU API hosted over HTTPS, with live data | The live build | See "Review risks". |
| A privacy policy at a public web address | Both stores require one | See [security and privacy](../security/SECURITY-AND-PRIVACY.md) for what it must say. |
| A support web page or email | Both stores | |
| Screenshots | Both stores | iPhone (6.9-inch display) and iPad screenshots for Apple; phone screenshots and a 1024 × 500 feature graphic for Google. Check the current sizes in App Store Connect and Play Console. |

## Permissions

The app asks for each permission only when the traveller first uses the feature.

| Permission | Why | iOS text (in `Info.plist`) | Android |
| --- | --- | --- | --- |
| Microphone and speech recognition | Voice questions | "MoveAU uses the microphone only while you tap the microphone button, so you can ask for a trip, parking or fuel by voice." and "MoveAU turns what you say into text to answer your question. Apple may process the audio to do this." | `RECORD_AUDIO` (from the speech plugin) |
| Location, while using the app | "My location" and "Use my location" | "MoveAU uses your location only when you ask it to, to plan a trip from where you are or find parking and fuel nearby. Your location is not stored." | `ACCESS_COARSE_LOCATION` only (approximate) |

The app has no advertising, no analytics and no tracking, so iOS App Tracking Transparency does not apply. `ITSAppUsesNonExemptEncryption` is `false`: the app uses only standard HTTPS.

## Store privacy answers (draft)

These follow from what the code does today. **Have them checked by whoever owns the privacy policy before submitting**: the answers change if accounts, analytics or crash reporting are added.

| Data | Leaves the phone? | Stored by MoveAU? | Notes for Apple's App Privacy and Google's Data safety forms |
| --- | --- | --- | --- |
| Approximate location | Yes, with a request, when the traveller asks | No; not logged | Used for app functionality only. Google: "collected, processed ephemerally, not shared". |
| Questions typed or spoken to Ask MoveAU | The words go to the MoveAU API. With Claude switched on, the words alone also go to Anthropic. | No; not logged | If Claude is on, Anthropic processes the text under its terms, so declare it (Apple: "Other User Content"; Google: "Other user-generated content", shared with a service provider). |
| Voice audio | Only to the phone's own speech service (Apple or Google), never to MoveAU | No | MoveAU receives only the words. |
| Food preferences, including diets such as halal or kosher | Yes, with a trip request, to pick food suggestions | No; not logged | Diet can reveal religious belief, which Australian privacy law treats as sensitive information. Kept on the phone otherwise. |
| Saved places, settings | No | No | Stay on the phone. They are in the phone's own backup (iCloud or Google) if the traveller uses one. |

## Review risks

1. **Demo data.** Apple rejects apps with placeholder or demonstration content (App Review Guideline 2.1, App Completeness), and both stores reject apps that mislead. **Submit the live build**, with at least the NSW providers switched on (Transport for NSW and FuelCheck). Keep the demo build for showing the app to people.
2. **"Just a website" (Apple Guideline 4.2, Minimum Functionality).** MoveAU uses native speech, location, haptics, the back button and a native launch screen, and looks and behaves like an app. Reviewers still judge the whole app: live data and working trip planning matter most.
3. **Accuracy.** Travel times and costs are estimates. The app says so on every trip; keep those notices.
4. **Privacy policy and permission texts** must match what the app does. The texts above do today.
5. **Community speech plugins.** The two `@capacitor-community` speech plugins are built for Capacitor 8; Capacitor 9 warns about this. They must be tested on real phones. If one fails, the app says speech isn't available and typing still works.

## Steps

### iOS (on a Mac)

1. Run the live `cap:sync` above, then `npm run cap:ios -w @moveau/web`. The project uses Swift Package Manager; no CocoaPods.
2. In Xcode, select the **App** target. Under **Signing & Capabilities**, choose the Quantari Solutions team. Xcode creates the bundle ID and profiles.
3. Run on a real iPhone. Work through the checklist below.
4. **Product → Archive**, then **Distribute App → App Store Connect**.
5. In App Store Connect: create the app with the same bundle ID, add the description, screenshots, privacy policy address and App Privacy answers, and test with TestFlight.
6. Submit for review.

### Android

1. Run the live `cap:sync` above, then `npm run cap:android -w @moveau/web`.
2. Run on a real Android phone. Work through the checklist below.
3. **Build → Generate Signed App Bundle**, signed with the existing MoveAU key.
4. In Play Console: create the app, fill in the store listing, content rating, target audience and Data safety form, and upload the bundle to internal testing.
5. Move through closed testing to production.

## Test on real phones before submitting

- [ ] First launch: the splash screen shows, then the app, with no white flash.
- [ ] Status bar and notch: nothing hidden under the clock, the notch, the camera or the home indicator, in dark and light themes.
- [ ] Ask MoveAU opens full screen, the keyboard does not cover the answer, and Cancel closes it.
- [ ] Voice: the microphone and speech permission prompts appear once; a question in Australian English is understood; refusing the permission gives a clear message.
- [ ] Answers are read aloud when Profile says so.
- [ ] "My location" in Trips: the prompt appears; refusing it gives a clear message; allowing it plans from where you are.
- [ ] Android back button: closes Ask, then a map details sheet, then returns to Home, then leaves the app.
- [ ] The map pans, zooms and opens details.
- [ ] With no network, the app says it cannot reach MoveAU rather than showing empty screens.
- [ ] Upgrade: install the 0.1.0 APK, then install the new build over it without uninstalling (Android, if the ID is kept).

Contact: Quantari Solutions, 0413 799 594.
