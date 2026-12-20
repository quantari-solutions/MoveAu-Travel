import type { FastifyInstance } from 'fastify';
import { envelope, type AppContext } from '../http';

/**
 * The newest test builds of the phone apps, so the apps can offer an update.
 * The build workflows publish them on GitHub: the Android APK with
 * android-version.json on the "android-test" release, and the iPhone build in
 * the SideStore source on the "sideload" release. Both carry the same build
 * number when they come from the same commit.
 */

export interface LatestBuilds {
  android: { version: string; build: number; url: string; sha256: string | null; size: number | null; publishedAt: string | null } | null;
  ios: { version: string; build: number; sourceUrl: string; publishedAt: string | null } | null;
}

interface AndroidManifest {
  version?: unknown;
  build?: unknown;
  url?: unknown;
  sha256?: unknown;
  size?: unknown;
  publishedAt?: unknown;
}

interface SideStoreSource {
  apps?: Array<{ version?: string; versionDate?: string; versions?: Array<{ version?: string; buildVersion?: string; date?: string }> }>;
}

const str = (value: unknown): string | null => (typeof value === 'string' && value.length <= 500 ? value : null);
const int = (value: unknown): number | null => {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number.parseInt(value, 10) : NaN;
  return Number.isInteger(number) && number > 0 ? number : null;
};

export function readAndroid(manifest: AndroidManifest, releaseBase: string): LatestBuilds['android'] {
  const version = str(manifest.version);
  const build = int(manifest.build);
  if (!version || !build) return null;
  const url = str(manifest.url);
  // Only a download from this repository's own release is offered.
  const safeUrl = url && url.startsWith(`${releaseBase}/`) ? url : `${releaseBase}/MoveAU-Test.apk`;
  const sha256 = str(manifest.sha256);
  return { version, build, url: safeUrl, sha256: sha256 && /^[0-9a-f]{64}$/i.test(sha256) ? sha256.toLowerCase() : null, size: int(manifest.size), publishedAt: str(manifest.publishedAt) };
}

export function readSideStore(source: SideStoreSource, sourceUrl: string): LatestBuilds['ios'] {
  const app = source.apps?.[0];
  const latest = app?.versions?.[0];
  const version = latest?.version ?? app?.version;
  const build = int(latest?.buildVersion);
  if (!version || !build) return null;
  return { version, build, sourceUrl, publishedAt: latest?.date ?? app?.versionDate ?? null };
}

export function appUpdateRoutes(app: FastifyInstance, context: AppContext, deps: { fetch: typeof fetch }): void {
  let cached: { at: number; value: LatestBuilds } | null = null;

  const getJson = async (url: string): Promise<unknown> => {
    const response = await deps.fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'MoveAU-server' }, redirect: 'follow', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  };

  app.get(
    '/app/latest',
    { schema: { tags: ['app'], summary: 'The newest iPhone and Android test builds, for in-app updates' } },
    async (request) => {
      const now = context.now();
      if (cached && now - cached.at < 5 * 60_000) return envelope(context, cached.value);
      const repo = context.config.GITHUB_REPORTS_REPO;
      const androidBase = `https://github.com/${repo}/releases/download/android-test`;
      const sourceUrl = `https://github.com/${repo}/releases/download/sideload/source.json`;
      const [android, ios] = await Promise.all([
        getJson(`${androidBase}/android-version.json`).then((body) => readAndroid(body as AndroidManifest, androidBase)),
        getJson(sourceUrl).then((body) => readSideStore(body as SideStoreSource, sourceUrl)),
      ].map((promise) =>
        promise.catch((error: Error) => {
          request.log.warn({ event: 'app-latest', error: error.message });
          return null;
        }),
      ));
      // A failed look-up keeps the last answer rather than saying there is no build.
      const value: LatestBuilds = { android: (android as LatestBuilds['android']) ?? cached?.value.android ?? null, ios: (ios as LatestBuilds['ios']) ?? cached?.value.ios ?? null };
      cached = { at: now, value };
      return envelope(context, value);
    },
  );
}
