/**
 * The traveller's own car on the map while they drive: a small 3D body in the
 * colour they chose (body, cabin and four wheels), pointing the way the phone
 * is heading, lifted a little off the road so it stands up when the map is
 * tilted. From straight above it reads as a car seen from the top. It
 * replaces the blue dot only while the phone moves at driving pace with a
 * heading; stopped, or on foot, the dot comes back.
 */
import type { Feature, FeatureCollection, Polygon } from 'geojson';
import type { FillExtrusionLayerSpecification } from 'maplibre-gl';
import { moveAlong, type LngLat } from './liveVehicles';

export const CAR_SOURCE = 'me-car';
export const CAR_LAYER = 'me-car';

/** Typical small-car dimensions, metres. */
const CAR = { length: 4.5, width: 1.85, bodyHeight: 0.75, cabinLength: 2.1, cabinWidth: 1.6, cabinHeight: 0.7, wheel: { length: 0.62, width: 0.22, height: 0.6 } };

/** Faster than a brisk walk and slower than a train: driving pace, metres a second. */
export const DRIVING_FROM_MPS = 2.5;

/** The colours a driver can pick for their car in Profile; the first is the default. */
export const CAR_COLOURS: ReadonlyArray<readonly [id: string, name: string, hex: string]> = [
  ['red', 'Red', '#d7382f'],
  ['white', 'White', '#f2f2f2'],
  ['black', 'Black', '#2b2b2f'],
  ['silver', 'Silver', '#b9bcc4'],
  ['blue', 'Blue', '#2f6fd6'],
  ['gold', 'Gold', '#e8b931'],
  ['green', 'Green', '#2e9a63'],
];

export function carColourHex(id: string | null | undefined): string {
  return CAR_COLOURS.find(([key]) => key === id)?.[2] ?? CAR_COLOURS[0]![2];
}

/** Whether the phone is being driven: at driving pace with a heading, and not riding a train or bus. */
export function isDriving(fix: { speed: number | null; heading: number | null } | null, riding: boolean): boolean {
  return !riding && !!fix && fix.speed !== null && fix.speed >= DRIVING_FROM_MPS && fix.heading !== null;
}

function box(centre: LngLat, bearing: number, length: number, width: number, forward = 0, sideways = 0): Array<[number, number]> {
  const at = moveAlong(moveAlong(centre, bearing, forward), bearing + 90, sideways);
  const corners: Array<[number, number]> = [[length / 2, width / 2], [-length / 2, width / 2], [-length / 2, -width / 2], [length / 2, -width / 2]];
  const ring = corners.map(([ahead, right]) => {
    const point = moveAlong(moveAlong(at, bearing, ahead), bearing + 90, right);
    return [point.lng, point.lat] as [number, number];
  });
  ring.push(ring[0]!);
  return ring;
}

/**
 * How much larger than life the car is drawn, by zoom: a real 4.5 m car is a
 * speck at zoom 16, so like other navigation apps the car is drawn about twice
 * life size close up and grows as the map zooms out, never beyond eight times.
 */
export function carScale(zoom: number): number {
  return Math.min(8, Math.max(2, 2 * 2 ** (18 - zoom)));
}

/** The car's pieces as polygons with their own base and height, lowest first. */
export function carPieces(at: LngLat, bearing: number, colour: string, scale = 2): FeatureCollection<Polygon> {
  const piece = (ring: Array<[number, number]>, base: number, height: number, fill: string, part: string): Feature<Polygon> => ({ type: 'Feature', properties: { base: base * scale, height: height * scale, colour: fill, part }, geometry: { type: 'Polygon', coordinates: [ring] } });
  const w = CAR.wheel;
  const wheels = ([[1.4, 0.85], [1.4, -0.85], [-1.4, 0.85], [-1.4, -0.85]] as Array<[number, number]>).map(([forward, side]) => piece(box(at, bearing, w.length * scale, w.width * scale, forward * scale, side * scale), 0, w.height, '#1c1c1e', 'wheel'));
  return {
    type: 'FeatureCollection',
    features: [
      ...wheels,
      piece(box(at, bearing, CAR.length * scale, CAR.width * scale), 0.25, 0.25 + CAR.bodyHeight, colour, 'body'),
      // The cabin sits a touch behind the middle, as on most cars; its glass is darker than the paint.
      piece(box(at, bearing, CAR.cabinLength * scale, CAR.cabinWidth * scale, -0.3 * scale), 0.25 + CAR.bodyHeight, 0.25 + CAR.bodyHeight + CAR.cabinHeight, '#2a3340', 'cabin'),
    ],
  };
}

export function carLayer(): FillExtrusionLayerSpecification {
  return {
    id: CAR_LAYER, type: 'fill-extrusion', source: CAR_SOURCE, minzoom: 13,
    paint: { 'fill-extrusion-color': ['get', 'colour'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-opacity': 0.98, 'fill-extrusion-vertical-gradient': true },
  };
}
