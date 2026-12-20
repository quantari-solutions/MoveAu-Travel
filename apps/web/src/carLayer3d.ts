/**
 * The traveller's own car on the map while they drive: a real 3D model
 * (`models3d.ts`) in the colour they chose, lit from the sky and the sun and
 * drawn straight into the map's own WebGL, so it sits on the road at the
 * right place, points the way the phone is heading, tilts with the map and
 * stands up when the map is pitched, like the vehicle in a navigation unit.
 * Only the position, heading, colour and size are set from outside; the map
 * asks for a redraw when they change.
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import { MercatorCoordinate } from 'maplibre-gl';
import * as THREE from 'three';
import { CAR_LAYER } from './carBody';
import { car, type CarModel } from './models3d';

export interface CarLayer extends CustomLayerInterface {
  /** Place the car, or hide it. Metres travelled rolls the wheels. */
  set: (state: { lng: number; lat: number; heading: number; colour: string; scale: number; visible: boolean; travelled: number }) => void;
}

/** Where the map's camera is, in Mercator units: behind the centre by its pitch and bearing, and above it. */
function mapEye(map: MapLibreMap): THREE.Vector3 {
  const centre = MercatorCoordinate.fromLngLat(map.getCenter(), 0);
  // The camera sits as far from the centre as the view's height demands for its field of view, in a world of 512 x 2^zoom pixels.
  const fov = (map.getVerticalFieldOfView() * Math.PI) / 180;
  const height = map.getContainer().clientHeight;
  const distance = (0.5 / Math.tan(fov / 2)) * height / (512 * 2 ** map.getZoom());
  const pitch = (map.getPitch() * Math.PI) / 180;
  const bearing = (map.getBearing() * Math.PI) / 180;
  return new THREE.Vector3(centre.x - distance * Math.sin(pitch) * Math.sin(bearing), centre.y + distance * Math.sin(pitch) * Math.cos(bearing), distance * Math.cos(pitch));
}

export function carLayer3d(): CarLayer {
  let renderer: THREE.WebGLRenderer | null = null;
  let map: MapLibreMap | null = null;
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  let model: CarModel | null = null;
  let colour = '#d7382f';
  const state = { lng: 0, lat: 0, heading: 0, scale: 2, visible: false, travelled: 0 };

  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x4a4a52, 1.6));
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.2);
  sun.position.set(0.6, 1.4, -0.5);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xbcd0ff, 0.6);
  fill.position.set(-0.8, 0.6, 0.7);
  scene.add(fill);

  const layer: CarLayer = {
    id: CAR_LAYER,
    type: 'custom',
    renderingMode: '3d',
    onAdd(target, gl) {
      map = target;
      renderer = new THREE.WebGLRenderer({ canvas: target.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      if (!model) {
        model = car(colour);
        scene.add(model.group);
      }
    },
    onRemove() {
      renderer?.dispose();
      renderer = null;
      map = null;
    },
    render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput) {
      if (!renderer || !model || !state.visible) return;
      const at = MercatorCoordinate.fromLngLat({ lng: state.lng, lat: state.lat }, 0);
      const unit = at.meterInMercatorCoordinateUnits() * state.scale;
      // Model space (x east, y up, z south, metres) into the map's Mercator space (x east, y south, z up).
      // Mercator is left-handed, so the y axis is mirrored here, in the placement, where the face winding
      // works out right; mirroring the model itself would make three.js flip the winding a second time.
      const place = new THREE.Matrix4()
        .makeTranslation(at.x, at.y, at.z)
        .multiply(new THREE.Matrix4().makeScale(unit, -unit, unit))
        .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
      // The car's nose points along +x; a heading of 0 is north, growing clockwise.
      model.group.rotation.y = Math.PI / 2 - (state.heading * Math.PI) / 180;
      model.roll(state.travelled);
      // The camera stands where the map's camera is (in the car's own metres), so the paint's
      // reflections and clear coat face the viewer; the projection then takes view space to the screen.
      if (map) camera.position.copy(mapEye(map)).applyMatrix4(place.clone().invert());
      camera.updateMatrixWorld();
      camera.projectionMatrix = new THREE.Matrix4().fromArray(args.defaultProjectionData.mainMatrix).multiply(place).multiply(camera.matrixWorld);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      renderer.resetState();
      renderer.render(scene, camera);
    },
    set(next) {
      state.lng = next.lng;
      state.lat = next.lat;
      state.heading = next.heading;
      state.scale = next.scale;
      state.visible = next.visible;
      state.travelled = next.travelled;
      if (next.colour !== colour) {
        colour = next.colour;
        model?.recolour(colour);
      }
      map?.triggerRepaint();
    },
  };
  return layer;
}
