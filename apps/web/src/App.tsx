import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { AskBar } from './AskBar';
import { Icon } from './components';
import { startNative, tap } from './native';
import { useApi, useSaved, useSettings } from './settings';
import { Home } from './views/Home';
import { LiveMap } from './views/LiveMap';
import { Profile } from './views/Profile';
import { Saved } from './views/Saved';
import { Trips } from './views/Trips';

const TABS = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'map', label: 'Map', icon: 'map' },
  { id: 'trips', label: 'Trips', icon: 'trips' },
  { id: 'saved', label: 'Saved', icon: 'saved' },
  { id: 'profile', label: 'Profile', icon: 'profile' },
] as const;
type Tab = (typeof TABS)[number]['id'];

// Plain names (#map) so links survive hosts that only pass a simple hash; older #/map links still work.
const fromHash = (): Tab => {
  const id = location.hash.replace(/^#\/?/, '');
  return (TABS.find((tab) => tab.id === id)?.id ?? 'home') as Tab;
};

/**
 * The app shell: Ask MoveAU at the top, one screen at a time, and a tab bar
 * at the bottom (a side rail on tablets and desktops). The same shell runs in
 * the iOS and Android apps and in a browser.
 */
export function App() {
  const [tab, setTab] = useState<Tab>(fromHash);
  const [settings, update] = useSettings();
  const [saved, toggleSaved, isSaved] = useSaved();
  const meta = useApi(() => api.meta(), []);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'));
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    const onHash = () => setTab(fromHash());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  // Android's back button: anything open closes first (see native.ts), then back to Home, then out of the app.
  useEffect(
    () =>
      startNative(() => {
        if (fromHash() === 'home') return false;
        location.hash = 'home';
        return true;
      }),
    [],
  );
  // Each screen opens at its top, as in any phone app. (Braces: newer browsers return a Promise from scrollTo, which must not become the effect's cleanup.)
  useEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [tab]);

  const go = (next: string) => {
    location.hash = next;
  };
  const demo = meta.data ? meta.data.data.dataMode !== 'live' : true;

  return (
    <div className={`app on-${tab}`}>
      <header className="topbar">
        <a className="topbar-logo" href="#home" aria-label="MoveAU home">
          <img src={`${import.meta.env.BASE_URL}quantari-cube.png`} alt="" width={24} height={30} />
        </a>
        <AskBar settings={settings} update={update} go={go} />
        {demo ? (
          <span className="tag demo-pill" title="This app is showing synthetic demonstration data">DEMO</span>
        ) : (
          <span className="tag good demo-pill">LIVE</span>
        )}
      </header>
      {demo ? (
        <div className="demo-strip" role="status">
          Demonstration data, not live. Don't use it for travel decisions.
        </div>
      ) : null}

      <main className="main" id="main" ref={main}>
        {meta.error && !meta.data ? (
          <div className="page">
            <div className="notice error" role="alert">Cannot reach the MoveAU service ({meta.error}). Check your connection and try again.</div>
          </div>
        ) : null}
        {tab === 'home' ? <Home settings={settings} go={go} /> : null}
        {tab === 'map' ? <LiveMap settings={settings} theme={theme} savedToggle={toggleSaved} isSaved={isSaved} /> : null}
        {tab === 'trips' ? <Trips settings={settings} /> : null}
        {tab === 'saved' ? <Saved saved={saved} toggle={toggleSaved} go={go} /> : null}
        {tab === 'profile' ? <Profile settings={settings} update={update} /> : null}
      </main>

      <nav className="tabbar" aria-label="Main">
        <a className="rail-brand" href="#home" aria-label="MoveAU home">
          <img src={`${import.meta.env.BASE_URL}quantari-cube.png`} alt="" width={30} height={38} />
          <span>
            <span className="brand-name gradient-text">MoveAU</span>
            <span className="brand-by">by Quantari Solutions</span>
          </span>
        </a>
        {TABS.map((item) => (
          <a key={item.id} className="tab" href={`#${item.id}`} aria-current={tab === item.id ? 'page' : undefined} onClick={() => tap()}>
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
