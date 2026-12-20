/**
 * The 3D models MoveAU draws itself: the traveller's car (on the map while
 * driving and in the opening) and the traveller; Sydney's train, metro,
 * light rail and ferry are in sydneyVehicles.ts. Built from rounded primitives with real materials (car
 * paint with a clear coat, dark glass, emissive windows and lamps) so they
 * take light and cast shadows like the vehicles in a navigation unit, with
 * no model files to download. Metres; +x is forward (the way the vehicle
 * travels), +y is up, +z is to the vehicle's right.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export const GLASS = new THREE.MeshPhysicalMaterial({ color: 0x1a2533, metalness: 0.2, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1 });
export const LIT_WINDOW = new THREE.MeshStandardMaterial({ color: 0xffe9b0, emissive: 0xffd98a, emissiveIntensity: 0.75, roughness: 0.6, side: THREE.DoubleSide });
const RUBBER = new THREE.MeshStandardMaterial({ color: 0x151517, roughness: 0.95, metalness: 0 });
const RIM = new THREE.MeshStandardMaterial({ color: 0xbfc3c9, roughness: 0.35, metalness: 0.9 });
const CHROME = new THREE.MeshStandardMaterial({ color: 0xd8dde3, roughness: 0.2, metalness: 1 });
const DARK = new THREE.MeshStandardMaterial({ color: 0x2a2a2e, roughness: 0.8 });
const LAMP = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xfff0c0, emissiveIntensity: 2.5 });
const TAIL = new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xff1a1a, emissiveIntensity: 1.8 });

function rounded(w: number, h: number, d: number, radius: number, material: THREE.Material, castShadow = true): THREE.Mesh {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(radius, Math.min(w, h, d) / 2 - 0.001)), material);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

function at<T extends THREE.Object3D>(object: T, x: number, y: number, z: number): T {
  object.position.set(x, y, z);
  return object;
}

function wheel(radius: number, width: number): THREE.Group {
  const group = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 28), RUBBER);
  tyre.rotation.x = Math.PI / 2;
  tyre.castShadow = true;
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width * 1.04, 20), RIM);
  rim.rotation.x = Math.PI / 2;
  group.add(tyre, rim);
  return group;
}

/** Paint for a car body: a clear-coated metallic finish in the chosen colour. */
export function paint(hex: string): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({ color: new THREE.Color(hex), metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08 });
}

export interface CarModel {
  group: THREE.Group;
  /** Roll the wheels by a distance travelled, metres. */
  roll: (metres: number) => void;
  /** Change the paint colour. */
  recolour: (hex: string) => void;
  /** Head and tail lamps on or off. */
  lights: (on: boolean) => void;
}

/** A small hatchback, 4.3 m long, in the given paint; standing on y = 0. */
export function car(hex: string): CarModel {
  const group = new THREE.Group();
  const body = paint(hex);
  const lower = rounded(4.3, 0.62, 1.85, 0.14, body);
  lower.position.y = 0.55;
  const cabin = rounded(2.3, 0.7, 1.62, 0.24, body);
  cabin.position.set(-0.35, 1.2, 0);
  // Glass: a dark band round the cabin, with the windscreen and rear window flush on its ends.
  const sideGlass = rounded(2.0, 0.4, 1.66, 0.08, GLASS);
  sideGlass.position.set(-0.35, 1.26, 0);
  const windscreen = rounded(0.08, 0.46, 1.44, 0.03, GLASS);
  windscreen.position.set(0.82, 1.27, 0);
  const rear = rounded(0.08, 0.42, 1.44, 0.03, GLASS);
  rear.position.set(-1.52, 1.27, 0);
  const sill = rounded(4.0, 0.16, 1.7, 0.05, DARK);
  sill.position.y = 0.3;
  const grille = rounded(0.08, 0.26, 1.0, 0.03, DARK);
  grille.position.set(2.14, 0.6, 0);
  const plate = rounded(0.03, 0.12, 0.42, 0.01, CHROME);
  plate.position.set(2.17, 0.42, 0);
  const lamps: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const head = rounded(0.1, 0.16, 0.34, 0.04, LAMP);
    head.position.set(2.12, 0.78, side * 0.66);
    const tail = rounded(0.08, 0.14, 0.3, 0.03, TAIL);
    tail.position.set(-2.13, 0.8, side * 0.68);
    const mirror = rounded(0.16, 0.1, 0.18, 0.03, body);
    mirror.position.set(0.55, 1.12, side * 0.98);
    lamps.push(head, tail);
    group.add(head, tail, mirror);
  }
  const wheels: THREE.Group[] = [];
  for (const [x, z] of [[1.4, 0.86], [1.4, -0.86], [-1.4, 0.86], [-1.4, -0.86]]) {
    const w = at(wheel(0.33, 0.24), x!, 0.33, z!);
    wheels.push(w);
    group.add(w);
  }
  // A soft shadow disc under the car for when there is no shadow map (the map).
  const contact = new THREE.Mesh(new THREE.CircleGeometry(1, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
  contact.rotation.x = -Math.PI / 2;
  contact.scale.set(2.3, 1.1, 1);
  contact.position.y = 0.01;
  contact.name = 'contact';
  group.add(lower, cabin, windscreen, rear, sideGlass, sill, grille, plate, contact);
  return {
    group,
    roll: (metres) => {
      for (const w of wheels) w.rotation.z = -metres / 0.33;
    },
    recolour: (next) => body.color.set(next),
    lights: (on) => {
      for (const lamp of lamps) (lamp.material as THREE.MeshStandardMaterial).emissiveIntensity = on ? ((lamp.material === LAMP) ? 2.5 : 1.8) : 0.15;
    },
  };
}

export interface VehicleModel {
  group: THREE.Group;
  roll: (metres: number) => void;
  door: (open: number) => void;
}

export interface PersonModel {
  group: THREE.Group;
  /** Animate the walk: stride in radians, 0 to stand still. */
  walk: (stride: number) => void;
  fade: (alpha: number) => void;
}

/** The traveller: a rounded figure in a gold jacket and dark trousers, 1.75 m tall, facing +x. */
export function person(): PersonModel {
  const group = new THREE.Group();
  // The figure bobs inside an inner group, so the walk never moves the figure off its floor.
  const figure = new THREE.Group();
  group.add(figure);
  const skin = new THREE.MeshStandardMaterial({ color: 0xe8c3a6, roughness: 0.7 });
  const jacket = new THREE.MeshStandardMaterial({ color: 0xe8b84a, roughness: 0.65 });
  const trousers = new THREE.MeshStandardMaterial({ color: 0x1f2a3c, roughness: 0.8 });
  const materials = [skin, jacket, trousers];
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 16), skin);
  head.position.y = 1.6;
  head.castShadow = true;
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.42, 6, 14), jacket);
  torso.position.y = 1.13;
  torso.castShadow = true;
  const hips = new THREE.Group();
  hips.position.y = 0.9;
  const legs: THREE.Mesh[] = [];
  const arms: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.68, 6, 12), trousers);
    leg.geometry.translate(0, -0.42, 0);
    leg.position.set(0, 0, side * 0.1);
    leg.castShadow = true;
    legs.push(leg);
    hips.add(leg);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.56, 6, 12), jacket);
    arm.geometry.translate(0, -0.32, 0);
    arm.position.set(0, 1.4, side * 0.24);
    arm.castShadow = true;
    arms.push(arm);
    figure.add(arm);
  }
  figure.add(head, torso, hips);
  return {
    group,
    walk: (stride) => {
      const swing = stride === 0 ? 0 : Math.sin(stride) * 0.55;
      legs[0]!.rotation.z = swing;
      legs[1]!.rotation.z = -swing;
      arms[0]!.rotation.z = -swing * 0.8;
      arms[1]!.rotation.z = swing * 0.8;
      figure.position.y = stride === 0 ? 0 : Math.abs(Math.sin(stride)) * 0.04;
    },
    fade: (alpha) => {
      for (const m of materials) {
        m.transparent = alpha < 1;
        m.opacity = alpha;
      }
      group.visible = alpha > 0.01;
    },
  };
}
