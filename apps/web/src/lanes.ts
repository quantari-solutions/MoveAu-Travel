/**
 * Lane guidance: which lanes reach the next manoeuvre, in words and as arrows.
 * The lanes come with the route (OpenStreetMap's markings); a manoeuvre
 * without them simply shows none.
 */
import type { LaneArrow, RouteLane } from './api';

/** Lanes are shown from this far out when driving. */
export const LANES_FROM_METRES = 800;

const count = (lanes: number) => (lanes === 1 ? 'lane' : `${lanes === 2 ? 'two' : lanes === 3 ? 'three' : lanes} lanes`);

/**
 * "Use the left lane", "Use the right two lanes", "Use the middle lane", or
 * null when the usable lanes are not one clear group (or nothing rules a lane out).
 */
export function laneWords(lanes: RouteLane[] | undefined): string | null {
  if (!lanes || lanes.length < 2) return null;
  const usable = lanes.map((lane) => lane.use !== 'no');
  const first = usable.indexOf(true);
  const last = usable.lastIndexOf(true);
  if (first < 0) return null;
  const many = last - first + 1;
  if (many === lanes.length || usable.slice(first, last + 1).includes(false)) return null;
  if (first === 0) return `Use the left ${count(many)}`;
  if (last === lanes.length - 1) return `Use the right ${count(many)}`;
  return `Use the middle ${count(many)}`;
}

/** Degrees clockwise from straight ahead that each arrow points. */
export const ARROW_TURN: Record<LaneArrow, number> = {
  through: 0,
  slight_left: -40,
  left: -90,
  sharp_left: -135,
  slight_right: 40,
  right: 90,
  sharp_right: 135,
  merge_left: -25,
  merge_right: 25,
  reverse: 180,
};

/**
 * One arrow in a 24 by 28 box: a stem up from the bottom, then a head that
 * points the arrow's way. A U-turn bends back down on the right-hand side,
 * the side traffic turns across in Australia.
 */
export function arrowPath(arrow: LaneArrow): string {
  if (arrow === 'reverse') return 'M9,26V12a4,4 0 0 1 8,0V19M13.5,15.5L17,19.5L20.5,15.5';
  const turn = (ARROW_TURN[arrow] * Math.PI) / 180;
  const bend: [number, number] = arrow === 'through' ? [12, 14] : [12, 15];
  const reach = arrow === 'through' ? 10 : 9;
  const tip: [number, number] = [bend[0] + Math.sin(turn) * reach, bend[1] - Math.cos(turn) * reach];
  const wing = (by: number): string => {
    const angle = turn + Math.PI + by;
    return `${(tip[0] + Math.sin(angle) * 5).toFixed(1)},${(tip[1] - Math.cos(angle) * 5).toFixed(1)}`;
  };
  const point = `${tip[0].toFixed(1)},${tip[1].toFixed(1)}`;
  return `M12,26L${bend[0]},${bend[1]}L${point}M${wing(0.6)}L${point}L${wing(-0.6)}`;
}

/** The lanes read out for a screen reader: "3 lanes. Use the left two lanes." */
export function lanesLabel(lanes: RouteLane[]): string {
  const words = laneWords(lanes);
  return `${lanes.length} lanes.${words ? ` ${words}.` : ''}`;
}
