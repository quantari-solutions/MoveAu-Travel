/**
 * The opening's neon look: every surface dark and glossy, its edges drawn in
 * light, a grid on the ground, and a bloom so the lines glow. Built once when
 * the opening starts, and kept cheap so it holds 60 frames a second on a
 * phone:
 *
 * - each place's still parts are merged into a few draw calls (one dark
 *   body, one set of lines, one set of lamps, one of glass);
 * - no shadow maps and no lamps that light the surfaces; the gloss comes
 *   from a small reflection map made once;
 * - the bloom runs at reduced resolution, and `AdaptiveQuality` lowers the
 *   pixel density, then turns the bloom off, if frames take too long.
 *
 * The look is MoveAU's own: cyan lines for the world, gold for the traveller
 * and the vehicle they ride.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** The world's lines. Values above 1 are brighter than white before tone mapping, so the bloom catches them. */
export const WORLD_LINE = new THREE.Color(0x29e6ff).multiplyScalar(1.6);
/** The traveller's vehicle: MoveAU gold. */
export const RIDE_LINE = new THREE.Color(0xffc23d).multiplyScalar(1.7);
const EDGE_ANGLE = 35;

/** Dark gloss with a soft rim of the line colour where a surface turns away, like light catching an edge. */
function darkGloss(rim: THREE.Color, colour = 0x070a10, metalness = 0.6, rimGain = 0.16): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: colour, metalness, roughness: metalness > 0.5 ? 0.32 : 0.5, envMapIntensity: metalness > 0.5 ? 1 : 0.6 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.rimColour = { value: rim };
    shader.uniforms.rimGain = { value: rimGain };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 rimColour;\nuniform float rimGain;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += rimColour * rimGain * pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 3.0);',
      );
  };
  return material;
}

/** Lines along a mesh's edges: a rounded box gets its box's twelve edges, anything else its creases. */
function edgesOf(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  if (geometry.type.includes('Box')) {
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    return new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z).translate(centre.x, centre.y, centre.z));
  }
  return new THREE.EdgesGeometry(geometry, EDGE_ANGLE);
}

const plain = (geometry: THREE.BufferGeometry, matrix: THREE.Matrix4) => {
  const g = (geometry.index ? geometry.toNonIndexed() : geometry.clone()).applyMatrix4(matrix);
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
};

const isEmissive = (m: THREE.Material) => {
  const e = (m as THREE.MeshStandardMaterial).emissive;
  return !!e && (m as THREE.MeshStandardMaterial).emissiveIntensity > 0.3 && e.getHex() !== 0;
};

/**
 * A place, rebuilt in neon: its still meshes merged into one dark body, one
 * set of edge lines, one set of lamps and one of glass; lamps that lit the
 * surfaces are removed; lit windows turn to light. Meshes with their own
 * shader (the water) are left as they are.
 */
export function neonPlace(place: THREE.Group, line = WORLD_LINE): THREE.Group {
  place.updateMatrixWorld(true);
  const inverse = new THREE.Matrix4().copy(place.matrixWorld).invert();
  const local = new THREE.Matrix4();
  const bodies: THREE.BufferGeometry[] = [];
  const lamps: THREE.BufferGeometry[] = [];
  const glass: THREE.BufferGeometry[] = [];
  const edges: THREE.BufferGeometry[] = [];
  const drop: THREE.Object3D[] = [];
  const kept: THREE.Object3D[] = [];
  place.traverse((node) => {
    if ((node as THREE.Light).isLight) {
      drop.push(node);
      return;
    }
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const material = mesh.material as THREE.Material;
    if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
      // Lit windows become cool light, a few warm ones among them.
      const windows = mesh as THREE.InstancedMesh;
      windows.material = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
      const colour = new THREE.Color();
      for (let i = 0; i < windows.count; i++) windows.setColorAt(i, i % 7 === 0 ? colour.set(0xffb648).multiplyScalar(0.6) : colour.set(0x2fd8ff).multiplyScalar(0.35 + 0.3 * ((i * 37) % 10) / 10));
      if (windows.instanceColor) windows.instanceColor.needsUpdate = true;
      kept.push(windows);
      return;
    }
    if ((material as THREE.ShaderMaterial).isShaderMaterial) {
      kept.push(mesh);
      return;
    }
    local.multiplyMatrices(inverse, mesh.matrixWorld);
    const geometry = plain(mesh.geometry, local);
    if (isEmissive(material)) lamps.push(geometry);
    else if (material.transparent) glass.push(geometry);
    else bodies.push(geometry);
    edges.push(edgesOf(mesh.geometry).applyMatrix4(local));
    drop.push(mesh);
  });
  const out = new THREE.Group();
  out.name = place.name;
  const add = (parts: THREE.BufferGeometry[], material: THREE.Material, make: (g: THREE.BufferGeometry, m: THREE.Material) => THREE.Object3D) => {
    if (parts.length === 0) return;
    const merged = mergeGeometries(parts, false);
    for (const part of parts) part.dispose();
    if (merged) out.add(make(merged, material));
  };
  // The world less glossy than the vehicles, so floors and walls seen at a slant don't turn to sheets of reflected light.
  add(bodies, darkGloss(line, 0x05080d, 0.35, 0.06), (g, m) => new THREE.Mesh(g, m));
  add(glass, new THREE.MeshStandardMaterial({ color: 0x0b2a38, metalness: 0.9, roughness: 0.05, transparent: true, opacity: 0.16, side: THREE.DoubleSide }), (g, m) => new THREE.Mesh(g, m));
  add(lamps, new THREE.MeshBasicMaterial({ color: line.clone().multiplyScalar(1.4) }), (g, m) => new THREE.Mesh(g, m));
  add(edges, new THREE.LineBasicMaterial({ color: line, transparent: true, opacity: 0.9 }), (g, m) => new THREE.LineSegments(g, m));
  for (const node of kept) {
    // Kept as it stood in the place: a house's windows are placed by the house group it leaves.
    local.multiplyMatrices(inverse, node.matrixWorld);
    node.removeFromParent();
    local.decompose(node.position, node.quaternion, node.scale);
    out.add(node);
  }
  for (const node of drop) {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh) mesh.geometry.dispose();
  }
  return out;
}

/**
 * A vehicle in the neon world, in its real livery: its own paint is kept (the
 * Waratah's steel and yellow, the metro's teal, the tram's red, the ferry's
 * green and cream), with a faint rim of the world's light on the paint and a
 * thin light edge on the main body only, so it reads as itself against the
 * dark. Glass turns to dark reflective glass, lit windows glow a warm white,
 * lamps stay as light. Materials are new, so the map's car, which shares the
 * original ones, is untouched.
 */
export function neonVehicle(root: THREE.Object3D, line = RIDE_LINE): void {
  const glass = new THREE.MeshStandardMaterial({ color: 0x05080c, metalness: 0.95, roughness: 0.06, envMapIntensity: 0.8 });
  const lit = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff0d2).multiplyScalar(0.85) });
  const edge = new THREE.LineBasicMaterial({ color: line, transparent: true, opacity: 0.45 });
  const painted = new Map<THREE.Material, THREE.Material>();
  const meshes: THREE.Mesh[] = [];
  root.traverse((node) => {
    if ((node as THREE.Mesh).isMesh && !(node as THREE.Mesh).userData.neon) meshes.push(node as THREE.Mesh);
  });
  for (const mesh of meshes) {
    const material = mesh.material as THREE.MeshStandardMaterial;
    if (isEmissive(material)) {
      // Headlights stay white, tail and port lights red, starboard green; lit windows glow warm.
      const warmWindow = material.side === THREE.DoubleSide;
      mesh.material = warmWindow ? lit : new THREE.MeshBasicMaterial({ color: material.emissive.clone().multiplyScalar(2.2) });
    } else if ((material as THREE.MeshPhysicalMaterial).clearcoat > 0 && material.roughness < 0.15 && material.metalness < 0.5) {
      mesh.material = glass;
    } else {
      let own = painted.get(material);
      if (!own) {
        // The livery kept, with a soft rim of light where the surface turns away, as under the world's glow.
        const copy = material.clone() as THREE.MeshStandardMaterial;
        copy.envMapIntensity = 1;
        // A little of its own colour as light, so the livery shows in the dark scenes.
        if (copy.emissive) copy.emissive.copy(copy.color).multiplyScalar(copy.metalness > 0.6 ? 0.12 : 0.22);
        copy.onBeforeCompile = (shader) => {
          shader.uniforms.rimColour = { value: line };
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform vec3 rimColour;')
            .replace(
              '#include <emissivemap_fragment>',
              '#include <emissivemap_fragment>\ntotalEmissiveRadiance += rimColour * 0.05 * pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 3.0);',
            );
        };
        own = copy;
        painted.set(material, own);
      }
      mesh.material = own;
    }
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    if (mesh.userData.outline) {
      const lines = new THREE.LineSegments(edgesOf(mesh.geometry), edge);
      lines.userData.neon = true;
      mesh.add(lines);
    }
  }
}

/** The ground: a grid of light that fades with distance, as far as the eye goes. */
export function gridFloor(y: number, colour = WORLD_LINE, cell = 2): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    uniforms: { colour: { value: colour }, cell: { value: cell }, fogColour: { value: new THREE.Color(0x000000) } },
    vertexShader: 'varying vec3 vWorld; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `
      uniform vec3 colour;
      uniform float cell;
      varying vec3 vWorld;
      void main() {
        vec2 c = vWorld.xz / cell;
        vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
        float l = 1.0 - min(min(g.x, g.y), 1.0);
        // Every fifth line brighter, and the grid fading into the dark far away.
        vec2 c5 = vWorld.xz / (cell * 5.0);
        vec2 g5 = abs(fract(c5 - 0.5) - 0.5) / fwidth(c5);
        float l5 = 1.0 - min(min(g5.x, g5.y), 1.0);
        float fade = exp(-0.0016 * dot(vWorld.xz - cameraPosition.xz, vWorld.xz - cameraPosition.xz));
        vec3 base = vec3(0.004, 0.008, 0.014);
        gl_FragColor = vec4(base + colour * (0.35 * l + 0.7 * l5) * fade, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), material);
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = y;
  return plane;
}

/** A small reflection map of a dark room with strips of cyan and gold light, made once, for the gloss. */
export function neonReflections(renderer: THREE.WebGLRenderer): THREE.Texture {
  const room = new THREE.Scene();
  room.add(new THREE.Mesh(new THREE.BoxGeometry(20, 10, 20), new THREE.MeshBasicMaterial({ color: 0x02040a, side: THREE.BackSide })));
  const strip = (colour: number, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(1.4) }));
    m.position.set(x, y, z);
    room.add(m);
  };
  strip(0x29e6ff, 18, 0.12, 0.12, 0, 4.6, 9.5);
  strip(0x29e6ff, 18, 0.12, 0.12, 0, 4.6, -9.5);
  strip(0x29e6ff, 0.12, 0.12, 18, 9.5, 4.6, 0);
  strip(0x29e6ff, 0.12, 0.12, 18, -9.5, 4.6, 0);
  strip(0xffc23d, 6, 0.08, 0.08, 0, 1.2, 9.6);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(room, 0.02).texture;
  pmrem.dispose();
  room.traverse((n) => {
    const m = n as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });
  return texture;
}

/** The glow: the scene, a bloom over the bright lines, then tone mapping. */
export function bloomComposer(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): { composer: EffectComposer; bloom: UnrealBloomPass } {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.32, 0.82);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  return { composer, bloom };
}

/**
 * Keeps the opening at the screen's frame rate: it watches how long frames
 * take, and when they run slow for half a second, steps down one level:
 * pixel density 2 to 1.5 to 1, then the bloom off, then 0.75.
 */
export class AdaptiveQuality {
  level = 0;
  private average = 16.7;
  private frames = 0;
  private last = 0;
  constructor(private readonly apply: (pixelRatio: number, bloom: boolean) => void, private readonly budgetMs = 19) {}

  static readonly LEVELS: ReadonlyArray<[number, boolean]> = [
    [2, true],
    [1.5, true],
    [1, true],
    [1, false],
    [0.75, false],
  ];

  start(): void {
    const [ratio, bloom] = AdaptiveQuality.LEVELS[this.level]!;
    this.apply(ratio, bloom);
  }

  /** Call once a frame with the frame's time; returns true when the level changed. */
  tick(now: number): boolean {
    const dt = now - this.last;
    this.last = now;
    // A gap (the app in the background, the first frame) is not a slow frame.
    if (dt <= 0 || dt > 120) return false;
    this.average = this.average * 0.9 + dt * 0.1;
    this.frames += 1;
    if (this.frames < 30 || this.average <= this.budgetMs || this.level >= AdaptiveQuality.LEVELS.length - 1) return false;
    this.level += 1;
    this.frames = 0;
    this.average = 16.7;
    this.start();
    return true;
  }
}
