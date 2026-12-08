/**
 * Writes the SideStore source for MoveAU's test builds (see docs/mobile/SIDESTORE.md).
 *
 * A SideStore source is a JSON file at a public address. SideStore reads it to
 * install MoveAU and to offer updates. Before it installs a build, SideStore checks
 * the downloaded app against the source: the bundle ID, the version and build
 * number, the file size and its SHA-256. So every one of those values comes from
 * the built app and the .ipa itself, never from a hand-written file.
 *
 * SideStore offers an update only when the version (major.minor.patch) goes up,
 * so each build needs a higher version: the workflow sets it to 0.2.<build number>.
 *
 * Run by .github/workflows/ios-sideload.yml on a Mac, after the build:
 *   tsx apps/web/scripts/sideload-source.ts --info-plist Info.json --ipa MoveAU.ipa \
 *     --download-url https://… --icon-url https://… --notes "…" --out source.json
 * where Info.json is the built app's Info.plist converted with `plutil -convert json`,
 * and --entitlements (optional) is the app's signature entitlements, also as JSON.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export const SOURCE_TINT = '#f0c44c';

export interface SideloadBuild {
  /** The built app's Info.plist, with Xcode's build settings filled in. */
  infoPlist: Record<string, unknown>;
  /** Entitlement names in the app's signature. An unsigned build has none: SideStore signs it. */
  entitlements: string[];
  ipaSize: number;
  ipaSha256: string;
  downloadURL: string;
  iconURL: string;
  date: Date;
  /** What changed, shown in SideStore's version history. */
  notes: string;
  /** The MoveAU server the app was built to use, or null when the app runs on its built-in demonstration data. */
  apiBase?: string | null;
}

/** ISO 8601 without fractional seconds: SideStore's source reader does not accept milliseconds. */
export const sourceDate = (date: Date): string => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

const text = (plist: Record<string, unknown>, key: string): string => {
  const value = plist[key];
  if (typeof value !== 'string' || value === '') throw new Error(`Info.plist has no ${key}`);
  // An unexpanded $(…) means the plist was read from the project, not from the built app.
  if (value.includes('$(')) throw new Error(`Info.plist ${key} is not filled in (${value}): read the built app's Info.plist`);
  return value;
};

/** Every NS…UsageDescription in Info.plist. SideStore refuses a build that asks for one the source does not list. */
export const privacyPermissions = (plist: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(plist)
      .filter((entry): entry is [string, string] => /^NS[A-Za-z]+UsageDescription$/.test(entry[0]) && typeof entry[1] === 'string')
      .sort(([a], [b]) => a.localeCompare(b)),
  );

// SideStore 0.5 and older read permissions in this older form. Newer versions read appPermissions.
const LEGACY_PERMISSION_TYPES: Record<string, string> = {
  NSMicrophoneUsageDescription: 'microphone',
  NSSpeechRecognitionUsageDescription: 'speech-recognition',
  NSLocationWhenInUseUsageDescription: 'location',
};

export function buildSource(build: SideloadBuild) {
  const plist = build.infoPlist;
  const bundleIdentifier = text(plist, 'CFBundleIdentifier');
  const version = text(plist, 'CFBundleShortVersionString');
  const buildVersion = text(plist, 'CFBundleVersion');
  const minOSVersion = text(plist, 'MinimumOSVersion');
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Version ${version} must be major.minor.patch, or SideStore cannot tell it is newer`);
  if (!/^[0-9a-f]{64}$/.test(build.ipaSha256)) throw new Error('The SHA-256 must be 64 lowercase hex digits');
  if (!Number.isInteger(build.ipaSize) || build.ipaSize <= 0) throw new Error('The .ipa size must be a positive number of bytes');

  const privacy = privacyPermissions(plist);
  const date = sourceDate(build.date);
  const name = typeof plist.CFBundleDisplayName === 'string' && plist.CFBundleDisplayName ? plist.CFBundleDisplayName : 'MoveAU';
  const demo = build.apiBase
    ? 'This test build gets live parking, fuel, traffic and transport data from the MoveAU test server where a provider is connected. Everything else is demonstration data, labelled DEMO in the app. It is a test build, so don\'t rely on it for travel decisions.'
    : 'This test build runs on demonstration data inside the app. Nothing in it is live, so don\'t use it for travel decisions.';

  return {
    name: 'MoveAU test builds',
    identifier: 'dev.moveau.sideload',
    subtitle: 'Quantari Solutions',
    description: `Test builds of MoveAU, the Australian travel app by Quantari Solutions, for SideStore. ${demo}`,
    iconURL: build.iconURL,
    tintColor: SOURCE_TINT,
    apps: [
      {
        name,
        bundleIdentifier,
        developerName: 'Quantari Solutions',
        subtitle: 'Trips, parking, fuel and traffic in one place.',
        localizedDescription: [
          'MoveAU plans a trip from one place to another and briefs you on it: every way to get there with its travel time, train and Metro disruptions, road incidents, the cheapest fuel on the way, something to eat that suits you, and parking near where you are going.',
          'Ask MoveAU by typing or by voice.',
          demo,
        ].join('\n\n'),
        iconURL: build.iconURL,
        tintColor: SOURCE_TINT,
        category: 'utilities',
        screenshots: [],
        versions: [
          {
            version,
            buildVersion,
            date,
            localizedDescription: build.notes,
            downloadURL: build.downloadURL,
            size: build.ipaSize,
            sha256: build.ipaSha256,
            minOSVersion,
          },
        ],
        appPermissions: { entitlements: [...build.entitlements].sort(), privacy },
        // The same version again, in the older single-version form, for older SideStore versions.
        version,
        versionDate: date,
        versionDescription: build.notes,
        downloadURL: build.downloadURL,
        size: build.ipaSize,
        permissions: Object.entries(LEGACY_PERMISSION_TYPES)
          .filter(([key]) => key in privacy)
          .map(([key, type]) => ({ type, usageDescription: privacy[key] })),
      },
    ],
    news: [],
  };
}

/** Entitlement names from `codesign -d --entitlements - --xml` converted to JSON; none when the file is missing or empty. */
export const entitlementNames = (json: string | null): string[] => {
  if (!json || !json.trim()) return [];
  const parsed: unknown = JSON.parse(json);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? Object.keys(parsed) : [];
};

function main(): void {
  const { values } = parseArgs({
    options: {
      'info-plist': { type: 'string' },
      entitlements: { type: 'string' },
      ipa: { type: 'string' },
      'download-url': { type: 'string' },
      'icon-url': { type: 'string' },
      notes: { type: 'string', default: '' },
      'api-base': { type: 'string', default: '' },
      out: { type: 'string' },
    },
  });
  const need = (key: keyof typeof values): string => {
    const value = values[key];
    if (typeof value !== 'string' || !value) throw new Error(`--${key} is required`);
    return value;
  };
  const ipa = readFileSync(need('ipa'));
  let entitlements: string | null = null;
  if (values.entitlements) {
    try {
      entitlements = readFileSync(values.entitlements, 'utf8');
    } catch {
      entitlements = null;
    }
  }
  const source = buildSource({
    infoPlist: JSON.parse(readFileSync(need('info-plist'), 'utf8')) as Record<string, unknown>,
    entitlements: entitlementNames(entitlements),
    ipaSize: ipa.byteLength,
    ipaSha256: createHash('sha256').update(ipa).digest('hex'),
    downloadURL: need('download-url'),
    iconURL: need('icon-url'),
    date: new Date(),
    notes: values.notes || 'A new test build.',
    apiBase: values['api-base'] || null,
  });
  writeFileSync(need('out'), `${JSON.stringify(source, null, 2)}\n`);
  const app = source.apps[0]!;
  console.log(`Wrote ${values.out}: ${app.name} ${app.version} (build ${app.versions[0]!.buildVersion}), ${app.size} bytes`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
