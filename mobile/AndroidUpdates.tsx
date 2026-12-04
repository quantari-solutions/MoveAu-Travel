import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { checkAndroidUpdate, type AndroidUpdate, type InstalledAndroid } from '../src/android-release.ts';

interface UpdaterModule {
  installedInfo(): Promise<InstalledAndroid>;
  requestInstallAccess(): Promise<boolean>;
  install(version: string, versionCode: number, bytes: number, hash: string): Promise<'permission-required' | 'installer-opened'>;
}

const updater = Platform.OS === 'android' ? requireOptionalNativeModule<UpdaterModule>('MoveAUUpdates') : null;

export function AndroidUpdates() {
  const [installed, setInstalled] = useState<InstalledAndroid | null>(null);
  const [update, setUpdate] = useState<AndroidUpdate | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [status, setStatus] = useState('');
  const [needsAccess, setNeedsAccess] = useState(false);

  useEffect(() => {
    let mounted = true;
    updater?.installedInfo().then(value => { if (mounted) setInstalled(value); })
      .catch(() => { if (mounted) setStatus('MoveAU could not read the installed version.'); });
    return () => { mounted = false; };
  }, []);

  async function perform(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await action();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'MoveAU could not complete the update action.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function check() {
    if (!updater || !installed) return;
    setUpdate(null);
    setNeedsAccess(false);
    setStatus('Checking GitHub Releases…');
    const result = await checkAndroidUpdate(installed);
    if (result.state === 'available') {
      setUpdate(result.update);
      setStatus(`MoveAU ${result.update.version} is available. The download is ${Math.ceil(result.update.bytes / 1024 ** 2)} MB.`);
    } else {
      setStatus(result.state === 'up-to-date' ? 'You have the latest MoveAU release.' : 'The first Android release has not been published to GitHub yet.');
    }
  }

  async function install() {
    if (!updater || !update) return;
    setNeedsAccess(false);
    setStatus('Downloading and verifying the APK…');
    const outcome = await updater.install(update.version, update.versionCode, update.bytes, update.sha256);
    if (outcome === 'permission-required') {
      setNeedsAccess(true);
      setStatus('Android needs your permission to install updates from MoveAU.');
    } else {
      setStatus('Review the verified update in the Android installer.');
    }
  }

  function button(label: string, action: () => Promise<void>, enabled = true) {
    const disabled = pending || !enabled;
    return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
      style={[styles.button, disabled && styles.disabled]} onPress={() => void perform(action)}>
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>;
  }

  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.title}>App updates</Text>
    {installed && <Text style={styles.copy}>Installed version {installed.version} (build {installed.versionCode})</Text>}
    {updater ? <>
      <Text style={styles.copy}>Check GitHub Releases for a newer Android APK.</Text>
      {button('Check for updates', check, installed !== null)}
      {update && button('Install update', install)}
      {needsAccess && button('Open Android install settings', async () => {
        await updater.requestInstallAccess();
        setStatus('After allowing MoveAU in Android settings, return here and tap Install update.');
      })}
    </> : <Text style={styles.copy}>GitHub APK updates are available in the Android release build.</Text>}
    {!!status && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.copy}>{status}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#cddbd2', borderRadius: 14, padding: 13, gap: 9 },
  title: { fontSize: 17, fontWeight: '700', color: '#102a28' },
  copy: { fontSize: 14, color: '#344842' },
  button: { backgroundColor: '#102a28', borderRadius: 8, minHeight: 44, justifyContent: 'center', paddingHorizontal: 11, paddingVertical: 6 },
  disabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontWeight: '600' },
});
