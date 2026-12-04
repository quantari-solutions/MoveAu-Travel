import { test } from 'node:test';
import assert from 'node:assert/strict';
import { androidPackage, apkFileName, checkAndroidUpdate, compareReleaseVersions, parseAndroidManifest, updateRepository } from '../src/android-release.ts';

const installed = { packageName: androidPackage, version: '0.1.0', versionCode: 1 };
const next = { schema: 1, packageName: androidPackage, version: '0.2.0', versionCode: 2,
  file: apkFileName('0.2.0'), sha256: 'a'.repeat(64), bytes: 10000 };
const url = (name: string) => `https://github.com/${updateRepository}/releases/download/v0.2.0/${name}`;
const release = {
  tag_name: 'v0.2.0', draft: false, prerelease: false,
  assets: [
    { name: next.file, state: 'uploaded', browser_download_url: url(next.file), size: next.bytes, digest: `sha256:${next.sha256}` },
    { name: 'moveau-update.json', state: 'uploaded', browser_download_url: url('moveau-update.json'), size: 280 },
  ],
};

function fake(releaseData: unknown = release, manifest: unknown = next) {
  const requests: string[] = [];
  const fetch = async (input: string | URL | Request) => {
    requests.push(String(input));
    return Response.json(requests.length === 1 ? releaseData : manifest);
  };
  return { fetch, requests };
}

test('Android validates the canonical GitHub assets before offering an update', async () => {
  const mock = fake();
  const result = await checkAndroidUpdate(installed, mock.fetch);
  assert.equal(result.state, 'available');
  if (result.state === 'available') {
    assert.equal(result.update.versionCode, 2);
    assert.equal(result.update.sha256, next.sha256);
  }
  assert.equal(mock.requests[1], url('moveau-update.json'));
});

test('Android avoids requesting update assets for older or absent releases', async () => {
  const mock = fake({ ...release, tag_name: 'v0.0.9' });
  assert.equal((await checkAndroidUpdate(installed, mock.fetch)).state, 'up-to-date');
  assert.equal(mock.requests.length, 1);
  assert.equal((await checkAndroidUpdate(installed, async () => new Response(null, { status: 404 }))).state, 'unpublished');
});

test('Android rejects an APK with a mismatched package name or version code', async () => {
  await assert.rejects(checkAndroidUpdate(installed, fake(release, { ...next, packageName: 'invalid.package' }).fetch), /manifest/);
  await assert.rejects(checkAndroidUpdate(installed, fake(release, { ...next, versionCode: 1 }).fetch), /higher Android version code/);
  assert.throws(() => parseAndroidManifest({ ...next, versionCode: 2_100_000_001 }, '0.2.0'), /manifest/);
});

test('Android rejects a release with altered checksums, untrusted asset links or missing files', async () => {
  await assert.rejects(checkAndroidUpdate(installed, fake(release, { ...next, sha256: 'b'.repeat(64) }).fetch), /different checksums/);
  const untrusted = { ...release, assets: [{ ...release.assets[0], browser_download_url: 'https://example.test/MoveAU.apk' }, release.assets[1]] };
  await assert.rejects(checkAndroidUpdate(installed, fake(untrusted).fetch), /invalid or missing Android file/);
  const missing = { ...release, assets: [release.assets[0]] };
  await assert.rejects(checkAndroidUpdate(installed, fake(missing).fetch), /invalid or missing Android file/);
});

test('Android version handling rejects incomplete versions and compares numeric components', async () => {
  assert.ok(compareReleaseVersions('0.10.0', '0.9.9') > 0);
  assert.throws(() => apkFileName('0.1.0-beta'), /Invalid Android release version/);
  await assert.rejects(checkAndroidUpdate(installed, fake({ ...release, prerelease: true }).fetch), /not a stable MoveAU version/);
});
