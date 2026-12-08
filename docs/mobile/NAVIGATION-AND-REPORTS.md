# Map, navigation, updates and problem reports

How the phone app's map, turn-by-turn directions, in-app updates and **Send report** work, and what each depends on. Added on 8 Dec 2026.

## The map

The app opens on a full-screen map.

- **Basemap.** OpenFreeMap's vector tiles (OpenStreetMap data, free, no key), drawn by MapLibre. If the tiles can't be loaded within 12 seconds the map switches to MoveAU's own simple style, so it never stays blank.
- **Your location.** MoveAU asks for precise location once, then follows the phone's GPS about once a second while the app is open. You show as a blue dot with an accuracy circle and, while moving, a cone in the direction of travel. It stops when the app goes to the background; MoveAU doesn't track you in the background.
- **Locate button.** Tap once to centre on you and follow; again to turn the map with your heading (compass); again to stop following. Dragging the map stops following too.
- **Layers.** The chips at the top switch Parking, Fuel, Traffic and Transport on and off. What is shown is fetched for the part of the map on screen and refreshed while you look at it.
- **Switching features.** The tabs along the bottom are Map, Nearby, Trips, Saved and Profile. The phone's back button always returns to the map.

## Directions and navigation

Tap **Directions** on the map (or **Where to?**, or Directions on any car park or fuel station) and search for a place. MoveAU shows up to three driving routes (one for walking or cycling) with time, distance and the live incidents on each. Pick one and tap **Start**.

While navigating, the map tilts and follows you, zooming out as you go faster. A banner shows the next turn and its distance, an incident strip warns of a live hazard or closure ahead on the route, and the bar at the bottom shows the arrival time. Directions are spoken ("In 400 metres, turn left onto …") unless switched off in Profile, Navigation. The screen stays on until you end the route.

If you leave the route, MoveAU waits for two readings in a row off it (allowing for GPS accuracy), then finds a new route from where you are, at most once every 12 seconds. Incidents ahead are refreshed every minute.

### Where the data comes from

| What | Source | Notes |
| --- | --- | --- |
| Routes and turn instructions | The public Valhalla server run by FOSSGIS (`valhalla1.openstreetmap.de`), OpenStreetMap roads | Free, no key, run by volunteers, with a usage limit. MoveAU's server asks it, not the phone, and allows each phone 40 route requests a minute. **Not tested for heavy use;** a paid or self-hosted router is needed before many people use MoveAU. It doesn't know live traffic: times are typical times. |
| Place search | Photon (`photon.komoot.io`), OpenStreetMap places | Free, no key. Results near you rank first; your position is rounded to about 1 km before it leaves MoveAU's server. |
| Incidents on the route | Transport for NSW Live Traffic hazards, from MoveAU's own database | Read fresh for every route request and kept if within 150 m of a driving route (60 m walking or cycling). NSW only. |
| Map tiles | OpenFreeMap (`tiles.openfreemap.org`) | Free, no key. |

All three outside services can be swapped on the server (`VALHALLA_URL`, `GEOCODER_URL`) without an app update.

## In-app updates

Both phones read the newest build through the MoveAU server (`GET /api/v1/app/latest`), which reads what the build workflows publish on GitHub and caches it for 5 minutes. The app checks 4 seconds after it opens and when it comes back to the screen, at most every 30 minutes, and compares build numbers.

- **Android:** "Download and install" downloads the APK from this repository's `android-test` release only, checks its SHA-256, and opens Android's install screen. Details in the [Android test build](ANDROID-TEST.md#updating) guide.
- **iPhone:** "Update in SideStore" opens SideStore, which installs the update from the MoveAU source ([SideStore guide](SIDESTORE.md#updates)). iOS doesn't let an app install another app itself.

A push that changes the app builds both phones from the same commit, with the same version number (`0.2.<number of commits>`).

## Send report

**Profile, Report a problem, Send report** sends the developer what the app itself saw since it opened:

- the app version, platform and system version (for example Android 16), and which screen was open;
- errors the app hit (up to 30), and its last 30 requests to the MoveAU server: the address without its details, the status and how long it took;
- checks: online or not, location on or off and how accurate, whether the MoveAU server answered and in which data mode, and its version;
- the note you type, if any.

It never includes your location, saved places or food preferences. Coordinates and query strings are stripped again on the server.

With **"Send a report by itself when the app hits an error"** on (the default), MoveAU also sends one when a request to the server fails with a server error, the map can't load, directions or rerouting fail, or the app hits an unexpected error: at most 3 a session, and the server files the same automatic error once a day per app version.

**Where reports go.** The server writes every report to its log (search the Render log for `app-report`). When `GITHUB_REPORTS_TOKEN` is set on Render, it also files a **GitHub issue** on `quantari-solutions/MoveAu-Travel`, labelled `app-report` and `from-app-user` or `automatic`. The repository is public, so issues are public; the app says so next to the button. The server accepts 10 reports an hour from each internet address.

To switch GitHub issues on, create a fine-grained token at GitHub, Settings, Developer settings, Fine-grained tokens: repository access **only** `quantari-solutions/MoveAu-Travel`, permission **Issues: read and write**, nothing else. Add it on Render as `GITHUB_REPORTS_TOKEN` (Environment tab). Until then, reports are in the log only and the app says "The developer can read it in the server log".

## Not checked yet

- Navigation, location and updates on a real phone.
- Heavy use of the public Valhalla, Photon and OpenFreeMap services; their usage policies allow light use and need checking before a public launch.
- That `sidestore://` links open SideStore on every SideStore version.
- Live traffic in route times (the router uses typical speeds).
