import { createHash, timingSafeEqual } from 'node:crypto';
import { jurisdictions, record, type Feed, type Jurisdiction, type Place } from './model.ts';
import { unavailable, type Parking } from './provider.ts';
import { coordinate, distanceMetres } from './spatial.ts';
import { MINUTE } from './time.ts';

interface Observation { parking: Parking; jurisdiction: Jurisdiction }
export class ParkingInputError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

const idFormat = /^[a-zA-Z0-9_-]{1,48}$/;
const sha256 = (value: string) => createHash('sha256').update(value).digest();

export function partnerParking(id: string = '', secret: string = '') {
  const configured = idFormat.test(id) && /^[a-zA-Z0-9_-]{32,128}$/.test(secret);
  const expected = sha256(`Bearer ${secret}`);
  const observations = new Map<string, Observation>();
  const maximumFacilities = 100;
  let accepted = 0;

  function authorize(header: string | undefined) {
    if (!configured || !header || header.length > 160) return false;
    return timingSafeEqual(sha256(header), expected);
  }

  function accept(input: unknown, now: number) {
    if (!configured) throw new ParkingInputError('Parking operator onboarding is disabled.', 404);
    const value = record(input);
    const { facilityId, jurisdiction, name, capacity, available, feeCents, observedAt, accessible, rules } = value;
    const point = coordinate(value.coordinate);
    function count(value: unknown, limit: number): value is number {
      return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= limit;
    }
    if (typeof facilityId !== 'string' || !idFormat.test(facilityId) || typeof name !== 'string' || !name.trim() || name.length > 100
        || typeof jurisdiction !== 'string' || !Object.hasOwn(jurisdictions, jurisdiction)
        || !point || point[0] < 110 || point[0] > 156 || point[1] < -45 || point[1] > -9
        || (capacity !== null && !count(capacity, 100000)) || (available !== null && !count(available, 100000))
        || (available !== null && (capacity === null || Number(available) > Number(capacity)))
        || (feeCents !== null && !count(feeCents, 100000)) || (accessible !== null && typeof accessible !== 'boolean')
        || (rules !== null && (typeof rules !== 'string' || rules.length > 240))
        || typeof observedAt !== 'number' || !Number.isSafeInteger(observedAt) || observedAt > now || now - observedAt >= 10 * MINUTE) {
      throw new ParkingInputError('Invalid facility, coordinates, booking data, fee or observation timestamp.', 400);
    }
    for (const [key, item] of observations) if (now >= item.parking.source.expiresAt!) observations.delete(key);
    const parking: Parking = { id: `${id}/${facilityId}`, name: name.trim(), coordinate: point, capacity,
      available, feeCents, walkSeconds: null, accessible, hours: null, rules,
      source: { name: `Registered parking operator ${id}`, kind: 'observed', coverage: 'Operator-reported facility observation',
        observedAt, fetchedAt: now, expiresAt: observedAt + 10 * MINUTE } };
    const previous = observations.get(facilityId);
    if (previous && observedAt <= previous.parking.source.observedAt!) {
      const view = (item: Parking) => ({ ...item, source: { ...item.source, fetchedAt: 0 } });
      if (observedAt === previous.parking.source.observedAt && previous.jurisdiction === jurisdiction
          && JSON.stringify(view(previous.parking)) === JSON.stringify(view(parking))) return { facilityId, duplicate: true };
      throw new ParkingInputError('An observation with the same or a newer timestamp already exists.', 409);
    }
    if (!previous && observations.size >= maximumFacilities) throw new ParkingInputError('The local facility limit was reached.', 429);
    observations.set(facilityId, { parking, jurisdiction: jurisdiction as Jurisdiction });
    accepted++;
    return { facilityId, duplicate: false };
  }

  function nearby(centre: Place, now: number): Feed<Parking[]> {
    const facility = [...observations.values()].filter(item => item.jurisdiction === centre.jurisdiction
      && item.parking.source.expiresAt! > now && distanceMetres(centre.coordinate, item.parking.coordinate) <= 2000)
      .map(item => item.parking).sort((a, b) => b.source.fetchedAt - a.source.fetchedAt);
    return facility.length ? { data: facility, source: facility[0].source } : unavailable('No registered operator observations near this location.');
  }

  return { authorize, accept, nearby, status: () => ({ configured, accepted }) };
}
