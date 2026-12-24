import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '@moveau/configuration';
import { IngestionWorker, openStore } from '@moveau/ingestion-worker';
import { CAMERA_FILES, CAMERA_URLS, createCameras } from './cameras';
import { createFoodPlaces } from './food-places';
import { createAccessibleParking } from './accessible-parking';
import { createRoadSigns } from './road-signs';
import { createOfficialLights } from './traffic-lights';
import { createOfflineSigns } from './offline-signs';
import { createOpalDistances, OPAL_DISTANCES_FILE } from './opal-distances';
import { checkProviders, summariseVehicles } from './provider-check';
import { USER_AGENT } from './routing';
import { buildServer, createTomTom } from './server';
import { TOMTOM_PROVIDER_ID, TOMTOM_ROUTING_SKU, TOMTOM_SEARCH_SKU } from './tomtom';
import { loadSuburbs } from './suburbs';
import { createTfnswClient } from './tfnsw';

const config = loadConfig(process.env);
const { store, notices } = await openStore(config);
// The built web app, served at / so the same address is the home-screen web app. WEB_ROOT points elsewhere when a host builds into another folder.
const webRoot = process.env.WEB_ROOT || fileURLToPath(new URL('../../../apps/web/dist', import.meta.url));
// TfNSW's station track distances for Opal fares: downloaded once now, then weekly. The log line is set once the server's logger exists.
let logDistances: (event: Record<string, unknown>) => void = () => undefined;
const opalDistances = config.ENABLE_OPAL_FARE_ESTIMATES
  ? createOpalDistances({ fetch, url: config.OPAL_DISTANCES_URL, file: OPAL_DISTANCES_FILE, now: Date.now, userAgent: USER_AGENT, log: (event) => logDistances(event) })
  : null;
// TfNSW's speed and red-light camera lists for route warnings: the repository copies now, refreshed weekly from the Open Data Hub.
let logCameras: (event: Record<string, unknown>) => void = () => undefined;
const cameras = config.ENABLE_ROUTING ? createCameras({ fetch, urls: CAMERA_URLS, files: CAMERA_FILES, now: Date.now, userAgent: USER_AGENT, log: (event) => logCameras(event) }) : null;
// Every Australian suburb with its postcode, so suburb search answers at once. Without the file, suburbs come from the outside services only.
const suburbs = config.ENABLE_ROUTING ? await loadSuburbs().catch(() => null) : null;
// Places to eat from OpenStreetMap (Overpass), asked for per trip and cached for an hour.
let logFood: (event: Record<string, unknown>) => void = () => undefined;
const foodPlaces = config.ENABLE_FOOD_PLACES ? createFoodPlaces({ fetch, url: config.OVERPASS_URL, now: Date.now, userAgent: USER_AGENT, log: (event) => logFood(event) }) : null;
// Accessible (disabled) bays from OpenStreetMap, the same servers, cached for six hours: no live feed counts them.
let logAccessible: (event: Record<string, unknown>) => void = () => undefined;
const accessibleParking = config.ENABLE_ACCESSIBLE_PARKING && config.DATA_MODE !== 'demo' ? createAccessibleParking({ fetch, url: config.OVERPASS_URL, now: Date.now, userAgent: USER_AGENT, log: (event) => logAccessible(event) }) : null;
// Road signs from OpenStreetMap, the same servers, a 2 km square at a time, kept a day.
let logSigns: (event: Record<string, unknown>) => void = () => undefined;
// In NSW, traffic lights from Transport for NSW's official list, downloaded by the server at start and weekly.
const officialLights = config.ENABLE_ROAD_SIGNS && config.DATA_MODE !== 'demo' ? createOfficialLights({ fetch, userAgent: USER_AGENT, log: (event) => logSigns(event), tfnswKey: config.TFNSW_API_KEY ?? null }) : null;
// The other signs from a file built offline each week (GitHub Actions, Geofabrik's Australia extract); Overpass only until it loads.
const offlineSigns = config.ENABLE_ROAD_SIGNS && config.DATA_MODE !== 'demo' ? createOfflineSigns({ fetch, userAgent: USER_AGENT, log: (event) => logSigns(event) }) : null;
const roadSigns = config.ENABLE_ROAD_SIGNS && config.DATA_MODE !== 'demo' ? createRoadSigns({ fetch, url: config.OVERPASS_URL, now: Date.now, userAgent: USER_AGENT, log: (event) => logSigns(event), official: officialLights, offline: offlineSigns }) : null;
// Refresh taps fetch the live feeds at once through the worker, once it has started.
let worker: IngestionWorker | null = null;
const refreshFeeds = async () => (worker ? worker.refreshNow() : null);
const app = await buildServer({ config, store, storeNotices: notices, logger: true, webRoot, opalDistances, cameras, suburbs, foodPlaces, accessibleParking, roadSigns, refreshFeeds, noteDemand: (kinds) => worker?.noteDemand(kinds) });
logFood = (event) => app.log.info(event);
logAccessible = (event) => app.log.info(event);
logSigns = (event) => app.log.info(event);
void officialLights?.load();
void offlineSigns?.load();
if (config.ENABLE_ROUTING) app.log.info({ event: 'suburbs', loaded: suburbs?.size ?? 0 });
logDistances = (event) => app.log.info(event);
logCameras = (event) => app.log.info(event);
void cameras?.load();
const distancesLoaded = opalDistances?.load() ?? Promise.resolve(null);

if (config.RUN_WORKER_IN_API) worker = new IngestionWorker({ store, config, log: (event) => app.log.info(event) });

const close = async () => {
  worker?.stop();
  await app.close();
  await store.close();
  process.exit(0);
};
process.on('SIGINT', close);
process.on('SIGTERM', close);

await app.listen({ port: config.PORT, host: config.HOST });
// The first fetch of every feed runs once the server is answering, so a slow provider never keeps it from starting;
// polling then carries on from there. When polling pauses while nobody uses the app, nothing is fetched at start-up
// either: the first request for each kind of data fetches it.
const pauses = config.WORKER_IDLE_AFTER_SECONDS > 0;
if (worker && pauses) worker.start();
const firstFetch = worker && !pauses
  ? worker.runAllOnce().then(
      () => worker?.start(true),
      (error: unknown) => {
        app.log.warn({ event: 'ingestion_error', error: error instanceof Error ? error.name : 'Error' });
        worker?.start();
      },
    )
  : Promise.resolve();
// Says whether the web app is being served, and from where, so a missing build shows in the log (folder names only).
const webParent = fileURLToPath(new URL('..', `file://${webRoot}/`));
app.log.info({ event: 'web-app', root: webRoot, served: existsSync(webRoot) && existsSync(`${webRoot}/index.html`), siblings: existsSync(webParent) ? readdirSync(webParent).slice(0, 20) : null });
// Which keys are set, by name only (never a value), so the owner can see that a key added in Render has reached the server.
app.log.info({
  event: 'keys-present',
  keys: Object.entries(config)
    .filter(([name, value]) => /(_API_KEY|_KEY|_SECRET|_TOKEN)$/.test(name) && typeof value === 'string' && value.length > 0)
    .map(([name]) => name)
    .sort(),
});
app.log.info(`MoveAU API ${config.DATA_MODE} mode on http://${config.HOST}:${config.PORT}/api/v1 (store: ${store.kind})`);

// Live and mixed modes: check once that the outside services answer and their answers parse. Counts only in the log.
if (config.PROVIDER_CHECK_AT_START && config.DATA_MODE !== 'demo') {
  const tfnsw = config.TFNSW_API_KEY && config.ENABLE_TFNSW_TRIP_PLANNER ? createTfnswClient({ fetch, apiKey: config.TFNSW_API_KEY, now: Date.now, dailyLimit: 10 }) : null;
  void checkProviders({
    fetch,
    tfnsw,
    // The trip check prices its journeys with the distance table, so it waits for the download.
    rail: async () => {
      await distancesLoaded;
      return opalDistances?.table() ?? null;
    },
    valhallaUrl: config.ENABLE_ROUTING ? config.VALHALLA_URL : null,
    geocoderUrl: config.ENABLE_ROUTING ? config.GEOCODER_URL : null,
    foodPlaces,
    now: Date.now,
    log: (event) => app.log.info(event),
  });
  // TomTom: one route (Central to Town Hall) when it has not answered in the last day, so its status is known without
  // waiting for a driver. At most one request a day from this check; the log has the answer's counts only.
  const tomtom = createTomTom(config, fetch, (event) => app.log.info(event), store);
  if (tomtom) {
    void (async () => {
      // Routing answered today already: nothing to check. (Incident answers do not count: routing is checked on its own.)
      const today = new Date().toISOString().slice(0, 10);
      const routed = (await store.usageSince(today)).some((row) => row.providerId === TOMTOM_PROVIDER_ID && row.sku === TOMTOM_ROUTING_SKU && row.date === today && row.requests > row.failed);
      const tried = (await store.usageSince(today)).filter((row) => row.providerId === TOMTOM_PROVIDER_ID && row.sku === TOMTOM_ROUTING_SKU && row.date === today).reduce((sum, row) => sum + row.failed, 0);
      // At most a few tries a day from this check, so a refusal cannot use up the allowance across restarts.
      if (routed || tried >= 3) return;
      const routes = await tomtom.routes({ lng: 151.2063, lat: -33.8832 }, { lng: 151.2068, lat: -33.8731 }, 0);
      const route = routes[0];
      app.log.info({ event: 'provider-check', check: 'tomtom-route', ok: !!route, routes: routes.length, steps: route?.steps.length ?? 0, points: route?.geometry.length ?? 0, trafficSections: route?.trafficSections?.length ?? 0, trafficDelaySeconds: route?.trafficDelaySeconds ?? null });
    })().catch((error: unknown) => app.log.warn({ event: 'provider-check', check: 'tomtom-route', ok: false, error: error instanceof Error ? (error as { code?: string }).code ?? error.name : 'Error' }));
  }
  // TomTom's place search, the backup for restaurant and place search: one search a day at most from this check, so
  // its status is known before it is needed. The log has counts and kinds only.
  if (tomtom?.searches) {
    void (async () => {
      const today = new Date().toISOString().slice(0, 10);
      if ((await store.usageSince(today)).some((row) => row.providerId === TOMTOM_PROVIDER_ID && row.sku === TOMTOM_SEARCH_SKU && row.date === today)) return;
      const found = await tomtom.search('cafe', { lng: 151.21, lat: -33.87 }, true);
      app.log.info({ event: 'provider-check', check: 'tomtom-search', ok: found.length > 0, results: found.length, withAddress: found.filter((place) => place.address).length, kinds: [...new Set(found.map((place) => place.kind))].slice(0, 5) });
    })().catch((error: unknown) => app.log.warn({ event: 'provider-check', check: 'tomtom-search', ok: false, error: error instanceof Error ? (error as { code?: string }).code ?? error.name : 'Error' }));
  }
  // The vehicle feeds the worker just read: which route codes arrive, so the app's line names can be checked.
  if (worker && !pauses) {
    void firstFetch
      .then(() => store.vehicles({ bbox: null, limit: 20_000 }))
      .then((vehicles) => app.log.info({ event: 'provider-check', ...summariseVehicles(vehicles) }))
      .catch((error: unknown) => app.log.warn({ event: 'provider-check', check: 'vehicle-fields', error: error instanceof Error ? error.name : 'Error' }));
  }
}
