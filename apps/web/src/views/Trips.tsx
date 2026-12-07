import { useState, type FormEvent } from 'react';
import { api, type Journey, type SavingsResult } from '../api';
import { Card, DemoTag, ErrorNote, Loading, Notices } from '../components';
import { clock, duration, journeyLabel, money } from '../format';
import type { Settings } from '../settings';
import { useApi } from '../settings';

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

export function Trips({ settings }: { settings: Settings }) {
  const [sortBy, setSortBy] = useState<(typeof SORTS)[number]>('fastest');
  const commute = useApi(() => api.demoCommute(sortBy), [sortBy], 60_000);
  return (
    <div className="page">
      <div>
        <p className="section-label">Trips</p>
        <h1 className="page-title">Compare your commute <DemoTag /></h1>
        <p className="muted">Rouse Hill to Martin Place, leaving now. Each option shows its cost per trip, week and year. An unknown fare makes the total unknown; it is never counted as free.</p>
      </div>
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
      <SavingsCalculator settings={settings} />
    </div>
  );
}
