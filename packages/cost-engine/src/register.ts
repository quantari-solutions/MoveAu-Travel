import type { PriceSchedule } from './billing';

/**
 * Pricing register. Every row names its source page and the date it was
 * checked. Rows verified on 2026-12-07 were read from the vendor's own page in
 * this build session. Rows dated 2026-12-04 come from the earlier Codex review
 * and still need a fresh check before money is committed.
 *
 * Overage prices that the vendor page did not show are `unitPrice: null`, which
 * makes the projected cost unknown instead of zero.
 */
export const PRICING_REGISTER: PriceSchedule[] = [
  {
    sku: 'tfnsw-open-data', vendor: 'Transport for NSW', billingUnit: 'API request (all endpoints share one key quota)',
    currency: 'AUD', period: 'day', baseFee: '0', perUnits: 1,
    tiers: [{ upTo: 60_000, unitPrice: '0' }, { upTo: null, unitPrice: null }],
    quotationRequired: false, sourceUrl: 'https://opendata.transport.nsw.gov.au/developers/api-basics', verifiedOn: '2026-12-07',
    notes: 'Bronze plan: 60,000 requests/day and 5/second across the key. Over-limit returns 403; higher thresholds by arrangement.',
  },
  {
    sku: 'nsw-fuelcheck-free', vendor: 'API.NSW (NSW Government)', billingUnit: 'API call',
    currency: 'AUD', period: 'month', baseFee: '0', perUnits: 1,
    tiers: [{ upTo: 2_500, unitPrice: '0' }, { upTo: null, unitPrice: null }],
    quotationRequired: false, sourceUrl: 'https://api.nsw.gov.au/Product/Index/22', verifiedOn: '2026-12-07',
    notes: 'Free account: 2,500 calls/month, standard APIs. Premium is "contact us". OAuth token lasts about 12 hours. v2 covers NSW and TAS.',
  },
  {
    sku: 'tomtom-vector-tiles', vendor: 'TomTom', billingUnit: 'tile request', currency: 'EUR', period: 'month', baseFee: '0', perUnits: 1000,
    tiers: [{ upTo: 200_000, unitPrice: '0' }, { upTo: null, unitPrice: null }],
    quotationRequired: false, sourceUrl: 'https://docs.tomtom.com/pricing', verifiedOn: '2026-12-07',
    notes: 'Map Display API vector tiles: 200K free per month. Pay-as-you-grow rate not shown on the page; billing currency to confirm.',
  },
  {
    sku: 'tomtom-traffic-tiles', vendor: 'TomTom', billingUnit: 'tile request', currency: 'EUR', period: 'month', baseFee: '0', perUnits: 1000,
    tiers: [{ upTo: 200_000, unitPrice: '0' }, { upTo: null, unitPrice: null }],
    quotationRequired: false, sourceUrl: 'https://docs.tomtom.com/pricing', verifiedOn: '2026-12-07',
    notes: 'Traffic Flow & Incidents vector or raster tiles: 200K free per month.',
  },
  {
    sku: 'tomtom-traffic-incidents', vendor: 'TomTom', billingUnit: 'request', currency: 'EUR', period: 'month', baseFee: '0', perUnits: 1000,
    tiers: [{ upTo: 2_500, unitPrice: '0' }, { upTo: null, unitPrice: null }],
    quotationRequired: false, sourceUrl: 'https://docs.tomtom.com/pricing', verifiedOn: '2026-12-07',
    notes: 'Traffic Incidents API Details: 2.5K free per month.',
  },
  {
    sku: 'tomtom-traffic-segments', vendor: 'TomTom', billingUnit: 'request', currency: 'EUR', period: 'month', baseFee: '0', perUnits: 1000,
    tiers: [{ upTo: 20_000, unitPrice: '0' }, { upTo: null, unitPrice: null }],
    quotationRequired: false, sourceUrl: 'https://docs.tomtom.com/pricing', verifiedOn: '2026-12-07',
    notes: 'Traffic Flow API Segment Data: 20K free per month.',
  },
  {
    sku: 'tomtom-routing', vendor: 'TomTom', billingUnit: 'route request', currency: 'EUR', period: 'month', baseFee: '0', perUnits: 1000,
    tiers: [{ upTo: 20_000, unitPrice: '0' }, { upTo: null, unitPrice: null }],
    quotationRequired: false, sourceUrl: 'https://docs.tomtom.com/pricing', verifiedOn: '2026-12-07',
    notes: 'Routing API: 20K free per month. Matrix Routing is separate (2.5K free).',
  },
  {
    sku: 'tomtom-geocoding', vendor: 'TomTom', billingUnit: 'request', currency: 'EUR', period: 'month', baseFee: '0', perUnits: 1000,
    tiers: [{ upTo: 20_000, unitPrice: '0' }, { upTo: null, unitPrice: null }],
    quotationRequired: false, sourceUrl: 'https://docs.tomtom.com/pricing', verifiedOn: '2026-12-07',
    notes: 'Geocoding API: 20K free per month. Reverse geocoding also 20K.',
  },
  {
    sku: 'tomtom-places-suggest', vendor: 'TomTom', billingUnit: 'request', currency: 'EUR', period: 'month', baseFee: '0', perUnits: 1000,
    tiers: [{ upTo: 10_000, unitPrice: '0' }, { upTo: null, unitPrice: null }],
    quotationRequired: false, sourceUrl: 'https://docs.tomtom.com/pricing', verifiedOn: '2026-12-07',
    notes: 'Places Search API Suggest (type-ahead): 10K free per month. Details and Discover are 5K each.',
  },
  {
    sku: 'tomtom-parking', vendor: 'TomTom', billingUnit: 'request', currency: 'EUR', period: 'month', baseFee: '0', perUnits: 1,
    tiers: [], quotationRequired: true, sourceUrl: 'https://docs.tomtom.com/pricing', verifiedOn: '2026-12-07',
    notes: 'Parking API is listed as "Automotive only, contact sales". Not available to consumer apps on self-serve.',
  },
  {
    sku: 'google-places-text-search-pro', vendor: 'Google Maps Platform', billingUnit: 'Text Search (Pro) call', currency: 'USD', period: 'month', baseFee: '0', perUnits: 1000,
    tiers: [{ upTo: 5_000, unitPrice: '0' }, { upTo: 100_000, unitPrice: '32' }, { upTo: null, unitPrice: '25.60' }],
    quotationRequired: false, sourceUrl: 'https://developers.google.com/maps/billing-and-pricing/pricing', verifiedOn: '2026-12-10',
    notes: 'Places API (New) Text Search, Pro field tier (id, name, address, location, types): 5,000 calls a month free, then US$32 per 1,000 up to 100,000, US$25.60 per 1,000 beyond. Restaurant search by name across Australia.',
  },
  {
    sku: 'supabase-pro', vendor: 'Supabase', billingUnit: 'project month', currency: 'USD', period: 'month', baseFee: '25', perUnits: 1,
    tiers: [{ upTo: 100_000, unitPrice: '0' }, { upTo: null, unitPrice: '0.00325' }],
    quotationRequired: false, sourceUrl: 'https://supabase.com/pricing', verifiedOn: '2026-12-07',
    notes: 'Units are auth monthly active users. Pro includes 100,000 MAU then US$0.00325/MAU; 8 GB disk then US$0.125/GB; 250 GB egress then US$0.09/GB. Includes US$10 compute credit (one Micro instance). Free plan: 500 MB database, 5 GB egress, pauses after a week idle.',
  },
  {
    sku: 'supabase-egress', vendor: 'Supabase', billingUnit: 'GB egress', currency: 'USD', period: 'month', baseFee: '0', perUnits: 1,
    tiers: [{ upTo: 250, unitPrice: '0' }, { upTo: null, unitPrice: '0.09' }],
    quotationRequired: false, sourceUrl: 'https://supabase.com/pricing', verifiedOn: '2026-12-07',
    notes: 'Pro plan egress allowance. Cached egress is 250 GB then US$0.03/GB.',
  },
  {
    sku: 'expo-starter', vendor: 'Expo', billingUnit: 'month', currency: 'USD', period: 'month', baseFee: '19', perUnits: 1,
    tiers: [{ upTo: null, unitPrice: '0' }], quotationRequired: false, sourceUrl: 'https://expo.dev/pricing', verifiedOn: '2026-12-07',
    notes: 'Starter US$19/month + usage, US$45 build credit, updates to 3K MAU. Free: 15 Android + 15 iOS builds/month, updates to 1K MAU. Production US$199/month.',
  },
  {
    sku: 'apple-developer-program', vendor: 'Apple', billingUnit: 'membership year', currency: 'USD', period: 'year', baseFee: '99', perUnits: 1,
    tiers: [{ upTo: null, unitPrice: '0' }], quotationRequired: false, sourceUrl: 'https://developer.apple.com/programs/', verifiedOn: '2026-12-04',
    notes: 'US$99/year, charged in local currency where available. From the 4 Dec 2026 review; recheck at enrolment.',
  },
  {
    sku: 'google-play-registration', vendor: 'Google', billingUnit: 'one-time registration', currency: 'USD', period: 'once', baseFee: '25', perUnits: 1,
    tiers: [{ upTo: null, unitPrice: '0' }], quotationRequired: false, sourceUrl: 'https://support.google.com/googleplay/android-developer/answer/6112435', verifiedOn: '2026-12-04',
    notes: 'One-time US$25. From the 4 Dec 2026 review; recheck at registration.',
  },
  {
    sku: 'melbourne-parking-sensors', vendor: 'City of Melbourne', billingUnit: 'query', currency: 'AUD', period: 'month', baseFee: '0', perUnits: 1,
    tiers: [{ upTo: null, unitPrice: '0' }], quotationRequired: false, sourceUrl: 'https://data.melbourne.vic.gov.au/explore/dataset/on-street-parking-bay-sensors/', verifiedOn: '2026-12-04',
    notes: 'Public open data, CC BY. No published capacity entitlement; keep requests bounded.',
  },
  ...['Wilson Parking', 'Secure Parking', 'Care Park', 'First Parking', 'Parkopedia', 'EasyPark'].map((vendor) => ({
    sku: `private-parking-${vendor.toLowerCase().replace(/\s+/g, '-')}`, vendor, billingUnit: 'facility feed', currency: 'AUD' as const, period: 'month' as const,
    baseFee: '0', perUnits: 1, tiers: [], quotationRequired: true, sourceUrl: 'Commercial agreement required', verifiedOn: null,
    notes: 'No public developer API or price confirmed. Commercial quotation required.',
  })),
  ...([
    ['opus-5-5', 'Claude Opus 5.5', '4', '20', 'Default model for Ask MoveAU.'],
    ['sonnet-5-5', 'Claude Sonnet 5.5', '2', '10', 'Set AI_ASSISTANT_MODEL=claude-sonnet-5-5 to use it.'],
    ['haiku-5-5', 'Claude Haiku 5.5', '0.10', '0.50', 'Prices for prompts up to 100,000 tokens (Ask MoveAU prompts are about 1,500). Set AI_ASSISTANT_MODEL=claude-haiku-5-5 to use it.'],
  ] as const).flatMap(([id, name, input, output, note]) => [
    {
      sku: `anthropic-claude-${id}-input`, vendor: 'Anthropic', billingUnit: 'input token', currency: 'USD' as const, period: 'month' as const, baseFee: '0', perUnits: 1_000_000,
      tiers: [{ upTo: null, unitPrice: input }], quotationRequired: false, sourceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing', verifiedOn: '2026-12-07',
      notes: `${name} base input, US$${input} per million tokens. ${note} US-only inference (inference_geo) costs 1.1x; MoveAU does not set it.`,
    },
    {
      sku: `anthropic-claude-${id}-output`, vendor: 'Anthropic', billingUnit: 'output token (includes thinking)', currency: 'USD' as const, period: 'month' as const, baseFee: '0', perUnits: 1_000_000,
      tiers: [{ upTo: null, unitPrice: output }], quotationRequired: false, sourceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing', verifiedOn: '2026-12-07',
      notes: `${name} output, US$${output} per million tokens. Thinking tokens are billed as output.`,
    },
  ]),
  {
    sku: 'anthropic-assistant-request', vendor: 'Anthropic', billingUnit: 'Ask MoveAU request (count only)', currency: 'USD', period: 'month', baseFee: '0', perUnits: 1,
    tiers: [{ upTo: null, unitPrice: '0' }], quotationRequired: false, sourceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing', verifiedOn: '2026-12-07',
    notes: 'Counts Claude requests for the AI_ASSISTANT_MONTHLY_REQUEST_LIMIT cap. The cost is in the token rows, not here.',
  },
  {
    sku: 'spoken-voice-characters', vendor: 'Google Cloud / ElevenLabs', billingUnit: 'character read by the natural voice (count only)', currency: 'USD', period: 'month', baseFee: '0', perUnits: 1,
    tiers: [{ upTo: null, unitPrice: '0' }], quotationRequired: false, sourceUrl: 'https://cloud.google.com/text-to-speech/pricing', verifiedOn: '2026-12-08',
    notes: 'Counts characters for the SPOKEN_VOICE_MONTHLY_CHARACTERS cap. Count-only row, verified as such on 2026-12-08: no price per character is claimed here, so no AUD amount is added to the budget. Check the provider\'s pricing page and set the cap to suit.',
  },
  {
    sku: 'spoken-hearing-seconds', vendor: 'ElevenLabs / Google Cloud', billingUnit: 'second of audio transcribed by cloud hearing (count only)', currency: 'USD', period: 'month', baseFee: '0', perUnits: 1,
    tiers: [{ upTo: null, unitPrice: '0' }], quotationRequired: false, sourceUrl: 'https://elevenlabs.io/pricing/api', verifiedOn: '2026-12-12',
    notes: 'Counts seconds for the SPOKEN_HEARING_MONTHLY_SECONDS cap. Count-only row, verified as such on 2026-12-12: no price per second is claimed here, so no AUD amount is added to the budget. Public pages seen on 2026-12-12 listed ElevenLabs Scribe at about US$0.20 to US$0.22 an hour and Google Cloud Speech-to-Text V1 at about US$0.024 a minute after a free hour; neither page could be read whole, so check the provider\'s pricing page and set the cap to suit.',
  },
  {
    sku: 'planet-satellite-tasking', vendor: 'Planet', billingUnit: 'scene', currency: 'USD', period: 'once', baseFee: '0', perUnits: 1,
    tiers: [], quotationRequired: true, sourceUrl: 'https://www.planet.com/pricing/satellite-tasking/', verifiedOn: null,
    notes: 'Disabled by default. Tasking is per order, not a live feed. Quote required before any order.',
  },
];

export function findSchedule(sku: string): PriceSchedule {
  const schedule = PRICING_REGISTER.find((item) => item.sku === sku);
  if (!schedule) throw new Error(`Unknown SKU ${sku}.`);
  return schedule;
}
