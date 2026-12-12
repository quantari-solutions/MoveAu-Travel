/**
 * The MoveAU API, running inside the browser for the shareable prototype.
 *
 * It registers the real route handlers from services/api against an in-memory
 * store filled by the real demo provider and ingestion worker, validates
 * requests with the same JSON schemas and Ajv settings as the Fastify server,
 * and answers the web app's fetch calls to /api/v1. Only demonstration data
 * exists here: no request leaves the page.
 *
 * Admin routes are not included: they need a server-side token. Ask MoveAU
 * runs with the built-in parser only: Claude needs a server-side key.
 */
import Ajv, { type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import { loadConfig } from '@moveau/configuration';
import { createAdapters } from '@moveau/provider-adapters';
import { MemoryStore } from '../../../packages/database/src/memory-store';
import { seedStore, syncAllProviders } from '../../../packages/database/src/seed';
import { ApiError, envelope, type AppContext } from '../../../services/api/src/http';
import { assistantRoutes } from '../../../services/api/src/routes/assistant';
import { costRoutes } from '../../../services/api/src/routes/costs';
import { fuelRoutes } from '../../../services/api/src/routes/fuel';
import { journeyRoutes } from '../../../services/api/src/routes/journeys';
import { tripRoutes } from '../../../services/api/src/routes/trips';
import { parkingRoutes } from '../../../services/api/src/routes/parking';
import { providerRoutes } from '../../../services/api/src/routes/providers';
import { trafficRoutes } from '../../../services/api/src/routes/traffic';
import { transportRoutes } from '../../../services/api/src/routes/transport';
import { IngestionWorker } from '../../../services/ingestion-worker/src/worker';

export const PROTOTYPE_NOTICE = 'Prototype: the MoveAU API runs inside this page on demonstration data. Nothing is sent to a server.';
const API_PREFIX = '/api/v1';

type Part = 'params' | 'querystring' | 'body';
type Handler = (request: FakeRequest, reply: FakeReply) => unknown;
interface RouteSchema {
  params?: object;
  querystring?: object;
  body?: object;
}
interface Route {
  method: 'GET' | 'POST';
  pattern: RegExp;
  keys: string[];
  validators: Partial<Record<Part, ValidateFunction>>;
  handler: Handler;
}
interface FakeRequest {
  params: Record<string, unknown>;
  query: Record<string, unknown>;
  body: unknown;
  headers: Record<string, string>;
}

export interface ApiResult {
  status: number;
  contentType: string;
  body: string;
}

class FakeReply {
  statusCode = 200;
  contentType = 'application/json; charset=utf-8';
  payload: unknown = undefined;
  sent = false;
  code(status: number): this {
    this.statusCode = status;
    return this;
  }
  status(status: number): this {
    return this.code(status);
  }
  header(name: string, value: string): this {
    if (name.toLowerCase() === 'content-type') this.contentType = value;
    return this;
  }
  type(value: string): this {
    this.contentType = value;
    return this;
  }
  send(payload: unknown): this {
    this.payload = payload;
    this.sent = true;
    return this;
  }
}

/** Matches the Fastify server's Ajv options, so the same requests pass or fail. */
function createAjv(): Ajv {
  const ajv = new Ajv({ coerceTypes: 'array', useDefaults: true, removeAdditional: false, allErrors: false, strict: false });
  addFormats(ajv);
  return ajv;
}

export class BrowserApi {
  private readonly routes: Route[] = [];
  private readonly ajv = createAjv();

  constructor(readonly context: AppContext) {
    const app = {
      get: (path: string, options: { schema?: RouteSchema }, handler: Handler) => this.add('GET', path, options, handler),
      post: (path: string, options: { schema?: RouteSchema }, handler: Handler) => this.add('POST', path, options, handler),
    };
    // The route modules only call get and post, so this stands in for the Fastify instance.
    const instance = app as unknown as Parameters<typeof parkingRoutes>[0];
    app.get('/meta', {}, async () =>
      envelope(context, { version: '0.2.0', dataMode: context.config.DATA_MODE, store: 'memory (this browser)', environment: 'prototype' }, [
        'This deployment serves demonstration data, labelled in every response that contains it.',
      ]),
    );
    transportRoutes(instance, context);
    parkingRoutes(instance, context);
    trafficRoutes(instance, context);
    fuelRoutes(instance, context);
    journeyRoutes(instance, context);
    tripRoutes(instance, context);
    providerRoutes(instance, context);
    costRoutes(instance, context);
    assistantRoutes(instance, context, {
      understander: null,
      call: async (method, path, body) => {
        const result = await this.handle(method, path, body === undefined ? undefined : JSON.stringify(body));
        return { status: result.status, body: JSON.parse(result.body) as unknown };
      },
    });
  }

  private add(method: Route['method'], path: string, options: { schema?: RouteSchema }, handler: Handler): void {
    const keys: string[] = [];
    const source = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, (_match, key: string) => {
      keys.push(key);
      return '([^/]+)';
    });
    const validators: Route['validators'] = {};
    for (const part of ['params', 'querystring', 'body'] as const) {
      const schema = options.schema?.[part];
      if (schema) validators[part] = this.ajv.compile(schema);
    }
    this.routes.push({ method, pattern: new RegExp(`^${source}$`), keys, validators, handler });
  }

  /** Handles one request. `path` is relative to /api/v1 and may carry a query string. */
  async handle(method: string, path: string, body?: string, headers: Record<string, string> = {}): Promise<ApiResult> {
    const url = new URL(path, 'http://prototype.invalid');
    if (url.pathname.startsWith('/admin/')) {
      return json(503, { error: { code: 'ADMIN_DISABLED', message: 'Admin tools need the MoveAU server and an admin token. They are not part of this prototype.' } });
    }
    const verb = method.toUpperCase();
    let match: { route: Route; values: string[] } | null = null;
    for (const route of this.routes) {
      const found = route.pattern.exec(url.pathname);
      if (found && route.method === verb) {
        match = { route, values: found.slice(1) };
        break;
      }
    }
    if (!match) return json(404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });

    const query: Record<string, unknown> = {};
    for (const [key, value] of url.searchParams) {
      const existing = query[key];
      query[key] = existing === undefined ? value : Array.isArray(existing) ? [...existing, value] : [existing, value];
    }
    const params = Object.fromEntries(match.route.keys.map((key, index) => [key, decodeURIComponent(match.values[index]!)]));
    let parsedBody: unknown = undefined;
    if (body) {
      try {
        parsedBody = JSON.parse(body);
      } catch {
        return json(400, { error: { code: 'BAD_REQUEST', message: 'Body is not valid JSON.' } });
      }
    }
    const request: FakeRequest = { params, query, body: parsedBody, headers };
    const inputs: Record<Part, unknown> = { params: request.params, querystring: request.query, body: request.body };
    for (const part of ['params', 'querystring', 'body'] as const) {
      const validate = match.route.validators[part];
      if (validate && !validate(inputs[part])) {
        const error = validate.errors?.[0];
        return json(400, { error: { code: 'BAD_REQUEST', message: `${part}${error?.instancePath ?? ''} ${error?.message ?? 'is invalid'}`.trim() } });
      }
    }

    const reply = new FakeReply();
    try {
      const returned = await match.route.handler(request, reply);
      const payload = reply.sent ? reply.payload : returned;
      if (typeof payload === 'string') return { status: reply.statusCode, contentType: reply.contentType, body: payload };
      return json(reply.statusCode, payload);
    } catch (error) {
      if (error instanceof ApiError) return json(error.statusCode, { error: { code: error.code, message: error.message } });
      console.error(error);
      return json(500, { error: { code: 'INTERNAL', message: 'Something went wrong on our side.' } });
    }
  }
}

function json(status: number, payload: unknown): ApiResult {
  return { status, contentType: 'application/json; charset=utf-8', body: JSON.stringify(payload) };
}

export interface StartOptions {
  now?: () => number;
  /** Days of demo parking history behind the charts and arrival estimates. */
  historyDays?: number;
  /** Keep refreshing the demo feeds on their schedule, as the server does. */
  keepRefreshing?: boolean;
}

/** Builds the store and API exactly as the server does in demo mode. */
export async function startBrowserApi(options: StartOptions = {}): Promise<{ api: BrowserApi; stop: () => void }> {
  const now = options.now ?? Date.now;
  const config = loadConfig({ APP_ENV: 'development', DATA_MODE: 'demo' });
  const store = new MemoryStore({ now });
  await syncAllProviders(store);
  await seedStore(store, now(), { historyDays: options.historyDays ?? 28 });
  const worker = new IngestionWorker({ store, config, now, log: () => undefined });
  await worker.runAllOnce();
  if (options.keepRefreshing) worker.start();
  const context: AppContext = { config, store, adapters: createAdapters(), now, storeNotices: [PROTOTYPE_NOTICE] };
  return { api: new BrowserApi(context), stop: () => worker.stop() };
}

/** Routes the page's fetch calls to /api/v1 into the in-page API. Other requests pass through. */
export function installFetch(api: BrowserApi): void {
  const passThrough = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, location.href);
    const at = url.pathname.indexOf(`${API_PREFIX}/`);
    if (at === -1) return passThrough(input, init);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = typeof init?.body === 'string' ? init.body : undefined;
    const result = await api.handle(init?.method ?? 'GET', url.pathname.slice(at + API_PREFIX.length) + url.search, body, headers);
    return new Response(result.body, { status: result.status, headers: { 'Content-Type': result.contentType } });
  };
}
