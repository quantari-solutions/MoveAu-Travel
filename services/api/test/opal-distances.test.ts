import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createOpalDistances, OPAL_DISTANCES_FILE, railTableFrom, readWorkbook, stationKey } from '../src/opal-distances';
import { estimateOpalFare } from '../src/opal-fares';

/** A minimal .xlsx: a zip of XML parts (CRCs aren't checked by the reader). */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text, 'utf8'));
    const nameBytes = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(Buffer.byteLength(text), 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(Buffer.byteLength(text), 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const shared = ['Station #', 'TSN', 'Station Name', 'Central', 'Town Hall', 'Wynyard', ' -   '];
const s = (index: number) => `t="s"><v>${index}</v>`;
// Laid out like TfNSW's table: a title, the header, then one row per station, distances below the diagonal.
const RAIL_SHEET = `<worksheet><sheetData>
<row r="1"><c r="A1" t="inlineStr"><is><t>Opal Rail Track Distance Matrix (km)</t></is></c></row>
<row r="3"><c r="A3" ${s(0)}</c><c r="B3" ${s(1)}</c><c r="C3" ${s(2)}</c><c r="D3" ${s(3)}</c><c r="E3" ${s(4)}</c><c r="F3" ${s(5)}</c></row>
<row r="4"><c r="A4"><v>17</v></c><c r="B4"><v>200060</v></c><c r="C4" ${s(3)}</c><c r="D4" ${s(6)}</c></row>
<row r="5"><c r="A5"><v>19</v></c><c r="B5"><v>200070</v></c><c r="C5" ${s(4)}</c><c r="D5"><v>1.21</v></c><c r="E5" ${s(6)}</c></row>
<row r="6"><c r="A6"><v>20</v></c><c r="B6" t="str"><v>200080</v></c><c r="C6" ${s(5)}</c><c r="D6"><v>2.0</v></c><c r="E6" t="str"><v>0.79</v></c><c r="F6" ${s(6)}</c></row>
</sheetData></worksheet>`;
const FERRY_SHEET = `<worksheet><sheetData>
<row r="1"><c r="A1" t="inlineStr"><is><t>Wharf #</t></is></c><c r="B1" ${s(1)}</c><c r="C1" ${s(2)}</c><c r="D1" t="inlineStr"><is><t>Manly</t></is></c></row>
<row r="2"><c r="A2"><v>6</v></c><c r="B2"><v>20951</v></c><c r="C2" t="inlineStr"><is><t>Manly</t></is></c></row>
</sheetData></worksheet>`;

const WORKBOOK = zip({
  '[Content_Types].xml': '<Types/>',
  'xl/workbook.xml': '<workbook><sheets><sheet name="Ferry Distance" sheetId="1" r:id="rId1"/><sheet name="Rail Track Distance" sheetId="2" r:id="rId2"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="ws" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="ws" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
  'xl/sharedStrings.xml': `<sst>${shared.map((text) => `<si><t xml:space="preserve">${text}</t></si>`).join('')}</sst>`,
  'xl/worksheets/sheet1.xml': FERRY_SHEET,
  'xl/worksheets/sheet2.xml': RAIL_SHEET,
});

describe('TfNSW’s Opal distance table', () => {
  it('reads the rail grid by station number and by name, both ways round', () => {
    const sheets = readWorkbook(WORKBOOK);
    expect(sheets.map((sheet) => sheet.name)).toEqual(['Ferry Distance', 'Rail Track Distance']);
    const rail = railTableFrom(sheets)!;
    expect(rail.grid).toEqual({ sheet: 'Rail Track Distance', stations: 3, pairs: 3, header: ['Station #', 'TSN', 'Station Name'] });
    const central = { ids: ['2000334', '200060'], name: null, location: null };
    const wynyard = { ids: [], name: 'Wynyard Station, Sydney', location: null };
    const townHall = { ids: ['200070'], name: null, location: null };
    expect(rail.km(central, wynyard)).toBe(2);
    expect(rail.km(wynyard, central)).toBe(2);
    expect(rail.km(townHall, wynyard)).toBe(0.79);
    expect(rail.km(central, { ids: ['1'], name: 'Nowhere', location: null })).toBeNull();
    expect(rail.has(wynyard)).toBe(true);
    // A platform numbered like another station: the name decides.
    const centralPlatform = { ids: ['200070', '200060'], name: 'Central Station, Sydney', location: null };
    expect(rail.km(centralPlatform, wynyard)).toBe(2);
    expect(rail.km({ ids: ['200070'], name: 'Somewhere Else', location: null }, wynyard)).toBeNull();
  });

  it('matches station names the way the planner writes them', () => {
    expect(stationKey('Central Station, Sydney')).toBe('central');
    expect(stationKey('Central')).toBe('central');
    expect(stationKey("St Leonards Station")).toBe('st leonards');
  });

  it('downloads it once, and says so when TfNSW asks for a login instead', async () => {
    const events: Array<Record<string, unknown>> = [];
    let serve: 'login' | 'file' = 'login';
    let calls = 0;
    const fakeFetch = (async () => {
      calls++;
      return serve === 'login'
        ? new Response('<html>Log in</html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
        : new Response(new Uint8Array(WORKBOOK), { status: 200, headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
    }) as typeof fetch;
    let now = 0;
    const distances = createOpalDistances({ fetch: fakeFetch, url: 'https://opendata.example/table.xlsx', now: () => now, userAgent: 'test', log: (event) => events.push(event) });

    expect(await distances.load()).toMatchObject({ ok: false, from: 'download', failure: 'login_required', contentType: 'text/html' });
    expect(distances.table()).toBeNull();
    expect(calls).toBe(1); // not retried straight away

    serve = 'file';
    now += 7 * 3_600_000;
    distances.table(); // due again: loads in the background
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(distances.table()).not.toBeNull();
    expect(events.at(-1)).toMatchObject({ event: 'opal-distances', ok: true, sheets: ['Ferry Distance', 'Rail Track Distance'], grid: { stations: 3, pairs: 3 } });
    // Field names, counts and status only.
    expect(JSON.stringify(events)).not.toMatch(/Central|Wynyard|Town Hall/);
  });

  it('reads a copy kept in the repository before trying to download', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'opal-'));
    const file = join(folder, 'opal-distance-tables.xlsx');
    writeFileSync(file, WORKBOOK);
    let calls = 0;
    const fakeFetch = (async () => {
      calls++;
      return new Response('no', { status: 403 });
    }) as typeof fetch;
    const distances = createOpalDistances({ fetch: fakeFetch, url: 'https://opendata.example/table.xlsx', file, now: () => 0, userAgent: 'test', log: () => undefined });
    expect(await distances.load()).toMatchObject({ ok: true, from: 'file', grid: { stations: 3 } });
    expect(calls).toBe(0);
    // Without the copy, it downloads.
    const missing = createOpalDistances({ fetch: fakeFetch, url: 'https://opendata.example/table.xlsx', file: join(folder, 'missing.xlsx'), now: () => 0, userAgent: 'test', log: () => undefined });
    expect(await missing.load()).toMatchObject({ ok: false, from: 'download', failure: 'login_required', status: 403 });
  });
});

describe('the copy of TfNSW’s workbook kept in the repository', () => {
  // services/api/data/opal-distance-tables.xlsx: "Open Data Opal Distance Tables and Opal Fare Values", 17 June 2026.
  const rail = railTableFrom(readWorkbook(readFileSync(fileURLToPath(OPAL_DISTANCES_FILE))))!;
  const station = (ids: string[], name: string) => ({ ids, name, location: null });
  const CENTRAL = station(['2000334', '200060'], 'Central Station');

  it('reads the 2026 track distances, not the older Rail sheet', () => {
    expect(rail.grid).toMatchObject({ sheet: '2026 New Rail Track Distance', stations: 322 });
    expect(rail.grid.pairs).toBeGreaterThan(50_000);
  });

  it('gives the distances TfNSW prints, by station number and by name', () => {
    expect(rail.km(CENTRAL, station(['215020'], 'Parramatta Station'))).toBe(23.04);
    expect(rail.km(station([], 'Gosford Station'), CENTRAL)).toBe(71.96);
    expect(rail.km(CENTRAL, station(['202020'], 'Domestic Airport Station'))).toBe(6.63);
    expect(rail.km(CENTRAL, station(['2155384'], 'Tallawong Station'))).toBe(45.21);
  });

  it('prices a train trip exactly from it', () => {
    const tuesday8am = Date.parse('2026-12-07T21:00:00Z');
    const parramatta = { ids: ['2150335', '215020'], name: 'Parramatta Station', location: { lat: -33.817, lng: 151.0045 } };
    const fare = estimateOpalFare([{ mode: 'rail', notOpal: null, stockton: false, startAt: tuesday8am, endAt: tuesday8am + 25 * 60_000, from: { ...CENTRAL, location: { lat: -33.8832, lng: 151.2063 } }, to: parramatta, pathKm: null }], rail)!;
    expect(fare).toMatchObject({ minCents: 620, maxCents: 620 });
    expect(fare.explanation).toMatch(/23 km by TfNSW's track distance table, peak: \$6\.20/);
  });
});
