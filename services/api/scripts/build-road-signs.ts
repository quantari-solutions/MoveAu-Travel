/**
 * Builds MoveAU's road-signs data file from an OpenStreetMap extract, offline (in GitHub Actions, weekly), so the live
 * server never has to ask the busy public Overpass servers while someone drives.
 *
 *   osmium tags-filter australia-latest.osm.pbf n/highway=... w/junction=roundabout -o signs.osm.pbf
 *   osmium getparents australia-latest.osm.pbf -I signs.osm.pbf -s -o with-roads.osm.pbf   # the roads the signs stand on
 *   osmium getid australia-latest.osm.pbf -I with-roads.osm.pbf -r -o full.osm.pbf           # and every point of those roads
 *   osmium cat full.osm.pbf -f opl -o signs.opl
 *   npx tsx services/api/scripts/build-road-signs.ts signs.opl road-signs-au.json.gz
 *
 * The file groups signs by 0.02° square; each sign is four numbers: its kind, its position in millionths of a degree
 * from the square's south-west corner, and one more (see offline-signs.ts): the axis of the road a stop, give way sign
 * or crossing stands on, or the one direction of travel it is for, so the phone can tell a sign on a side street from
 * one on the driver's road; or, for a roundabout, its radius and the bearing of each exit, so the exits can be
 * counted ("take the second exit"). Traffic lights within 35 m of each other (one junction's several mapped lights)
 * become one. The input is osmium's OPL text format, read three times (signs, then roads, then the points needed) so
 * the whole of Australia's roads never has to sit in memory.
 */
import { createReadStream, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { gzipSync } from 'node:zlib';
import { CELL_DEGREES, signKind, type RoadSignKind } from '../src/road-signs';
import { EXTRA_DIR, EXTRA_NONE, EXTRA_RING, OFFLINE_KINDS } from '../src/offline-signs';
import { angleBetween, axisAngle, bearingBetween, cw } from '../src/sign-geometry';

type Point = [number, number];

export interface OplNode {
  id: number;
  lng: number;
  lat: number;
  tags: Record<string, string>;
}
export interface OplWay {
  id: number;
  tags: Record<string, string>;
  nodes: number[];
}

/** OPL escapes spaces, commas, equals signs and the like as %hex%. */
const unescapeOpl = (text: string) => text.replace(/%([0-9a-fA-F]+)%/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));

function tagsOf(field: string): Record<string, string> {
  const tags: Record<string, string> = {};
  if (!field) return tags;
  for (const pair of field.split(',')) {
    const at = pair.indexOf('=');
    if (at < 0) continue;
    tags[unescapeOpl(pair.slice(0, at))] = unescapeOpl(pair.slice(at + 1));
  }
  return tags;
}

/** One line of OPL: a node with its position and tags, a way with its tags and node ids, or nothing (relations, blanks). */
export function parseOpl(line: string): { node: OplNode } | { way: OplWay } | null {
  const kind = line[0];
  if (kind !== 'n' && kind !== 'w') return null;
  const fields = line.split(' ');
  const id = Number(fields[0]!.slice(1));
  let tags: Record<string, string> = {};
  let x = NaN;
  let y = NaN;
  let nodes: number[] = [];
  for (const field of fields.slice(1)) {
    switch (field[0]) {
      case 'T':
        tags = tagsOf(field.slice(1));
        break;
      case 'x':
        x = Number(field.slice(1));
        break;
      case 'y':
        y = Number(field.slice(1));
        break;
      case 'N':
        nodes = field
          .slice(1)
          .split(',')
          .filter(Boolean)
          .map((ref) => Number(ref.slice(1)));
        break;
    }
  }
  if (kind === 'w') return { way: { id, tags, nodes } };
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { node: { id, lng: x, lat: y, tags } };
}

/** Roads a car drives on: the sign's road is one of these, never the footpath that crosses it. */
const ROAD = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road|busway)(_link)?$/;
export const isRoad = (highway: string | undefined): boolean => !!highway && ROAD.test(highway);

const metres = (a: Point, b: Point) => Math.hypot((a[0] - b[0]) * 111_320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110_570);

/** Traffic lights within `within` metres of one already kept are the same junction's. */
export function clusterLights(points: Point[], within = 35): Point[] {
  const kept: Point[] = [];
  const grid = new Map<string, Point[]>();
  const cell = (p: Point) => [Math.floor(p[0] / 0.0005), Math.floor(p[1] / 0.0005)] as const;
  for (const point of points) {
    const [cx, cy] = cell(point);
    let near = false;
    for (let dx = -1; dx <= 1 && !near; dx++) for (let dy = -1; dy <= 1 && !near; dy++) near = (grid.get(`${cx + dx},${cy + dy}`) ?? []).some((other) => metres(point, other) <= within);
    if (near) continue;
    kept.push(point);
    const key = `${cx},${cy}`;
    const here = grid.get(key);
    if (here) here.push(point);
    else grid.set(key, [point]);
  }
  return kept;
}

type Coords = Map<number, Point>;

/** The way's forward bearing at one of its nodes: from the node before to the node after (or the one neighbour it has). */
function forwardBearing(way: OplWay, at: number, coords: Coords): number | null {
  const here = coords.get(way.nodes[at]!);
  const before = at > 0 ? coords.get(way.nodes[at - 1]!) : undefined;
  const after = at < way.nodes.length - 1 ? coords.get(way.nodes[at + 1]!) : undefined;
  if (before && after) return bearingBetween(before, after);
  if (before && here) return bearingBetween(before, here);
  if (after && here) return bearingBetween(here, after);
  return null;
}

/**
 * Which way a stop or give way sign faces, from the road it stands on. A sign at the end of a road is for the traffic
 * reaching that end (the usual mapping: the last node of the side street, at the main road). A sign in the middle of
 * a one-way road, or one tagged with a direction, is for that direction. Otherwise it is for both directions along
 * the road's axis. A sign shared by several roads that do not line up (a four-way stop at the crossing point) is for
 * everyone, and gets nothing.
 */
export function facing(node: OplNode, ways: OplWay[], coords: Coords, kind: RoadSignKind): { axis?: number; dir?: number } {
  const roads = ways.filter((way) => isRoad(way.tags.highway) && way.tags.junction !== 'roundabout' && way.nodes.includes(node.id));
  if (!roads.length) return {};
  const ending = roads.filter((way) => way.nodes[0] === node.id || way.nodes[way.nodes.length - 1] === node.id);
  const candidates = kind === 'crossing' ? roads : ending.length ? ending : roads;
  if (candidates.length > 1) {
    const axes = candidates.map((way) => forwardBearing(way, way.nodes.indexOf(node.id), coords)).filter((value): value is number => value !== null);
    if (axes.length !== candidates.length || axes.some((axis) => axisAngle(axis, axes[0]!) > 30)) return {};
    return { axis: Math.round(cw(axes[0]!) % 180) };
  }
  const way = candidates[0]!;
  const at = way.nodes.indexOf(node.id);
  const forward = forwardBearing(way, at, coords);
  if (forward === null) return {};
  const direction = node.tags.direction;
  const oneway = way.tags.oneway;
  const last = way.nodes.length - 1;
  let dir: number | null = null;
  if (kind !== 'crossing') {
    if (direction === 'forward') dir = forward;
    else if (direction === 'backward') dir = forward + 180;
    else if (at === last && last > 0) dir = bearingBetween(coords.get(way.nodes[at - 1]!)!, coords.get(node.id)!);
    else if (at === 0 && last > 0) dir = bearingBetween(coords.get(way.nodes[1]!)!, coords.get(node.id)!);
    else if (oneway === 'yes' || oneway === '1' || oneway === 'true') dir = forward;
    else if (oneway === '-1') dir = forward + 180;
  }
  return dir === null ? { axis: Math.round(cw(forward) % 180) } : { dir: Math.round(cw(dir)) };
}

/** Whether traffic can leave along this way from its node at `at`, going away from the junction. */
function leavesBy(way: OplWay, at: number): Array<'forward' | 'backward'> {
  const oneway = way.tags.oneway;
  const forwardOk = oneway !== '-1';
  const backwardOk = !(oneway === 'yes' || oneway === '1' || oneway === 'true');
  const out: Array<'forward' | 'backward'> = [];
  if (at < way.nodes.length - 1 && forwardOk) out.push('forward');
  if (at > 0 && backwardOk) out.push('backward');
  return out;
}

export interface Ring {
  centre: Point;
  radius: number;
  exits: number[];
}

/** Bearings within 8° of one another are one exit (a road mapped twice at the ring). */
function uniqueBearings(bearings: number[]): number[] {
  const out: number[] = [];
  for (const bearing of bearings.map((b) => Math.round(cw(b))).sort((a, b) => a - b)) if (!out.some((kept) => angleBetween(kept, bearing) <= 8)) out.push(bearing);
  return out;
}

/**
 * A roundabout's ring (one way, or several that share nodes), its centre and radius, and the bearing from the centre
 * of each road that leaves it.
 */
export function ringOf(ringWays: OplWay[], waysAt: (node: number) => OplWay[], coords: Coords): Ring | null {
  const nodeIds = [...new Set(ringWays.flatMap((way) => way.nodes))];
  const points = nodeIds.map((id) => coords.get(id)).filter((point): point is Point => !!point);
  if (points.length < 3) return null;
  const centre: Point = [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length];
  const radius = points.reduce((sum, p) => sum + metres(centre, p), 0) / points.length;
  const exits: number[] = [];
  for (const id of nodeIds) {
    const point = coords.get(id);
    if (!point) continue;
    const arms = waysAt(id).filter((way) => isRoad(way.tags.highway) && way.tags.junction !== 'roundabout' && !ringWays.includes(way));
    if (arms.some((arm) => leavesBy(arm, arm.nodes.indexOf(id)).length > 0)) exits.push(bearingBetween(centre, point));
  }
  return { centre: [Number(centre[0].toFixed(6)), Number(centre[1].toFixed(6))], radius: Math.round(radius), exits: uniqueBearings(exits) };
}

/** A mini roundabout (a single node): its exits are the roads leading away from it. */
export function miniRing(node: OplNode, ways: OplWay[], coords: Coords): Ring {
  const here: Point = [node.lng, node.lat];
  const exits: number[] = [];
  for (const way of ways) {
    if (!isRoad(way.tags.highway)) continue;
    const at = way.nodes.indexOf(node.id);
    if (at < 0) continue;
    for (const direction of leavesBy(way, at)) {
      const next = coords.get(way.nodes[direction === 'forward' ? at + 1 : at - 1]!);
      if (next) exits.push(bearingBetween(here, next));
    }
  }
  return { centre: here, radius: 0, exits: uniqueBearings(exits) };
}

/** Groups roundabout ways that share a node into rings. */
export function groupRings(ways: OplWay[]): OplWay[][] {
  const parent = ways.map((_, index) => index);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const byNode = new Map<number, number>();
  ways.forEach((way, index) => {
    for (const node of way.nodes) {
      const other = byNode.get(node);
      if (other === undefined) byNode.set(node, index);
      else parent[find(index)] = find(other);
    }
  });
  const groups = new Map<number, OplWay[]>();
  ways.forEach((way, index) => {
    const root = find(index);
    const group = groups.get(root);
    if (group) group.push(way);
    else groups.set(root, [way]);
  });
  return [...groups.values()];
}

async function eachLine(input: string, each: (line: string) => void): Promise<void> {
  const lines = createInterface({ input: createReadStream(input), crlfDelay: Infinity });
  for await (const raw of lines) {
    const line = raw.trim();
    if (line) each(line);
  }
}

export async function build(input: string): Promise<{ file: Buffer; counts: Record<string, number> }> {
  // 1. The signs: nodes that are one.
  const signNodes = new Map<number, OplNode & { kind: RoadSignKind }>();
  await eachLine(input, (line) => {
    if (line[0] !== 'n') return;
    const parsed = parseOpl(line);
    if (!parsed || !('node' in parsed)) return;
    const kind = signKind(parsed.node.tags);
    if (kind) signNodes.set(parsed.node.id, { ...parsed.node, kind });
  });
  // 2. The roads: every highway way in the file (the signs' roads and the roundabouts' arms), indexed by the nodes that matter.
  const ways: OplWay[] = [];
  const ringWays: OplWay[] = [];
  await eachLine(input, (line) => {
    if (line[0] !== 'w') return;
    const parsed = parseOpl(line);
    if (!parsed || !('way' in parsed) || !parsed.way.tags.highway) return;
    ways.push(parsed.way);
    if (parsed.way.tags.junction === 'roundabout') ringWays.push(parsed.way);
  });
  const ringNodes = new Set(ringWays.flatMap((way) => way.nodes));
  const waysByNode = new Map<number, OplWay[]>();
  for (const way of ways) {
    for (const node of way.nodes) {
      if (!signNodes.has(node) && !ringNodes.has(node)) continue;
      const list = waysByNode.get(node);
      if (list) list.push(way);
      else waysByNode.set(node, [way]);
    }
  }
  const waysAt = (node: number) => waysByNode.get(node) ?? [];
  // 3. The points needed: the signs, their neighbours along their roads, the rings, and the first point of each arm.
  const needed = new Set<number>(ringNodes);
  for (const [node, list] of waysByNode) {
    needed.add(node);
    for (const way of list) {
      const at = way.nodes.indexOf(node);
      if (at > 0) needed.add(way.nodes[at - 1]!);
      if (at < way.nodes.length - 1) needed.add(way.nodes[at + 1]!);
    }
  }
  const coords: Coords = new Map();
  for (const sign of signNodes.values()) coords.set(sign.id, [sign.lng, sign.lat]);
  await eachLine(input, (line) => {
    if (line[0] !== 'n') return;
    const space = line.indexOf(' ');
    const id = Number(line.slice(1, space < 0 ? undefined : space));
    if (!needed.has(id) || coords.has(id)) return;
    const parsed = parseOpl(line);
    if (parsed && 'node' in parsed) coords.set(id, [parsed.node.lng, parsed.node.lat]);
  });

  // The signs, by kind, with what more is known of each.
  const byKind = new Map<RoadSignKind, Array<{ point: Point; extra: number }>>();
  const rings: number[][] = [];
  const add = (kind: RoadSignKind, point: Point, extra: number) => {
    const list = byKind.get(kind);
    if (list) list.push({ point, extra });
    else byKind.set(kind, [{ point, extra }]);
  };
  const addRing = (ring: Ring) => {
    rings.push([ring.radius, ...ring.exits]);
    add('roundabout', ring.centre, EXTRA_RING + rings.length - 1);
  };
  for (const sign of signNodes.values()) {
    const point: Point = [sign.lng, sign.lat];
    if (sign.kind === 'roundabout') {
      addRing(miniRing(sign, waysAt(sign.id), coords));
    } else if (sign.kind === 'stop' || sign.kind === 'give_way' || sign.kind === 'crossing') {
      const faces = facing(sign, waysAt(sign.id), coords, sign.kind);
      add(sign.kind, point, faces.dir !== undefined ? EXTRA_DIR + faces.dir : faces.axis !== undefined ? faces.axis : EXTRA_NONE);
    } else add(sign.kind, point, EXTRA_NONE);
  }
  for (const group of groupRings(ringWays)) {
    const ring = ringOf(group, waysAt, coords);
    if (ring) addRing(ring);
  }

  const counts: Record<string, number> = {};
  const cells: Record<string, number[]> = {};
  for (const [kind, signs] of byKind) {
    const shown = kind === 'signals' ? clusterLights(signs.map((sign) => sign.point)).map((point) => ({ point, extra: EXTRA_NONE })) : signs;
    counts[kind] = shown.length;
    const code = OFFLINE_KINDS.indexOf(kind);
    for (const { point, extra } of shown) {
      const x = Math.floor(point[0] / CELL_DEGREES);
      const y = Math.floor(point[1] / CELL_DEGREES);
      const list = (cells[`${x},${y}`] ??= []);
      list.push(code, Math.round((point[0] - x * CELL_DEGREES) * 1e6), Math.round((point[1] - y * CELL_DEGREES) * 1e6), extra);
    }
  }
  const body = { version: 2, generatedAt: new Date().toISOString(), source: 'OpenStreetMap (Geofabrik Australia extract), © OpenStreetMap contributors, ODbL', cellDegrees: CELL_DEGREES, kinds: OFFLINE_KINDS, counts, cells, rings };
  return { file: gzipSync(JSON.stringify(body), { level: 9 }), counts };
}

if (process.argv[1]?.endsWith('build-road-signs.ts')) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error('usage: build-road-signs.ts <signs.opl> <out.json.gz>');
    process.exit(2);
  }
  const { file, counts } = await build(input);
  writeFileSync(output, file);
  console.log(JSON.stringify({ bytes: file.length, counts }));
}
