import { Capacitor } from '@capacitor/core';

/**
 * The bridge to the iOS and Android apps (Capacitor). In a browser every
 * function here falls back to the web platform, so one code base serves both.
 * Plugins load only inside the app, on first use.
 */

export const isNative = (): boolean => Capacitor.isNativePlatform();
export const platform = (): string => Capacitor.getPlatform();

/** A light tap of the phone's haptic engine; nothing in a browser. */
export function tap(): void {
  if (!isNative()) return;
  void import('@capacitor/haptics').then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ImpactStyle.Light })).catch(() => undefined);
}

/** Status bar text colour to suit the theme. */
export function setStatusBar(theme: 'dark' | 'light'): void {
  if (!isNative()) return;
  void import('@capacitor/status-bar')
    .then(async ({ StatusBar, Style }) => {
      await StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light });
      if (platform() === 'android') await StatusBar.setBackgroundColor({ color: theme === 'dark' ? '#050508' : '#f7f5ef' });
    })
    .catch(() => undefined);
}

/**
 * The Android back button: first closes whatever is open (a component that
 * closes something calls preventDefault on the "moveau:back" event), then
 * returns to Home, then leaves the app.
 */
export function startNative(goHome: () => boolean): () => void {
  if (!isNative()) return () => undefined;
  // In the app the whole interface does not pinch-zoom (the map still does); a browser keeps its zoom for accessibility.
  document.documentElement.classList.add('native', platform());
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1, user-scalable=no');
  let removed = false;
  let remove: (() => void) | null = null;
  void import('@capacitor/splash-screen').then(({ SplashScreen }) => SplashScreen.hide({ fadeOutDuration: 200 })).catch(() => undefined);
  void import('@capacitor/app').then(async ({ App }) => {
    const handle = await App.addListener('backButton', () => {
      const event = new CustomEvent('moveau:back', { cancelable: true });
      window.dispatchEvent(event);
      if (event.defaultPrevented) return;
      if (goHome()) return;
      void App.exitApp();
    });
    if (removed) void handle.remove();
    else remove = () => void handle.remove();
  });
  return () => {
    removed = true;
    remove?.();
  };
}

/** Closes something when the Android back button is pressed while it is open. */
export function onBack(close: () => void): () => void {
  const listener = (event: Event) => {
    event.preventDefault();
    close();
  };
  addEventListener('moveau:back', listener);
  return () => removeEventListener('moveau:back', listener);
}

/** The app's version: from the iOS or Android app itself, or from the build for the web. */
export interface AppVersion {
  version: string;
  /** The build number both apps share (it goes up with every commit), or null when unknown. */
  build: number | null;
  label: string;
}

let versionInfo: Promise<AppVersion> | null = null;

export function appVersion(): Promise<AppVersion> {
  versionInfo ??= (async () => {
    if (isNative()) {
      try {
        const { App } = await import('@capacitor/app');
        const info = await App.getInfo();
        const build = Number.parseInt(info.build, 10);
        return { version: info.version, build: Number.isFinite(build) ? build : null, label: `${info.version} (build ${info.build})` };
      } catch {
        // Fall through to the build's own version.
      }
    }
    const version = (import.meta.env.VITE_APP_VERSION as string | undefined) || 'web';
    const build = Number.parseInt((import.meta.env.VITE_APP_BUILD as string | undefined) ?? '', 10);
    return { version, build: Number.isFinite(build) ? build : null, label: Number.isFinite(build) ? `${version} (build ${build})` : version };
  })();
  return versionInfo;
}

/** "Android 16", "iOS 18.1": the operating system, without the rest of the browser's description. */
export function osName(agent = navigator.userAgent): string {
  const android = /Android (\d+(?:\.\d+)?)/.exec(agent);
  if (android) return `Android ${android[1]}`;
  const ios = /(?:iPhone|iPad|CPU) OS (\d+)_(\d+)/.exec(agent);
  if (ios) return `iOS ${ios[1]}.${ios[2]}`;
  if (/Mac OS X/.test(agent)) return 'macOS';
  if (/Windows/.test(agent)) return 'Windows';
  if (/Linux/.test(agent)) return 'Linux';
  return 'unknown';
}

/**
 * Opens a web address outside the app. In the iOS and Android apps, Capacitor
 * hands any address that is not the app's own to the system (the browser, or
 * the app that handles it, such as SideStore), so a plain navigation is enough.
 */
export function openExternal(url: string): void {
  if (isNative()) location.href = url;
  else window.open(url, '_blank', 'noopener');
}
