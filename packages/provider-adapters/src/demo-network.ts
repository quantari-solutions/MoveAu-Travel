import type { Cuisine, Diet, FoodPlace, LngLat, OpeningPeriod, PriceLevel, SourceInfo } from '@moveau/shared-types';
import type { TransitNetwork } from '@moveau/journey-planner';

/**
 * DEMONSTRATION DATA. A simplified Sydney rail network (Metro North West &
 * Bankstown line, and parts of the T1, T5 and T9 lines) for trip estimates,
 * and generated places to eat. Station positions are approximate; headways,
 * speeds, fares and every place to eat are invented and labelled Demo.
 */

const station = (id: string, name: string, lat: number, lng: number) => ({ id, name, location: { lat, lng } });

const STATIONS = [
  // Metro North West & Bankstown line. Ids match the Park&Ride records' linked stops.
  station('2155384', 'Tallawong', -33.6916, 150.906),
  station('2155383', 'Rouse Hill', -33.6913, 150.9244),
  station('2155382', 'Kellyville', -33.7135, 150.9353),
  station('2153478', 'Bella Vista', -33.7306, 150.944),
  station('2153477', 'Norwest', -33.7322, 150.9622),
  station('2154392', 'Hills Showground', -33.7278, 150.9873),
  station('2154391', 'Castle Hill', -33.7297, 151.004),
  station('2126158', 'Cherrybrook', -33.7367, 151.032),
  station('212110', 'Epping', -33.7727, 151.0822),
  station('211310', 'Macquarie University', -33.7752, 151.1153),
  station('2113352', 'Macquarie Park', -33.7787, 151.1255),
  station('2113351', 'North Ryde', -33.7965, 151.134),
  station('206710', 'Chatswood', -33.7969, 151.1806),
  station('demo-crows-nest', 'Crows Nest', -33.8264, 151.2017),
  station('demo-victoria-cross', 'Victoria Cross', -33.8393, 151.2069),
  station('demo-barangaroo', 'Barangaroo', -33.8614, 151.2033),
  station('200070', 'Martin Place', -33.8679, 151.2108),
  station('demo-gadigal', 'Gadigal', -33.8751, 151.2071),
  station('demo-central', 'Central', -33.8832, 151.207),
  // Sydney Trains.
  station('276220', 'Schofields', -33.6973, 150.8697),
  station('demo-quakers-hill', 'Quakers Hill', -33.731, 150.884),
  station('demo-penrith', 'Penrith', -33.7507, 150.6942),
  station('demo-st-marys', 'St Marys', -33.7622, 150.7746),
  station('demo-blacktown', 'Blacktown', -33.7686, 150.9058),
  station('214710', 'Seven Hills', -33.7744, 150.9365),
  station('demo-parramatta', 'Parramatta', -33.817, 151.0049),
  station('demo-strathfield', 'Strathfield', -33.8718, 151.0941),
  station('demo-town-hall', 'Town Hall', -33.8732, 151.2069),
  station('demo-wynyard', 'Wynyard', -33.8658, 151.2058),
  station('demo-north-sydney', 'North Sydney', -33.8404, 151.2073),
  station('demo-gordon', 'Gordon', -33.756, 151.154),
  station('207720', 'Hornsby', -33.7027, 151.099),
  station('211420', 'West Ryde', -33.8072, 151.0902),
  station('demo-liverpool', 'Liverpool', -33.9248, 150.9264),
];

const CITY_AND_NORTH_SHORE = ['demo-strathfield', 'demo-central', 'demo-town-hall', 'demo-wynyard', 'demo-north-sydney', '206710', 'demo-gordon', '207720'];

export const DEMO_NETWORK: TransitNetwork = {
  id: 'moveau-demo-network',
  synthetic: true,
  stations: STATIONS,
  lines: [
    {
      id: 'M1', code: 'M1', name: 'Metro North West & Bankstown Line', mode: 'metro', headwayMinutes: 4, speedKmh: 52,
      stationIds: ['2155384', '2155383', '2155382', '2153478', '2153477', '2154392', '2154391', '2126158', '212110', '211310', '2113352', '2113351', '206710', 'demo-crows-nest', 'demo-victoria-cross', 'demo-barangaroo', '200070', 'demo-gadigal', 'demo-central'],
    },
    {
      id: 'T1-richmond', code: 'T1', name: 'T1 North Shore & Western Line (Richmond branch)', mode: 'train', headwayMinutes: 15, speedKmh: 48,
      stationIds: ['276220', 'demo-quakers-hill', 'demo-blacktown', '214710', 'demo-parramatta', ...CITY_AND_NORTH_SHORE],
    },
    {
      id: 'T1-penrith', code: 'T1', name: 'T1 North Shore & Western Line', mode: 'train', headwayMinutes: 10, speedKmh: 52,
      stationIds: ['demo-penrith', 'demo-st-marys', 'demo-blacktown', '214710', 'demo-parramatta', ...CITY_AND_NORTH_SHORE],
    },
    {
      id: 'T9', code: 'T9', name: 'T9 Northern Line', mode: 'train', headwayMinutes: 15, speedKmh: 46,
      stationIds: ['207720', '212110', '211420', 'demo-strathfield', 'demo-central', 'demo-town-hall', 'demo-wynyard', 'demo-north-sydney', '206710', 'demo-gordon'],
    },
    {
      id: 'T5', code: 'T5', name: 'T5 Cumberland Line', mode: 'train', headwayMinutes: 30, speedKmh: 45,
      stationIds: ['276220', 'demo-quakers-hill', 'demo-blacktown', '214710', 'demo-parramatta', 'demo-liverpool'],
    },
  ],
  fareBands: [
    { maxKm: 10, cents: 420 },
    { maxKm: 20, cents: 520 },
    { maxKm: 35, cents: 600 },
    { maxKm: 65, cents: 800 },
  ],
  fareNote: 'Demo fare bands, not Opal fares.',
};

export function demoStationName(id: string): string | null {
  return STATIONS.find((item) => item.id === id)?.name ?? null;
}

// ---------------------------------------------------------------------------
// Places to eat
// ---------------------------------------------------------------------------

function hash(key: string): number {
  let value = 2166136261;
  for (let index = 0; index < key.length; index++) {
    value ^= key.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

interface Template {
  label: string;
  cuisines: Cuisine[];
  diets: Diet[];
  price: PriceLevel;
  hours: 'early' | 'day' | 'evening' | 'late';
  takeaway: boolean;
}

const TEMPLATES: Template[] = [
  { label: 'Corner Cafe', cuisines: ['cafe', 'australian'], diets: ['vegetarian', 'gluten_free'], price: 2, hours: 'early', takeaway: true },
  { label: 'Thai Kitchen', cuisines: ['thai'], diets: ['vegetarian', 'vegan', 'gluten_free'], price: 2, hours: 'evening', takeaway: true },
  { label: 'Curry House', cuisines: ['indian'], diets: ['vegetarian', 'vegan', 'halal'], price: 2, hours: 'evening', takeaway: true },
  { label: 'Dumpling Bar', cuisines: ['chinese'], diets: ['vegetarian'], price: 1, hours: 'day', takeaway: true },
  { label: 'Sushi Train', cuisines: ['japanese', 'seafood'], diets: ['vegetarian', 'gluten_free'], price: 2, hours: 'day', takeaway: true },
  { label: 'Pho Shop', cuisines: ['vietnamese'], diets: ['gluten_free'], price: 1, hours: 'day', takeaway: true },
  { label: 'Trattoria', cuisines: ['italian', 'pizza'], diets: ['vegetarian'], price: 3, hours: 'evening', takeaway: false },
  { label: 'Burger Joint', cuisines: ['burgers'], diets: ['halal'], price: 2, hours: 'late', takeaway: true },
  { label: 'Lebanese Grill', cuisines: ['lebanese'], diets: ['halal', 'vegetarian', 'vegan'], price: 2, hours: 'late', takeaway: true },
  { label: 'Bakehouse', cuisines: ['bakery', 'cafe'], diets: ['vegetarian'], price: 1, hours: 'early', takeaway: true },
  { label: 'Korean BBQ', cuisines: ['korean'], diets: [], price: 3, hours: 'evening', takeaway: false },
  { label: 'Taqueria', cuisines: ['mexican'], diets: ['vegetarian', 'gluten_free'], price: 2, hours: 'evening', takeaway: true },
  { label: 'Greek Kitchen', cuisines: ['greek'], diets: ['vegetarian', 'halal'], price: 2, hours: 'day', takeaway: true },
  { label: 'Salad Bar', cuisines: ['healthy', 'cafe'], diets: ['vegetarian', 'vegan', 'gluten_free'], price: 2, hours: 'day', takeaway: true },
  { label: 'Deli', cuisines: ['cafe'], diets: ['kosher', 'vegetarian'], price: 2, hours: 'day', takeaway: true },
  { label: 'Thali Cafe', cuisines: ['indian', 'cafe'], diets: ['vegetarian', 'vegan', 'gluten_free'], price: 1, hours: 'day', takeaway: true },
];

const HOURS: Record<Template['hours'], OpeningPeriod[]> = {
  early: [{ days: [1, 2, 3, 4, 5], open: '06:00', close: '15:00' }, { days: [0, 6], open: '07:00', close: '14:00' }],
  day: [{ days: [0, 1, 2, 3, 4, 5, 6], open: '08:00', close: '21:00' }],
  evening: [{ days: [0, 1, 2, 3, 4, 5, 6], open: '11:30', close: '22:00' }],
  late: [{ days: [0, 1, 2, 3, 4, 5, 6], open: '10:00', close: '02:00' }],
};

/** Suburbs and centres between the stations, so driving routes pass places too. */
const FOOD_AREAS: Array<{ name: string; location: LngLat }> = [
  ...STATIONS.map((item) => ({ name: item.name, location: item.location })),
  { name: 'Baulkham Hills', location: { lat: -33.7589, lng: 150.9926 } },
  { name: 'Glenhaven', location: { lat: -33.7063, lng: 151.0047 } },
  { name: 'Pennant Hills', location: { lat: -33.7381, lng: 151.0715 } },
  { name: 'Box Hill', location: { lat: -33.6421, lng: 150.8954 } },
  { name: 'Ryde', location: { lat: -33.8152, lng: 151.1049 } },
  { name: 'Lane Cove', location: { lat: -33.8147, lng: 151.1667 } },
  { name: 'Winston Hills', location: { lat: -33.7766, lng: 150.9810 } },
  { name: 'Northmead', location: { lat: -33.7843, lng: 150.9965 } },
  { name: 'Melbourne CBD', location: { lat: -37.8136, lng: 144.9631 } },
];

/** Three or four generated places around each area, deterministic so every run agrees. */
export function demoFoodPlaces(now: number): FoodPlace[] {
  const source: SourceInfo = {
    providerId: 'moveau-demo', providerName: 'MoveAU demonstration data', synthetic: true, observedAt: null,
    ingestedAt: new Date(now).toISOString(), attribution: 'Demonstration data. Not live.', licence: 'Synthetic',
  };
  const places: FoodPlace[] = [];
  for (const area of FOOD_AREAS) {
    const seed = hash(area.name);
    const count = 3 + (seed % 2);
    for (let index = 0; index < count; index++) {
      const template = TEMPLATES[(seed + index * 7) % TEMPLATES.length]!;
      const angle = ((hash(`${area.name}:${index}`) % 360) * Math.PI) / 180;
      const metres = 120 + (hash(`${area.name}#${index}`) % 380);
      const location = { lat: area.location.lat + (Math.sin(angle) * metres) / 110_540, lng: area.location.lng + (Math.cos(angle) * metres) / (111_320 * Math.cos((area.location.lat * Math.PI) / 180)) };
      const diets: FoodPlace['diets'] = {};
      for (const diet of template.diets) diets[diet] = true;
      // Some listings do not say what they cater for: unknown, not "no".
      const listsDiets = hash(`${area.name}!${index}`) % 5 !== 0;
      places.push({
        id: `demo-food:${area.name.toLowerCase().replace(/[^a-z]+/g, '-')}-${index}`,
        providerId: 'moveau-demo',
        name: `Demo ${template.label} (${area.name})`,
        location: { lat: Math.round(location.lat * 1e6) / 1e6, lng: Math.round(location.lng * 1e6) / 1e6 },
        cuisines: template.cuisines,
        diets: listsDiets ? diets : {},
        priceLevel: template.price,
        openingHours: hash(`${area.name}?${index}`) % 6 === 0 ? null : HOURS[template.hours],
        takeaway: template.takeaway,
        source,
      });
    }
  }
  return places;
}
