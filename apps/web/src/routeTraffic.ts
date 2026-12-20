import type { FeatureCollection } from 'geojson';
import type { Route, RouteTrafficSection } from './api';

/** The colour of a slow stretch: closures dark red, then red, orange and amber by how slow (Google Maps' order). */
export function trafficColour(section: Pick<RouteTrafficSection, 'kind' | 'magnitude'>): string {
  if (section.kind === 'closure') return '#8b1a1a';
  return section.magnitude >= 3 ? '#d0453f' : section.magnitude === 2 ? '#e8702a' : '#f2a33a';
}

/** The route's slow stretches as coloured lines; none when the router gave no traffic (unknown, never clear). */
export function trafficFeatures(route: Pick<Route, 'geometry' | 'trafficSections'> | undefined): FeatureCollection['features'] {
  if (!route?.trafficSections?.length) return [];
  return route.trafficSections
    .map((section) => ({ section, line: route.geometry.slice(section.startIndex, section.endIndex + 1) }))
    .filter(({ line }) => line.length >= 2)
    .map(({ section, line }) => ({ type: 'Feature' as const, properties: { colour: trafficColour(section) }, geometry: { type: 'LineString' as const, coordinates: line } }));
}
