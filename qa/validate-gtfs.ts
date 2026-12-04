import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseGtfs } from '../src/gtfs.ts';

const directory = process.argv[2];
if (!directory) throw new Error('Pass a directory with unpacked, authorised GTFS text tables.');
const names = ['agency.txt', 'stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt',
  'calendar_dates.txt', 'shapes.txt', 'frequencies.txt'];
const inputs = await Promise.all(names.map(async name => {
  const path = resolve(directory, name);
  try {
    if ((await stat(path)).size > 64 * 1024 * 1024) throw new Error(`${name} exceeds this verifier's memory limit.`);
    return [name, await readFile(path, 'utf8')] as const;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [name, undefined] as const;
    throw error;
  }
}));
const { timetable, omittedTrips } = parseGtfs(Object.fromEntries(inputs));
console.log(JSON.stringify({ timeZone: timetable.timeZone, stops: Object.keys(timetable.stops).length,
  trips: timetable.trips.length, omittedTrips: omittedTrips.length, modes: [...new Set(timetable.trips.map(trip => trip.mode))] }, null, 2));
