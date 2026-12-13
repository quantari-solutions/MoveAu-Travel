# Map, navigation, updates and problem reports

How the phone app's map, turn-by-turn directions, in-app updates and **Send report** work, and what each depends on. Added on 8 Dec 2026.

## The opening

When MoveAU starts fresh it plays a 15-second opening (changed on 12 Dec 2026). It starts with a journey through every way MoveAU moves people, drawn as a 3D street-level scene: a traveller walks up to a car on a city street at night and gets in; the car pulls away and a Sydney double-deck train draws into a station platform, which the traveller boards; then a metro at an underground station with platform screen doors; then a light rail stop under its wire; then a ferry at a wharf; and the ferry docks in a waterside suburb, where the traveller steps off onto the wharf under falling rain, with drops ringing the water. A caption and a row of six dots say which leg is playing. Then the Quantari Signature style TheatreSync uses takes over on top of the scene: the breathing gold glow, the Quantari mark turning into place in three dimensions with a light sweeping across it, "QUANTARI SOLUTIONS PRESENTS", the MoveAU title blooming in, the line, the tagline, one slow swell and a fade. A tap ends it at any point. It plays again when the app comes back after 30 or more minutes away, never on a quick switch, and on every device whatever its Reduce Motion setting (it is the app's signature, runs on its own clock, and a tap ends it). Profile, About, **Play the opening** replays it. It is drawn by the app, not a video: the journey is real 3D (from 13 Dec 2026), rendered with WebGL through three.js (`apps/web/src/introWorld.ts`, with the models in `models3d.ts`, the timing in `introScene.ts` and the words in `introTimeline.ts`, driven by `Intro.tsx`): a sky light and a low sun with soft shadows, rounded car bodies with a clear coat that catches the light, glass, lit windows, street lamps, a water shader at the wharf with waves, the lamp's glitter and rain rings, falling rain, and a camera that dollies along each leg, at the standard of a navigation unit's 3D view. A phone that cannot give the app WebGL gets the earlier flat drawing of the same journey instead (`introDraw.ts`), so the opening never fails. The canvas is sized at the screen's own pixel density (up to 2 pixels per point for the 3D scene, so HD on a phone) and drawn by `requestAnimationFrame`, which runs at the screen's refresh rate: 60 frames a second on a 60 Hz phone, 120 on a 120 Hz one. Each frame is recomputed from the clock, so a slow phone drops frames rather than slowing the story down, and battery saver cannot cut it short.

## The map

The app opens on a full-screen map.

- **Basemap.** OpenFreeMap's vector tiles (OpenStreetMap data, free, no key), drawn by MapLibre. The map carries no credits box; the OpenFreeMap, OpenMapTiles and OpenStreetMap credit is in Profile, About, as the OpenStreetMap licence requires a credit the user can find. The street map is **light** even when the app uses the dark theme, because the dark map was too hard to read; Profile, Display, Map, **Match theme** gives a dark map instead. If the tiles can't be loaded within 12 seconds the map switches to MoveAU's own simple style, so it never stays blank.
- **One search.** On the map, the top bar shows only the name, Refresh and the LIVE pill; the map's own **Where to?** search is the place to search. Ask MoveAU is in the top bar on the other screens.
- **Your location.** MoveAU asks for precise location once, then follows the phone's GPS about once a second while the app is open. You show as a blue dot with an accuracy circle and, while moving, a cone in the direction of travel. It stops when the app goes to the background; MoveAU doesn't track you in the background.
- **Locate button.** Tap once to centre on you and follow; again to turn the map with your heading (compass); again to stop following. Dragging the map stops following too.
- **Layers.** The chips at the top switch Parking, Fuel, Traffic and Transport on and off. What is shown is fetched for the part of the map on screen and refreshed while you look at it.
- **Standard and accessible bays.** With Parking on, a second row of buttons splits it: **Standard bays** are the car parks with live counts; **Accessible bays** are the accessible (disabled) bays mapped in OpenStreetMap, as blue wheelchair pins with the number of bays mapped ("?" when the map says there are some but not how many). Tap one for the car park's name, how many of its bays are accessible, whether a fee applies where that is mapped, and Directions. No connected feed counts accessible bays: Transport for NSW's Car Park API counts standard bays only, and the Melbourne sensors say whether a bay is taken, not what kind it is. So the accessible side shows where the bays are, never whether one is free, and every screen says so. The car park sheet carries the same line for standard car parks ("12 accessible bays mapped on OpenStreetMap · no live count", or "not counted by this source"). The same split is on Nearby's **Parking near you** card, and the switch **Accessible parking first** in Profile (You and your car) opens both on accessible bays for a Mobility Parking Scheme permit holder. A permit must still be displayed; OpenStreetMap only knows the bays mappers have recorded.
- **Tap anything for details.** Everything MoveAU draws on the map opens a details sheet when tapped; a tap on empty map closes it, and so does switching that layer off. The **Key** (bottom left) says what each mark means.
  - **Car park pin:** spaces now, when it was updated, price, eligibility, the estimate for your arrival time, Save and Directions. Where Transport for NSW reports the car park in zones (levels, decks or areas), **Where the spaces are** lists each one with its free spaces and a bar, so you know which level to head for before you turn in. **3D view** flies in close over the car park (zoom 19, tilted) and, in NSW, lays a real **aerial photo** under the street names: NSW Spatial Services' public imagery (CC BY 4.0), in which the painted bays can be seen; the map's zoom limit is raised so a pinch goes in further. The buildings around the pin are lifted from the map data (OpenStreetMap heights, the ones within about 90 m in gold) over the photo, and the count or the levels list stays on screen; **Flat view** or the back button returns to the normal map. The photo is not live: it shows the layout and the bays, not which bay is free right now. Where the car park reports its levels, the 3D view stacks one slab per level over the pin, coloured by how free it is (green, amber, red; grey when unknown), labelled with its free count where the basemap's font is available, and the panel and the sheet both lead with **Head for Level 2: 62 free, the most of any level** (or *Every level is reported full right now*), so a driver turning in knows which ramp to take.
    - Limits, stated in the app: no connected source counts single bays in NSW, so the app shows the level, not the bay. TfNSW's Car Park API gives one count per zone (and one for the whole car park where it has no zones). The City of Melbourne bay sensors do report single bays, in the Melbourne CBD only: each sensed bay is drawn as its own small pin reading **free** or **taken** (or **?**), so there the app does show the bay itself. There is no live satellite or camera picture of a car park in any open feed; the 3D view is the mapped building shapes, not a photo. Outside NSW no open high-resolution aerial imagery is wired in yet, and the view says so; the schematic map style has no building shapes, and the view says that too.
  - **Fuel pin:** every fuel the station sells (E10, Unleaded 91, Premium 95 and 98, diesel, premium diesel, LPG, as the station reported them to FuelCheck), your own fuel from Profile first and highlighted, the price now, the next price when one is announced, and when each was reported. A price is marked out of date only after a week without a report, because a FuelCheck price stays in force until the station reports a change. Save and Directions.
  - **Incident diamond:** what happened, road and direction, closure, when it started and the clearance time if the source gives one.
  - **Transport icons:** a live service from Transport for NSW's positions, drawn as its kind's own symbol (train, metro, bus, ferry, light rail, coach) in a disc of its kind's colour, so a train and a metro are told apart by the symbol as well as the colour: **yellow** trains (Sydney Trains and NSW TrainLink), **teal** Metro, **blue** buses (Sydney and regional NSW), **green** ferries (Sydney Ferries and Manly Fast Ferry), **red** light rail (Sydney L1 to L3, Parramatta, Newcastle), **purple** coaches. Tapping one shows who runs it, the line (Sydney Trains and Metro) or the trip's description, speed and heading, how full it is when the feed says, whether the position is live GPS, estimated or out of date, and the route code. **Follow on the map** keeps the camera on it as it moves; dragging the map or the locate button stops following. A faded icon is an estimated or out-of-date position.
  - **Satellite view (Profile → Map → Satellite, or the layers button on the Drive map):** the aerial photo under the street and business names, as Google Maps' satellite layer reads: the painted land, parks and buildings are hidden, roads stay as pale lines, and every label turns white with a dark halo. The photo is NSW Spatial Services' public imagery (CC BY 4.0), so outside New South Wales the app says *No aerial photo here yet* and the street map stays; no other state's imagery is wired in.
  - **Your car while you drive:** once the phone moves at driving pace (2.5 m/s and up) with a heading, and is not on board a train or bus, the blue dot gives way to a 3D car in the colour chosen in Profile (from 13 Dec 2026 a real lit model: rounded body with a clear coat, glass, grille, mirrors, head and tail lamps, wheels that roll with the distance driven, and a soft shadow on the road; drawn into the map's own WebGL by three.js, `apps/web/src/carLayer3d.ts`, about 3.5 times life size close up and up to 10 times zoomed out so it reads at a glance), turning the short way round to the heading and gliding with the same motion as the dot, like the vehicle in a Garmin or TomTom unit. Tilt the map to see it stand up and the light move over the paint. Once the phone has been driven, the car stays through red lights, queues and stops (13 Dec 2026): for the whole of a navigation, and for ten minutes after the last driving-pace fix otherwise, so a stop never turns it back into the dot. Stopped, or on foot, the dot comes back. Stopped, or on foot, the dot comes back. The colour stays on the phone.
  - **Moving, and as a body:** between the feed's reports (every 15 to 30 s) each service is moved on at its reported speed and heading about twelve times a second, so a train glides along the line instead of jumping; a report older than a minute and a half, an estimated position or a stationary service is left where it was reported, and nothing is run on more than 2.5 km. Zoomed in close (zoom 13.5 and beyond), each service is also drawn as a 3D body in its colour, the typical size of its kind, pointing the way it travels: a Sydney train about 160 m long, a metro 130 m, a light rail 33 m, a bus 12.5 m, a ferry 35 m with a bow. Tilt the map (two fingers) to see them stand up. The sizes are typical, not from the feed: the feed does not say how many carriages a train has.
  - **Riding it:** when the on-board strip names the service you are on, the blue dot rides its drawn body (the phone's own fix no longer pulls it off the train in a cutting or a tunnel) and gets a teal ring, and a note under the layer chips says *You're on board T1 North Shore Line · 63 km/h* with **Ride along**: the camera tilts in behind the service and stays on it as it moves, with no sheet in the way; tap again, drag the map or the locate button to stop. This tracks you; it never tracks other people, and nothing about the ride leaves the phone except the rounded box the positions are fetched for.
  - **Choosing kinds of transport:** with Transport on, a second row of buttons (Trains, Metro, Buses, Ferries, Light rail, Coaches) shows or hides each kind; the choice is kept on the phone. Trains and Metro move every 15 seconds, buses, ferries and light rail every 30 seconds, and regional services every few minutes. When the map is zoomed out over a busy area, it shows the 1,500 services nearest the middle of the screen and says to zoom in for all of them.
  - **Coloured traffic line:** the road, speed now, the usual speed when the road is clear, and the percentage of the usual speed.
  - **Blue dot (you):** how accurate the position is, whether you are moving, when it was updated, and a shortcut to Nearby.
- **Lists elsewhere open the same details.** Saved car parks and fuel stations open on the map (fuel stations saved before 8 Dec 2026 have no location kept: tap opens the map, save again to fix). Transport alerts on Nearby and incidents under a Directions route open in place with the full text, lines, and from and until times. Food places on a trip briefing have a Directions button.
- **Refresh.** The round-arrows button at the top right brings everything up to date for where you are now: it gets a new position fix, centres the map on you, and fetches again every live layer (parking, fuel, traffic, transport), Nearby, the car park or fuel station that is open, an arrival estimate that is open, a trip briefing that is shown (from your new position if it starts at My location), and the update check. It spins until those requests finish (at most 20 seconds), then says "Updated".
- **Switching features.** The tabs along the bottom are Map, Nearby, Trips, Saved and Profile. The phone's back button always returns to the map.
- **On board.** When the phone keeps pace with a live service, a strip under the top bar says so on every screen: the kind's icon, "On board Train T1 North Shore Line" and the phone's speed. It is worked out on the phone (`apps/web/src/onboard.ts`): while the phone moves faster than walking pace, the live positions within about a kilometre are fetched every 12 seconds (a rounded box, never the exact spot), and a service counts only when its reported position is within the kind's distance (350 m for trains and metro, 150 m for buses), its speed is within the allowance of the phone's, and it is heading the same way; the same service must match twice in a row before it is shown. Speed alone never names a service, because a car beside the line moves at train speeds too. A tunnel or a late feed does not end the ride (five misses do); standing still for four minutes does. It needs the live server and a position feed that tracks the service: where Transport for NSW's positions are estimated, or a service is not in the feed, nothing is shown.
- **Fuel savings calculator.** "Is a cheaper servo worth the drive?" is on Nearby, folded under the fuel prices; it is no longer on the Public Transport tab, which plans trips only.

## Directions and navigation

Tap **Directions** on the map (or **Where to?**, or Directions on any car park or fuel station) and search for a place. **Suburbs appear instantly**: the app carries every Australian suburb and postcode (18,076 rows, the same list the server uses; a suburb listed under a post-box postcode as well, like Kogarah 1485 and 2217, shows once), so "Schof" shows "Schofields, NSW 2762" the moment it is typed, with no network; the server's stations, streets, addresses and places merge in behind them as they arrive (the server is a free one that can take a moment to wake). The same happens in Trips' From and To fields and for a spoken destination, so a trip to a suburb never waits on the server; if the server does not answer at all, the suburb is still offered. MoveAU shows up to three driving routes (one for walking or cycling) with time, distance, the live incidents and the speed cameras on each. Pick one and tap **Start**. Spoken guidance lines wait their turn (13 Dec 2026): a turn being read out is never cut off by the next line, so "turn right onto Aerodrome Drive" finishes before "at the roundabout, take the first exit" begins. Up to three lines wait; an older waiting line gives way to a newer one.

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
- **Other ways to go**: Park&Ride (with the car park's spaces), **Taxi or lift to the station** (a taxi, rideshare or a lift to a station on the way, then the live journey from it; the taxi fare is shown as unknown, never invented), Walk and Cycle with their times and costs; driving is never listed here.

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

While listening, the microphone button turns red and keeps its microphone with three moving sound bars under it, in the Ask bar and on the map; tapping it again stops listening. It no longer shows a stop square.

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
| Place search | Transport for NSW's place finder (suburbs, stations, stops, streets and landmarks in NSW), Photon (`photon.komoot.io`, OpenStreetMap places in all of Australia) and, when the server has it switched on and keyed (see the Render notes), **Google Places** Text Search: practically every business, shop and landmark in Australia, every branch of a chain, nearest you first, a suburb typed after the name ("koala living marsden park") picking that branch. Google is asked from 3 letters and each search is cached a day | All are asked at once and any one is enough; a place whose name answers what was typed comes before a suburb or street that only sounds like it, and matches come nearest first; results search as you type from 2 letters, in Directions and on the Trips screen. What you type is never logged. Photon ranks results near you first; your position is rounded to about 1 km before it leaves MoveAU's server. Photon could not be reached from Render on 8 Dec 2026, which is why TfNSW was added. |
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

## Stops in search results (12 Dec 2026)

Every search list (Drive search, Directions, Public Transport) shows a station or stop with the icon of what stops there, in that mode's map colour: a train for train stations, the Metro mark, a tram for light rail, a ferry for wharves, a bus for bus stops, a coach for coach stops. The line under the name says it in words ("Train station · also bus", "Bus stop", "Ferry wharf"). The modes come from Transport for NSW's stop finder (its product classes for each stop); places from OpenStreetMap or Google use their own kind (bus_stop, ferry_terminal, tram_stop) and, for a plain "station", the name ("… Wharf", "… Light Rail", "… Metro"). Suburbs and other places keep a pin; fuel, food and car parks get their own icons.

## Share your live location (12 Dec 2026)

- **Start:** the share button on the Drive tab (or "Share live location" in the sheet for your blue dot). Choose 15 min, 1 hour, 4 hours or 8 hours, then the phone's share sheet opens so you pick who gets the link: Messages, WhatsApp, email or any app. On a browser without a share sheet the link is copied.
- **While sharing:** a green "Sharing your live location until …" note sits on the map, with Manage to send the link again or stop. The phone sends its position every 5 seconds, or sooner after moving 20 m, while MoveAU is open.
- **What the contact sees:** the link opens `https://moveau-api.onrender.com/#share/<id>` in any browser, no app needed: a map with your dot, "Live now" or "Last seen 4 min ago", how accurate it is, your speed when moving, and when sharing ends. When you stop or the time runs out it says "Sharing has ended" and the dot goes.
- **Privacy:** only position, accuracy, heading and speed are sent; no name, contact, car or profile detail. The server keeps just the latest position, in memory (never the database), and deletes it at once when you stop or the time is up. The link is 128 random bits; only your phone holds the token that can update or stop it. The id sits after `#`, so it never reaches a server log, and the API logs the path as `/share/:id`.
- **Limits (honest):** sharing sends while MoveAU is open on screen; with the app closed or the phone locked, contacts see when you were last seen. A server restart (the free Render server sleeps when idle and restarts on deploys) ends every share; contacts then see "Sharing has ended". Background sending and picking contacts inside MoveAU are not built.

## Stops on a drive (12 Dec 2026)

- In Directions, when driving, **+ Add stop** opens the search with quick kinds (Petrol, Restaurants, Coffee, Supermarket, EV charging). Up to 8 stops. Each stop shows its letter (A, B, …) on the list and on the map, and can be moved up or down or removed.
- The route goes through the stops in order (Valhalla `break` locations). The panel shows **Total trip: time (distance) with N stops**. While navigating, the bar shows **Next stop**, and on arrival MoveAU says "You've reached X. Next stop, Y."
- With stops, only one route is offered: the routing server gives no alternatives through via points.
- By voice: "On the way, find me an Indian restaurant", "I need petrol on the way" or "Add a stop at Woolworths". MoveAU searches ahead along the route (about 3 km and 15 km ahead), picks the match closest to the route that is still ahead, adds it as a stop in route order, and says how far off the route it is. With no route yet, it goes to the nearest match. "Find somewhere for coffee" with no route words stays a food question.

## Voice on iPhone Safari (12 Dec 2026)

- Safari's recogniser returns nothing in continuous mode, so on iPhone and iPad MoveAU listens for one sentence and lets Safari end it at the pause.
- If nothing is heard for 8 seconds, listening stops and MoveAU says "I didn't hear anything. Tap the microphone and speak straight after the tone, or type." It no longer stays stuck on "Listening…".
- MoveAU's own voice is held while the microphone is open, so spoken directions are not picked up as a command.
- With Directions open, the microphone is the first button on the right, above the route panel.
- Not checked yet on a real iPhone. The browser check used a stand-in recogniser.

## Search results in the order you scan them (12 Dec 2026)

- First the places actually named for what you typed (the whole name, or its start), then places where every typed word starts a word of the name or address.
- Within those, **driving** (the map's search) puts the business or place first, then stations, then suburbs; **public transport** (Trips tab and the routine's Home and Work) puts stations and stops first, then suburbs, then places. The nearest comes first within a kind.
- A provider's loose guess that matches nothing typed ("Koala" bringing Kogarah) is dropped whenever anything matched; it is shown only when nothing else is.
- Clearing the search with Safari's own clear button now clears the results too.

## Ratings on places to eat (12 Dec 2026)

- A restaurant, cafe or other business from Google shows Google's rating as a word: **Excellent** above 4.8, **Good** from 4.0 to 4.8, **Moderate** below 4, with the stars and how many people rated it. Nothing is shown when Google gave no rating; MoveAU never invents one.
- Ratings come from Google's dearer answer, so the server asks for them only within `GOOGLE_RATINGS_MONTHLY_SEARCHES` a month (default 900, under Google's 1,000 free), then carries on without them.

## My routine: the morning plan (12 Dec 2026)

- Profile › **My routine**: the days you work (tap the letters), the time to be at work, how long you need to get ready, Home, Work, and how you go (best way, public transport or drive).
- From those MoveAU plans the next working morning from the live Transport for NSW planner: **wake** (leave less the ready time), **leave**, the ride ("T9 Train from Epping 8:10 am, arrive Town Hall 8:41 am") and **arrive**, taking the latest service that still arrives 5 minutes early. Driving uses the road time plus 5 minutes.
- On iPhone and Android the phone sets a **Wake up** and a **Time to leave** notification for that plan, which fire with MoveAU closed. The plan and the alerts are remade each time the app opens and whenever the routine changes. In a browser the plan is shown only.
- The routine stays on the phone. Only Home and Work positions and the arrival time go to the server, as one trip to plan; the days and the names of the places never do.
- Not yet: a mixed route by taxi or lift to a station (planned), and the alerts have not been tried on a real phone.

## The map's buttons (12 Dec 2026)

- The yellow Directions button is gone: the search bar opens Directions. The right-hand stack is share, map style and locate.

## Taxi or lift to the station (12 Dec 2026)

- A mixed way on the Trips tab for when the walk or bus to the station is the slow part: a taxi, rideshare or a lift to a station on the way, then public transport from it. Four minutes are allowed for the pick-up.
- The stations tried are where the journeys Transport for NSW found first board a train, metro, light rail or ferry after a walk or bus of eight minutes or more, and the stations of Park&Ride car parks on the way (a taxi needs no space). Each must be at least 1.2 km from the start and on the way. The best is the one that arrives soonest, or for "arrive by" the one that lets you leave latest.
- The taxi fare depends on the operator and the time, so it is shown as unknown and the way's total reads "Opal fare + taxi?". A lift from someone is free.
- Only with live Transport for NSW data; in sample-data mode the way says so.

## History tab (12 Dec 2026)

- The Nearby tab is gone. In its place, **History**: every trip planned and every drive started, newest first, grouped by day ("Today", "Yesterday", then the date). A trip is remembered when the Trips board plans it and when Directions finds a route; the last 300 are kept.
- Tap a row to plan it again: a drive opens Directions, anything else the Trips board. The × on a row forgets that trip; **Clear history** forgets them all.
- History stays on the phone (`moveau.history.v1`). Nothing of it is sent anywhere.

## Trips with more than one place (12 Dec 2026)

- Ask MoveAU, typed or spoken, now plans a day with several stops: "Take me to Chatkazz in Harris Park, then from there to Bondi Beach", "plan my trip: Westfield Parramatta, then Koala Living Castle Hill, then home". The words *then*, *and then*, *after that*, *from there*, *next I* and *plan my trip* split the legs.
- Each place is found the same way the search bar finds it: Transport for NSW's stop finder, Google Places (restaurants, shops) and the bundled suburbs, nearest to you first. So a restaurant or a shop by name works, not only suburbs and stations.
- The legs are planned one after another, each from the arrival of the one before (or backwards from an "arrive by" time). The answer reads "I've planned 2 legs. First …, then …". The first leg opens on the Public Transport tab; the **Next leg** button above the board moves to the next one. The Ask bar shows every leg as "Leg 1 of 2", "Leg 2 of 2".
- Spoken requests with more than one place always go to Ask MoveAU, never to the quick "take me to" command, which would take the whole sentence as one place.
- When the server's AI understanding is on (`ENABLE_AI_ASSISTANT` + `ANTHROPIC_API_KEY`) it reads the stops too; otherwise the built-in rules do. Both are limited to six stops.

## Cloud hearing (12 Dec 2026)

- When the server has it switched on, the microphone records your request and sends the recording to MoveAU's server, which hands it to a speech-to-text service (**ElevenLabs Scribe**, or Google Speech-to-Text) and returns the words. These services handle Australian and Indian accents far better than most phones' own recognisers, and give alternative readings for "Did you mean".
- Recording stops by itself about 1.6 seconds after you stop talking (up to 28 seconds). "Working out what you said…" shows while the server listens.
- If the server does not offer hearing, or fails, the phone's own recogniser is used, as before. Android now asks for the microphone (`RECORD_AUDIO`).
- Privacy: the recording goes to the hearing service and nowhere else, is not kept, and the words are never logged (the log carries counts, bytes and seconds only). `GET /api/v1/voice/status` reports `hearing.available` and the reason when it is off.
- Server setup: `ENABLE_SPOKEN_HEARING=true`, `SPOKEN_HEARING_PROVIDER=elevenlabs` (uses `ELEVENLABS_API_KEY`) or `google` (uses `GOOGLE_SPEECH_API_KEY`), `ENABLE_PAID_APIS=true` and a `MONTHLY_API_BUDGET_AUD` above 0. The month is capped at `SPOKEN_HEARING_MONTHLY_SECONDS` (default 36,000 = 10 hours). See `docs/deployment/RENDER.md`.

## A more human voice (12 Dec 2026)

- The ElevenLabs voice now uses the **Eleven v3** model (`SPOKEN_VOICE_MODEL`, default `eleven_v3`) with natural settings (stability 0.5, similarity 0.8, speaker boost). If the account's plan refuses the model, the server falls back to `eleven_multilingual_v2` by itself.
- This needs the natural voice to be on at the server: `ENABLE_SPOKEN_VOICE=true`, `SPOKEN_VOICE_PROVIDER=elevenlabs`, `ELEVENLABS_API_KEY`. Until then the phone's own voice reads, which is the robotic one.

## MoveAU as your reminder (12 Dec 2026)

- Once My routine has home and work, MoveAU remembers the next morning's plan and shows it under the greeting: "Tomorrow: wake 7:00 am, leave 7:30 am, arrive 8:40 am.", then on the day "Leave for work at 7:30 am today…" and "Time to leave for work…".
- When the app is opened from 15 minutes before wake-up time until 20 minutes after leaving time, it **says** the plan out loud ("Good morning. Leave at 7:30 am to be at work by 9:00 am. T1 from Schofields…"), once for waking and once for leaving per day. Turn Ask MoveAU's spoken answers to "Never" to keep it quiet.
- Ask by voice "What's my routine?", "When do I need to leave?" or "What time should I wake up?" and MoveAU answers from the remembered plan, on the phone, without sending anything.
- The phone's Wake up and Time to leave notifications still fire with the app closed when the routine's alerts are on.

## Set up your profile by voice (12 Dec 2026)

- Profile › **Set up by voice**: tap the microphone and describe yourself. "My name is Sam. I drive a white Mazda 3 on 95, 50 litre tank. Adult Opal. I'm vegetarian and love Indian. I work Monday to Friday, need to be at Parramatta by 9, home is Schofields, I catch the train and need 45 minutes to get ready."
- MoveAU fills in the name, car and colour, fuel type, tank size and consumption, Opal card, diets, liked and avoided cuisines, meal budget, accessible parking, and the routine (days, arrival time, home, work, how you go, ready time). It reads back what it set and asks for what is still missing ("Tell me where home is…"). Tap **Save profile** to keep it.
- Understanding runs on the phone with the same rules Ask MoveAU uses; your name, car and days never leave it. Only the names of home and work go to the place search. With cloud hearing on, the recording itself goes to the hearing service to become words.
- Not yet tried on a real phone.

## Search results that stay current (12 Dec 2026)

- While you type, only results that still fit the words stay on screen: "Ko" shows Kogarah, "Koala" drops it at once rather than waiting for the server. An empty field shows nothing.
- A suburb listed under a post-box postcode as well as its street one (Kogarah 1485 and 2217) shows once, under the street postcode.
