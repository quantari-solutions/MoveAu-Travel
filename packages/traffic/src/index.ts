import type { CongestionLevel, IncidentCategory, LngLat, SourceInfo, TrafficIncident } from '@moveau/shared-types';

/**
 * Congestion from the ratio of current speed to free-flow speed.
 * Thresholds are a documented MoveAU choice (ADR-007), not a provider standard.
 */
export function congestionLevel(currentSpeedKmh: number | null, freeFlowSpeedKmh: number | null): CongestionLevel {
  if (currentSpeedKmh === null || freeFlowSpeedKmh === null || freeFlowSpeedKmh <= 0 || currentSpeedKmh < 0) return 'UNKNOWN';
  const ratio = currentSpeedKmh / freeFlowSpeedKmh;
  if (ratio >= 0.85) return 'FREE_FLOW';
  if (ratio >= 0.65) return 'MODERATE';
  if (ratio >= 0.45) return 'SLOW';
  if (ratio >= 0.25) return 'HEAVY';
  return 'SEVERE';
}

/**
 * Colour plus a non-colour cue for every level, so the map works for
 * colour-blind users. Grey means "no data", not "no traffic".
 */
export const CONGESTION_STYLE: Record<CongestionLevel, { colour: string; dash: number[]; symbol: string; label: string }> = {
  FREE_FLOW: { colour: '#2ecf8a', dash: [], symbol: '●', label: 'Flowing normally' },
  MODERATE: { colour: '#e8d44d', dash: [6, 2], symbol: '◆', label: 'Moderate congestion' },
  SLOW: { colour: '#f08a24', dash: [4, 2], symbol: '▲', label: 'Slow traffic' },
  HEAVY: { colour: '#e05252', dash: [2, 2], symbol: '■', label: 'Heavy congestion' },
  SEVERE: { colour: '#8b0f1a', dash: [1, 2], symbol: '✖', label: 'Severe congestion' },
  UNKNOWN: { colour: '#7a7f8f', dash: [1, 4], symbol: '?', label: 'Traffic data unavailable' },
};

const EARTH_RADIUS_METRES = 6_371_008.8;
export function distanceMetres(a: LngLat, b: LngLat): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Drop ended incidents, incidents whose provider end time has passed, and
 * incidents the provider has not listed for `maxSilenceHours`. The provider's
 * open list is trusted: week-long roadworks nobody has edited are still
 * current while each fetch still lists them.
 */
export function activeIncidents(incidents: TrafficIncident[], now: number, maxSilenceHours = 24): TrafficIncident[] {
  return incidents.filter((incident) => {
    if (incident.ended) return false;
    if (incident.expectedClearanceAt && Date.parse(incident.expectedClearanceAt) < now) return false;
    // Silence is judged by when MoveAU last received the incident, not by when the provider last edited it.
    const received = incident.sources.map((source) => Date.parse(source.ingestedAt)).filter(Number.isFinite);
    return received.length === 0 || now - Math.max(...received) <= maxSilenceHours * 3600_000;
  });
}

export interface DedupeOptions {
  /** Same incident if within this distance... */
  maxDistanceMetres: number;
  /** ...and started within this time of each other... */
  maxStartGapMinutes: number;
}

export const DEFAULT_DEDUPE: DedupeOptions = { maxDistanceMetres: 250, maxStartGapMinutes: 45 };

const COMPATIBLE: Partial<Record<IncidentCategory, IncidentCategory[]>> = {
  crash: ['hazard', 'closure', 'breakdown'],
  breakdown: ['hazard', 'crash'],
  hazard: ['crash', 'breakdown', 'flooding', 'fire'],
  closure: ['crash', 'roadworks', 'flooding', 'fire', 'major_event'],
  roadworks: ['closure'],
  flooding: ['hazard', 'closure'],
  fire: ['hazard', 'closure'],
  major_event: ['closure'],
};

function sameKind(a: IncidentCategory, b: IncidentCategory): boolean {
  return a === b || (COMPATIBLE[a]?.includes(b) ?? false);
}

const SEVERITY_RANK = { unknown: 0, minor: 1, moderate: 2, major: 3 } as const;

/**
 * Merge government and commercial records that describe the same event, using
 * provider IDs first, then spatial proximity, start time and category.
 * Government sources win for wording; the merged record keeps every source.
 */
export function dedupeIncidents(incidents: TrafficIncident[], options: DedupeOptions = DEFAULT_DEDUPE): TrafficIncident[] {
  const merged: TrafficIncident[] = [];
  const ordered = [...incidents].sort((a, b) => govFirst(a) - govFirst(b));
  for (const incident of ordered) {
    const match = merged.find((existing) => {
      if (existing.sourceRecordIds.some((id) => incident.sourceRecordIds.includes(id))) return true;
      if (!sameKind(existing.category, incident.category)) return false;
      if (distanceMetres(existing.location, incident.location) > options.maxDistanceMetres) return false;
      const a = existing.startedAt ? Date.parse(existing.startedAt) : null;
      const b = incident.startedAt ? Date.parse(incident.startedAt) : null;
      if (a !== null && b !== null && Math.abs(a - b) > options.maxStartGapMinutes * 60_000) return false;
      return true;
    });
    if (!match) {
      merged.push({ ...incident, sourceRecordIds: [...incident.sourceRecordIds], sources: [...incident.sources], roads: [...incident.roads] });
      continue;
    }
    match.sourceRecordIds = [...new Set([...match.sourceRecordIds, ...incident.sourceRecordIds])];
    match.sources = [...match.sources, ...incident.sources];
    match.roads = [...new Set([...match.roads, ...incident.roads])];
    match.isClosure = match.isClosure || incident.isClosure;
    if (SEVERITY_RANK[incident.severity] > SEVERITY_RANK[match.severity]) match.severity = incident.severity;
    if (incident.lastUpdatedAt && (!match.lastUpdatedAt || incident.lastUpdatedAt > match.lastUpdatedAt)) match.lastUpdatedAt = incident.lastUpdatedAt;
    match.expectedClearanceAt ??= incident.expectedClearanceAt;
    match.description ??= incident.description;
    match.direction ??= incident.direction;
  }
  return merged;
}

function govFirst(incident: TrafficIncident): number {
  return incident.sources.some((source) => isGovernment(source)) ? 0 : 1;
}

function isGovernment(source: SourceInfo): boolean {
  return /tfnsw|transport for nsw|vicroads|transport victoria|qldtraffic|main roads|traffic sa|government/i.test(`${source.providerId} ${source.providerName}`);
}
