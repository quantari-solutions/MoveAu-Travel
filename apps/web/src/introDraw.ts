/**
 * Draws the opening's journey on a canvas: a small three-dimensional world
 * (boxes with lit tops and shaded sides, projected with a camera a little
 * above the street) in which a traveller gets into a car, boards a train, a
 * metro, a light rail and a ferry, and steps off at a suburb by the water in
 * the rain. Drawn fresh each frame at the screen's own pixel density, so it
 * is sharp on every phone, and kept to a few hundred fills so it holds the
 * screen's frame rate.
 */
import { DOOR_X, LEG_LABELS, LEG_KINDS, journeyAt, type ArrivalFrame, type JourneyFrame, type LegFrame, type LegKind } from './introScene';

interface View {
  w: number;
  h: number;
  cx: number;
  horizon: number;
  f: number;
  camY: number;
  camZ: number;
}

/** A point in the world, metres: x across, y up, z away from the viewer. */
type P = [number, number, number];

/** The nearest z the ground is drawn from: just in front of the camera, so it reaches the bottom of the screen. */
const NEAR = -6.3;

function project(v: View, [x, y, z]: P): { x: number; y: number; s: number } {
  const d = Math.max(0.2, z - v.camZ);
  const s = v.f / d;
  return { x: v.cx + x * s, y: v.horizon + (v.camY - y) * s, s };
}

function poly(ctx: CanvasRenderingContext2D, v: View, points: P[], fill: string): void {
  ctx.beginPath();
  points.forEach((p, i) => {
    const q = project(v, p);
    if (i === 0) ctx.moveTo(q.x, q.y);
    else ctx.lineTo(q.x, q.y);
  });
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

/** Lightens (amount > 0) or darkens (amount < 0) a hex colour. */
function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (shift: number) => {
    const c = (n >> shift) & 255;
    const out = amount >= 0 ? c + (255 - c) * amount : c * (1 + amount);
    return Math.round(Math.min(255, Math.max(0, out)));
  };
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

/** A box standing on `y`, centred at `x`, `z`: the face towards the viewer, the lit top and the side the viewer can see. */
function box(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, z: number, w: number, h: number, d: number, colour: string, top = shade(colour, 0.28), side = shade(colour, -0.35)): void {
  const x0 = x - w / 2;
  const x1 = x + w / 2;
  const z0 = z - d / 2;
  const z1 = z + d / 2;
  if (y + h < v.camY) poly(ctx, v, [[x0, y + h, z0], [x1, y + h, z0], [x1, y + h, z1], [x0, y + h, z1]], top);
  else if (y > v.camY) poly(ctx, v, [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], shade(colour, -0.5));
  if (x0 > 0) poly(ctx, v, [[x0, y, z0], [x0, y + h, z0], [x0, y + h, z1], [x0, y, z1]], side);
  else if (x1 < 0) poly(ctx, v, [[x1, y, z0], [x1, y + h, z0], [x1, y + h, z1], [x1, y, z1]], side);
  poly(ctx, v, [[x0, y, z0], [x1, y, z0], [x1, y + h, z0], [x0, y + h, z0]], colour);
}

/** A flat rectangle on the front face of something, for windows, stripes and doors. */
function panel(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, z: number, w: number, h: number, colour: string): void {
  poly(ctx, v, [[x - w / 2, y, z], [x + w / 2, y, z], [x + w / 2, y + h, z], [x - w / 2, y + h, z]], colour);
}

function windows(ctx: CanvasRenderingContext2D, v: View, from: number, to: number, y: number, z: number, h: number, pitch: number, w: number, colour: string): void {
  for (let x = from; x <= to; x += pitch) panel(ctx, v, x, y, z, w, h, colour);
}

const GOLD = '#f0c44c';
const GLASS = '#162638';
const LIT = '#ffe9a8';

/** The car: a red hatch with glass, a door that swings open, rolling wheels. */
function car(ctx: CanvasRenderingContext2D, v: View, f: LegFrame, t: number): void {
  const x = f.vehicleX;
  const spin = f.travel * 3;
  const wheel = (wx: number) => {
    box(ctx, v, wx, 0, -0.95, 0.66, 0.66, 0.3, '#1a1a1d', '#2a2a2e', '#111');
    const c = project(v, [wx, 0.33, -1.1]);
    ctx.strokeStyle = '#8a8a90';
    ctx.lineWidth = Math.max(1, c.s * 0.05);
    ctx.beginPath();
    ctx.moveTo(c.x + Math.cos(spin) * c.s * 0.22, c.y + Math.sin(spin) * c.s * 0.22);
    ctx.lineTo(c.x - Math.cos(spin) * c.s * 0.22, c.y - Math.sin(spin) * c.s * 0.22);
    ctx.stroke();
  };
  box(ctx, v, x, 0.3, 0, 4.3, 0.75, 1.9, '#c8392b');
  box(ctx, v, x + 0.15, 1.05, 0, 2.5, 0.72, 1.7, '#9c2a20');
  panel(ctx, v, x + 0.15, 1.12, -0.86, 2.2, 0.55, GLASS);
  // The door the traveller uses, swinging open on its hinge.
  const hinge = x - 0.95;
  const open = f.door;
  poly(ctx, v, [[hinge, 0.35, -0.96], [hinge + 1.25 * (1 - open * 0.7), 0.35, -0.96 - open * 1.1], [hinge + 1.25 * (1 - open * 0.7), 1.55, -0.96 - open * 1.1], [hinge, 1.55, -0.96]], open > 0 ? '#b5332a' : '#c8392b');
  wheel(x - 1.45);
  wheel(x + 1.45);
  panel(ctx, v, x + 2.2, 0.6, -0.4, 0.14, 0.2, LIT);
  // Headlight beam while it moves.
  if (f.u > 0.64) {
    const h = project(v, [x + 2.3, 0.6, -0.3]);
    ctx.fillStyle = `rgba(255,233,168,${(0.18 * Math.min(1, (t % 1000) / 1000 + 0.5)).toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(h.x, h.y);
    ctx.lineTo(h.x + h.s * 3, h.y - h.s * 0.5);
    ctx.lineTo(h.x + h.s * 3, h.y + h.s * 0.6);
    ctx.closePath();
    ctx.fill();
  }
}

/** A Sydney-style double-deck train: two silver carriages with the orange band and a row of windows. */
function train(ctx: CanvasRenderingContext2D, v: View, f: LegFrame): void {
  const x = f.vehicleX;
  for (const cx of [x - 4.2, x + 4.2]) {
    box(ctx, v, cx, 0.1, 0.2, 2.2, 0.45, 2.4, '#222');
    box(ctx, v, cx, 0.5, 0.2, 8.2, 2.9, 2.9, '#cfd3d8');
    panel(ctx, v, cx, 0.55, -1.26, 8.2, 0.42, '#e8891f');
    windows(ctx, v, cx - 3.4, cx + 3.4, 1.9, -1.26, 0.7, 0.85, 0.6, GLASS);
    windows(ctx, v, cx - 3.4, cx + 3.4, 1.05, -1.26, 0.6, 0.85, 0.6, GLASS);
  }
  // The door the traveller uses, sliding open.
  panel(ctx, v, DOOR_X + x + 0.05, 0.55, -1.27, 1.3, 2.4, '#b9bec5');
  panel(ctx, v, DOOR_X + x + 0.05, 0.55, -1.28, 1.3 * (1 - f.door), 2.4, '#dfe3e8');
  panel(ctx, v, x + 8.3, 1.4, -0.8, 0.2, 0.25, LIT);
}

/** The metro: one long sleek unit, pale with the turquoise band, big windows and platform screen doors in front. */
function metro(ctx: CanvasRenderingContext2D, v: View, f: LegFrame): void {
  const x = f.vehicleX;
  box(ctx, v, x, 0.1, 0.2, 14, 0.4, 2.4, '#1c1c20');
  box(ctx, v, x, 0.45, 0.2, 15, 2.7, 2.8, '#e6e8ea');
  panel(ctx, v, x, 0.5, -1.21, 15, 0.5, '#1fb5b0');
  windows(ctx, v, x - 6.6, x + 6.6, 1.25, -1.21, 1.3, 1.1, 0.85, GLASS);
  panel(ctx, v, DOOR_X + x + 0.05, 0.5, -1.22, 1.4, 2.3, '#cfd4d8');
  panel(ctx, v, DOOR_X + x + 0.05, 0.5, -1.23, 1.4 * (1 - f.door), 2.3, '#eceef0');
  panel(ctx, v, x + 7.6, 1.3, -0.9, 0.3, 0.3, LIT);
}

/** Light rail: three short red-and-white segments under a wire, a pantograph on the middle one. */
function lightRail(ctx: CanvasRenderingContext2D, v: View, f: LegFrame): void {
  const x = f.vehicleX;
  for (const cx of [x - 4.9, x, x + 4.9]) {
    box(ctx, v, cx, 0.1, 0.1, 3.2, 0.4, 2.2, '#222');
    box(ctx, v, cx, 0.45, 0.1, 4.7, 2.5, 2.5, '#d8232a');
    panel(ctx, v, cx, 1.9, -1.16, 4.7, 0.85, '#f3f3f3');
    windows(ctx, v, cx - 1.6, cx + 1.6, 1.0, -1.16, 1.3, 0.95, 0.75, GLASS);
  }
  panel(ctx, v, DOOR_X + x + 0.05, 0.5, -1.17, 1.2, 2.2, '#b51d23');
  panel(ctx, v, DOOR_X + x + 0.05, 0.5, -1.18, 1.2 * (1 - f.door), 2.2, '#e23a40');
  // Pantograph to the wire.
  const a = project(v, [x - 0.6, 2.95, 0.1]);
  const b = project(v, [x + 0.3, 4.6, 0.1]);
  ctx.strokeStyle = '#555';
  ctx.lineWidth = Math.max(1, a.s * 0.05);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

/** The ferry: green hull, cream cabin and wheelhouse, bobbing on the water with a wake behind. */
function ferry(ctx: CanvasRenderingContext2D, v: View, x: number, t: number, moving: boolean): void {
  const bob = 0.05 * Math.sin(t / 650);
  const y = -0.35 + bob;
  if (moving) {
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    const a = project(v, [x - 5, 0.02, 0.4]);
    const b = project(v, [x - 10, 0.02, 1.6]);
    const c = project(v, [x - 10, 0.02, -0.8]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.closePath();
    ctx.fill();
  }
  box(ctx, v, x, y, 0.4, 10, 1.1, 3.4, '#2f7a4f');
  box(ctx, v, x, y + 1.1, 0.4, 9.4, 0.5, 3.2, '#f1e7cf');
  box(ctx, v, x + 0.3, y + 1.6, 0.4, 6.6, 1.5, 2.7, '#f6efdc');
  windows(ctx, v, x - 2.5, x + 2.9, y + 2.0, -0.96, 0.7, 0.9, 0.65, GLASS);
  box(ctx, v, x + 1.0, y + 3.1, 0.4, 2.4, 1.0, 2.0, '#f6efdc');
  panel(ctx, v, x + 1.0, y + 3.35, -0.61, 2.0, 0.5, GLASS);
  box(ctx, v, x - 1.2, y + 4.1, 0.4, 0.35, 0.9, 0.35, '#2f7a4f');
  panel(ctx, v, DOOR_X + x + 0.05, y + 1.65, -0.97, 1.1, 1.4, '#d9ceb3');
}

/** The street, platform, station, stop or water each leg happens in, drawn behind the vehicle. */
function scenery(ctx: CanvasRenderingContext2D, v: View, kind: LegKind | 'arrival', t: number, travel: number): void {
  const far = 60;
  if (kind === 'ferry' || kind === 'arrival') {
    water(ctx, v, t, far);
    // The wharf the traveller stands on, planks running across.
    box(ctx, v, 0, -0.6, (NEAR - 0.6) / 2, 12, 0.6, -0.6 - NEAR, '#5c4a36', '#7a6248', '#3e3224');
    for (let x = -6; x <= 6; x += 0.5) {
      const a = project(v, [x, 0.001, NEAR]);
      const b = project(v, [x, 0.001, -0.6]);
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (const px of [-5, 5]) box(ctx, v, px, 0, -0.7, 0.3, 1.1, 0.3, '#3e3224');
    if (kind === 'ferry') skyline(ctx, v, far);
    return;
  }
  // Ground: the road, platform or paving, from under the viewer to the horizon.
  const ground: Record<LegKind, string> = { car: '#2a2a2f', train: '#3a3a40', metro: '#26262c', light_rail: '#3b3732', ferry: '#000' };
  poly(ctx, v, [[-40, 0, NEAR], [40, 0, NEAR], [40, 0, far], [-40, 0, far]], ground[kind]);
  if (kind === 'car') {
    poly(ctx, v, [[-40, 0.001, -1.6], [40, 0.001, -1.6], [40, 0.001, 3.2], [-40, 0.001, 3.2]], '#1d1d22');
    for (let x = -40; x < 40; x += 3) poly(ctx, v, [[x + travel % 3, 0.002, 0.75], [x + 1.6 + travel % 3, 0.002, 0.75], [x + 1.6 + travel % 3, 0.002, 0.9], [x + travel % 3, 0.002, 0.9]], '#d9c27a');
    poly(ctx, v, [[-40, 0, 3.2], [40, 0, 3.2], [40, 0.15, 3.2], [-40, 0.15, 3.2]], '#55555c');
    buildings(ctx, v, 7, 26, 0x51);
    for (const lx of [-7, 3, 13]) {
      box(ctx, v, lx, 0, 3.6, 0.2, 5, 0.2, '#44444a');
      panel(ctx, v, lx + 0.4, 4.8, 3.4, 0.9, 0.2, LIT);
    }
  } else if (kind === 'train') {
    poly(ctx, v, [[-40, 0.001, -1.0], [40, 0.001, -1.0], [40, 0.001, -0.85], [-40, 0.001, -0.85]], '#e9c23b');
    rails(ctx, v, 0.2, far);
    box(ctx, v, 0, 0, 12, 30, 5, 6, '#3d3a46');
    windows(ctx, v, -13, 13, 1.2, 9, 1.6, 2.6, 1.6, LIT);
    panel(ctx, v, 0, 3.6, 8.99, 30, 0.9, '#e8891f');
    for (const px of [-6, 0, 6]) box(ctx, v, px, 0, -1.5, 0.25, 4.2, 0.25, '#55555c');
  } else if (kind === 'metro') {
    // A station under the ground: tiled wall, strip lights, screen doors in front of the track.
    box(ctx, v, 0, 0, 6, 40, 6, 1, '#1c2230');
    for (let x = -20; x < 20; x += 1.5) for (let y = 0; y < 6; y += 1.5) panel(ctx, v, x + 0.75, y + 0.08, 5.49, 1.35, 1.35, '#222a3a');
    panel(ctx, v, 0, 2.6, 5.48, 40, 0.3, '#1fb5b0');
    for (let x = -18; x <= 18; x += 4) panel(ctx, v, x, 5.6, 5.47, 2.6, 0.18, LIT);
    rails(ctx, v, 0.2, 5.4);
    for (let x = -20; x <= 20; x += 2.2) {
      if (Math.abs(x - DOOR_X) < 1.2) continue;
      panel(ctx, v, x, 0, -1.6, 2.0, 2.5, 'rgba(120,170,200,0.16)');
      box(ctx, v, x + 1.1, 0, -1.6, 0.12, 2.5, 0.12, '#8b95a0');
    }
  } else if (kind === 'light_rail') {
    for (let x = -40; x < 40; x += 2) for (let z = -2; z < 6; z += 2) poly(ctx, v, [[x + 0.05, 0.001, z + 0.05], [x + 1.95, 0.001, z + 0.05], [x + 1.95, 0.001, z + 1.95], [x + 0.05, 0.001, z + 1.95]], '#45403a');
    rails(ctx, v, 0.1, 4);
    buildings(ctx, v, 6, 14, 0x37, true);
    for (const px of [-9, 9]) box(ctx, v, px, 0, 1.4, 0.22, 6, 0.22, '#55555c');
    const a = project(v, [-40, 4.7, 0.1]);
    const b = project(v, [40, 4.7, 0.1]);
    ctx.strokeStyle = '#777';
    ctx.lineWidth = Math.max(1, a.s * 0.02);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
}

function rails(ctx: CanvasRenderingContext2D, v: View, z: number, far: number): void {
  for (let x = -40; x < 40; x += 0.7) poly(ctx, v, [[x, 0.001, z - 1.2], [x + 0.25, 0.001, z - 1.2], [x + 0.25, 0.001, z + 1.2], [x, 0.001, z + 1.2]], '#4a4036');
  for (const rz of [z - 0.75, z + 0.75]) poly(ctx, v, [[-40, 0.03, rz], [40, 0.03, rz], [40, 0.03, rz + 0.08], [-40, 0.03, rz + 0.08]], '#9a9aa2');
  void far;
}

/** A row of dark buildings with a few lit windows, behind the street. */
function buildings(ctx: CanvasRenderingContext2D, v: View, near: number, farZ: number, seed: number, shops = false): void {
  let s = seed;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let x = -24; x < 24; x += 4.5) {
    const h = shops ? 4 + rnd() * 3 : 6 + rnd() * 12;
    const z = shops ? near : near + rnd() * (farZ - near);
    box(ctx, v, x + 2, 0, z + 2, 4.2, h, 4, shops ? '#2c2a33' : '#1a1d2b');
    for (let y = 1; y < h - 0.6; y += 1.6) for (let wx = x + 0.6; wx < x + 3.6; wx += 1.0) if (rnd() > 0.55) panel(ctx, v, wx, y, z - 0.01, 0.5, 0.7, rnd() > 0.5 ? LIT : '#5e5a4a');
    if (shops) {
      box(ctx, v, x + 2, 2.6, z - 0.6, 4.2, 0.2, 1.3, GOLD, '#f6d98a', '#b08a2a');
      panel(ctx, v, x + 2, 0.2, z - 0.01, 3.6, 2.2, '#2a3a4a');
    }
  }
}

/** The far city: a dark skyline and the arch of a bridge against the night. */
function skyline(ctx: CanvasRenderingContext2D, v: View, far: number): void {
  let s = 0x77;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let x = -60; x < 60; x += 4) box(ctx, v, x, 0, far - 6 + rnd() * 5, 3.5, 4 + rnd() * 16, 3, '#0f1220');
  const l = project(v, [-26, 0, far - 2]);
  const r = project(v, [26, 0, far - 2]);
  const top = project(v, [0, 26, far - 2]);
  ctx.strokeStyle = 'rgba(240,196,76,0.55)';
  ctx.lineWidth = Math.max(1.5, l.s * 0.5);
  ctx.beginPath();
  ctx.moveTo(l.x, l.y);
  ctx.quadraticCurveTo(top.x, top.y - (l.y - top.y) * 0.9, r.x, r.y);
  ctx.stroke();
  ctx.lineWidth = Math.max(1, l.s * 0.25);
  ctx.beginPath();
  ctx.moveTo(l.x, l.y - (l.y - top.y) * 0.18);
  ctx.lineTo(r.x, r.y - (r.y - top.y) * 0.18);
  ctx.stroke();
}

/** The water: deep blue to the horizon, with moving highlights. */
function water(ctx: CanvasRenderingContext2D, v: View, t: number, far: number): void {
  const near = project(v, [0, 0, NEAR]).y;
  const grad = ctx.createLinearGradient(0, v.horizon, 0, near);
  grad.addColorStop(0, '#0b1d33');
  grad.addColorStop(1, '#10335a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, v.horizon - 1, v.w, near - v.horizon + 1);
  ctx.strokeStyle = 'rgba(180,215,255,0.16)';
  for (let z = -1.5; z < far; z *= 1.22, z += 0.8) {
    const y = project(v, [0, 0, z]).y;
    const wob = Math.sin(t / 900 + z) * 6;
    ctx.lineWidth = Math.max(0.5, 2.2 / (1 + z / 6));
    ctx.beginPath();
    for (let x = 0; x <= v.w; x += 18) ctx.lineTo(x, y + Math.sin(x / 48 + t / 700 + z) * (1.5 + wob / 10));
    ctx.stroke();
  }
}

/** The traveller: a figure in a gold jacket, walking with a swing in the arms and legs. */
function person(ctx: CanvasRenderingContext2D, v: View, x: number, alpha: number, stride: number, onWater = false): void {
  if (alpha <= 0.01) return;
  const z = -1.6;
  const base = project(v, [x, onWater ? 0 : 0, z]);
  const s = base.s;
  const bob = Math.abs(Math.sin(stride)) * 0.03 * s;
  const hipY = base.y - 0.9 * s - bob;
  const swing = Math.sin(stride) * 0.3;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(2, 0.14 * s);
  ctx.strokeStyle = '#1b2735';
  for (const dir of [1, -1]) {
    ctx.beginPath();
    ctx.moveTo(base.x, hipY);
    ctx.lineTo(base.x + dir * swing * s * 0.9, base.y);
    ctx.stroke();
  }
  ctx.fillStyle = GOLD;
  const torsoW = 0.42 * s;
  roundRect(ctx, base.x - torsoW / 2, hipY - 0.62 * s, torsoW, 0.66 * s, 0.1 * s);
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = Math.max(2, 0.11 * s);
  for (const dir of [1, -1]) {
    ctx.beginPath();
    ctx.moveTo(base.x, hipY - 0.52 * s);
    ctx.lineTo(base.x - dir * swing * s * 0.7, hipY - 0.08 * s);
    ctx.stroke();
  }
  ctx.fillStyle = '#f1c9a5';
  ctx.beginPath();
  ctx.arc(base.x, hipY - 0.82 * s, 0.17 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fill();
}

/** The suburb by the water: hills, houses with lit windows, trees. */
function suburb(ctx: CanvasRenderingContext2D, v: View): void {
  const far = 60;
  for (const [cx, w, h, colour] of [[-30, 50, 9, '#101a16'], [20, 60, 13, '#0d1512'], [-5, 40, 6, '#13221b']] as Array<[number, number, number, string]>) {
    const l = project(v, [cx - w / 2, 0, far - 8]);
    const r = project(v, [cx + w / 2, 0, far - 8]);
    const top = project(v, [cx, h, far - 8]);
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(l.x, l.y);
    ctx.quadraticCurveTo(top.x, top.y, r.x, r.y);
    ctx.closePath();
    ctx.fill();
  }
  let s = 0x99;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let x = -22; x < 22; x += 3.6) {
    const z = 9 + rnd() * 14;
    const h = 2.4 + rnd() * 1.2;
    const lift = (z - 9) * 0.18;
    box(ctx, v, x, lift, z, 3.0, h, 3.0, '#5a4a3e');
    const a = project(v, [x - 1.7, lift + h, z - 1.6]);
    const b = project(v, [x + 1.7, lift + h, z - 1.6]);
    const c = project(v, [x, lift + h + 1.3, z - 1.6]);
    ctx.fillStyle = '#8a3b2f';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.closePath();
    ctx.fill();
    panel(ctx, v, x - 0.7, lift + 0.9, z - 1.51, 0.7, 0.8, LIT);
    panel(ctx, v, x + 0.7, lift + 0.9, z - 1.51, 0.7, 0.8, rnd() > 0.4 ? LIT : '#3a3a40');
    const tree = project(v, [x + 2.1, lift + 1.6, z - 2]);
    ctx.fillStyle = '#1f4a2e';
    ctx.beginPath();
    ctx.arc(tree.x, tree.y, tree.s * 1.1, 0, Math.PI * 2);
    ctx.fill();
  }
}

interface Drop {
  x: number;
  z: number;
  phase: number;
  speed: number;
}
let drops: Drop[] | null = null;
function rainDrops(): Drop[] {
  if (!drops) {
    let s = 0xabc;
    const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    drops = Array.from({ length: 140 }, () => ({ x: -14 + rnd() * 28, z: -2 + rnd() * 20, phase: rnd(), speed: 0.9 + rnd() * 0.5 }));
  }
  return drops;
}

/** Rain falling onto the water, each drop ending in a ring that spreads and fades. */
function rain(ctx: CanvasRenderingContext2D, v: View, t: number, strength: number, rings: number): void {
  if (strength <= 0) return;
  ctx.save();
  for (const d of rainDrops()) {
    const u = ((t / (1100 / d.speed)) + d.phase) % 1;
    const h = 9 * (1 - u);
    const a = project(v, [d.x, h, d.z]);
    const b = project(v, [d.x, h + 0.7, d.z]);
    ctx.strokeStyle = `rgba(200,225,255,${(0.45 * strength).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.6, a.s * 0.025);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    // The ring on the water where this drop landed a moment ago.
    if (d.z > -0.6 && rings > 0) {
      const r = (1 - u) < 0.5 ? u * 2 - 1 : (u + 0.5) % 1;
      const age = r < 0 ? 0 : r;
      if (age > 0 && age < 0.6) {
        const c = project(v, [d.x, 0, d.z]);
        ctx.strokeStyle = `rgba(210,235,255,${((0.6 - age) * 0.9 * rings).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.6, c.s * 0.02);
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, c.s * (0.15 + age * 0.9), c.s * (0.05 + age * 0.3), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

/** The mode's name and which leg this is, along the top of the scene. */
function caption(ctx: CanvasRenderingContext2D, v: View, text: string, index: number, alpha: number, px: number): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.textAlign = 'center';
  ctx.fillStyle = GOLD;
  ctx.font = `600 ${Math.round(13 * px)}px Inter, system-ui, -apple-system, sans-serif`;
  ctx.fillText(text.toUpperCase().split('').join(' '), v.cx, v.h * 0.1);
  for (let i = 0; i < LEG_KINDS.length + 1; i++) {
    ctx.beginPath();
    ctx.arc(v.cx + (i - LEG_KINDS.length / 2) * 14 * px, v.h * 0.1 + 18 * px, (i === index ? 3.2 : 2) * px, 0, Math.PI * 2);
    ctx.fillStyle = i <= index ? GOLD : 'rgba(240,196,76,0.3)';
    ctx.fill();
  }
  ctx.restore();
}

function legScene(ctx: CanvasRenderingContext2D, v: View, f: LegFrame, t: number): void {
  scenery(ctx, v, f.kind, t, f.travel);
  if (f.kind === 'car') car(ctx, v, f, t);
  else if (f.kind === 'train') train(ctx, v, f);
  else if (f.kind === 'metro') metro(ctx, v, f);
  else if (f.kind === 'light_rail') lightRail(ctx, v, f);
  else ferry(ctx, v, f.vehicleX, t, f.u > 0.64 || f.u < 0.18);
  person(ctx, v, f.personX, f.personAlpha, f.stride);
}

function arrivalScene(ctx: CanvasRenderingContext2D, v: View, f: ArrivalFrame, t: number): void {
  scenery(ctx, v, 'arrival', t, f.travel);
  suburb(ctx, v);
  ferry(ctx, v, f.vehicleX, t, f.u < 0.3);
  person(ctx, v, f.personX, f.personAlpha, f.stride);
  rain(ctx, v, t, f.rain, f.ripples);
}

/**
 * One frame of the journey, at time `t` ms, onto a canvas already sized to
 * the screen; `opacity` is how strongly the whole scene shows.
 */
export function drawJourney(canvas: HTMLCanvasElement, t: number, opacity: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const played: JourneyFrame = journeyAt(t);
  if (played.phase !== 'leg' && played.phase !== 'arrival') return;
  if (opacity <= 0) return;
  const frame: LegFrame | ArrivalFrame = played;
  const px = w / 390;
  const v: View = { w, h, cx: w / 2, horizon: h * 0.5, f: w * 1.05, camY: 1.6, camZ: -6.8 };
  ctx.save();
  ctx.globalAlpha = Math.min(1, opacity * frame.wipe);
  // Each leg slides in a touch from the right and settles, so the cut reads as a move.
  const slide = (1 - frame.wipe) * w * 0.06;
  ctx.translate(slide, 0);
  // Sky: night, with a faint band of light at the horizon.
  const sky = ctx.createLinearGradient(0, 0, 0, v.horizon);
  sky.addColorStop(0, '#000');
  sky.addColorStop(1, frame.phase === 'leg' && frame.kind === 'metro' ? '#0a0d14' : '#15213a');
  ctx.fillStyle = sky;
  ctx.fillRect(-slide, 0, w + slide, v.horizon + 1);
  if (frame.phase === 'leg') {
    legScene(ctx, v, frame, t);
    caption(ctx, v, LEG_LABELS[frame.kind], frame.index, frame.wipe, px);
  } else {
    arrivalScene(ctx, v, frame, t);
    caption(ctx, v, 'Arrived', LEG_KINDS.length, frame.wipe * Math.min(1, frame.u * 3), px);
  }
  ctx.restore();
}
