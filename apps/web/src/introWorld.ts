/**
 * The journey in the opening, drawn in real 3D (WebGL through three.js) in
 * a neon look: a city street at night, a station platform, an underground
 * metro station, a light rail stop and a harbour wharf with moving water,
 * all dark gloss with their edges in cyan light over a glowing grid. In it
 * the traveller, a realistic figure in a suit and helmet with gold light
 * lines (`introTraveller.ts`), gets into a car and boards a train, a metro,
 * a light rail and a ferry, each outlined in gold, before stepping off in a
 * suburb by the water as the rain comes down. Every frame is placed from
 * the pure timeline in `introScene.ts`, so the story runs at the screen's
 * own frame rate; `AdaptiveQuality` trims pixel density and then the bloom
 * if a phone can't draw 60 frames a second.
 */
import * as THREE from 'three';
import { ARRIVAL_MS, DOOR_X, journeyAt, type LegKind } from './introScene';
import { seg } from './introTimeline';
import { AdaptiveQuality, bloomComposer, gridFloor, neonPlace, neonReflections, neonVehicle } from './introNeon';
import { loadTraveller } from './introTraveller';
import { car, LIT_WINDOW, person, type CarModel, type PersonModel, type VehicleModel } from './models3d';
import { sydneyFerry, sydneyLightRail, sydneyMetro, sydneyTrain } from './sydneyVehicles';

export interface JourneyWorld {
  /** Draw the moment `t` ms into the opening at the given opacity (0 draws nothing). */
  render: (t: number, opacity: number) => void;
  resize: (width: number, height: number) => void;
  dispose: () => void;
}

type EnvKind = 'street' | 'station' | 'underground' | 'stop' | 'harbour';
const ENV_OF: Record<LegKind, EnvKind> = { car: 'street', train: 'station', metro: 'underground', light_rail: 'stop', ferry: 'harbour' };

/** Where the traveller stands and the vehicle sits in each place, metres. */
interface Stage {
  /** Height of the ground the traveller walks on. */
  floor: number;
  /** The line the traveller walks along (z, towards the viewer is negative). */
  walkZ: number;
  /** Where the traveller ends up once through the door. */
  doorZ: number;
  /** Height of the vehicle's base. */
  vehicleY: number;
  /** How far back the camera stands. */
  distance: number;
  fog: THREE.FogExp2 | null;
  sky: [number, number];
}
const STAGE: Record<EnvKind, Stage> = {
  street: { floor: 0.15, walkZ: -2.4, doorZ: -0.9, vehicleY: 0, distance: 9.5, fog: new THREE.FogExp2(0x01030a, 0.018), sky: [0x000105, 0x03141f] },
  station: { floor: 1.1, walkZ: -3.1, doorZ: -1.5, vehicleY: 0, distance: 19, fog: new THREE.FogExp2(0x01030a, 0.016), sky: [0x000105, 0x03121c] },
  underground: { floor: 1.05, walkZ: -3.1, doorZ: -1.5, vehicleY: 0, distance: 17.5, fog: null, sky: [0x010307, 0x010307] },
  stop: { floor: 0.3, walkZ: -2.7, doorZ: -1.3, vehicleY: 0, distance: 18, fog: new THREE.FogExp2(0x01030a, 0.016), sky: [0x000105, 0x03141f] },
  harbour: { floor: 0.4, walkZ: -4.8, doorZ: -2.3, vehicleY: -0.9, distance: 21, fog: new THREE.FogExp2(0x01040c, 0.01), sky: [0x000105, 0x04182a] },
};

/** A small deterministic random source, so the world is the same every time it plays. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, shadow = true): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}

function block(w: number, h: number, d: number, colour: number, x: number, y: number, z: number, roughness = 0.85): THREE.Mesh {
  return mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: colour, roughness }), x, y + h / 2, z);
}

function lamp(colour: number, intensity: number, distance: number, x: number, y: number, z: number): THREE.PointLight {
  const light = new THREE.PointLight(colour, intensity, distance, 2);
  light.position.set(x, y, z);
  return light;
}

/** Lit windows on a wall, as one instanced mesh: cheap however many there are. */
function windowsOn(group: THREE.Group, rnd: () => number, spots: Array<[x: number, y: number, z: number, w: number, h: number, facing: number]>, litShare = 0.45): void {
  const lit = spots.filter(() => rnd() < litShare);
  if (lit.length === 0) return;
  const geometry = new THREE.PlaneGeometry(1, 1);
  const instanced = new THREE.InstancedMesh(geometry, LIT_WINDOW, lit.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const colour = new THREE.Color();
  lit.forEach(([x, y, z, w, h, facing], i) => {
    q.setFromEuler(new THREE.Euler(0, facing, 0));
    m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(w, h, 1));
    instanced.setMatrixAt(i, m);
    instanced.setColorAt(i, colour.setHSL(0.11, 0.6, 0.6 + rnd() * 0.3));
  });
  group.add(instanced);
}

/** A row of tall dark buildings with lit windows, behind the scene. */
function skyline(group: THREE.Group, rnd: () => number, from: number, to: number, nearZ: number, farZ: number, count: number, tallest: number): void {
  const spots: Array<[number, number, number, number, number, number]> = [];
  for (let i = 0; i < count; i++) {
    const w = 5 + rnd() * 7;
    const h = 8 + rnd() * tallest;
    const d = 5 + rnd() * 6;
    const x = from + (to - from) * (i / count) + rnd() * 3;
    const z = nearZ + rnd() * (farZ - nearZ);
    group.add(block(w, h, d, 0x11141c, x, 0, z));
    for (let wy = 2; wy < h - 1; wy += 2.4) for (let wx = -w / 2 + 1; wx < w / 2 - 0.6; wx += 1.8) spots.push([x + wx, wy, z - d / 2 - 0.02, 0.8, 1.1, 0]);
  }
  windowsOn(group, rnd, spots, 0.4);
}

function tree(x: number, z: number, scale = 1): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.12 * scale, 0.16 * scale, 1.6 * scale, 8), new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 0.9 }), 0, 0.8 * scale, 0));
  const leaves = new THREE.MeshStandardMaterial({ color: 0x1f4a2a, roughness: 0.9 });
  g.add(mesh(new THREE.SphereGeometry(1.1 * scale, 12, 10), leaves, 0, 2.3 * scale, 0));
  g.add(mesh(new THREE.SphereGeometry(0.8 * scale, 12, 10), leaves, 0.6 * scale, 2.9 * scale, 0.3 * scale));
  g.position.set(x, 0, z);
  return g;
}

function house(rnd: () => number, x: number, z: number, facing: number): THREE.Group {
  const g = new THREE.Group();
  const w = 7 + rnd() * 3;
  const d = 6 + rnd() * 3;
  const h = 3 + rnd() * 1.2;
  const walls = [0xd9d2c3, 0xb9a98f, 0x8d8f99, 0xc4b9a6][Math.floor(rnd() * 4)]!;
  g.add(block(w, h, d, walls, 0, 0, 0));
  const roof = mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.72, 2.2, 4), new THREE.MeshStandardMaterial({ color: 0x5a3a33, roughness: 0.9 }), 0, h + 1.1, 0);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
  g.add(roof);
  const spots: Array<[number, number, number, number, number, number]> = [];
  for (let wx = -w / 2 + 1.2; wx < w / 2 - 0.8; wx += 1.6) spots.push([wx, 1.6, -d / 2 - 0.02, 0.9, 1.1, 0]);
  windowsOn(g, rnd, spots, 0.7);
  g.position.set(x, 0, z);
  g.rotation.y = facing;
  return g;
}

/** The city street at night: road, footpath, lamps, towers behind. */
function street(rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.PlaneGeometry(120, 14), new THREE.MeshStandardMaterial({ color: 0x1b1b20, roughness: 0.92 }), 0, 0, 2.6, false).rotateX(-Math.PI / 2));
  g.add(block(120, 0.15, 5, 0x34343a, 0, 0, -4.1));
  g.add(block(120, 0.16, 0.12, 0x5a5a62, 0, 0, -1.65));
  g.add(block(120, 0.15, 6, 0x2a2a30, 0, 0, 12.6));
  // The centre line, dashed.
  for (let x = -60; x < 60; x += 3) g.add(mesh(new THREE.PlaneGeometry(1.6, 0.14), new THREE.MeshStandardMaterial({ color: 0xd9c27a, roughness: 0.7 }), x, 0.005, 3.2, false).rotateX(-Math.PI / 2));
  for (const lx of [-9, 3, 15]) {
    g.add(mesh(new THREE.CylinderGeometry(0.07, 0.1, 5.4, 10), new THREE.MeshStandardMaterial({ color: 0x3b3b42, roughness: 0.6, metalness: 0.6 }), lx, 2.85, -2.0));
    g.add(block(1.6, 0.1, 0.1, 0x3b3b42, lx + 0.7, 5.3, -2.0));
    g.add(mesh(new THREE.BoxGeometry(0.7, 0.16, 0.3), new THREE.MeshStandardMaterial({ color: 0xfff1cf, emissive: 0xffe2a8, emissiveIntensity: 3 }), lx + 1.3, 5.25, -2.0, false));
    g.add(lamp(0xffd9a0, 90, 20, lx + 1.3, 5.0, -1.8));
  }
  skyline(g, rnd, -40, 40, 10, 26, 11, 24);
  for (const x of [-14, -6, 8, 18]) g.add(tree(x, -5.2, 0.9));
  return g;
}

/** A suburban station platform: rails, the platform, a canopy, the station building behind. */
function station(rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  g.add(block(120, 0.3, 4.4, 0x3b3a3c, 0, -0.3, 0.2));
  const rail = new THREE.MeshStandardMaterial({ color: 0x9a9ea5, roughness: 0.35, metalness: 0.8 });
  for (const z of [-0.72, 0.72]) g.add(mesh(new THREE.BoxGeometry(120, 0.12, 0.08), rail, 0, 0.06, 0.2 + z));
  for (let x = -60; x < 60; x += 0.7) g.add(block(0.25, 0.1, 2.2, 0x4a3f36, x, -0.05, 0.2));
  g.add(block(70, 1.1, 6.2, 0x4a4a52, 0, 0, -4.7));
  g.add(block(70, 0.02, 0.4, 0xe9c23b, 0, 1.1, -2.1));
  // The canopy over the platform, with strip lights under it.
  g.add(block(32, 0.18, 6, 0x6a6a74, 0, 5.0, -4.9));
  for (const px of [-12, -4, 4, 12]) g.add(mesh(new THREE.CylinderGeometry(0.12, 0.12, 3.9, 10), new THREE.MeshStandardMaterial({ color: 0x55555c, roughness: 0.6, metalness: 0.5 }), px, 3.05, -6.6));
  for (const sx of [-10, -3.5, 3.5, 10]) {
    g.add(mesh(new THREE.BoxGeometry(2.4, 0.08, 0.2), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf4f7ff, emissiveIntensity: 2.2 }), sx, 4.9, -4.0, false));
  }
  g.add(lamp(0xe8f0ff, 70, 16, -6, 4.6, -3.6));
  g.add(lamp(0xe8f0ff, 70, 16, 6, 4.6, -3.6));
  const building = block(36, 6, 7, 0x3d3a46, 0, 0, 9.5);
  g.add(building);
  g.add(block(36.1, 0.8, 7.1, 0xe8891f, 0, 3.6, 9.5));
  const spots: Array<[number, number, number, number, number, number]> = [];
  for (let wx = -16; wx <= 16; wx += 2.6) spots.push([wx, 1.6, 5.98, 1.6, 1.8, 0]);
  windowsOn(g, rnd, spots, 0.9);
  skyline(g, rnd, -40, 40, 20, 40, 7, 10);
  return g;
}

/** An underground metro station: tiled wall, strip lights, platform screen doors. */
function underground(): THREE.Group {
  const g = new THREE.Group();
  g.add(block(80, 0.3, 4.2, 0x1a1a1e, 0, -0.3, 0.2));
  const rail = new THREE.MeshStandardMaterial({ color: 0x8a8e95, roughness: 0.35, metalness: 0.8 });
  for (const z of [-0.72, 0.72]) g.add(mesh(new THREE.BoxGeometry(80, 0.12, 0.08), rail, 0, 0.06, 0.2 + z));
  g.add(block(80, 1.05, 7, 0x2a2b31, 0, 0, -5.1, 0.5));
  g.add(block(80, 7, 1, 0x2a3140, 0, 0, 5.5, 0.4));
  g.add(block(80, 0.4, 14, 0x1b1d24, 0, 6.2, -1.5));
  for (let x = -40; x < 40; x += 6) g.add(block(0.12, 7, 1.02, 0x3c4658, x, 0, 5.5, 0.4));
  for (let x = -36; x <= 36; x += 4.5) g.add(mesh(new THREE.BoxGeometry(3.2, 0.06, 0.3), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2.4 }), x, 6.17, -3.4, false));
  g.add(lamp(0xf2f6ff, 60, 15, -5, 5.6, -3.2));
  g.add(lamp(0xf2f6ff, 60, 15, 5, 5.6, -3.2));
  // Platform screen doors: glass between frames, with the gap at the door.
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x9fb4c8, transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0.1, transmission: 0, side: THREE.DoubleSide });
  const frame = new THREE.MeshStandardMaterial({ color: 0x8b9099, roughness: 0.4, metalness: 0.7 });
  for (let k = -12; k <= 12; k++) {
    const x = DOOR_X + k * 1.5;
    if (k === 0) continue;
    g.add(mesh(new THREE.BoxGeometry(1.38, 2.3, 0.04), glass, x, 1.05 + 1.15, -1.7, false));
    g.add(mesh(new THREE.BoxGeometry(0.1, 2.5, 0.12), frame, x - 0.75, 1.05 + 1.25, -1.7));
  }
  g.add(block(80, 0.3, 0.14, 0x8b9099, 0, 3.35, -1.7));
  return g;
}

/** A light rail stop on a street: paving, a shelter, the overhead wire, terraces and trees behind. */
function stop(rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.PlaneGeometry(120, 30), new THREE.MeshStandardMaterial({ color: 0x3b3732, roughness: 0.9 }), 0, 0, 4, false).rotateX(-Math.PI / 2));
  const rail = new THREE.MeshStandardMaterial({ color: 0x9a9ea5, roughness: 0.35, metalness: 0.8 });
  for (const z of [-0.72, 0.72]) g.add(mesh(new THREE.BoxGeometry(120, 0.06, 0.08), rail, 0, 0.03, 0.1 + z));
  g.add(block(40, 0.3, 5, 0x55504a, 0, 0, -4.0));
  g.add(block(40, 0.02, 0.3, 0xe9c23b, 0, 0.3, -1.9));
  // The shelter.
  const post = new THREE.MeshStandardMaterial({ color: 0x2f3b4a, roughness: 0.5, metalness: 0.6 });
  for (const [px, pz] of [[6, -2.6], [12, -2.6], [6, -5.6], [12, -5.6]]) g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.0, 8), post, px!, 1.8, pz!));
  g.add(mesh(new THREE.BoxGeometry(7, 0.12, 3.6), new THREE.MeshPhysicalMaterial({ color: 0x8fa6bf, transparent: true, opacity: 0.35, roughness: 0.1 }), 9, 3.35, -4.1));
  g.add(mesh(new THREE.BoxGeometry(5.5, 0.8, 0.06), new THREE.MeshStandardMaterial({ color: 0x1fb5b0, emissive: 0x1fb5b0, emissiveIntensity: 0.4 }), 9, 2.6, -5.6, false));
  g.add(lamp(0xfff0d0, 50, 12, 9, 3.1, -4.0));
  g.add(lamp(0xfff0d0, 40, 14, -4, 3.4, -3.0));
  // The wire and its poles.
  g.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 120, 6), new THREE.MeshStandardMaterial({ color: 0x8a8a90, metalness: 0.8, roughness: 0.4 }), 0, 5.75, 0.1).rotateZ(Math.PI / 2));
  for (const px of [-14, 14]) {
    g.add(mesh(new THREE.CylinderGeometry(0.1, 0.14, 7, 10), post, px, 3.5, 3.2));
    g.add(block(3.4, 0.1, 0.1, 0x2f3b4a, px - 1.6, 6.7, 3.2 - 1.55).rotateY(Math.PI / 2));
  }
  // Terraces across the street, with trees along the kerb.
  const spots: Array<[number, number, number, number, number, number]> = [];
  for (let x = -30; x <= 30; x += 6.5) {
    const h = 6 + rnd() * 2;
    g.add(block(6.2, h, 8, [0x5a4c44, 0x4a4650, 0x6b5a4a][Math.floor(rnd() * 3)]!, x, 0, 14));
    for (let wy = 1.6; wy < h - 1; wy += 2.6) for (const wx of [-1.8, 0, 1.8]) spots.push([x + wx, wy, 9.98, 1.0, 1.5, 0]);
  }
  windowsOn(g, rnd, spots, 0.55);
  for (const x of [-16, -8, 6, 14, 22]) g.add(tree(x, 8.5, 1.1));
  return g;
}

/** The water as a shader: waves, the sky's reflection, the lamps' glitter, and rings where the rain lands. */
const RINGS = 24;
function waterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      rain: { value: 0 },
      rings: { value: Array.from({ length: RINGS }, () => new THREE.Vector4(0, 0, -10, 0)) },
      deep: { value: new THREE.Color(0x010812) },
      sky: { value: new THREE.Color(0x0a3448) },
      sunDir: { value: new THREE.Vector3(0.3, 0.6, 0.74).normalize() },
      lamp: { value: new THREE.Vector3(5.5, 4.5, -2.8) },
    },
    vertexShader: `
      uniform float time;
      varying vec3 vPos;
      varying vec3 vNormal;
      float h(vec2 p) {
        return 0.045 * sin(p.x * 0.9 + time * 1.1) + 0.03 * sin((p.x * 0.5 + p.y * 1.3) + time * 0.8) + 0.02 * sin((p.y * 2.3 - p.x * 0.7) + time * 1.7);
      }
      void main() {
        vec3 p = position;
        vec2 xz = (modelMatrix * vec4(p, 1.0)).xz;
        p.z += h(xz);
        float e = 0.08;
        float dx = h(xz + vec2(e, 0.0)) - h(xz - vec2(e, 0.0));
        float dz = h(xz + vec2(0.0, e)) - h(xz - vec2(0.0, e));
        vNormal = normalize(vec3(-dx / (2.0 * e), 1.0, -dz / (2.0 * e)));
        vec4 world = modelMatrix * vec4(p, 1.0);
        vPos = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      uniform float time;
      uniform float rain;
      uniform vec4 rings[${RINGS}];
      uniform vec3 deep;
      uniform vec3 sky;
      uniform vec3 sunDir;
      uniform vec3 lamp;
      varying vec3 vPos;
      varying vec3 vNormal;
      void main() {
        vec3 n = vNormal;
        // Rings spreading from where drops land.
        for (int i = 0; i < ${RINGS}; i++) {
          vec4 r = rings[i];
          float age = time - r.z;
          if (age < 0.0 || age > 1.6) continue;
          vec2 d = vPos.xz - r.xy;
          float dist = length(d);
          float radius = age * 1.4;
          float band = exp(-pow((dist - radius) * 9.0, 2.0)) * (1.0 - age / 1.6) * rain;
          if (dist > 0.001) n.xz += (d / dist) * band * 0.9 * sin((dist - radius) * 40.0);
        }
        n = normalize(n);
        vec3 view = normalize(cameraPosition - vPos);
        float fresnel = pow(1.0 - max(dot(n, view), 0.0), 3.0);
        vec3 colour = mix(deep, sky, 0.25 + 0.75 * fresnel);
        vec3 sunRef = reflect(-sunDir, n);
        colour += vec3(0.3, 0.9, 1.0) * pow(max(dot(sunRef, view), 0.0), 220.0) * 0.25;
        // The wharf lamp's glitter on the water.
        vec3 toLamp = normalize(lamp - vPos);
        vec3 lampRef = reflect(-toLamp, n);
        float glitter = pow(max(dot(lampRef, view), 0.0), 140.0);
        colour += vec3(0.25, 0.9, 1.0) * glitter * 0.6 / (1.0 + 0.02 * dot(lamp - vPos, lamp - vPos));
        // Rain pricks the surface.
        float pricks = rain * 0.025 * (0.5 + 0.5 * sin(vPos.x * 37.0 + time * 9.0) * sin(vPos.z * 41.0 - time * 7.0));
        colour += vec3(pricks);
        gl_FragColor = vec4(colour, 1.0);
      }`,
  });
}

/** The harbour: water, a timber wharf with a lamp, houses along the shore and the city across the water. */
function harbour(rnd: () => number, water: THREE.ShaderMaterial): THREE.Group {
  const g = new THREE.Group();
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(220, 220, 110, 110), water);
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(0, -0.5, 40);
  g.add(sea);
  const timber = new THREE.MeshStandardMaterial({ color: 0x5c4a36, roughness: 0.9 });
  g.add(mesh(new THREE.BoxGeometry(16, 0.4, 7), timber, 0, 0.2, -5.5));
  for (let x = -7.6; x <= 7.6; x += 0.4) g.add(mesh(new THREE.BoxGeometry(0.04, 0.02, 7), new THREE.MeshStandardMaterial({ color: 0x3a2d20, roughness: 1 }), x, 0.41, -5.5, false));
  const pile = new THREE.MeshStandardMaterial({ color: 0x3e3224, roughness: 0.95 });
  for (const [px, pz] of [[-7.5, -2.2], [-2.5, -2.2], [2.5, -2.2], [7.5, -2.2], [-7.5, -8.8], [7.5, -8.8]]) {
    g.add(mesh(new THREE.CylinderGeometry(0.22, 0.26, 3.2, 10), pile, px!, -1.0, pz!));
    g.add(mesh(new THREE.CylinderGeometry(0.2, 0.22, 1.0, 10), pile, px!, 0.9, pz!));
  }
  g.add(mesh(new THREE.BoxGeometry(16, 0.1, 0.1), new THREE.MeshStandardMaterial({ color: 0x8a7a5a, roughness: 0.6 }), 0, 1.3, -2.2));
  // The wharf lamp.
  const post = new THREE.MeshStandardMaterial({ color: 0x2b3e3a, roughness: 0.5, metalness: 0.5 });
  g.add(mesh(new THREE.CylinderGeometry(0.06, 0.08, 4.2, 8), post, 5.5, 2.5, -2.8));
  g.add(mesh(new THREE.SphereGeometry(0.22, 14, 12), new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffe3a8, emissiveIntensity: 3 }), 5.5, 4.65, -2.8, false));
  g.add(lamp(0xffd9a0, 110, 22, 5.5, 4.5, -2.8));
  // The suburb along the shore, to the traveller's right, and the city across the water.
  for (let i = 0; i < 6; i++) g.add(house(rnd, -16 - i * 9.5, 10 + rnd() * 3 + i * 1.5, 0.05 * i));
  // These stand clear of the camera's view, so their lit windows never sit across the ferry.
  for (let i = 0; i < 4; i++) g.add(house(rnd, -22 - i * 9, -4 - i * 7, Math.PI / 2 - 0.1 * i));
  g.add(block(90, 1.2, 26, 0x1d2a1f, -40, -0.6, 10));
  for (const [tx, tz] of [[-13, 4], [-20, 16], [-28, 7], [-36, 18], [-9, -12], [-15, -20]]) g.add(tree(tx!, tz!, 1.4));
  skyline(g, rnd, -30, 60, 60, 80, 14, 40);
  const arch = new THREE.Mesh(new THREE.TorusGeometry(16, 0.5, 8, 48, Math.PI), new THREE.MeshStandardMaterial({ color: 0x4a4e58, roughness: 0.5, metalness: 0.6 }));
  arch.position.set(20, 2, 64);
  g.add(arch);
  g.add(block(60, 3, 2, 0x3a3e48, 20, 1, 64));
  return g;
}

/** Rain: streaks that fall through a box around the wharf. */
function rain(count: number, rnd: () => number): { lines: THREE.LineSegments; fall: (t: number, strength: number) => void } {
  const positions = new Float32Array(count * 6);
  const seeds = Array.from({ length: count }, () => ({ x: -14 + rnd() * 28, z: -14 + rnd() * 26, y: rnd() * 16, speed: 9 + rnd() * 4, len: 0.35 + rnd() * 0.35 }));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.LineBasicMaterial({ color: new THREE.Color(0x7fe9ff).multiplyScalar(1.3), transparent: true, opacity: 0 });
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  return {
    lines,
    fall: (t, strength) => {
      material.opacity = 0.5 * strength;
      lines.visible = strength > 0.01;
      if (!lines.visible) return;
      seeds.forEach((s, i) => {
        const y = 16 - ((s.y + t * s.speed) % 16);
        const o = i * 6;
        positions[o] = s.x;
        positions[o + 1] = y;
        positions[o + 2] = s.z;
        positions[o + 3] = s.x + 0.04;
        positions[o + 4] = y + s.len;
        positions[o + 5] = s.z;
      });
      geometry.attributes.position!.needsUpdate = true;
    },
  };
}

/** The sky: a gradient dome, dark overhead and lighter at the horizon. */
function sky(): { dome: THREE.Mesh; set: (top: number, bottom: number) => void } {
  const material = new THREE.ShaderMaterial({
    uniforms: { top: { value: new THREE.Color(0x02030a) }, bottom: { value: new THREE.Color(0x1a2238) } },
    vertexShader: 'varying float vY; void main() { vY = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying float vY; void main() { gl_FragColor = vec4(mix(bottom, top, smoothstep(-0.05, 0.45, vY)), 1.0); }',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(140, 24, 16), material);
  return { dome, set: (top, bottom) => { (material.uniforms.top!.value as THREE.Color).set(top); (material.uniforms.bottom!.value as THREE.Color).set(bottom); } };
}

/** Builds the world on a canvas, or returns null where WebGL is not available (the 2D drawing is used then). */
export function createJourneyWorld(canvas: HTMLCanvasElement): JourneyWorld | null {
  try {
    return buildWorld(canvas);
  } catch {
    return null;
  }
}

function buildWorld(canvas: HTMLCanvasElement): JourneyWorld {
  // No canvas antialiasing: the bloom's own render target is multisampled. No shadow maps: the neon look needs none, and they cost.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  const scene = new THREE.Scene();
  scene.environment = neonReflections(renderer);
  // Wide, as a phone is tall and narrow: the whole vehicle fits across the screen.
  const camera = new THREE.PerspectiveCamera(68, 1, 0.3, 300);
  const rnd = random(20261212);

  const hemi = new THREE.HemisphereLight(0x2a6a88, 0x05070c, 0.5);
  const key = new THREE.DirectionalLight(0x9fe8ff, 0.7);
  key.position.set(8, 14, -7);
  // A neutral white light from the platform side, so the vehicles' real liveries read true against the neon.
  const livery = new THREE.DirectionalLight(0xfff3e4, 1.7);
  livery.position.set(-3, 9, -18);
  scene.add(hemi, key, key.target, livery, livery.target);
  const dome = sky();
  scene.add(dome.dome);

  const water = waterMaterial();
  const envs: Record<EnvKind, THREE.Group> = {
    street: neonPlace(street(rnd)),
    station: neonPlace(station(rnd)),
    underground: neonPlace(underground()),
    stop: neonPlace(stop(rnd)),
    harbour: neonPlace(harbour(rnd, water)),
  };
  for (const kind of ['street', 'station', 'underground', 'stop'] as const) envs[kind].add(gridFloor(0.004));
  for (const env of Object.values(envs)) {
    env.visible = false;
    scene.add(env);
  }
  const vehicles: Record<LegKind, VehicleModel | CarModel> = { car: car('#d7382f'), train: sydneyTrain(), metro: sydneyMetro(), light_rail: sydneyLightRail(), ferry: sydneyFerry() };
  for (const v of Object.values(vehicles)) {
    v.group.visible = false;
    scene.add(v.group);
  }
  (vehicles.car as CarModel).lights(true);
  for (const v of Object.values(vehicles)) neonVehicle(v.group);
  // The simple figure stands in until the realistic one has loaded (a moment), and stays if it can't be read.
  let traveller: PersonModel = person();
  scene.add(traveller.group);
  let disposed = false;
  let lastPlace: Parameters<typeof place> | null = null;
  void loadTraveller()
    .then((real) => {
      if (disposed) {
        real.dispose();
        return;
      }
      scene.remove(traveller.group);
      traveller.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
      });
      traveller = real;
      scene.add(real.group);
      if (lastPlace) place(...lastPlace);
    })
    .catch(() => undefined);
  const drops = rain(700, rnd);
  scene.add(drops.lines);
  const rings = water.uniforms.rings!.value as THREE.Vector4[];
  const ringRnd = random(7);
  let ringCycle = -1;

  const show = (kind: EnvKind, vehicle: LegKind | null) => {
    for (const [k, env] of Object.entries(envs)) env.visible = k === kind;
    for (const [k, v] of Object.entries(vehicles)) v.group.visible = k === vehicle;
    const stage = STAGE[kind];
    scene.fog = stage.fog;
    dome.set(stage.sky[0], stage.sky[1]);
  };

  function place(stage: Stage, personX: number, board: number, alpha: number, stride: number, facing: number) {
    lastPlace = [stage, personX, board, alpha, stride, facing];
    traveller.group.position.set(personX, stage.floor, stage.walkZ + (stage.doorZ - stage.walkZ) * board);
    traveller.group.rotation.y = facing;
    traveller.walk(stride);
    traveller.fade(alpha);
  }

  const look = (stage: Stage, u: number, aim: number) => {
    // A slow dolly in and a drift across, as a camera on a track would move; never a jolt.
    const d = stage.distance - 1.6 * u;
    camera.position.set(-1.6 + 2.6 * u, stage.floor + 2.6, -d);
    camera.lookAt(aim, stage.floor + 1.2, 0);
  };

  const { composer, bloom } = bloomComposer(renderer, scene, camera);
  let size = { width: 1, height: 1 };
  let useBloom = true;
  const quality = new AdaptiveQuality((ratio, withBloom) => {
    renderer.setPixelRatio(Math.min(ratio, window.devicePixelRatio || 1));
    renderer.setSize(size.width, size.height, false);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(size.width, size.height);
    // The bloom at half the screen's resolution: it is a soft glow, and half costs a quarter.
    bloom.resolution.set(size.width / 2, size.height / 2);
    useBloom = withBloom;
  });

  let lastKind: EnvKind | null = null;
  const render = (t: number, opacity: number) => {
    quality.tick(performance.now());
    const f = journeyAt(t);
    if ((f.phase !== 'leg' && f.phase !== 'arrival') || opacity <= 0) {
      canvas.style.opacity = '0';
      return;
    }
    const seconds = t / 1000;
    water.uniforms.time!.value = seconds;
    if (f.phase === 'leg') {
      const kind = ENV_OF[f.kind];
      if (kind !== lastKind) {
        show(kind, f.kind);
        lastKind = kind;
      }
      const stage = STAGE[kind];
      const vehicle = vehicles[f.kind];
      const bob = f.kind === 'ferry' ? 0.05 * Math.sin(seconds * 1.6) : 0;
      vehicle.group.position.set(f.vehicleX, stage.vehicleY + bob, 0);
      vehicle.group.rotation.z = f.kind === 'ferry' ? 0.01 * Math.sin(seconds * 1.1) : 0;
      vehicle.roll(f.travel);
      if ('door' in vehicle) (vehicle as VehicleModel).door(f.door);
      // Facing +x while walking, turning to the door (+z) to board.
      place(stage, f.personX, f.board, f.personAlpha, f.stride, -(Math.PI / 2) * f.board);
      water.uniforms.rain!.value = 0;
      drops.fall(seconds, 0);
      look(stage, f.u, f.vehicleX * 0.25);
    } else {
      if (lastKind !== 'harbour') {
        show('harbour', 'ferry');
        lastKind = 'harbour';
      }
      const stage = STAGE.harbour;
      const vehicle = vehicles.ferry;
      const bob = 0.05 * Math.sin(seconds * 1.6);
      vehicle.group.position.set(f.vehicleX, stage.vehicleY + bob, 0);
      vehicle.group.rotation.z = 0.01 * Math.sin(seconds * 1.1);
      (vehicle as VehicleModel).door(Math.min(seg(f.u, 0.22, 0.08), 1 - seg(f.u, 0.78, 0.1)));
      const step = seg(f.u, 0.3, 0.3);
      // Out of the door facing the wharf (-z), then turning to walk along it (+x).
      place(stage, f.personX, 1 - step, f.personAlpha, f.stride, (Math.PI / 2) * (1 - step));
      water.uniforms.rain!.value = f.rain;
      drops.fall(seconds, f.rain);
      // New rings where drops land: each ring runs 1.6 s and is re-seeded every cycle.
      const cycle = Math.floor(seconds / 1.6);
      if (cycle !== ringCycle) {
        ringCycle = cycle;
        for (let i = 0; i < RINGS; i++) rings[i]!.set(-10 + ringRnd() * 20, -4 + ringRnd() * 12, cycle * 1.6 + (i / RINGS) * 1.6, 0);
      }
      const u = f.u * (ARRIVAL_MS / 2_600);
      look(stage, u, 0.5);
      camera.position.y += 0.6 * seg(f.u, 0.4, 0.6);
    }
    canvas.style.opacity = Math.min(1, opacity * f.wipe).toFixed(3);
    if (useBloom) composer.render();
    else renderer.render(scene, camera);
  };

  return {
    render,
    resize: (width, height) => {
      size = { width, height };
      quality.start();
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    },
    dispose: () => {
      disposed = true;
      composer.dispose();
      scene.environment?.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const material = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(material)) material.forEach((x) => x.dispose());
        else material?.dispose();
      });
      renderer.dispose();
      // The opening's GPU context is handed back, so the map can have one: iPhone Safari limits how many a page
      // may hold, and a held one can make the map fail to start. In development React mounts twice on the same
      // canvas, so there the context is kept for the second mount.
      if (!import.meta.env.DEV) renderer.forceContextLoss();
    },
  };
}
