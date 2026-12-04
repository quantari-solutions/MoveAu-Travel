import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { androidPackage, apkFileName, compareReleaseVersions, isAndroidVersionCode, isReleaseVersion,
  updateManifestName, updateRepository } from '../../src/android-release.ts';

const mobile = fileURLToPath(new URL('../', import.meta.url));
const appPath = join(mobile, 'app.json');
const config = JSON.parse(await readFile(appPath, 'utf8'));
const current = config.expo;
if (current?.android?.package !== androidPackage || !isReleaseVersion(current.version)
    || !isAndroidVersionCode(current.android.versionCode)) throw new Error('Invalid MoveAU Android release configuration.');

const command = process.argv[2];
if (command === 'version') {
  const version = process.argv[3];
  if (!isReleaseVersion(version) || compareReleaseVersions(version, current.version) <= 0 || !isAndroidVersionCode(current.android.versionCode + 1)) {
    throw new Error('Choose a higher version in major.minor.patch format.');
  }
  current.version = version;
  current.android.versionCode++;
  await writeFile(appPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  console.log(`MoveAU v${version}, Android build ${current.android.versionCode}`);
} else if (command === 'check-tag') {
  const tag = process.argv[3];
  if (tag !== `v${current.version}`) throw new Error('The release tag must equal the Android app version prefixed with v.');
  const token = process.env.GH_TOKEN;
  const headers = { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const response = await fetch(`https://api.github.com/repos/${updateRepository}/releases/latest`, { headers, signal: AbortSignal.timeout(15000) });
  if (response.ok) {
    const previous = await response.json();
    const oldVersion = typeof previous.tag_name === 'string' ? previous.tag_name.replace(/^v/, '') : '';
    if (!isReleaseVersion(oldVersion) || compareReleaseVersions(current.version, oldVersion) <= 0) {
      throw new Error('Choose a version newer than the published release.');
    }
    const metadata = previous.assets?.find(item => item.name === updateManifestName);
    const expected = `https://github.com/${updateRepository}/releases/download/v${oldVersion}/${updateManifestName}`;
    if (metadata?.browser_download_url !== expected || metadata.size > 4096) throw new Error('The previous release needs a valid update manifest.');
    const previousManifest = await fetch(expected, { signal: AbortSignal.timeout(15000) });
    if (!previousManifest.ok) throw new Error('Could not verify the previous release version code.');
    const published = await previousManifest.json();
    if (!isAndroidVersionCode(published.versionCode) || published.packageName !== androidPackage || current.android.versionCode <= published.versionCode) {
      throw new Error('The new Android build code must exceed that of the previous release.');
    }
  } else if (response.status !== 404) {
    throw new Error(`Could not verify prior GitHub releases (HTTP ${response.status}).`);
  }
  console.log(`Validated Android release ${tag}`);
} else if (command === 'manifest') {
  const target = resolve(process.argv[3] ?? '');
  if (basename(target) !== apkFileName(current.version)) throw new Error('The APK name must match the release version.');
  const info = await stat(target);
  if (!info.isFile() || info.size <= 0 || info.size > 250 * 1024 * 1024) throw new Error('Invalid Android release APK size.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(target)) hash.update(chunk);
  const manifest = { schema: 1, packageName: androidPackage, version: current.version, versionCode: current.android.versionCode,
    file: basename(target), bytes: info.size, sha256: hash.digest('hex') };
  const path = join(dirname(target), updateManifestName);
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  console.log(`Wrote ${path}`);
} else {
  throw new Error('Use version, check-tag or manifest.');
}
