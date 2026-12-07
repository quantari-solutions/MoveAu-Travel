import { Capacitor } from '@capacitor/core';
import type { LngLat } from '@moveau/shared-types';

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

export class LocationError extends Error {
  constructor(
    public readonly reason: 'denied' | 'unavailable' | 'unsupported',
    message: string,
  ) {
    super(message);
  }
}

/** The traveller's position, once, after they ask for it. The app asks the operating system's permission. */
export async function currentPosition(): Promise<LngLat> {
  if (isNative()) {
    const { Geolocation } = await import('@capacitor/geolocation');
    try {
      const permission = await Geolocation.requestPermissions({ permissions: ['coarseLocation'] });
      if (permission.location === 'denied' && permission.coarseLocation === 'denied') throw new LocationError('denied', 'Location access was refused.');
      const position = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 });
      return { lng: position.coords.longitude, lat: position.coords.latitude };
    } catch (error) {
      if (error instanceof LocationError) throw error;
      const text = String((error as Error).message ?? error);
      throw new LocationError(/denied|permission/i.test(text) ? 'denied' : 'unavailable', text);
    }
  }
  if (!('geolocation' in navigator)) throw new LocationError('unsupported', 'This browser cannot share a location.');
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ lng: position.coords.longitude, lat: position.coords.latitude }),
      (failure) => reject(new LocationError(failure.code === failure.PERMISSION_DENIED ? 'denied' : 'unavailable', failure.message)),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    ),
  );
}
