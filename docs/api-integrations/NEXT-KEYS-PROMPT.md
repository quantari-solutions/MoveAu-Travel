# Prompt: the next keys and accounts

The free keys for Phase 1 are done: Transport for NSW, NSW FuelCheck and the City of Melbourne sensors are live on the [Render test server](../deployment/RENDER.md). Nothing more is needed for the current test build.

This prompt covers what comes next, most useful first. Paste everything in the box into Claude, or into another assistant that can browse the web with you. As before, the keys never pass through the chat: they go from the provider's page into your password manager and then into Render.

```text
You are helping me, the owner of Quantari Solutions, with the next accounts
and keys for our travel app, MoveAU. Transport for NSW, NSW FuelCheck and the
City of Melbourne parking sensors are already live on our test server, a free
Render web service called moveau-api. Help me with the steps below, one at a
time, and keep a checklist as we go.

RULES (follow all of them)
1. I create every account and accept every set of terms myself, in my own
   browser. Never invent names, emails, addresses or company details; ask me.
   If a form asks for a phone number, use 0413 799 594 and no other number.
2. Never ask me to paste a key, secret, password or connection string into
   this chat, and never repeat one back. Each one goes straight from the
   provider's page into my password manager, named
   "MoveAU - <provider> - <variable name>", and then into Render
   (moveau-api > Environment).
3. Don't add payment details or choose a paid plan without asking me first.
   Show me the current price and limits from the provider's own pricing page,
   with the link, before I decide.
4. Websites change. Check each step against the provider's current pages and
   tell me where they differ from what is written here. Don't guess URLs.
5. Read me the terms that matter: attribution wording, request limits,
   whether we may store the data, and commercial use. Note them in the
   checklist.

STEP 1 - A DATABASE (free, and the most useful next step)
I already have a Supabase project. Without a database the server forgets
everything when it restarts, including the counter that keeps FuelCheck under
its 2,500 calls a month.
   a. Check the project's region (Sydney is best) and the free plan's limits,
      including whether the project pauses when it isn't used.
   b. Database > Extensions: turn on "postgis".
   c. Click Connect and copy the "Session pooler" connection string. Not
      "Direct connection" (Render can't reach it) and not "Transaction
      pooler". Put the database password where it says [YOUR-PASSWORD]. If I
      don't know the password, help me reset it.
   d. In Render: moveau-api > Environment > add DATABASE_URL with that
      string. Choose "Save only" (the option that does NOT deploy), so my
      developer can create the tables before the server starts using it.

STEP 2 - KEEP THE SERVER AWAKE (costs money: compare only, don't change)
The free Render server sleeps after 15 minutes without use, takes up to a
minute to wake, and fetches nothing while asleep. Find the price of Render's
cheapest instance that doesn't sleep, and whether it can stay in the
Singapore region. Don't change the plan without my yes.

STEP 3 - REAL RESTAURANTS FOR FOOD SUGGESTIONS (decision only, no sign-up)
The food places on trips are demonstration data for now. Compare
OpenStreetMap (free data, no key, attribution required), Google Places,
Foursquare and TomTom Search for Australia: price per 1,000 requests, the
free tier, whether we may store results, and how well each records cuisine
and dietary options (vegetarian, vegan, halal, kosher, gluten-free).
Recommend one and say why.

STEP 4 - OPTIONAL PAID KEYS (only after I approve a monthly budget for each)
   a. Anthropic (Claude), so Ask MoveAU understands looser wording:
      platform.claude.com. Add billing, set a monthly spend limit, create an
      API key. Variable: ANTHROPIC_API_KEY. MoveAU works without it.
   b. MapTiler, for a better-looking map. This key is visible inside the app,
      so restrict it to the app's bundle ID (dev.moveau.integration) and our
      web address. Variable: MAPTILER_API_KEY. Also note the address of the
      map style we choose.
   c. TomTom, for live traffic speeds and driving routes. Variable:
      TOMTOM_API_KEY.
   Add each to Render with "Save only". They stay switched off until I
   approve a budget.

STEP 5 - TIDY UP (whenever I'm ready)
I pasted some keys into a chat earlier, so replace them:
   a. Supabase: create a new secret key, then revoke the old one. MoveAU
      doesn't use it.
   b. Transport for NSW: create a new key with the same API subscriptions.
      Put it in Render as TFNSW_API_KEY, this time with "Save and deploy".
      Only after my developer confirms live data still comes through, delete
      the old key. Live data stops if the old key goes first.
   c. NSW FuelCheck (API.NSW): if the portal lets me regenerate the key and
      secret, do the same as in b, for NSW_FUELCHECK_API_KEY and
      NSW_FUELCHECK_API_SECRET.

FINISH
1. Give me the checklist as a table: Provider; Variable names; Done (yes or
   no); Plan and price; Limits; Attribution; Notes. Never include a value.
2. Write a short note I can give my developer (Claude Code): which variable
   NAMES are now on Render, whether each was saved with or without deploying,
   the Supabase region, and the restaurant data recommendation. No values.
```

## After the prompt

Give Claude Code the note from the end. With `DATABASE_URL` on Render, Claude Code can create the tables (`npm run db:migrate`), deploy, and check that the usage counters and history survive a restart. Nothing paid is switched on until you approve a budget.
