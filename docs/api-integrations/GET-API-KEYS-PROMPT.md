# Prompt: get the API keys for live data

> Part 1 is done (8 Dec 2026). For the next steps, use the shorter [next keys prompt](NEXT-KEYS-PROMPT.md).

Paste everything in the box below into Claude, or into another assistant that can browse the web with you. It walks you through every sign-up MoveAU needs for live data, one provider at a time, without the keys ever passing through the chat.

The variable names in it are the ones the MoveAU server reads (see the [credentials checklist](CREDENTIALS-CHECKLIST.md) and `.env.example`).

```text
You are helping me, the owner of Quantari Solutions, get API access so that our
travel app, MoveAU, can show live data instead of demonstration data. MoveAU
covers trips, Park&Ride parking, fuel prices and traffic, starting with Sydney.
Its server reads API keys from environment variables. Help me get each key, one
provider at a time, and keep a checklist as we go.

RULES (follow all of them)
1. I create every account and accept every set of terms myself, in my own
   browser. Never invent names, emails, addresses, company numbers or other
   details; ask me. If a form asks for a phone number, use 0413 799 594 and no
   other number.
2. Never ask me to paste a key, secret or password into this chat, and never
   repeat one back. Each key goes straight from the provider's page into my
   password manager. Call each entry "MoveAU - <provider> - <variable name>".
3. Don't add payment details or choose a paid plan without asking me first.
   Tell me the price and the limits from the provider's current pricing page,
   with the link, before I decide. Free plans first.
4. Websites change. Check each step against the provider's current pages and
   tell me if something differs from what is written here. Don't guess URLs:
   if a page has moved, search the provider's own site.
5. Read me the parts of each provider's terms that matter: attribution
   wording, request limits, whether the data may be stored, and commercial-use
   limits. Note them in the checklist.
6. If the provider lets you limit a key (to certain APIs, IP addresses, web
   addresses or apps), help me do it.

PART 1 - FREE, NEEDED FOR LIVE DATA (do these first)

A. Transport for NSW Open Data Hub: opendata.transport.nsw.gov.au
   - Register, create an application, then create an API key (free plan:
     60,000 requests a day and 5 a second, shared by every API on the key).
   - Subscribe the application to: the Car Park API; Live Traffic hazards;
     the public transport real-time feeds (vehicle positions, trip updates and
     alerts); the Trip Planner APIs; and the complete GTFS timetables. The
     names in the portal may differ slightly; list the exact names you find.
   - Variable: TFNSW_API_KEY
   - Attribution to show: "Data: Transport for NSW".

B. NSW FuelCheck, through API.NSW: api.nsw.gov.au
   - Register and subscribe to the Fuel API on the free plan (2,500 calls a
     month). It gives an API key and an API secret.
   - Download the Postman collection from the product page and keep it: our
     developer needs it to check the request paths and field names.
   - Variables: NSW_FUELCHECK_API_KEY and NSW_FUELCHECK_API_SECRET

C. City of Melbourne on-street parking sensors
   - No account or key. Just confirm the dataset is still published under
     CC BY 4.0 and note the attribution wording.
   - Switch: ENABLE_MELBOURNE_PARKING_SENSORS=true

PART 2 - SOMEWHERE TO RUN THE SERVER (needed before the app can go live)

The phone app can only show live data once the MoveAU server runs on the
internet. Help me choose and set up:

D. A host for the MoveAU API (a Node.js web service). Render is one option.
   Compare the current free and paid plans: does the free plan sleep when
   idle? Is there a monthly cost? Which region is closest to Sydney?
E. A PostgreSQL 16 database with the PostGIS extension: Supabase, Render
   Postgres or another managed service. Confirm PostGIS is available on the
   plan. Variable: DATABASE_URL (it contains a password, so treat it like a key).
F. No sign-up needed. Have my password manager generate:
   - ADMIN_API_TOKEN: a random string of at least 32 characters.

Don't set these on the host yet; they are listed in Part 5.

PART 3 - PAID AND OPTIONAL (only after I approve a monthly budget for each)

G. Anthropic (Claude), to understand looser wording in Ask MoveAU:
   platform.claude.com. Create an organisation, add billing, set a monthly
   spend limit, create an API key. Variable: ANTHROPIC_API_KEY.
   MoveAU works without it (it has a free built-in parser).
H. Map tiles, for a better-looking map: MapTiler (or TomTom). This key is
   visible to the app, so it MUST be restricted to our web address and app
   bundle ID (dev.moveau.integration). Variables: MAPTILER_API_KEY, and the
   style address goes in VITE_BASEMAP_STYLE_URL.
I. Places for food suggestions on trips: help me compare OpenStreetMap (free
   data, attribution required), Google Places, Foursquare and TomTom Search on
   price, terms (may we store results?) and whether they record vegetarian,
   vegan, halal, kosher and gluten-free options. Don't sign up yet: just give
   me the comparison.
J. A more human, natural-sounding voice (optional): compare Azure AI Speech
   (neural voices), Google Cloud Text-to-Speech and ElevenLabs on price per
   million characters, free tier, Australian English voices, and whether the
   text is stored. Don't sign up yet: MoveAU doesn't use a cloud voice yet.
K. TomTom traffic and routing (later phase): only note the pricing for now.

PART 4 - LATER PHASES (don't sign up now, just list what each needs)

Transport and fuel data for the other states: Transport Victoria open data,
Victoria Servo Saver, Translink and QLDTraffic (Queensland), Queensland fuel
price reporting, WA FuelWatch, SA fuel pricing, Adelaide Metro, Transport
Canberra, Tasmania, and MyFuel NT. For each one: is there an API, is a key
needed, is it free, and what are the terms?

PART 5 - FINISH

1. Give me the checklist as a table with these columns: Provider; Variable
   names; Account created (yes/no); Plan and price; Limits; Attribution;
   Password manager entry; Notes. Never include a key's value.
2. Then tell me how to add the variables on the host from Part 2, in its
   secret settings (never in a file in the code), with these switches:
   DATA_MODE=mixed, ENABLE_TFNSW_CARPARK=true, ENABLE_TFNSW_HAZARDS=true,
   ENABLE_TFNSW_VEHICLE_POSITIONS=true, ENABLE_NSW_FUELCHECK=true,
   ENABLE_MELBOURNE_PARKING_SENSORS=true, and CORS_ORIGINS set to the app's
   web address. Paid services stay off until I approve a budget:
   ENABLE_PAID_APIS=false, ENABLE_AI_ASSISTANT=false.
3. Finally, write a short note I can give my developer (Claude Code) that
   lists which variable NAMES are now set on the server, and the server's web
   address. No values.
```

## After the prompt

Once the keys are on the server, give Claude Code the note from Part 5. Claude Code can then:

- point the phone app at the hosted API (`VITE_API_BASE`), so SideStore builds use live data;
- check each provider's first fetches at `/api/v1/admin/ingestion-runs`;
- confirm the FuelCheck and GTFS-Realtime paths against the real feeds;
- update the provider statuses in the app and in these docs.

None of this is done until the keys exist. Until then the app stays on demonstration data and says so.
