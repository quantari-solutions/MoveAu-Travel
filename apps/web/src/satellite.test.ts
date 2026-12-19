import { describe, expect, it } from 'vitest';
import { applySatellite, SATELLITE_LAYER, satelliteCovers, satelliteNote } from './satellite';

/** Enough of a MapLibre map for the satellite view: a style with layers, and the calls it makes. */
function fakeMap() {
  const layers = [
    { id: 'background', type: 'background' },
    { id: 'landuse', type: 'fill', layout: {} },
    { id: 'road', type: 'line', paint: { 'line-opacity': 1 } },
    { id: 'poi', type: 'symbol', paint: { 'text-color': '#333', 'text-halo-color': '#fff', 'text-halo-width': 1 } },
    { id: 'me-accuracy', type: 'fill' },
  ];
  const sources = new Set<string>();
  const layout: Record<string, Record<string, unknown>> = {};
  const paint: Record<string, Record<string, unknown>> = Object.fromEntries(layers.map((l) => [l.id, { ...((l as { paint?: Record<string, unknown> }).paint ?? {}) }]));
  const added: Array<{ id: string; before?: string }> = [];
  return {
    added, layout, paint, sources,
    getStyle: () => ({ layers }),
    getSource: (id: string) => (sources.has(id) ? {} : undefined),
    addSource: (id: string) => sources.add(id),
    getLayer: (id: string) => (added.some((l) => l.id === id) ? {} : undefined),
    addLayer: (spec: { id: string }, before?: string) => added.push({ id: spec.id, before }),
    removeLayer: (id: string) => added.splice(added.findIndex((l) => l.id === id), 1),
    setLayoutProperty: (id: string, key: string, value: unknown) => ((layout[id] ??= {})[key] = value),
    setPaintProperty: (id: string, key: string, value: unknown) => ((paint[id] ??= {})[key] = value),
    getPaintProperty: (id: string, key: string) => paint[id]?.[key],
  };
}

describe('satellite view', () => {
  it('puts the photo under everything but the background, hides painted land, fades roads and makes labels white with a dark halo', () => {
    const map = fakeMap();
    applySatellite(map as never, true);
    expect(map.added).toEqual([{ id: SATELLITE_LAYER, before: 'landuse' }]);
    expect(map.sources.has('nsw-aerial')).toBe(true);
    expect(map.layout.landuse!.visibility).toBe('none');
    expect(map.layout['me-accuracy']).toBeUndefined(); // the app's own layers are left alone
    expect(map.paint.road!['line-opacity']).toBe(0.55);
    expect(map.paint.poi!['text-color']).toBe('#ffffff');
    expect(map.paint.poi!['text-halo-width']).toBe(1.6);
  });

  it('puts the street map back exactly when switched off', () => {
    const map = fakeMap();
    applySatellite(map as never, true);
    applySatellite(map as never, false);
    expect(map.added).toEqual([]);
    expect(map.layout.landuse!.visibility).toBe('visible');
    expect(map.paint.road!['line-opacity']).toBe(1);
    expect(map.paint.poi).toEqual({ 'text-color': '#333', 'text-halo-color': '#fff', 'text-halo-width': 1 });
  });

  it('says where the photo stops', () => {
    expect(satelliteCovers({ lng: 150.92, lat: -33.69 })).toBe(true);
    expect(satelliteCovers({ lng: 144.96, lat: -37.81 })).toBe(false);
    expect(satelliteNote({ lng: 150.92, lat: -33.69 })).toBeNull();
    expect(satelliteNote({ lng: 144.96, lat: -37.81 })).toContain('New South Wales');
    expect(satelliteNote(null)).toBeNull();
  });
});
