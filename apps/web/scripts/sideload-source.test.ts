import { describe, expect, it } from 'vitest';
import { buildSource, entitlementNames, privacyPermissions, sourceDate, type SideloadBuild } from './sideload-source';

const plist = {
  CFBundleIdentifier: 'dev.moveau.integration',
  CFBundleDisplayName: 'MoveAU',
  CFBundleShortVersionString: '0.2.7',
  CFBundleVersion: '7',
  MinimumOSVersion: '16.0',
  NSMicrophoneUsageDescription: 'Microphone text',
  NSSpeechRecognitionUsageDescription: 'Speech text',
  NSLocationWhenInUseUsageDescription: 'Location text',
  NSLocationAlwaysAndWhenInUseUsageDescription: 'Location text',
  UIRequiredDeviceCapabilities: ['arm64'],
  ITSAppUsesNonExemptEncryption: false,
};

const build = (overrides: Partial<SideloadBuild> = {}): SideloadBuild => ({
  infoPlist: plist,
  entitlements: [],
  ipaSize: 12_345_678,
  ipaSha256: 'a'.repeat(64),
  downloadURL: 'https://example.com/MoveAU-0.2.7.ipa',
  iconURL: 'https://example.com/icon.png',
  date: new Date('2026-12-07T11:30:15.123Z'),
  notes: 'Build 7',
  ...overrides,
});

describe('SideStore source', () => {
  it('takes the identity, version and build number from the built app, so SideStore accepts the download', () => {
    const app = buildSource(build()).apps[0]!;
    expect(app.bundleIdentifier).toBe('dev.moveau.integration');
    expect(app.versions).toEqual([
      {
        version: '0.2.7',
        buildVersion: '7',
        date: '2026-12-07T11:30:15Z',
        localizedDescription: 'Build 7',
        downloadURL: 'https://example.com/MoveAU-0.2.7.ipa',
        size: 12_345_678,
        sha256: 'a'.repeat(64),
        minOSVersion: '16.0',
      },
    ]);
    // The older single-version form says the same thing.
    expect([app.version, app.downloadURL, app.size, app.versionDate]).toEqual(['0.2.7', 'https://example.com/MoveAU-0.2.7.ipa', 12_345_678, '2026-12-07T11:30:15Z']);
  });

  it('declares every privacy permission the app asks for, and nothing else', () => {
    const app = buildSource(build()).apps[0]!;
    expect(app.appPermissions).toEqual({
      entitlements: [],
      privacy: {
        NSLocationAlwaysAndWhenInUseUsageDescription: 'Location text',
        NSLocationWhenInUseUsageDescription: 'Location text',
        NSMicrophoneUsageDescription: 'Microphone text',
        NSSpeechRecognitionUsageDescription: 'Speech text',
      },
    });
    expect(app.permissions.map((permission) => permission.type)).toEqual(['microphone', 'speech-recognition', 'location']);
    expect(privacyPermissions({ NSCameraUsageDescription: 'x', NSFoo: 'y', UIBackgroundModes: ['audio'] })).toEqual({ NSCameraUsageDescription: 'x' });
  });

  it('lists signature entitlements when there are any', () => {
    expect(buildSource(build({ entitlements: ['get-task-allow', 'application-identifier'] })).apps[0]!.appPermissions.entitlements).toEqual([
      'application-identifier',
      'get-task-allow',
    ]);
    expect(entitlementNames(null)).toEqual([]);
    expect(entitlementNames('  ')).toEqual([]);
    expect(entitlementNames('{"get-task-allow": true}')).toEqual(['get-task-allow']);
  });

  it('says the build is demonstration data', () => {
    const source = buildSource(build());
    expect(source.description).toMatch(/demonstration data/);
    expect(source.description).not.toMatch(/live parking/);
    expect(source.apps[0]!.localizedDescription).toMatch(/demonstration data/);
  });

  it('says which data is live when the app is built to use the MoveAU server', () => {
    const source = buildSource(build({ apiBase: 'https://moveau-api.onrender.com/api/v1' }));
    expect(source.description).toMatch(/live parking, fuel, traffic and transport data/);
    expect(source.description).toMatch(/Everything else is demonstration data, labelled DEMO/);
    expect(source.apps[0]!.localizedDescription).toMatch(/don't rely on it/);
  });

  it('refuses a plist read from the project instead of the built app', () => {
    expect(() => buildSource(build({ infoPlist: { ...plist, CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)' } }))).toThrow(/not filled in/);
    expect(() => buildSource(build({ infoPlist: { ...plist, MinimumOSVersion: undefined } }))).toThrow(/MinimumOSVersion/);
  });

  it('refuses a version SideStore cannot compare, and a bad checksum or size', () => {
    expect(() => buildSource(build({ infoPlist: { ...plist, CFBundleShortVersionString: '0.2' } }))).toThrow(/major\.minor\.patch/);
    expect(() => buildSource(build({ ipaSha256: 'xyz' }))).toThrow(/SHA-256/);
    expect(() => buildSource(build({ ipaSize: 0 }))).toThrow(/size/);
  });

  it('writes dates without milliseconds', () => {
    expect(sourceDate(new Date('2026-12-07T01:02:03.999Z'))).toBe('2026-12-07T01:02:03Z');
  });
});
