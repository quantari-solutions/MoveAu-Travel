import type { Map as MapLibreMap } from 'maplibre-gl';
import type { TransportMode } from '@moveau/shared-types';
import { MAP_MODES, modeColour } from './transitLines';

/**
 * The marks for live services on the map: a disc in the kind's colour with
 * the kind's own symbol in it, so a train, a metro, a bus, a ferry, a light
 * rail and a coach can be told apart at a glance, not only by colour. The
 * symbols are the same paths as the app's icons (`components.tsx`), drawn on
 * a small canvas and handed to MapLibre as images; they are added again each
 * time the map's style loads, because a new style drops them.
 */

const PATHS: Record<TransportMode, string> = {
  train: 'M6 4h12a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V6a2 2 0 0 1 2-2zM4 11h16M8 14.5h.01M16 14.5h.01M8 21l1.5-3M16 21l-1.5-3M9 4V2h6v2',
  metro: 'M4 20V8l4 7 4-7 4 7 4-7v12M4 11h16',
  bus: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 10h18M7 14.5h.01M17 14.5h.01M6 18v3M18 18v3',
  coach: 'M3 7h16a2 2 0 0 1 2 2v7H3zM3 12h18M7 16v3M17 16v3M6 7V5h10v2',
  replacement_bus: 'M3 7h16a2 2 0 0 1 2 2v7H3zM3 12h18M7 16v3M17 16v3M6 7V5h10v2',
  ferry: 'M4 17c2 2 4 2 6 0s4-2 6 0 4 2 4 0M6 15l-1-5h14l-1 5M9 10V6h6v4M12 3v3',
  light_rail: 'M7 5h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM5 11h14M9 14h.01M15 14h.01M8 20l1-3M16 20l-1-3M10 5l2-3 2 3',
};

/** The image name for a kind of transport, as the symbol layer looks it up. */
export const vehicleImage = (mode: TransportMode): string => `vehicle-${mode}`;

/** The disc with the symbol, as pixels. Drawn at 2× so it stays crisp on a phone. */
export function drawVehicleIcon(mode: TransportMode, faded = false, size = 44): ImageData | null {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const centre = size / 2;
  ctx.globalAlpha = faded ? 0.5 : 1;
  ctx.beginPath();
  ctx.arc(centre, centre, centre - 2, 0, Math.PI * 2);
  ctx.fillStyle = modeColour(mode);
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#050508';
  ctx.stroke();
  // The 24-unit icon drawn in the middle, a little smaller than the disc. Dark on the light colours, white on the dark ones.
  const scale = (size - 16) / 24;
  ctx.save();
  ctx.translate(8, 8);
  ctx.scale(scale, scale);
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = mode === 'train' ? '#1a1200' : '#ffffff';
  ctx.stroke(new Path2D(PATHS[mode]));
  ctx.restore();
  return ctx.getImageData(0, 0, size, size);
}

/** Adds the icon for every kind of transport (live and faded) to the map, if the style has not got them yet. */
export function addVehicleIcons(map: MapLibreMap): void {
  const modes = [...MAP_MODES.map((entry) => entry.mode), 'replacement_bus' as TransportMode];
  for (const mode of modes) {
    for (const faded of [false, true]) {
      const name = faded ? `${vehicleImage(mode)}-faded` : vehicleImage(mode);
      if (map.hasImage(name)) continue;
      const image = drawVehicleIcon(mode, faded);
      if (image) map.addImage(name, image, { pixelRatio: 2 });
    }
  }
}
