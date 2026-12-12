import { describe, expect, it } from 'vitest';
import { aerialCovers, aerialLayer, aerialSource, buildingSource, carParkBuildings, CAR_PARK_3D, CAR_PARK_3D_CAMERA, CAR_PARK_MAX_ZOOM } from './parking3d';

describe('3D car park view', () => {
  it('finds the building source in a basemap, and none in the schematic style', () => {
    const liberty = { layers: [{ id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water' }, { id: 'building', type: 'fill', source: 'openmaptiles', 'source-layer': 'building' }] };
    expect(buildingSource(liberty as never)).toEqual({ source: 'openmaptiles', sourceLayer: 'building' });
    expect(buildingSource({ layers: [{ id: 'bg', type: 'background' }] } as never)).toBeNull();
  });

  it('lays the NSW aerial photo under the labels for car parks in NSW, and knows where it has none', () => {
    expect(aerialCovers({ lng: 150.87, lat: -33.7 })).toBe(true); // Schofields
    expect(aerialCovers({ lng: 144.96, lat: -37.81 })).toBe(false); // Melbourne
    expect(aerialSource().tiles?.[0]).toBe('https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_Imagery/MapServer/tile/{z}/{y}/{x}');
    expect(aerialSource().attribution).toMatch(/Spatial Services/);
    expect(aerialLayer()).toMatchObject({ type: 'raster', source: 'nsw-aerial' });
    // Close enough to read the painted bays, with room to pinch in further.
    expect(CAR_PARK_3D_CAMERA.zoom).toBeGreaterThanOrEqual(19);
    expect(CAR_PARK_MAX_ZOOM).toBeGreaterThan(CAR_PARK_3D_CAMERA.zoom);
  });

  it('lifts buildings to their mapped height and colours the ones near the car park gold', () => {
    const layer = carParkBuildings({ lng: 151.2, lat: -33.86 }, { source: 'openmaptiles', sourceLayer: 'building' }, 100);
    expect(layer.id).toBe(CAR_PARK_3D);
    expect(layer.type).toBe('fill-extrusion');
    expect(layer['source-layer']).toBe('building');
    expect(layer.paint?.['fill-extrusion-height']).toEqual(['coalesce', ['get', 'render_height'], ['get', 'height'], 6]);
    expect(layer.paint?.['fill-extrusion-color']).toEqual(['case', ['<', ['distance', { type: 'Point', coordinates: [151.2, -33.86] }], 100], '#e8b84a', '#7f8591']);
  });
});
