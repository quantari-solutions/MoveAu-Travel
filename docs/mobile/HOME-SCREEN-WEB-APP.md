# MoveAU as a home-screen web app

The quickest way to put MoveAU on a phone, and to pass it to friends, without SideStore, Swift Playgrounds, an Apple Developer account or an APK: open the link in the phone's browser and add it to the home screen. It opens full screen with the MoveAU icon, like an app, and it updates itself because it is the website: every push to the branch rebuilds it on Render and the next opening gets the new version.

**The link:** https://moveau-api.onrender.com/

## Adding it

- **iPhone (Safari):** open the link, tap the Share button (the square with an arrow), then **Add to Home Screen**, then **Add**. Safari must be used: other iPhone browsers cannot add a full-screen web app.
- **Android (Chrome):** open the link, tap the three-dot menu, then **Add to Home screen** (or **Install app**), then **Add**. Android friends can also install the test APK from the GitHub release and get updates inside the app; see [ANDROID-TEST.md](ANDROID-TEST.md).

The first open after a quiet spell can take up to a minute: the test server sleeps after 15 minutes without requests (free plan) and wakes on the first request. The app says so while it waits.

## How it is served

The Render service builds the web app (`npm run build -w @moveau/web`, into `apps/web/dist`) and the API server serves that folder at `/`, with every unknown path falling back to the app shell, so the app and its data share one address and one certificate. `apps/web/public/manifest.webmanifest` names the app and its icons (`icon-192.png`, `icon-512.png`; `icon-180.png` is the iPhone touch icon) and asks for a standalone, portrait window; `index.html` carries the Apple meta tags that make Safari open it full screen with a translucent status bar.

## What is different from the phone app

The web app is the same code, in the browser, so a few native pieces work differently:

| Feature | Home-screen web app | SideStore / APK app |
| --- | --- | --- |
| Map, Trips, Nearby, Saved, Profile, Ask MoveAU, fares, 3D ride (live and preview) | Same | Same |
| Location | Browser location: the phone asks once; on iPhone it stops when the app is in the background, so the live ride and navigation need the screen on | Native location, also in the background |
| Voice commands and dictation | Browser speech recognition where the phone offers it (Safari and Chrome do); the spoken voice uses the browser's voices unless the server's natural voice is on | Native speech |
| Haptics, status bar colour, keyboard handling | Not available or approximate | Native |
| In-app updates | Not needed: reloading the app is the update. Profile shows the version only | Download and install |
| Send report | Same | Same |
| Offline | Not available; the app needs the server | Not available either |

Nothing else changes: the same server, the same live data, the same rules (no fabricated prices or times; location sent only to plan a trip or find what is nearby; nothing stored about the traveller).

## Sharing it

Send the link. Anyone can open it; there is no sign-in. It is still the **test** server on a free plan: it sleeps, it has a daily budget of Transport for NSW requests shared by everyone using it, and it is not production-ready. For an App Store-like install with automatic updates on iPhone, the next step is TestFlight, which needs the Apple Developer Program (see [APP-STORE-RELEASE.md](APP-STORE-RELEASE.md)).
