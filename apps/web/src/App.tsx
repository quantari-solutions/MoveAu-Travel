import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useNow } from './clock';
import { clockTime, welcome } from './format';
import { api } from './api';
import { AskBar } from './AskBar';
import { Intro, type CinemaMaker } from './Intro';
import { Onboarding } from './views/Onboarding';
import { setTripRecording } from './tripLog';
import { introMode, type IntroGate, type IntroMode } from './introTimeline';
import { Icon } from './components';
import { addCheck, setAutomaticReports, startDiagnostics } from './diagnostics';
import { getLocation, pauseLocation, startLocation, useLocation } from './location';
import { useOnBoard } from './onboard';
import { modeName } from './transitLines';
import { useShareSender } from './liveShare';
import { startNative, tap } from './native';
import { useApi, useSaved, useSettings } from './settings';
import { refreshMorning } from './alarms';
import { planLine, reminderDue, useMorningPlan } from './morning';
import { useSpeech } from './voice';
import { beforeRefresh, onRefresh, refreshAll, useJustRefreshed, useRefresh } from './refresh';
import { checkForUpdate, installUpdate, useUpdateChecks, useUpdates } from './updates';
import { Go } from './views/Go';
import { sendUsagePing } from './usage';

// The first screen ("Where to") is in the app's first file; the map, the planner, the Dashboard and Profile are each
// fetched when first opened, and all of them quietly a moment after the app is up, so a tab never waits on the network.
const screens = {
  map: () => import('./views/LiveMap'),
  trips: () => import('./views/Trips'),
  extras: () => import('./views/Saved'),
  profile: () => import('./views/Profile'),
};
const LiveMap = lazy(() => screens.map().then((module) => ({ default: module.LiveMap })));
const Trips = lazy(() => screens.trips().then((module) => ({ default: module.Trips })));
const Saved = lazy(() => screens.extras().then((module) => ({ default: module.Saved })));
const Profile = lazy(() => screens.profile().then((module) => ({ default: module.Profile })));
/** The film's 3D scene (and three.js with it): fetched only when the whole film is about to play. */
const loadFilm = (): Promise<CinemaMaker | null> => import('./introCinema').then((module) => module.createCinema, () => null);
/** The owner's usage dashboard, opened by tapping the logo three times; fetched only then. */
const UsageDashboard = lazy(() => import('./views/UsageDashboard').then((module) => ({ default: module.UsageDashboard })));

const TABS = [
  { id: 'go', label: 'Where to', icon: 'search' },
  { id: 'map', label: 'Drive', icon: 'map' },
  { id: 'trips', label: 'Plan trip', icon: 'trips' },
  { id: 'extras', label: 'Dashboard', icon: 'chart' },
  { id: 'profile', label: 'Profile', icon: 'profile' },
] as const;
type Tab = (typeof TABS)[number]['id'];

// Plain names (#map) so links survive hosts that only pass a simple hash; older #/map and #home links still work.
const fromHash = (): Tab => {
  const id = location.hash.replace(/^#\/?/, '');
  if (id === 'home' || id === 'nearby' || id === 'history') return 'go';
  if (id === 'saved' || id === 'analytics' || id === 'dashboard') return 'extras';
  return (TABS.find((tab) => tab.id === id)?.id ?? 'go') as Tab;
};

startDiagnostics();
/** The opening plays when the app starts fresh and again after 30+ minutes away; a quick switch does not replay it. */
const introGate: IntroGate = { played: false, hiddenAt: null };
addCheck('location', () => getLocation().status);
addCheck('location accuracy (m)', () => {
  const fix = getLocation().fix;
  return fix ? Math.round(fix.accuracy) : null;
});

/**
 * The app shell: Ask MoveAU at the top, the map first, and a tab bar at the
 * bottom (a side rail on tablets and desktops). The same shell runs in the
 * iOS and Android apps and in a browser.
 */
/** How long the app must have been away before the welcome shows again when it comes back. */
const WELCOME_AFTER_AWAY_MS = 30 * 60_000;
/** How long the welcome stays on screen. */
const WELCOME_FOR_MS = 10_000;

/** The welcome strip: shown when the app opens, and again when it comes back after half an hour or more away. */
function useWelcome(covered: boolean): boolean {
  const [shown, setShown] = useState(true);
  const hiddenAt = useRef<number | null>(null);
  // Its time on screen starts once the opening animation is out of the way.
  useEffect(() => {
    if (!shown || covered) return;
    const timer = setTimeout(() => setShown(false), WELCOME_FOR_MS);
    return () => clearTimeout(timer);
  }, [shown, covered]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        if (hiddenAt.current !== null && Date.now() - hiddenAt.current >= WELCOME_AFTER_AWAY_MS) setShown(true);
        hiddenAt.current = null;
      } else hiddenAt.current = Date.now();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  return shown;
}

export function App() {
  const [tab, setTab] = useState<Tab>(fromHash);
  const [settings, update] = useSettings();
  const [saved, toggleSaved, isSaved] = useSaved();
  const meta = useApi(() => api.meta(), [], 300_000);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'));
  const main = useRef<HTMLElement>(null);
  const updates = useUpdates();
  const [updateHidden, setUpdateHidden] = useState(false);
  // The owner's usage dashboard, opened by three quick taps on the logo.
  const [usageOpen, setUsageOpen] = useState(false);
  const logoTaps = useRef<number[]>([]);
  const [intro, setIntro] = useState<IntroMode | null>(() => introMode(introGate, Date.now()));
  const [replay, setReplay] = useState(0);
  // The film's scene, once fetched; `false` when it could not be, and the still card shows instead. The short opening needs none.
  const [film, setFilm] = useState<CinemaMaker | false | null>(null);
  useEffect(() => {
    if (intro !== 'full' || film !== null) return;
    let live = true;
    // Given as a function: React would otherwise call the scene builder itself, taking it for a state updater.
    void loadFilm().then((maker) => live && setFilm(() => maker ?? false));
    return () => {
      live = false;
    };
  }, [intro, film]);
  // The other screens are fetched once the app is up and idle, so the first tap on a tab shows it at once.
  useEffect(() => {
    if (intro) return;
    const timer = setTimeout(() => Object.values(screens).forEach((load) => void load().catch(() => undefined)), 1_500);
    return () => clearTimeout(timer);
  }, [intro]);
  // Anonymous, aggregate usage count once a session, only if the traveller turned it on. Sent after a pause, so the map has a position to name a coarse area from.
  useEffect(() => {
    if (intro || !settings.shareUsage) return;
    const timer = setTimeout(() => sendUsagePing({ shareUsage: settings.shareUsage }), 20_000);
    return () => clearTimeout(timer);
  }, [intro, settings.shareUsage]);
  const welcomeShown = useWelcome(intro !== null);
  const now = useNow(15_000);
  const endIntro = useCallback(() => {
    introGate.played = true;
    setIntro(null);
    setReplay(0);
  }, []);
  useUpdateChecks();
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        const mode = introMode(introGate, Date.now());
        if (mode) setIntro(mode);
        introGate.hiddenAt = null;
      } else introGate.hiddenAt = Date.now();
    };
    // Profile, About: "Play the opening".
    const onReplay = () => {
      setReplay((count) => count + 1);
      setIntro('full');
    };
    document.addEventListener('visibilitychange', onVisible);
    addEventListener('moveau:intro', onReplay);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      removeEventListener('moveau:intro', onReplay);
    };
  }, []);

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
  // The phone's position is followed while the app is on screen, and not in the background.
  useEffect(() => {
    void startLocation();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void startLocation();
      else pauseLocation();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  useEffect(() => setAutomaticReports(settings.autoReports), [settings.autoReports]);
  // The morning plan is made again, from live times, each time the app opens and whenever the routine changes.
  const routineKey = JSON.stringify(settings.routine);
  const morning = useMorningPlan();
  const morningLine = planLine(morning, now);
  // MoveAU is the traveller's reminder: around wake-up and leaving time it says the plan out loud, once.
  const reminderVoice = useSpeech(settings.voice);
  // Read when the reminder is due, so a change in settings (speaking turned off, another voice) counts at once.
  const reminder = useRef({ settings, voice: reminderVoice });
  reminder.current = { settings, voice: reminderVoice };
  useEffect(() => {
    const plan = () => void refreshMorning(reminder.current.settings).then((planned) => {
      if (reminder.current.settings.speakAnswers === 'never' || document.visibilityState !== 'visible') return;
      const words = reminderDue(planned, Date.now());
      if (words) reminder.current.voice.speak(words);
    }).catch(() => undefined);
    plan();
    const onVisible = () => {
      if (document.visibilityState === 'visible') plan();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [routineKey]);
  // Refresh first has the server fetch its live feeds, so the screens then load new figures.
  useEffect(() => {
    beforeRefresh(() => api.refreshFeeds());
    return () => beforeRefresh(null);
  }, []);
  // Refresh also looks for a new version of the app.
  useEffect(() => onRefresh(() => void checkForUpdate()), []);
  const refresh = useRefresh();
  const justRefreshed = useJustRefreshed();
  useEffect(() => {
    addCheck('server data', () => meta.data?.data.dataMode ?? (meta.error ? `unreachable: ${meta.error}` : 'not answered yet'));
    addCheck('server version', () => meta.data?.data.version ?? null);
  }, [meta.data, meta.error]);
  // Android's back button: anything open closes first (see native.ts), then back to the map, then out of the app.
  useEffect(
    () =>
      startNative(() => {
        if (fromHash() === 'go') return false;
        location.hash = 'go';
        return true;
      }),
    [],
  );
  // Each screen opens at its top, as in any phone app. (Braces: newer browsers return a Promise from scrollTo, which must not become the effect's cleanup.)
  useEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [tab]);

  useEffect(() => setTripRecording(settings.recordTrips !== false), [settings.recordTrips]);

  const go = (next: string) => {
    location.hash = next;
  };
  const mode = meta.data?.data.dataMode ?? null;
  const live = mode === 'live';
  // On board a train, metro, bus, ferry or light rail: the phone's speed and direction against the live positions.
  const { fix } = useLocation();
  // A live location share keeps sending on every tab, for as long as it runs.
  useShareSender(fix);
  const onBoard = useOnBoard(fix, !intro && live);

  return (
    <div className={`app on-${tab}`}>
      {intro === 'full' && film === null ? (
        <div className="intro-wait" aria-hidden="true" />
      ) : intro ? (
        <Intro key={`${intro}${replay}`} mode={intro} replay={replay > 0} sound={settings.introSound === true} always={settings.introAlways === true} cinema={film || null} onDone={endIntro} />
      ) : null}
      {!intro && !settings.onboarded ? <Onboarding settings={settings} update={update} go={go} /> : null}
      {usageOpen ? (
        <div className="usage-overlay">
          <Suspense fallback={<div className="screen-wait" role="status" aria-label="Loading" />}>
            <UsageDashboard onClose={() => setUsageOpen(false)} />
          </Suspense>
        </div>
      ) : null}
      <header className="topbar">
        <a
          className="topbar-logo"
          href="#go"
          aria-label="MoveAU: where to?"
          onClick={(event) => {
            const at = Date.now();
            const taps = [...logoTaps.current.filter((t) => at - t < 1200), at];
            logoTaps.current = taps;
            if (taps.length >= 3) {
              event.preventDefault();
              logoTaps.current = [];
              setUsageOpen(true);
            }
          }}
        >
          <img src={`${import.meta.env.BASE_URL}moveau-mark.png`} alt="" width={28} height={28} />
        </a>
        {/* The map has its own search ("Where to?"), so Ask MoveAU sits on the other screens only. */}
        {tab === 'map' || tab === 'go' ? (
          <span className="topbar-brand">
            <span className="brand-name gradient-text">MoveAU</span>
          </span>
        ) : (
          <AskBar settings={settings} update={update} go={go} />
        )}
        {justRefreshed && !refresh.refreshing ? <span className="refresh-done" role="status">Updated</span> : null}
        <button
          type="button"
          className={`icon-btn refresh-btn${refresh.refreshing ? ' spinning' : ''}`}
          aria-label={refresh.refreshing ? 'Refreshing' : 'Refresh: update everything for where you are now'}
          aria-busy={refresh.refreshing}
          onClick={() => {
            tap();
            void refreshAll();
          }}
        >
          <Icon name="refresh" />
        </button>
        {mode === null ? null : live ? (
          <span className="tag good demo-pill" title="Live data">LIVE</span>
        ) : (
          <span className="tag demo-pill" title="This server is showing sample data, not live data">SAMPLE</span>
        )}
      </header>
      {/* The strips under the header share one row and stack: the welcome and "Connecting…" must never draw over each other. */}
      <div className="strips">
      {onBoard ? (
        <div className="update-strip onboard" role="status" aria-live="polite">
          <span className="onboard-what">
            <Icon name={onBoard.mode === 'replacement_bus' ? 'bus' : onBoard.mode} />
            On board {modeName(onBoard.mode)}{onBoard.label ? ` ${onBoard.label}` : ''}
          </span>
          <span className="faint clock">{onBoard.speedKmh !== null ? `${onBoard.speedKmh} km/h` : ''}</span>
        </div>
      ) : null}
      {welcomeShown ? (
        <div className="update-strip welcome" role="status" aria-live="polite">
          <span>
            {welcome(now, settings.name)}
            {morningLine ? <span className="faint morning-line"> {morningLine}</span> : null}
          </span>
          <span className="faint clock">{clockTime(now)}</span>
        </div>
      ) : null}
      {updates.available && updates.latest && !updateHidden ? (
        <div className="update-strip" role="status">
          <span>MoveAU {updates.latest.version} is ready.</span>
          {updates.downloading !== null ? (
            <span className="faint">Downloading {updates.downloading}%</span>
          ) : (
            <button type="button" className="link-btn" onClick={() => { tap(); void installUpdate(); }}>
              Update
            </button>
          )}
          <button type="button" className="icon-btn small" aria-label="Hide" onClick={() => setUpdateHidden(true)}>
            <Icon name="close" />
          </button>
        </div>
      ) : meta.error && !meta.data ? (
        <div className="update-strip calm" role="status">
          Connecting to live data… the server can take up to a minute to wake up.
        </div>
      ) : null}
      </div>

      <main className="main" id="main" ref={main}>
        <Suspense fallback={<div className="screen-wait" role="status" aria-label="Loading" />}>
        {tab === 'map' ? <LiveMap settings={settings} onSettings={update} theme={settings.mapStyle === 'dark' ? theme : 'light'} savedToggle={toggleSaved} isSaved={isSaved} onBoard={onBoard} /> : null}
        {tab === 'go' ? <Go /> : null}
        {tab === 'trips' ? <Trips settings={settings} live={mode !== 'demo'} theme={settings.mapStyle === 'dark' ? theme : 'light'} /> : null}
        {tab === 'extras' ? <Saved saved={saved} toggle={toggleSaved} isSaved={isSaved} go={go} settings={settings} update={update} /> : null}
        {tab === 'profile' ? <Profile settings={settings} update={update} go={go} /> : null}
        </Suspense>
      </main>

      <nav className="tabbar" aria-label="Main">
        <a className="rail-brand" href="#map" aria-label="MoveAU map">
          <img src={`${import.meta.env.BASE_URL}moveau-mark.png`} alt="" width={36} height={36} />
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
