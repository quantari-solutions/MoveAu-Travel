# Opal fares

MoveAU shows the Opal fare for every public transport and Park&Ride trip it plans in NSW, for the card chosen in Profile > Opal card: Adult, Child/Youth or Concession.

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
| Child/Youth and Concession (one table for both), peak / off-peak | Metro and train: 0–10 km $2.16 / $1.51; 10–20 km $2.69 / $1.88; 20–35 km $3.10 / $2.17; 35–65 km $4.14 / $2.89; 65+ km $5.33 / $3.73. Bus and light rail: 0–3 km $1.65 / $1.15; 3–8 km $2.24 / $1.56; 8+ km $2.88 / $2.01. Ferry: 0–9 km $3.67; 9+ km $4.60; Stockton ferry $1.65 ($1.15 off-peak) | [Child Opal fares](https://transportnsw.info/tickets-fares/fares/child-opal-fares) and [Concession Opal fares](https://transportnsw.info/tickets-fares/fares/concession-opal-fares) (read with TinyFish, 8 Dec 2026); the same as the "Opal Fare Values 29 June 2026" sheet |
| When these fares started | 14 July 2025; no change since | IPART fact sheet "Opal fares from 14 July 2025", and the same figures on transportnsw.info today |
| Distance: metro and train | The shortest track distance between the two stations | [How Opal fares work](https://transportnsw.info/tickets-fares/fares/how-opal-fares-work); the table is in TfNSW's [Opal Fares dataset](https://opendata.transport.nsw.gov.au/dataset/opal-fares) |
| Distance: bus, light rail, ferry | The straight line between tap on and tap off | IPART determination 2025–2028; TfNSW Opal Fares business rules v1.5 |
| Peak | Monday to Thursday, not public holidays: 6:30–10am and 3–7pm, for metro, train, bus and light rail. At stations only Intercity trains serve, the morning peak starts at 6am. The tap-on station decides. | [Opal peak and off-peak fares](https://transportnsw.info/tickets-fares/fares/opal-peak-off-peak-fares), and each station's page, for example [Cowan](https://transportnsw.info/stop?q=10101132) (read with TinyFish, 8 Dec 2026) |
| Transfers | The same mode within 60 minutes of the last tap off is one journey with one fare. Switching modes within 60 minutes takes $2 off the adult fare, $1 off Child/Youth and Concession. Metro, Sydney Trains and Intercity count as one mode. | [Opal benefits](https://transportnsw.info/tickets-fares/fares/opal-benefits) |
| Caps | Adult: $19.30 a day Monday to Thursday; $9.65 Friday to Sunday and public holidays; $50 a week. Child/Youth and Concession: $9.65, $4.80 and $25. The Opal day starts at 4am. | Adult Opal fares page; NSW Government release of 12 April 2026 |
| Sydney Airport station access fee | $18.61 adult per trip to or from Domestic or International Airport station. Between Airport Link stations it is a flat fee instead: $12.74 between an airport station and Green Square, $10.34 between an airport station and Mascot, $5.20 between the Domestic and International stations (each plus the train fare). Child/Youth and Concession pay $16.64 instead of $18.61; the Airport Link flat fees are the same for every card. It is outside the caps, with a separate weekly cap: $37.75 Adult, $33.83 Child/Youth and Concession. The 60-minute transfer doesn't apply at the airport stations. | [Getting to and from Sydney Airport](https://transportnsw.info/travel-info/airport-travel/getting-to-from-sydney-airport) (read with TinyFish, 8 Dec 2026) |
| Public holidays | NSW public holidays 2026 and 2027. The Bank Holiday is not one. | [nsw.gov.au](https://www.nsw.gov.au/about-nsw/public-holidays) |

## Track distances

The exact train and Metro distances are in TfNSW's "Open Data Opal Distance Tables and Opal Fare Values" spreadsheet (Opal Fares dataset, CC BY 4.0, version of 17 June 2026). **A copy is in the repository** at `services/api/data/opal-distance-tables.xlsx` (added 8 Dec 2026), and the server reads it at start-up. `services/api/data/README.md` says how to replace it.

- **Which sheet.** The workbook has two rail grids. MoveAU reads **"2026 New Rail Track Distance"**: 322 stations, including Domestic and International Airport and the Western Sydney Airport line. The older "Rail" sheet lacks those stations, and it gives every pair in the city centre 3.21 km. The two sheets put 726 of about 48,500 shared station pairs in different fare bands.
- **Matching stations.** The Trip Planner gives each station's number (TSN) as the platform's parent stop. Newer stations have 7-digit numbers, the same length as platform numbers, so a number counts only when the station's name agrees. Otherwise MoveAU matches by name.
- **Fare values.** The workbook's "Opal Fare Values 29 June 2026" sheet has the same fares, caps and airport fees as the table above.
- **The Open Data Hub asks for a login** to download the file. TinyFish found its address (`…/resource/08722006-fcc6-4398-9549-b16f9529090f/download/open-data-opal-distance-tables-2026-06.xlsx`), and the data.nsw.gov.au and data.gov.au listings link to that same address. MoveAU does not try to get around the login: the copy was downloaded by the project owner. When there is no copy, the server tries `OPAL_DISTANCES_URL`. That got HTTP 403 and a login page on 8 Dec 2026.

When a station isn't in the table, a train fare uses the length of the line the planner's route follows. The shortest track can't be longer than that, or shorter than the straight line. If those limits fall in different fare bands, the fare is shown as a range, for example **$5.38–$6.20**. The trip's explanation says which method was used.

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
- **No Gold Senior/Pensioner fares yet.** Adult, Child/Youth and Concession are worked out. The card choice stays on the phone and is sent only with a trip or a question; the server neither stores nor logs it.
- **One trip at a time.** The daily cap is applied to the trip on its own. Each explanation ends "Less if you have already travelled today."

## Checking it on Render

At start-up the server logs two lines. They carry counts, fixed words and field names only, never prices, places or stop ids:

- `opal-distances`: where the table came from (`file` or `download`), whether that worked, the HTTP status and content type, size, sheet names, and the rail grid's station and pair counts.

  First live result, 8 Dec 2026: download refused (403, login page), no copy in the repository. A copy was committed later the same day.
- `provider-check` `opal-fares`, first live result on 8 Dec 2026, for the Central to Parramatta check trip at 6:36pm:
  - 5 journeys, all priced: 2 exact and 3 ranges, from the route length near the 7pm end of the peak;
  - every station id read as platform (7 digits), then station (6 digits), then area;
  - an Intercity train ("NSW Trains", line BMT) recognised by its operator.
- `provider-check` with `check: "opal-fares"`, for the Central to Parramatta check trip:
  - how many journeys got an exact fare, a range or none (with the fixed reason);
  - `childExact` and `childBelowAdult`: how many Child/Youth and Concession fares came out exact, and below the adult fare;
  - whether the planner's stations were found in the track table by station number or by name;
  - which operators, products and lines the planner named.

## When fares change

Fares usually change in July, under IPART's 2025–2028 determination. Update the tables at the top of `services/api/src/opal-fares.ts` from transportnsw.info, and the dates in this file. When TfNSW publishes a new spreadsheet, update `OPAL_DISTANCES_URL`. Add each new year's public holidays before the list runs out at the end of 2027. Until then, peak on weekdays in 2028 shows as a range.

Contains Transport for NSW data (Opal Fares dataset), licensed under CC BY 4.0.
