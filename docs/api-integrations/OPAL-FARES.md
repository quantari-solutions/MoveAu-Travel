# Opal fares

MoveAU shows the adult Opal fare for every public transport and Park&Ride trip it plans in NSW.

## How the Opal app gets fares, and why MoveAU can't do the same

The Opal Travel app and the transportnsw.info Trip Planner get fares from Transport for NSW's own fare engine inside its Trip Planner.

The public Trip Planner API (the one MoveAU uses) stopped returning fares on **16 October 2023**. TfNSW announced it on the Open Data Hub. MoveAU still sends the `TfNSWTR=true` option and still reads `journey.fare.tickets`. The live check on Render on 8 December 2026 confirmed the list comes back empty.

TfNSW publishes, for developers, everything its fare engine uses: the fare values, the distance tables and the business rules. MoveAU applies them itself, in `services/api/src/opal-fares.ts`. When TfNSW does return a fare, MoveAU shows TfNSW's fare instead.

## The rules MoveAU applies

| Rule | Value | Source (read 8 Dec 2026) |
|---|---|---|
| Metro and train, adult, peak / off-peak | 0–10 km $4.33 / $3.03; 10–20 km $5.38 / $3.76; 20–35 km $6.20 / $4.34; 35–65 km $8.28 / $5.79; 65+ km $10.66 / $7.46 | [transportnsw.info Adult Opal fares](https://transportnsw.info/tickets-fares/fares/adult-opal-fares) |
| Bus and light rail, adult, peak / off-peak | 0–3 km $3.30 / $2.31; 3–8 km $4.49 / $3.14; 8+ km $5.77 / $4.03 | same page |
| Ferry, adult (no off-peak fare) | 0–9 km $7.35; 9+ km $9.20; Newcastle Stockton ferry $3.30 ($2.31 off-peak) | same page |
| When these fares started | 14 July 2025; no change since | IPART fact sheet "Opal fares from 14 July 2025", and the same figures on transportnsw.info today |
| Distance: metro and train | The shortest track distance between the two stations | [How Opal fares work](https://transportnsw.info/tickets-fares/fares/how-opal-fares-work); the table is in TfNSW's [Opal Fares dataset](https://opendata.transport.nsw.gov.au/dataset/opal-fares) |
| Distance: bus, light rail, ferry | The straight line between tap on and tap off | IPART determination 2025–2028; TfNSW Opal Fares business rules v1.5 |
| Peak | Monday to Thursday, not public holidays: 6:30–10am and 3–7pm, for metro, train, bus and light rail. At stations only Intercity trains serve, the morning peak starts at 6am. The tap-on station decides. | [Opal peak and off-peak fares](https://transportnsw.info/tickets-fares/fares/opal-peak-off-peak-fares), and each station's page, for example [Cowan](https://transportnsw.info/stop?q=10101132) (read with TinyFish, 8 Dec 2026) |
| Transfers | The same mode within 60 minutes of the last tap off is one journey with one fare. Switching modes within 60 minutes takes $2 off the adult fare. Metro, Sydney Trains and Intercity count as one mode. | [Opal benefits](https://transportnsw.info/tickets-fares/fares/opal-benefits) |
| Caps | $19.30 a day Monday to Thursday; $9.65 Friday to Sunday and public holidays; $50 a week. The Opal day starts at 4am. | Adult Opal fares page; NSW Government release of 12 April 2026 |
| Sydney Airport station access fee | $18.61 adult per trip to or from Domestic or International Airport station. Between Airport Link stations it is a flat fee instead: $12.74 between an airport station and Green Square, $10.34 between an airport station and Mascot, $5.20 between the Domestic and International stations (each plus the train fare). It is outside the caps, with a separate $37.75 weekly cap. The 60-minute transfer doesn't apply at the airport stations. | [Getting to and from Sydney Airport](https://transportnsw.info/travel-info/airport-travel/getting-to-from-sydney-airport) (read with TinyFish, 8 Dec 2026) |
| Public holidays | NSW public holidays 2026 and 2027. The Bank Holiday is not one. | [nsw.gov.au](https://www.nsw.gov.au/about-nsw/public-holidays) |

## Track distances

The exact train and Metro distances are in TfNSW's "Open Data Opal Distance Tables and Opal Fare Values" spreadsheet (Opal Fares dataset, CC BY 4.0, version of 17 June 2026). It holds one row and one column per station, keyed by station number (TSN). MoveAU reads only the rail track distance grid.

**The Open Data Hub asks for a login to download it.** TinyFish found the file's address (`…/resource/08722006-fcc6-4398-9549-b16f9529090f/download/open-data-opal-distance-tables-2026-06.xlsx`, 1.1 MiB, updated 17 June 2026), and the data.nsw.gov.au and data.gov.au listings link to that same address. MoveAU does not try to get around the login. On 8 Dec 2026 the server's download got HTTP 403 and a login page (Render log `opal-distances … failure: login_required`). So the server reads a copy kept at `services/api/data/opal-distance-tables.xlsx` first. It downloads from `OPAL_DISTANCES_URL` only when there is no copy, and tries again every 6 hours. `services/api/data/README.md` says how to get the file with a free Open Data Hub account. **No copy is committed yet.**

The live check showed that the Trip Planner names each station by that same 6-digit number: a platform's parent stop. So the copy will match by number, with the station name as a fallback.

Until the copy is there, a train fare uses the length of the line the planner's route follows. The shortest track can't be longer than that, or shorter than the straight line. If those limits fall in different fare bands, the fare is shown as a range, for example **$5.38–$6.20**. The trip's explanation says which method was used.

## Where the morning peak starts at 6am

TfNSW's peak page says morning peak "can vary for some Intercity stations, depending on where you tap on", and sends you to each station's page. Each station page prints its own peak times. TinyFish read them on 8 December 2026:

| Morning peak | Stations checked |
|---|---|
| 6.30am–10am | Berowra, Emu Plains, Waterfall, Macarthur (the ends of the Sydney Trains network), Mount Kuring-gai, Heathcote, Engadine, Gordon, Mortdale |
| 6am–10am | Cowan, Hawkesbury River, Gosford, Tuggerah, Newcastle Interchange, Lapstone, Katoomba, Bathurst, Helensburgh, Otford, Wollongong, Menangle Park, Menangle, Picton |

So the line falls exactly where Sydney Trains ends: past Berowra, Emu Plains, Waterfall and Macarthur the morning peak starts at 6am. `earlyMorningPeak()` in `opal-fares.ts` draws that line by location, and a test checks it against these stations. The afternoon peak is 3pm–7pm everywhere. The tap-on station decides, not the train: an Intercity train boarded at Hornsby is off-peak until 6:30am.

## What MoveAU won't guess

- **Ranges, not guesses.** The fare is a range when MoveAU can't be sure of the band (no track table, or within 200 m of a band's edge for bus, light rail and ferry) or of peak. A departure within 10 minutes after the start or end of a peak counts as unsure, because you tap on before the service leaves. A train trip starting between 6am and 6:30am counts as unsure only when MoveAU doesn't know where the tap-on station is. Totals use the higher figure, and the trip shows both.
- **Unknown, never free.** The fare is unknown, with the reason, when part of the trip is:
  - a NSW TrainLink coach or regional train;
  - a private ferry (OpalPay fares differ);
  - a bus outside the Opal area (Sydney, the Blue Mountains, Central Coast, the Hunter and the Illawarra);
  - a replacement bus.
- **Adult only.** Child/Youth, concession and Senior fares are not shown yet.
- **One trip at a time.** The daily cap is applied to the trip on its own. Each explanation ends "Less if you have already travelled today."

## Checking it on Render

At start-up the server logs two lines. They carry counts, fixed words and field names only, never prices, places or stop ids:

- `opal-distances`: where the table came from (`file` or `download`), whether that worked, the HTTP status and content type, size, sheet names, and the rail grid's station and pair counts.

  First live result, 8 Dec 2026: download refused (403, login page), no copy in the repository.
- `provider-check` `opal-fares`, first live result on 8 Dec 2026, for the Central to Parramatta check trip at 6:36pm:
  - 5 journeys, all priced: 2 exact and 3 ranges, from the route length near the 7pm end of the peak;
  - every station id read as platform (7 digits), then station (6 digits), then area;
  - an Intercity train ("NSW Trains", line BMT) recognised by its operator.
- `provider-check` with `check: "opal-fares"`, for the Central to Parramatta check trip:
  - how many journeys got an exact fare, a range or none (with the fixed reason);
  - whether the planner's stations were found in the track table by station number or by name;
  - which operators, products and lines the planner named.

## When fares change

Fares usually change in July, under IPART's 2025–2028 determination. Update the tables at the top of `services/api/src/opal-fares.ts` from transportnsw.info, and the dates in this file. When TfNSW publishes a new spreadsheet, update `OPAL_DISTANCES_URL`. Add each new year's public holidays before the list runs out at the end of 2027. Until then, peak on weekdays in 2028 shows as a range.

Contains Transport for NSW data (Opal Fares dataset), licensed under CC BY 4.0.
