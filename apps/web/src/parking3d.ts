import type { ExpressionSpecification, FillExtrusionLayerSpecification, StyleSpecification } from 'maplibre-gl';
import type { LngLat } from '@moveau/shared-types';

/** The layer that lifts the buildings around a car park. */
export const CAR_PARK_3D = 'car-park-3d';

/** Which vector source holds building footprints in this basemap: OpenFreeMap's styles have one, the schematic style has none. */
export function buildingSource(style: Pick<StyleSpecification, 'layers'>): { source: string; sourceLayer: string } | null {
  for (const layer of style.layers) {
    if ('source-layer' in layer && layer['source-layer'] === 'building' && typeof layer.source === 'string') {
      return { source: layer.source, sourceLayer: layer['source-layer'] };
    }
  }
  return null;
}

/**
 * Every building drawn to its mapped height, the ones within `radiusMetres`
 * of the car park in gold so the structure itself stands out. Heights come
 * from the map data (OpenStreetMap), not from the parking provider.
 */
export function carParkBuildings(at: LngLat, source: { source: string; sourceLayer: string }, radiusMetres = 90): FillExtrusionLayerSpecification {
  const near: ExpressionSpecification = ['<', ['distance', { type: 'Point', coordinates: [at.lng, at.lat] }], radiusMetres];
  return {
    id: CAR_PARK_3D,
    type: 'fill-extrusion',
    source: source.source,
    'source-layer': source.sourceLayer,
    minzoom: 14,
    paint: {
      'fill-extrusion-color': ['case', near, '#e8b84a', '#7f8591'],
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], ['get', 'height'], 6],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0],
      'fill-extrusion-opacity': 0.88,
    },
  };
}

/** The camera for the 3D view: close, tilted, turned a little so the sides of buildings show. */
export const CAR_PARK_3D_CAMERA = { zoom: 17.6, pitch: 62, bearing: -24 } as const;
