# Map, navigation, updates and problem reports

How the phone app's map, turn-by-turn directions, in-app updates and **Send report** work, and what each depends on. Added on 8 Dec 2026.

## The opening

When MoveAU starts fresh it plays a 6.6-second opening in the Quantari Signature style TheatreSync uses: pure black, a breathing gold glow, the Quantari mark turning into place in three dimensions with a light sweeping across it, "QUANTARI SOLUTIONS PRESENTS", the MoveAU title blooming in, the line, the tagline, one slow swell and a fade. Behind the words is MoveAU's own 3D scene: a road grid laid flat to the horizon that the camera glides over, a gold route drawing itself towards the viewer, and embers rising. A tap ends it. It plays again when the app comes back after 30 or more minutes away, never on a quick switch, and not at all when the phone asks for reduced motion. Profile, About, **Play the opening** replays it. It is drawn by the app (`apps/web/src/Intro.tsx`, timeline in `introTimeline.ts`), not a video, so it is sharp on every screen; each frame only moves things or changes transparency, and it runs on the screen's own clock so battery saver cannot cut it short.

## The map

The app opens on a full-screen map.

- **Basemap.** OpenFreeMap's vector tiles (OpenStreetMap data, free, no key), drawn by MapLibre. The map carries no credits box; the OpenFreeMap, OpenMapTiles and OpenStreetMap credit is in Profile, About, as the OpenStreetMap licence requires a credit the user can find. The street map is **light** even when the app uses the dark theme, because the dark map was too hard to read; Profile, Display, Map, **Match theme** gives a dark map instead. If the tiles can't be loaded within 12 seconds the map switches to MoveAU's own simple style, so it never stays blank.
- **One search.** On the map, the top bar shows only the name, Refresh and the LIVE pill; the map's own **Where to?** search is the place to search. Ask MoveAU is in the top bar on the other screens.
- **Your location.** MoveAU asks for precise location once, then follows the phone's GPS about once a second while the app is open. You show as a blue dot with an accuracy circle and, while moving, a cone in the direction of travel. It stops when the app goes to the background; MoveAU doesn't track you in the background.
- **Locate button.** Tap once to centre on you and follow; again to turn the map with your heading (compass); again to stop following. Dragging the map stops following too.
- **Layers.** The chips at the top switch Parking, Fuel, Traffic and Transport on and off. What is shown is fetched for the part of the map on screen and refreshed while you look at it.
- **Tap anything for details.** Everything MoveAU draws on the map opens a details sheet when tapped; a tap on empty map closes it, and so does switching that layer off. The **Key** (bottom left) says what each mark means.
  - **Car park pin:** spaces now, when it was updated, price, eligibility, the estimate for your arrival time, Save and Directions. Where Transport for NSW reports the car park in zones (levels, decks or areas), **Where the spaces are** lists each one with its free spaces and a bar, so you know which level to head for before you turn in. **3D view** flies in close over the car park (zoom 19, tilted) and, in NSW, lays a real **aerial photo** under the street names: NSW Spatial Services' public imagery (CC BY 4.0), in which the painted bays can be seen; the map's zoom limit is raised so a pinch goes in further. The buildings around the pin are lifted from the map data (OpenStreetMap heights, the ones within about 90 m in gold) over the photo, and the count or the levels list stays on screen; **Flat view** or the back button returns to the normal map. The photo is not live: it shows the layout and the bays, not which bay is free right now.
    - Limits, stated in the app: no connected source counts single bays in NSW, so the app shows the level, not the bay. TfNSW's Car Park API gives one count per zone (and one for the whole car park where it has no zones). The City of Melbourne bay sensors do report single bays, but only in the Melbourne CBD and they are not drawn on the map yet. There is no live satellite or camera picture of a car park in any open feed; the 3D view is the mapped building shapes, not a photo. Outside NSW no open high-resolution aerial imagery is wired in yet, and the view says so; the schematic map style has no building shapes, and the view says that too.
  - **Fuel pin:** every fuel the station sells (E10, Unleaded 91, Premium 95 and 98, diesel, premium diesel, LPG, as the station reported them to FuelCheck), your own fuel from Profile first and highlighted, the price now, the next price when one is announced, and when each was reported. A price is marked out of date only after a week without a report, because a FuelCheck price stays in force until the station reports a change. Save and Directions.
  - **Incident diamond:** what happened, road and direction, closure, when it started and the clearance time if the source gives one.
  - **Coloured dot (Transport):** a live service from Transport for NSW's positions, coloured by kind: **yellow** trains (Sydney Trains and NSW TrainLink), **teal** Metro, **blue** buses (Sydney and regional NSW), **green** ferries (Sydney Ferries and Manly Fast Ferry), **red** light rail (Sydney L1 to L3, Parramatta, Newcastle), **purple** coaches. Tapping one shows who runs it, the line (Sydney Trains and Metro) or the trip's description, speed and heading, how full it is when the feed says, whether the position is live GPS, estimated or out of date, and the route code. **Follow on the map** keeps the camera on it as it moves; dragging the map or the locate button stops following. A faded dot is an estimated or out-of-date position.
  - **Choosing kinds of transport:** with Transport on, a second row of buttons (Trains, Metro, Buses, Ferries, Light rail, Coaches) shows or hides each kind; the choice is kept on the phone. Trains and Metro move every 15 seconds, buses, ferries and light rail every 30 seconds, and regional services every few minutes. When the map is zoomed out over a busy area, it shows the 1,500 services nearest the middle of the screen and says to zoom in for all of them.
  - **Coloured traffic line:** the road, speed now, the usual speed when the road is clear, and the percentage of the usual speed.
  - **Blue dot (you):** how accurate the position is, whether you are moving, when it was updated, and a shortcut to Nearby.
- **Lists elsewhere open the same details.** Saved car parks and fuel stations open on the map (fuel stations saved before 8 Dec 2026 have no location kept: tap opens the map, save again to fix). Transport alerts on Nearby and incidents under a Directions route open in place with the full text, lines, and from and until times. Food places on a trip briefing have a Directions button.
- **Refresh.** The round-arrows button at the top right brings everything up to date for where you are now: it gets a new position fix, centres the map on you, and fetches again every live layer (parking, fuel, traffic, transport), Nearby, the car park or fuel station that is open, an arrival estimate that is open, a trip briefing that is shown (from your new position if it starts at My location), and the update check. It spins until those requests finish (at most 20 seconds), then says "Updated".
- **Switching features.** The tabs along the bottom are Map, Nearby, Trips, Saved and Profile. The phone's back button always returns to the map.

## Directions and navigation

Tap **Directions** on the map (or **Where to?**, or Directions on any car park or fuel station) and search for a place. **Suburbs appear instantly**: the app carries every Australian suburb and postcode (18,076, the same list the server uses), so "Schof" shows "Schofields, NSW 2762" the moment it is typed, with no network; the server's stations, streets, addresses and places merge in behind them as they arrive (the server is a free one that can take a moment to wake). The same happens in Trips' From and To fields and for a spoken destination, so a trip to a suburb never waits on the server; if the server does not answer at all, the suburb is still offered. MoveAU shows up to three driving routes (one for walking or cycling) with time, distance, the live incidents and the speed cameras on each. Pick one and tap **Start**.

**Place search** (Directions, and From and To on Trips) answers as you type, after 150 ms, and writes places the way other apps do: "Schofields, NSW 2762", "School Rd, Galston NSW 2159", with the kind of place (suburb, station, street) underneath. Suburbs come from the server's own table of every Australian suburb and postcode (see `services/api/data/suburbs`), so they appear at once; stations, stops, streets and places come from Transport for NSW and OpenStreetMap, which the server waits at most 2.5 s for before answering with what it has: each source's answer is taken as it arrives, so a slow OpenStreetMap server never holds back the stations TfNSW already found (on 8 Dec 2026 that hid Wynyard Station behind Wynyard, Tasmania). Places within about 60 km of you are listed first, then the rest, each in its source's order. Your position always goes with the search (rounded to about 1 km on the server) so the nearest places rank first; opening a search field starts the phone's location if it was not already being followed. Repeating a search in the same visit is answered from the app's memory.

**Fastest or Shortest.** For driving, the route options offer **Fastest** (least time by the router's estimate) or **Shortest** (fewest kilometres); the choice is kept on the phone. Each route card is labelled Fastest, Shortest and, when routes differ, Fewest cameras or No cameras, with its incidents and camera count. Under the chosen route are its cameras (kind, road, suburb, school zone, distance along) and the roads where mobile cameras operate.

While navigating, the map tilts and follows you, zooming out as you go faster. A banner shows the next turn and its distance, an incident strip warns of a live hazard or closure ahead on the route, and the bar at the bottom shows the arrival time. Directions are spoken ("In 400 metres, turn left onto …") unless switched off in Profile, Navigation. The screen stays on until you end the route.

**Camera warnings.** Before each fixed speed camera and red-light speed camera on the route, MoveAU says "Speed camera ahead, in 400 metres. School zone." and shows a yellow card for 8 seconds. The warning comes 12 seconds of travel ahead at your speed, never under 150 m or over 600 m, once per camera; cameras within 40 m of each other share one warning; nothing is said while stopped. On a road where TfNSW says mobile speed cameras operate, a quiet strip says so. The lists are TfNSW's official ones (CC BY, in `services/api/data/cameras`), not driver sightings; they give no camera direction, so a camera on the other side of the road is warned about too. NSW only. **Police sightings are not available:** Waze and Google Maps do not share their driver reports, and their terms forbid collecting them, so MoveAU does not show police.

**A better route while you drive.** Every two minutes or so (90 to 150 s, so phones do not all ask at once), while you are on the route, more than 1.5 km from the destination and the fix is within 30 m, MoveAU asks for a fresh route from where you are, keeping away from any road closure reported ahead. A route that follows different roads and saves at least 90 seconds (and is not suspiciously short), or that gets around a closure, is offered: "A faster route is available, saving 4 minutes", with **Switch** and **Keep** buttons for 30 seconds. MoveAU never switches by itself. **Honest limit:** the router has no live traffic speeds, so its times are typical times; most checks find nothing new, and it is a reported closure ahead that changes the answer. (These rules follow Vela, an open-source navigator, and OsmAnd's camera warnings; Google's and Apple's own logic is not public.)

If you leave the route, MoveAU waits for two readings in a row off it (allowing for GPS accuracy), then finds a new route from where you are, at most once every 12 seconds. Incidents ahead are refreshed every minute.

### Place search follows the phone

Every place field (Map "Where to?", Trips From and To, the Ask bar and spoken commands) ranks by the phone's position. Suburbs the app carries show at once, nearest first; the server's stations, streets and places (within 60 km first) merge in behind them. A suburb more than 250 km away, such as Wynyard, TAS for a traveller in Sydney, drops below the server's nearer results and says "about 940 km away", so Wynyard Station comes first. While the server is still answering, the list says "Looking for stations, streets and places near you…". The search runs again the first time the phone says where it is.

## Profile: saved on purpose, used by Nearby and Drive

Profile opens with **You and your car**: your name, your car, its fuel, tank size in litres and consumption. The car is picked as you type from the makes and models sold in Australia (about 490 across 65 brands, bundled in the app, from Abarth to Zeekr including the newer Chinese brands such as BYD, Chery, Jaecoo, Omoda, GWM, Deepal, Leapmotor, XPeng and Zeekr): "jae" offers every Jaecoo, "corolla" offers Toyota Corolla; anything else can still be typed in full. Below are food on your trips (first choice, other cuisines, diet, and a budget a meal as a dollar amount: it is turned into the price band places are rated in, up to $20 is $, up to $40 is $$, up to $80 is $$$, and a place that does not say its prices is still suggested), the Opal card, display, Ask MoveAU, navigation and reports. Edits go into a draft; a **Save profile** bar appears above the tab bar with Save and Discard, and says "Profile saved" once saved. Nothing changes until it is saved, and what is saved stays until it is changed and saved again: in the phone app it is kept in the app's own storage as well as the web view's, so it comes back even if the system clears web storage. When the app opens (and when it comes back after half an hour or more away) a strip under the top bar says "Good evening, Manan. Welcome back." with the live clock, by the time of day in Sydney, for ten seconds; Nearby's greeting follows the same live clock. Everything stays on the phone: the name and car are never sent anywhere; food preferences and the Opal card go only with a trip or a question.

Nearby follows the saved profile and says so: the greeting uses your name, the fuel card prices a full tank of your fuel for your car ("From your profile: your Mazda CX-5, a 58 L tank of U91 at 8 L/100 km"), and the food card says "From your profile: Indian first, then Italian and Pizza · vegetarian · up to $$", or that no food preferences are saved yet. The Drive tab's fuel cost for a route uses the same car.

### Saved: favourite restaurants

The Saved tab has **Favourite restaurants** above the car parks and fuel stations. **Find a restaurant anywhere in Australia** searches by name with the phone's rough position ranking nearby ones first; a star saves one. The search runs over **Google Places** (practically every restaurant, cafe and takeaway in Australia) when the server has `ENABLE_GOOGLE_PLACES`, `GOOGLE_MAPS_API_KEY` and the paid-API guard set (see the Render notes), and over **OpenStreetMap** (Photon, eateries only) otherwise or whenever Google is off, over its monthly cap or down. OpenStreetMap only knows the restaurants volunteers have mapped, so a chain's newer branches can be missing there; Google is the complete list. A saved restaurant shows its address, and tapping it opens Directions to it on the Drive map. Favourites stay on the phone; only the typed name goes to the server. OpenStreetMap has no offers, discounts, prices or ratings, and MoveAU shows none rather than invent them.

## Drive tab: driving only. Public Transport tab: everything else

The tab bar reads **Drive**, Nearby, **Public Transport**, Saved, Profile. In the code and in these notes the first two are still the map tab (`#map`) and the Trips tab (`#trips`): only the words on the tabs changed, so saved links and the screens behind them are the same.

Directions on the map are for **driving**: the fastest and shortest routes, the fuel for the route (the route's kilometres, your car's consumption from Profile and the current price nearby) plus "tolls?", because tolls are not known, incidents, cameras and turn-by-turn guidance. Public transport, Park&Ride, walking and cycling moved to the **Trips** tab. A spoken "navigate to Parramatta by train" or "switch to walking" on the map opens the Trips tab with that destination.

The Trips tab has its own layout, not a timetable. Under From, To and Leave now / Leave at / Arrive by (places search as you type, suburbs instantly), a pill says how many **alerts** touch the trip and unfolds them on tap. Then:

**From and To start blank** every time the tab opens, and go blank again as soon as a trip is on the board, so the traveller picks the suburb, station or stop they mean for the next trip. To offers nothing until the traveller types (My location is a start, never an end, so only From offers it). Nothing is planned until both are picked (a destination asked for on the map or spoken still plans from My location at once). Refresh re-plans the trip on the board.

**The station is always offered.** The server asks Transport for NSW's stop finder twice for every search: once for everything (suburbs, streets, places, stops) and once for stations and stops only, so "Scho" carries Schofields Station even when streets and places named School outrank it; among the stops, stations go ahead of bus stops. Transport for NSW answers nothing for some short prefixes ("Scho" gives nothing, "Sch" and "Schofi" do), so OpenStreetMap's railway stations are offered too, named as stations ("Schofields Station"); a station picked that way has its stop id looked up on the server when the trip is planned (by name, within 600 m), so station to station still means the stop itself. The app keeps twelve results, so a station listed late is not cut. The Trips tab then ranks stations and wharves first, then stops, then streets and places, then suburbs.

**Station to station is literal.** When both ends are a station or stop picked from the search (Victoria Cross Station → Tallawong Station), the planner is asked by Transport for NSW stop id, and only journeys that board at the first stop and alight at the second are shown: direct services first, the next three by departure. A metro plus bus plus walk that ends at a nearby street stop is not offered, and neither are Park&Ride, Walk or Cycle. When no such service runs, the board says so instead of showing journeys through other stops. A suburb or address at either end keeps the full answer: every way to go, with changes and walks.

**Every journey row carries a mode sign** for each ride, in order: the kind of service as an icon and a word plus its line, "Metro M1", "Train T1", "Bus 732", "Ferry F1", "Light rail L2", so a train and a metro are never mistaken for each other.

- **Next**, one big card: the minutes until the next journey leaves ("Now", "9 mins", ticking every half minute), **when to set off** ("Leave by 7:52: 6 min walk to Schofields Platform 1"), a **journey strip** whose segments are as wide as each leg's share of the time (walks grey, waits hollow, rides in Sydney's line colours: train orange, Metro teal, bus blue, light rail red, ferry green), the time and platform at each end, the real-time status (**On time**, **N min late**, or **Real-time data unavailable** when TfNSW does not track the service), the journey time, changes, minutes of walking, the Opal fare, and labels (Quickest, Cheapest, Direct, Least walking, All tracked, Trackwork / Avoids trackwork). "Every leg, platform and time" unfolds the legs as a timeline: "Schofields Platform 1 · 7:58", the line and direction, its own status, "Central Platform 16 · 8:51", walks by length and "4 mins wait" between services.
- **Later, and why you might wait**: the other journeys as compact rows with the departure time and countdown, the same strip, arrival, duration, changes and fare, the lines and status on the right, and a line in green saying when a later one beats the next: "arrives 8 min earlier", "no changes", "saves $1.00", "7 min less walking".
- **Other ways to go**: Park&Ride (with the car park's spaces), Walk and Cycle with their times and costs; driving is never listed here.

### Ride it in 3D

Every journey on the Trips tab has a **Ride it in 3D** button (on the Next card, on each later row, and on Walk and Cycle under Other ways to go). It opens a full-screen 3D view of that journey: the map tilts, the buildings stand up, the route is drawn in the line's colour (walks dashed), each stop or change is marked, and a caption names the leg underway with its times and platform. Driving is never offered here: the Map tab owns driving.

**Live** is the default and follows the phone. Each position fix is snapped onto the journey's line, the camera sits where the traveller is and faces the way the line goes there, and the view moves only as the train, metro, bus, ferry, light rail, walk or ride really moves. Under the leg, a green line says what is next: "Next: Central Platform 16 · 1.2 km · about 2 min" (the minutes from the phone's own speed, or the leg's pace when the phone gives none). A phone further from the line than its accuracy allows for (40 m on foot, 90 m on rail or bus, 250 m on a ferry, or 2.5× the reported accuracy) is shown where it really is, facing the phone's heading, with "You are 350 m from this journey's route" in amber. Within 40 m of the end it says "You have arrived". With location refused, Live explains and offers the preview instead. Nothing is simulated in Live and nothing is sent anywhere: the position stays on the phone.

**Closing it:** the cross at the top left, the cross in the panel, pulling the panel's handle down, or Escape on a keyboard. The ride is drawn above the app's top bar and tab bar.

**Preview** replays the route at the planner's own times, with play and pause, a scrubber and 1×, 2× or 4× (a minute of travel in 1.5 seconds at 1×), for seeing the way before setting off.

The route comes from the leg paths Transport for NSW returns with each journey (thinned to at most 120 points a leg) and, for Walk and Cycle, from the router's geometry. When a leg has no path, the ride runs straight between the leg's ends and says so in the caption; the demo network has no paths, so every demo ride is straight lines.

Platforms are exactly as TfNSW names them (stand or wharf for buses and ferries) and left out when it names none. The last five trips planned are kept on the phone only (never sent anywhere) and offered as one-tap chips above the board; a trip from "My location" is looked up afresh when picked. Public transport trips are not guided turn by turn.

**Trackwork.** A journey whose alerts mention trackwork or replacement buses is marked **Trackwork**, and the other journeys that avoid it are marked **Avoids trackwork**: a train, a metro, a bus or a different line, each with its own fare, so the traveller chooses. Nothing is chosen for them. This depends on TfNSW publishing the alert on the journey; weekend trackwork normally is.

### Something to eat

**Nearby** shows **three places to eat within a short walk** of where you are, open now, matching the diets and cuisines in Profile (first choice first), each with a Directions button; the Preferences button opens Profile. The card is hidden when **Food on your trips** is off. When OpenStreetMap's servers cannot be reached, MoveAU's server reuses its last answer for that spot for up to a day, and says plainly when it has none.

With **Food on your trips** on in Profile, a driving route shows **three places to eat on the way** (within about 500 m of the road, between 10% and 90% of the way, matching the diets and cuisines in Profile, first choice first), and while you drive MoveAU says "Coming up in 2 km: Name, why" about 3 km before each, once, never over a turn or a camera warning. For public transport, Park&Ride, walking and cycling the three places are **near the destination** instead. Places come from OpenStreetMap (© OpenStreetMap contributors, ODbL): OpenStreetMap has no ratings or prices, so none are shown, and opening hours and diet tags are only as complete as mappers made them. The diet and cuisine preferences stay on the phone and travel only with the trip request; the server logs counts, never place names or positions.

### Voice commands

The **microphone button** beside "Where to?" at the top of the map (and above the bottom bar while navigating) and the microphone in Ask MoveAU take a spoken request and act on it. Quick phrases are handled on the phone at once:

| Say | MoveAU does |
| --- | --- |
| "Take me to Chatswood", "navigate to Parramatta" | Finds the place and opens driving Directions; while already driving, guidance starts straight away |
| "Navigate to Parramatta by train", "switch to walking", "go by train" | Opens the Trips tab with that destination: public transport, Park&Ride, walking and cycling live there |
| "Fastest route", "shortest route" | Changes the route preference |
| "Start", "stop navigation", "cancel the trip" | Starts or ends guidance |
| "Repeat", "what's next" | Says the next turn again |
| "How long", "when do I arrive" | Says the distance, minutes and arrival time left |
| "Take the faster route", "keep this route" | Answers a faster-route offer |
| "I'm hungry", "food on the way" | Says the next places to eat on the route, or the three at the destination |
| "Fuel", "petrol" | Says the fuel price nearby and points to Nearby |
| "Mute", "unmute" | Turns the spoken directions off or on |

Ask MoveAU reads a trip the way people say it: "reach Parramatta from Schofields", "leave Schofields", "when do I need to start", and a stop on the way ("a 10 minute break at Seven Hills", "stop at Blacktown for 15 minutes", "via Blacktown"; "7 Hills" is Seven Hills). "Reach at 10 tomorrow" is an arrive-by time even when "leave" is also said. With a stop on the way it plans two legs from the server: the last leg to arrive by the time asked, then the first leg to reach the stop before the break, and answers "Leave Schofields at 9:02 am, reach Seven Hills about 9:23, leave again at 9:35, arrive Parramatta about 9:57", with both legs' fares added.

On the Trips tab, place suggestions put stations and wharves first, then bus and light rail stops, then streets and places, and the suburb last, because that tab plans everything but driving. The Map tab keeps its own order.

Anything else goes to Ask MoveAU, which answers aloud and acts on a trip or a food preference it understood ("I'm vegetarian now" updates Profile). Ask MoveAU understands with its built-in rules, or with Claude (Anthropic's `claude-opus-5-5`, the most capable current model, with server-side fallbacks) when the server has `ENABLE_AI_ASSISTANT`, `ENABLE_PAID_APIS`, a budget and `ANTHROPIC_API_KEY` set. Speech recognition is the phone's own (en-AU); nothing is recorded or sent until the button is tapped, and the heard words go to MoveAU's server only, never to a third party from the phone.

**The voice that answers.** The phones' built-in voices sound robotic. When the server has a voice key (`ENABLE_SPOKEN_VOICE` with `GOOGLE_TTS_API_KEY` or `ELEVENLABS_API_KEY`, plus the paid-API guard; see the Render notes), answers, voice-command replies and the driving prompts are read by a **natural neural voice** made on MoveAU's server (default: Google's Australian `en-AU-Chirp3-HD-Aoede`), fetched as MP3 and played in the app. Only the words of each answer are sent to the voice service: never the location, the account or the device. Each sentence is cached on the server and on the phone, so "Starting directions to Central" is bought once. If the server voice is off, slow, or out of its monthly allowance, the phone's own best voice reads instead, without a gap in the conversation. Profile → Voice shows which is reading; "This phone's own voice" keeps to the phone. Until the key is set on Render the app says so there, and the tip about downloading a Premium voice still applies. CarPlay and Android Auto are not built: in a car, use the phone's microphone or a Bluetooth microphone.

### Where the data comes from

| What | Source | Notes |
| --- | --- | --- |
| Routes and turn instructions | The public Valhalla server run by FOSSGIS (`valhalla1.openstreetmap.de`), OpenStreetMap roads | Free, no key, run by volunteers, with a usage limit. MoveAU's server asks it, not the phone, and allows each phone 40 route requests a minute. **Not tested for heavy use;** a paid or self-hosted router is needed before many people use MoveAU. It doesn't know live traffic: times are typical times. |
| Place search | Transport for NSW's place finder (suburbs, stations, stops, streets and landmarks in NSW), then Photon (`photon.komoot.io`, OpenStreetMap places in all of Australia) | Both are asked at once and either is enough; results search as you type from 2 letters, in Directions and on the Trips screen. What you type is never logged. Photon ranks results near you first; your position is rounded to about 1 km before it leaves MoveAU's server. Photon could not be reached from Render on 8 Dec 2026, which is why TfNSW was added. |
| Incidents on the route | Transport for NSW Live Traffic hazards, from MoveAU's own database | Read fresh for every route request and kept if within 150 m of a driving route (60 m walking or cycling). NSW only. |
| Speed and red-light cameras | Transport for NSW's NSW Speed Cameras dataset (CC BY 4.0): copies in the repository, refreshed weekly from the Open Data Hub | A camera within 45 m of the route line counts. Mobile camera roads are matched by street name against each step of the route. NSW only; no direction given. |
| Suburbs and postcodes | The Australian Postcodes table (matthewproctor.com), a copy in the repository | 18,076 suburbs with positions; answers at once. |
| Shortest route, closure avoidance | Valhalla's `shortest` costing option and `exclude_locations` | Sent by the server when the app asks for Shortest or lists closures to avoid. |
| Map tiles | OpenFreeMap (`tiles.openfreemap.org`) | Free, no key. |
| Every way with its cost | MoveAU's trip briefing: TfNSW Trip Planner journeys with Opal fares from TfNSW's fare tables, fuel from NSW FuelCheck prices and the car in Profile | Tolls are not known. Fares are estimates from the published tables, not what Opal charges on the day. |
| Places to eat | OpenStreetMap through the Overpass API (`OVERPASS_URL`: `overpass-api.de`, then the `overpass.kumi.systems` and `overpass.private.coffee` mirrors when one fails; overpass-api.de refused connections from Render on 8 Dec 2026), cached an hour per square kilometre | Free, ODbL, attribution shown. Public Overpass servers have fair-use limits; heavy use needs an own copy. No ratings or prices. |

The router and Photon can be swapped on the server (`VALHALLA_URL`, `GEOCODER_URL`) without an app update.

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
- Live traffic in route times (the router uses typical speeds). The better-route check therefore reacts to reported closures, not to congestion.
- Camera warnings and better-route offers on a real drive: tested with unit tests of the timing rules and the server's matching, not on the road.
- Live fares from the TfNSW Trip Planner: it answered with journeys and real-time legs on Render on 8 Dec 2026, but its fare tickets list was empty, so fares show as unknown.
- Some line names on the yellow dots. MoveAU turns Sydney Trains route codes (for example `BMT_…` to Blue Mountains Line) and the Metro code `SMNW` into line names. The server logs the route-code prefixes it receives at start-up (`check: vehicle-fields`, counts and public route codes only). On 8 Dec 2026 the live feed sent 300 vehicles; the trip descriptions matched the line codes MoveAU names (for example an `ESI` train running Cronulla to Bondi Junction). `T3` and `T6` are shown by number only, and `RTTA` and `CTY` (14 vehicles) aren't named because their meaning isn't confirmed: those show the trip description instead. Positions report a heading only for Metro, and how full for about half the services.
- Tapping the dots and lines on a real phone (checked in a phone-sized browser with demo data).
