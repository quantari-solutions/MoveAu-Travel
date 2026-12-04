# AUD costs and usage projection

Approved external spend is **$0 AUD**. No provider bills or paid tiers were supplied. The `/api/costs` response and the web **Costs** screen show `approvedSpendAud`, the published-reference register, 18 volume scenarios and a separate `billedAud` field. `src/finance.ts` is the register source.

These published references were checked on 4 December 2026.

- TfNSW publishes a default Bronze quota of 60,000 requests/day and 5/sec across an API key. This is a quota reference. The provider account must confirm access, allowed use, caps and overage terms. [TfNSW API basics](https://opendata.transport.nsw.gov.au/developers/api-basics)
- TomTom lists free monthly allowances for the candidate route, geocode and raster tile SKUs. Examples are 20,000 route requests, 20,000 geocodes and 200,000 raster tiles. Confirm the applicable product, account limits, licence, billed currency and usage rates for Australian deployment. [TomTom pricing](https://docs.tomtom.com/pricing)
- Expo EAS lists a free quota of 15 Android and 15 iOS builds a month and 1,000 Update MAU. Starter lists US$19/month and US$45 in build credit. Verify current account terms and overage before switching on a paid plan. [Expo pricing](https://expo.dev/pricing)
- Apple lists US$99/year for the developer membership with local pricing where available. Google lists a one-time US$25 Play Console registration fee. Verify requested distribution method, local checkout and tax before approval. [Apple enrolment](https://developer.apple.com/help/account/membership/program-enrollment/), [Play Console registration](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en)
- City of Melbourne's public sensor response was retrieved without a key. Plan for bounded interactive coverage and the council's CC BY attribution. OpenStreetMap public tiles have a usage policy and no committed service capacity. [City of Melbourne sensors](https://data.melbourne.vic.gov.au/explore/dataset/on-street-parking-bay-sensors/information/), [OpenStreetMap policy](https://operations.osmfoundation.org/policies/tiles/)

## Projection inputs

The model uses 100, 1,000, 10,000, 50,000, 100,000 and 1,000,000 monthly users. Light rows assume 2 sessions per user, normal rows 8, heavy rows 24. Driving share is 30%, 50% and 70%, with 1, 4 and 8 waypoint quotes per driving session respectively. Each driving session also gets one base route request. Per session, the three profiles use 5/12/20 map tiles, 1/2/2 geocodes and 0.3/0.8/1.5 MB of egress. These are planning inputs that need calibration against a private pilot.

Central feed polling scales with licensed refresh cadence and operating hours. Realtime updates, storage, database and cache, compute, logging, domains, private parking and imagery need quotes or usage measurements, so their prices remain unknown. Language, speech API, push and imagery order quantities are zero in this model because their cloud paths are off. If enabled after approval, record separately accepted quotes for each SKU, transaction count, max bursts and permitted archiving. Currency conversions and GST are unset until a dated rate or invoice is available. Monthly and annual AUD amounts remain null where a vendor rate, commitment, conversion or tax basis is unknown.

The TfNSW local process exposes 50%, 75%, 90% and 100% request thresholds and a hard local request limit for that process. Production should reserve requests centrally, establish provider-side caps where supported, attribute costs per SKU and compare forecast and invoice totals. A budget alert alone cannot stop provider billing.

## Travel costs

- Journey cost uses fuel consumed, quoted tolls, parking and fares where applicable. An unknown required line yields a known subtotal and an unknown total. A future booking fee or optional wear charge needs a separate quote or explicit modelling input.
- The refuelling card shows pump cents/L, litres bought and cash due. Effective fill adds the consumption cost of additional travel and the signed toll difference from the same baseline route. The full pump payment is excluded from trip consumption cost.
- A single-transfer journey whose integrated fare is unavailable reports fare unknown. A budget may still reject a route whose known subtotal already exceeds the limit. Treat a partially priced route as budget-unconfirmed.
- Fixture prices and costs reflect the test network only. They are Australian dollars and remain labelled synthetic.
