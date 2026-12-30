/**
 * Angle maths for road signs: which way a sign faces, and which exit of a roundabout a path takes. Shared by the
 * offline build (scripts/build-road-signs.ts), the directions route and the tests.
 */

const RAD = Math.PI / 180;

/** A bearing folded into 0–359. */
export const cw = (degrees: number): number => ((degrees % 360) + 360) % 360;

/** The smaller angle between two bearings, 0–180. */
export function angleBetween(a: number, b: number): number {
  const d = Math.abs(cw(a) - cw(b));
  return d > 180 ? 360 - d : d;
}

/** The angle between a heading and a road's axis (a bearing with no direction, 0–179), 0–90. */
export function axisAngle(heading: number, axis: number): number {
  const d = angleBetween(heading, axis);
  return d > 90 ? 180 - d : d;
}

/** Compass bearing from a to b, degrees clockwise from north. */
export function bearingBetween(a: [number, number], b: [number, number]): number {
  const y = Math.sin((b[0] - a[0]) * RAD) * Math.cos(b[1] * RAD);
  const x = Math.cos(a[1] * RAD) * Math.sin(b[1] * RAD) - Math.sin(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((b[0] - a[0]) * RAD);
  return cw(Math.atan2(y, x) / RAD);
}

/**
 * Whether a sign is for traffic heading this way: along the road it stands on and, when it faces one way, that way.
 * A sign on a side street is at about 90° to a driver on the main road, so it is not theirs; a sign that faces the
 * other way (the far side of a junction) is at about 180°. A sign with no known axis is taken to be for everyone.
 */
export function facesHeading(sign: { axis?: number; dir?: number }, heading: number, within = 50): boolean {
  if (sign.dir !== undefined) return angleBetween(heading, sign.dir) <= within;
  if (sign.axis !== undefined) return axisAngle(heading, sign.axis) <= within;
  return true;
}

/**
 * Which exit a path takes at a roundabout, counting round from where it enters to where it leaves. Australia drives
 * on the left, so traffic goes round clockwise: from the centre, bearings grow. `exits` are the bearings from the
 * centre of each road leaving the roundabout. Null when the path does not leave by a mapped exit (it is passing
 * beside the roundabout, not through it).
 */
export function exitNumber(entryBearing: number, leaveBearing: number, exits: number[], tolerance = 25): number | null {
  if (!exits.some((exit) => angleBetween(exit, leaveBearing) <= tolerance)) return null;
  const turned = cw(leaveBearing - entryBearing);
  let count = 0;
  for (const exit of exits) {
    const at = cw(exit - entryBearing);
    // The road the path came in by is not an exit passed (its own exit, where there is one, sits at about 0°).
    if (at > 20 && at <= turned + tolerance) count += 1;
  }
  return count >= 1 ? count : null;
}

export function ordinal(n: number): string {
  return ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'][n - 1] ?? `${n}th`;
}
