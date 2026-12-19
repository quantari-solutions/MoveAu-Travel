import { describe, expect, it } from 'vitest';
import { isNewer, pickLatest } from './updates';

describe('in-app updates', () => {
  const builds = {
    android: { version: '0.2.40', build: 40, url: 'https://example.invalid/MoveAU-Test.apk', sha256: null, size: null, publishedAt: null },
    ios: { version: '0.2.39', build: 39, sourceUrl: 'https://example.invalid/source.json', publishedAt: null },
  };

  it('offers an update only when the build number goes up', () => {
    expect(isNewer({ version: '0.2.38', build: 38, label: '' }, pickLatest(builds, 'android'))).toBe(true);
    expect(isNewer({ version: '0.2.40', build: 40, label: '' }, pickLatest(builds, 'android'))).toBe(false);
    expect(isNewer({ version: '0.2.39', build: 39, label: '' }, pickLatest(builds, 'ios'))).toBe(false);
  });

  it('never calls an unknown version newer', () => {
    expect(isNewer({ version: 'web', build: null, label: '' }, pickLatest(builds, 'android'))).toBe(false);
    expect(isNewer({ version: '0.2.1', build: 1, label: '' }, null)).toBe(false);
    expect(pickLatest({ android: null, ios: null }, 'android')).toBeNull();
    expect(pickLatest(builds, 'web')).toBeNull();
  });
});
