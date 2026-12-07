import { useState } from 'react';
import { FUEL_TYPES, FUEL_TYPE_LABELS, type FuelType } from '@moveau/shared-types';
import { api } from '../api';
import { Card, ErrorNote, Loading } from '../components';
import { age } from '../format';
import type { Settings, SpeakChoice, ThemeChoice } from '../settings';
import { useApi } from '../settings';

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
      <Card title="Projected monthly API cost (typical use)" action={<a className="faint" href="/api/v1/costs/projections.csv">CSV ↓</a>}>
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

export function Profile({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  const [tab, setTab] = useState<'preferences' | 'operations'>('preferences');
  return (
    <div className="page">
      <div>
        <p className="section-label">Profile</p>
        <h1 className="page-title">Settings and operations</h1>
      </div>
      <div className="segmented" role="group" aria-label="Section">
        <button type="button" aria-pressed={tab === 'preferences'} onClick={() => setTab('preferences')}>Preferences</button>
        <button type="button" aria-pressed={tab === 'operations'} onClick={() => setTab('operations')}>Providers and costs</button>
      </div>
      {tab === 'preferences' ? (
        <>
          <Card title="Display">
            <div className="segmented" role="group" aria-label="Theme">
              {(['dark', 'light', 'system'] as ThemeChoice[]).map((choice) => (
                <button key={choice} type="button" aria-pressed={settings.theme === choice} onClick={() => update({ theme: choice })}>
                  {choice[0]!.toUpperCase() + choice.slice(1)}
                </button>
              ))}
            </div>
          </Card>
          <Card title="Ask MoveAU">
            <p className="muted" style={{ marginBottom: 10 }}>Read answers aloud</p>
            <div className="segmented" role="group" aria-label="Read answers aloud">
              {([['voice', 'When I speak'], ['always', 'Always'], ['never', 'Never']] as Array<[SpeakChoice, string]>).map(([choice, label]) => (
                <button key={choice} type="button" aria-pressed={settings.speakAnswers === choice} onClick={() => update({ speakAnswers: choice })}>
                  {label}
                </button>
              ))}
            </div>
            <p className="faint" style={{ marginTop: 10 }}>
              Speech uses your browser. Some browsers, such as Chrome and Edge, send what you say to their own speech service to turn it into text. Your location is used only when you tap “Use my location”, and only for that visit.
            </p>
          </Card>
          <Card title="Your car">
            <div className="form-grid">
              <label className="field">
                Fuel
                <select value={settings.fuelType} onChange={(event) => update({ fuelType: event.target.value as FuelType })}>
                  {FUEL_TYPES.map((code) => (
                    <option key={code} value={code}>{FUEL_TYPE_LABELS[code]}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                Consumption (L/100 km)
                <input type="number" min={2} max={40} step={0.1} value={settings.consumption} onChange={(event) => update({ consumption: Math.min(40, Math.max(2, Number(event.target.value) || 8)) })} />
              </label>
              <label className="field">
                Usual fill (litres)
                <input type="number" min={5} max={200} step={1} value={settings.litres} onChange={(event) => update({ litres: Math.min(200, Math.max(5, Number(event.target.value) || 50)) })} />
              </label>
            </div>
          </Card>
          <Card title="Privacy">
            <p className="muted">Preferences and saved places stay on this device. MoveAU does not track your location history. The map loads no third-party tiles unless an operator configures a map provider.</p>
          </Card>
          <Card title="About">
            <div className="brand" style={{ gap: 14 }}>
              <img src={`${import.meta.env.BASE_URL}quantari-cube.png`} alt="" style={{ height: 56 }} />
              <div>
                <p><strong className="gradient-text">MoveAU</strong> by Quantari Solutions</p>
                <p className="faint">Contact: 0413 799 594</p>
              </div>
            </div>
          </Card>
        </>
      ) : (
        <>
          <Providers />
          <Costs />
          <Admin />
        </>
      )}
    </div>
  );
}
