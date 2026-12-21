import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { api, ApiRequestError, type Journey, type Place as FoundPlace, type SavingsResult, type TransitOption, type TripBriefing, type TripMode } from '../api';
import { JourneyRide, type RideRequest } from './JourneyRide';
import { fareCentsOf } from '../tripLog';
import { farWords, instantPlaces, matchScore, placeKind, placesCredit, rankPlaces, SEARCH_DEBOUNCE_MS, searchPlaces } from '../places';
import { Card, DemoTag, ErrorNote, Icon, Loading, Notices, PlaceIcon, ScreenTitle } from '../components';
import { clock, duration, journeyLabel, money, priceText } from '../format';
import { useJourneyRequest, useLaterLegs, useTripFocus, useTripRequest } from '../mapFocus';
import { currentPosition, getLocation, LocationError, startLocation, useLocation } from '../location';
import { tap } from '../native';
import { onRefresh, trackRefresh } from '../refresh';
import { foodToSend, opalCardToSend, type Settings } from '../settings';
import { useApi } from '../settings';
import { readRecentTrips, rememberTrip, type RecentTrip } from '../recentTrips';
import { Board } from './Board';
import { OpeningNotice } from './OpeningNotice';
import { boardOptions } from '../board';

const SORTS = ['fastest', 'cheapest', 'fewest_transfers', 'least_walking'] as const;

function JourneyCard({ journey }: { journey: Journey }) {
  const unknown = journey.cost.unknownRequired;
  return (
    <article className="card journey">
      <div className="journey-head">
        <div>
          <p className="section-label">Option {journey.id}</p>
          <h3 style={{ fontSize: 17 }}>{journey.title}</h3>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="journey-time">{duration(journey.totalMinutes)}</div>
          <div className="faint">
            {clock(journey.departAt)} → {clock(journey.arriveAt)}
          </div>
        </div>
      </div>
      <div className="legs" aria-label="Legs">
        {journey.legs.map((leg, index) => (
          <span key={index} className={`leg ${leg.mode}`}>
            {leg.label} · {duration(leg.durationMinutes)}
          </span>
        ))}
      </div>
      <div className="legs">
        {journey.labels.map((label) => (
          <span key={label} className="tag">{journeyLabel(label)}</span>
        ))}
        {journey.parking ? (
          <span className="tag neutral">
            Parking: {journey.parking.availableSpaces === null ? 'spaces unknown' : `~${journey.parking.availableSpaces} free now`}
          </span>
        ) : null}
      </div>
      <div className="kpis">
        <div className="kpi">
          <div className="kpi-value">{money(journey.cost.totalCents, '?')}</div>
          <div className="kpi-label">one way{unknown.length ? ` (unknown: ${unknown.join(', ')})` : ''}</div>
        </div>
        <div className="kpi">
          <div className="kpi-value">{money(journey.commute.weeklyCents, '?')}</div>
          <div className="kpi-label">per week</div>
        </div>
        <div className="kpi">
          <div className="kpi-value">{money(journey.commute.annualCents, '?')}</div>
          <div className="kpi-label">per year</div>
        </div>
      </div>
      <details>
        <summary>Cost breakdown ({journey.cost.certainty.toLowerCase()})</summary>
        <div style={{ marginTop: 8 }}>
          {journey.cost.items.map((item) => (
            <div key={item.label} className="cost-line">
              <span>
                {item.label}
                <span className="faint"> · {item.explanation}</span>
              </span>
              <span className="mono">{priceText(item)}</span>
            </div>
          ))}
          <p className="faint" style={{ marginTop: 8 }}>
            Known subtotal {money(journey.cost.knownSubtotalCents)}. {journey.commute.basis}
          </p>
        </div>
      </details>
    </article>
  );
}

export function SavingsCalculator({ settings }: { settings: Settings }) {
  const [form, setForm] = useState({ current: '189.9', alternative: '172.9', litres: String(settings.litres), detour: '8', consumption: String(settings.consumption), tolls: '0', tollsUnknown: false });
  const [result, setResult] = useState<SavingsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (event: { target: { value: string; checked?: boolean; type?: string } }) =>
    setForm((current) => ({ ...current, [key]: event.target.type === 'checkbox' ? Boolean(event.target.checked) : event.target.value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      const response = await api.savings({
        currentCentsPerLitre: Number(form.current),
        alternativeCentsPerLitre: Number(form.alternative),
        litres: Number(form.litres),
        additionalDistanceKm: Number(form.detour),
        consumptionLitresPer100Km: Number(form.consumption),
        additionalTollsCents: form.tollsUnknown ? null : Math.round(Number(form.tolls) * 100),
      });
      setResult(response.data);
    } catch (caught) {
      setResult(null);
      setError((caught as Error).message);
    }
  };

  return (
    <Card title="Is the cheaper servo worth the drive?">
      <form onSubmit={submit} className="list">
        <div className="form-grid">
          <label className="field">Nearby price (c/L)<input inputMode="decimal" value={form.current} onChange={set('current')} required /></label>
          <label className="field">Cheaper price (c/L)<input inputMode="decimal" value={form.alternative} onChange={set('alternative')} required /></label>
          <label className="field">Litres to buy<input inputMode="decimal" value={form.litres} onChange={set('litres')} required /></label>
          <label className="field">Extra km, there and back<input inputMode="decimal" value={form.detour} onChange={set('detour')} required /></label>
          <label className="field">Your car (L/100 km)<input inputMode="decimal" value={form.consumption} onChange={set('consumption')} required /></label>
          <label className="field">
            Extra tolls ($)
            <input inputMode="decimal" value={form.tolls} onChange={set('tolls')} disabled={form.tollsUnknown} />
          </label>
        </div>
        <label className="faint" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={form.tollsUnknown} onChange={set('tollsUnknown')} /> I don't know the tolls
        </label>
        <div>
          <button type="submit" className="btn-primary">Calculate</button>
        </div>
      </form>
      {error ? <p className="error" role="alert" style={{ marginTop: 10 }}>{error}</p> : null}
      {result ? (
        <div className="list" style={{ marginTop: 14 }} aria-live="polite">
          <div className="kpis">
            <div className="kpi">
              <div className="kpi-value">{money(result.grossSavingsCents)}</div>
              <div className="kpi-label">cheaper fuel saves</div>
            </div>
            <div className="kpi">
              <div className="kpi-value">{money(result.additionalFuelCostCents)}</div>
              <div className="kpi-label">detour fuel ({result.additionalFuelLitres} L)</div>
            </div>
            <div className="kpi">
              <div className={`kpi-value ${result.netSavingsCents !== null && result.netSavingsCents > 0 ? 'accent' : ''}`}>{money(result.netSavingsCents)}</div>
              <div className="kpi-label">net saving</div>
            </div>
          </div>
          <p className="notice">
            {result.worthwhile === null ? 'Cannot say: the tolls are unknown.' : result.worthwhile ? 'Worth it.' : 'Not worth it.'}{' '}
            {result.breakEvenLitres !== null ? `Break-even at ${result.breakEvenLitres} L.` : ''}
          </p>
          <ul className="faint" style={{ margin: 0, paddingLeft: 18 }}>
            {result.explanation.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

export interface Spot {
  name: string;
  location: { lng: number; lat: number };
  /** Transport for NSW's stop id when the traveller picked a station or stop. */
  stopId?: string | null;
  /** Google's place id, so the trip can say whether the place is open. */
  googleId?: string | null;
}
type When = 'now' | 'depart' | 'arrive';
const HERE = 'My location';
/** A datetime-local value for a time, in this device's time zone. */
const localValue = (epochMs: number) => {
  const date = new Date(epochMs - new Date(epochMs).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
};

interface Suggestion {
  key: string;
  name: string;
  /** "NSW 2762", "Galston NSW 2159": shown after the name, the way other apps write a place. */
  address?: string;
  detail: string;
  location: { lng: number; lat: number } | null;
  here?: boolean;
  /** Transport for NSW's stop id for a station or stop. */
  stopId?: string | null;
  /** The place itself, for its icon: a train, bus, ferry and so on for a stop. */
  place?: { kind: string | null; modes?: string[] | null; name?: string; googleId?: string };
}

/**
 * A place field that searches as you type: "Sch" offers Schofields (NSW
 * 2762, from the server's own suburb table, at once) and the stations,
 * streets and places starting with it, from Transport for NSW's place search
 * and OpenStreetMap on the MoveAU server, nearest first. What is typed is
 * not stored or logged.
 */
export function PlaceField({ label, value, onPick, onHere, onClear, here = true }: { label: string; value: Spot | null; onPick: (spot: Spot) => void; onHere: () => void; /** Removes the chosen place; the × in the field calls it. */ onClear?: () => void; /** Whether "My location" is offered: only where a trip starts, never where it ends. */ here?: boolean }) {
  const [text, setText] = useState(value?.name ?? '');
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<FoundPlace[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const { fix } = useLocation();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const clearRef = useRef(onClear);
  clearRef.current = onClear;

  // Shows the chosen place again when the field is not being edited (also after Swap).
  useEffect(() => {
    if (!open) setText(value?.name ?? '');
  }, [value?.name, open]);
  // Safari's own clear button in a search field fires "search", not a change React sees: the suggestions must go too.
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    const onSearch = () => {
      setText(field.value);
      if (!field.value) clearRef.current?.();
    };
    field.addEventListener('search', onSearch);
    return () => field.removeEventListener('search', onSearch);
  }, []);

  const query = text.trim();
  const typing = open && query.length > 0 && query !== (value?.name ?? '');
  useEffect(() => {
    setActive(0);
    if (!typing || query.length < 2) {
      setFound(null);
      setNote(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    // Suburbs the app carries show at once; the server's stations, streets and places follow.
    // Until the server answers, only earlier results that still fit what is typed stay: "Ko" found Kogarah, "Koala" must not.
    const instant = instantPlaces(query, fix);
    setFound((current) => {
      const kept = (current ?? []).filter((place) => matchScore(place, query) > 0);
      return instant.length ? instant : kept.length ? kept : null;
    });
    setNote(null);
    const timer = setTimeout(() => {
      searchPlaces(query, fix)
        .then((answer) => {
          if (cancelled) return;
          setFound(answer);
          setNote(null);
        })
        .catch((error: Error) => {
          if (cancelled) return;
          if (instant.length) return;
          setFound([]);
          setNote(error instanceof ApiRequestError && error.status === 0 ? 'Connecting to MoveAU… keep typing or try again in a moment.' : "Place search isn't answering just now. Try again in a moment.");
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // The position ranks results: the search runs again once the phone first says where it is, not on every fix after.
  }, [query, typing, fix !== null]);

  const lower = query.toLowerCase();
  // Every suburb, station, street and place comes from the server (suburbs answer at once, with their postcode); nothing is made up locally.
  const local: Suggestion[] = [];
  // This tab plans everything but driving, so stations and wharves come first, then bus and light rail stops, then other places, and a suburb last.
  const remote: Suggestion[] = (typing ? rankPlaces(found ?? [], query, fix, 'transit') : []).map((place) => ({ key: `found:${place.name}|${place.location.lng},${place.location.lat}`, name: place.name, address: place.address, detail: [placeKind(place), farWords(place, fix)].filter(Boolean).join(' · '), location: place.location, stopId: place.stopId ?? null, place }));
  const hereItem: Suggestion[] = here && (!typing || 'my location'.startsWith(lower)) ? [{ key: 'here', name: HERE, detail: fix ? 'Where you are now' : 'Uses your phone’s location', location: null, here: true }] : [];
  const suggestions = [...hereItem, ...local, ...remote].slice(0, 12);

  // Blur closes the list a moment later, by which time a pick may have changed the value: read the latest one.
  const shown = useRef(value);
  shown.current = value;
  const close = () => {
    setOpen(false);
    setText(shown.current?.name ?? '');
  };
  // The × empties the field and forgets the chosen place, and leaves the field ready to type a new one.
  const clear = () => {
    tap();
    shown.current = null;
    setText('');
    setFound(null);
    setNote(null);
    onClear?.();
    setOpen(true);
    input.current?.focus();
  };
  const pick = (item: Suggestion) => {
    tap();
    setOpen(false);
    input.current?.blur();
    if (item.here || !item.location) onHere();
    else {
      setText(item.name);
      const googleId = (item.place as { googleId?: string } | undefined)?.googleId;
      onPick({ name: item.name, location: item.location, ...(item.stopId ? { stopId: item.stopId } : {}), ...(googleId ? { googleId } : {}) });
    }
  };

  return (
    <div className="trip-field place-field">
      <label className="trip-field-label" htmlFor={`${listId}-input`}>{label}</label>
      <div className="place-input">
      <input
        ref={input}
        id={`${listId}-input`}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={open && suggestions.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && suggestions[active] ? `${listId}-${active}` : undefined}
        placeholder="Suburb, station, street or place"
        value={text}
        onFocus={(event) => {
          setOpen(true);
          event.currentTarget.select();
          // The phone's position ranks the nearest places first.
          void startLocation();
        }}
        onBlur={() => setTimeout(close, 150)}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActive((index) => Math.min(index + 1, suggestions.length - 1));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((index) => Math.max(index - 1, 0));
          } else if (event.key === 'Enter' && open && suggestions[active]) {
            event.preventDefault();
            pick(suggestions[active]!);
          } else if (event.key === 'Escape') {
            close();
            input.current?.blur();
          }
        }}
      />
      {text ? (
        <button type="button" className="place-clear" aria-label={`Clear ${label}`} onMouseDown={(event) => event.preventDefault()} onClick={clear}>
          <Icon name="close" />
        </button>
      ) : null}
      </div>
      {open && (suggestions.length > 0 || typing) ? (
        <div className="place-suggest" id={listId} role="listbox" aria-label={`${label} suggestions`} onMouseDown={(event) => event.preventDefault()}>
          {suggestions.map((item, index) => (
            <button
              key={item.key}
              id={`${listId}-${index}`}
              type="button"
              role="option"
              aria-selected={index === active}
              className={`dir-result${index === active ? ' active' : ''}`}
              onClick={() => pick(item)}
            >
              {item.place ? <PlaceIcon place={item.place} /> : (
                <span className={`cell-icon${item.here ? ' accent' : ''}`}>
                  <Icon name={item.here ? 'locate' : 'pin'} />
                </span>
              )}
              <span>
                <span className="place-line"><strong>{item.name}</strong>{item.address ? `, ${item.address}` : ''}</span>
                <span className="faint">{item.detail}</span>
              </span>
            </button>
          ))}
          {typing && query.length < 2 ? <p className="faint dir-note">Keep typing for every suburb, station, street and place.</p> : null}
          {typing && searching ? <p className="faint dir-note">{found?.length ? 'Looking for stations, streets and places near you…' : 'Searching…'}</p> : null}
          {typing && found && !found.length && !note && !local.length ? <p className="faint dir-note">No places found. Try a suburb, station, street address or the name of a place.</p> : null}
          {note ? <p className="faint dir-note">{note}</p> : null}
          {typing && found?.some((place) => place.source === 'google') ? <p className="faint dir-note">{placesCredit(found)}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/** "M1 Metro, 48 min" or "T1 then 732 bus": a journey's lines, for the ride's title. */
function journeyTitle(option: TransitOption): string {
  const lines = option.lines.length ? option.lines.join(' then ') : option.modes.map((mode) => mode.replace('_', ' ')).join(' then ');
  return `${lines || 'Public transport'} · ${duration(option.totalMinutes)}`;
}

/**
 * A walk or cycle ride follows the route the server plans for it (the same
 * one the Map tab would draw); a Park&Ride or drive is not offered here. When
 * the route cannot be fetched, the ride runs straight between the ends and says so.
 */
async function rideMode(briefing: TripBriefing, mode: TripMode): Promise<RideRequest> {
  const journey = mode.journey!;
  const base: RideRequest = { title: `${mode.title} · ${duration(journey.totalMinutes)}`, from: briefing.from, to: briefing.to, legs: journey.legs, departAt: journey.departAt, arriveAt: journey.arriveAt, fareCents: fareCentsOf(journey.cost.items) };
  if (mode.kind !== 'walk' && mode.kind !== 'cycle') return base;
  try {
    const found = await api.directions({ from: briefing.from.location, to: briefing.to.location, mode: mode.kind, alternatives: false });
    const route = found.data.routes[0];
    if (!route) return base;
    const path = route.geometry.map(([lng, lat]) => ({ lng, lat }));
    return { ...base, legs: [{ mode: mode.kind, label: `${mode.title} to ${briefing.to.name}`, durationMinutes: journey.totalMinutes, distanceKm: Math.round(route.distanceMetres / 100) / 10, state: 'ESTIMATED', from: briefing.from.name, to: briefing.to.name, fromLocation: briefing.from.location, toLocation: briefing.to.location, path }] };
  } catch {
    return base;
  }
}

/** Where from, where to, and when: public transport as a departures board, then every other way that isn't driving. */
function PlanTrip({ settings, theme }: { settings: Settings; theme: 'dark' | 'light' }) {
  const [ride, setRide] = useState<RideRequest | null>(null);
  // A trip starts from where the traveller is: From is My location as soon as the phone knows it, and only To needs picking.
  const fix = useLocation().fix;
  const [from, setFrom] = useState<Spot | null>(() => {
    const known = getLocation().fix;
    return known ? { name: HERE, location: { lng: known.lng, lat: known.lat } } : null;
  });
  const fromTouched = useRef(false);
  useEffect(() => {
    void startLocation();
  }, []);
  useEffect(() => {
    if (!fix || fromTouched.current) return;
    setFrom((current) => (current && current.name !== HERE ? current : { name: HERE, location: { lng: fix.lng, lat: fix.lat } }));
  }, [fix]);
  const [to, setTo] = useState<Spot | null>(null);
  const [when, setWhen] = useState<When>('now');
  const [at, setAt] = useState(() => localValue(Date.now() + 30 * 60_000));
  const [briefing, setBriefing] = useState<TripBriefing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [focus, clearFocus] = useTripFocus();
  const [wanted, clearWanted] = useTripRequest();
  const [journey, clearJourney] = useJourneyRequest();
  const [laterLegs, nextLeg] = useLaterLegs();
  const [recent, setRecent] = useState<RecentTrip[]>(() => readRecentTrips());
  const latest = useRef(0);
  // The ends of the trip on the board, kept for Refresh once the fields have gone blank.
  const planned = useRef<{ from: Spot; to: Spot } | null>(null);

  const plan = useCallback(
    async (start: Spot, end: Spot) => {
      const ticket = ++latest.current;
      setLoading(true);
      setError(null);
      const food = foodToSend(settings);
      // Remembered on this device only, so the trip is one tap away next time.
      setRecent(rememberTrip({ from: { name: start.name, location: start.name === HERE ? null : start.location, stopId: start.stopId ?? null }, to: { name: end.name, location: end.name === HERE ? null : end.location, stopId: end.stopId ?? null }, at: Date.now(), kind: 'transit' }));
      try {
        const end_ = (spot: Spot) => ({ name: spot.name, location: spot.location, ...(spot.stopId ? { stopId: spot.stopId } : {}) });
        const response = await api.planTrip({
          from: end_(start),
          to: end_(end),
          ...(when === 'now' ? {} : { at: new Date(at).toISOString(), timeKind: when }),
          vehicle: { fuelType: settings.fuelType, litres: settings.litres, consumption: settings.consumption },
          ...(food ? { food } : {}),
          suggestFood: settings.suggestFood,
          ...opalCardToSend(settings),
        });
        if (ticket === latest.current) {
          setBriefing(response.data);
          planned.current = { from: start, to: end };
          // The fields keep the trip, so it is clear what the answer is for; change To for the next one.
          setFrom(start);
          setTo(end);
        }
      } catch (failure) {
        if (ticket === latest.current) {
          setBriefing(null);
          setError((failure as Error).message);
        }
      } finally {
        if (ticket === latest.current) setLoading(false);
      }
    },
    [settings, when, at],
  );

  // A trip opened from Ask MoveAU arrives already planned; a destination asked for on the map (or spoken) is planned from here. Otherwise the fields stay blank until the traveller picks.
  useEffect(() => {
    if (focus) {
      planned.current = { from: focus.from, to: focus.to };
      setFrom(focus.from);
      setTo(focus.to);
      setWhen('now');
      setBriefing(focus);
      setError(null);
      clearFocus();
    } else if (wanted) {
      const end = { name: wanted.name, location: wanted.location, ...(wanted.stopId ? { stopId: wanted.stopId } : {}), ...(wanted.googleId ? { googleId: wanted.googleId } : {}) };
      const known = getLocation().fix;
      if (!known) {
        setTo(end);
        setNote('Your location is not known yet. Pick where from.');
        clearWanted();
        return;
      }
      const start = { name: HERE, location: { lng: known.lng, lat: known.lat } };
      setFrom(start);
      setTo(end);
      setWhen('now');
      clearWanted();
      void plan(start, end);
    }
  }, [focus, wanted]);

  const pickRecent = (item: RecentTrip) => {
    tap();
    const fix = getLocation().fix;
    const here: Spot | null = fix ? { name: HERE, location: { lng: fix.lng, lat: fix.lat } } : null;
    const start = item.from.location ? { name: item.from.name, location: item.from.location, stopId: item.from.stopId ?? null } : here;
    const end = item.to.location ? { name: item.to.name, location: item.to.location, stopId: item.to.stopId ?? null } : here;
    if (!start || !end) {
      setNote('Your location is not known yet. Pick a station or suburb instead.');
      return;
    }
    setFrom(start);
    setTo(end);
    void plan(start, end);
  };

  // A trip from the History tab is planned as it was, "my location" found afresh.
  useEffect(() => {
    if (!journey) return;
    clearJourney();
    pickRecent({ from: journey.from, to: journey.to, at: Date.now() });
  }, [journey]);

  const pickHere = (which: 'from' | 'to') => async () => {
    const set = which === 'from' ? setFrom : setTo;
    setNote(null);
    try {
      const point = await currentPosition();
      set({ name: HERE, location: point });
    } catch (failure) {
      const reason = failure instanceof LocationError ? failure.reason : 'unavailable';
      setNote(reason === 'denied' ? 'Location access was refused. Pick a station or suburb, or allow location for MoveAU in Settings.' : 'Your location could not be found. Pick a station or suburb instead.');
    }
  };

  // Refresh (top bar): plan the trip shown again, from where the traveller is now if it starts at My location.
  const current = useRef({ briefing, plan });
  current.current = { briefing, plan };
  useEffect(
    () =>
      onRefresh((fresh) => {
        const { briefing: shown, plan: replan } = current.current;
        const ends = planned.current;
        if (!shown || !ends) return;
        const move = (spot: Spot) => (spot.name === HERE && fresh ? { name: HERE, location: { lng: fresh.lng, lat: fresh.lat } } : spot);
        void trackRefresh(replan(move(ends.from), move(ends.to)));
      }),
    [],
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    tap();
    if (!from || !to) {
      setError(!from && !to ? 'Pick where from and where to.' : !from ? 'Pick where from.' : 'Pick where to.');
      return;
    }
    if (from.name === to.name && from.name !== HERE) {
      setError('Pick two different places.');
      return;
    }
    void plan(from, to);
  };

  return (
    <>
      <form className="trip-form card" onSubmit={submit} aria-label="Plan a trip">
        <div className="trip-places">
          <PlaceField label="From" value={from} onClear={() => { setNote(null); fromTouched.current = true; setFrom(null); }} onPick={(spot) => { setNote(null); fromTouched.current = spot.name !== HERE; setFrom(spot); }} onHere={() => { fromTouched.current = false; void pickHere('from')(); }} />
          <button
            type="button"
            className="icon-btn trip-swap"
            aria-label="Swap start and destination"
            onClick={() => {
              tap();
              fromTouched.current = true;
              setFrom(to);
              setTo(from);
            }}
          >
            <Icon name="swap" />
          </button>
          <PlaceField label="To" value={to} here={false} onClear={() => { setNote(null); setTo(null); }} onPick={(spot) => { setNote(null); setTo(spot); }} onHere={() => void pickHere('to')()} />
        </div>
        <div className="segmented" role="group" aria-label="When">
          {([['now', 'Leave now'], ['depart', 'Leave at'], ['arrive', 'Arrive by']] as Array<[When, string]>).map(([choice, label]) => (
            <button key={choice} type="button" aria-pressed={when === choice} onClick={() => setWhen(choice)}>
              {label}
            </button>
          ))}
        </div>
        {when !== 'now' ? (
          <label className="trip-field">
            <span className="trip-field-label">{when === 'arrive' ? 'Arrive by' : 'Leave at'}</span>
            <input type="datetime-local" value={at} min={localValue(Date.now() - 3_600_000)} max={localValue(Date.now() + 14 * 86_400_000)} onChange={(event) => setAt(event.target.value)} required />
          </label>
        ) : null}
        {note ? <p className="faint">{note}</p> : null}
        <button type="submit" className="btn-primary block" disabled={loading}>
          {loading ? 'Planning…' : 'Plan trip'}
        </button>
      </form>
      {recent.length > 1 ? (
        <div className="recent-trips" role="group" aria-label="Recent trips">
          {recent.map((item) => (
            <button key={`${item.from.name}>${item.to.name}`} type="button" className="recent-trip" onClick={() => pickRecent(item)}>
              <Icon name="trips" />
              <span>
                <strong>{item.to.name}</strong>
                <span className="faint">from {item.from.name}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {error ? <p className="notice error" role="alert">{error}</p> : null}
      {loading && !briefing ? <Loading what="trains, Metro, buses, light rail and ferries" /> : null}
      {briefing && laterLegs.length ? (
        <button type="button" className="btn-primary block next-leg" onClick={() => { tap(); nextLeg(); }}>
          Next leg: {laterLegs[0]!.from.name} → {laterLegs[0]!.to.name}
          <span className="faint"> · {laterLegs.length} more {laterLegs.length === 1 ? 'leg' : 'legs'}</span>
        </button>
      ) : null}
      {briefing ? (
        <OpeningNotice
          googleId={planned.current?.to.googleId ?? null}
          name={briefing.to.name}
          arriveAt={boardOptions(briefing.modes.find((mode) => mode.kind === 'public_transport') ?? null)[0]?.arriveAt ?? null}
        />
      ) : null}
      {briefing ? (
        <Board
          briefing={briefing}
          settings={settings}
          loading={loading}
          onRide={(option: TransitOption) => setRide({ title: journeyTitle(option), from: briefing.from, to: briefing.to, legs: option.legs, departAt: option.departAt, arriveAt: option.arriveAt, fareCents: fareCentsOf([option.fare]) })}
          onRideMode={(mode: TripMode) => void rideMode(briefing, mode).then(setRide)}
        />
      ) : null}
      {ride ? <JourneyRide request={ride} theme={theme} onClose={() => setRide(null)} /> : null}
    </>
  );
}

function Commute() {
  const [sortBy, setSortBy] = useState<(typeof SORTS)[number]>('fastest');
  const commute = useApi(() => api.demoCommute(sortBy), [sortBy], 60_000);
  return (
    <>
      <p className="muted">
        Rouse Hill to Martin Place, leaving now, with the cost per trip, week and year. An unknown fare makes the total unknown; it is never counted as free. <DemoTag />
      </p>
      <div className="segmented" role="group" aria-label="Sort by">
        {SORTS.map((sort) => (
          <button key={sort} type="button" aria-pressed={sortBy === sort} onClick={() => setSortBy(sort)}>
            {journeyLabel(sort)}
          </button>
        ))}
      </div>
      {commute.error && !commute.data ? <ErrorNote message={commute.error} /> : null}
      {!commute.data ? (
        <Loading what="journeys" />
      ) : (
        <>
          <Notices notices={commute.data.data.notes} />
          <div className="grid-2">
            {commute.data.data.journeys.map((journey) => (
              <JourneyCard key={journey.id} journey={journey} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** Fuel savings is not public transport: the calculator is kept for the Drive tab's fuel sheet. */
const SECTIONS = [
  ['plan', 'Plan a trip'],
  ['commute', 'Commute costs'],
] as const;

export function Trips({ settings, live = false, theme = 'dark' }: { settings: Settings; live?: boolean; theme?: 'dark' | 'light' }) {
  const [section, setSection] = useState<(typeof SECTIONS)[number][0]>('plan');
  const [focus] = useTripFocus();
  useEffect(() => {
    if (focus) setSection('plan');
  }, [focus]);
  return (
    <div className="page">
      <ScreenTitle title="Plan a trip">
        {SECTIONS.filter(([id]) => !(live && id === 'commute')).length > 1 ? <div className="segmented" role="tablist" aria-label="Trips">
          {SECTIONS.filter(([id]) => !(live && id === 'commute')).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={section === id} aria-pressed={section === id} onClick={() => setSection(id)}>
              {label}
            </button>
          ))}
        </div> : null}
      </ScreenTitle>
      {section === 'plan' ? <PlanTrip settings={settings} theme={theme} /> : null}
      {section === 'commute' && !live ? <Commute /> : null}
    </div>
  );
}
