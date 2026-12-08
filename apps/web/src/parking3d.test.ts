import { describe, expect, it } from 'vitest';
import { buildingSource, carParkBuildings, CAR_PARK_3D } from './parking3d';

describe('3D car park view', () => {
  it('finds the building source in a basemap, and none in the schematic style', () => {
    const liberty = { layers: [{ id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water' }, { id: 'building', type: 'fill', source: 'openmaptiles', 'source-layer': 'building' }] };
    expect(buildingSource(liberty as never)).toEqual({ source: 'openmaptiles', sourceLayer: 'building' });
    expect(buildingSource({ layers: [{ id: 'bg', type: 'background' }] } as never)).toBeNull();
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
