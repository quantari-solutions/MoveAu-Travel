# Australian suburbs and postcodes

`australian-suburbs.csv` lists every Australian suburb and locality with its postcode, state and position: 18,076 rows, `postcode,suburb,state,lat,lng`.

It is made from the community-kept **Australian Postcodes** table by Matthew Proctor (https://github.com/matthewproctor/australianpostcodes, version of 6 Sep 2025), keeping only the delivery-area rows that have a position, with names in title case and positions rounded to 4 decimal places. The source is published free for any use; this copy credits it in the app's place search notice.

The server (`services/api/src/suburbs.ts`) reads it at start-up so that typing "Scho" in any place field answers "Schofields, NSW 2762" at once, nearest first, without waiting for an outside service, and so that Transport for NSW's places get their postcode added.

## Re-making it

Download `australian_postcodes.csv` from the repository above and keep the columns `postcode, locality, state, lat, long` of rows whose `type` is "Delivery Area" (or blank) and whose position is not 0, title-casing the locality. Run `npm test`: `services/api/test/suburbs.test.ts` checks a few suburbs and postcodes.
