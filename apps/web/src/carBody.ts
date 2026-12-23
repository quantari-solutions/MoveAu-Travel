/**
 * The traveller's own car on the map while they drive: when it is shown, how
 * big it is drawn, and the colours to choose from. The model itself is in
 * `models3d.ts` and is drawn by `carLayer3d.ts`. It replaces the blue dot
 * once the phone has moved at driving pace with a heading, and stays through
 * red lights and stops: for the whole of a navigation, and for ten minutes
 * after the last driving-pace fix otherwise. On board a train or bus, the
 * dot shows instead.
 */
export const CAR_LAYER = 'me-car';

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

/**
 * The navigation under way, as the map's own marker needs it: whether it is a
 * drive, and which way the route runs where the traveller is, for when the
 * phone gives no heading (stopped, or a browser that leaves it out).
 */
export const navCourse: { driving: boolean; bearing: number | null } = { driving: false, bearing: null };

/** How long the car stays after the last driving-pace fix, outside navigation: a stop at the shops, not a walk. */
export const CAR_LINGER_MS = 10 * 60_000;

/**
 * Whether the car is drawn rather than the dot: at driving pace now, or driven
 * recently (stopped at the lights, or in a queue), and for as long as a
 * navigation lasts once the phone has been driven on it. Riding a train or bus
 * always shows the dot.
 */
export function carShown(driving: boolean, riding: boolean, navigating: boolean, lastDrivenAt: number | null, now: number, drivingRoute = false): boolean {
  if (riding) return false;
  if (driving) return true;
  // Guided along a driving route: the car is there from the start, before the phone has reported any speed.
  if (navigating && drivingRoute) return true;
  if (lastDrivenAt === null) return false;
  return navigating || now - lastDrivenAt <= CAR_LINGER_MS;
}

/**
 * How much larger than life the car is drawn, by zoom: a real 4.3 m car is a
 * speck at zoom 16, so like a navigation unit the car is drawn about three and
 * a half times life size close up (some 30 points long) and grows as the map
 * zooms out, never beyond ten times.
 */
export function carScale(zoom: number): number {
  return Math.min(10, Math.max(3.5, 3.5 * 2 ** (18 - zoom)));
}
