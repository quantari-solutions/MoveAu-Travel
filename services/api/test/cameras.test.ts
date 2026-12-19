import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { CAMERA_FILES, camerasAlong, createCameras, mobileRoadsAlong, parseCameraCsv, parseCsv, parseMobileCsv, roadKey } from '../src/cameras';
import { cumulativeAlong, type RouteStep } from '../src/routing';

const step = (streetNames: string[], startIndex: number, endIndex: number): RouteStep => ({ instruction: '', spokenBefore: null, spokenAlert: null, spokenAfter: null, type: 8, streetNames, distanceMetres: 0, durationSeconds: 0, startIndex, endIndex });

describe('TfNSW camera lists', () => {
  it('reads quoted CSV fields with commas and line ends', () => {
    expect(parseCsv('a,"b, c",d\r\n1,"say ""hi""",\n')).toEqual([
      ['a', 'b, c', 'd'],
      ['1', 'say "hi"', ''],
    ]);
  });

  it('reads the fixed camera file: every site, two cameras where TfNSW lists two positions, school zones flagged', async () => {
    const cameras = parseCameraCsv(await readFile(CAMERA_FILES.fixed, 'utf8'), 'fixed');
    expect(cameras.length).toBeGreaterThanOrEqual(100);
    const ashfield = cameras.find((camera) => camera.suburb === 'Ashfield')!;
    expect(ashfield).toMatchObject({ kind: 'fixed', schoolZone: true, road: 'Hume Highway, between Murrell Street and Queen Street', location: { lat: -33.890177, lng: 151.127985 } });
    expect(cameras.filter((camera) => camera.suburb === 'Bankstown')).toHaveLength(2);
    expect(cameras.filter((camera) => camera.suburb === 'Auburn' && !camera.schoolZone)).toHaveLength(1);
    // The one row without a suburb or road keeps its position and says the road is not named.
    expect(cameras.find((camera) => camera.location.lat === -29.633739)?.road).toBe('Road not named by TfNSW');
    expect(new Set(cameras.map((camera) => camera.id)).size).toBe(cameras.length);
  });

  it('reads the red-light camera file, including sites with two cameras', async () => {
    const cameras = parseCameraCsv(await readFile(CAMERA_FILES.red_light, 'utf8'), 'red_light');
    expect(cameras.length).toBeGreaterThanOrEqual(200);
    expect(cameras.filter((camera) => camera.suburb === 'Alexandria / Waterloo')).toHaveLength(2);
    expect(cameras.every((camera) => camera.kind === 'red_light')).toBe(true);
  });

  it('reads the mobile camera roads, splitting streets listed together', async () => {
    const roads = parseMobileCsv(await readFile(CAMERA_FILES.mobile, 'utf8'));
    expect(roads.length).toBeGreaterThanOrEqual(600);
    const castlereagh = roads.find((road) => road.street === 'Castlereagh Highway')!;
    expect(castlereagh.suburbs).toContain('Aarons Pass');
    const young = roads.filter((road) => road.suburbs.includes('Young')).map((road) => road.street);
    expect(young).toEqual(expect.arrayContaining(['Boorowa Street', 'Campbell Street', 'Olympic Highway']));
  });

  it('matches road names however they are abbreviated', () => {
    expect(roadKey('Pacific Hwy')).toBe(roadKey('Pacific Highway'));
    expect(roadKey('The Kingsway')).toBe(roadKey('Kingsway'));
    expect(roadKey('M1 Pacific Motorway')).toBe(roadKey('Pacific Mwy'));
    expect(roadKey("O'Riordan St")).toBe('o riordan street');
  });

  it('finds the cameras on a route in the order they are reached, and none off it', () => {
    // East along a street, then north.
    const line: Array<[number, number]> = [
      [151.0, -33.815],
      [151.01, -33.815],
      [151.01, -33.805],
    ];
    const camera = (id: string, lng: number, lat: number) => ({ id, kind: 'fixed' as const, road: id, suburb: '', schoolZone: false, location: { lng, lat } });
    const found = camerasAlong(line, [camera('north', 151.0101, -33.81), camera('east', 151.004, -33.8151), camera('off', 151.004, -33.816)]);
    expect(found.map((item) => item.camera.id)).toEqual(['east', 'north']);
    expect(found[0]!.metresFromRoute).toBeLessThan(15);
    expect(found[1]!.metresAlongRoute).toBeGreaterThan(found[0]!.metresAlongRoute);
  });

  it('marks the stretch of a route on a mobile camera road, joining neighbouring steps', () => {
    const line: Array<[number, number]> = [
      [151.0, -33.815],
      [151.005, -33.815],
      [151.01, -33.815],
      [151.01, -33.81],
    ];
    const along = cumulativeAlong(line);
    const roads = [{ street: 'Church Street', suburbs: ['Parramatta'] }];
    const found = mobileRoadsAlong([step(['Church St'], 0, 1), step(['Church Street'], 1, 2), step(['George Street'], 2, 3)], along, roads);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ street: 'Church Street', suburbs: ['Parramatta'], metresAlongRoute: 0 });
    expect(found[0]!.lengthMetres).toBeGreaterThan(900);
  });

  it('loads the repository copies when the Open Data Hub does not answer, and says so', async () => {
    const log: Record<string, unknown>[] = [];
    const cameras = createCameras({
      fetch: (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
      urls: { fixed: 'https://example.invalid/f', red_light: 'https://example.invalid/r', mobile: 'https://example.invalid/m' },
      files: CAMERA_FILES,
      now: Date.now,
      userAgent: 'test',
      log: (event) => log.push(event),
    });
    const status = await cameras.load();
    expect(status.from).toEqual({ fixed: 'file', red_light: 'file', mobile: 'file' });
    expect(status.failures).toEqual(['fixed_download', 'red_light_download', 'mobile_download']);
    expect(cameras.cameras().length).toBe(status.fixed + status.redLight);
    expect(cameras.mobileRoads().length).toBe(status.mobileRoads);
    expect(log[0]).toMatchObject({ event: 'speed-cameras', fixed: status.fixed });
  });

  it('keeps the file copy when a download is a login page or too short', async () => {
    const cameras = createCameras({
      fetch: (async (url: string) => new Response(url.endsWith('/f') ? '<html>login</html>' : 'SZ?,SUBURB/TOWN,ROAD/S,Cameras,Lat(1),Long(1)\nN,Here,Road,1,-33.9,151.2\n', { status: 200, headers: { 'content-type': url.endsWith('/f') ? 'text/html' : 'text/csv' } })) as unknown as typeof fetch,
      urls: { fixed: 'https://example.invalid/f', red_light: 'https://example.invalid/r', mobile: 'https://example.invalid/m' },
      files: CAMERA_FILES,
      now: Date.now,
      userAgent: 'test',
      log: () => undefined,
    });
    const status = await cameras.load();
    expect(status.from).toEqual({ fixed: 'file', red_light: 'file', mobile: 'file' });
    expect(status.redLight).toBeGreaterThan(100);
  });
});
