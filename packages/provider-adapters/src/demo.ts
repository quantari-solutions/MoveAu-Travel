import type {
  CostItem,
  Departure,
  FuelPrice,
  FuelStation,
  FuelType,
  JourneyLeg,
  LngLat,
  ParkingFacility,
  ParkingOccupancy,
  ParkingPrices,
  ProviderDescriptor,
  ServiceAlert,
  SourceInfo,
  TrafficIncident,
  TrafficSegment,
  TransportStop,
  VehiclePosition,
} from '@moveau/shared-types';
import { classifyAvailability, deriveCounts } from '@moveau/parking';
import { congestionLevel } from '@moveau/traffic';
import { drivingFuelCents } from '@moveau/cost-engine';
import type { JourneyOptionInput } from '@moveau/journey-planner';
import type { AdapterContext, FetchResult, FuelSnapshot, ParkingSnapshot, ProviderAdapter, TransportSnapshot } from './types';

/**
 * DEMONSTRATION DATA. Every record carries `synthetic: true` and the API and
 * UI label it. Park&Ride names, locations and capacities are public reference
 * data from the TfNSW Car Park API document (November 2026); their occupancy,
 * all prices, incidents, vehicles and timings here are generated.
 */
export const demoDescriptor: ProviderDescriptor = {
  id: 'moveau-demo',
  name: 'MoveAU demonstration data',
  kind: 'demo',
  jurisdictions: ['NSW'],
  capabilities: ['transport.vehicle_positions', 'transport.trip_updates', 'transport.alerts', 'parking.facilities', 'parking.occupancy', 'traffic.incidents', 'traffic.flow', 'fuel.prices'],
  credentialEnvVars: [],
  enableFlag: null,
  paid: false,
  docsUrl: null,
  pricingUrl: null,
  licence: 'Synthetic',
  attribution: 'Demonstration data. Not live.',
  refreshSeconds: 15,
  quota: null,
  verification: 'CONTRACT_TESTED',
  notes: 'Synthetic data for development and demonstrations. Never shown without a DEMO label.',
};

function source(now: number): SourceInfo {
  return { providerId: demoDescriptor.id, providerName: demoDescriptor.name, synthetic: true, observedAt: new Date(now - 45_000).toISOString(), ingestedAt: new Date(now).toISOString(), attribution: demoDescriptor.attribution, licence: 'Synthetic' };
}

/** Deterministic pseudo-random in [0, 1) from a string and a slot. */
function noise(key: string, slot: number): number {
  let hash = 2166136261 ^ slot;
  for (let index = 0; index < key.length; index++) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10_000) / 10_000;
}

// Built once: each Intl.DateTimeFormat holds native memory the garbage collector
// does not see, and the demo history calls this thousands of times at start-up.
const SYDNEY_CLOCK = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' });

function sydneyHour(now: number): number {
  const parts = SYDNEY_CLOCK.formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '0';
  const weekend = ['Sat', 'Sun'].includes(get('weekday'));
  const hour = Number(get('hour')) + Number(get('minute')) / 60;
  return weekend ? -hour : hour; // negative marks a weekend
}

/** Weekday commuter car park fill curve: empty overnight, fills 6-8:30, drains 15-19. */
function fillFraction(now: number, key: string): number {
  const hour = sydneyHour(now);
  if (hour < 0) return 0.15 + noise(key, Math.floor(now / 900_000)) * 0.15;
  const ramp = (x: number, start: number, end: number) => Math.min(1, Math.max(0, (x - start) / (end - start)));
  const base = 0.08 + 0.9 * ramp(hour, 5.75, 8.5) - 0.85 * ramp(hour, 15, 19.5);
  const jitter = (noise(key, Math.floor(now / 300_000)) - 0.5) * 0.06;
  const bias = noise(key, 0) * 0.12 - 0.04;
  return Math.min(1.02, Math.max(0.02, base + jitter + bias));
}

export const DEMO_PARK_AND_RIDE: Array<{ id: string; name: string; tsn: string; location: LngLat; spots: number }> = [
  { id: '26', name: 'Park&Ride – Tallawong P1', tsn: '2155384', location: { lat: -33.69163, lng: 150.906022 }, spots: 121 },
  { id: '27', name: 'Park&Ride – Tallawong P2', tsn: '2155384', location: { lat: -33.6905, lng: 150.9071 }, spots: 455 },
  { id: '28', name: 'Park&Ride – Tallawong P3', tsn: '2155384', location: { lat: -33.6926, lng: 150.9045 }, spots: 397 },
  { id: '29', name: 'Park&Ride – Kellyville (north)', tsn: '2155382', location: { lat: -33.7122, lng: 150.9349 }, spots: 351 },
  { id: '30', name: 'Park&Ride – Kellyville (south)', tsn: '2155382', location: { lat: -33.7148, lng: 150.9358 }, spots: 964 },
  { id: '31', name: 'Park&Ride – Bella Vista', tsn: '2153478', location: { lat: -33.730592, lng: 150.944024 }, spots: 777 },
  { id: '32', name: 'Park&Ride – Hills Showground', tsn: '2154392', location: { lat: -33.72782, lng: 150.987345 }, spots: 584 },
  { id: '33', name: 'Park&Ride – Cherrybrook', tsn: '2126158', location: { lat: -33.736703, lng: 151.031977 }, spots: 384 },
  { id: '24', name: 'Park&Ride – Schofields', tsn: '276220', location: { lat: -33.704477, lng: 150.873817 }, spots: 700 },
  { id: '25', name: 'Park&Ride – Hornsby', tsn: '207720', location: { lat: -33.702801, lng: 151.098494 }, spots: 145 },
  { id: '488', name: 'Park&Ride – Seven Hills', tsn: '214710', location: { lat: -33.774430434, lng: 150.936513359 }, spots: 1613 },
  { id: '14', name: 'Park&Ride – West Ryde', tsn: '211420', location: { lat: -33.807172, lng: 151.090229 }, spots: 151 },
];

/** Approximate Metro North West & Northern line stations for the demo. */
export const DEMO_METRO_LINE: Array<{ id: string; name: string; location: LngLat }> = [
  { id: '2155384', name: 'Tallawong', location: { lat: -33.6916, lng: 150.9060 } },
  { id: '2155383', name: 'Rouse Hill', location: { lat: -33.6913, lng: 150.9244 } },
  { id: '2155382', name: 'Kellyville', location: { lat: -33.7135, lng: 150.9353 } },
  { id: '2153478', name: 'Bella Vista', location: { lat: -33.7306, lng: 150.9440 } },
  { id: '2153477', name: 'Norwest', location: { lat: -33.7322, lng: 150.9622 } },
  { id: '2154392', name: 'Hills Showground', location: { lat: -33.7278, lng: 150.9873 } },
  { id: '2154391', name: 'Castle Hill', location: { lat: -33.7297, lng: 151.0040 } },
  { id: '2126158', name: 'Cherrybrook', location: { lat: -33.7367, lng: 151.0320 } },
  { id: '212110', name: 'Epping', location: { lat: -33.7727, lng: 151.0822 } },
  { id: '211310', name: 'Macquarie University', location: { lat: -33.7752, lng: 151.1153 } },
  { id: '2113352', name: 'Macquarie Park', location: { lat: -33.7787, lng: 151.1255 } },
  { id: '2113351', name: 'North Ryde', location: { lat: -33.7965, lng: 151.1340 } },
  { id: '206710', name: 'Chatswood', location: { lat: -33.7969, lng: 151.1806 } },
  { id: '200070', name: 'Martin Place', location: { lat: -33.8679, lng: 151.2108 } },
];

export function demoParking(now: number): ParkingSnapshot {
  const src = source(now);
  const facilities: ParkingFacility[] = [];
  const occupancy: ParkingOccupancy[] = [];
  for (const site of DEMO_PARK_AND_RIDE) {
    const id = `demo-carpark:${site.id}`;
    facilities.push({
      id, providerId: demoDescriptor.id, providerFacilityId: site.id, name: site.name, category: 'park_and_ride', operator: 'Transport for NSW',
      address: null, location: site.location, linkedStopId: site.tsn, totalSpaces: site.spots, accessibleSpaces: null, evSpaces: null,
      maxHeightMetres: null, openingHours: '24 hours', restrictions: 'Standard bays only.', eligibility: 'Free with an Opal trip (demo text; check signs).',
      bookingUrl: null, prices: { hourlyCents: null, dailyMaxCents: null, earlyBirdCents: null, weekendCents: null, overnightCents: null, confirmedFree: false }, source: src,
    });
    const occupied = Math.round(site.spots * fillFraction(now, site.id));
    const counts = deriveCounts({ capacity: site.spots, occupied });
    occupancy.push({
      facilityId: id, capacity: counts.capacity, occupied: counts.occupied, available: counts.available, occupancyPercent: counts.occupancyPercent,
      approximate: true, state: classifyAvailability({ available: counts.available, observedAt: now - 45_000, now, freshnessMs: 20 * 60_000, authoritative: true }), source: src,
    });
  }
  // Static listings with unknown live availability: shown as "P ?".
  const statics: Array<[string, string, LngLat, ParkingFacility['category'], number | null, number | null]> = [
    ['demo-cbd-1', 'Demo CBD car park (Kent St)', { lat: -33.8686, lng: 151.2045 }, 'underground', 2600, 1200],
    ['demo-cbd-2', 'Demo CBD car park (Goulburn St)', { lat: -33.8786, lng: 151.2071 }, 'multi_storey', 3500, 1500],
    ['demo-castle-towers', 'Demo shopping centre parking (Castle Hill)', { lat: -33.7319, lng: 151.0057 }, 'shopping_centre', null, null],
    ['demo-norwest-street', 'Demo street parking (Norwest Blvd)', { lat: -33.7335, lng: 150.9601 }, 'street_free', null, null],
  ];
  for (const [id, name, location, category, dailyMax, earlyBird] of statics) {
    facilities.push({
      id, providerId: demoDescriptor.id, providerFacilityId: id, name, category, operator: null, address: null, location, linkedStopId: null,
      totalSpaces: null, accessibleSpaces: null, evSpaces: null, maxHeightMetres: category === 'underground' ? 2.1 : null, openingHours: null,
      restrictions: category === 'street_free' ? '2P 8am-6pm Mon-Fri (demo text; physical signs take precedence).' : null, eligibility: null, bookingUrl: null,
      prices: { hourlyCents: null, dailyMaxCents: dailyMax, earlyBirdCents: earlyBird, weekendCents: null, overnightCents: null, confirmedFree: category === 'street_free' }, source: src,
    });
    occupancy.push({ facilityId: id, capacity: null, occupied: null, available: null, occupancyPercent: null, approximate: false, state: 'LOCATION_ONLY', source: src });
  }
  // Commercial car parks with demo counts and prices, near common destinations.
  const counted: Array<[string, string, LngLat, ParkingFacility['category'], number, ParkingPrices]> = [
    ['demo-cbd-martin-place', 'Demo car park (Castlereagh St, near Martin Place)', { lat: -33.8687, lng: 151.2099 }, 'underground', 420, { hourlyCents: 1800, dailyMaxCents: 7900, earlyBirdCents: 3900, weekendCents: 2000, overnightCents: null, confirmedFree: false }],
    ['demo-cbd-domain', 'Demo car park (The Domain)', { lat: -33.8706, lng: 151.2155 }, 'underground', 900, { hourlyCents: 900, dailyMaxCents: 3600, earlyBirdCents: 2900, weekendCents: 1500, overnightCents: null, confirmedFree: false }],
    ['demo-parramatta-church', 'Demo car park (Church St, Parramatta)', { lat: -33.8148, lng: 151.0034 }, 'multi_storey', 650, { hourlyCents: 500, dailyMaxCents: 2400, earlyBirdCents: 1600, weekendCents: 1000, overnightCents: null, confirmedFree: false }],
    ['demo-chatswood-victoria', 'Demo car park (Victoria Ave, Chatswood)', { lat: -33.7975, lng: 151.1830 }, 'shopping_centre', 1200, { hourlyCents: 400, dailyMaxCents: 3000, earlyBirdCents: null, weekendCents: null, overnightCents: null, confirmedFree: false }],
    ['demo-macquarie-park', 'Demo car park (Waterloo Rd, Macquarie Park)', { lat: -33.7790, lng: 151.1238 }, 'multi_storey', 500, { hourlyCents: 600, dailyMaxCents: 2200, earlyBirdCents: 1500, weekendCents: null, overnightCents: null, confirmedFree: false }],
    ['demo-blacktown-flushcombe', 'Demo council car park (Flushcombe Rd, Blacktown)', { lat: -33.7701, lng: 150.9068 }, 'council', 300, { hourlyCents: null, dailyMaxCents: null, earlyBirdCents: null, weekendCents: null, overnightCents: null, confirmedFree: true }],
    ['demo-central-railway-sq', 'Demo car park (Railway Square, Central)', { lat: -33.8840, lng: 151.2035 }, 'multi_storey', 380, { hourlyCents: 1100, dailyMaxCents: 4900, earlyBirdCents: 2500, weekendCents: 1800, overnightCents: null, confirmedFree: false }],
  ];
  for (const [id, name, location, category, capacity, prices] of counted) {
    facilities.push({
      id, providerId: demoDescriptor.id, providerFacilityId: id, name, category, operator: null, address: null, location, linkedStopId: null,
      totalSpaces: capacity, accessibleSpaces: null, evSpaces: null, maxHeightMetres: category === 'underground' ? 2.1 : null, openingHours: '24 hours',
      restrictions: null, eligibility: null, bookingUrl: null, prices, source: src,
    });
    const counts = deriveCounts({ capacity, occupied: Math.round(capacity * Math.min(0.97, fillFraction(now, id))) });
    occupancy.push({
      facilityId: id, capacity: counts.capacity, occupied: counts.occupied, available: counts.available, occupancyPercent: counts.occupancyPercent,
      approximate: true, state: classifyAvailability({ available: counts.available, observedAt: now - 45_000, now, freshnessMs: 20 * 60_000, authoritative: true }), source: src,
    });
  }
  return { facilities, occupancy };
}

const DEMO_FUEL_SITES: Array<{ id: string; suburb: string; location: LngLat; offset: number }> = [
  { id: 'f1', suburb: 'Kellyville', location: { lat: -33.7066, lng: 150.9541 }, offset: 6 },
  { id: 'f2', suburb: 'Rouse Hill', location: { lat: -33.6838, lng: 150.9156 }, offset: -4 },
  { id: 'f3', suburb: 'Bella Vista', location: { lat: -33.7398, lng: 150.9550 }, offset: 2 },
  { id: 'f4', suburb: 'Baulkham Hills', location: { lat: -33.7612, lng: 150.9874 }, offset: 9 },
  { id: 'f5', suburb: 'Castle Hill', location: { lat: -33.7302, lng: 151.0112 }, offset: 11 },
  { id: 'f6', suburb: 'Schofields', location: { lat: -33.6967, lng: 150.8803 }, offset: -9 },
  { id: 'f7', suburb: 'Seven Hills', location: { lat: -33.7766, lng: 150.9433 }, offset: -12 },
  { id: 'f8', suburb: 'Epping', location: { lat: -33.7735, lng: 151.0794 }, offset: 4 },
  { id: 'f9', suburb: 'Blacktown', location: { lat: -33.7686, lng: 150.9058 }, offset: -15 },
  { id: 'f10', suburb: 'Glenhaven', location: { lat: -33.7037, lng: 151.0026 }, offset: 7 },
];

const FUEL_BASE: Partial<Record<FuelType, number>> = { U91: 182.9, E10: 179.9, P95: 197.9, P98: 205.9, DL: 189.9, LPG: 99.9 };

export function demoFuel(now: number): FuelSnapshot {
  const src = source(now);
  const day = Math.floor(now / 86_400_000);
  const stations: FuelStation[] = DEMO_FUEL_SITES.map((site) => ({
    id: `demo-fuel:${site.id}`, providerId: demoDescriptor.id, providerStationId: site.id, brand: 'Demo', name: `Demo Fuel ${site.suburb}`,
    address: `${site.suburb} NSW`, location: site.location, jurisdiction: 'NSW', openingHours: '24 hours', source: src,
  }));
  const prices: FuelPrice[] = DEMO_FUEL_SITES.flatMap((site) =>
    (Object.entries(FUEL_BASE) as Array<[FuelType, number]>).map(([fuelType, base]) => ({
      stationId: `demo-fuel:${site.id}`,
      fuelType,
      centsPerLitre: Math.round((base + site.offset + (noise(site.id + fuelType, day) - 0.5) * 6) * 10) / 10,
      effectiveFrom: new Date(now - 3 * 3600_000).toISOString(),
      effectiveUntil: null,
      reportedAt: new Date(now - 3 * 3600_000).toISOString(),
      state: 'REPORTED' as const,
      source: src,
    })),
  );
  return { stations, prices };
}

export function demoIncidents(now: number): TrafficIncident[] {
  const src = source(now);
  const make = (id: string, category: TrafficIncident['category'], title: string, location: LngLat, roads: string[], closure: boolean, severity: TrafficIncident['severity'], description: string): TrafficIncident => ({
    id: `demo-incident:${id}`, category, severity, title: `[Demo] ${title}`, description, location, roads, direction: null, isClosure: closure,
    startedAt: new Date(now - 40 * 60_000).toISOString(), lastUpdatedAt: new Date(now - 5 * 60_000).toISOString(), expectedClearanceAt: null, ended: false,
    sourceRecordIds: [`demo:${id}`], sources: [src],
  });
  return [
    make('m2-crash', 'crash', 'Crash – M2 Motorway citybound near Pennant Hills Rd', { lat: -33.7724, lng: 151.0675 }, ['M2 Motorway, West Pennant Hills'], false, 'moderate', 'One lane closed. Allow extra travel time.'),
    make('windsor-rd', 'roadworks', 'Roadworks – Windsor Rd, Kellyville', { lat: -33.7114, lng: 150.9584 }, ['Windsor Road, Kellyville'], false, 'minor', 'Lane closures 9am-3pm.'),
    make('old-northern', 'closure', 'Road closed – Old Northern Rd, Glenhaven (burst water main)', { lat: -33.7063, lng: 151.0047 }, ['Old Northern Road, Glenhaven'], true, 'major', 'Diversions in place. Use Glenhaven Rd.'),
  ];
}

export function demoTrafficSegments(now: number): TrafficSegment[] {
  const src = source(now);
  const peak = Math.abs(sydneyHour(now));
  const peakFactor = peak >= 6.5 && peak <= 9.5 ? 0.45 : peak >= 15.5 && peak <= 18.5 ? 0.55 : 0.9;
  const segments: Array<[string, string, LngLat[], number]> = [
    ['m2', 'M2 Motorway', [{ lat: -33.7577, lng: 150.9853 }, { lat: -33.7634, lng: 151.0214 }, { lat: -33.7724, lng: 151.0675 }, { lat: -33.7818, lng: 151.1129 }], 100],
    ['windsor', 'Windsor Road', [{ lat: -33.6881, lng: 150.9195 }, { lat: -33.7114, lng: 150.9584 }, { lat: -33.7487, lng: 150.9804 }], 70],
    ['old-windsor', 'Old Windsor Road', [{ lat: -33.7090, lng: 150.9343 }, { lat: -33.7417, lng: 150.9566 }, { lat: -33.7790, lng: 150.9738 }], 80],
    ['m7', 'M7 Motorway', [{ lat: -33.7097, lng: 150.8865 }, { lat: -33.7480, lng: 150.9008 }, { lat: -33.7845, lng: 150.9133 }], 100],
    ['pennant', 'Pennant Hills Road', [{ lat: -33.7381, lng: 151.0715 }, { lat: -33.7724, lng: 151.0675 }, { lat: -33.8007, lng: 151.0430 }], 60],
  ];
  return segments.map(([id, roadName, geometry, freeFlow], index) => {
    const current = Math.round(freeFlow * Math.min(1, peakFactor + noise(id, Math.floor(now / 300_000)) * 0.4 - index * 0.03));
    return { id: `demo-segment:${id}`, roadName, geometry, currentSpeedKmh: current, freeFlowSpeedKmh: freeFlow, level: congestionLevel(current, freeFlow), source: src };
  });
}

/** Demo metro trains: one every 4 minutes each way, interpolated between stations. */
export function demoVehicles(now: number): VehiclePosition[] {
  const src = source(now);
  const line = DEMO_METRO_LINE;
  const minutesPerHop = 2.5;
  const journeyMinutes = (line.length - 1) * minutesPerHop;
  const vehicles: VehiclePosition[] = [];
  for (const direction of [1, -1] as const) {
    for (let k = 0; k < Math.ceil(journeyMinutes / 4); k++) {
      const progress = ((now / 60_000 + k * 4 + (direction === 1 ? 0 : 2)) % journeyMinutes) / minutesPerHop;
      const hop = Math.floor(progress);
      const fraction = progress - hop;
      const stations = direction === 1 ? line : [...line].reverse();
      const from = stations[hop]!;
      const to = stations[Math.min(hop + 1, stations.length - 1)]!;
      vehicles.push({
        vehicleId: `demo-metro-${direction === 1 ? 'S' : 'N'}${k}`, tripId: `demo-trip-${direction}-${k}`, routeId: 'M1', mode: 'metro',
        label: direction === 1 ? 'M1 to Sydenham (demo)' : 'M1 to Tallawong (demo)',
        location: { lat: from.location.lat + (to.location.lat - from.location.lat) * fraction, lng: from.location.lng + (to.location.lng - from.location.lng) * fraction },
        bearing: null, speedMetresPerSecond: null, occupancy: null, positionSource: 'GPS', state: 'LIVE', source: src,
      });
    }
  }
  return vehicles;
}

export function demoStops(): TransportStop[] {
  return DEMO_METRO_LINE.map((station) => ({ id: `demo-stop:${station.id}`, providerId: demoDescriptor.id, name: `${station.name} Station`, location: station.location, modes: ['metro'], parentStationId: null, platformCode: null, wheelchairAccessible: true }));
}

export function demoDepartures(stopId: string, now: number): Departure[] {
  const station = DEMO_METRO_LINE.find((item) => `demo-stop:${item.id}` === stopId);
  if (!station) return [];
  const src = source(now);
  const firstMinute = Math.ceil(now / 240_000) * 240_000;
  return Array.from({ length: 6 }, (_, index) => {
    const scheduled = firstMinute + index * 240_000;
    const delay = noise(stopId, Math.floor(scheduled / 240_000)) > 0.8 ? 120 : 0;
    const cancelled = index === 4 && noise(stopId, Math.floor(now / 3_600_000)) > 0.9;
    return {
      tripId: `demo-trip-${index}`, routeId: 'M1', routeShortName: 'M1', mode: 'metro' as const, headsign: 'Sydenham', stopId,
      platform: index % 2 === 0 ? '1' : '2', scheduledDeparture: new Date(scheduled).toISOString(),
      expectedDeparture: cancelled ? null : new Date(scheduled + delay * 1000).toISOString(), delaySeconds: cancelled ? null : delay,
      state: cancelled ? ('CANCELLED' as const) : ('LIVE' as const), cancelled, source: src,
    };
  });
}

export function demoAlerts(now: number): ServiceAlert[] {
  return [
    {
      id: 'demo-alert-1', title: '[Demo] Trackwork this weekend: buses replace Metro between Chatswood and Sydenham',
      description: 'Demonstration alert. Allow extra travel time.', severity: 'warning', modes: ['metro', 'replacement_bus'], routeIds: ['M1'],
      stopIds: ['206710', 'demo-crows-nest', 'demo-victoria-cross', 'demo-barangaroo', '200070', 'demo-gadigal', 'demo-central'],
      activeFrom: new Date(now).toISOString(), activeUntil: new Date(now + 3 * 86_400_000).toISOString(), source: source(now),
    },
    {
      id: 'demo-alert-2', title: '[Demo] Signal repairs at Strathfield: T1 and T9 trains may run up to 15 minutes late',
      description: 'Demonstration alert. Check the next departure before you leave.', severity: 'warning', modes: ['train'], routeIds: ['T1', 'T9'],
      stopIds: ['demo-strathfield'], activeFrom: new Date(now - 30 * 60_000).toISOString(), activeUntil: new Date(now + 6 * 3_600_000).toISOString(), source: source(now),
    },
  ];
}

/** The four-way comparison from the master requirements, for the demo commute. */
export function demoJourneyOptions(now: number, availableAtTallawong: number | null): JourneyOptionInput[] {
  const leg = (mode: JourneyLeg['mode'], label: string, minutes: number, distanceKm: number | null = null): JourneyLeg => ({ mode, label, durationMinutes: minutes, distanceKm, state: 'ESTIMATED' });
  const item = (kind: CostItem['kind'], label: string, cents: number | null, explanation: string, optional = false): CostItem => ({ kind, label, amountCents: cents, certainty: cents === null ? 'UNKNOWN' : 'ESTIMATED', optional, explanation: `${explanation} (demo estimate)` });
  const petrol = 182.9;
  return [
    {
      id: 'A', title: 'Drive to the CBD and park', kind: 'drive', departAt: now, reliability: null, parking: null, disruptions: [],
      legs: [leg('drive', 'Drive via M2 and Lane Cove Tunnel', 55, 38), leg('park', 'Find a space', 4), leg('walk', 'Walk to work', 6, 0.5)],
      costItems: [
        item('fuel', 'Fuel', drivingFuelCents(38, 8, petrol), `38 km at 8 L/100 km and ${petrol} c/L`),
        item('toll', 'Tolls', 1068, 'M2 and Lane Cove Tunnel'),
        item('parking', 'CBD parking (early bird)', 3200, 'Typical early-bird rate'),
      ],
    },
    {
      id: 'B', title: 'Drive to Tallawong, then Metro', kind: 'drive_park_ride', departAt: now, reliability: null, disruptions: [],
      parking: { facilityId: 'demo-carpark:27', availableSpaces: availableAtTallawong, state: availableAtTallawong === null ? 'UNKNOWN' : 'ESTIMATED' },
      legs: [leg('drive', 'Drive to Tallawong', 9, 6), leg('walk', 'Car park to platform', 4, 0.3), leg('wait', 'Wait for Metro', 3), leg('metro', 'Metro to Martin Place', 51), leg('walk', 'Walk to work', 5, 0.4)],
      costItems: [item('fuel', 'Fuel', drivingFuelCents(6, 8, petrol), `6 km at 8 L/100 km`), item('parking', 'Park&Ride', 0, 'Free with an Opal trip'), item('fare', 'Opal fare', 520, 'Peak adult fare')],
    },
    {
      id: 'C', title: 'Drive to Seven Hills, then train', kind: 'drive_park_ride', departAt: now, reliability: null, disruptions: [],
      parking: { facilityId: 'demo-carpark:488', availableSpaces: null, state: 'UNKNOWN' },
      legs: [leg('drive', 'Drive to Seven Hills', 14, 9), leg('walk', 'Car park to platform', 5, 0.4), leg('wait', 'Wait for train', 4), leg('train', 'T1 to Town Hall', 50), leg('walk', 'Walk to work', 7, 0.6)],
      costItems: [item('fuel', 'Fuel', drivingFuelCents(9, 8, petrol), '9 km at 8 L/100 km'), item('parking', 'Park&Ride', 0, 'Free with an Opal trip'), item('fare', 'Opal fare', null, 'Fare not available in demo')],
    },
    {
      id: 'D', title: 'Bus to Norwest, then Metro', kind: 'bus_and_train', departAt: now, reliability: null, parking: null, disruptions: [],
      legs: [leg('walk', 'Walk to bus stop', 6, 0.5), leg('bus', 'Bus 607X to Norwest', 14), leg('wait', 'Wait for Metro', 3), leg('metro', 'Metro to Martin Place', 43), leg('walk', 'Walk to work', 5, 0.4)],
      costItems: [item('fare', 'Opal fare (bus + Metro)', 520, 'Peak adult fare with transfer discount')],
    },
  ];
}

export function createDemoAdapter(): ProviderAdapter {
  const ok = <T>(data: T, now: number): FetchResult<T> => ({ ok: true, data, fetchedAt: now, rejected: 0, notes: ['Synthetic demonstration data.'] });
  return {
    descriptor: demoDescriptor,
    configuredStatus: (config) => (config.DATA_MODE === 'live' ? { status: 'DISABLED', reason: 'DATA_MODE=live: demo data is off.' } : { status: 'DEMO', reason: 'Synthetic data, clearly labelled.' }),
    async fetchParking(context: AdapterContext) { return ok(demoParking(context.now()), context.now()); },
    async fetchFuel(context: AdapterContext) { return ok(demoFuel(context.now()), context.now()); },
    async fetchIncidents(context: AdapterContext) { return ok(demoIncidents(context.now()), context.now()); },
    async fetchTrafficFlow(context: AdapterContext) { return ok(demoTrafficSegments(context.now()), context.now()); },
    async fetchTransport(context: AdapterContext): Promise<FetchResult<TransportSnapshot>> { return ok({ vehicles: demoVehicles(context.now()), alerts: demoAlerts(context.now()) }, context.now()); },
  };
}
