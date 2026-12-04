import React, { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StatusBar, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetch as expoFetch } from 'expo/fetch';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule as recognizer, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { answer, type LayerItem, type LocationUse, type Reply } from '../src/engine.ts';
import { fixtureClock, fixtureProviders, type FixtureScenario } from '../src/fixtures.ts';
import { approvedSpendAud, costRegister, monthlyProjections } from '../src/finance.ts';
import { defaultPreferences, freshness, fuelTypes, jurisdictions, modes, preferences, type Coordinate, type Jurisdiction, type Preferences } from '../src/model.ts';
import { LivePlannerError, livePlannerEndpoint, requestLivePlan } from '../src/live-planner-client.ts';
import { RouteOverlay } from './RouteOverlay';
import { AndroidUpdates } from './AndroidUpdates';

const screens = ['Plan', 'Map', 'Trips', 'Preferences', 'Costs'] as const;
type Screen = typeof screens[number];
interface SavedTrip { id: string; name: string; turns: string[] }
const prefKey = 'moveau.preferences.v1';
const tripKey = 'moveau.trips.v1';
const fixtureSamples = {
  'Drive & refuel': 'Drive from Schofields to Town Hall, fill up with the cheapest petrol on my way.',
  'Train by 9 pm': 'Take the train from Schofields to Town Hall; I need to be in the city by 9 pm.',
  'Compare modes': 'Compare the cheapest way to get from Schofields to Town Hall by 9 pm. I can drive or take public transport.',
};
const liveSamples = {
  'Melbourne parking': 'Show live parking near Melbourne',
  'NSW road incidents': 'Are any roads closed near Town Hall?',
};
const liveEndpoint = livePlannerEndpoint(process.env.EXPO_PUBLIC_MOVEAU_API_ORIGIN);
const clock = (value: number, timeZone?: string) => new Intl.DateTimeFormat('en-AU', {
  timeZone: timeZone ?? 'Australia/Sydney', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
}).format(value);
const amount = (value: number | null) => value === null ? 'Unknown' : `$${(value / 100).toFixed(2)} AUD`;

function Button({ label, run, active = false, disabled = false }: { label: string; run: () => void; active?: boolean; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: active, disabled }} onPress={run} disabled={disabled}
    style={[styles.button, active && styles.selected, disabled && styles.disabled]}>
    <Text style={[styles.buttonText, active && styles.buttonActive]}>{label}</Text>
  </Pressable>;
}

function LayerCard({ item, resultTime }: { item: LayerItem; resultTime?: number }) {
  const source = item.source;
  return <View style={styles.card}><Text style={styles.title}>{item.name}</Text><Text>{item.details.join(' · ')}</Text>
    {resultTime !== undefined && <Text style={styles.muted}>{source.name} · {freshness(source, resultTime)}.
      Observed {source.observedAt === null ? 'unknown' : clock(source.observedAt)}. Retrieved {clock(source.fetchedAt)}.</Text>}
  </View>;
}

const labels: Record<keyof Preferences, string> = {
  savedOrigin: 'Saved origin', mode: 'Preferred mode', fuelType: 'Fuel grade', litres: 'Fuel to buy (litres)',
  consumption: 'Consumption (L/100 km)', avoidTolls: 'Avoid tolls', accessible: 'Require step-free access',
  maxWalkMinutes: 'Maximum total walking (minutes)', bufferMinutes: 'Arrival buffer (minutes)',
  maxDetourMinutes: 'Maximum refuelling detour (minutes)', budgetCents: 'Budget in AUD', rangeKm: 'Remaining range (km)',
  parking: 'Parking', priority: 'Sort options by',
};
const choices: Partial<Record<keyof Preferences, readonly string[]>> = {
  mode: ['Default', ...modes], fuelType: fuelTypes, parking: ['any', 'park and ride'], priority: ['fastest', 'cheapest', 'reliable'],
};
type PrefDraft = Partial<Record<keyof Preferences, string | boolean>>;
function toDraft(prefs: Preferences): PrefDraft {
  return Object.fromEntries(Object.entries(prefs).map(([key, value]) => [key, typeof value === 'boolean' ? value
    : value === null ? '' : key === 'budgetCents' ? String(Number(value) / 100) : String(value)]));
}

function AppBody() {
  const [screen, setScreen] = useState<Screen>('Plan');
  const [message, setMessage] = useState('');
  const [turns, setTurns] = useState<string[]>([]);
  const [reply, setReply] = useState<Reply | null>(null);
  const [status, setStatus] = useState('');
  const [scenario, setScenario] = useState<FixtureScenario>('normal');
  const [live, setLive] = useState(false);
  const [prefs, setPrefs] = useState<Preferences>({ ...defaultPreferences });
  const [draft, setDraft] = useState<PrefDraft>(() => toDraft(defaultPreferences));
  const [trips, setTrips] = useState<SavedTrip[]>([]);
  const [jurisdiction, setJurisdiction] = useState<Jurisdiction>('NSW');
  const [currentLocation, setLocation] = useState<LocationUse | null>(null);
  const [stationary, setStationary] = useState(false);
  const [recognising, setRecognising] = useState(false);
  const [pending, setPending] = useState(false);
  const locationRevision = useRef(0);
  const voiceAllowed = useRef(false);
  const revision = useRef(0);
  const liveRequest = useRef<AbortController | null>(null);
  const [selected, select] = useState(0);

  useEffect(() => {
    let mounted = true;
    void AsyncStorage.multiGet([prefKey, tripKey]).then(rows => {
      if (!mounted) return;
      const saved = rows[0][1] ? preferences(JSON.parse(rows[0][1])) : preferences();
      const savedTrips = rows[1][1] ? JSON.parse(rows[1][1]) as SavedTrip[] : [];
      setPrefs(saved);
      setDraft(toDraft(saved));
      setTrips(savedTrips);
    }).catch(() => setStatus('Saved settings could not be read.'));
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') {
        recognizer.abort();
        voiceAllowed.current = false;
        locationRevision.current++;
        setStationary(false);
        setLocation(null);
      }
    });
    return () => { mounted = false; revision.current++; liveRequest.current?.abort(); subscription.remove(); recognizer.abort(); void Speech.stop(); };
  }, []);

  useSpeechRecognitionEvent('start', () => setRecognising(true));
  useSpeechRecognitionEvent('end', () => setRecognising(false));
  useSpeechRecognitionEvent('error', () => {
    setRecognising(false);
    if (voiceAllowed.current) setStatus('On-device recognition failed. Use keyboard dictation or type.');
  });
  useSpeechRecognitionEvent('result', event => {
    const transcript = event.results[0]?.transcript;
    if (event.isFinal && voiceAllowed.current && transcript) {
      setMessage(transcript.slice(0, 350));
      setStatus('Review the transcript before sending.');
    }
  });

  async function run(next: string[], variant = scenario, position = currentLocation) {
    if (next.length > 40) { setStatus('Start a new conversation to send more messages.'); return; }
    const ticket = ++revision.current;
    liveRequest.current?.abort();
    const controller = live && liveEndpoint ? new AbortController() : null;
    liveRequest.current = controller;
    setTurns(next);
    setPending(true);
    setStatus('Calculating…');
    setLocation(null);
    try {
      const result = controller && liveEndpoint
        ? await requestLivePlan(liveEndpoint, next, prefs, position, expoFetch, controller)
        : await answer(next, prefs, fixtureProviders(variant), fixtureClock, position);
      if (ticket !== revision.current) return;
      setReply(result);
      select(0);
      setStatus(result.question ?? result.summary);
    } catch (error) {
      if (ticket === revision.current) {
        if (controller) {
          setReply(null);
          setStatus(error instanceof LivePlannerError ? error.message
            : 'The live lookup failed. Check your connection to the pilot server and try again.');
        } else setStatus('The journey engine could not run this fixture.');
      }
    } finally {
      if (ticket === revision.current) { liveRequest.current = null; setPending(false); }
    }
  }

  function clear() {
    revision.current++;
    liveRequest.current?.abort();
    liveRequest.current = null;
    locationRevision.current++;
    recognizer.abort();
    void Speech.stop();
    setMessage('');
    setTurns([]);
    setReply(null);
    setStatus('');
    setLocation(null);
    setPending(false);
  }

  async function talk() {
    if (recognising) { recognizer.stop(); return; }
    if (!voiceAllowed.current) return;
    try {
      if (!recognizer.isRecognitionAvailable() || !recognizer.supportsOnDeviceRecognition()) {
        setStatus('On-device speech recognition is unavailable. Use keyboard dictation or type.');
        return;
      }
      const grant = await recognizer.requestMicrophonePermissionsAsync();
      if (!grant.granted) { setStatus('Microphone permission was declined.'); return; }
      if (!voiceAllowed.current || AppState.currentState !== 'active') return;
      recognizer.start({ lang: 'en-AU', continuous: false, interimResults: false, requiresOnDeviceRecognition: true });
    } catch { setStatus('Could not start on-device recognition. Use keyboard dictation or type.'); }
  }

  async function locate() {
    const ticket = ++locationRevision.current;
    try {
      const allowed = await Location.requestForegroundPermissionsAsync();
      if (!allowed.granted) { setStatus('Location permission was declined. Enter a suburb instead.'); return; }
      const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (locationRevision.current !== ticket || AppState.currentState !== 'active') return;
      if (coords.longitude < 110 || coords.longitude > 156 || coords.latitude < -45 || coords.latitude > -9) {
        setStatus('Location is outside the Australian test area.'); return;
      }
      setLocation({ coordinate: [coords.longitude, coords.latitude], jurisdiction });
      setStatus('Location attached for one nearby query.');
    } catch { setStatus('Location unavailable.'); }
  }

  async function savePrefs() {
    try {
      const input = Object.fromEntries(Object.entries(draft).flatMap(([key, value]) => {
        if (value === '' || value === 'Default') return [];
        const baseline = defaultPreferences[key as keyof Preferences];
        return [[key, key === 'budgetCents' ? Math.round(Number(value) * 100)
          : typeof baseline === 'number' || key === 'rangeKm' ? Number(value) : value]];
      }));
      const next = preferences(input);
      await AsyncStorage.setItem(prefKey, JSON.stringify(next));
      setPrefs(next);
      setStatus('Preferences saved on this device.');
    } catch (error) { setStatus((error as Error).message || 'Preferences could not be saved.'); }
  }

  async function deletePrefs() {
    try {
      await AsyncStorage.removeItem(prefKey);
      setPrefs(preferences());
      setDraft(toDraft(defaultPreferences));
      setStatus('Preferences deleted.');
    } catch { setStatus('Preferences could not be deleted.'); }
  }

  async function editTrips(next: SavedTrip[]) {
    try { await AsyncStorage.setItem(tripKey, JSON.stringify(next)); setTrips(next); setStatus('Saved trips updated.'); }
    catch { setStatus('Saved trips could not be updated.'); }
  }

  function saveRoute() {
    if (!reply?.from || !reply.to || reply.from.id === 'current-location' || !reply.options.length) return;
    const { from, to, intent } = reply;
    const mode = intent.compare ? 'Compare travel' : intent.prefs.mode === 'drive' ? 'Drive'
      : `Take the ${intent.prefs.mode === 'transit' || !intent.prefs.mode ? 'public transport' : intent.prefs.mode}`;
    const when = intent.time ? `, ${intent.time.kind === 'arrive' ? 'arrive by' : 'depart at'} ${intent.time.hour}:${String(intent.time.minute).padStart(2, '0')}` : '';
    const replay = [`${mode} from ${from.name} to ${to.name}${when}${intent.fill ? ', fill up' : ''}`];
    if (intent.prefs.avoidTolls) replay.push('Avoid tolls');
    if (intent.fill) replay.push(`I need ${intent.prefs.litres} litres of ${intent.prefs.fuelType}, no more than ${intent.prefs.maxDetourMinutes} minutes detour`);
    void editTrips([...trips, { id: String(Date.now()), name: `${from.name} → ${to.name}`, turns: replay }].slice(-40));
  }

  const option = reply?.options[selected];
  const marks: Array<{ point: Coordinate; label: string }> = reply?.items.flatMap(item => item.coordinate ? [{ point: item.coordinate, label: item.name }] : []) ?? [];
  if (option && reply?.from && reply.to) marks.push({ point: reply.from.coordinate, label: reply.from.name }, { point: reply.to.coordinate, label: reply.to.name });
  if (option?.kind === 'drive' && option.fuelStop) marks.push({ point: option.fuelStop.station.coordinate, label: option.fuelStop.station.name });

  return <SafeAreaView style={styles.safe}>
    <StatusBar barStyle="dark-content" />
    <View style={styles.header}><Text style={styles.brand}>MoveAU</Text><Text style={styles.badge}>{live ? 'Provider mode' : 'Synthetic data'}</Text></View>
    <View style={styles.nav}>{screens.map(tab => <Button key={tab} label={tab} active={tab === screen} run={() => {
      if (tab !== 'Plan') { recognizer.abort(); voiceAllowed.current = false; setStationary(false); }
      if (tab === 'Preferences') setDraft(toDraft(prefs));
      setScreen(tab);
    }} />)}</View>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {screen === 'Plan' && <>
        <Text accessibilityRole="header" style={styles.heading}>Where are you headed?</Text>
        {liveEndpoint && <>
          <View style={styles.switchRow}><Text style={styles.muted}>Use live provider data</Text>
            <Switch accessibilityLabel="Use live provider data" value={live} onValueChange={value => { clear(); setLive(value); }} />
          </View>
          <Text style={styles.muted}>Live mode sends your trip request, preferences and any location you attach to the MoveAU server.</Text>
        </>}
        {!live && <Text style={styles.muted}>Sydney test clock · 4 December 2026, 6:30 pm AEDT.</Text>}
        <View style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">Travel agent</Text>
          <View style={styles.row}>{Object.entries(live ? liveSamples : fixtureSamples).map(([label, prompt]) => <Button key={label} label={label} run={() => { clear(); setMessage(prompt); }} />)}</View>
          {turns.map((turn, i) => <Text style={styles.turn} key={i}>You · {turn}</Text>)}
          <TextInput multiline value={message} onChangeText={setMessage} maxLength={350} accessibilityLabel="Travel request"
            placeholder="Take the train to Town Hall by 9 pm" style={[styles.input, styles.composer]} />
          <View style={styles.row}>
            <Button label="Send request" active disabled={pending || !message.trim()} run={() => { void run([...turns, message.trim()]); setMessage(''); }} />
            <Button label="New conversation" run={clear} />
          </View>
          <View style={styles.switchRow}><Text style={styles.muted}>I am stationary and allow on-device speech input</Text>
            <Switch accessibilityLabel="Allow on-device speech input while stationary" value={stationary} onValueChange={value => {
              setStationary(value); voiceAllowed.current = value; if (!value) recognizer.abort();
            }} /></View>
          <View style={styles.row}>
            <Button label={recognising ? 'Finish dictation' : 'Talk'} disabled={!stationary} run={() => void talk()} />
            {reply && <Button label="Read result aloud" run={() => {
              void Speech.stop().then(() => {
                const first = reply.options[0];
                const label = reply.environment === 'fixture' ? 'Synthetic test data. ' : '';
                Speech.speak(`${label}${reply.question ?? reply.summary}${first ? ` ${first.title}. Leave ${clock(first.leaveAt, reply.from?.timeZone)}.` : ''}`, { language: 'en-AU' });
              });
            }} />}
          </View>
          <Text style={styles.muted}>Keyboard dictation is an alternative. Speech playback uses the device voice service.</Text>
          {!live && <>
            <Text style={styles.title}>Test data scenario</Text>
            <View style={styles.row}>{(['normal', 'disrupted', 'unavailable'] as const).map(value => <Button key={value}
              label={{ normal: 'Normal', disrupted: 'Disrupted', unavailable: 'Outage' }[value]} active={scenario === value} run={() => {
                setScenario(value); if (turns.length) void run(turns, value, null);
              }} />)}</View>
          </>}
        </View>
        <Text accessibilityLiveRegion="polite" style={styles.muted}>{status}</Text>
        {reply?.time && <Text>{reply.time.kind === 'arrive' ? 'Arrive by' : 'Depart from'} {clock(reply.time.at, reply.time.zone)}</Text>}
        {reply?.question && <Text style={styles.title}>{reply.question}</Text>}
        {reply?.options.map((item, i) => <View key={`${item.id}/${i}`} style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">{item.title}</Text>
          <Text style={styles.text}>Leave {clock(item.leaveAt, reply.from?.timeZone)}. Arrive {clock(item.arrivalAt, reply.to?.timeZone)}.</Text>
          <Text style={styles.text}>{item.cost.total === null ? `Known subtotal ${amount(item.cost.knownSubtotal)}. ${item.cost.unknown.join(', ')} unknown.` : `Trip cost ${amount(item.cost.total)}`}</Text>
          {item.cost.lines.map(line => <Text key={line.name}>{line.name} · {amount(line.cents)}</Text>)}
          {item.kind === 'drive' && <>
            {item.fuelStop && <Text>{item.fuelStop.price.fuel} · {(item.fuelStop.price.tenthsOfCentPerLitre / 10).toFixed(1)}¢/L · {item.fuelStop.litres} L. Pay {amount(item.fuelStop.fillCents)} at the pump. Effective fill {amount(item.fuelStop.effectiveCents)}.</Text>}
            {item.parking && <Text>{item.parking.name} · {item.parking.available ?? 'Unknown'} available · {Math.round((item.parking.walkSeconds ?? 0) / 60)} min walk.</Text>}
          </>}
          {item.kind !== 'drive' && <>
            <Text>{item.journey.access.label}</Text>
            {item.journey.legs.map(leg => <Text key={leg.tripId}>{leg.line} towards {leg.direction}. {clock(leg.visits[0].departure)} {leg.visits[0].estimatedDeparture ? 'estimated' : 'scheduled'}. Platform {leg.visits[0].stop.platform ?? 'unknown'} ({leg.visits[0].platformStatus}).</Text>)}
            <Text>{item.journey.egress.label}</Text>
          </>}
          {item.sources.map((source, j) => <Text key={j} style={styles.muted}>{source.name} · {source.kind}. Observed {source.observedAt === null ? 'unknown' : clock(source.observedAt)}. Retrieved {clock(source.fetchedAt)}.</Text>)}
          <Button label={`Show option ${i + 1} on map`} run={() => { select(i); setScreen('Map'); }} />
        </View>)}
        {reply?.lastReturn && <Text>Last return in the loaded service day · leave {clock(reply.lastReturn.leaveAt, reply.to?.timeZone)}.</Text>}
        {!!reply?.options.length && reply.from?.id !== 'current-location' && <Button label="Save trip" run={saveRoute} />}
        {reply?.items.map(item => <LayerCard key={item.id} item={item} resultTime={live ? reply.now : undefined} />)}
        {reply?.notes.map((note, i) => <Text key={i} style={styles.muted}>{note}</Text>)}
      </>}
      {screen === 'Map' && <>
        <Text accessibilityRole="header" style={styles.heading}>Map &amp; data</Text>
        <RouteOverlay lines={option?.geometry ?? []} marks={marks} />
        {reply?.items.map(item => <LayerCard key={item.id} item={item} resultTime={live ? reply.now : undefined} />)}
        <Text style={styles.muted}>Select the jurisdiction for a one-time nearby search.</Text>
        <View style={styles.row}>{Object.keys(jurisdictions).map(key => <Button key={key} label={key} active={jurisdiction === key} run={() => setJurisdiction(key as Jurisdiction)} />)}</View>
        <Button label="Share location for one request" run={() => void locate()} />
        {currentLocation && <Button label="Clear attached location" run={() => { setLocation(null); setStatus('Location cleared.'); }} />}
        <Text accessibilityLiveRegion="polite" style={styles.muted}>{status}</Text>
        <Text style={styles.muted}>{live ? 'Feed coverage and availability depend on the MoveAU server.' : 'The Sydney fixtures cover sample records.'}</Text>
        <Button label="Ask a parking, fuel or road question" run={() => setScreen('Plan')} />
      </>}
      {screen === 'Preferences' && <>
        <Text accessibilityRole="header" style={styles.heading}>Preferences</Text>
        <AndroidUpdates />
        {Object.entries(labels).map(([rawKey, label]) => {
          const key = rawKey as keyof Preferences;
          const options = choices[key];
          return <View key={key} style={styles.field}><Text style={styles.text}>{label}</Text>
            {options ? <View style={styles.row}>{options.map(value => <Button key={value} label={value}
              active={(draft[key] || 'Default') === value} run={() => setDraft(prev => ({ ...prev, [key]: value }))} />)}</View>
              : typeof defaultPreferences[key] === 'boolean' ? <Switch accessibilityLabel={label} value={draft[key] === true}
                onValueChange={value => setDraft(prev => ({ ...prev, [key]: value }))} />
              : <TextInput accessibilityLabel={label} value={String(draft[key] ?? '')} keyboardType={key === 'savedOrigin' ? 'default' : 'decimal-pad'}
                maxLength={key === 'savedOrigin' ? 120 : 10} style={styles.input} onChangeText={value => setDraft(prev => ({ ...prev, [key]: value }))} />}
          </View>;
        })}
        <View style={styles.row}><Button active label="Save preferences" run={() => void savePrefs()} /><Button label="Delete preferences" run={() => void deletePrefs()} /></View>
        <Text accessibilityLiveRegion="polite" style={styles.muted}>{status}</Text>
      </>}
      {screen === 'Trips' && <>
        <Text accessibilityRole="header" style={styles.heading}>Saved trips</Text>
        {!trips.length && <Text>Trips you save from a result appear here.</Text>}
        {trips.map(trip => <View key={trip.id} style={styles.card}><Text style={styles.title}>{trip.name}</Text><View style={styles.row}>
          <Button label="Recalculate" run={() => { setScreen('Plan'); void run(trip.turns, scenario, null); }} />
          <Button label="Delete trip" run={() => void editTrips(trips.filter(item => item.id !== trip.id))} />
        </View></View>)}
        <Text accessibilityLiveRegion="polite" style={styles.muted}>{status}</Text>
      </>}
      {screen === 'Costs' && <>
        <Text accessibilityRole="header" style={styles.heading}>Costs &amp; quotas</Text>
        <Text>Approved operating spend {amount(approvedSpendAud)}. Verified billed amounts unavailable.</Text>
        <Text style={styles.muted}>{monthlyProjections().length} usage projections and their SKU details are available in the local web register.</Text>
        {costRegister().map(item => <View key={item.sku} style={styles.field}><Text style={styles.title}>{item.sku}</Text><Text>{item.rateStatus} · {item.unit}</Text></View>)}
      </>}
    </ScrollView>
  </SafeAreaView>;
}

export default function App() { return <SafeAreaProvider><AppBody /></SafeAreaProvider>; }

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f4f7f3' },
  header: { paddingHorizontal: 18, paddingVertical: 12, backgroundColor: '#102a28', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { fontSize: 25, color: '#fff', fontWeight: '800', letterSpacing: -0.8 },
  badge: { color: '#102a28', backgroundColor: '#cef888', paddingHorizontal: 9, paddingVertical: 3, borderRadius: 15, fontWeight: '600' },
  nav: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginHorizontal: 14, marginTop: 10 },
  content: { gap: 12, padding: 16, paddingBottom: 42 },
  heading: { fontSize: 32, fontWeight: '800', color: '#102a28', letterSpacing: -1.05 },
  title: { fontSize: 17, fontWeight: '700', color: '#102a28' },
  text: { fontSize: 15, color: '#18322f' },
  muted: { fontSize: 13, color: '#4f635d', lineHeight: 19 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  turn: { backgroundColor: '#eff5ee', padding: 9, color: '#18322f', borderRadius: 7 },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#cddbd2', borderRadius: 14, padding: 13, gap: 9 },
  field: { gap: 6, padding: 11, borderColor: '#cddbd2', borderWidth: 1, backgroundColor: '#fff', borderRadius: 10 },
  switchRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
  button: { backgroundColor: '#fff', borderColor: '#bdcdc3', borderWidth: 1, borderRadius: 8, minHeight: 44, justifyContent: 'center', paddingHorizontal: 11, paddingVertical: 6 },
  buttonText: { color: '#18322f', fontWeight: '600' },
  buttonActive: { color: '#fff' },
  selected: { backgroundColor: '#102a28' },
  disabled: { opacity: 0.45 },
  input: { color: '#102a28', backgroundColor: '#fff', borderColor: '#98ada1', borderWidth: 1, borderRadius: 8, padding: 10, minHeight: 44 },
  composer: { minHeight: 75, textAlignVertical: 'top' },
});
