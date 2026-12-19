/**
 * The traveller in the opening: a realistic adult body (MakeHuman's CC0 base
 * mesh, skeleton and weights, built into `public/intro/traveller.glb` by
 * `tools/blender/build_traveller.py`) in a dark glossy suit and helmet with
 * light lines, walking on its real skeleton.
 *
 * The walk is drawn here, bone by bone, from the same stride the old figure
 * took, so the timeline needs no change. Each joint turns about an axis
 * given in the body's own frame (x to its left, y up, z forward) and turned
 * into the bone's rest frame once, so a knee bends like a knee whatever the
 * file's bone rolls are.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { PersonModel } from './models3d';

/** The traveller's light lines: MoveAU gold. */
export const TRAVELLER_LINE = new THREE.Color(0xffc640);

/** A line drawn where a field crosses zero, about `px` screen pixels wide whatever the distance or curvature. */
const LINE_GLSL = /* glsl */ `
float lineAt(float f, float px) {
  float w = max(fwidth(f), 1e-5) * px;
  return 1.0 - smoothstep(0.0, w, abs(f));
}
`;

/**
 * The suit: a dark, glossy surface with light lines laid out on the body's
 * rest shape (so they move with it): a seam down each side, rings at the
 * chest, belt, knees and ankles, and a V across the chest.
 */
function suitMaterial(minY: number, height: number, hands: [number, number]): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0x0a0d13, metalness: 0.55, roughness: 0.3, envMapIntensity: 1.2 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.lineColour = { value: TRAVELLER_LINE };
    shader.uniforms.lineGain = { value: 3.2 };
    shader.uniforms.minY = { value: minY };
    shader.uniforms.bodyHeight = { value: height };
    shader.uniforms.handBones = { value: new THREE.Vector2(hands[0], hands[1]) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;\nvarying vec3 vRestNormal;\nvarying float vHand;\nuniform vec2 handBones;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRest = position;
        vRestNormal = normal;
        // How much of this point the wrists carry: the hands take no light lines.
        vHand = 0.0;
        for (int k = 0; k < 4; k++) {
          float bone = skinIndex[k];
          if (abs(bone - handBones.x) < 0.5 || abs(bone - handBones.y) < 0.5) vHand += skinWeight[k];
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vRest;\nvarying vec3 vRestNormal;\nvarying float vHand;\nuniform vec3 lineColour;\nuniform float lineGain;\nuniform float minY;\nuniform float bodyHeight;\n${LINE_GLSL}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          vec3 n = normalize(vRestNormal);
          float h = (vRest.y - minY) / bodyHeight;
          float side = lineAt(n.z, 1.4) * smoothstep(0.45, 0.75, abs(n.x)) * step(0.05, h) * step(h, 0.86);
          float rings = lineAt(h - 0.735, 1.2) + lineAt(h - 0.565, 1.6) + lineAt(h - 0.285, 1.2) + lineAt(h - 0.06, 1.2);
          float front = smoothstep(0.25, 0.5, n.z);
          float vee = lineAt(abs(vRest.x) - 0.55 * (h - 0.6) * bodyHeight, 1.2) * front * step(0.6, h) * step(h, 0.74);
          float glow = clamp(side + rings * step(h, 0.8) + vee, 0.0, 1.0) * (1.0 - smoothstep(0.2, 0.5, vHand));
          totalEmissiveRadiance += lineColour * lineGain * glow;
        }`,
      );
  };
  return material;
}

/** The helmet: dark glass with a visor line at the eyes and a line over the crown. */
function helmetMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0x07090d, metalness: 0.7, roughness: 0.14, envMapIntensity: 1.6 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.lineColour = { value: TRAVELLER_LINE };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vUnit;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvUnit = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vUnit;\nuniform vec3 lineColour;\n${LINE_GLSL}`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float visor = lineAt(vUnit.y - 0.05, 2.2) * smoothstep(0.15, 0.55, vUnit.z);
          float crown = lineAt(vUnit.x, 1.2) * step(0.0, vUnit.y) * step(-0.6, vUnit.z);
          totalEmissiveRadiance += lineColour * (4.0 * visor + 2.4 * crown);
        }`,
      );
  };
  return material;
}

interface Joint {
  bone: THREE.Bone;
  rest: THREE.Quaternion;
  /** From the body's frame into this bone's rest frame. */
  inverse: THREE.Quaternion;
  /** The body's own axes in this bone's rest frame: x (to the left), y (up), z (forward). */
  axes: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
}

const turn = new THREE.Quaternion();
const axis = new THREE.Vector3();
/** Bend a joint about an axis in the body's frame (after the bones above it have moved by `above`). */
const hinge = (joint: Joint | undefined, bodyAxis: THREE.Vector3, angle: number, above?: THREE.Quaternion) => {
  if (!joint) return;
  axis.copy(bodyAxis);
  if (above) axis.applyQuaternion(turn.copy(above).invert());
  axis.applyQuaternion(joint.inverse);
  joint.bone.quaternion.copy(joint.rest).multiply(turn.setFromAxisAngle(axis, angle));
};
const BODY_X = new THREE.Vector3(1, 0, 0);
const BODY_Z = new THREE.Vector3(0, 0, 1);
const turnBy = (joint: Joint | undefined, x: number, y = 0, z = 0) => {
  if (!joint) return;
  joint.bone.quaternion.copy(joint.rest);
  if (x) joint.bone.quaternion.multiply(turn.setFromAxisAngle(joint.axes[0], x));
  if (y) joint.bone.quaternion.multiply(turn.setFromAxisAngle(joint.axes[1], y));
  if (z) joint.bone.quaternion.multiply(turn.setFromAxisAngle(joint.axes[2], z));
};

/** The traveller from the built file, facing +x like the figure it replaces. Rejects if the file can't be read. */
export async function loadTraveller(url = `${import.meta.env.BASE_URL}intro/traveller.glb`): Promise<PersonModel & { dispose: () => void }> {
  const gltf = await new GLTFLoader().loadAsync(url);
  const body = gltf.scene.getObjectByProperty('type', 'SkinnedMesh') as THREE.SkinnedMesh | undefined;
  if (!body) throw new Error('No body in the traveller file');
  body.geometry.computeBoundingBox();
  const box = body.geometry.boundingBox!;
  const height = box.max.y - box.min.y;
  const handIndex = (name: string) => body.skeleton.bones.findIndex((bone) => bone.name === name);
  const suit = suitMaterial(box.min.y, height, [handIndex('wristL'), handIndex('wristR')]);
  body.material = suit;
  body.frustumCulled = false;
  body.castShadow = true;

  const model = gltf.scene;
  model.updateMatrixWorld(true);
  const joints = new Map<string, Joint>();
  const worldRest = new THREE.Quaternion();
  const modelInverse = new THREE.Quaternion().copy(model.quaternion).invert();
  model.traverse((node) => {
    if (!(node as THREE.Bone).isBone) return;
    const bone = node as THREE.Bone;
    bone.getWorldQuaternion(worldRest).premultiply(modelInverse);
    const inverse = worldRest.clone().invert();
    joints.set(bone.name, {
      bone,
      rest: bone.quaternion.clone(),
      inverse,
      axes: [new THREE.Vector3(1, 0, 0).applyQuaternion(inverse), new THREE.Vector3(0, 1, 0).applyQuaternion(inverse), new THREE.Vector3(0, 0, 1).applyQuaternion(inverse)],
    });
  });
  const j = (name: string) => joints.get(name);

  // three.js drops the dots from bone names: MakeHuman's upperarm01.L is upperarm01L here.
  // The file is in MakeHuman's A pose; the arms come down to the sides by the angle they hang out at.
  const armDrop = (side: 'L' | 'R') => {
    const top = j(`upperarm01${side}`)?.bone.getWorldPosition(new THREE.Vector3());
    const elbow = j(`lowerarm01${side}`)?.bone.getWorldPosition(new THREE.Vector3());
    if (!top || !elbow) return 0;
    const dir = elbow.sub(top);
    return Math.atan2(Math.abs(dir.x), -dir.y) - 0.13;
  };
  const drop = { L: armDrop('L'), R: armDrop('R') };
  // The file's forearms also bend forward; measured once the arms hang, and taken back to a relaxed 8 degrees.
  const above = new THREE.Quaternion();
  const elbowRest = { L: 0, R: 0 };
  for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
    turnBy(j(`upperarm01${side}`), 0, 0, -sign * drop[side]);
    model.updateMatrixWorld(true);
    const elbow = j(`lowerarm01${side}`)!.bone.getWorldPosition(new THREE.Vector3());
    const wrist = j(`wrist${side}`)!.bone.getWorldPosition(new THREE.Vector3());
    const dir = wrist.sub(elbow);
    elbowRest[side] = Math.atan2(dir.z, -dir.y) - 0.14;
  }

  // The helmet sits on the head bone: centred a little above the head's middle, over the face.
  const head = j('head')!.bone;
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), helmetMaterial());
  helmet.castShadow = true;
  const headTop = box.max.y;
  const centre = new THREE.Vector3(0, headTop - 0.118, 0);
  const headWorld = head.getWorldPosition(new THREE.Vector3());
  centre.z = headWorld.z + 0.018;
  head.add(helmet);
  helmet.position.copy(head.worldToLocal(model.localToWorld(centre.clone())));
  helmet.quaternion.copy(head.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(model.quaternion));
  helmet.scale.set(0.112, 0.138, 0.13);

  const group = new THREE.Group();
  const figure = new THREE.Group();
  // The file faces +z; the scene walks the traveller along +x.
  figure.rotation.y = Math.PI / 2;
  figure.position.y = -box.min.y;
  figure.add(model);
  group.add(figure);
  const materials = [suit, helmet.material];
  const baseY = figure.position.y;

  const pose = (stride: number) => {
    const walking = stride !== 0;
    const s = Math.sin(stride);
    const c = Math.cos(stride);
    for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
      // The left leg leads at sin > 0; the right is half a step behind.
      const phase = sign === 1 ? stride : stride + Math.PI;
      const ls = walking ? Math.sin(phase) : 0;
      const lc = walking ? Math.cos(phase) : 0;
      turnBy(j(`upperleg01${side}`), -0.42 * ls);
      // The knee bends most as the leg swings through, and a little as the foot takes the weight.
      turnBy(j(`lowerleg01${side}`), walking ? 0.08 + 0.62 * Math.max(0, lc) ** 1.6 + 0.12 * Math.max(0, -ls) : 0.04);
      turnBy(j(`foot${side}`), walking ? -0.22 * Math.max(0, lc) + 0.18 * Math.max(0, -ls) - 0.1 * ls : 0);
      // Arms swing against the leg on their side.
      const swing = walking ? 0.3 * ls : 0;
      turnBy(j(`upperarm01${side}`), swing, 0, -sign * drop[side]);
      // The elbow bends about the body's side-to-side axis as the upper arm now hangs, not as it stood in the A pose.
      above.setFromAxisAngle(BODY_X, swing).multiply(turn.setFromAxisAngle(BODY_Z, -sign * drop[side]));
      hinge(j(`lowerarm01${side}`), BODY_X, elbowRest[side] - (walking ? 0.2 + 0.18 * Math.max(0, -ls) : 0), above);
    }
    // The hips turn with the leading leg and the chest turns against them.
    turnBy(j('spine05'), 0, walking ? -0.07 * s : 0);
    turnBy(j('spine02'), walking ? -0.04 : 0, walking ? 0.1 * s : 0);
    turnBy(j('neck01'), walking ? 0.05 : 0, walking ? -0.03 * s : 0);
    // Lowest as the feet are furthest apart, highest as one passes the other.
    figure.position.y = baseY + (walking ? 0.022 * c * c - 0.012 : 0);
  };
  pose(0);

  return {
    group,
    walk: pose,
    fade: (alpha) => {
      group.visible = alpha > 0.01;
      for (const m of materials) {
        m.transparent = alpha < 0.999;
        m.opacity = alpha;
      }
    },
    dispose: () => {
      body.geometry.dispose();
      helmet.geometry.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
