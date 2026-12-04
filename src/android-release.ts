export const updateRepository = 'quantari-solutions/MoveAu-Travel';
export const androidPackage = 'dev.moveau.integration';
export const updateManifestName = 'moveau-update.json';
const versionPattern = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;
const shaPattern = /^[a-f0-9]{64}$/;
const maxApkBytes = 250 * 1024 * 1024;
const maxManifestBytes = 4096;

export interface InstalledAndroid { packageName: string; version: string; versionCode: number }
export interface AndroidUpdate extends InstalledAndroid {
  file: string;
  bytes: number;
  sha256: string;
}
export type ReleaseResult = { state: 'available'; update: AndroidUpdate }
  | { state: 'up-to-date'; version: string } | { state: 'unpublished' };

export function isReleaseVersion(version: unknown): version is string {
  return typeof version === 'string' && versionPattern.test(version);
}

export function isAndroidVersionCode(code: unknown): code is number {
  return typeof code === 'number' && Number.isSafeInteger(code) && code > 0 && code <= 2_100_000_000;
}

export function compareReleaseVersions(left: string, right: string): number {
  if (!isReleaseVersion(left) || !isReleaseVersion(right)) throw new Error('Release versions must use major.minor.patch.');
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function apkFileName(version: string): string {
  if (!isReleaseVersion(version)) throw new Error('Invalid Android release version.');
  return `MoveAU-Android-${version}.apk`;
}

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid GitHub release data.');
  return value as Record<string, unknown>;
}

function asset(release: Record<string, unknown>, name: string, version: string, max: number) {
  if (!Array.isArray(release.assets)) throw new Error('The GitHub release is missing its Android files.');
  const item = release.assets.map(object).find(value => value.name === name);
  const expectedUrl = `https://github.com/${updateRepository}/releases/download/v${version}/${name}`;
  if (!item || item.state !== 'uploaded' || item.browser_download_url !== expectedUrl
      || typeof item.size !== 'number' || !Number.isSafeInteger(item.size) || item.size < 1 || item.size > max) {
    throw new Error('The GitHub release contains an invalid or missing Android file.');
  }
  return { url: expectedUrl, bytes: item.size, digest: item.digest };
}

export function parseAndroidManifest(value: unknown, version: string, expectedBytes?: number): AndroidUpdate {
  const manifest = object(value);
  if (manifest.schema !== 1 || manifest.packageName !== androidPackage || manifest.version !== version
      || !isAndroidVersionCode(manifest.versionCode) || manifest.file !== apkFileName(version)
      || typeof manifest.sha256 !== 'string' || !shaPattern.test(manifest.sha256)
      || typeof manifest.bytes !== 'number' || !Number.isSafeInteger(manifest.bytes) || manifest.bytes < 1
      || manifest.bytes > maxApkBytes || (expectedBytes !== undefined && manifest.bytes !== expectedBytes)) {
    throw new Error('The Android update manifest failed validation.');
  }
  return { packageName: androidPackage, version, versionCode: manifest.versionCode, file: manifest.file,
    bytes: manifest.bytes, sha256: manifest.sha256 };
}

export async function checkAndroidUpdate(installed: InstalledAndroid, request: typeof fetch = fetch): Promise<ReleaseResult> {
  if (installed.packageName !== androidPackage || !isAndroidVersionCode(installed.versionCode) || !isReleaseVersion(installed.version)) {
    throw new Error('Updates are available for the MoveAU Android release build.');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await request(`https://api.github.com/repos/${updateRepository}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' }, signal: controller.signal,
    });
    if (response.status === 404) return { state: 'unpublished' };
    if (!response.ok) throw new Error('GitHub could not check for updates. Try again later.');
    const release = object(await response.json());
    const version = typeof release.tag_name === 'string' && release.tag_name.startsWith('v') ? release.tag_name.slice(1) : null;
    if (!isReleaseVersion(version) || release.draft !== false || release.prerelease !== false) {
      throw new Error('The latest GitHub release is not a stable MoveAU version.');
    }
    if (compareReleaseVersions(version, installed.version) <= 0) return { state: 'up-to-date', version: installed.version };
    const apk = asset(release, apkFileName(version), version, maxApkBytes);
    const manifestFile = asset(release, updateManifestName, version, maxManifestBytes);
    const manifestResponse = await request(manifestFile.url, { signal: controller.signal });
    if (!manifestResponse.ok) throw new Error('The Android update manifest could not be downloaded.');
    const manifestText = await manifestResponse.text();
    if (manifestText.length > maxManifestBytes) throw new Error('The Android update manifest exceeded its size limit.');
    const update = parseAndroidManifest(JSON.parse(manifestText), version, apk.bytes);
    if (typeof apk.digest === 'string' && apk.digest !== `sha256:${update.sha256}`) {
      throw new Error('GitHub and MoveAU list different checksums for this APK.');
    }
    if (update.versionCode <= installed.versionCode) throw new Error('The new release needs a higher Android version code.');
    return { state: 'available', update };
  } finally {
    clearTimeout(timeout);
  }
}
