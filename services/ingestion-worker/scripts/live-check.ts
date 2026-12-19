/**
 * Live feed check: calls each real provider once, through the same adapters
 * the ingestion worker uses, and reports what came back.
 *
 * It runs on GitHub's machines (.github/workflows/live-feeds.yml), which can
 * reach the providers. The City of Melbourne sensors need no key and are always
 * checked. Transport for NSW and FuelCheck are checked only when their keys are
 * set as repository secrets; otherwise they are listed as skipped.
 *
 * Keys are never printed: requests are reported by host and path only (no
 * query string, no headers), and any key value that turns up in an error is
 * blanked out before it is written.
 *
 *   npx tsx services/ingestion-worker/scripts/live-check.ts
 */
import { appendFileSync } from 'node:fs';
import { loadConfig } from '@moveau/configuration';
import { createAdapters, type AdapterContext, type FetchResult, type ProviderAdapter } from '@moveau/provider-adapters';

const SECRET_NAMES = ['TFNSW_API_KEY', 'NSW_FUELCHECK_API_KEY', 'NSW_FUELCHECK_API_SECRET'] as const;
const secrets = SECRET_NAMES.map((name) => process.env[name]?.trim() ?? '').filter((value) => value.length >= 4);
const has = (name: (typeof SECRET_NAMES)[number]) => Boolean(process.env[name]?.trim());
const hide = (text: string) => secrets.reduce((out, secret) => out.split(secret).join('***'), text);

const tfnsw = has('TFNSW_API_KEY');
const fuel = has('NSW_FUELCHECK_API_KEY') && has('NSW_FUELCHECK_API_SECRET');
const config = loadConfig({
  APP_ENV: 'test',
  DATA_MODE: 'live',
  TFNSW_API_KEY: process.env.TFNSW_API_KEY,
  NSW_FUELCHECK_API_KEY: process.env.NSW_FUELCHECK_API_KEY,
  NSW_FUELCHECK_API_SECRET: process.env.NSW_FUELCHECK_API_SECRET,
  ENABLE_MELBOURNE_PARKING_SENSORS: 'true',
  ENABLE_TFNSW_CARPARK: String(tfnsw),
  ENABLE_TFNSW_HAZARDS: String(tfnsw),
  ENABLE_TFNSW_VEHICLE_POSITIONS: String(tfnsw),
  ENABLE_NSW_FUELCHECK: String(fuel),
  ENABLE_PAID_APIS: 'false',
  ENABLE_AI_ASSISTANT: 'false',
});

interface Call {
  where: string;
  status: string;
  ms: number;
}
let calls: Call[] = [];

const loggedFetch: typeof fetch = async (input, init) => {
  const raw = input instanceof Request ? input.url : String(input);
  const url = new URL(raw);
  const where = hide(`${url.host}${url.pathname}`);
  const started = performance.now();
  try {
    const response = await fetch(input, init);
    calls.push({ where, status: `${response.status} ${response.statusText}`.trim(), ms: Math.round(performance.now() - started) });
    return response;
  } catch (error) {
    const { message, cause } = error as Error & { cause?: { code?: string; message?: string } };
    const why = [message, cause?.code ?? cause?.message].filter(Boolean).join(': ');
    calls.push({ where, status: `no response (${hide(why).slice(0, 160)})`, ms: Math.round(performance.now() - started) });
    throw error;
  }
};

const count = <T>(items: T[], key: (item: T) => string) =>
  Object.entries(
    items.reduce<Record<string, number>>((tally, item) => {
      const name = key(item);
      tally[name] = (tally[name] ?? 0) + 1;
      return tally;
    }, {}),
  )
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => `${name} ${n}`)
    .join(', ') || 'none';

const minutesAgo = (iso: string | null | undefined, now: number) => {
  if (!iso) return 'unknown';
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  return minutes < 1 ? 'under a minute ago' : `${minutes} min ago`;
};

const newest = (values: Array<string | null | undefined>) =>
  values.filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;

type Summary = string[];

const describe: Record<string, (data: never, now: number) => Summary> = {
  fetchParking: (data: { facilities: Array<{ id: string; name: string }>; occupancy: Array<{ facilityId: string; available: number | null; capacity: number | null; state: string; source: { observedAt: string | null } }> }, now) => {
    const names = new Map(data.facilities.map((facility) => [facility.id, facility.name]));
    const known = data.occupancy.filter((item) => item.available !== null);
    return [
      `${data.facilities.length} places; spaces known for ${known.length}, free spaces ${known.reduce((sum, item) => sum + (item.available ?? 0), 0)}`,
      `States: ${count(data.occupancy, (item) => item.state)}`,
      `Newest reading: ${minutesAgo(newest(data.occupancy.map((item) => item.source.observedAt)), now)}`,
      ...data.occupancy.slice(0, 3).map((item) => `e.g. ${names.get(item.facilityId) ?? item.facilityId}: ${item.available ?? 'unknown'} of ${item.capacity ?? 'unknown'} free (${item.state})`),
    ];
  },
  fetchIncidents: (data: Array<{ title: string; roads: string[]; severity: string; isClosure: boolean; lastUpdatedAt: string | null; ended: boolean }>, now) => [
    `${data.length} incidents; ${data.filter((item) => item.isClosure).length} closures; ${data.filter((item) => item.ended).length} ended`,
    `Severity: ${count(data, (item) => item.severity)}`,
    `Newest update: ${minutesAgo(newest(data.map((item) => item.lastUpdatedAt)), now)}`,
    ...data.slice(0, 3).map((item) => `e.g. ${item.title}${item.roads.length ? ` (${item.roads.join(', ')})` : ''}`),
  ],
  fetchTransport: (data: { vehicles: Array<{ mode: string; state: string; source: { observedAt: string | null } }>; alerts: Array<{ title: string; severity: string }> }, now) => [
    `${data.vehicles.length} vehicles: ${count(data.vehicles, (item) => item.mode)}`,
    `States: ${count(data.vehicles, (item) => item.state)}`,
    `Newest position: ${minutesAgo(newest(data.vehicles.map((item) => item.source.observedAt)), now)}`,
    `${data.alerts.length} service alerts`,
    ...data.alerts.slice(0, 3).map((item) => `e.g. ${item.title} (${item.severity})`),
  ],
  fetchFuel: (data: { stations: Array<{ id: string; name: string }>; prices: Array<{ stationId: string; fuelType: string; centsPerLitre: number; reportedAt: string | null }> }, now) => {
    const names = new Map(data.stations.map((station) => [station.id, station.name]));
    return [
      `${data.stations.length} stations, ${data.prices.length} prices`,
      `Fuels: ${count(data.prices, (item) => item.fuelType)}`,
      `Newest price: ${minutesAgo(newest(data.prices.map((item) => item.reportedAt)), now)}`,
      ...data.prices.slice(0, 3).map((item) => `e.g. ${names.get(item.stationId) ?? item.stationId}: ${item.fuelType} ${item.centsPerLitre} c/L`),
    ];
  },
  fetchTrafficFlow: (data: unknown[]) => [`${data.length} road segments`],
};

const METHODS = ['fetchParking', 'fetchIncidents', 'fetchTransport', 'fetchFuel', 'fetchTrafficFlow'] as const;
const HOW_TO_ENABLE: Record<string, string> = {
  'tfnsw-carpark': 'add TFNSW_API_KEY as a repository secret',
  'tfnsw-hazards': 'add TFNSW_API_KEY as a repository secret',
  'tfnsw-vehicle-positions': 'add TFNSW_API_KEY as a repository secret',
  'nsw-fuelcheck': 'add NSW_FUELCHECK_API_KEY and NSW_FUELCHECK_API_SECRET as repository secrets',
};

const lines: string[] = [`# Live feed check`, '', `Run at ${new Date().toISOString()}. Real providers only; nothing here is demonstration data.`, ''];
let failures = 0;

async function check(adapter: ProviderAdapter) {
  const { descriptor } = adapter;
  const { status, reason } = adapter.configuredStatus(config);
  if (status !== 'CONNECTED') {
    const how = HOW_TO_ENABLE[descriptor.id];
    lines.push(`## ${descriptor.name}`, '', how ? `Skipped: its key is not set. To check it, ${how}.` : `Skipped: ${reason}`, '');
    return;
  }
  for (const method of METHODS) {
    const call = adapter[method] as ((context: AdapterContext) => Promise<FetchResult<unknown>>) | undefined;
    if (!call) continue;
    calls = [];
    const context: AdapterContext = { config, now: () => Date.now(), fetch: loggedFetch };
    const result = await call.call(adapter, context).catch((error: Error): FetchResult<unknown> => ({ ok: false, error: `threw: ${error.message}`, fetchedAt: Date.now(), retryAfterMs: null }));
    lines.push(`## ${descriptor.name}: ${method.replace('fetch', '')}`, '');
    if (result.ok) {
      lines.push('**Worked.**', '', ...describe[method]!(result.data as never, Date.now()).map((line) => `- ${hide(line)}`));
      if (result.rejected) lines.push(`- ${result.rejected} records rejected as malformed`);
      for (const note of result.notes) lines.push(`- Note: ${hide(note)}`);
    } else {
      failures++;
      lines.push(`**Failed:** ${hide(result.error)}`);
    }
    lines.push('', 'Requests:', ...(calls.length ? calls.map((item) => `- ${item.where}: ${item.status}, ${item.ms} ms`) : ['- none made']), '');
  }
}

for (const adapter of createAdapters().filter((item) => !item.descriptor.id.startsWith('moveau-demo'))) {
  await check(adapter);
}
lines.push(failures ? `**${failures} check(s) failed.**` : 'Every provider that was checked worked.');

const report = lines.join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
process.exitCode = failures ? 1 : 0;
