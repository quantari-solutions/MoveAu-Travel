import type { Feature, FeatureCollection, LineString } from 'geojson';
import type { StyleSpecification } from 'maplibre-gl';

/** Greater Sydney, where the demo data and the first live feeds are. */
export const SYDNEY_BOUNDS: [[number, number], [number, number]] = [
  [150.55, -34.15],
  [151.45, -33.5],
];

/** Gold graticule every `step` degrees: the Quantari grid, drawn in map space so it pans with the map. */
export function graticule(bounds = SYDNEY_BOUNDS, step = 0.02): FeatureCollection<LineString> {
  const [[west, south], [east, north]] = bounds;
  const features: Feature<LineString>[] = [];
  const pad = 1;
  for (let lng = Math.floor((west - pad) / step) * step; lng <= east + pad; lng += step) {
    features.push({ type: 'Feature', properties: { major: Math.abs(Math.round(lng / step) % 5) === 0 }, geometry: { type: 'LineString', coordinates: [[lng, south - pad], [lng, north + pad]] } });
  }
  for (let lat = Math.floor((south - pad) / step) * step; lat <= north + pad; lat += step) {
    features.push({ type: 'Feature', properties: { major: Math.abs(Math.round(lat / step) % 5) === 0 }, geometry: { type: 'LineString', coordinates: [[west - pad, lat], [east + pad, lat]] } });
  }
  return { type: 'FeatureCollection', features };
}

/**
 * Schematic style: no basemap tiles, so no third-party requests and no tile
 * costs. A tile provider can be configured with VITE_BASEMAP_STYLE_URL.
 */
export function schematicStyle(theme: 'dark' | 'light'): StyleSpecification {
  const dark = theme === 'dark';
  return {
    version: 8,
    name: 'MoveAU schematic (Quantari)',
    sources: { graticule: { type: 'geojson', data: graticule() } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': dark ? '#050508' : '#f7f5ef' } },
      {
        id: 'graticule',
        type: 'line',
        source: 'graticule',
        paint: {
          'line-color': dark ? '#d4a017' : '#b8860b',
          'line-opacity': ['case', ['get', 'major'], dark ? 0.16 : 0.22, dark ? 0.07 : 0.1],
          'line-width': ['case', ['get', 'major'], 1, 0.6],
        },
      },
    ],
  };
}

export const BASEMAP_STYLE_URL = (import.meta.env.VITE_BASEMAP_STYLE_URL as string | undefined) || null;
