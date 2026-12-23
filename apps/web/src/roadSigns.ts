import type { Map as MapLibreMap } from 'maplibre-gl';
import { api } from './api';
import { snapToLine, type Point } from './nav';

/**
 * Road signs on the phone: which 2 km squares to ask the server for, the icons drawn on the map, and the next sign on
 * the route ahead for the Uber-style card while driving. In NSW the traffic lights are Transport for NSW's official
 * list; stop and give way signs, crossings and the rest come from OpenStreetMap.
 */

export type RoadSignKind = 'signals' | 'stop' | 'give_way' | 'crossing' | 'rail' | 'roundabout' | 'bump';
export interface RoadSign {
  id: string;
  kind: RoadSignKind;
  lng: number;
  lat: number;
  source: 'tfnsw' | 'osm';
}

export const SIGN_CELL = 0.02;
/** Signs show on the map from this zoom: closer than that they would crowd it. */
export const SIGNS_MIN_ZOOM = 15;

export const SIGN_NAMES: Record<RoadSignKind, string> = {
  signals: 'Traffic lights',
  stop: 'Stop sign',
  give_way: 'Give way',
  crossing: 'Pedestrian crossing',
  rail: 'Railway crossing',
  roundabout: 'Roundabout',
  bump: 'Speed hump',
};

/** How far from the route line a sign may be and still be on it: a roundabout's centre sits in the middle of its ring. */
const ON_ROUTE_METRES: Record<RoadSignKind, number> = { signals: 18, stop: 9, give_way: 9, crossing: 10, rail: 15, roundabout: 30, bump: 8 };

export const cellKey = (x: number, y: number) => `${x},${y}`;
export const cellAt = (lng: number, lat: number) => ({ x: Math.floor(lng / SIGN_CELL), y: Math.floor(lat / SIGN_CELL) });

/** The squares under a stretch of the route, in the order they are reached. */
export function cellsAlong(line: Point[], along: number[], fromMetres: number, toMetres: number): Array<{ x: number; y: number }> {
  const seen = new Set<string>();
  const out: Array<{ x: number; y: number }> = [];
  const add = (point: Point) => {
    const cell = cellAt(point[0], point[1]);
    const key = cellKey(cell.x, cell.y);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cell);
    }
  };
  for (let i = 0; i < line.length; i++) {
    if (along[i]! < fromMetres - 200) continue;
    if (along[i]! > toMetres) break;
    add(line[i]!);
    // Long straight segments cross squares between their points.
    const next = line[i + 1];
    if (next) {
      const steps = Math.ceil(Math.max(Math.abs(next[0] - line[i]![0]), Math.abs(next[1] - line[i]![1])) / (SIGN_CELL / 2));
      for (let step = 1; step < steps; step++) {
        if (along[i]! + ((along[i + 1]! - along[i]!) * step) / steps > toMetres) break;
        add([line[i]![0] + ((next[0] - line[i]![0]) * step) / steps, line[i]![1] + ((next[1] - line[i]![1]) * step) / steps]);
      }
    }
  }
  return out;
}

/** The squares in view, at most `limit` of them (none when zoomed out too far to show signs). */
export function cellsInView(west: number, south: number, east: number, north: number, limit = 9): Array<{ x: number; y: number }> {
  const a = cellAt(west, south);
  const b = cellAt(east, north);
  if ((b.x - a.x + 1) * (b.y - a.y + 1) > limit) return [];
  const out: Array<{ x: number; y: number }> = [];
  for (let x = a.x; x <= b.x; x++) for (let y = a.y; y <= b.y; y++) out.push({ x, y });
  return out;
}

// ── Squares asked for once and kept for an hour on the phone ──
const kept = new Map<string, { at: number; signs: RoadSign[] }>();
const asking = new Map<string, Promise<RoadSign[] | null>>();
const KEEP_MS = 60 * 60_000;

export async function signsInCell(x: number, y: number): Promise<RoadSign[] | null> {
  const key = cellKey(x, y);
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.signs;
  const running = asking.get(key);
  if (running) return running;
  const promise = api
    .roadSigns(x, y)
    .then((answer) => {
      const signs = answer.data.signs;
      if (kept.size > 300) kept.delete(kept.keys().next().value!);
      kept.set(key, { at: Date.now(), signs });
      return signs;
    })
    .catch(() => hit?.signs ?? null)
    .finally(() => asking.delete(key));
  asking.set(key, promise);
  return promise;
}

// ── Signs on the route ──
export interface SignOnRoute {
  sign: RoadSign;
  metresAlong: number;
}

/**
 * How far apart along the route two signs of one kind must be to count as two. A roundabout is mapped as a
 * mark on each of its arms, and each arm has its own give way sign: the driver meets one roundabout and gives
 * way once, on the way in, so the rest of that junction's marks are not theirs.
 */
const SAME_SIGN_METRES: Record<RoadSignKind, number> = { signals: 25, stop: 40, give_way: 60, crossing: 25, rail: 25, roundabout: 80, bump: 25 };

/** The signs that lie on the route, with how far along it each is. Signs of one kind close together (one junction) count once: the first met. */
export function signsOnRoute(signs: RoadSign[], line: Point[], along: number[]): SignOnRoute[] {
  const found: SignOnRoute[] = [];
  for (const sign of signs) {
    const snap = snapToLine(line, along, [sign.lng, sign.lat]);
    if (snap.metresFromLine <= ON_ROUTE_METRES[sign.kind]) found.push({ sign, metresAlong: Math.round(snap.metresAlong) });
  }
  found.sort((a, b) => a.metresAlong - b.metresAlong);
  return found.filter((item, index) => !found.slice(0, index).some((other) => other.sign.kind === item.sign.kind && item.metresAlong - other.metresAlong < SAME_SIGN_METRES[item.sign.kind]));
}

/**
 * While a drive is guided, the map shows only the driver's own signs: those on the route and still ahead.
 * `null` when no drive is guided, and the map shows every sign in view.
 */
export const guidedSigns: { list: RoadSign[] | null } = { list: null };
export const GUIDED_SIGNS_EVENT = 'moveau:guided-signs';
export function setGuidedSigns(list: RoadSign[] | null): void {
  guidedSigns.list = list;
  dispatchEvent(new Event(GUIDED_SIGNS_EVENT));
}
/** The route's signs from just behind the driver onwards. */
export function signsStillAhead(onRoute: SignOnRoute[], metresAlong: number): RoadSign[] {
  return onRoute.filter((item) => item.metresAlong >= metresAlong - 30).map((item) => item.sign);
}

/** How far ahead the card shows a sign: about 12 seconds at the current speed, between 120 and 400 m. */
export function signWarnDistance(speed: number | null): number {
  return Math.max(120, Math.min(400, (speed ?? 10) * 12));
}

/** The next sign ahead within `within` metres, if any. A sign stays on the card until the car is past it. */
export function nextSign(onRoute: SignOnRoute[], metresAlong: number, within: number): SignOnRoute | null {
  return onRoute.find((item) => item.metresAlong >= metresAlong - 5 && item.metresAlong - metresAlong <= within) ?? null;
}

// ── The icons ──
/** One sign drawn on a canvas: the same picture on the map and on the card. Size in CSS pixels; drawn at 2×. */
export function drawSign(kind: RoadSignKind, size = 26): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = size * 2;
  canvas.height = size * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(2, 2);
  const c = size / 2;
  const r = size / 2 - 1.5;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const shadow = () => {
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 2;
    ctx.shadowOffsetY = 1;
  };
  const noShadow = () => {
    ctx.shadowColor = 'transparent';
  };
  switch (kind) {
    case 'signals': {
      // A dark housing with red, amber and green lamps.
      const w = size * 0.46;
      shadow();
      ctx.fillStyle = '#1b1d22';
      ctx.beginPath();
      ctx.roundRect(c - w / 2, 1.5, w, size - 3, 4);
      ctx.fill();
      noShadow();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      const lamp = (size - 6) / 3;
      ['#ff4b4b', '#ffbf2e', '#29d07a'].forEach((colour, index) => {
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(c, 3 + lamp * index + lamp / 2, lamp * 0.34, 0, Math.PI * 2);
        ctx.fill();
      });
      break;
    }
    case 'stop': {
      shadow();
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const angle = Math.PI / 8 + (i * Math.PI) / 4;
        ctx[i ? 'lineTo' : 'moveTo'](c + r * Math.cos(angle), c + r * Math.sin(angle));
      }
      ctx.closePath();
      ctx.fillStyle = '#d62828';
      ctx.fill();
      noShadow();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = `800 ${size * 0.27}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('STOP', c, c + 0.5);
      break;
    }
    case 'give_way': {
      // The downward triangle: white with a red border.
      shadow();
      ctx.beginPath();
      ctx.moveTo(1.5, 3);
      ctx.lineTo(size - 1.5, 3);
      ctx.lineTo(c, size - 2);
      ctx.closePath();
      ctx.fillStyle = '#d62828';
      ctx.fill();
      noShadow();
      ctx.beginPath();
      ctx.moveTo(size * 0.25, size * 0.24);
      ctx.lineTo(size * 0.75, size * 0.24);
      ctx.lineTo(c, size * 0.7);
      ctx.closePath();
      ctx.fillStyle = '#fff';
      ctx.fill();
      break;
    }
    case 'crossing': {
      // Blue square with zebra stripes.
      shadow();
      ctx.fillStyle = '#1f5fd6';
      ctx.beginPath();
      ctx.roundRect(1.5, 1.5, size - 3, size - 3, 4);
      ctx.fill();
      noShadow();
      ctx.fillStyle = '#fff';
      const stripe = (size - 9) / 5;
      for (let i = 0; i < 5; i += 2) ctx.fillRect(4.5 + i * stripe, 5, stripe, size - 10);
      break;
    }
    case 'rail': {
      // A crossbuck: a white X with red edges.
      shadow();
      ctx.lineWidth = size * 0.26;
      ctx.strokeStyle = '#d62828';
      ctx.beginPath();
      ctx.moveTo(4, 4);
      ctx.lineTo(size - 4, size - 4);
      ctx.moveTo(size - 4, 4);
      ctx.lineTo(4, size - 4);
      ctx.stroke();
      noShadow();
      ctx.lineWidth = size * 0.13;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      break;
    }
    case 'roundabout': {
      // Blue disc with three white arrows going round.
      shadow();
      ctx.fillStyle = '#1f5fd6';
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.fill();
      noShadow();
      ctx.strokeStyle = '#fff';
      ctx.fillStyle = '#fff';
      ctx.lineWidth = 2;
      for (let i = 0; i < 3; i++) {
        const start = (i * 2 * Math.PI) / 3;
        ctx.beginPath();
        ctx.arc(c, c, r * 0.5, start, start + 1.3);
        ctx.stroke();
        const end = start + 1.3;
        const tip = [c + r * 0.5 * Math.cos(end), c + r * 0.5 * Math.sin(end)];
        const dir = end + Math.PI / 2;
        ctx.beginPath();
        ctx.moveTo(tip[0]! + 3 * Math.cos(dir), tip[1]! + 3 * Math.sin(dir));
        ctx.lineTo(tip[0]! + 2.6 * Math.cos(dir + 2.4), tip[1]! + 2.6 * Math.sin(dir + 2.4));
        ctx.lineTo(tip[0]! + 2.6 * Math.cos(dir - 2.4), tip[1]! + 2.6 * Math.sin(dir - 2.4));
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'bump': {
      // Yellow diamond with a hump.
      shadow();
      ctx.beginPath();
      ctx.moveTo(c, 1.5);
      ctx.lineTo(size - 1.5, c);
      ctx.lineTo(c, size - 1.5);
      ctx.lineTo(1.5, c);
      ctx.closePath();
      ctx.fillStyle = '#f2c230';
      ctx.fill();
      noShadow();
      ctx.strokeStyle = '#1a1200';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(size * 0.26, size * 0.6);
      ctx.quadraticCurveTo(c, size * 0.3, size * 0.74, size * 0.6);
      ctx.stroke();
      break;
    }
  }
  return canvas;
}

const urls = new Map<RoadSignKind, string>();
/** The sign as a picture for the card while driving. */
export function signImageUrl(kind: RoadSignKind): string {
  const hit = urls.get(kind);
  if (hit) return hit;
  const url = drawSign(kind, 40)?.toDataURL() ?? '';
  urls.set(kind, url);
  return url;
}

export const signImage = (kind: RoadSignKind) => `road-sign-${kind}`;

/** Adds the sign pictures to the map, if its style has not got them yet (a new style drops them). */
export function addSignIcons(map: MapLibreMap): void {
  for (const kind of Object.keys(SIGN_NAMES) as RoadSignKind[]) {
    const name = signImage(kind);
    if (map.hasImage(name)) continue;
    const canvas = drawSign(kind);
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) map.addImage(name, ctx.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: 2 });
  }
}
