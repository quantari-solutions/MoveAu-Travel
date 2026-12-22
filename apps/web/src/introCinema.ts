/**
 * The opening's two worlds, drawn live in WebGL with three.js: the Earth at
 * night closing on Australia, and Sydney Harbour at night with the Opera
 * House, the Harbour Bridge, the skyline and everything that moves through
 * it. Every shape, texture and light here is made in code by MoveAU: no
 * footage, photographs or bought models are used, so nothing needs a licence
 * and the whole film adds no download.
 *
 * It is a night scene on purpose: light on dark water and steel reads as
 * real with far less geometry than daylight would need, which keeps it
 * smooth on a phone.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { IntroFrame } from './introTimeline';

export interface Cinema {
  resize(width: number, height: number): void;
  /** Draws the frame. `look` is the viewer's tilt or drag, each axis −1 to 1. */
  render(t: number, frame: IntroFrame, look: { x: number; y: number }): void;
  /** Draws both worlds once, unseen, so the phone builds its shaders before the film's clock starts. */
  warm(harbourFrame: IntroFrame, firstFrame: IntroFrame): void;
  /** Waits until the graphics chip has really drawn everything sent so far. */
  settle(): void;
  /** Where the gold routes end on screen (0 to 1 each way), for the lines that run into the emblem. */
  anchors(): Array<[number, number]>;
  /** Steps the picture quality down once (a phone that is dropping frames). False when there is nothing left to drop. */
  lower(): boolean;
  dispose(): void;
}

const GOLD = new THREE.Color(1.0, 0.8, 0.46);

// ── The globe ────────────────────────────────────────────────────────────

/** A point on the unit globe, matching three's sphere mapping so the texture and the markers agree. */
export function onGlobe(lng: number, lat: number, radius = 1): THREE.Vector3 {
  const around = ((lng + 180) / 360) * Math.PI * 2;
  const down = ((90 - lat) * Math.PI) / 180;
  return new THREE.Vector3(-Math.cos(around) * Math.sin(down) * radius, Math.cos(down) * radius, Math.sin(around) * Math.sin(down) * radius);
}

/** Coastlines, roughly, as [lng, lat] rings: Australia with care, its neighbours enough to read as the right part of the world. */
const LAND: number[][][] = [
  [[113.2, -22], [114, -26], [115, -31.5], [115.1, -34.3], [118, -35], [123.5, -33.9], [126, -32.3], [129, -31.6], [131.5, -31.5], [134.5, -33], [135.9, -34.9], [137.5, -33], [138, -35.6], [139.7, -37.2], [141, -38.1], [143.5, -38.8], [146.3, -39.1], [148, -37.9], [150, -37.3], [150.8, -35], [151.3, -33.6], [152.5, -32], [153.2, -30], [153.6, -28.2], [153.1, -26], [152.8, -25.2], [151, -23.5], [149.5, -22.3], [148.5, -20.2], [146.5, -19], [146, -17.5], [145.4, -15], [144, -14.3], [143.5, -12.5], [142.5, -10.7], [141.8, -12.8], [141.5, -15.5], [140.8, -17.5], [139.2, -17.4], [137.8, -16], [136, -15.2], [135.5, -14.7], [136.8, -12.3], [135.5, -12], [133, -11.5], [131, -12.2], [130.2, -13], [129.5, -14.9], [128.2, -14.8], [127, -13.9], [125.5, -14.5], [124.5, -16.3], [123, -17], [122.2, -18.2], [121, -19.5], [119, -20], [116.8, -20.6], [115, -21.5]],
  [[144.7, -40.7], [146.5, -41.1], [148.3, -40.9], [148.2, -42.2], [147.5, -43.3], [146, -43.5], [145.3, -42.3]],
  [[172.7, -34.5], [175, -36.5], [176.5, -37.6], [178.3, -37.7], [177, -39.5], [175.3, -41.4], [174.8, -39.5], [173.8, -39.2]],
  [[172.7, -40.6], [174.2, -41.7], [172.8, -43.5], [170.8, -45.9], [168.5, -46.6], [166.5, -45.8], [168.5, -44], [171, -42.2]],
  [[131, -0.8], [134, -0.8], [137.8, -1.7], [141, -2.6], [145, -4.2], [147.5, -6], [150.5, -10.3], [147, -9.5], [144, -7.8], [141, -9.1], [138.5, -8.3], [137.5, -5], [133, -4]],
  [[109, 1.5], [111, -1.5], [114.5, -4], [116.5, -3.5], [118, 1], [117.5, 4.5], [119, 5.3], [116.8, 7], [113, 3.5], [111, 2]],
  [[95.3, 5.6], [98, 3.8], [101, 1.5], [104, -1.5], [106, -5.8], [104.5, -5.9], [101, -3.2], [98.5, 0.5], [96.5, 3]],
  [[105.2, -6.8], [108.5, -6.6], [111, -6.4], [114.5, -7.6], [114.4, -8.7], [110, -8.2], [106.5, -7.4]],
  [[119.5, 0.8], [121, 1.2], [124.8, 1.5], [122, -0.9], [123.3, -1], [122.5, -3.5], [122.8, -5.2], [120.4, -5.6], [120, -2.8], [119.3, -1]],
  [[68, 24], [72, 20], [73.5, 16], [76.5, 8.5], [80, 12], [80.3, 15.5], [85, 19.5], [88, 21.8], [91.5, 22.5], [94.3, 18], [94.5, 16], [97.5, 16.5], [98.5, 10], [100.5, 6.5], [103.5, 1.5], [104.2, 2], [103, 5.5], [100, 13.5], [102.5, 12], [105, 9], [109, 11.5], [108.5, 15.5], [106, 19], [108, 21.5], [113.5, 22.5], [118, 24.5], [121.5, 29], [121.8, 31], [119, 35], [122.5, 37], [121.5, 40], [125, 40], [129, 35.2], [129.5, 37], [128, 40], [131, 43], [140, 48], [140, 60], [68, 60]],
  [[130, 31.5], [131.5, 34], [135, 34], [137, 34.7], [140, 35.5], [141.5, 39], [141.5, 41], [140, 41], [139.5, 38], [136, 36.5], [132.5, 35.2], [130, 33]],
  [[120.5, 18.3], [122.2, 18.4], [122, 14], [124, 12.5], [126.5, 7], [125.5, 6], [123, 8], [122, 10.5], [120.5, 14]],
  [[0, -72], [360, -72], [360, -90], [0, -90]].map(([lng, lat]) => [lng! - 180, lat!]),
];

/** Australia's cities, [lng, lat, size]: the gold lines run between them. */
export const CITIES: Array<[string, number, number, number]> = [
  ['Sydney', 151.21, -33.87, 1],
  ['Melbourne', 144.96, -37.81, 1],
  ['Brisbane', 153.03, -27.47, 0.9],
  ['Perth', 115.86, -31.95, 0.9],
  ['Adelaide', 138.6, -34.93, 0.8],
  ['Canberra', 149.13, -35.28, 0.5],
  ['Hobart', 147.33, -42.88, 0.5],
  ['Darwin', 130.84, -12.46, 0.5],
  ['Cairns', 145.77, -16.92, 0.45],
  ['Gold Coast', 153.43, -28.0, 0.5],
  ['Newcastle', 151.78, -32.93, 0.45],
  ['Townsville', 146.82, -19.26, 0.4],
  ['Alice Springs', 133.88, -23.7, 0.3],
];
const LINKS: Array<[number, number]> = [[0, 1], [0, 2], [0, 5], [1, 4], [4, 3], [1, 6], [2, 8], [4, 7], [0, 4], [3, 7], [2, 11], [4, 12]];
/** Other lights in view, so Australia is not the only lit land: [lng, lat, size]. */
const NEIGHBOURS: Array<[number, number, number]> = [[174.76, -36.85, 0.6], [174.78, -41.29, 0.4], [172.64, -43.53, 0.4], [106.85, -6.2, 1], [112.75, -7.25, 0.6], [103.82, 1.35, 0.8], [101.69, 3.14, 0.7], [100.5, 13.75, 0.9], [106.7, 10.8, 0.8], [121, 14.6, 0.9], [114.17, 22.3, 1], [121.5, 31.2, 1], [139.7, 35.7, 1.2], [135.5, 34.7, 0.9], [126.98, 37.57, 1], [116.4, 39.9, 1], [147.15, -9.47, 0.3], [77.2, 28.6, 0.9], [72.9, 19.1, 0.9], [88.4, 22.6, 0.8], [80.3, 13.1, 0.6]];

function globeTexture(): THREE.CanvasTexture {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  const x = (lng: number) => ((lng + 180) / 360) * width;
  const y = (lat: number) => ((90 - lat) / 180) * height;
  // Land in the red channel, softened a little so coasts are not knife-edged.
  ctx.filter = 'blur(0.6px)';
  ctx.fillStyle = '#f00';
  for (const ring of LAND) {
    ctx.beginPath();
    ring.forEach(([lng, lat], index) => (index ? ctx.lineTo(x(lng!), y(lat!)) : ctx.moveTo(x(lng!), y(lat!))));
    ctx.closePath();
    ctx.fill();
  }
  ctx.filter = 'none';
  // City lights in the green channel.
  ctx.globalCompositeOperation = 'lighter';
  const light = (lng: number, lat: number, size: number, strength: number) => {
    const radius = 2.2 + size * 3.4;
    const glow = ctx.createRadialGradient(x(lng), y(lat), 0, x(lng), y(lat), radius);
    glow.addColorStop(0, `rgba(0,${Math.round(255 * strength)},0,1)`);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x(lng) - radius, y(lat) - radius, radius * 2, radius * 2);
  };
  for (const [, lng, lat, size] of CITIES) light(lng, lat, size, 1);
  for (const [lng, lat, size] of NEIGHBOURS) light(lng, lat, size, 0.7);
  // The lit east coast between the cities.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 70; i += 1) light(150.5 + random() * 3 - (i % 5) * 1.4, -37.5 + random() * 12, 0.05 + random() * 0.15, 0.5);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const NOISE = /* glsl */ `
  float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 11.0; a *= 0.5; } return v; }
`;

function buildEarth(disposables: Array<{ dispose(): void }>) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000004);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 200);
  const globe = new THREE.Group();
  // Turn the globe so Australia faces the camera with north up.
  const centre = onGlobe(134, -27);
  const east = new THREE.Vector3(0, 1, 0).cross(centre).normalize();
  const north = centre.clone().cross(east).normalize();
  globe.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, north, centre).transpose());
  scene.add(globe);

  const map = globeTexture();
  const sun = new THREE.Vector3(-0.93, 0.22, -0.28).normalize();
  const surface = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: map }, uTime: { value: 0 }, uSun: { value: sun }, uReveal: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vNormalW; varying vec3 vPosW; varying vec3 vPosO;
      void main() { vUv = uv; vPosO = position; vNormalW = normalize(mat3(modelMatrix) * normal); vec4 world = modelMatrix * vec4(position, 1.0); vPosW = world.xyz; gl_Position = projectionMatrix * viewMatrix * world; }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform float uTime; uniform vec3 uSun; uniform float uReveal;
      varying vec2 vUv; varying vec3 vNormalW; varying vec3 vPosW; varying vec3 vPosO;
      ${NOISE}
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float land = smoothstep(0.35, 0.6, tex.r);
        vec3 n = normalize(vNormalW);
        vec3 view = normalize(cameraPosition - vPosW);
        float day = smoothstep(-0.25, 0.55, dot(n, uSun));
        float relief = fbm(vPosO * 9.0);
        vec3 ocean = mix(vec3(0.006, 0.013, 0.032), vec3(0.016, 0.075, 0.19), day);
        vec3 ground = mix(vec3(0.040, 0.044, 0.056) * (0.7 + 0.6 * relief), vec3(0.20, 0.15, 0.09) * (0.65 + 0.7 * relief), day);
        vec3 colour = mix(ocean, ground, land);
        // The sun glancing off the sea.
        float glint = pow(max(dot(reflect(-uSun, n), view), 0.0), 40.0) * (1.0 - land) * day;
        colour += vec3(0.9, 0.75, 0.55) * glint * 0.5;
        // Cities, on the night side.
        float lights = tex.g * (1.0 - day * 0.9) * uReveal;
        colour += vec3(1.0, 0.74, 0.36) * lights * 1.7;
        // Cloud drifting over everything.
        float cloud = smoothstep(0.52, 0.78, fbm(vPosO * 3.2 + vec3(uTime * 0.012, 0.0, uTime * 0.008)));
        colour = mix(colour, vec3(0.75, 0.8, 0.9) * (0.05 + 0.6 * day), cloud * 0.55);
        // The thin blue line of air at the edge.
        float rim = pow(1.0 - max(dot(n, view), 0.0), 2.6);
        colour += vec3(0.12, 0.30, 0.8) * rim * (0.16 + 0.8 * day);
        gl_FragColor = vec4(colour, 1.0);
      }
    `,
  });
  const sphere = new THREE.SphereGeometry(1, 96, 64);
  globe.add(new THREE.Mesh(sphere, surface));
  const air = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    uniforms: { uSun: { value: sun } },
    vertexShader: /* glsl */ `varying vec3 vNormalW; varying vec3 vPosW; void main() { vNormalW = normalize(mat3(modelMatrix) * normal); vec4 world = modelMatrix * vec4(position, 1.0); vPosW = world.xyz; gl_Position = projectionMatrix * viewMatrix * world; }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun; varying vec3 vNormalW; varying vec3 vPosW;
      void main() {
        vec3 view = normalize(cameraPosition - vPosW);
        float edge = pow(max(dot(-normalize(vNormalW), view), 0.0), 3.2);
        float lit = 0.35 + 0.65 * smoothstep(-0.4, 0.6, dot(-normalize(vNormalW), uSun));
        gl_FragColor = vec4(vec3(0.16, 0.38, 1.0) * edge * lit * 0.45, 1.0);
      }
    `,
  });
  const shell = new THREE.SphereGeometry(1.045, 64, 48);
  const halo = new THREE.Mesh(shell, air);
  halo.quaternion.copy(globe.quaternion).invert();
  globe.add(halo);

  // Gold lines between the cities, each lifting off the surface like a flight path.
  const arcMaterial = new THREE.MeshBasicMaterial({ color: GOLD.clone().multiplyScalar(0.95), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const arcs: THREE.TubeGeometry[] = [];
  for (const [from, to] of LINKS) {
    const a = onGlobe(CITIES[from]![1], CITIES[from]![2]);
    const b = onGlobe(CITIES[to]![1], CITIES[to]![2]);
    const angle = a.angleTo(b);
    const points = Array.from({ length: 25 }, (_, index) => {
      const s = index / 24;
      return a.clone().lerp(b, s).normalize().multiplyScalar(1.004 + Math.sin(Math.PI * s) * angle * 0.16);
    });
    const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 48, 0.0013, 5, false);
    arcs.push(tube);
    globe.add(new THREE.Mesh(tube, arcMaterial));
  }
  const dot = softDot();
  const nodeGeometry = new THREE.BufferGeometry();
  nodeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(CITIES.flatMap(([, lng, lat]) => onGlobe(lng, lat, 1.006).toArray()), 3));
  const nodes = new THREE.PointsMaterial({ map: dot, color: GOLD.clone().multiplyScalar(1.3), size: 0.03, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 });
  globe.add(new THREE.Points(nodeGeometry, nodes));

  const stars = starField(900, 60);
  scene.add(stars.points);
  disposables.push(map, surface, sphere, air, shell, arcMaterial, ...arcs, dot, nodeGeometry, nodes, stars.geometry, stars.material);

  const sydney = onGlobe(151.21, -33.87).applyQuaternion(globe.quaternion);
  const from = new THREE.Vector3(0.9, 0.55, 4.4);
  const target = new THREE.Vector3();
  const update = (t: number, frame: IntroFrame, look: { x: number; y: number }, portrait: boolean) => {
    surface.uniforms.uTime!.value = t / 1000;
    surface.uniforms.uReveal!.value = Math.min(1, t / 900);
    for (const tube of arcs) tube.setDrawRange(0, Math.floor((tube.index!.count / 3) * frame.arcs) * 3);
    nodes.opacity = frame.arcs;
    nodes.size = 0.03 + 0.006 * Math.sin(t / 260);
    // Close in on Australia, drifting toward Sydney at the end.
    const close = sydney.clone().multiplyScalar(portrait ? 2.05 : 1.7);
    const far = from.clone().multiplyScalar(portrait ? 1.35 : 1);
    camera.position.copy(far).lerp(close, frame.earth);
    camera.position.x += look.x * 0.1 * (1.2 - frame.earth);
    camera.position.y += look.y * 0.07 * (1.2 - frame.earth);
    target.copy(sydney).multiplyScalar(0.8 * frame.earth * frame.earth);
    camera.lookAt(target);
    globe.rotation.z += 0;
    stars.points.rotation.y = t / 90_000;
  };
  return { scene, camera, update };
}

// ── Shared pieces ────────────────────────────────────────────────────────

function put<T extends THREE.Object3D>(object: T, x: number, y: number, z: number): T {
  object.position.set(x, y, z);
  return object;
}

function softDot(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  glow.addColorStop(0, 'rgba(255,255,255,1)');
  glow.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function starField(count: number, radius: number) {
  let seed = 99;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const positions: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const v = new THREE.Vector3(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1).normalize().multiplyScalar(radius);
    positions.push(v.x, v.y, v.z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({ color: 0xbfd0ff, size: 0.14, sizeAttenuation: true, transparent: true, opacity: 0.7, depthWrite: false });
  return { points: new THREE.Points(geometry, material), geometry, material };
}

// ── Sydney Harbour ───────────────────────────────────────────────────────

/** Office windows at night: most dark, some warm, a few cool. */
function windowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 64, 256);
  let seed = 4242;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let row = 0; row < 64; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      const lit = random();
      if (lit < 0.62) continue;
      const warm = random() < 0.72;
      const level = 0.2 + random() * 0.6;
      ctx.fillStyle = warm ? `rgba(255,${Math.round(196 + random() * 30)},${Math.round(120 + random() * 40)},${level})` : `rgba(170,205,255,${level * 0.8})`;
      ctx.fillRect(column * 8 + 2, row * 4 + 1, 5, 2);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

/** Where things run through the harbour. x is east, z is south (toward the city), y is up. */
const WAY = {
  road: [[-3.1, 0.6, -7], [-3.1, 0.6, 3.9], [-2.3, 0.22, 4.75], [2, 0.2, 4.6], [7.5, 0.2, 5.3]],
  rail: [[-2.72, 0.62, -7], [-2.72, 0.62, 3.7], [-1.7, 0.26, 5.4], [-1.25, 0.24, 9.5]],
  ferryEast: [[0.1, 0.07, 3.75], [1.6, 0.07, 0.6], [5, 0.07, -2], [11, 0.07, -4.2]],
  ferryWest: [[-0.5, 0.07, 3.75], [-1.3, 0.07, 0.2], [-6, 0.07, -2.4], [-12, 0.07, -3]],
  walk: [[-1.5, 0.17, 4.15], [0.2, 0.17, 4.1], [1.15, 0.17, 3.7], [1.5, 0.17, 2.75]],
  north: [[-3.1, 0.6, -7], [-5, 0.22, -8.2], [-9.5, 0.2, -7.2]],
} satisfies Record<string, number[][]>;
const curve = (points: number[][]) => new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)), false, 'catmullrom', 0.25);

function buildHarbour(disposables: Array<{ dispose(): void }>) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x03050b);
  scene.fog = new THREE.FogExp2(0x05070f, 0.03);
  const camera = new THREE.PerspectiveCamera(44, 1, 0.1, 220);
  scene.add(new THREE.HemisphereLight(0x3d5288, 0x07080d, 1.15));
  const moon = new THREE.DirectionalLight(0x9fb4ff, 0.55);
  moon.position.set(-6, 9, -8);
  scene.add(moon);
  const keep = <T extends { dispose(): void }>(item: T): T => {
    disposables.push(item);
    return item;
  };
  let seed = 20261222;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  // The sky: a last line of gold and teal behind the city.
  const sky = keep(new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        float up = clamp(vDir.y, 0.0, 1.0);
        float south = smoothstep(-0.2, 1.0, vDir.z);
        vec3 colour = mix(vec3(0.02, 0.035, 0.08), vec3(0.004, 0.006, 0.016), smoothstep(0.0, 0.5, up));
        colour += vec3(0.42, 0.24, 0.08) * pow(1.0 - up, 9.0) * south * 0.9;
        colour += vec3(0.02, 0.10, 0.12) * pow(1.0 - up, 4.0) * south * 0.5;
        gl_FragColor = vec4(colour, 1.0);
      }
    `,
  }));
  const dome = keep(new THREE.SphereGeometry(120, 32, 16));
  scene.add(new THREE.Mesh(dome, sky));
  const stars = starField(500, 110);
  stars.material.fog = false;
  keep(stars.geometry);
  keep(stars.material);
  scene.add(stars.points);

  // Water: dark, moving, with the city's light lying on it in long streaks.
  const water = keep(new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uGold: { value: 0 } },
    vertexShader: /* glsl */ `varying vec3 vPos; void main() { vec4 world = modelMatrix * vec4(position, 1.0); vPos = world.xyz; gl_Position = projectionMatrix * viewMatrix * world; }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uGold; varying vec3 vPos;
      ${NOISE}
      void main() {
        vec2 p = vPos.xz;
        float ripple = fbm(vec3(p.x * 2.2, p.y * 5.0 + uTime * 0.35, uTime * 0.25));
        float fine = noise(vec3(p * 14.0, uTime * 0.9));
        vec3 view = normalize(cameraPosition - vPos);
        float graze = pow(1.0 - max(view.y, 0.0), 3.0);
        vec3 colour = mix(vec3(0.004, 0.012, 0.028), vec3(0.03, 0.06, 0.12), graze * (0.5 + 0.5 * ripple));
        // The city's lights on the water, pulled into streaks toward the viewer.
        float shore = pow(smoothstep(-1.5, 4.2, p.y), 2.0) * smoothstep(13.0, 5.0, abs(p.x));
        float streak = pow(noise(vec3(p.x * 5.5, p.y * 0.35, 3.0)), 2.2) * (0.55 + 0.9 * ripple) * (0.6 + 0.4 * fine);
        colour += vec3(1.0, 0.72, 0.36) * streak * shore * 0.42;
        colour += vec3(0.5, 0.75, 1.0) * pow(noise(vec3(p.x * 4.0 + 9.0, p.y * 0.3, 7.0)), 3.0) * shore * 0.18;
        // The bridge and the sails, mirrored as soft patches.
        float bridge = exp(-pow((p.x + 3.0) * 1.1, 2.0)) * smoothstep(-5.0, -1.0, p.y) * smoothstep(3.2, 0.5, p.y);
        colour += vec3(1.0, 0.8, 0.5) * bridge * (0.10 + 0.25 * fine * ripple);
        float sails = exp(-pow((p.x - 1.6) * 1.1, 2.0) - pow((p.y - 0.3) * 0.7, 2.0));
        colour += vec3(1.0, 0.92, 0.78) * sails * (0.08 + 0.22 * ripple);
        // Moonlight sparkle.
        colour += vec3(0.6, 0.7, 1.0) * pow(fine, 9.0) * graze * 0.5;
        colour += vec3(1.0, 0.8, 0.46) * uGold * streak * shore * 0.12;
        float haze = 1.0 - exp(-0.0011 * dot(vPos - cameraPosition, vPos - cameraPosition));
        gl_FragColor = vec4(mix(colour, vec3(0.02, 0.03, 0.06), clamp(haze, 0.0, 1.0)), 1.0);
      }
    `,
  }));
  const sea = keep(new THREE.PlaneGeometry(240, 240));
  const seaMesh = new THREE.Mesh(sea, water);
  seaMesh.rotation.x = -Math.PI / 2;
  scene.add(seaMesh);

  // The shores.
  const earth = keep(new THREE.MeshStandardMaterial({ color: 0x0a0c12, roughness: 0.95 }));
  const park = keep(new THREE.MeshStandardMaterial({ color: 0x07110c, roughness: 1 }));
  const block = keep(new THREE.BoxGeometry(1, 1, 1));
  const slab = (x0: number, x1: number, z0: number, z1: number, height: number, material: THREE.Material) => {
    const mesh = new THREE.Mesh(block, material);
    mesh.scale.set(x1 - x0, height, z1 - z0);
    mesh.position.set((x0 + x1) / 2, height / 2, (z0 + z1) / 2);
    scene.add(mesh);
  };
  slab(-130, 130, 4.25, 150, 0.14, earth);
  slab(-4.3, -1.7, 2.9, 4.3, 0.14, earth);
  slab(1.0, 2.05, 1.55, 4.3, 0.12, earth);
  slab(2.05, 9, 3.2, 4.3, 0.13, park);
  slab(-130, 1.2, -150, -5.2, 0.14, earth);
  slab(-3.9, -2.1, -5.7, -5.2, 0.14, earth);

  // The skyline.
  const glass = keep(new THREE.MeshStandardMaterial({ color: 0x0c1018, roughness: 0.35, metalness: 0.6, emissive: 0xffffff, emissiveMap: keep(windowTexture()), emissiveIntensity: 1.35 }));
  const towers: Array<[number, number, number, number, number]> = [];
  for (let i = 0; i < 150; i += 1) {
    const x = -8.5 + random() * 17;
    const z = 4.7 + random() * 7.5;
    const core = Math.exp(-((x - 0.6) ** 2) / 9 - ((z - 7.2) ** 2) / 7);
    const height = 0.35 + random() * 0.9 + core * (1.3 + random() * 2.4);
    towers.push([x, z, 0.3 + random() * 0.42, 0.3 + random() * 0.42, height]);
  }
  for (let i = 0; i < 34; i += 1) {
    const x = -9 + random() * 9;
    const z = -6 - random() * 5;
    const core = Math.exp(-((x + 4.5) ** 2) / 5 - ((z + 7.5) ** 2) / 4);
    towers.push([x, z, 0.3 + random() * 0.35, 0.3 + random() * 0.35, 0.3 + random() * 0.6 + core * (0.9 + random() * 1.3)]);
  }
  const city = new THREE.InstancedMesh(block, glass, towers.length);
  const place = new THREE.Object3D();
  towers.forEach(([x, z, w, d, h], index) => {
    place.position.set(x, 0.14 + h / 2, z);
    place.scale.set(w, h, d);
    place.rotation.y = (random() - 0.5) * 0.25;
    place.updateMatrix();
    city.setMatrixAt(index, place.matrix);
  });
  scene.add(city);
  const suburbs: number[] = [];
  for (let i = 0; i < 1400; i += 1) {
    const south = i % 4 !== 0;
    const x = south ? -60 + random() * 120 : -60 + random() * 60;
    const z = south ? 12.5 + random() ** 1.6 * 110 : -11.5 - random() ** 1.6 * 90;
    suburbs.push(x, 0.2, z);
  }
  const suburbPoints = keep(new THREE.BufferGeometry());
  suburbPoints.setAttribute('position', new THREE.Float32BufferAttribute(suburbs, 3));
  scene.add(new THREE.Points(suburbPoints, keep(new THREE.PointsMaterial({ map: keep(softDot()), color: new THREE.Color(1.0, 0.72, 0.4), size: 0.34, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }))));
  // Sydney Tower: a thin shaft, a gold turret, a spire.
  const gold = keep(new THREE.MeshStandardMaterial({ color: 0x3a2a10, emissive: GOLD, emissiveIntensity: 1.6, roughness: 0.4, metalness: 0.8 }));
  const steel = keep(new THREE.MeshStandardMaterial({ color: 0x1c2028, roughness: 0.45, metalness: 0.85 }));
  const shaft = keep(new THREE.CylinderGeometry(0.035, 0.05, 3.5, 8));
  const turret = keep(new THREE.CylinderGeometry(0.17, 0.12, 0.24, 16));
  const spire = keep(new THREE.CylinderGeometry(0.008, 0.02, 0.7, 6));
  const tower = new THREE.Group();
  tower.add(put(new THREE.Mesh(shaft, steel), 0, 1.75, 0));
  tower.add(put(new THREE.Mesh(turret, gold), 0, 3.55, 0));
  tower.add(put(new THREE.Mesh(spire, steel), 0, 4.0, 0));
  tower.position.set(0.5, 0.14, 7.4);
  scene.add(tower);

  // The Opera House: shells of a sphere, as the real ones are cut, floodlit from below.
  const tile = keep(new THREE.MeshStandardMaterial({ color: 0xfbf6ea, roughness: 0.3, metalness: 0.05, emissive: 0x9a8f7c, emissiveIntensity: 0.62, side: THREE.DoubleSide }));
  const stone = keep(new THREE.MeshStandardMaterial({ color: 0x2b2622, roughness: 0.8, emissive: 0x2a1c0c, emissiveIntensity: 0.35 }));
  const opera = new THREE.Group();
  const podium = new THREE.Mesh(block, stone);
  podium.scale.set(0.95, 0.09, 1.5);
  podium.position.set(0, 0.045, 0);
  opera.add(podium);
  const sail = (radius: number, x: number, z: number, lean: number, facing: number) => {
    const shell = keep(new THREE.SphereGeometry(radius, 22, 14, -0.62, 1.24, 0, Math.PI / 2));
    const mesh = new THREE.Mesh(shell, tile);
    mesh.rotation.set(lean, 0, 0);
    const holder = new THREE.Group();
    holder.add(mesh);
    holder.rotation.y = facing;
    holder.position.set(x, 0.09 - radius * 0.18, z);
    opera.add(holder);
  };
  // Two halls side by side, each a run of shells stepping down toward the water (north), with one turned back.
  for (const side of [-0.22, 0.22]) {
    const scale = side < 0 ? 1 : 0.86;
    sail(0.62 * scale, side, -0.1, -1.0, Math.PI);
    sail(0.48 * scale, side, -0.42, -1.0, Math.PI);
    sail(0.34 * scale, side, -0.66, -1.0, Math.PI);
    sail(0.42 * scale, side, 0.22, -1.0, 0);
  }
  sail(0.22, 0.02, 0.62, -1.0, 0);
  opera.position.set(1.52, 0.12, 2.1);
  opera.rotation.y = 0.2;
  opera.scale.setScalar(1.7);
  scene.add(opera);
  const floodlight = new THREE.PointLight(0xffd9a0, 7, 6, 1.6);
  floodlight.position.set(1.9, 0.7, 0.4);
  scene.add(floodlight);

  // The Harbour Bridge: a steel arch between sandstone pylons, the deck hung beneath it.
  const bridge = new THREE.Group();
  const SOUTH = 2.9;
  const NORTH = -5.2;
  const along = (s: number) => NORTH + (SOUTH - NORTH) * s;
  const lower = (s: number) => 0.3 + 1.45 * 4 * s * (1 - s);
  const upper = (s: number) => 0.74 + 1.3 * 4 * s * (1 - s);
  const DECK = 0.56;
  const chord = (height: (s: number) => number, x: number) => new THREE.CatmullRomCurve3(Array.from({ length: 25 }, (_, i) => new THREE.Vector3(x, height(i / 24), along(i / 24))));
  const lit: number[] = [];
  const struts: number[] = [];
  for (const x of [-3.3, -2.7]) {
    for (const height of [lower, upper]) {
      const tube = keep(new THREE.TubeGeometry(chord(height, x), 48, 0.03, 6, false));
      bridge.add(new THREE.Mesh(tube, steel));
    }
    for (let i = 0; i <= 28; i += 1) {
      const s = i / 28;
      const next = Math.min(1, (i + 1) / 28);
      // The lattice between the chords, and the hangers down to the deck.
      struts.push(x, lower(s), along(s), x, upper(s), along(s));
      if (i < 28) struts.push(x, upper(s), along(s), x, lower(next), along(next));
      if (lower(s) > DECK + 0.05) struts.push(x, lower(s), along(s), x, DECK, along(s));
      lit.push(x, upper(s) + 0.035, along(s));
    }
  }
  for (let i = 0; i <= 14; i += 1) {
    const s = i / 14;
    struts.push(-3.3, upper(s), along(s), -2.7, upper(s), along(s));
  }
  const lattice = keep(new THREE.BufferGeometry());
  lattice.setAttribute('position', new THREE.Float32BufferAttribute(struts, 3));
  bridge.add(new THREE.LineSegments(lattice, keep(new THREE.LineBasicMaterial({ color: 0x4a515e, transparent: true, opacity: 0.85 }))));
  const deck = new THREE.Mesh(block, steel);
  deck.scale.set(0.72, 0.05, 12.6);
  deck.position.set(-3, DECK - 0.03, -1.4);
  bridge.add(deck);
  const sandstone = keep(new THREE.MeshStandardMaterial({ color: 0x6a5840, roughness: 0.85, emissive: 0x3a2812, emissiveIntensity: 0.55 }));
  for (const z of [NORTH - 0.12, SOUTH + 0.12]) {
    for (const x of [-3.42, -2.58]) {
      const pylon = new THREE.Mesh(block, sandstone);
      pylon.scale.set(0.3, 1.25, 0.34);
      pylon.position.set(x, 0.625, z);
      bridge.add(pylon);
    }
  }
  for (const z of [-7.4, -6.3, 3.6, 4.2]) {
    const pier = new THREE.Mesh(block, sandstone);
    pier.scale.set(0.6, DECK - 0.06, 0.16);
    pier.position.set(-3, (DECK - 0.06) / 2, z);
    bridge.add(pier);
  }
  scene.add(bridge);
  const dot = keep(softDot());
  const archLights = keep(new THREE.BufferGeometry());
  archLights.setAttribute('position', new THREE.Float32BufferAttribute(lit, 3));
  scene.add(new THREE.Points(archLights, keep(new THREE.PointsMaterial({ map: dot, color: new THREE.Color(1.6, 1.25, 0.75), size: 0.1, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }))));

  // Everything that moves: headlights and tail lights, two trains, a tram, ferries, people on the foreshore, chargers.
  const ways = Object.fromEntries(Object.entries(WAY).map(([name, points]) => [name, curve(points)])) as Record<keyof typeof WAY, THREE.CatmullRomCurve3>;
  interface Mover { way: THREE.CatmullRomCurve3; at: number; speed: number; colour: [number, number, number]; offset: number }
  const movers: Mover[] = [];
  const WHITE: [number, number, number] = [1.6, 1.45, 1.15];
  const RED: [number, number, number] = [1.5, 0.16, 0.1];
  for (let i = 0; i < 22; i += 1) movers.push({ way: ways.road, at: random(), speed: 0.045 + random() * 0.012, colour: WHITE, offset: 0.07 });
  for (let i = 0; i < 22; i += 1) movers.push({ way: ways.road, at: random(), speed: -(0.045 + random() * 0.012), colour: RED, offset: -0.07 });
  for (let i = 0; i < 10; i += 1) movers.push({ way: ways.north, at: random(), speed: (i % 2 ? -1 : 1) * (0.07 + random() * 0.02), colour: i % 2 ? RED : WHITE, offset: i % 2 ? -0.05 : 0.05 });
  for (let i = 0; i < 14; i += 1) movers.push({ way: ways.walk, at: random(), speed: (i % 2 ? -1 : 1) * (0.012 + random() * 0.012), colour: [0.5, 0.46, 0.4], offset: (random() - 0.5) * 0.08 });
  const chargers: Array<[number, number, number]> = [[-0.9, 0.2, 4.5], [3.2, 0.2, 4.5], [-3.9, 0.2, 4.6], [-5.2, 0.2, -5.6]];
  const moving = keep(new THREE.BufferGeometry());
  const count = movers.length + chargers.length;
  moving.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
  moving.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
  scene.add(new THREE.Points(moving, keep(new THREE.PointsMaterial({ map: dot, vertexColors: true, size: 0.13, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }))));

  const carriage = keep(new THREE.BoxGeometry(0.075, 0.07, 0.3));
  const trainLight = keep(new THREE.MeshStandardMaterial({ color: 0x20242c, emissive: new THREE.Color(1.0, 0.82, 0.5), emissiveIntensity: 1.5, roughness: 0.4, metalness: 0.7 }));
  const metroLight = keep(new THREE.MeshStandardMaterial({ color: 0x20242c, emissive: new THREE.Color(0.45, 0.95, 0.9), emissiveIntensity: 1.4, roughness: 0.4, metalness: 0.7 }));
  const trains = [
    { mesh: new THREE.InstancedMesh(carriage, trainLight, 8), start: 0.06, speed: 0.085, cars: 8 },
    { mesh: new THREE.InstancedMesh(carriage, metroLight, 6), start: 0.92, speed: -0.075, cars: 6 },
  ];
  for (const train of trains) scene.add(train.mesh);
  const tram = new THREE.InstancedMesh(carriage, keep(new THREE.MeshStandardMaterial({ color: 0x2a1414, emissive: new THREE.Color(1.0, 0.5, 0.42), emissiveIntensity: 1.3 })), 5);
  scene.add(tram);
  const tramWay = curve([[-2.6, 0.19, 4.5], [1.5, 0.19, 4.42], [6, 0.19, 4.9]]);

  const hull = keep(new THREE.BoxGeometry(0.11, 0.05, 0.34));
  const cabin = keep(new THREE.BoxGeometry(0.085, 0.05, 0.22));
  const hullPaint = keep(new THREE.MeshStandardMaterial({ color: 0x0e3a2a, roughness: 0.5 }));
  const cabinLight = keep(new THREE.MeshStandardMaterial({ color: 0x3a3424, emissive: new THREE.Color(1.0, 0.85, 0.6), emissiveIntensity: 1.5 }));
  const wakeShape = keep(new THREE.PlaneGeometry(0.12, 0.9));
  const wakeFoam = keep(new THREE.MeshBasicMaterial({ color: 0x9fb8d8, transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false }));
  const ferries = ([[ways.ferryEast, 0.1, 0.06], [ways.ferryWest, 0.42, 0.05], [ways.ferryEast, 0.78, -0.055]] as Array<[THREE.CatmullRomCurve3, number, number]>).map(([way, start, speed]) => {
    const boat = new THREE.Group();
    boat.add(new THREE.Mesh(hull, hullPaint));
    boat.add(put(new THREE.Mesh(cabin, cabinLight), 0, 0.05, 0));
    const wake = new THREE.Mesh(wakeShape, wakeFoam);
    wake.rotation.x = -Math.PI / 2;
    wake.position.set(0, -0.045, -0.6);
    boat.add(wake);
    scene.add(boat);
    return { boat, way, start, speed };
  });

  // The gold routes: drawn along road, rail, water and foreshore, with a bright head leading each one.
  const routeMaterial = keep(new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    uniforms: { uReveal: { value: 0 }, uTime: { value: 0 }, uFade: { value: 1 } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uReveal; uniform float uTime; uniform float uFade; varying vec2 vUv;
      void main() {
        float drawn = smoothstep(uReveal + 0.002, uReveal - 0.05, vUv.x) * step(0.001, uReveal);
        float head = exp(-pow((vUv.x - uReveal) * 26.0, 2.0)) * step(0.001, uReveal) * step(uReveal, 0.999);
        float pulse = 0.75 + 0.25 * sin(vUv.x * 60.0 - uTime * 5.0);
        vec3 colour = vec3(1.0, 0.8, 0.46) * (0.95 * drawn * pulse + 2.0 * head);
        gl_FragColor = vec4(colour * uFade, 1.0);
      }
    `,
  }));
  const routeEnds: THREE.Vector3[] = [];
  for (const way of Object.values(ways)) {
    const tube = keep(new THREE.TubeGeometry(way, 90, 0.013, 6, false));
    const mesh = new THREE.Mesh(tube, routeMaterial);
    mesh.position.y = 0.03;
    scene.add(mesh);
    routeEnds.push(way.getPoint(1), way.getPoint(0.45));
  }

  const position = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const target = new THREE.Vector3();
  const wrap = (value: number) => value - Math.floor(value);
  const update = (t: number, frame: IntroFrame, look: { x: number; y: number }, portrait: boolean) => {
    const seconds = t / 1000;
    water.uniforms.uTime!.value = seconds;
    water.uniforms.uGold!.value = frame.routes;
    routeMaterial.uniforms.uReveal!.value = frame.routes;
    routeMaterial.uniforms.uTime!.value = seconds;
    routeMaterial.uniforms.uFade!.value = 1 + 0.5 * frame.converge;
    const positions = moving.getAttribute('position') as THREE.BufferAttribute;
    const colours = moving.getAttribute('color') as THREE.BufferAttribute;
    movers.forEach((mover, index) => {
      const s = wrap(mover.at + seconds * mover.speed);
      mover.way.getPoint(s, position);
      positions.setXYZ(index, position.x + mover.offset, position.y + 0.035, position.z);
      colours.setXYZ(index, ...mover.colour);
    });
    chargers.forEach(([x, y, z], index) => {
      const glow = 0.55 + 0.45 * Math.sin(seconds * 2.4 + index * 1.7);
      positions.setXYZ(movers.length + index, x, y, z);
      colours.setXYZ(movers.length + index, 0.15 * glow, 1.3 * glow, 0.95 * glow);
    });
    positions.needsUpdate = true;
    colours.needsUpdate = true;
    const line = (mesh: THREE.InstancedMesh, way: THREE.CatmullRomCurve3, head: number, cars: number, spacing: number) => {
      for (let car = 0; car < cars; car += 1) {
        const s = wrap(head - car * spacing);
        way.getPoint(s, position);
        way.getPoint(Math.min(1, s + 0.01), ahead);
        place.position.copy(position);
        place.position.y += 0.045;
        place.scale.set(1, 1, 1);
        place.rotation.set(0, 0, 0);
        place.lookAt(ahead.x, position.y + 0.045, ahead.z);
        place.updateMatrix();
        mesh.setMatrixAt(car, place.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    };
    for (const train of trains) line(train.mesh, ways.rail, wrap(train.start + seconds * train.speed), train.cars, 0.021 * Math.sign(train.speed));
    line(tram, tramWay, wrap(0.2 + seconds * 0.05), 5, 0.034);
    for (const ferry of ferries) {
      const s = wrap(ferry.start + seconds * ferry.speed);
      ferry.way.getPoint(s, position);
      ferry.way.getPoint(wrap(s + 0.01 * Math.sign(ferry.speed)), ahead);
      ferry.boat.position.copy(position);
      ferry.boat.position.y = 0.05 + 0.006 * Math.sin(seconds * 2 + ferry.start * 9);
      ferry.boat.lookAt(ahead.x, ferry.boat.position.y, ahead.z);
    }
    // One long glide: down from height over the north shore, past the bridge, toward the sails.
    const reach = portrait ? 1.3 : 1;
    position.set(10.5, 7.2, -12.5).lerp(ahead.set(5.6, 1.5, -3.4), frame.city);
    target.set(-0.6, 0.4, 3.2).lerp(ahead.set(-0.9, 0.85, 2.6), frame.city);
    position.sub(target).multiplyScalar(reach).add(target);
    // The last second lifts a little, as the routes gather.
    position.y += 0.9 * frame.converge;
    camera.position.copy(position);
    camera.position.x += look.x * 0.55;
    camera.position.y += Math.max(-0.4, look.y * 0.35);
    camera.lookAt(target);
    stars.points.rotation.y = seconds / 400;
  };
  const anchors = () => routeEnds.map((point) => {
    const projected = point.clone().project(camera);
    return [Math.min(1.1, Math.max(-0.1, projected.x * 0.5 + 0.5)), Math.min(1.1, Math.max(-0.1, 0.5 - projected.y * 0.5))] as [number, number];
  });
  return { scene, camera, update, anchors };
}

// ── The film ─────────────────────────────────────────────────────────────

/** Sets the film up on `canvas`, or returns null when the phone gives no WebGL (the still card plays instead). */
export function createCinema(canvas: HTMLCanvasElement): Cinema | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  const disposables: Array<{ dispose(): void }> = [];
  try {
    return assemble(renderer, disposables);
  } catch {
    // Anything the phone's graphics cannot do: the still card plays instead, and the app carries on.
    for (const item of disposables) item.dispose();
    renderer.dispose();
    return null;
  }
}

function assemble(renderer: THREE.WebGLRenderer, disposables: Array<{ dispose(): void }>): Cinema {
  const pixel = new Uint8Array(4);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const earth = buildEarth(disposables);
  const harbour = buildHarbour(disposables);
  const composer = new EffectComposer(renderer);
  const pass = new RenderPass(earth.scene, earth.camera);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.6, 0.8);
  composer.addPass(pass);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  let ratio = Math.min(2, window.devicePixelRatio || 1);
  let width = 1;
  let height = 1;
  let steps = 0;
  const apply = () => {
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    composer.setPixelRatio(ratio);
    composer.setSize(width, height);
    for (const camera of [earth.camera, harbour.camera]) {
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    }
  };
  return {
    resize(w, h) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      const portrait = width < height;
      earth.camera.fov = portrait ? 46 : 36;
      harbour.camera.fov = portrait ? 62 : 42;
      apply();
    },
    render(t, frame, look) {
      const portrait = width < height;
      const world = frame.world === 'earth' ? earth : harbour;
      world.update(t, frame, look, portrait);
      pass.scene = world.scene;
      pass.camera = world.camera;
      renderer.toneMappingExposure = (frame.world === 'earth' ? 1.0 : 1.0) * frame.scene;
      bloom.strength = frame.world === 'earth' ? 0.4 : 0.6 + 0.25 * frame.converge;
      composer.render();
    },
    anchors: () => harbour.anchors(),
    warm(harbourFrame, firstFrame) {
      const still = { x: 0, y: 0 };
      this.render(0, harbourFrame, still);
      this.settle();
      this.render(0, firstFrame, still);
      this.settle();
    },
    settle() {
      // A phone's graphics chip builds shaders and draws in the background; reading one pixel back makes the page wait for it,
      // so the film's clock cannot run ahead of a picture that has not appeared yet.
      const gl = renderer.getContext();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    },
    lower() {
      steps += 1;
      if (steps === 1 && ratio > 1.25) ratio = 1.25;
      else if (bloom.enabled) bloom.enabled = false;
      else if (ratio > 1) ratio = 1;
      else return false;
      apply();
      return true;
    },
    dispose() {
      for (const item of disposables) item.dispose();
      bloom.dispose();
      composer.dispose();
      renderer.dispose();
    },
  };
}
