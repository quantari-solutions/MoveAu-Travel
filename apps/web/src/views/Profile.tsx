import { introStatus } from '../Intro';
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { CUISINES, CUISINE_LABELS, DIETS, DIET_LABELS, FUEL_TYPES, FUEL_TYPE_LABELS, OPAL_CARDS, OPAL_CARD_LABELS, type Cuisine, type Diet, type FuelType, type OpalCard } from '@moveau/shared-types';
import { api, apiUrl } from '../api';
import { Card, ErrorNote, Icon, Loading, ScreenTitle } from '../components';
import { age } from '../format';
import { isNative, platform, tap } from '../native';
import { useServerVoiceStatus, useSpeech } from '../voice';
import { describeVoice, PHONE_VOICE_ID, SERVER_VOICE_ID } from '../voices';
import { DEFAULT_EV_NEEDS, NO_FOOD_PREFERENCES, foodProfileText, priceLevelFor, type EvNeeds, type RoutinePlace, type Settings, type SpeakChoice, type ThemeChoice, type TravelStyle, type VehicleKind } from '../settings';
import { takeProfileRequest, type ProfileCategory } from '../profileNav';
import { daysWords } from '../routine';
import { clearTripLog, onTripLogChange, readTripLog } from '../tripLog';
import { MIN_KW_CHOICES, PLUG_LABELS } from '../ev';
import { suggestCars } from '../cars';
import { CAR_COLOURS } from '../carBody';
import { useApi } from '../settings';
import { NavigationCard, ReportCard, UpdatesCard } from './Support';
import { RoutineCard } from './RoutineCard';
import { ProfileVoiceCard } from './ProfileVoice';

const STATUS_TONE: Record<string, string> = { CONNECTED: 'good', LIVE: 'good', DEMO: '', CONFIGURED: '', ERROR: 'bad', MISSING_CREDENTIALS: 'bad', DISABLED: 'neutral', NOT_IMPLEMENTED: 'neutral', BUILT_NOT_ENABLED: 'neutral', PLANNED: 'neutral', NONE: 'neutral' };
const statusTag = (status: string) => <span className={`tag ${STATUS_TONE[status] ?? 'neutral'}`}>{status.replaceAll('_', ' ').toLowerCase()}</span>;

function Providers() {
  const providers = useApi(() => api.providers(), [], 60_000);
  const coverage = useApi(() => api.coverage(), [], 60_000);
  const now = Date.now();
  return (
    <>
      <Card title="Coverage by state" action={<span className="faint">Live only after a successful fetch</span>}>
        {!coverage.data ? (
          coverage.error ? <ErrorNote message={coverage.error} /> : <Loading what="coverage" />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>State</th><th>Transport</th><th>Parking</th><th>Traffic</th><th>Fuel</th></tr>
              </thead>
              <tbody>
                {Object.entries(coverage.data.data).map(([state, row]) => (
                  <tr key={state}>
                    <th scope="row">{state}</th>
                    {(['transport', 'parking', 'traffic', 'fuel'] as const).map((group) => (
                      <td key={group} title={row[group].providers.join(', ')}>{statusTag(row[group].status)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Data providers">
        {!providers.data ? (
          providers.error ? <ErrorNote message={providers.error} /> : <Loading what="providers" />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Provider</th><th>Status</th><th>Verified</th><th>Last success</th></tr>
              </thead>
              <tbody>
                {providers.data.data.map((provider) => (
                  <tr key={provider.id}>
                    <td>
                      <strong>{provider.name}</strong>
                      {provider.paid ? <span className="tag neutral" style={{ marginLeft: 6 }}>paid</span> : null}
                      <div className="faint">{provider.jurisdictions.join(', ')} · {provider.reason}</div>
                    </td>
                    <td>{statusTag(provider.status)}</td>
                    <td className="faint">{provider.verification.replaceAll('_', ' ').toLowerCase()}</td>
                    <td className="faint">{provider.lastSuccessAt ? age(provider.lastSuccessAt, now) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function Costs() {
  const register = useApi(() => api.register(), []);
  const projections = useApi(() => api.projections(), []);
  const typical = projections.data?.data.filter((projection) => projection.profile === 'typical') ?? [];
  return (
    <>
      <Card title="Projected monthly API cost (typical use)" action={<a className="faint" href={apiUrl('/costs/projections.csv')}>CSV ↓</a>}>
        {!projections.data ? (
          projections.error ? <ErrorNote message={projections.error} /> : <Loading what="projections" />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Monthly users</th><th>Known cost</th><th>Unknown</th></tr>
              </thead>
              <tbody>
                {typical.map((projection) => (
                  <tr key={projection.monthlyActiveUsers}>
                    <td className="mono">{projection.monthlyActiveUsers.toLocaleString('en-AU')}</td>
                    <td className="mono">{Object.entries(projection.knownByCurrency).map(([currency, amount]) => `${currency} ${Number(amount).toLocaleString('en-AU', { minimumFractionDigits: 2 })}`).join(' + ') || '0'}</td>
                    <td className="faint">{projection.unknownSkus.length ? projection.unknownSkus.join(', ') : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="faint" style={{ marginTop: 8 }}>Not converted to AUD until a dated exchange rate is set. Unknown SKUs have unpublished prices, so real totals are higher.</p>
          </div>
        )}
      </Card>
      <Card title="Pricing register">
        {!register.data ? (
          register.error ? <ErrorNote message={register.error} /> : <Loading what="pricing" />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Service</th><th>Unit</th><th>Pricing</th><th>Verified</th></tr>
              </thead>
              <tbody>
                {register.data.data.map((schedule) => (
                  <tr key={schedule.sku}>
                    <td><strong>{schedule.vendor}</strong><div className="faint">{schedule.sku}</div></td>
                    <td className="faint">{schedule.billingUnit}</td>
                    <td className="faint">
                      {schedule.quotationRequired
                        ? 'Quote required'
                        : schedule.tiers.map((tier) => `${tier.upTo === null ? 'then' : `up to ${tier.upTo.toLocaleString('en-AU')}`}: ${tier.unitPrice === null ? 'unpublished' : tier.unitPrice === '0' ? 'free' : `${schedule.currency} ${tier.unitPrice}/${schedule.perUnits.toLocaleString('en-AU')}`}`).join('; ')}
                      {schedule.baseFee !== '0' ? ` + ${schedule.currency} ${schedule.baseFee}/${schedule.period}` : ''}
                    </td>
                    <td className="faint">{schedule.verifiedOn ?? 'not verified'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function Admin() {
  const [token, setToken] = useState(() => sessionStorage.getItem('moveau.admin') ?? '');
  const [data, setData] = useState<{ budget: Record<string, unknown>; usage: { lines: Array<{ sku: string; units: number; billing: { amount: string | null; currency: string; status: string } }> } } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    setError(null);
    try {
      const [budget, usage] = await Promise.all([api.admin<Record<string, unknown>>('budget', token), api.admin<{ lines: Array<{ sku: string; units: number; billing: { amount: string | null; currency: string; status: string } }> }>('api-usage', token)]);
      sessionStorage.setItem('moveau.admin', token);
      setData({ budget: budget.data, usage: usage.data });
    } catch (caught) {
      setData(null);
      setError((caught as Error).message);
    }
  };
  return (
    <Card title="Spend and budget (admin)">
      <div className="legs">
        <input type="password" placeholder="Admin token" aria-label="Admin token" value={token} onChange={(event) => setToken(event.target.value)} style={{ maxWidth: 320 }} />
        <button type="button" className="btn-outline" onClick={load}>Unlock</button>
      </div>
      <p className="faint" style={{ marginTop: 6 }}>The token stays in this browser tab only.</p>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {data ? (
        <div className="list" style={{ marginTop: 10 }}>
          <div className="kpis">
            <div className="kpi"><div className="kpi-value">${String(data.budget.spentAud)}</div><div className="kpi-label">spent this month (AUD)</div></div>
            <div className="kpi"><div className="kpi-value">${String(data.budget.budgetAud)}</div><div className="kpi-label">approved budget</div></div>
            <div className="kpi"><div className="kpi-value">{String(data.budget.level).replaceAll('_', ' ')}</div><div className="kpi-label">status</div></div>
          </div>
          {data.usage.lines.length === 0 ? <div className="empty">No metered provider requests this month.</div> : null}
          {data.usage.lines.map((line) => (
            <div key={line.sku} className="row">
              <div className="row-main"><div className="row-title">{line.sku}</div><div className="faint">{line.units.toLocaleString('en-AU')} {line.sku.startsWith('anthropic-claude-') ? 'tokens' : 'requests'} · {line.billing.status.replaceAll('_', ' ').toLowerCase()}</div></div>
              <span className="mono">{line.billing.amount === null ? 'unknown' : `${line.billing.currency} ${line.billing.amount}`}</span>
            </div>
          ))}
        </div>
      ) : null}
    </Card>
  );
}

/** Who pays Child/Youth and Concession fares, as transportnsw.info puts it (read 8 December 2026). */
const OPAL_CARD_HINTS: Record<OpalCard, string> = {
  adult: 'Adult fares. Choose Child/Youth or Concession if you travel on one of those cards.',
  child: 'For children aged 4 to 15 and eligible school students aged 16 or older. Children aged 3 and under travel free.',
  concession: 'For eligible tertiary students, Centrelink customers, and apprentices and trainees. Carry your proof of entitlement when you travel.',
};

/** Which Opal card public transport fares are worked out for. Kept on this device. */
function OpalCardCard({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  return (
    <Card title="Opal card">
      <div className="segmented" role="group" aria-label="Opal card">
        {OPAL_CARDS.map((card) => (
          <button key={card} type="button" aria-pressed={settings.opalCard === card} onClick={() => update({ opalCard: card })}>
            {OPAL_CARD_LABELS[card]}
          </button>
        ))}
      </div>
      <p className="muted" style={{ marginTop: 10 }}>{OPAL_CARD_HINTS[settings.opalCard] ?? OPAL_CARD_HINTS.adult}</p>
      <p className="faint" style={{ marginTop: 6 }}>
        Trip fares are worked out for this card. It stays on this phone and is sent only with a trip or a question; MoveAU doesn't store it. Gold Senior/Pensioner fares aren't worked out yet.
      </p>
    </Card>
  );
}

/** What the traveller eats, for food suggestions on trips. Kept on this device. */
function FoodCard({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  const food = settings.food;
  const setFood = (patch: Partial<Settings['food']>) => update({ food: { ...food, ...patch } });
  const toggleDiet = (diet: Diet) => setFood({ diets: food.diets.includes(diet) ? food.diets.filter((item) => item !== diet) : [...food.diets, diet] });
  // Each cuisine cycles: no preference, then like, then avoid.
  const cycle = (cuisine: Cuisine) => {
    if (food.likes.includes(cuisine)) setFood({ likes: food.likes.filter((item) => item !== cuisine), avoid: [...food.avoid, cuisine] });
    else if (food.avoid.includes(cuisine)) setFood({ avoid: food.avoid.filter((item) => item !== cuisine) });
    else setFood({ likes: [...food.likes, cuisine] });
  };
  const stateOf = (cuisine: Cuisine) => (food.likes.includes(cuisine) ? 'like' : food.avoid.includes(cuisine) ? 'avoid' : 'none');
  const favourite = settings.favouriteCuisine;
  // The first choice is not also an "other" like or an avoid.
  const chooseFavourite = (value: string) => {
    const picked = (CUISINES as readonly string[]).includes(value) ? (value as Cuisine) : null;
    update({
      favouriteCuisine: picked,
      food: picked ? { ...food, likes: food.likes.filter((item) => item !== picked), avoid: food.avoid.filter((item) => item !== picked) } : food,
    });
  };
  const byName = [...CUISINES].sort((a, b) => CUISINE_LABELS[a].localeCompare(CUISINE_LABELS[b]));
  return (
    <Card title="Food on your trips">
      <div className="list">
        <label className="switch-row">
          <span>
            <strong>Suggest something to eat</strong>
            <span className="faint">On the way when you drive, near where you're going when you take public transport.</span>
          </span>
          <input type="checkbox" role="switch" className="switch" checked={settings.suggestFood} onChange={(event) => update({ suggestFood: event.target.checked })} />
        </label>
        <div>
          <p className="field-label">Diet</p>
          <div className="chips">
            {DIETS.map((diet) => (
              <button key={diet} type="button" className="chip" aria-pressed={food.diets.includes(diet)} onClick={() => toggleDiet(diet)}>
                {DIET_LABELS[diet]}
              </button>
            ))}
          </div>
          <p className="faint">Only places that say they cater for every diet you pick are suggested. A place that doesn't say is left out.</p>
        </div>
        <div>
          <label className="field food-favourite">
            <span className="field-label">First choice</span>
            <select value={favourite ?? ''} onChange={(event) => chooseFavourite(event.target.value)}>
              <option value="">No first choice</option>
              {byName.map((cuisine) => (
                <option key={cuisine} value={cuisine}>
                  {CUISINE_LABELS[cuisine]}
                </option>
              ))}
            </select>
          </label>
          <p className="faint">Places serving your first choice are suggested first, then the other cuisines you like.</p>
        </div>
        <div>
          <p className="field-label">Other cuisines you like</p>
          <p className="faint">Tap once if you like it, twice to avoid it, again to clear.</p>
          <div className="chips">
            {CUISINES.filter((cuisine) => cuisine !== favourite).map((cuisine) => {
              const state = stateOf(cuisine);
              return (
                <button
                  key={cuisine}
                  type="button"
                  className={`chip cuisine ${state}`}
                  aria-label={`${CUISINE_LABELS[cuisine]}: ${state === 'like' ? 'liked' : state === 'avoid' ? 'avoided' : 'no preference'}`}
                  onClick={() => cycle(cuisine)}
                >
                  {state === 'like' ? <Icon name="saved" /> : state === 'avoid' ? <Icon name="close" /> : null}
                  {CUISINE_LABELS[cuisine]}
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <label className="field money-field">
            <span className="field-label">Budget a meal</span>
            <span className="money-input">
              <span className="money-sign" aria-hidden="true">$</span>
              <input
                type="number"
                inputMode="decimal"
                min={1}
                max={999}
                step={1}
                placeholder="Any price"
                aria-label="Most to spend on a meal, in dollars a person"
                value={settings.mealBudget ?? ''}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  update({ mealBudget: event.target.value === '' || !Number.isFinite(value) || value <= 0 ? null : Math.min(999, Math.round(value)) });
                }}
              />
            </span>
          </label>
          <p className="faint">
            {settings.mealBudget ? `Places rated dearer than the ${'$'.repeat(priceLevelFor(settings.mealBudget) ?? 1)} band are left out. ` : 'Leave it empty for any price. '}
            A place that doesn't say what it charges is still suggested.
          </p>
        </div>
        <p className="faint">
          Kept on this device. It goes with a trip request only to pick suggestions, and MoveAU does not store it. You can also tell Ask MoveAU, for example “I'm vegetarian and I love Thai”.
        </p>
        {favourite || food.diets.length || food.likes.length || food.avoid.length || food.maxPriceLevel !== null || settings.mealBudget !== null ? (
          <div>
            <button type="button" className="btn-outline" onClick={() => update({ food: NO_FOOD_PREFERENCES, favouriteCuisine: null, mealBudget: null })}>
              Clear food preferences
            </button>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

const VOICE_SAMPLE = "Hi, I'm MoveAU. Tell me where you're going, and I'll find the best way to get there.";

/** Which voice reads answers aloud. MoveAU picks the most natural one installed unless the traveller picks another. */
function VoicePicker({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  const speech = useSpeech(settings.voice);
  const server = useServerVoiceStatus();
  if (!speech.supported) return <p className="faint">This browser can't read answers aloud.</p>;
  const best = speech.voices[0] ?? null;
  const serverOn = server?.available ?? false;
  const chosen = settings.voice === SERVER_VOICE_ID && serverOn ? SERVER_VOICE_ID : settings.voice === PHONE_VOICE_ID ? PHONE_VOICE_ID : speech.voices.some((voice) => voice.id === settings.voice) ? settings.voice! : '';
  const serverName = server?.provider === 'elevenlabs' ? 'ElevenLabs' : 'Google';
  const automatic = serverOn ? `Automatic (MoveAU natural voice)` : best ? `Automatic (${best.shortName})` : 'Automatic';
  const where = isNative() ? platform() : 'web';
  const tip =
    where === 'ios'
      ? 'For a more natural, human voice, download one on your iPhone: in Settings, search for “Voices”, open English, and download a Premium or Enhanced voice, such as Lee or Karen (Australia). Come back to MoveAU and it is used automatically.'
      : where === 'android'
        ? 'For a more natural voice, in Settings search for “Text-to-speech”, open the Google engine’s settings, and install the English (Australia) voice data.'
        : 'This browser only has basic voices. Microsoft Edge’s “Natural” voices and Safari’s Premium voices sound much more human.';
  return (
    <div className="voice-picker">
      <div className="voice-row">
        <label className="field">
          Voice
          <select value={chosen} onChange={(event) => update({ voice: event.target.value || null })}>
            <option value="">{automatic}</option>
            {serverOn ? <option value={SERVER_VOICE_ID}>MoveAU natural voice · Australian · Human-like ({serverName})</option> : null}
            {serverOn ? <option value={PHONE_VOICE_ID}>{best ? `This phone's own voice (${best.shortName})` : "This phone's own voice"}</option> : null}
            {speech.voices.map((voice) => (
              <option key={voice.id} value={voice.id}>
                {describeVoice(voice)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn-outline small" onClick={() => (speech.speaking ? speech.cancel() : speech.speak(VOICE_SAMPLE))}>
          {speech.speaking ? 'Stop' : 'Hear this voice'}
        </button>
      </div>
      {speech.natural ? (
        <p className="faint">
          Answers are read by MoveAU's natural voice, made on MoveAU's server by {serverName}'s neural speech. Only the words of each answer are sent there, never your location. If it can't answer, the phone's own voice reads.
        </p>
      ) : speech.voice ? (
        <p className="faint">Answers are read by {describeVoice(speech.voice)}.</p>
      ) : null}
      {!serverOn && server ? <p className="faint">The human-like natural voice is not switched on on this server ({server.reason ?? 'not available'}). It needs a Google Cloud Text-to-Speech or ElevenLabs key on the server; see the deployment notes.</p> : null}
      {!speech.natural && best && best.quality !== 'natural' ? <p className="faint">{tip}</p> : null}
    </div>
  );
}

/** Who the traveller is and what they drive. Kept on this device; never sent anywhere. */
/**
 * The car, picked from the makes and models sold in Australia as the traveller types ("jae" offers every Jaecoo,
 * "corolla" offers Toyota Corolla). Anything can still be typed in full. The list is bundled: nothing is sent.
 */
function CarField({ value, onChange }: { value: string; onChange: (car: string) => void }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const suggestions = useMemo(() => (open ? suggestCars(value, 8).filter((car) => car !== value) : []), [open, value]);
  const pick = (car: string) => {
    tap();
    onChange(car);
    setOpen(false);
    setActive(-1);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!suggestions.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => (index + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => (index <= 0 ? suggestions.length - 1 : index - 1));
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      pick(suggestions[active]!);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };
  return (
    <label className="field place-field">
      Your car
      <input
        type="text"
        maxLength={60}
        placeholder="Type a make or model"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={suggestions.length > 0}
        aria-autocomplete="list"
        aria-controls="car-suggestions"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
      />
      {suggestions.length ? (
        <div className="place-suggest" id="car-suggestions" role="listbox" aria-label="Cars">
          {suggestions.map((car, index) => (
            <button
              key={car}
              type="button"
              role="option"
              aria-selected={index === active}
              className={`dir-result${index === active ? ' active' : ''}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(car)}
            >
              <div className="row-main"><div className="row-title">{car}</div></div>
            </button>
          ))}
        </div>
      ) : null}
    </label>
  );
}

/**
 * A number the traveller can clear and retype: the box keeps whatever is typed, even nothing, and the saved value only
 * changes once what is typed is a number. Leaving the box tidies it: empty goes back to the saved value, and anything
 * outside the range is pulled to the nearest end.
 */
function NumberField({ label, value, min, max, step, fallback, onChange }: { label: string; value: number; min: number; max: number; step: number; fallback: number; onChange: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  const [editing, setEditing] = useState(false);
  // Discard, or a save from elsewhere, puts the stored value back while the box is not being typed in.
  useEffect(() => {
    if (!editing) setText(String(value));
  }, [value, editing]);
  const clamp = (number: number) => Math.min(max, Math.max(min, number));
  return (
    <label className="field">
      {label}
      <input
        type="number"
        inputMode={step < 1 ? 'decimal' : 'numeric'}
        min={min}
        max={max}
        step={step}
        value={text}
        onFocus={() => setEditing(true)}
        onChange={(event) => {
          setText(event.target.value);
          const number = Number(event.target.value);
          if (event.target.value !== '' && Number.isFinite(number) && number >= min && number <= max) onChange(number);
        }}
        onBlur={() => {
          setEditing(false);
          const number = Number(text);
          const settled = text === '' || !Number.isFinite(number) ? (Number.isFinite(value) ? value : fallback) : clamp(number);
          setText(String(settled));
          if (settled !== value) onChange(settled);
        }}
      />
    </label>
  );
}

type CardProps = { settings: Settings; update: (patch: Partial<Settings>) => void };

function NameCard({ settings, update }: CardProps) {
  return (
    <Card title="Your name">
      <label className="field">
        What should MoveAU call you?
        <input type="text" maxLength={40} autoComplete="given-name" placeholder="Optional" value={settings.name} onChange={(event) => update({ name: event.target.value })} />
      </label>
      <p className="faint" style={{ marginTop: 10 }}>Used in greetings only. It stays on this phone and is never sent.</p>
    </Card>
  );
}

function AccessCard({ settings, update }: CardProps) {
  return (
    <Card title="Accessibility">
      <label className="switch-row">
        <span>
          <strong>Accessible parking first</strong>
          <span className="faint">For a Mobility Parking Scheme permit. Parking lists and the map open on accessible (disabled) bays; you can switch to standard bays any time. Where the bays are comes from OpenStreetMap; no live feed counts them.</span>
        </span>
        <input type="checkbox" role="switch" className="switch" checked={settings.accessibleParking} onChange={(event) => update({ accessibleParking: event.target.checked })} />
      </label>
    </Card>
  );
}

function CarCard({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  return (
    <Card title="Your car">
      <div className="form-grid">
        <CarField value={settings.car} onChange={(car) => update({ car })} />
      </div>
      <div className="field" style={{ marginTop: 12 }}>
        Your car runs on
        <div className="segmented" role="group" aria-label="Your car runs on">
          {(['fuel', 'electric', 'hybrid'] as VehicleKind[]).map((kind) => (
            <button key={kind} type="button" aria-pressed={(settings.vehicleKind ?? 'fuel') === kind} onClick={() => update({ vehicleKind: kind })}>
              {kind === 'fuel' ? 'Fuel' : kind === 'electric' ? 'Electric' : 'Plug-in hybrid'}
            </button>
          ))}
        </div>
        <span className="faint">The map shows {settings.vehicleKind === 'electric' ? 'EV chargers' : settings.vehicleKind === 'hybrid' ? 'both fuel stations and EV chargers' : 'fuel stations'} to match.</span>
      </div>
      {settings.vehicleKind !== 'electric' ? (
      <div className="form-grid" style={{ marginTop: 12 }}>
        <label className="field">
          Fuel
          <select value={settings.fuelType} onChange={(event) => update({ fuelType: event.target.value as FuelType })}>
            {FUEL_TYPES.map((code) => (
              <option key={code} value={code}>{FUEL_TYPE_LABELS[code]}</option>
            ))}
          </select>
        </label>
        <NumberField label="Tank size (litres)" value={settings.litres} min={5} max={200} step={1} fallback={50} onChange={(litres) => update({ litres })} />
        <NumberField label="Consumption (L/100 km)" value={settings.consumption} min={2} max={40} step={0.1} fallback={8} onChange={(consumption) => update({ consumption })} />
      </div>
      ) : null}
      {settings.vehicleKind !== 'electric' ? <p className="faint" style={{ marginTop: 10 }}>The Drive tab uses this: the cheapest fuel for your car, what a full tank costs, and the fuel a route burns. It stays on this phone.</p> : null}
    </Card>
  );
}

/** What the car needs from a charger: plug, power, the most to pay, and the battery a charge is costed for. */
function EvCard({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  const ev: EvNeeds = { ...DEFAULT_EV_NEEDS, ...(settings.ev ?? {}) };
  const set = (change: Partial<EvNeeds>) => update({ ev: { ...ev, ...change } });
  return (
    <Card title="Charging your EV">
      <div className="form-grid">
        <label className="field">
          Plug your car takes
          <select value={ev.plug} onChange={(event) => set({ plug: event.target.value as EvNeeds['plug'] })}>
            {(['any', 'type2', 'ccs2', 'chademo', 'tesla', 'type1'] as const).map((plug) => (
              <option key={plug} value={plug}>{PLUG_LABELS[plug]}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Least charging power
          <select value={ev.minKw} onChange={(event) => set({ minKw: Number(event.target.value) })}>
            {MIN_KW_CHOICES.map((kw) => (
              <option key={kw} value={kw}>{kw === 0 ? 'Any power' : `${kw} kW or more${kw >= 50 ? ' (fast)' : ''}`}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Most to pay
          <select value={ev.maxPricePerKwh === null ? '' : String(ev.maxPricePerKwh)} onChange={(event) => set({ maxPricePerKwh: event.target.value === '' ? null : Number(event.target.value) })}>
            <option value="">Any price</option>
            {[0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map((price) => (
              <option key={price} value={price}>Up to ${price.toFixed(2)} a kWh</option>
            ))}
          </select>
        </label>
        <NumberField label="Battery (usable kWh)" value={ev.batteryKwh} min={5} max={200} step={1} fallback={60} onChange={(batteryKwh) => set({ batteryKwh })} />
      </div>
      <label className="switch-row" style={{ marginTop: 14 }}>
        <span>
          <strong>Show chargers with no listed price</strong>
          <span className="faint">Many operators don't publish their price openly. These show in grey, after the priced ones.</span>
        </span>
        <input type="checkbox" role="switch" className="switch" checked={ev.showUnpriced} onChange={(event) => set({ showUnpriced: event.target.checked })} />
      </label>
      <p className="faint" style={{ marginTop: 10 }}>
        The map shows only chargers that suit these, cheapest first and coloured green (cheapest), amber and red (dearest). A charge from 10% to 80% is costed for your battery. Chargers and prices come from Open Charge Map, as operators list them; they can be out of date, so check the charger or its app before you plug in. This stays on this phone.
      </p>
    </Card>
  );
}

const CATEGORIES: Array<{ id: ProfileCategory; label: string; icon: string }> = [
  { id: 'personal', label: 'Personal information', icon: 'profile' },
  { id: 'vehicles', label: 'My vehicles', icon: 'drive' },
  { id: 'transport', label: 'Public transport', icon: 'public_transport' },
  { id: 'routine', label: 'My daily routine', icon: 'history' },
  { id: 'preferences', label: 'Travel preferences', icon: 'directions' },
  { id: 'history', label: 'Travel history', icon: 'chart' },
  { id: 'budget', label: 'Budget and goals', icon: 'saved' },
  { id: 'places', label: 'Saved places', icon: 'pin' },
  { id: 'food', label: 'Food and lifestyle', icon: 'food' },
  { id: 'safety', label: 'Safety and accessibility', icon: 'accessible' },
  { id: 'notifications', label: 'Notifications', icon: 'alert' },
  { id: 'privacy', label: 'Privacy and app settings', icon: 'layers' },
];

const STYLE_WORDS: Record<TravelStyle, string> = { mixed: 'A mix', drive: 'Mostly driving', transit: 'Mostly public transport', active: 'Mostly walking or cycling' };
const KIND_WORDS: Record<VehicleKind, string> = { fuel: 'Fuel', electric: 'Electric', hybrid: 'Plug-in hybrid' };
const BUDGETS = [50, 75, 100, 150, 200, 300, 400];

/** One line under each category: what is set, in the traveller's words. */
export function categorySummary(id: ProfileCategory, settings: Settings, trips: number): string {
  switch (id) {
    case 'personal':
      return settings.name.trim() || 'Add your name (optional)';
    case 'vehicles':
      return settings.car.trim() ? `${settings.car.trim()} · ${KIND_WORDS[settings.vehicleKind]}` : `${KIND_WORDS[settings.vehicleKind]} car`;
    case 'transport':
      return `${OPAL_CARD_LABELS[settings.opalCard]} Opal`;
    case 'routine':
      return settings.routine ? `${daysWords(settings.routine.days)}, at work by ${settings.routine.arriveBy}` : 'Not set up';
    case 'preferences':
      return STYLE_WORDS[settings.travelStyle];
    case 'history':
      return !settings.recordTrips ? 'Recording is off' : trips === 1 ? '1 trip recorded' : `${trips} trips recorded`;
    case 'budget':
      return settings.weeklyBudget ? `$${settings.weeklyBudget} a week` : 'No budget set';
    case 'places':
      return [settings.routine?.home ? 'Home' : null, settings.routine?.work ? 'Work' : null].filter(Boolean).join(' and ') || 'Home, work and favourites';
    case 'food':
      return foodProfileText(settings, { cuisine: CUISINE_LABELS, diet: DIET_LABELS }) ?? 'No preferences';
    case 'safety':
      return settings.accessibleParking ? 'Accessible parking first' : 'Speed and break alerts are on';
    case 'notifications':
      return settings.routine ? (settings.routine.alerts ? 'Wake and leave alerts on' : 'Alerts off') : 'Updates';
    case 'privacy':
      return `${settings.theme[0]!.toUpperCase()}${settings.theme.slice(1)} theme`;
  }
}

function PlacesCard({ settings, open, go }: { settings: Settings; open: (category: ProfileCategory) => void; go: (tab: string) => void }) {
  const routine = settings.routine;
  return (
    <Card title="Saved places">
      <div className="list">
        {([['Home', routine?.home ?? null], ['Work', routine?.work ?? null]] as Array<[string, RoutinePlace | null]>).map(([label, place]) => (
          <div className="row" key={label}>
            <span className="cell-icon"><Icon name="pin" /></span>
            <div className="row-main">
              <div className="row-title">{label}</div>
              <div className="faint">{place ? place.name : 'Not set'}</div>
            </div>
            <button type="button" className="btn-outline small" onClick={() => { tap(); open('routine'); }}>{place ? 'Change' : 'Set'}</button>
          </div>
        ))}
      </div>
      <p className="faint" style={{ margin: '12px 0' }}>Favourite restaurants, car parks and fuel stations are on your Dashboard.</p>
      <button type="button" className="btn-outline" onClick={() => { tap(); go('extras'); }}>Open the Dashboard</button>
    </Card>
  );
}

function HistoryCard({ settings, update, trips }: CardProps & { trips: number }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <Card title="Travel history">
      <label className="switch-row">
        <span>
          <strong>Record my trips</strong>
          <span className="faint">Fills in your Dashboard: distance, time and cost of each trip. Kept on this phone only, with no places or positions.</span>
        </span>
        <input type="checkbox" role="switch" className="switch" checked={settings.recordTrips} onChange={(event) => update({ recordTrips: event.target.checked })} />
      </label>
      <p className="muted" style={{ margin: '14px 0 10px' }}>{trips === 1 ? '1 trip is' : `${trips} trips are`} kept on this phone.</p>
      {confirming ? (
        <div className="dash-clear">
          <span>Delete every trip?</span>
          <button type="button" className="btn-outline small" onClick={() => { tap(); clearTripLog(); setConfirming(false); }}>Delete</button>
          <button type="button" className="btn-outline small" onClick={() => setConfirming(false)}>Keep</button>
        </div>
      ) : (
        <button type="button" className="btn-outline" disabled={!trips} onClick={() => setConfirming(true)}>Delete my trips</button>
      )}
    </Card>
  );
}

function BudgetCard({ settings, update }: CardProps) {
  return (
    <Card title="Weekly travel budget">
      <label className="field">
        Most to spend in a week
        <select value={settings.weeklyBudget === null ? '' : String(settings.weeklyBudget)} onChange={(event) => update({ weeklyBudget: event.target.value === '' ? null : Number(event.target.value) })}>
          <option value="">No budget</option>
          {BUDGETS.map((dollars) => (
            <option key={dollars} value={dollars}>${dollars} a week</option>
          ))}
        </select>
      </label>
      <p className="faint" style={{ marginTop: 10 }}>Your Dashboard shows what is left, counting fuel, tolls and Opal fares on the trips you record. It stays on this phone.</p>
    </Card>
  );
}

function StyleCard({ settings, update }: CardProps) {
  return (
    <Card title="How you usually travel">
      <div className="onboard-choices">
        {(Object.keys(STYLE_WORDS) as TravelStyle[]).map((style) => (
          <button key={style} type="button" className="onboard-choice" aria-pressed={settings.travelStyle === style} onClick={() => update({ travelStyle: style })}>{STYLE_WORDS[style]}</button>
        ))}
      </div>
      <p className="faint" style={{ marginTop: 10 }}>MoveAU puts what matters to you first. You can still plan any kind of trip.</p>
    </Card>
  );
}

function AlertsCard({ settings, update, open }: CardProps & { open: (category: ProfileCategory) => void }) {
  const routine = settings.routine;
  return (
    <Card title="Commute alerts">
      {routine ? (
        <label className="switch-row">
          <span>
            <strong>Wake-up and leave-now alerts</strong>
            <span className="faint">On the days you work, from live times.</span>
          </span>
          <input type="checkbox" role="switch" className="switch" checked={routine.alerts} onChange={(event) => update({ routine: { ...routine, alerts: event.target.checked } })} />
        </label>
      ) : (
        <>
          <p className="muted" style={{ marginBottom: 12 }}>Add your commute and MoveAU can tell you when to wake and when to leave.</p>
          <button type="button" className="btn-outline" onClick={() => { tap(); open('routine'); }}>Set up my routine</button>
        </>
      )}
    </Card>
  );
}

export function Profile({ settings, update, go }: { settings: Settings; update: (patch: Partial<Settings>) => void; go: (tab: string) => void }) {
  const [open, setOpen] = useState<ProfileCategory | null>(() => takeProfileRequest());
  const [saved, setSaved] = useState(0);
  const [trips, setTrips] = useState(() => readTripLog().length);
  useEffect(() => onTripLogChange(() => setTrips(readTripLog().length)), []);
  // Every change is kept at once; a short note says so.
  const patch = (change: Partial<Settings>) => {
    update(change);
    setSaved(Date.now());
  };
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(0), 1_800);
    return () => clearTimeout(timer);
  }, [saved]);
  useEffect(() => {
    window.scrollTo?.(0, 0);
    document.querySelector('.page')?.parentElement?.scrollTo?.(0, 0);
  }, [open]);
  const show = (category: ProfileCategory) => {
    tap();
    setOpen(category);
  };
  const toast = saved ? <div className="saved-toast" role="status"><Icon name="saved" /> Saved</div> : null;

  if (open === null) {
    const initial = settings.name.trim()[0]?.toUpperCase();
    return (
      <div className="page">
        <ScreenTitle title="Profile" />
        <div className="profile-hello">
          <span className="profile-avatar" aria-hidden="true">{initial ?? <Icon name="profile" />}</span>
          <div>
            <strong>{settings.name.trim() || 'Welcome'}</strong>
            <span className="faint">Everything here stays on this phone.</span>
          </div>
        </div>
        <Card>
          <ul className="categories">
            {CATEGORIES.filter((category) => category.id !== 'vehicles' || settings.travelStyle !== 'active' || settings.car.trim() !== '').map((category) => (
              <li key={category.id}>
                <button type="button" className="category" onClick={() => show(category.id)}>
                  <span className="category-icon" aria-hidden="true"><Icon name={category.icon} /></span>
                  <span className="category-main">
                    <strong>{category.label}</strong>
                    <span>{categorySummary(category.id, settings, trips)}</span>
                  </span>
                  <span className="category-go" aria-hidden="true"><Icon name="chevron" /></span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
        <details className="fold voice-fold">
          <summary><Icon name="mic" /> Set up by voice</summary>
          <ProfileVoiceCard settings={settings} update={patch} />
        </details>
        {toast}
      </div>
    );
  }

  const title = CATEGORIES.find((category) => category.id === open)!.label;
  return (
    <div className="page">
      <button type="button" className="back-row" onClick={() => { tap(); setOpen(null); }}><Icon name="chevron" /> Profile</button>
      <ScreenTitle title={title} />
      {open === 'personal' ? <NameCard settings={settings} update={patch} /> : null}
      {open === 'vehicles' ? (
        <>
          <CarCard settings={settings} update={patch} />
          {settings.vehicleKind === 'electric' || settings.vehicleKind === 'hybrid' ? <EvCard settings={settings} update={patch} /> : null}
          <Card title="Your car on the map">
            <div className="swatches" role="radiogroup" aria-label="Car colour">
              {CAR_COLOURS.map(([id, name, hex]) => (
                <button key={id} type="button" role="radio" className="swatch" aria-checked={settings.carColour === id} aria-label={name} title={name} style={{ background: hex }} onClick={() => patch({ carColour: id })} />
              ))}
            </div>
            <p className="faint" style={{ marginTop: 10 }}>While you drive, a small 3D car in this colour shows where you are.</p>
          </Card>
        </>
      ) : null}
      {open === 'transport' ? <OpalCardCard settings={settings} update={patch} /> : null}
      {open === 'routine' ? <RoutineCard settings={settings} update={patch} /> : null}
      {open === 'preferences' ? (
        <>
          <StyleCard settings={settings} update={patch} />
          <NavigationCard settings={settings} update={patch} />
          <Card title="Ask MoveAU">
            <p className="muted" style={{ marginBottom: 10 }}>Read answers aloud</p>
            <div className="segmented" role="group" aria-label="Read answers aloud">
              {([['voice', 'When I speak'], ['always', 'Always'], ['never', 'Never']] as Array<[SpeakChoice, string]>).map(([choice, label]) => (
                <button key={choice} type="button" aria-pressed={settings.speakAnswers === choice} onClick={() => patch({ speakAnswers: choice })}>{label}</button>
              ))}
            </div>
            <VoicePicker settings={settings} update={patch} />
          </Card>
        </>
      ) : null}
      {open === 'history' ? <HistoryCard settings={settings} update={patch} trips={trips} /> : null}
      {open === 'budget' ? <BudgetCard settings={settings} update={patch} /> : null}
      {open === 'places' ? <PlacesCard settings={settings} open={show} go={go} /> : null}
      {open === 'food' ? <FoodCard settings={settings} update={patch} /> : null}
      {open === 'safety' ? (
        <>
          <AccessCard settings={settings} update={patch} />
          <Card title="On the road">
            <p className="muted">While you drive, MoveAU says when you are 10 km/h or more over the limit, and reminds you to take a 15-minute break every 2 hours.</p>
            <p className="faint" style={{ marginTop: 10 }}>Call 000 and Share my location are on your Dashboard, under Safety.</p>
          </Card>
        </>
      ) : null}
      {open === 'notifications' ? (
        <>
          <AlertsCard settings={settings} update={patch} open={show} />
          <UpdatesCard />
        </>
      ) : null}
      {open === 'privacy' ? (
        <>
          <Card title="Display">
            <div className="segmented" role="group" aria-label="Theme">
              {(['dark', 'light', 'system'] as ThemeChoice[]).map((choice) => (
                <button key={choice} type="button" aria-pressed={settings.theme === choice} onClick={() => patch({ theme: choice })}>{choice[0]!.toUpperCase() + choice.slice(1)}</button>
              ))}
            </div>
            <p className="muted" style={{ margin: '12px 0 10px' }}>Map</p>
            <div className="segmented" role="group" aria-label="Map colours">
              {([['light', 'Light'], ['dark', 'Match theme'], ['satellite', 'Satellite']] as Array<['light' | 'dark' | 'satellite', string]>).map(([choice, label]) => (
                <button key={choice} type="button" aria-pressed={settings.mapStyle === choice} onClick={() => patch({ mapStyle: choice })}>{label}</button>
              ))}
            </div>
          </Card>
          <ReportCard settings={settings} update={patch} />
          <Card title="Privacy">
            <p className="muted">Your profile, food choices, saved places and trip log stay on this phone. Your location is sent to the MoveAU server only to find what is nearby and to plan routes; it is not kept.</p>
            <details className="fold" style={{ marginTop: 12 }}>
              <summary>More about your data</summary>
              <p className="faint">To plan trips the server asks Google (Places and Routes) for search suggestions, restaurants and directions, and Transport for NSW for trains, buses, ferries and incidents; it does not send your name or profile. The street map comes from OpenFreeMap (OpenStreetMap data), which sees which map tiles are loaded, like any map. Speech uses your phone's or browser's own speech recognition; Apple, Google and some browsers may send what you say to their servers to turn it into text.</p>
            </details>
            <label className="switch-row" style={{ marginTop: 14 }}>
              <span>
                <strong>Share anonymous usage</strong>
                <span className="faint">Off by default. When on, MoveAU adds one to a count for your area (the nearest suburb to where your phone already is, worked out on the phone), the kind of phone and the app version, so we can see which areas MoveAU is used in. No name, no account, no identifier, no exact location and no IP address is sent or kept, and the count is not tied to this phone. It helps us improve MoveAU where people use it.</span>
              </span>
              <input type="checkbox" role="switch" className="switch" checked={settings.shareUsage === true} onChange={(event) => patch({ shareUsage: event.target.checked })} />
            </label>
          </Card>
          <Card title="About MoveAU">
            <div className="brand" style={{ gap: 14 }}>
              <img src={`${import.meta.env.BASE_URL}moveau-mark.png`} alt="" style={{ height: 56 }} />
              <div>
                <p><strong className="gradient-text">MoveAU</strong> by Quantari Solutions</p>
                <p className="faint">Contact: 0413 799 594</p>
                <p className="faint">© 2026 Quantari Solutions. All rights reserved.</p>
              </div>
            </div>
            <button type="button" className="btn-outline" style={{ margin: '12px 0' }} onClick={() => { tap(); dispatchEvent(new CustomEvent('moveau:intro')); }}>Replay the opening film</button>
            <p className="faint" style={{ margin: '0 0 12px' }}>{introStatus(settings.introAlways === true)}</p>
            <label className="switch-row" style={{ marginBottom: 12 }}>
              <span>
                <strong>Always play the film</strong>
                <span className="faint">The film plays each time MoveAU starts. Turn this on if your phone has animations turned off and you still want it.</span>
              </span>
              <input type="checkbox" role="switch" className="switch" checked={settings.introAlways === true} onChange={(event) => patch({ introAlways: event.target.checked })} />
            </label>
            <label className="switch-row" style={{ marginBottom: 12 }}>
              <span>
                <strong>Opening sound</strong>
                <span className="faint">Quiet music with the opening film. Off unless you turn it on; it follows your phone's media volume.</span>
              </span>
              <input type="checkbox" role="switch" className="switch" checked={settings.introSound === true} onChange={(event) => patch({ introSound: event.target.checked })} />
            </label>
            <details className="fold">
              <summary>Map and data credits</summary>
              <p className="faint">
                Street map: <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> © <a href="https://www.openmaptiles.org" target="_blank" rel="noreferrer">OpenMapTiles</a>, data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors.
              </p>
              <p className="faint">Place search, restaurants and directions: Powered by Google (Google Places and Google Routes). When Google is off or can't answer, the free OpenStreetMap search and router step in.</p>
              <p className="faint">Public transport, stops and traffic incidents: Transport for NSW Open Data. Aerial photos: NSW Spatial Services.</p>
            </details>
            <p className="faint" style={{ margin: '10px 0 0' }}>MoveAU, its design and its software are the property of Quantari Solutions and are protected by copyright. Using the app means agreeing to the Terms of Use; copying, redistributing or reverse engineering it is not permitted.</p>
          </Card>
          <details className="fold advanced">
            <summary>Data providers and costs (advanced)</summary>
            <Providers />
            <Costs />
            <Admin />
          </details>
        </>
      ) : null}
      {toast}
    </div>
  );
}
