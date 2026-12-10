/**
 * Satellite view: the aerial photo under the street names and business
 * labels, the way Google Maps' satellite layer reads. The photo is NSW
 * Spatial Services' public imagery (CC BY 4.0), so the view is honest about
 * where it stops: outside New South Wales there is no open photo wired in
 * yet, and the street map stays.
 *
 * Over the photo the map's own fills (land, parks, buildings, water) are
 * hidden, roads stay as thin pale lines, and every label turns white with a
 * dark halo so it stays readable on grass, roofs and roads alike.
 */
import type { LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { AERIAL_SOURCE, aerialCovers, aerialSource } from './parking3d';
import type { LngLat } from './liveVehicles';

export const SATELLITE_LAYER = 'satellite-photo';

/** What a label layer looked like before the photo, so the street map comes back exactly. */
// MapLibre's paint values are any expression; they are only ever put back where they came from.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Paint = any;
interface Kept {
  textColour: Paint;
  haloColour: Paint;
  haloWidth: Paint;
}

const kept = new WeakMap<MapLibreMap, Map<string, Kept>>();

/** Layer ids of the app's own additions, which the satellite view must leave alone. */
const OWN = /^(me-|vehicle|flow-|incident|parking|fuel|route|nav-|car-park|nsw-aerial|satellite|dest|stop|trip|level)/;

/** Whether the satellite view can show a photo here at all. */
export function satelliteCovers(at: LngLat | null): boolean {
  return at ? aerialCovers(at) : false;
}

/** Show or remove the photo and restyle the basemap around it. Safe to call again after a style reload. */
export function applySatellite(map: MapLibreMap, on: boolean): void {
  const style = map.getStyle();
  if (!style?.layers) return;
  const layers = style.layers as LayerSpecification[];
  const memory = kept.get(map) ?? new Map<string, Kept>();
  kept.set(map, memory);
  if (on) {
    if (!map.getSource(AERIAL_SOURCE)) map.addSource(AERIAL_SOURCE, aerialSource());
    if (!map.getLayer(SATELLITE_LAYER)) {
      // Under everything but the background: the first layer that is not the background colour.
      const first = layers.find((layer) => layer.type !== 'background')?.id;
      map.addLayer({ id: SATELLITE_LAYER, type: 'raster', source: AERIAL_SOURCE, minzoom: 8, paint: { 'raster-opacity': 1, 'raster-fade-duration': 150 } }, first);
    }
  } else if (map.getLayer(SATELLITE_LAYER)) map.removeLayer(SATELLITE_LAYER);
  for (const layer of layers) {
    if (layer.id === SATELLITE_LAYER || OWN.test(layer.id)) continue;
    if (layer.type === 'fill' || layer.type === 'fill-extrusion' || layer.type === 'hillshade') {
      // The photo shows the land itself; painted land, parks and buildings would hide it.
      map.setLayoutProperty(layer.id, 'visibility', on ? 'none' : (layer.layout?.visibility ?? 'visible'));
    } else if (layer.type === 'line') {
      if (on) {
        if (!memory.has(layer.id)) memory.set(layer.id, { textColour: map.getPaintProperty(layer.id, 'line-opacity'), haloColour: null, haloWidth: null });
        map.setPaintProperty(layer.id, 'line-opacity', 0.55);
      } else if (memory.has(layer.id)) map.setPaintProperty(layer.id, 'line-opacity', memory.get(layer.id)!.textColour ?? 1);
    } else if (layer.type === 'symbol') {
      if (on) {
        if (!memory.has(layer.id)) memory.set(layer.id, { textColour: map.getPaintProperty(layer.id, 'text-color'), haloColour: map.getPaintProperty(layer.id, 'text-halo-color'), haloWidth: map.getPaintProperty(layer.id, 'text-halo-width') });
        map.setPaintProperty(layer.id, 'text-color', '#ffffff');
        map.setPaintProperty(layer.id, 'text-halo-color', 'rgba(0, 0, 0, 0.8)');
        map.setPaintProperty(layer.id, 'text-halo-width', 1.6);
      } else if (memory.has(layer.id)) {
        const was = memory.get(layer.id)!;
        map.setPaintProperty(layer.id, 'text-color', was.textColour ?? '#333');
        map.setPaintProperty(layer.id, 'text-halo-color', was.haloColour ?? 'rgba(255,255,255,0.8)');
        map.setPaintProperty(layer.id, 'text-halo-width', was.haloWidth ?? 1);
      }
    }
  }
  if (!on) memory.clear();
}

/** The words under the Satellite button: where the photo is and is not. */
export function satelliteNote(at: LngLat | null): string | null {
  if (!at) return null;
  return satelliteCovers(at) ? null : 'No aerial photo here yet: the open photo MoveAU uses covers New South Wales. The street map stays.';
}
