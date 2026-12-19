import type { FillExtrusionLayerSpecification, SymbolLayerSpecification } from 'maplibre-gl';
import type { LngLat, ParkingZone } from '@moveau/shared-types';
import type { Feature, FeatureCollection, Point, Polygon } from 'geojson';
import { moveAlong } from './liveVehicles';

/**
 * The car park's levels drawn as a stack over its pin in the 3D view, each
 * slab coloured by how full that level is and labelled with its free count,
 * so a driver pulling in sees at a glance which level to head for. The
 * stack is a diagram, not the building's shape: Transport for NSW gives a
 * point and a count per level, not a floor plan, and no source in NSW counts
 * single bays, so the app guides to a level, never to a bay.
 */

export const LEVEL_STACK_SOURCE = 'car-park-levels';
export const LEVEL_STACK_LAYER = 'car-park-levels';
export const LEVEL_LABEL_LAYER = 'car-park-level-labels';
/** Each slab's footprint (metres on a side) and how far apart the levels are (metres). */
const SLAB_METRES = 30;
const LEVEL_METRES = 4;
const SLAB_THICKNESS = 1.2;

export type LevelTone = 'good' | 'warn' | 'bad' | 'neutral';

/** How full a level is, as the colour the app uses everywhere for parking. */
export function levelTone(zone: ParkingZone): LevelTone {
  if (zone.available === null || !zone.capacity) return 'neutral';
  const share = zone.available / zone.capacity;
  return share < 0.05 ? 'bad' : share < 0.2 ? 'warn' : 'good';
}

const COLOURS: Record<LevelTone, string> = { good: '#2ecf8a', warn: '#f0c44c', bad: '#e05252', neutral: '#9aa0ad' };

/**
 * The level with the most free spaces, when the car park reports two or
 * more and at least one has a count: the one to head for. Null when every
 * count is unknown or there is only one zone (then it is the whole car park).
 */
export function bestLevel(zones: ParkingZone[] | undefined): ParkingZone | null {
  if (!zones || zones.length < 2) return null;
  const counted = zones.filter((zone) => zone.available !== null);
  if (!counted.length) return null;
  return counted.reduce((best, zone) => (zone.available! > best.available! ? zone : best));
}

/** The one-line guidance for a driver: where to head and why. */
export function headFor(zones: ParkingZone[] | undefined, approximate: boolean): string | null {
  const best = bestLevel(zones);
  if (!best || best.available === null) return null;
  if (best.available === 0) return 'Every level is reported full right now.';
  const tie = zones!.filter((zone) => zone.available === best.available).length > 1;
  return `Head for ${best.name}: ${approximate ? '~' : ''}${best.available} free${tie ? '' : ', the most of any level'}.`;
}

export const LEVEL_LABEL_SOURCE = 'car-park-level-labels';

/** One label point per level beside the stack's east edge, each a little further north so they climb when the map is tilted towards north. */
export function levelLabels(at: LngLat, zones: ParkingZone[], approximate: boolean): FeatureCollection<Point> {
  const east = moveAlong(at, 90, SLAB_METRES / 2 + 3);
  return {
    type: 'FeatureCollection',
    features: zones.map((zone, index) => {
      const point = moveAlong(east, 0, index * 5 - (zones.length - 1) * 2.5);
      return {
        type: 'Feature',
        properties: { id: zone.id, label: `${zone.name}: ${zone.available === null ? '?' : `${approximate ? '~' : ''}${zone.available}`} free`, order: index, best: zone.id === bestLevel(zones)?.id },
        geometry: { type: 'Point', coordinates: [point.lng, point.lat] },
      };
    }),
  };
}

/** The stack of slabs, lowest level first in the order the provider lists them. */
export function levelStack(at: LngLat, zones: ParkingZone[], approximate: boolean): FeatureCollection<Polygon> {
  const half = SLAB_METRES / 2;
  const corners: Array<[number, number]> = [[half, half], [-half, half], [-half, -half], [half, -half]];
  const ring = corners.map(([north, east]) => {
    const point = moveAlong(moveAlong(at, 0, north), 90, east);
    return [point.lng, point.lat] as [number, number];
  });
  ring.push(ring[0]!);
  const features: Array<Feature<Polygon>> = zones.map((zone, index) => ({
    type: 'Feature',
    properties: {
      id: zone.id,
      name: zone.name,
      label: `${zone.name}: ${zone.available === null ? '?' : `${approximate ? '~' : ''}${zone.available}`} free`,
      colour: COLOURS[levelTone(zone)],
      base: index * LEVEL_METRES,
      top: index * LEVEL_METRES + SLAB_THICKNESS,
      // Labels climb with their level: about 1.3 em a level, read against the slab beside them.
      offset: -index * 1.35,
      best: zone.id === bestLevel(zones)?.id,
    },
    geometry: { type: 'Polygon', coordinates: [ring] },
  }));
  return { type: 'FeatureCollection', features };
}

export function levelStackLayer(): FillExtrusionLayerSpecification {
  return {
    id: LEVEL_STACK_LAYER,
    type: 'fill-extrusion',
    source: LEVEL_STACK_SOURCE,
    minzoom: 14,
    paint: {
      'fill-extrusion-color': ['get', 'colour'],
      'fill-extrusion-height': ['get', 'top'],
      'fill-extrusion-base': ['get', 'base'],
      'fill-extrusion-opacity': 0.85,
    },
  };
}

/** The labels, in the font the basemap style already loads glyphs for (a font the style lacks would draw nothing). */
export function levelLabelLayer(font: string[]): SymbolLayerSpecification {
  return {
    id: LEVEL_LABEL_LAYER,
    type: 'symbol',
    source: LEVEL_LABEL_SOURCE,
    minzoom: 14,
    layout: {
      'text-field': ['get', 'label'],
      'text-size': 13,
      'text-font': font,
      'text-anchor': 'left',
      'text-allow-overlap': true,
      'text-ignore-placement': true,
      'symbol-sort-key': ['get', 'order'],
    },
    paint: {
      'text-color': ['case', ['get', 'best'], '#2ecf8a', '#ffffff'],
      'text-halo-color': '#050508',
      'text-halo-width': 1.6,
    },
  };
}

/** The first text font the style's own labels use, so the level labels can use it too; null when the style draws no text. */
export function styleFont(layers: Array<{ type: string; layout?: Record<string, unknown> }>): string[] | null {
  for (const layer of layers) {
    const font = layer.type === 'symbol' ? layer.layout?.['text-font'] : undefined;
    if (Array.isArray(font) && font.every((item) => typeof item === 'string') && font.length) return font as string[];
  }
  return null;
}
