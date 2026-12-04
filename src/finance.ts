interface CostEntry {
  sku: string;
  vendor: string;
  unit: string;
  billingUrl: string;
  currency: 'AUD' | 'USD' | 'EUR' | 'quote';
  minimum: number | null;
  minimumPeriod: 'month' | 'year' | 'once' | null;
  freeAllowance: string | null;
  paidTier: string | null;
  overage: string | null;
  terms: string;
}

const quotes: Record<string, readonly [string, string, string, string?]> = {
  'Traffic flow': ['TomTom or HERE', 'flow request', 'https://docs.tomtom.com/pricing'],
  'Other state feeds': ['State transport agencies', 'fetch', 'https://data.gov.au/'],
  FuelCheck: ['NSW Department of Customer Service', 'fetch', 'https://api.nsw.gov.au/fuel-price-check/apis'],
  'Other fuel feeds': ['State reporting schemes', 'fetch', 'https://www.accc.gov.au/consumers/petrol-and-fuel/fuel-price-apps-and-websites'],
  'Government parking': ['TfNSW / City of Melbourne', 'fetch', 'https://data.melbourne.vic.gov.au/explore/dataset/on-street-parking-bay-sensors/'],
  'Private parking': ['Operators and aggregators', 'facility-month', 'https://business.parkopedia.com/'],
  'Satellite imagery': ['Planet / Vantor / Airbus / SkyFi', 'scene, tasking or square kilometre', 'https://account.planet.com/pricing/satellite-tasking/'],
  'Language interpretation': ['Optional model vendor', 'input/output token', 'https://openai.com/api/pricing/'],
  'Transcription and speech': ['Optional speech vendor', 'audio minute / generated character', 'https://openai.com/api/pricing/'],
  'Private API and worker': ['Unselected hosting provider', 'compute hour / request', 'https://aws.amazon.com/fargate/pricing/'],
  'PostgreSQL and cache': ['Unselected hosting provider', 'instance-hour / GB', 'https://aws.amazon.com/rds/postgresql/pricing/'],
  Storage: ['Unselected cloud', 'GB-month', 'https://aws.amazon.com/s3/pricing/'],
  Egress: ['Unselected cloud', 'GB', 'https://aws.amazon.com/ec2/pricing/on-demand/#Data_Transfer'],
  Monitoring: ['Unselected cloud', 'GB ingested / retained', 'https://aws.amazon.com/cloudwatch/pricing/'],
  Domain: ['Unselected registrar', 'domain-year', 'https://www.auda.org.au/au-domain-names/au-domain-administration/registrars'],
  'Push delivery': ['Unselected notification service', 'message attempt', 'https://docs.expo.dev/push-notifications/faq/'],
  'Tax and FX': ['Merchant and account currency', 'invoice', 'https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst'],
};

const rows: CostEntry[] = [
  ...[['National routing', 'route request', '20,000 routing requests/month'], ['Geocoding', 'lookup', '20,000 geocodes/month'],
    ['Licensed map tiles', 'tile request', '200,000 raster tile requests/month']].map(([sku, unit, freeAllowance]) => ({
    sku, unit, vendor: 'TomTom candidate', billingUrl: 'https://docs.tomtom.com/pricing', currency: 'EUR' as const,
    minimum: 0, minimumPeriod: 'month' as const, freeAllowance, paidTier: 'Usage-based or enterprise terms', overage: 'Confirm SKU and contract.',
    terms: 'Public pricing reference. Confirm Australian rights, licensed combinations and plan availability before use.',
  })),
  { sku: 'Melbourne on-street sensor data', vendor: 'City of Melbourne', unit: 'public dataset query',
    billingUrl: 'https://data.melbourne.vic.gov.au/explore/dataset/on-street-parking-bay-sensors/information/', currency: 'AUD',
    minimum: 0, minimumPeriod: 'month', freeAllowance: 'Public access observed without a credential. No capacity entitlement verified.',
    paidTier: null, overage: null, terms: 'CC BY. Keep provider attribution and local request limits.' },
  { sku: 'TfNSW official data API', vendor: 'Transport for NSW', unit: 'request across the key',
    billingUrl: 'https://opendata.transport.nsw.gov.au/developers/api-basics', currency: 'quote', minimum: null, minimumPeriod: null,
    freeAllowance: 'Default Bronze quota 60,000/day, 5/sec. Confirm entitlement and permitted use.', paidTier: null,
    overage: 'Quota errors possible. Higher thresholds by arrangement.', terms: 'Confirm per-feed licence, attribution and application subscription.' },
  { sku: 'Public test basemap', vendor: 'OpenStreetMap Foundation', unit: 'tile request',
    billingUrl: 'https://operations.osmfoundation.org/policies/tiles/', currency: 'AUD', minimum: 0, minimumPeriod: 'month',
    freeAllowance: 'No published numerical entitlement or SLA.', paidTier: null, overage: 'Service can restrict abusive traffic.',
    terms: 'Manual QA, on-demand viewing, attribution and cache headers. No bulk download or production capacity assumption.' },
  { sku: 'Expo EAS', vendor: 'Expo', unit: 'build / update MAU / egress', billingUrl: 'https://expo.dev/pricing',
    currency: 'USD', minimum: 0, minimumPeriod: 'month', freeAllowance: '15 Android and 15 iOS builds and 1,000 Update MAU on Free when checked.',
    paidTier: 'Starter listed at US$19/month with US$45 build credit. Confirm account terms.', overage: 'Paid build/Update consumption varies.',
    terms: 'Expo plan terms and platform signing requirements apply.' },
  { sku: 'Apple Developer Program', vendor: 'Apple', unit: 'membership year', billingUrl: 'https://developer.apple.com/help/account/membership/program-enrollment/',
    currency: 'USD', minimum: 99, minimumPeriod: 'year', freeAllowance: 'No included TestFlight distribution on an unenrolled account.',
    paidTier: 'Apple Developer Program', overage: null, terms: 'Apple publishes local prices when available. Confirm the Australian enrolment checkout.' },
  { sku: 'Play Console', vendor: 'Google', unit: 'account registration', billingUrl: 'https://support.google.com/googleplay/android-developer/answer/6112435?hl=en',
    currency: 'USD', minimum: 25, minimumPeriod: 'once', freeAllowance: null, paidTier: 'One-time Google Play registration',
    overage: null, terms: 'Applies to Play Console registration. Android sideload and developer verification are separate.' },
  ...Object.entries(quotes).map(([sku, [vendor, unit, billingUrl, terms]]) => ({ sku, vendor, unit, billingUrl,
    currency: 'quote' as const, minimum: null, minimumPeriod: null, freeAllowance: null, paidTier: null, overage: null,
    terms: terms ?? 'Obtain provider terms and a quote for the deployment, volume and region.' })),
];

export const approvedSpendAud = 0;
export const checkedDate = '2026-12-04';

export function costRegister() {
  return rows.map(row => ({ ...row, rateStatus: row.minimum === null ? 'Quotation required' : 'Published minimum',
    referenceReviewedOn: row.currency !== 'quote' || row.sku === 'TfNSW official data API' ? checkedDate : null,
    audMonthly: row.currency === 'AUD' && row.minimum === 0 ? 0 : null,
    audAnnual: row.currency === 'AUD' && row.minimum === 0 ? 0 : null, billedAud: null,
    approval: 'No paid use approved', gstAndFx: 'AUD deployment model, GST and FX unset. Convert using verified checkout or invoice before approval.' }));
}

const profiles = [
  { name: 'Light', sessions: 2, driveShare: 0.3, waypoints: 1, tiles: 5, geocodes: 1, dataMB: 0.3 },
  { name: 'Normal', sessions: 8, driveShare: 0.5, waypoints: 4, tiles: 12, geocodes: 2, dataMB: 0.8 },
  { name: 'Heavy', sessions: 24, driveShare: 0.7, waypoints: 8, tiles: 20, geocodes: 2, dataMB: 1.5 },
];

export function monthlyProjections() {
  return [100, 1000, 10000, 50000, 100000, 1000000].flatMap(users => profiles.map(profile => {
    const sessions = users * profile.sessions;
    const driving = Math.round(sessions * profile.driveShare);
    return { users, profile: profile.name, sessions, quantities: {
      routeRequests: driving * (1 + profile.waypoints), tileRequests: sessions * profile.tiles,
      geocodes: sessions * profile.geocodes, egressGB: sessions * profile.dataMB / 1000,
      apiRequests: sessions, trafficFlowRequests: 0, fuelAndTransitFeedFetches: null,
      privateParkingFacilities: 0, storageGBMonths: null, monitoringGB: null, computeHours: null,
      aiInputTokens: 0, aiOutputTokens: 0, speechMinutes: 0, pushAttempts: 0, imageryOrders: 0,
      rolloutBuildsAndMemberships: null,
    }, estimatedAud: null };
  }));
}
