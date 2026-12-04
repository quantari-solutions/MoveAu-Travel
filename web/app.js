import { drawMap } from '/map.js';

const byId = id => document.getElementById(id);
const one = (selector, el = document) => el.querySelector(selector);
const all = (selector, el = document) => [...el.querySelectorAll(selector)];
const message = byId('message');
const preferencesKey = 'moveau.preferences.v1';
const tripsKey = 'moveau.trips.v1';
let turns = [];
let history = [];
let reply = null;
let selectedOption = 0;
let requestId = 0;
let pendingLocation = null;
let health = null;

function node(tag, value, css) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = value;
  if (css) element.className = css;
  return element;
}

function action(label, fn) {
  const button = node('button', label);
  button.type = 'button';
  button.addEventListener('click', fn);
  return button;
}

function link(label, target) {
  const anchor = node('a', label);
  if (typeof target === 'string' && target.startsWith('https://')) anchor.href = target;
  anchor.target = '_blank';
  anchor.rel = 'noopener';
  return anchor;
}

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

function remove(key) {
  try { localStorage.removeItem(key); return true; } catch { return false; }
}

function setStatus(text) { byId('agent-status').textContent = text; }

function visitPage(page, moveFocus = true) {
  for (const panel of all('[data-panel]')) panel.hidden = panel.id !== page;
  for (const button of all('[data-page]')) {
    if (button.dataset.page === page) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (page !== 'planner' && recognition) recognition.abort();
  if (page === 'settings') renderPreferences();
  if (page === 'trips') renderTrips();
  if (page === 'costs') void renderCosts();
  if (moveFocus) {
    const title = one('h1', byId(page));
    title.tabIndex = -1;
    title.focus();
  }
}

for (const button of all('[data-page]')) button.addEventListener('click', () => visitPage(button.dataset.page));

const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const num = new Intl.NumberFormat('en-AU');
const amount = cents => cents === null || cents === undefined ? 'Unknown' : money.format(cents / 100);
const minutes = seconds => `${num.format(Math.round(seconds / 6) / 10)} min`;
const kilometres = metres => `${num.format(Math.round(metres / 100) / 10)} km`;

function formatTime(time, zone) {
  if (time === null || time === undefined) return 'Unknown';
  return new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
    timeZone: zone ?? 'Australia/Sydney', timeZoneName: 'short' }).format(time);
}

function status(source, clock) {
  if (source.kind === 'synthetic') return 'Synthetic';
  if (source.expiresAt !== null && clock >= source.expiresAt) return 'Stale';
  if (source.kind === 'observed' && source.observedAt === null) return 'Observation time unknown';
  return source.kind;
}

function sourcesGroup(sources, data) {
  const group = node('details');
  group.append(node('summary', 'Sources and timestamps'));
  const list = node('ul');
  for (const source of sources) {
    const item = node('li');
    item.append(source.url ? link(source.name, source.url) : node('strong', source.name),
      document.createTextNode(` · ${status(source, data.now)} · ${source.coverage}. Observed ${formatTime(source.observedAt, data.to?.timeZone)}. ${source.publishedAt ? `Source updated ${formatTime(source.publishedAt, data.to?.timeZone)}. ` : ''}Retrieved ${formatTime(source.fetchedAt, data.to?.timeZone)}.`));
    list.append(item);
  }
  group.append(list);
  return group;
}

function costsLine(cost) {
  return cost.total === null ? `Known subtotal ${amount(cost.knownSubtotal)} AUD · ${cost.unknown.join(', ')} unknown`
    : `Trip cost ${amount(cost.total)} AUD`;
}

function renderDriving(item, trip, data) {
  const timingZone = data.to?.timeZone;
  item.append(node('p', `${kilometres(trip.metres)} driving · ${trip.route.tolled ? 'Tolled route' : trip.route.tolled === false ? 'No tolls' : 'Toll status unknown'}`));
  if (trip.parking) {
    const { name, available, walkSeconds, feeCents, rules, hours } = trip.parking;
    item.append(node('p', `${name}. ${amount(feeCents)} parking. ${available === null ? 'Spaces unknown' : `${available} reported spaces`}. ${minutes(walkSeconds)} walk.`));
    if (rules) item.append(node('p', rules, 'fine'));
    item.append(node('p', `Parking hours ${hours ?? 'unknown'}.`, 'fine'));
  }
  if (trip.fuelStop) {
    const fill = trip.fuelStop;
    item.append(node('h3', 'Refuelling'), node('p', `${fill.station.name} · ${fill.price.fuel} at ${(fill.price.tenthsOfCentPerLitre / 10).toFixed(1)}¢/L · ${fill.litres} L`),
      node('p', `Arrive at the station ${formatTime(fill.stationArrival, timingZone)}. ${fill.opening === 'open' ? 'Open at that time in the feed.' : 'Station hours unknown.'}`),
      node('p', `${amount(fill.fillCents)} AUD pump payment · ${amount(fill.effectiveCents)} AUD effective fill cost including detour`),
      node('p', `Additional ${kilometres(fill.extraMetres)} and ${minutes(fill.extraTravelSeconds)} driving. ${minutes(fill.extraSecondsWithRefuel)} including refuelling. Additional fuel ${amount(fill.extraFuelCents)} and tolls ${amount(fill.extraTollsCents)}.`, 'fine'));
  }
  trip.route.legs.forEach((leg, index) => {
    const list = node('ol');
    for (const step of leg.directions) list.append(node('li', step));
    const label = trip.fuelStop ? (index === 0 ? 'To the station' : 'Station to destination parking') : 'To the destination';
    item.append(node('p', `${label} · ${kilometres(leg.metres)} · ${minutes(leg.seconds)}`), list);
  });
}

function renderTransit(item, trip, data) {
  const zone = data.to?.timeZone;
  item.append(node('p', `${trip.access.label} · ${minutes(trip.access.seconds)} to platform`));
  if (trip.connectionSeconds !== null) item.append(node('p', `${minutes(trip.connectionSeconds)} transfer, including at least ${minutes(trip.connectionWalkSeconds)} walking.`));
  for (const leg of trip.legs) {
    const [board] = leg.visits;
    const alight = leg.visits.at(-1);
    item.append(node('h3', `${leg.line} towards ${leg.direction}`),
      node('p', `Depart ${board.stop.name} ${formatTime(board.departure, zone)} (${board.estimatedDeparture ? 'estimated' : 'scheduled'}) · ${board.stop.platform ? `platform ${board.stop.platform} (${board.platformStatus})` : 'platform unknown'}`),
      node('p', `Arrive ${alight.stop.name} ${formatTime(alight.arrival, zone)} (${alight.estimatedArrival ? 'estimated' : 'scheduled'})`));
    if (board.estimatedDeparture || alight.estimatedArrival) item.append(node('p',
      `Scheduled departure ${formatTime(board.scheduledDeparture, zone)} · scheduled arrival ${formatTime(alight.scheduledArrival, zone)}`, 'fine'));
    const intermediate = leg.visits.slice(1, -1);
    if (intermediate.length) item.append(node('p', `Intermediate stops: ${intermediate.map(visit => `${visit.stop.name}${visit.skipped ? ' (skipped)' : ''}`).join(', ')}.`));
  }
  item.append(node('p', `${trip.egress.label} · ${minutes(trip.egress.seconds)}`));
}

function optionCard(option, index, data) {
  const container = node('li');
  const mode = option.kind === 'transit' ? 'Public transport' : option.kind === 'drive' ? 'Drive' : 'Park&Ride';
  container.append(node('h3', option.title), node('p', `${mode} · ${minutes(option.seconds)}`, 'fine'),
    node('p', `Leave ${formatTime(option.leaveAt, data.from?.timeZone)} · arrive ${formatTime(option.arrivalAt, data.to?.timeZone)}`),
    node('p', costsLine(option.cost), 'cost-total'));
  const details = node('details');
  details.open = index === 0;
  details.append(node('summary', 'Itinerary and cost breakdown'));
  if (option.kind === 'drive') renderDriving(details, option, data);
  else renderTransit(details, option.journey, data);
  const lines = node('ul');
  for (const row of option.cost.lines) lines.append(node('li', `${row.name} · ${amount(row.cents)}`));
  details.append(lines);
  for (const warning of option.warnings) details.append(node('p', warning, 'note'));
  if (option.sources.length) details.append(sourcesGroup(option.sources, data));
  const mapButton = action(`Show option ${index + 1} on map`, () => {
    selectedOption = index;
    void renderMap();
    byId('map-title').tabIndex = -1;
    byId('map-title').focus();
  });
  container.append(details, mapButton);
  return container;
}

function renderResults() {
  const result = byId('results');
  result.replaceChildren();
  byId('result-card').hidden = !reply;
  byId('save-trip').hidden = !reply?.options.length || reply.from?.id === 'current-location';
  if (!reply) { void renderMap(); return; }
  byId('result-title').textContent = reply.intent.action === 'plan' ? 'Journey options' : 'Data results';
  if (reply.question) result.append(node('p', reply.question, 'note'));
  if (reply.summary) result.append(node('p', reply.summary));
  if (reply.time) result.append(node('p', `${reply.time.kind === 'arrive' ? 'Arrival deadline' : 'Departure from'} ${formatTime(reply.time.at, reply.time.zone)}${reply.time.kind === 'arrive' ? ` · ${reply.intent.prefs.bufferMinutes} min arrival buffer` : ''}${reply.time.inferredDate ? ' · next matching local date' : ''}`, 'fine'));
  if (reply.options.length) {
    const list = node('ol', undefined, 'result-list');
    reply.options.forEach((option, index) => list.append(optionCard(option, index, reply)));
    result.append(list);
  }
  if (reply.items.length) {
    const list = node('ul', undefined, 'result-list');
    for (const item of reply.items) {
      const row = node('li');
      row.append(node('h3', item.name), node('p', item.details.join(' · ')), sourcesGroup([item.source], reply));
      list.append(row);
    }
    result.append(list);
  }
  if (reply.lastReturn) {
    const details = node('details');
    details.append(node('summary', 'Last return in the loaded service day'),
      node('p', `Leave for the return ${formatTime(reply.lastReturn.leaveAt, reply.to?.timeZone)}.`));
    renderTransit(details, reply.lastReturn, { to: reply.from });
    result.append(details);
  }
  for (const note of reply.notes) result.append(node('p', note, 'note'));
  if (reply.sources.length) result.append(sourcesGroup(reply.sources, reply));
  void renderMap();
}

async function renderMap() {
  const canvas = byId('map');
  const lines = reply?.options[selectedOption]?.geometry ?? [];
  const selected = reply?.options[selectedOption];
  const markers = reply?.items.filter(item => item.coordinate).map(item => ({ point: item.coordinate, label: item.name })) ?? [];
  if (!markers.length && selected && reply.from && reply.to) {
    markers.push({ point: reply.from.coordinate, label: reply.from.name });
    if (selected.fuelStop) markers.push({ point: selected.fuelStop.station.coordinate, label: selected.fuelStop.station.name });
    markers.push({ point: reply.to.coordinate, label: reply.to.name });
  }
  const hasData = Boolean(markers.length || lines.some(line => line.length));
  canvas.hidden = !hasData;
  byId('map-empty').hidden = hasData;
  byId('basemap-control').hidden = !hasData;
  const external = hasData && byId('basemap').checked;
  byId('basemap-note').hidden = !external;
  byId('map-state').textContent = external ? 'OpenStreetMap' : 'Route overlay';
  byId('map-text').textContent = hasData ? markers.map((marker, index) => `${index + 1}. ${marker.label}`).join(' · ') : '';
  if (!hasData) return;
  const description = await drawMap(canvas, lines, markers, external);
  if (description) canvas.setAttribute('aria-label', `${description} ${markers.map(marker => marker.label).join(', ')}. Itinerary details are available as text.`);
}

byId('basemap').addEventListener('change', () => void renderMap());

function renderThread() {
  byId('thread').replaceChildren(...history.map(({ role, text }) => {
    const item = node('li', `${role === 'user' ? 'You' : 'MoveAU'} · ${text}`);
    item.dataset.role = role;
    return item;
  }));
}

async function calculate(recordAnswer = true) {
  if (!turns.length) return;
  const current = ++requestId;
  const snapshot = pendingLocation;
  clearLocation();
  setStatus('Looking up options…');
  byId('composer').setAttribute('aria-busy', 'true');
  byId('send').disabled = true;
  try {
    const response = await fetch('/api/agent', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turns, environment: byId('environment').value, scenario: byId('scenario').value,
        preferences: load(preferencesKey, {}), ...(snapshot ? { location: snapshot, locationConsent: true } : {}) }) });
    const data = await response.json();
    if (current !== requestId) return;
    if (!response.ok) throw new Error(data.error);
    reply = data;
    selectedOption = 0;
    byId('basemap').checked = false;
    const line = data.question || data.summary;
    if (recordAnswer && line) history.push({ role: 'assistant', text: line });
    renderThread();
    renderResults();
    setStatus(line);
  } catch (error) {
    if (current === requestId) setStatus(error.message || 'The request failed.');
  } finally {
    if (current === requestId) {
      byId('composer').setAttribute('aria-busy', 'false');
      byId('send').disabled = false;
    }
  }
}

function send(text) {
  const prompt = text.trim();
  if (!prompt) return;
  if (turns.length >= 40) { setStatus('Start a new conversation to send more messages.'); return; }
  turns.push(prompt);
  history.push({ role: 'user', text: prompt });
  message.value = '';
  renderThread();
  void calculate();
}

function reset() {
  requestId++;
  turns = [];
  history = [];
  reply = null;
  selectedOption = 0;
  clearLocation();
  if (recognition) recognition.abort();
  speechOutput?.cancel();
  byId('basemap').checked = false;
  byId('send').disabled = false;
  byId('composer').setAttribute('aria-busy', 'false');
  renderThread();
  renderResults();
  setStatus('');
}

byId('reset').addEventListener('click', () => { reset(); message.value = ''; message.focus(); });
byId('composer').addEventListener('submit', event => { event.preventDefault(); send(message.value); });
for (const button of all('[data-demo]')) button.addEventListener('click', () => {
  if (turns.length) reset();
  message.value = button.dataset.demo;
  message.focus();
});
byId('scenario').addEventListener('change', () => void calculate(false));
byId('environment').addEventListener('change', () => {
  const fixture = byId('environment').value === 'fixture';
  byId('environment-badge').textContent = fixture ? 'Synthetic data' : 'Provider mode';
  byId('scenario-control').hidden = !fixture;
  byId('mode-description').textContent = fixture ? 'Sample trip clock · Friday 4 December 2026, 6:30 pm AEDT. For testing only.'
    : 'Provider mode uses the current clock and authorised feeds only. Coverage is limited.';
  renderCoverage();
  void calculate(false);
});

const layerPrompts = {
  parking: place => `Show live parking near ${place}`,
  traffic: place => `Are any roads closed near ${place}?`,
  fuel: place => `What is the cheapest fuel near ${place}?`,
  delays: place => `Are trains delayed near ${place}?`,
  vehicles: (place, bus) => `Where is my bus ${bus} near ${place}?`,
};
byId('layer').addEventListener('change', () => {
  const bus = byId('layer').value === 'vehicles';
  byId('bus-row').hidden = !bus;
  byId('bus-route').required = bus;
});
byId('layer-form').addEventListener('submit', event => {
  event.preventDefault();
  visitPage('planner');
  send(layerPrompts[byId('layer').value](byId('layer-place').value.trim(), byId('bus-route').value.trim()));
});

function clearLocation() {
  pendingLocation = null;
  byId('clear-location').hidden = true;
}

byId('locate').addEventListener('click', () => {
  if (!navigator.geolocation) { setStatus('This device does not offer location access in this browser.'); return; }
  const jurisdiction = byId('location-state').value;
  byId('locate').disabled = true;
  navigator.geolocation.getCurrentPosition(position => {
    pendingLocation = { coordinate: [position.coords.longitude, position.coords.latitude], jurisdiction };
    byId('locate').disabled = false;
    byId('clear-location').hidden = false;
    setStatus('Location ready for one request.');
  }, () => {
    clearLocation();
    byId('locate').disabled = false;
    setStatus('Location unavailable. Enter a suburb or use your saved origin.');
  }, { enableHighAccuracy: false, timeout: 9000, maximumAge: 0 });
});
byId('clear-location').addEventListener('click', () => { clearLocation(); setStatus('Location cleared.'); });

const recognitionClass = window.SpeechRecognition ?? window.webkitSpeechRecognition;
const speechOutput = window.speechSynthesis;
let recognition = null;
let listening = false;
if (recognitionClass) {
  byId('voice-settings').hidden = false;
  byId('mic').hidden = false;
  byId('mic').disabled = true;
  byId('voice-consent').addEventListener('change', () => {
    if (!byId('voice-consent').checked && recognition) recognition.abort();
    byId('mic').disabled = !byId('voice-consent').checked;
  });
  byId('mic').addEventListener('click', () => {
    if (listening) { recognition.stop(); return; }
    if (!byId('voice-consent').checked) return;
    recognition = new recognitionClass();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-AU';
    recognition.onstart = () => { listening = true; byId('mic').textContent = 'Finish dictation'; setStatus('Listening…'); };
    recognition.onresult = event => {
      if (!byId('voice-consent').checked) return;
      message.value = event.results[0][0].transcript.slice(0, 350);
      message.focus();
      setStatus('Review the transcript, then send it.');
    };
    recognition.onerror = () => setStatus('Browser speech recognition is unavailable. Use keyboard dictation or type.');
    recognition.onend = () => { listening = false; byId('mic').textContent = 'Talk'; };
    try { recognition.start(); } catch { setStatus('Speech recognition could not start.'); }
  });
}
if (speechOutput) {
  byId('speak').hidden = false;
  byId('speak').addEventListener('click', () => {
    if (!reply) { setStatus('Run a request before playing a spoken result.'); return; }
    const available = speechOutput.getVoices().filter(voice => voice.localService && /^en/i.test(voice.lang));
    const voice = available.find(item => item.lang === 'en-AU') ?? available[0];
    if (!voice) { setStatus('A local English speech voice is unavailable.'); return; }
    speechOutput.cancel();
    const option = reply.options[0];
    const detail = option ? ` ${option.title}. Leave ${formatTime(option.leaveAt, reply.from?.timeZone)}. ${costsLine(option.cost)}.` : '';
    const spoken = new SpeechSynthesisUtterance(`${reply.environment === 'fixture' ? 'Synthetic test data. ' : ''}${reply.question || reply.summary}${detail}`);
    spoken.voice = voice;
    speechOutput.speak(spoken);
  });
}

const fields = [
  ['savedOrigin', 'Saved origin', 'text', ''], ['mode', 'Preferred mode', 'select', '', ['', 'drive', 'transit', 'train', 'metro', 'bus', 'ferry', 'light rail', 'coach']],
  ['fuelType', 'Fuel grade', 'select', 'U91', ['U91', 'U95', 'U98', 'E10', 'E85', 'DIESEL', 'LPG']],
  ['litres', 'Fuel to buy (litres)', 'number', 40, [.1, 200, '.1']], ['consumption', 'Vehicle consumption (L/100 km)', 'number', 8, [.1, 50, '.1']],
  ['maxWalkMinutes', 'Maximum total walking (minutes)', 'number', 20, [0, 120, 1]], ['bufferMinutes', 'Arrival buffer (minutes)', 'number', 10, [0, 120, 1]],
  ['maxDetourMinutes', 'Refuelling detour including stop (minutes)', 'number', 15, [0, 120, 1]], ['budgetCents', 'Trip budget (AUD)', 'number', '', [0, 10000, '.01']],
  ['rangeKm', 'Remaining range (km)', 'number', '', [0, 2500, '.1']], ['parking', 'Parking preference', 'select', 'any', ['any', 'park and ride']],
  ['priority', 'Sort priority', 'select', 'fastest', ['fastest', 'cheapest', 'reliable']], ['avoidTolls', 'Avoid tolls', 'checkbox', false],
  ['accessible', 'Require verified step-free access', 'checkbox', false],
];

function renderPreferences() {
  const saved = load(preferencesKey, {});
  const group = byId('preference-fields');
  group.replaceChildren();
  for (const [key, label, type, fallback, limits] of fields) {
    const entry = node('div');
    const name = node('label', label, type === 'checkbox' ? 'check' : undefined);
    const input = node(type === 'select' ? 'select' : 'input');
    input.id = `pref-${key}`;
    name.htmlFor = input.id;
    if (type === 'select') {
      for (const choice of limits) { const option = node('option', choice || 'No preference'); option.value = choice; input.append(option); }
    } else input.type = type;
    if (type === 'number') [input.min, input.max, input.step] = limits;
    if (type === 'text') input.maxLength = 120;
    if (type === 'checkbox') {
      input.checked = saved[key] ?? fallback;
      name.prepend(input);
      entry.append(name);
    } else {
      input.value = key === 'budgetCents' && saved[key] != null ? saved[key] / 100 : saved[key] ?? fallback;
      entry.append(name, input);
    }
    group.append(entry);
  }
}
byId('preferences').addEventListener('submit', event => {
  event.preventDefault();
  const saved = {};
  for (const [key, , type] of fields) {
    const input = byId(`pref-${key}`);
    if (type === 'checkbox') saved[key] = input.checked;
    else if (input.value !== '') saved[key] = key === 'budgetCents' ? Math.round(Number(input.value) * 100) : type === 'number' ? Number(input.value) : input.value;
  }
  byId('preferences-status').textContent = store(preferencesKey, saved) ? 'Preferences saved on this device.' : 'This browser denied local storage.';
});
byId('delete-preferences').addEventListener('click', () => {
  byId('preferences-status').textContent = remove(preferencesKey) ? 'Saved preferences deleted.' : 'This browser denied local storage.';
  renderPreferences();
});

byId('save-trip').addEventListener('click', () => {
  if (!reply?.from || !reply.to || reply.from.id === 'current-location') return;
  const { from, to, intent } = reply;
  const mode = intent.compare ? 'Compare travel' : intent.prefs.mode === 'drive' ? 'Drive'
    : `Take the ${intent.prefs.mode === 'transit' || !intent.prefs.mode ? 'public transport' : intent.prefs.mode}`;
  const time = intent.time ? `, ${intent.time.kind === 'arrive' ? 'arrive by' : 'depart at'} ${String(intent.time.hour).padStart(2, '0')}:${String(intent.time.minute).padStart(2, '0')}` : '';
  const draft = [`${mode} from ${from.name} to ${to.name}${time}${intent.fill ? ', fill up' : ''}.`];
  if (intent.prefs.avoidTolls) draft.push('Avoid tolls.');
  if (intent.fill) draft.push(`I need ${intent.prefs.litres} litres of ${intent.prefs.fuelType}, no more than ${intent.prefs.maxDetourMinutes} minutes detour.`);
  const newTrip = { id: crypto.randomUUID(), name: `${from.name} → ${to.name}`, draft };
  const trips = load(tripsKey, []);
  setStatus(store(tripsKey, [...trips, newTrip].slice(-40)) ? 'Trip saved on this device.' : 'This browser denied local storage.');
});

function renderTrips() {
  const container = byId('saved-trips');
  const stored = load(tripsKey, []);
  container.replaceChildren();
  if (!Array.isArray(stored) || !stored.length) { container.append(node('p', 'Trips you save from a result will appear here.')); return; }
  const list = node('ul', undefined, 'result-list');
  for (const trip of stored) {
    const item = node('li');
    const buttons = node('div', undefined, 'actions');
    buttons.append(action('Recalculate', () => {
      reset();
      visitPage('planner');
      turns = trip.draft.slice(0, 10);
      history = turns.map(text => ({ role: 'user', text }));
      renderThread();
      void calculate();
    }), action('Delete trip', () => {
      if (store(tripsKey, stored.filter(row => row.id !== trip.id))) renderTrips();
      else item.append(node('p', 'This browser denied deletion.', 'note'));
    }));
    item.append(node('h3', trip.name), buttons);
    list.append(item);
  }
  container.append(list);
}

function table(headers, rows, name) {
  const visible = node('div', undefined, 'table-scroll');
  visible.tabIndex = 0;
  visible.setAttribute('role', 'region');
  visible.setAttribute('aria-label', name);
  const grid = node('table');
  const thead = node('thead');
  const heading = node('tr');
  for (const label of headers) { const cell = node('th', label); cell.scope = 'col'; heading.append(cell); }
  thead.append(heading);
  const body = node('tbody');
  for (const row of rows) {
    const record = node('tr');
    for (const value of row) {
      const cell = node('td');
      cell.append(value instanceof Node ? value : document.createTextNode(String(value)));
      record.append(cell);
    }
    body.append(record);
  }
  grid.append(thead, body);
  visible.append(grid);
  return visible;
}

async function renderCosts() {
  const view = byId('cost-content');
  view.replaceChildren(node('p', 'Loading cost records…'));
  try {
    const response = await fetch('/api/costs');
    if (!response.ok) throw new Error();
    const data = await response.json();
    const limit = data.tfnswIncidents;
    view.replaceChildren(node('h2', 'Operating cost register'),
      node('p', `Approved spend ${money.format(data.approvedSpendAud)} AUD. Verified billed amount unavailable.`),
      node('p', `TfNSW incidents · ${limit.configured ? `${limit.attempts} / ${limit.dailyCap} local requests, thresholds reached ${limit.thresholdsReached.join(', ') || 'none'}` : 'Disconnected'}`),
      table(['Service', 'Unit', 'Published minimum', 'Cost status'], data.register.map(row => [link(row.sku, row.billingUrl), row.unit,
        row.minimum === null ? 'Unknown' : `${row.currency} ${row.minimum} / ${row.minimumPeriod}`, row.rateStatus]), 'Operating cost register'),
      node('h3', 'Monthly usage projections'), node('p', 'Planning assumptions only. Dollar estimates require quotes and confirmed account terms.'),
      table(['Users', 'Profile', 'Sessions', 'Routes', 'Tiles', 'Geocodes', 'Egress (GB)'], data.models.map(row => [num.format(row.users), row.profile,
        num.format(row.sessions), ...['routeRequests', 'tileRequests', 'geocodes', 'egressGB'].map(key => num.format(row.quantities[key]))]), 'Usage projections'));
  } catch { view.replaceChildren(node('p', 'Cost records unavailable.')); }
}

function renderCoverage() {
  const scope = byId('coverage');
  if (!health) { scope.replaceChildren(node('li', 'Coverage status unavailable.')); return; }
  const fixture = byId('environment').value === 'fixture';
  scope.replaceChildren(...Object.entries(health.jurisdictions).map(([id, [name]]) => node('li', `${name} · ${id === 'NSW' && fixture ? 'Sydney synthetic fixtures'
    : !fixture && id === 'NSW' && health.tfnswIncidents.configured ? 'TfNSW incident adapter configured. Check returned source times.'
    : !fixture && id === 'VIC' && health.melbourneParking.configured ? 'Melbourne CBD parking sensors configured. Check returned source times.' : 'Provider disconnected'}`)));
}

fetch('/health').then(response => response.json()).then(data => {
  health = data;
  for (const [id, [label]] of Object.entries(data.jurisdictions)) {
    const option = node('option', label);
    option.value = id;
    byId('location-state').append(option);
  }
  renderCoverage();
}).catch(() => renderCoverage());
