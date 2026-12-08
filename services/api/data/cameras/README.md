# NSW speed camera lists

Three files from Transport for NSW's **NSW Speed Cameras** dataset on the Open Data Hub (https://opendata.transport.nsw.gov.au/data/dataset/nsw-speed-cameras), downloaded on 8 Dec 2026 without a login, unchanged apart from line endings:

| File | What | Rows |
| --- | --- | --- |
| `fixed-speed-cameras.csv` | Fixed speed cameras: suburb, road, number of cameras, up to two positions, school zone flag (`SZ?`) | 103 sites |
| `red-light-speed-cameras.csv` | Red-light speed cameras: the same columns with up to three positions | 202 sites |
| `mobile-speed-camera-locations.csv` | Roads where mobile speed cameras operate: suburb and street only, no positions (TfNSW's list of January 2022) | 1,166 rows |

The server (`services/api/src/cameras.ts`) reads them at start-up and tries to download the current files from the same addresses once a week, keeping these copies when the download fails or looks wrong. One fixed-camera row has no suburb or road in TfNSW's file; it is kept with its position and shown as "Road not named by TfNSW".

The lists give no direction, so a camera counts for both directions of its road. There is nothing here for other states.

## Licence

Creative Commons Attribution 4.0. Contains Transport for NSW data (NSW Speed Cameras dataset).
