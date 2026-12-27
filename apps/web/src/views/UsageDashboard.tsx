import { useCallback, useEffect, useState } from 'react';
import { Icon } from '../components';
import { api, ApiRequestError, type UsageDemographics } from '../api';
import { tap } from '../native';

/**
 * The owner's usage dashboard. Opened by tapping the MoveAU logo three times,
 * then unlocked with the admin token (set as ADMIN_API_TOKEN on the server).
 * It shows ANONYMOUS, AGGREGATE figures only — where MoveAU is used, by coarse
 * area, platform and version — never anything about one person: there is no
 * account, device id, IP address or precise location, and areas with only a few
 * counts are held back so no one can be singled out.
 */

const RANGES = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
] as const;

const areaName = (area: { state: string; region: string }): string => [area.region || 'Unknown area', area.state].filter(Boolean).join(', ') || 'Unknown area';

/** A labelled horizontal bar; the number is shown in text, the bar carries only the accent. */
function Bar({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="usage-bar" role="group" aria-label={`${label}: ${value}`}>
      <span className="usage-bar-label">{label}</span>
      <span className="usage-bar-track" aria-hidden="true">
        <span className="usage-bar-fill" style={{ width: `${pct}%` }} />
      </span>
      <span className="usage-bar-value">{value.toLocaleString('en-AU')}</span>
    </div>
  );
}

export function UsageDashboard({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState('');
  const [entered, setEntered] = useState('');
  const [days, setDays] = useState(30);
  const [data, setData] = useState<UsageDemographics | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (useToken: string, forDays: number) => {
    setState('loading');
    setError(null);
    try {
      const response = await api.admin<UsageDemographics>(`usage-demographics?days=${forDays}`, useToken);
      setData(response.data);
      setEntered(useToken);
      setState('idle');
    } catch (err) {
      const status = err instanceof ApiRequestError ? err.status : 0;
      setError(status === 401 ? "That password wasn't right." : status === 503 ? 'The usage dashboard is switched off on this server (no admin token set).' : 'Could not load usage just now. Try again in a moment.');
      setState('error');
      if (status === 401) setData(null);
    }
  }, []);

  // Changing the range reloads, once unlocked.
  useEffect(() => {
    if (entered) void load(entered, days);
  }, [days, entered, load]);

  const unlock = (event: React.FormEvent) => {
    event.preventDefault();
    tap();
    if (token.trim()) void load(token.trim(), days);
  };

  const maxArea = data ? Math.max(1, ...data.areas.map((a) => a.count), data.smallAreas.count) : 1;
  const maxDay = data ? Math.max(1, ...data.byDay.map((d) => d.count)) : 1;
  const maxPlatform = data ? Math.max(1, ...data.platforms.map((p) => p.count)) : 1;
  const platformName: Record<string, string> = { ios: 'iPhone / iPad', android: 'Android', web: 'Web' };

  return (
    <div className="usage-dash" role="dialog" aria-modal="true" aria-label="Usage dashboard">
      <div className="usage-head">
        <div>
          <p className="section-label">MoveAU · owner</p>
          <h2>Usage</h2>
        </div>
        <button type="button" className="icon-btn" aria-label="Close" onClick={() => { tap(); onClose(); }}>
          <Icon name="close" />
        </button>
      </div>

      {!entered ? (
        <form className="usage-lock" onSubmit={unlock}>
          <p className="muted">Anonymous, aggregate usage — which areas MoveAU is used in. Enter the dashboard password to open it.</p>
          <input
            type="password"
            className="usage-input"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder="Dashboard password"
            aria-label="Dashboard password"
            autoFocus
            autoComplete="off"
          />
          <button type="submit" className="btn-primary" disabled={state === 'loading' || !token.trim()}>
            {state === 'loading' ? 'Opening…' : 'Open dashboard'}
          </button>
          {error ? <p className="usage-error" role="alert">{error}</p> : null}
        </form>
      ) : (
        <div className="usage-body">
          <div className="usage-ranges" role="tablist" aria-label="Time range">
            {RANGES.map((range) => (
              <button key={range.days} type="button" role="tab" aria-selected={days === range.days} className={`usage-range${days === range.days ? ' on' : ''}`} onClick={() => { tap(); setDays(range.days); }}>
                {range.label}
              </button>
            ))}
          </div>

          {error ? <p className="usage-error" role="alert">{error}</p> : null}
          {data ? (
            <>
              <div className="usage-total">
                <span className="usage-total-n">{data.total.toLocaleString('en-AU')}</span>
                <span className="usage-total-label">app opens in the last {data.days} days</span>
              </div>

              <section className="usage-section">
                <h3>By day</h3>
                {data.byDay.length ? (
                  <div className="usage-days" aria-hidden="true">
                    {data.byDay.map((day) => (
                      <span key={day.date} className="usage-day" style={{ height: `${Math.max(4, Math.round((day.count / maxDay) * 100))}%` }} title={`${day.date}: ${day.count}`} />
                    ))}
                  </div>
                ) : (
                  <p className="muted">Nothing yet.</p>
                )}
              </section>

              <section className="usage-section">
                <h3>Where (by area)</h3>
                {data.areas.length || data.smallAreas.count ? (
                  <div className="usage-bars">
                    {data.areas.map((area) => (
                      <Bar key={`${area.state}-${area.region}`} label={areaName(area)} value={area.count} max={maxArea} />
                    ))}
                    {data.smallAreas.count ? <Bar label={`Smaller areas (${data.smallAreas.groups} held back)`} value={data.smallAreas.count} max={maxArea} /> : null}
                  </div>
                ) : (
                  <p className="muted">No areas yet. Areas appear once a few people in the same area have the setting on.</p>
                )}
              </section>

              <section className="usage-section">
                <h3>By platform</h3>
                <div className="usage-bars">
                  {data.platforms.length ? data.platforms.map((p) => <Bar key={p.platform} label={platformName[p.platform] ?? p.platform} value={p.count} max={maxPlatform} />) : <p className="muted">Nothing yet.</p>}
                </div>
              </section>

              {data.versions.length ? (
                <section className="usage-section">
                  <h3>By app version</h3>
                  <ul className="usage-versions">
                    {data.versions.map((v) => (
                      <li key={v.version}><span>{v.version}</span><span className="usage-bar-value">{v.count.toLocaleString('en-AU')}</span></li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <p className="usage-note">Anonymous and aggregate. No account, device identifier, IP address or precise location is stored, and the count is not tied to any phone. Areas with only a few opens are held back so no one can be singled out. Counts come only from people who turned on “Share anonymous usage”.</p>
            </>
          ) : state === 'loading' ? (
            <p className="muted">Loading…</p>
          ) : null}
        </div>
      )}
    </div>
  );
}
