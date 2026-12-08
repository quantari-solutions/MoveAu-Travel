import type { TransportMode } from '@moveau/shared-types';

/**
 * Words for what Transport for NSW's live vehicle feeds send: the line a
 * route code belongs to, how full a vehicle is, and which way it is heading.
 * A code MoveAU doesn't know is shown as the code itself, never guessed.
 */

/**
 * Sydney Trains route codes start with the line's code (for example "BMT_1a").
 * Checked against the live feed on 8 Dec 2026, when these codes arrived: IWL,
 * ESI, APS, WST, CCN, NSN, NTH, SCO, BMT, CMB, SHL, HUN, OLY, and also RTTA,
 * CTY, T3 and T6. RTTA and CTY are not named here because their meaning isn't
 * confirmed; T3 and T6 are shown by number only.
 */
const SYDNEY_TRAINS_LINES: Record<string, string> = {
  APS: 'T8 Airport & South Line',
  BMT: 'Blue Mountains Line',
  CCN: 'Central Coast & Newcastle Line',
  CMB: 'T5 Cumberland Line',
  ESI: 'T4 Eastern Suburbs & Illawarra Line',
  HUN: 'Hunter Line',
  IWL: 'T2 Leppington & Inner West Line',
  NSN: 'T1 North Shore Line',
  NTH: 'T9 Northern Line',
  OLY: 'T7 Olympic Park Line',
  SCO: 'South Coast Line',
  SHL: 'Southern Highlands Line',
  WST: 'T1 Western Line',
};

const MODE_NAME: Record<TransportMode, string> = {
  train: 'Train',
  metro: 'Metro',
  bus: 'Bus',
  ferry: 'Ferry',
  light_rail: 'Light rail',
  coach: 'Coach',
  replacement_bus: 'Replacement bus',
};

export function modeName(mode: TransportMode): string {
  return MODE_NAME[mode] ?? 'Public transport';
}

/** The modes the map can show, in the order of the filter buttons, with their dot colours. */
export const MAP_MODES: Array<{ mode: TransportMode; label: string; colour: string }> = [
  { mode: 'train', label: 'Trains', colour: '#f0c44c' },
  { mode: 'metro', label: 'Metro', colour: '#17a2a2' },
  { mode: 'bus', label: 'Buses', colour: '#3aa6e8' },
  { mode: 'ferry', label: 'Ferries', colour: '#3cb371' },
  { mode: 'light_rail', label: 'Light rail', colour: '#e5484d' },
  { mode: 'coach', label: 'Coaches', colour: '#9b6ad8' },
];

/** A dot's colour for a mode; replacement buses look like coaches. */
export function modeColour(mode: TransportMode): string {
  return MAP_MODES.find((entry) => entry.mode === (mode === 'replacement_bus' ? 'coach' : mode))?.colour ?? '#9aa0ad';
}

/**
 * The line's name from its route code, or null when MoveAU doesn't know the
 * code. Sydney Trains codes are only read for Sydney Trains' own feed: NSW
 * TrainLink uses codes of its own.
 */
export function lineName(mode: TransportMode, routeId: string | null, operator: string | null = null): string | null {
  if (!routeId) return null;
  if (mode === 'train' && operator && operator !== 'Sydney Trains') return null;
  const code = routeId.split(/[_\s-]/)[0]!.toUpperCase();
  if (mode === 'metro') {
    // The live Metro feed sends "SMNW" (Sydney Metro North West), the M1 line.
    if (code === 'SMNW') return 'M1 Metro line';
    const metro = /\bM(\d)\b/i.exec(routeId.replace(/_/g, ' '));
    return metro ? `M${metro[1]} Metro line` : null;
  }
  if (mode === 'train') {
    const numbered = /^T(\d)$/.exec(code);
    if (numbered) return `T${numbered[1]} line`;
    return SYDNEY_TRAINS_LINES[code] ?? null;
  }
  return null;
}

/** GTFS-Realtime occupancy status, in words. */
const OCCUPANCY: Record<string, string> = {
  EMPTY: 'Empty',
  MANY_SEATS_AVAILABLE: 'Many seats free',
  FEW_SEATS_AVAILABLE: 'A few seats free',
  STANDING_ROOM_ONLY: 'Standing room only',
  CRUSHED_STANDING_ROOM_ONLY: 'Very crowded',
  FULL: 'Full',
  NOT_ACCEPTING_PASSENGERS: 'Not taking passengers',
  NOT_BOARDABLE: 'Not taking passengers',
};

/** How full the vehicle is, or null when the feed doesn't say. Numbers (the protobuf enum) are accepted too. */
export function occupancyText(value: string | null): string | null {
  if (!value) return null;
  const names = ['EMPTY', 'MANY_SEATS_AVAILABLE', 'FEW_SEATS_AVAILABLE', 'STANDING_ROOM_ONLY', 'CRUSHED_STANDING_ROOM_ONLY', 'FULL', 'NOT_ACCEPTING_PASSENGERS', 'NO_DATA_AVAILABLE', 'NOT_BOARDABLE'];
  const key = /^\d+$/.test(value) ? (names[Number(value)] ?? '') : value.toUpperCase();
  return OCCUPANCY[key] ?? null;
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** "heading north-east", from a bearing in degrees clockwise from north. */
export function headingText(bearing: number | null): string | null {
  if (bearing === null || !Number.isFinite(bearing)) return null;
  const index = Math.round((((bearing % 360) + 360) % 360) / 45) % 8;
  return `heading ${COMPASS[index]}`;
}

/** km/h from metres per second, or null. */
export function speedKmh(metresPerSecond: number | null): number | null {
  if (metresPerSecond === null || !Number.isFinite(metresPerSecond) || metresPerSecond < 0) return null;
  return Math.round(metresPerSecond * 3.6);
}

/** A key that stays the same for one vehicle across refreshes. */
export function vehicleKey(vehicle: { vehicleId: string | null; tripId: string | null; mode: TransportMode; location: { lng: number; lat: number } }, index: number): string {
  if (vehicle.vehicleId) return `${vehicle.mode}:v:${vehicle.vehicleId}`;
  if (vehicle.tripId) return `${vehicle.mode}:t:${vehicle.tripId}`;
  return `${vehicle.mode}:i:${index}`;
}
