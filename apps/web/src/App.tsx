import { useEffect, useState } from 'react';
import { api } from './api';
import { AskBar } from './AskBar';
import { Icon } from './components';
import { useApi, useSaved, useSettings } from './settings';
import { Home } from './views/Home';
import { LiveMap } from './views/LiveMap';
import { Profile } from './views/Profile';
import { Saved } from './views/Saved';
import { Trips } from './views/Trips';

const TABS = [
  { id: 'home', label: 'Home' },
  { id: 'map', label: 'Live Map' },
  { id: 'trips', label: 'Trips' },
  { id: 'saved', label: 'Saved' },
  { id: 'profile', label: 'Profile' },
] as const;
type Tab = (typeof TABS)[number]['id'];

// Plain names (#map) so links survive hosts that only pass a simple hash; older #/map links still work.
const fromHash = (): Tab => {
  const id = location.hash.replace(/^#\/?/, '');
  return (TABS.find((tab) => tab.id === id)?.id ?? 'home') as Tab;
};

export function App() {
  const [tab, setTab] = useState<Tab>(fromHash);
  const [settings, update] = useSettings();
  const [saved, toggleSaved, isSaved] = useSaved();
  const meta = useApi(() => api.meta(), []);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'));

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

  const go = (next: string) => {
    location.hash = next;
  };
  const demo = meta.data ? meta.data.data.dataMode !== 'live' : true;

  return (
    <div className="app">
      <header className="header glass">
        <a className="brand" href="#home" aria-label="MoveAU home">
          <img src={`${import.meta.env.BASE_URL}quantari-cube.png`} alt="" width={30} height={38} />
          <div>
            <div className="brand-name gradient-text">MoveAU</div>
            <div className="brand-by">by Quantari Solutions</div>
          </div>
        </a>
        <AskBar settings={settings} go={go} />
        <div className="header-actions">
          {demo ? <span className="tag" title="This deployment serves synthetic demonstration data">DEMO DATA</span> : <span className="tag good">LIVE</span>}
          <button type="button" className="icon-btn" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} onClick={() => update({ theme: theme === 'dark' ? 'light' : 'dark' })}>
            <span style={{ width: 18, height: 18, display: 'block' }}><Icon name={theme === 'dark' ? 'sun' : 'moon'} /></span>
          </button>
        </div>
      </header>
      {demo ? (
        <div className="demo-banner" role="status">
          <strong>DEMO</strong> Demonstration data. Not live. Do not use it for travel decisions.
        </div>
      ) : (
        <div />
      )}
      <main className="main" id="main">
        {meta.error && !meta.data ? <div className="page"><div className="notice error" role="alert">Cannot reach the MoveAU API ({meta.error}). Start it with npm run dev:api.</div></div> : null}
        {tab === 'home' ? <Home settings={settings} go={go} /> : null}
        {tab === 'map' ? <LiveMap settings={settings} theme={theme} savedToggle={toggleSaved} isSaved={isSaved} /> : null}
        {tab === 'trips' ? <Trips settings={settings} /> : null}
        {tab === 'saved' ? <Saved saved={saved} toggle={toggleSaved} go={go} /> : null}
        {tab === 'profile' ? <Profile settings={settings} update={update} /> : null}
      </main>
      <nav className="bottom-nav glass" aria-label="Main">
        {TABS.map((item) => (
          <a key={item.id} className="nav-item" href={`#${item.id}`} aria-current={tab === item.id ? 'page' : undefined}>
            <Icon name={item.id === 'map' ? 'map' : item.id} />
            {item.label}
          </a>
        ))}
      </nav>
    </div>
  );
}
