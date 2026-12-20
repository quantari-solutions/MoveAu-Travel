import type { ExpressionSpecification, FillExtrusionLayerSpecification, RasterLayerSpecification, RasterSourceSpecification, StyleSpecification } from 'maplibre-gl';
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
      'fill-extrusion-opacity': 0.55,
    },
  };
}

/**
 * The camera for the car park view: close enough that the painted bays show
 * in the aerial photo (about 19.2: a bay is some 2.5 m wide, about 12 px at
 * this zoom), tilted a little so the view reads as 3D without foreshortening
 * the bays. The map's zoom limit is raised to CAR_PARK_MAX_ZOOM for this view
 * so a pinch can go in further; the photo is over-zoomed past its own detail.
 */
export const CAR_PARK_3D_CAMERA = { zoom: 19.2, pitch: 40, bearing: 0 } as const;
export const CAR_PARK_MAX_ZOOM = 21.5;
/** The map's usual zoom limit, restored when the view closes. */
export const MAP_MAX_ZOOM = 19;

export const AERIAL_SOURCE = 'nsw-aerial';
export const AERIAL_LAYER = 'nsw-aerial';

/**
 * Where the aerial photo is available: New South Wales, from the state's
 * Spatial Services (SIX Maps) imagery, published for free use under
 * CC BY 4.0. Other states have no open high-resolution imagery wired in yet.
 */
export function aerialCovers(at: LngLat): boolean {
  return at.lng >= 140.9 && at.lng <= 153.7 && at.lat >= -37.6 && at.lat <= -28.1;
}

/** NSW Spatial Services aerial imagery as a raster source: ArcGIS tile order is z/y/x. */
export function aerialSource(): RasterSourceSpecification {
  return {
    type: 'raster',
    tiles: ['https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_Imagery/MapServer/tile/{z}/{y}/{x}'],
    tileSize: 256,
    minzoom: 8,
    maxzoom: 21,
    attribution: '© State of New South Wales (Spatial Services), CC BY 4.0',
  };
}

/** The photo above the streets and below the labels, so street names stay readable on it. */
export function aerialLayer(): RasterLayerSpecification {
  return { id: AERIAL_LAYER, type: 'raster', source: AERIAL_SOURCE, minzoom: 14, paint: { 'raster-opacity': 1, 'raster-fade-duration': 150 } };
}
