/**
 * Sydney's own public transport, modelled for the opening at full scale:
 *
 * - a Sydney Trains "Waratah" double-deck set: stainless steel, the tall
 *   double-deck profile with its rounded upper deck, yellow cab ends and
 *   doors in vestibules at the carriage ends, black window bands on both decks;
 * - a Sydney Metro (Alstom Metropolis): single-deck stainless with one long
 *   black glazing band, three double doors a side, teal accents, and a raked
 *   black-glass nose with an LED light strip (driverless, so no cab windows);
 * - Sydney Light Rail (CAF Urbos 3): a low-floor articulated tram, white with
 *   the red front and skirt, deep glazing and a single-arm pantograph;
 * - a classic Sydney ferry: double-ended dark green hull, cream cabin with
 *   buff trim, an open upper deck with white rails, a central wheelhouse, a
 *   buff funnel, orange life rings and navigation lights.
 *
 * Shapes are original models drawn from the vehicles' published outlines and
 * liveries (no model files, no copied assets). Metres; +x is forward, +y is
 * up, the near side (where the traveller boards) is z < 0. Each returns the
 * same interface as the simpler models it replaces.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { LIT_WINDOW, type VehicleModel } from './models3d';

const STEEL = new THREE.MeshStandardMaterial({ color: 0xc3c8ce, metalness: 0.85, roughness: 0.3 });
const STEEL_DARK = new THREE.MeshStandardMaterial({ color: 0x8d939a, metalness: 0.7, roughness: 0.45 });
const UNDERFRAME = new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.85, metalness: 0.2 });
const BLACK_GLASS = new THREE.MeshPhysicalMaterial({ color: 0x0a0e13, metalness: 0.2, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.04 });
const WARATAH_YELLOW = new THREE.MeshStandardMaterial({ color: 0xf2b400, roughness: 0.38, metalness: 0.15 });
const TRAINS_ORANGE = new THREE.MeshStandardMaterial({ color: 0xf26f21, roughness: 0.45 });
const WHITE = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
const METRO_TEAL = new THREE.MeshStandardMaterial({ color: 0x0f8b8d, roughness: 0.4, metalness: 0.2 });
const TRAM_WHITE = new THREE.MeshStandardMaterial({ color: 0xf1f3f4, roughness: 0.42, metalness: 0.1 });
const TRAM_RED = new THREE.MeshStandardMaterial({ color: 0xd2192b, roughness: 0.38, metalness: 0.12 });
const ROOF_GREY = new THREE.MeshStandardMaterial({ color: 0x9da2a8, roughness: 0.6, metalness: 0.3 });
const FERRY_GREEN = new THREE.MeshStandardMaterial({ color: 0x0c5032, roughness: 0.45, metalness: 0.15 });
const FERRY_CREAM = new THREE.MeshStandardMaterial({ color: 0xf1e6c8, roughness: 0.55 });
const FERRY_BUFF = new THREE.MeshStandardMaterial({ color: 0xd6a634, roughness: 0.45, metalness: 0.1 });
const RAIL_WHITE = new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.35, metalness: 0.3 });
const RUBBER = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.95 });
const LIFE_RING = new THREE.MeshStandardMaterial({ color: 0xff6a13, roughness: 0.6 });
const HEADLIGHT = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4dc, emissiveIntensity: 2.6 });
const MARKER_RED = new THREE.MeshStandardMaterial({ color: 0xff2020, emissive: 0xff1010, emissiveIntensity: 2 });
const NAV_GREEN = new THREE.MeshStandardMaterial({ color: 0x20ff60, emissive: 0x10ff50, emissiveIntensity: 2 });
const DESTINATION = new THREE.MeshStandardMaterial({ color: 0xffa21a, emissive: 0xff9a10, emissiveIntensity: 1.6 });

function box(w: number, h: number, d: number, material: THREE.Material, x: number, y: number, z: number, radius = 0.02): THREE.Mesh {
  const r = Math.min(radius, Math.min(w, h, d) / 2 - 0.001);
  const mesh = new THREE.Mesh(r > 0.005 ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  return mesh;
}

/** A body of constant cross-section (given as [halfWidth, height] up the near side, mirrored), run along x. */
function section(profile: Array<[number, number]>, length: number, material: THREE.Material, roofTop: number): THREE.Mesh {
  const shape = new THREE.Shape();
  const right = profile;
  const left = [...profile].reverse().map(([w, h]) => [-w, h] as [number, number]);
  shape.moveTo(left[left.length - 1]![0], left[left.length - 1]![1]);
  for (const [w, h] of right) shape.lineTo(w, h);
  // The roof: one smooth curve over the top.
  const top = right[right.length - 1]!;
  shape.quadraticCurveTo(top[0], roofTop, 0, roofTop);
  shape.quadraticCurveTo(-top[0], roofTop, -top[0], top[1]);
  for (const [w, h] of left.slice(1)) shape.lineTo(w, h);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 3, curveSegments: 14 });
  geometry.translate(0, 0, -length / 2);
  geometry.rotateY(Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.outline = true;
  return mesh;
}

/** A side profile (x forward, y up) given as points, extruded across the width: for noses. */
function sideProfile(points: Array<[number, number]>, width: number, material: THREE.Material, bevel = 0.08): THREE.Mesh {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 12 });
  geometry.translate(0, 0, -(width - 2 * bevel) / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.outline = true;
  return mesh;
}

/** A thin rod between two points. */
function rod(a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material): THREE.Mesh {
  const length = a.distanceTo(b);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 8), material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return mesh;
}

function wheelset(x: number, gauge: number, radius: number): THREE.Group {
  const g = new THREE.Group();
  for (const side of [-1, 1]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.12, 22), STEEL_DARK);
    w.rotation.x = Math.PI / 2;
    w.position.set(x, radius, (side * gauge) / 2);
    g.add(w);
  }
  return g;
}

function bogie(x: number, width: number, wheel = 0.46): THREE.Group {
  const g = new THREE.Group();
  g.add(box(2.6, 0.45, width, UNDERFRAME, x, 0.5, 0, 0.05));
  g.add(wheelset(x - 0.95, 1.435, wheel), wheelset(x + 0.95, 1.435, wheel));
  // Springs and dampers, seen from the platform.
  for (const dx of [-0.95, 0.95]) for (const side of [-1, 1]) g.add(box(0.28, 0.32, 0.12, STEEL_DARK, x + dx, 0.82, side * (width / 2 + 0.02), 0.03));
  return g;
}

/** Lit windows along a band: panes of `pane` width every `pitch` metres between `from` and `to`, on both sides. */
function panes(group: THREE.Group, from: number, to: number, y: number, height: number, pitch: number, pane: number, halfWidth: number, skip: (x: number) => boolean = () => false): void {
  for (let x = from + pane / 2; x <= to - pane / 2 + 1e-6; x += pitch) {
    if (skip(x)) continue;
    for (const side of [-1, 1]) {
      const p = box(pane, height, 0.03, LIT_WINDOW, x, y, side * (halfWidth + 0.035), 0.06);
      group.add(p);
    }
  }
}

/** A black glazing band along both sides. */
function band(group: THREE.Group, from: number, to: number, y: number, height: number, halfWidth: number): void {
  for (const side of [-1, 1]) group.add(box(to - from, height, 0.03, BLACK_GLASS, (from + to) / 2, y, side * (halfWidth + 0.02), 0.08));
}

/** A boarding door that slides open along the body, with light behind it. */
function boardingDoor(group: THREE.Group, x: number, y: number, z: number, width: number, height: number, material: THREE.Material, glazed: boolean): (amount: number) => void {
  // The lit vestibule seen when the door opens.
  group.add(box(width * 0.95, height * 0.95, 0.02, LIT_WINDOW, x, y, z + 0.06, 0));
  const leaf = box(width, height, 0.06, material, x, y, z, 0.03);
  if (glazed) leaf.add(box(width * 0.6, height * 0.45, 0.02, BLACK_GLASS, 0, height * 0.12, -0.035, 0.04));
  group.add(leaf);
  return (amount) => {
    leaf.position.x = x + amount * width * 0.95;
  };
}

// ── Sydney Trains: the Waratah ─────────────────────────────────────────────

/** The double-deck cross-section: narrow at the bogies, straight sides, the upper deck tucked in under a curved roof. */
const DOUBLE_DECK: Array<[number, number]> = [
  [1.32, 0.62],
  [1.5, 0.98],
  [1.5, 2.72],
  [1.4, 3.92],
];
const DOUBLE_DECK_ROOF = 4.42;

function waratahCar(length: number, cab: -1 | 0 | 1, boardingAt: number | null): { group: THREE.Group; door: ((amount: number) => void) | null } {
  const g = new THREE.Group();
  g.add(section(DOUBLE_DECK, length, STEEL, DOUBLE_DECK_ROOF));
  const half = length / 2;
  // Ribbed stainless lower panels, as on the real cars.
  for (let x = -half + 3.2; x < half - 3.2; x += 0.35) for (const side of [-1, 1]) g.add(box(0.05, 0.55, 0.02, STEEL_DARK, x, 1.12, side * 1.515, 0));
  // Windows: lower deck and upper deck, between the vestibules.
  const inner = [-half + 2.9, half - 2.9] as const;
  band(g, inner[0], inner[1], 1.78, 0.82, 1.5);
  panes(g, inner[0] + 0.2, inner[1] - 0.2, 1.78, 0.66, 1.42, 1.2, 1.5);
  band(g, inner[0], inner[1], 3.36, 0.74, 1.44);
  panes(g, inner[0] + 0.2, inner[1] - 0.2, 3.36, 0.58, 1.42, 1.2, 1.44);
  // Vestibules at both ends: yellow double doors each side, a small window above.
  let door: ((amount: number) => void) | null = null;
  for (const end of [-1, 1]) {
    const x = end * (half - 1.4);
    for (const side of [-1, 1]) {
      if (boardingAt !== null && Math.abs(x - boardingAt) < 0.01 && side === -1) {
        door = boardingDoor(g, x, 2.15, -1.53, 1.55, 2.0, WARATAH_YELLOW, true);
        continue;
      }
      for (const leaf of [-1, 1]) {
        const panel = box(0.76, 2.0, 0.04, WARATAH_YELLOW, x + leaf * 0.39, 2.15, side * 1.525, 0.03);
        panel.add(box(0.42, 0.85, 0.02, BLACK_GLASS, 0, 0.35, side * 0.025, 0.04));
        g.add(panel);
      }
      g.add(box(1.4, 0.4, 0.03, BLACK_GLASS, x, 3.55, side * 1.46, 0.05));
    }
  }
  // The Sydney Trains logo: an orange disc with a white T, on each side.
  for (const side of [-1, 1]) {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.03, 28), TRAINS_ORANGE);
    disc.rotation.x = Math.PI / 2;
    disc.position.set(0, 1.18, side * 1.53);
    g.add(disc);
    g.add(box(0.36, 0.08, 0.02, WHITE, 0, 1.32, side * 1.55, 0), box(0.08, 0.36, 0.02, WHITE, 0, 1.16, side * 1.55, 0));
  }
  // Roof: air-conditioning units; underframe equipment; bogies.
  for (const x of [-half + 4, half - 4]) g.add(box(2.6, 0.32, 1.8, ROOF_GREY, x, DOUBLE_DECK_ROOF + 0.1, 0, 0.12));
  g.add(box(length - 7, 0.42, 2.3, UNDERFRAME, 0, 0.45, 0, 0.06));
  g.add(bogie(-half + 2.6, 2.4), bogie(half - 2.6, 2.4));
  if (cab !== 0) {
    // The cab: a yellow raked front with a black wraparound windscreen, headlights and the destination sign.
    const front = new THREE.Group();
    front.add(section(DOUBLE_DECK.map(([w, h]) => [w - 0.02, h] as [number, number]), 0.9, WARATAH_YELLOW, DOUBLE_DECK_ROOF - 0.04));
    const screen = box(0.06, 1.2, 2.55, BLACK_GLASS, 0.5, 3.05, 0, 0.05);
    screen.rotation.z = 0.18;
    front.add(screen);
    front.add(box(0.05, 0.22, 1.3, DESTINATION, 0.47, 3.92, 0, 0.02));
    front.add(box(0.06, 0.9, 1.7, UNDERFRAME, 0.47, 1.65, 0, 0.06));
    const light = cab === 1 ? HEADLIGHT : MARKER_RED;
    for (const side of [-1, 1]) front.add(box(0.05, 0.16, 0.34, light, 0.47, 1.12, side * 1.02, 0.03));
    front.add(box(0.5, 0.35, 1.9, UNDERFRAME, 0.4, 0.55, 0, 0.05));
    front.position.x = cab * (half + 0.45);
    if (cab === -1) front.rotation.y = Math.PI;
    g.add(front);
  }
  return { group: g, door };
}

/** A Sydney Trains Waratah: two double-deck cars of the set, the near vestibule door at x = 0. */
export function sydneyTrain(): VehicleModel {
  const group = new THREE.Group();
  const length = 20;
  // The leading car's rear vestibule sits at x = 0: its centre is half a car less the vestibule ahead of it.
  const leadCentre = length / 2 - 1.4;
  const lead = waratahCar(length, 1, -(length / 2 - 1.4));
  lead.group.position.x = leadCentre;
  const trailing = waratahCar(length, -1, null);
  trailing.group.position.x = leadCentre - length - 0.5;
  const gangway = box(0.6, 2.6, 2.2, UNDERFRAME, leadCentre - length / 2 - 0.25, 2.3, 0, 0.1);
  group.add(lead.group, trailing.group, gangway);
  return { group, roll: () => {}, door: lead.door ?? (() => {}) };
}

// ── Sydney Metro: the Alstom Metropolis ───────────────────────────────────

const METRO_SECTION: Array<[number, number]> = [
  [1.36, 0.72],
  [1.5, 1.05],
  [1.5, 3.0],
];
const METRO_ROOF = 3.82;

function metroCar(length: number, nose: boolean, boarding: boolean): { group: THREE.Group; door: ((amount: number) => void) | null } {
  const g = new THREE.Group();
  g.add(section(METRO_SECTION, length, STEEL, METRO_ROOF));
  const half = length / 2;
  // One long black glazing band with lit windows, broken by the doors.
  const doors = [-length / 3, 0, length / 3];
  band(g, -half + 0.4, half - 0.4, 2.3, 1.05, 1.5);
  panes(g, -half + 0.6, half - 0.6, 2.32, 0.88, 1.55, 1.35, 1.5, (x) => doors.some((d) => Math.abs(x - d) < 1.3));
  // A teal line along the body under the windows.
  for (const side of [-1, 1]) g.add(box(length - 0.6, 0.1, 0.02, METRO_TEAL, 0, 1.62, side * 1.52, 0));
  let door: ((amount: number) => void) | null = null;
  for (const x of doors) {
    for (const side of [-1, 1]) {
      // Teal surround to each double door, as the doors light up on the real trains.
      g.add(box(1.86, 2.18, 0.02, METRO_TEAL, x, 2.13, side * 1.515, 0.04));
      if (boarding && x === 0 && side === -1) {
        door = boardingDoor(g, 0, 2.1, -1.54, 1.65, 2.05, STEEL_DARK, true);
        continue;
      }
      for (const leaf of [-1, 1]) {
        const panel = box(0.81, 2.05, 0.04, STEEL_DARK, x + leaf * 0.42, 2.1, side * 1.53, 0.02);
        panel.add(box(0.5, 1.1, 0.02, BLACK_GLASS, 0, 0.28, side * 0.025, 0.04));
        g.add(panel);
      }
    }
  }
  g.add(box(length - 4, 0.4, 2.3, UNDERFRAME, 0, 0.5, 0, 0.05));
  g.add(bogie(-half + 2.4, 2.4, 0.42), bogie(half - 2.4, 2.4, 0.42));
  g.add(box(length - 2, 0.18, 1.9, ROOF_GREY, 0, METRO_ROOF + 0.02, 0, 0.08));
  if (nose) {
    // Driverless: a raked black-glass face over a stainless nose, with the LED light strip.
    const n = sideProfile([[0, 0.72], [1.05, 0.72], [1.75, 1.2], [1.95, 1.62], [1.2, 3.45], [0, METRO_ROOF - 0.02]], 3.0, STEEL);
    n.position.x = half;
    g.add(n);
    const glass = box(0.05, 2.05, 2.62, BLACK_GLASS, half + 1.6, 2.56, 0, 0.12);
    glass.rotation.z = 0.43;
    g.add(glass);
    g.add(box(0.05, 0.07, 2.3, HEADLIGHT, half + 1.92, 1.45, 0, 0.02));
    g.add(box(0.04, 0.06, 2.4, METRO_TEAL, half + 1.62, 1.12, 0, 0.02));
    g.add(box(0.05, 0.12, 0.9, DESTINATION, half + 1.15, 3.42, 0, 0.02));
  }
  return { group: g, door };
}

/** A Sydney Metro train: the leading car with its nose and the next car behind, the boarding door at x = 0. */
export function sydneyMetro(): VehicleModel {
  const group = new THREE.Group();
  const lead = metroCar(22, true, true);
  const next = metroCar(22, false, false);
  next.group.position.x = -22.6;
  group.add(lead.group, next.group, box(0.7, 2.6, 2.2, UNDERFRAME, -11.3, 2.2, 0, 0.1));
  return { group, roll: () => {}, door: lead.door ?? (() => {}) };
}

// ── Sydney Light Rail: the CAF Urbos 3 ────────────────────────────────────

const TRAM_SECTION: Array<[number, number]> = [
  [1.25, 0.3],
  [1.33, 0.5],
  [1.33, 2.95],
];
const TRAM_ROOF = 3.3;

function tramModule(length: number, withDoor: boolean, boarding: boolean, wheels: boolean): { group: THREE.Group; door: ((amount: number) => void) | null } {
  const g = new THREE.Group();
  g.add(section(TRAM_SECTION, length, TRAM_WHITE, TRAM_ROOF));
  // The red skirt and the deep glazing of a low-floor tram.
  for (const side of [-1, 1]) g.add(box(length - 0.1, 0.42, 0.02, TRAM_RED, 0, 0.6, side * 1.345, 0));
  band(g, -length / 2 + 0.25, length / 2 - 0.25, 1.88, 1.55, 1.33);
  panes(g, -length / 2 + 0.45, length / 2 - 0.45, 1.92, 1.32, 1.7, 1.5, 1.33, (x) => withDoor && Math.abs(x) < 1.3);
  let door: ((amount: number) => void) | null = null;
  if (withDoor) {
    for (const side of [-1, 1]) {
      g.add(box(1.5, 2.3, 0.02, TRAM_RED, 0, 1.5, side * 1.338, 0.03));
      if (boarding && side === -1) {
        door = boardingDoor(g, 0, 1.45, -1.36, 1.35, 2.1, TRAM_WHITE, true);
        continue;
      }
      for (const leaf of [-1, 1]) {
        const panel = box(0.66, 2.1, 0.04, TRAM_WHITE, leaf * 0.34, 1.45, side * 1.35, 0.02);
        panel.add(box(0.46, 1.5, 0.02, BLACK_GLASS, 0, 0.12, side * 0.025, 0.04));
        g.add(panel);
      }
    }
  }
  g.add(box(length - 0.4, 0.28, 2.3, ROOF_GREY, 0, TRAM_ROOF + 0.06, 0, 0.1));
  if (wheels) g.add(bogie(0, 2.1, 0.33));
  return { group: g, door };
}

/** A Sydney Light Rail tram: five modules, red cab ends, the pantograph on the centre module, the boarding door at x = 0. */
export function sydneyLightRail(): VehicleModel {
  const group = new THREE.Group();
  const parts: Array<{ length: number; door: boolean; boarding: boolean; wheels: boolean; x: number }> = [
    { length: 7.4, door: true, boarding: false, wheels: true, x: 11.6 },
    { length: 2.4, door: false, boarding: false, wheels: true, x: 6.4 },
    { length: 8.0, door: true, boarding: true, wheels: false, x: 0 },
    { length: 2.4, door: false, boarding: false, wheels: true, x: -6.4 },
    { length: 7.4, door: true, boarding: false, wheels: true, x: -11.6 },
  ];
  let door: ((amount: number) => void) | null = null;
  parts.forEach((part, i) => {
    const m = tramModule(part.length, part.door, part.boarding, part.wheels);
    m.group.position.x = part.x;
    group.add(m.group);
    if (m.door) door = m.door;
    // Articulation bellows between modules.
    const next = parts[i + 1];
    if (next) group.add(box(0.5, 2.6, 2.3, UNDERFRAME, (part.x - part.length / 2 + next.x + next.length / 2) / 2, 1.7, 0, 0.1));
  });
  // The red cab ends: a rounded nose with a big raked windscreen, headlights low, the destination sign above.
  for (const end of [1, -1]) {
    const front = new THREE.Group();
    front.add(sideProfile([[0, 0.3], [0.95, 0.3], [1.35, 0.75], [1.32, 1.25], [0.95, 3.0], [0, TRAM_ROOF - 0.02]], 2.66, TRAM_RED, 0.2));
    const glass = box(0.05, 1.85, 2.2, BLACK_GLASS, 1.15, 2.08, 0, 0.15);
    glass.rotation.z = 0.2;
    front.add(glass);
    front.add(box(0.05, 0.16, 1.2, DESTINATION, 0.92, 3.05, 0, 0.02));
    for (const side of [-1, 1]) front.add(box(0.05, 0.14, 0.3, end === 1 ? HEADLIGHT : MARKER_RED, 1.35, 0.95, side * 0.82, 0.03));
    front.position.x = end * 15.3;
    if (end === -1) front.rotation.y = Math.PI;
    group.add(front);
  }
  // The single-arm pantograph on the centre module.
  const base = new THREE.Vector3(-0.8, TRAM_ROOF + 0.2, 0);
  const knee = new THREE.Vector3(0.7, TRAM_ROOF + 0.95, 0);
  const head = new THREE.Vector3(-0.2, TRAM_ROOF + 1.75, 0);
  group.add(box(1.2, 0.18, 1.2, ROOF_GREY, -0.8, TRAM_ROOF + 0.18, 0, 0.05));
  group.add(rod(base, knee, 0.045, STEEL_DARK), rod(knee, head, 0.035, STEEL_DARK));
  group.add(box(0.16, 0.06, 1.6, STEEL, -0.2, TRAM_ROOF + 1.78, 0, 0.02));
  return { group, roll: () => {}, door: door ?? (() => {}) };
}

// ── Sydney Ferries ────────────────────────────────────────────────────────

/** The ferry's name on the hull, in white on the green, where a canvas is available. */
function nameBoard(text: string): THREE.Material | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#0c5032';
  ctx.fillRect(0, 0, 512, 64);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 40px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 34);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: texture, roughness: 0.5 });
}

/** A double-ended hull outline seen from above: pointed at both ends, as Sydney's ferries load and leave either way. */
function hull(length: number, beam: number, height: number, material: THREE.Material, y: number): THREE.Mesh {
  const h = length / 2;
  const b = beam / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-h, 0);
  shape.quadraticCurveTo(-h + 0.4, b, -h + 3.4, b);
  shape.lineTo(h - 3.4, b);
  shape.quadraticCurveTo(h - 0.4, b, h, 0);
  shape.quadraticCurveTo(h - 0.4, -b, h - 3.4, -b);
  shape.lineTo(-h + 3.4, -b);
  shape.quadraticCurveTo(-h + 0.4, -b, -h, 0);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 3, curveSegments: 16 });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, y, 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.outline = true;
  return mesh;
}

/** Railings: posts and two rails along a run. */
function railing(group: THREE.Group, from: THREE.Vector3, to: THREE.Vector3, height = 1.0): void {
  const steps = Math.max(1, Math.round(from.distanceTo(to) / 1.2));
  for (let i = 0; i <= steps; i++) {
    const p = from.clone().lerp(to, i / steps);
    group.add(rod(p, p.clone().add(new THREE.Vector3(0, height, 0)), 0.025, RAIL_WHITE));
  }
  for (const h of [height, height * 0.5]) group.add(rod(from.clone().setY(from.y + h), to.clone().setY(to.y + h), 0.025, RAIL_WHITE));
}

/** A Sydney ferry in the classic livery: green hull, cream cabin with buff trim, the boarding door at x = 0 on the near side. */
export function sydneyFerry(): VehicleModel {
  const group = new THREE.Group();
  const length = 25;
  // The hull from below the waterline up to the main deck (y = 1.3), the black rubbing strake and fender above it.
  group.add(hull(length, 5.6, 1.9, FERRY_GREEN, -0.6));
  group.add(hull(length + 0.2, 5.8, 0.22, RUBBER, 1.18));
  group.add(hull(length - 0.4, 5.3, 0.12, FERRY_CREAM, 1.4));
  // The name on both sides of the hull, near each end.
  const name = nameBoard('SYDNEY FERRIES');
  if (name) {
    for (const side of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.45), name);
      plate.position.set(side === -1 ? 6.5 : -6.5, 0.75, side * 2.86);
      plate.rotation.y = side === -1 ? Math.PI : 0;
      group.add(plate);
    }
  }
  // The main cabin: cream, a row of lit windows, buff trim along the top.
  const cabinLength = 16;
  const cabin = box(cabinLength, 2.3, 4.3, FERRY_CREAM, 0, 2.65, 0, 0.35);
  cabin.userData.outline = true;
  group.add(cabin);
  band(group, -cabinLength / 2 + 0.5, cabinLength / 2 - 0.5, 2.7, 1.0, 2.15);
  panes(group, -cabinLength / 2 + 0.7, cabinLength / 2 - 0.7, 2.7, 0.82, 1.12, 0.9, 2.15, (x) => Math.abs(x) < 0.8);
  for (const side of [-1, 1]) group.add(box(cabinLength + 0.1, 0.16, 0.03, FERRY_BUFF, 0, 3.72, side * 2.17, 0));
  const door = boardingDoor(group, 0, 2.35, -2.19, 1.2, 1.9, FERRY_CREAM, true);
  // Open decks at both ends with white rails, and orange life rings.
  for (const end of [-1, 1]) {
    railing(group, new THREE.Vector3(end * (cabinLength / 2 + 0.4), 1.45, -2.55), new THREE.Vector3(end * (length / 2 - 2.2), 1.45, -2.4));
    railing(group, new THREE.Vector3(end * (cabinLength / 2 + 0.4), 1.45, 2.55), new THREE.Vector3(end * (length / 2 - 2.2), 1.45, 2.4));
    for (const side of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.07, 10, 22), LIFE_RING);
      ring.position.set(end * (cabinLength / 2 + 1.6), 2.0, side * 2.52);
      group.add(ring);
    }
  }
  // The upper deck: open, railed, with the wheelhouse in the middle.
  group.add(box(cabinLength + 0.6, 0.14, 4.6, FERRY_BUFF, 0, 3.86, 0, 0.1));
  for (const side of [-1, 1]) railing(group, new THREE.Vector3(-cabinLength / 2, 3.93, side * 2.2), new THREE.Vector3(cabinLength / 2, 3.93, side * 2.2), 0.95);
  for (const end of [-1, 1]) railing(group, new THREE.Vector3(end * cabinLength / 2, 3.93, -2.2), new THREE.Vector3(end * cabinLength / 2, 3.93, 2.2), 0.95);
  const wheelhouse = box(4.4, 1.7, 3.3, FERRY_CREAM, 0, 4.78, 0, 0.25);
  wheelhouse.userData.outline = true;
  group.add(wheelhouse);
  for (const side of [-1, 1]) group.add(box(3.9, 0.75, 0.03, BLACK_GLASS, 0, 5.0, side * 1.66, 0.06));
  for (const end of [-1, 1]) group.add(box(0.03, 0.75, 2.9, BLACK_GLASS, end * 2.21, 5.0, 0, 0.06));
  group.add(box(4.7, 0.16, 3.6, FERRY_GREEN, 0, 5.72, 0, 0.08));
  // The buff funnel with its black top, the mast and the navigation lights (green starboard, red port, white masthead).
  const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 1.9, 20), FERRY_BUFF);
  funnel.position.set(-4.4, 4.9, 0);
  group.add(funnel);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.3, 20), RUBBER);
  cap.position.set(-4.4, 5.95, 0);
  group.add(cap);
  group.add(rod(new THREE.Vector3(1.2, 5.8, 0), new THREE.Vector3(1.2, 8.2, 0), 0.05, RAIL_WHITE));
  group.add(box(0.14, 0.14, 0.14, HEADLIGHT, 1.2, 8.25, 0, 0.03));
  group.add(box(0.16, 0.16, 0.06, NAV_GREEN, 0, 5.1, 1.7, 0.02), box(0.16, 0.16, 0.06, MARKER_RED, 0, 5.1, -1.7, 0.02));
  return { group, roll: () => {}, door };
}
