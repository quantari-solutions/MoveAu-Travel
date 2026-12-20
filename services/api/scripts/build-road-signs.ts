/**
 * Builds MoveAU's road-signs data file from an OpenStreetMap extract, offline (in GitHub Actions, weekly), so the live
 * server never has to ask the busy public Overpass servers while someone drives.
 *
 *   osmium tags-filter australia-latest.osm.pbf n/highway=... -o signs.osm.pbf
 *   osmium export signs.osm.pbf -f geojsonseq -o signs.geojsonseq
 *   npx tsx services/api/scripts/build-road-signs.ts signs.geojsonseq road-signs-au.json.gz
 *
 * The file groups signs by 0.02° square; each sign is three numbers: its kind, and its position in millionths of a
 * degree from the square's south-west corner. Traffic lights within 35 m of each other (one junction's several mapped
 * lights) become one.
 */
import { createReadStream, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { gzipSync } from 'node:zlib';
import { CELL_DEGREES, signKind, type RoadSignKind } from '../src/road-signs';
import { OFFLINE_KINDS } from '../src/offline-signs';

interface Feature {
  type: 'Feature';
  geometry: { type: string; coordinates: unknown };
  properties: Record<string, string>;
}

/** A point for the feature: the node itself, or the middle of a roundabout's ring. */
export function pointOf(geometry: Feature['geometry']): [number, number] | null {
  if (geometry.type === 'Point') return geometry.coordinates as [number, number];
  const line = geometry.type === 'LineString' ? (geometry.coordinates as number[][]) : geometry.type === 'Polygon' ? (geometry.coordinates as number[][][])[0] : null;
  if (!line?.length) return null;
  // A closed ring repeats its first point at the end: counted once.
  const closed = line.length > 1 && line[0]![0] === line.at(-1)![0] && line[0]![1] === line.at(-1)![1];
  const ring = closed ? line.slice(0, -1) : line;
  const lng = ring.reduce((sum, point) => sum + point[0]!, 0) / ring.length;
  const lat = ring.reduce((sum, point) => sum + point[1]!, 0) / ring.length;
  return [lng, lat];
}

const metres = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * 111_320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110_570);

/** Traffic lights within `within` metres of one already kept are the same junction's. */
export function clusterLights(points: Array<[number, number]>, within = 35): Array<[number, number]> {
  const kept: Array<[number, number]> = [];
  const grid = new Map<string, Array<[number, number]>>();
  const cell = (p: [number, number]) => [Math.floor(p[0] / 0.0005), Math.floor(p[1] / 0.0005)] as const;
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

export async function build(input: string): Promise<{ file: Buffer; counts: Record<string, number> }> {
  const byKind = new Map<RoadSignKind, Array<[number, number]>>();
  const lines = createInterface({ input: createReadStream(input), crlfDelay: Infinity });
  for await (const raw of lines) {
    const line = raw.replace(/^\u001e/, '').trim();
    if (!line) continue;
    const feature = JSON.parse(line) as Feature;
    const kind = signKind(feature.properties ?? {});
    if (!kind) continue;
    const point = pointOf(feature.geometry);
    if (!point) continue;
    const list = byKind.get(kind);
    if (list) list.push(point);
    else byKind.set(kind, [point]);
  }
  const counts: Record<string, number> = {};
  const cells: Record<string, number[]> = {};
  for (const [kind, points] of byKind) {
    const shown = kind === 'signals' ? clusterLights(points) : points;
    counts[kind] = shown.length;
    const code = OFFLINE_KINDS.indexOf(kind);
    for (const [lng, lat] of shown) {
      const x = Math.floor(lng / CELL_DEGREES);
      const y = Math.floor(lat / CELL_DEGREES);
      const list = (cells[`${x},${y}`] ??= []);
      list.push(code, Math.round((lng - x * CELL_DEGREES) * 1e6), Math.round((lat - y * CELL_DEGREES) * 1e6));
    }
  }
  const body = { version: 1, generatedAt: new Date().toISOString(), source: 'OpenStreetMap (Geofabrik Australia extract), © OpenStreetMap contributors, ODbL', cellDegrees: CELL_DEGREES, kinds: OFFLINE_KINDS, counts, cells };
  return { file: gzipSync(JSON.stringify(body), { level: 9 }), counts };
}

if (process.argv[1]?.endsWith('build-road-signs.ts')) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error('usage: build-road-signs.ts <signs.geojsonseq> <out.json.gz>');
    process.exit(2);
  }
  const { file, counts } = await build(input);
  writeFileSync(output, file);
  console.log(JSON.stringify({ bytes: file.length, counts }));
}
