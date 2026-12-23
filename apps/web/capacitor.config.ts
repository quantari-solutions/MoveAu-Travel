import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The iOS and Android apps. Capacitor wraps the web app (built into dist-app/
 * with `npm run build:app`) in a native shell with native plugins for speech,
 * location, haptics, the status bar, the keyboard and the splash screen.
 *
 * appId is the bundle ID (iOS) and application ID (Android). It is the ID of the
 * Codex v0.1.0 Android app, kept so that phones with 0.1.0 can upgrade in place
 * (ADR-010); Android also needs the same signing key for that. It must match the
 * App Store Connect and Google Play Console records and cannot change after the
 * first store release. See docs/mobile/APP-STORE-RELEASE.md.
 */
const config: CapacitorConfig = {
  appId: 'dev.moveau.integration',
  appName: 'MoveAU',
  webDir: 'dist-app',
  backgroundColor: '#050508',
  loggingBehavior: 'debug',
  ios: {
    // The web layer draws under the status bar and home indicator and pads itself with env(safe-area-inset-*).
    contentInset: 'never',
    backgroundColor: '#050508',
    preferredContentMode: 'mobile',
    limitsNavigationsToAppBoundDomains: false,
  },
  android: {
    backgroundColor: '#050508',
    allowMixedContent: false,
    // The background location plugin needs this: without it Android stops position updates after five minutes in the background.
    useLegacyBridge: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      // Hidden by the app once it has drawn (src/native.ts), so there is no blank flash.
      launchAutoHide: false,
      launchShowDuration: 3000,
      backgroundColor: '#050508',
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
    },
    Keyboard: {
      // The whole web view shrinks above the keyboard, so the full-screen Ask sheet stays visible.
      resize: 'native',
      resizeOnFullScreen: true,
    },
    SystemBars: {
      insetsHandling: 'native',
      initialViewportFitValueHint: 'cover',
    },
  },
};

export default config;
