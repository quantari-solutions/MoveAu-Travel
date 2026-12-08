import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { PLACES, type Place } from '@moveau/assistant';
import { api, type Journey, type SavingsResult, type TripBriefing } from '../api';
import { Card, DemoTag, ErrorNote, Icon, Loading, Notices, ScreenTitle } from '../components';
import { clock, duration, journeyLabel, money } from '../format';
import { useTripFocus } from '../mapFocus';
import { currentPosition, LocationError } from '../location';
import { tap } from '../native';
import { foodToSend, type Settings } from '../settings';
import { useApi } from '../settings';
import { TripView } from '../TripView';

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
              <span className="mono">{money(item.amountCents)}</span>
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

function SavingsCalculator({ settings }: { settings: Settings }) {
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

interface Spot {
  name: string;
  location: { lng: number; lat: number };
}
type When = 'now' | 'depart' | 'arrive';
const HERE = 'My location';
const KIND_LABEL: Record<Place['kind'], string> = { station: 'Stations', suburb: 'Suburbs', city: 'Cities' };
const byName = (name: string): Spot | null => {
  const place = PLACES.find((entry) => entry.name === name);
  return place ? { name: place.name, location: place.location } : null;
};
/** A datetime-local value for a time, in this device's time zone. */
const localValue = (epochMs: number) => {
  const date = new Date(epochMs - new Date(epochMs).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
};

function PlaceSelect({ label, value, extra, onChange }: { label: string; value: Spot; extra: Spot[]; onChange: (name: string) => void }) {
  const kinds = ['station', 'suburb', 'city'] as const;
  return (
    <label className="trip-field">
      <span className="trip-field-label">{label}</span>
      <select aria-label={label} value={value.name} onChange={(event) => onChange(event.target.value)}>
        <option value={HERE}>{HERE}</option>
        {extra.filter((spot) => spot.name !== HERE).map((spot) => (
          <option key={spot.name} value={spot.name}>{spot.name}</option>
        ))}
        {kinds.map((kind) => (
          <optgroup key={kind} label={KIND_LABEL[kind]}>
            {PLACES.filter((place) => place.kind === kind).map((place) => (
              <option key={place.name} value={place.name}>{place.name}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

/** Where from, where to, and when: every way to go, delays, fuel, food and parking. */
function PlanTrip({ settings }: { settings: Settings }) {
  const [from, setFrom] = useState<Spot>(() => byName('Rouse Hill')!);
  const [to, setTo] = useState<Spot>(() => byName('Martin Place')!);
  const [extra, setExtra] = useState<Spot[]>([]);
  const [when, setWhen] = useState<When>('now');
  const [at, setAt] = useState(() => localValue(Date.now() + 30 * 60_000));
  const [briefing, setBriefing] = useState<TripBriefing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [focus, clearFocus] = useTripFocus();
  const latest = useRef(0);

  const plan = useCallback(
    async (start: Spot, end: Spot) => {
      const ticket = ++latest.current;
      setLoading(true);
      setError(null);
      const food = foodToSend(settings);
      try {
        const response = await api.planTrip({
          from: start,
          to: end,
          ...(when === 'now' ? {} : { at: new Date(at).toISOString(), timeKind: when }),
          vehicle: { fuelType: settings.fuelType, litres: settings.litres, consumption: settings.consumption },
          ...(food ? { food } : {}),
          suggestFood: settings.suggestFood,
        });
        if (ticket === latest.current) setBriefing(response.data);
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

  // A trip opened from Ask MoveAU arrives already planned; otherwise plan the commute once, so the screen is never empty.
  const first = useRef(true);
  useEffect(() => {
    if (focus) {
      setFrom(focus.from);
      setTo(focus.to);
      setExtra((current) => [...current.filter((spot) => spot.name !== focus.from.name && spot.name !== focus.to.name), ...[focus.from, focus.to].filter((spot) => !byName(spot.name))]);
      setWhen('now');
      setBriefing(focus);
      setError(null);
      clearFocus();
    } else if (first.current) {
      void plan(from, to);
    }
    first.current = false;
  }, [focus]);

  const choose = (which: 'from' | 'to') => async (name: string) => {
    const set = which === 'from' ? setFrom : setTo;
    setNote(null);
    if (name !== HERE) {
      set(byName(name) ?? extra.find((spot) => spot.name === name)!);
      return;
    }
    try {
      const point = await currentPosition();
      const here = { name: HERE, location: point };
      setExtra((current) => [...current.filter((spot) => spot.name !== HERE), here]);
      set(here);
    } catch (failure) {
      const reason = failure instanceof LocationError ? failure.reason : 'unavailable';
      setNote(reason === 'denied' ? 'Location access was refused. Pick a station or suburb, or allow location for MoveAU in Settings.' : 'Your location could not be found. Pick a station or suburb instead.');
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    tap();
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
          <PlaceSelect label="From" value={from} extra={extra} onChange={(name) => void choose('from')(name)} />
          <button
            type="button"
            className="icon-btn trip-swap"
            aria-label="Swap start and destination"
            onClick={() => {
              tap();
              setFrom(to);
              setTo(from);
            }}
          >
            <Icon name="swap" />
          </button>
          <PlaceSelect label="To" value={to} extra={extra} onChange={(name) => void choose('to')(name)} />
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
      {error ? <p className="notice error" role="alert">{error}</p> : null}
      {loading && !briefing ? <Loading what="every way to go" /> : null}
      {briefing ? <div className={loading ? 'is-stale' : ''}><TripView briefing={briefing} /></div> : null}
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

const SECTIONS = [
  ['plan', 'Plan a trip'],
  ['commute', 'Commute costs'],
  ['fuel', 'Fuel savings'],
] as const;

export function Trips({ settings, live = false }: { settings: Settings; live?: boolean }) {
  const [section, setSection] = useState<(typeof SECTIONS)[number][0]>('plan');
  const [focus] = useTripFocus();
  useEffect(() => {
    if (focus) setSection('plan');
  }, [focus]);
  return (
    <div className="page">
      <ScreenTitle title="Trips">
        <div className="segmented" role="tablist" aria-label="Trips">
          {SECTIONS.filter(([id]) => !(live && id === 'commute')).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={section === id} aria-pressed={section === id} onClick={() => setSection(id)}>
              {label}
            </button>
          ))}
        </div>
      </ScreenTitle>
      {section === 'plan' ? <PlanTrip settings={settings} /> : null}
      {section === 'commute' && !live ? <Commute /> : null}
      {section === 'fuel' ? <SavingsCalculator settings={settings} /> : null}
    </div>
  );
}
