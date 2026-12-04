import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { answer, type LocationUse } from './engine.ts';
import { fixtureClock, fixtureProviders, type FixtureScenario } from './fixtures.ts';
import { approvedSpendAud, costRegister, monthlyProjections } from './finance.ts';
import { incidentAdapter, liveProviders, melbourneParkingAdapter } from './live.ts';
import { jurisdictions, preferences, record, type Jurisdiction } from './model.ts';
import { ParkingInputError, partnerParking } from './partner-parking.ts';
import { coordinate } from './spatial.ts';
import { MINUTE } from './time.ts';

const scenarios: FixtureScenario[] = ['normal', 'disrupted', 'unavailable'];
const webFiles: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/map.js': ['map.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
const limit = 32 * 1024;

class RequestError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

async function jsonBody(request: IncomingMessage) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw new RequestError('Use application/json.', 415);
  if (Number(request.headers['content-length'] ?? 0) > limit) throw new RequestError('Request is too large.', 413);
  const stream = request.iterator({ destroyOnReturn: false });
  let bytes = 0;
  const parts: Buffer[] = [];
  for await (const data of stream) {
    const part = Buffer.isBuffer(data) ? data : Buffer.from(data);
    bytes += part.length;
    if (bytes > limit) { request.resume(); throw new RequestError('Request is too large.', 413); }
    parts.push(part);
  }
  try { return record(JSON.parse(Buffer.concat(parts).toString('utf8'))); }
  catch { throw new RequestError('Invalid JSON request.', 400); }
}

function allowedLocation(data: Record<string, unknown>): LocationUse | null {
  if (data.location === undefined || data.location === null) return null;
  if (data.locationConsent !== true) throw new RequestError('Location requires an explicit one-time permission.', 400);
  const raw = record(data.location);
  const point = coordinate(raw.coordinate);
  if (!point || point[0] < 110 || point[0] > 156 || point[1] < -45 || point[1] > -9
      || typeof raw.jurisdiction !== 'string' || !Object.hasOwn(jurisdictions, raw.jurisdiction)) {
    throw new RequestError('Location and jurisdiction must be in the Australian service area.', 400);
  }
  return { coordinate: point, jurisdiction: raw.jurisdiction as Jurisdiction };
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

function securityHeaders(response: ServerResponse) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Permissions-Policy', 'geolocation=(self), microphone=(self), camera=()');
  response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' https://tile.openstreetmap.org; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
}

export function makeServer(options: {
  now?: () => number;
  provider?: ReturnType<typeof incidentAdapter>;
  melbourne?: ReturnType<typeof melbourneParkingAdapter>;
  partner?: ReturnType<typeof partnerParking>;
  requestLimit?: number;
} = {}) {
  const now = options.now ?? Date.now;
  const provider = options.provider ?? incidentAdapter({
    enabled: process.env.MOVEAU_TFNSW_HAZARDS_ENABLED === 'true', key: process.env.TFNSW_API_KEY ?? '',
    dailyCap: Number(process.env.MOVEAU_TFNSW_DAILY_REQUEST_LIMIT ?? 0),
  });
  const melbourne = options.melbourne ?? melbourneParkingAdapter(process.env.MOVEAU_MELBOURNE_PARKING_ENABLED === 'true');
  const partner = options.partner ?? partnerParking(process.env.MOVEAU_PARKING_OPERATOR_ID, process.env.MOVEAU_PARKING_OPERATOR_TOKEN);
  const real = liveProviders(provider, melbourne);
  const publicParking = real.parking.bind(real);
  real.parking = async (centre, at) => {
    const operator = partner.nearby(centre, at);
    const other = await publicParking(centre, at);
    if (!operator.data) return other;
    if (!other.data) return operator;
    return { data: [...other.data, ...operator.data], source: other.source, issue: other.issue };
  };
  let requests = 0;
  let window = now();
  return createServer({ requestTimeout: 10000, headersTimeout: 5000, maxHeaderSize: 8192 }, async (request, response) => {
    securityHeaders(response);
    const port = request.socket.localPort;
    const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
    const host = request.headers.host;
    if (!host || !hosts.has(host) || (request.headers.origin && request.headers.origin !== `http://${host}`)) {
      return json(response, 403, { error: 'Use the local MoveAU origin.' });
    }
    const path = request.url ?? '';
    const moment = now();
    try {
      if (path === '/health' && request.method === 'GET') return json(response, 200, {
        local: true, fixtureClock, tfnswIncidents: provider.status(moment), melbourneParking: melbourne.status(), jurisdictions,
      });
      if (path === '/api/costs' && request.method === 'GET') return json(response, 200, {
        approvedSpendAud, billedAud: null, models: monthlyProjections(), register: costRegister(), tfnswIncidents: provider.status(moment),
      });
      if ((path === '/api/agent' || path === '/api/operator/parking') && request.method === 'POST') {
        if (moment - window >= MINUTE) { requests = 0; window = moment; }
        if (++requests > (options.requestLimit ?? 30)) {
          response.setHeader('Retry-After', '60');
          return json(response, 429, { error: 'Local request limit reached. Try again in a minute.' });
        }
        if (path === '/api/operator/parking') {
          if (!partner.status().configured) return json(response, 404, { error: 'Operator intake is disabled.' });
          if (!partner.authorize(request.headers.authorization)) return json(response, 401, { error: 'Operator credential required.' });
          const report = await jsonBody(request);
          const result = partner.accept(report, moment);
          return json(response, result.duplicate ? 200 : 201, result);
        }
        const data = await jsonBody(request);
        const turns: unknown = data.turns;
        if (!Array.isArray(turns) || !turns.length || turns.length > 40
            || turns.some(turn => typeof turn !== 'string' || !turn.trim() || turn.length > 350)) {
          throw new RequestError('Send between 1 and 40 messages of up to 350 characters each.', 400);
        }
        let saved;
        let location;
        try { saved = preferences(data.preferences); location = allowedLocation(data); }
        catch (error) { throw new RequestError((error as Error).message, 400); }
        if (data.environment !== 'fixture' && data.environment !== 'live') throw new RequestError('Select fixture or live provider mode.', 400);
        const scenario = data.scenario ?? 'normal';
        if (!scenarios.includes(scenario as FixtureScenario)) throw new RequestError('Unknown fixture scenario.', 400);
        const fixture = data.environment === 'fixture';
        return json(response, 200, await answer(turns, saved, fixture ? fixtureProviders(scenario as FixtureScenario) : real,
          fixture ? fixtureClock : moment, location));
      }
      if (Object.hasOwn(webFiles, path) && request.method === 'GET') {
        const [name, mime] = webFiles[path];
        const file = await readFile(new URL(`../web/${name}`, import.meta.url));
        response.writeHead(200, { 'content-type': mime });
        response.end(file);
        return;
      }
      return json(response, 404, { error: 'This endpoint is unavailable.' });
    } catch (error) {
      if (error instanceof RequestError || error instanceof ParkingInputError) return json(response, error.status, { error: error.message });
      return json(response, 500, { error: 'MoveAU could not process this request.' });
    }
  });
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4173);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT must be between 1024 and 65535.');
  makeServer().listen(port, '127.0.0.1', () => console.log(`MoveAU test surface at http://127.0.0.1:${port}`));
}
