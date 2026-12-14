import { useState } from 'react';
import { Card, Icon } from '../components';
import { sendReport, useDiagnostics, type SentReport } from '../diagnostics';
import { useLocation } from '../location';
import { isNative, platform } from '../native';
import type { Settings } from '../settings';
import { showSimulator, useSimulator } from '../simulator';
import { checkForUpdate, installUpdate, useUpdates } from '../updates';

/** The app's version and, on a phone, the newest build with a button to update to it. */
export function UpdatesCard() {
  const update = useUpdates();
  const native = isNative();
  return (
    <Card title="App updates">
      <p>
        <strong>MoveAU {native ? (update.current?.label ?? '…') : 'in the browser'}</strong>
        {native ? <span className="faint"> on {platform() === 'ios' ? 'iPhone' : 'Android'}</span> : null}
      </p>
      {!native ? (
        <p className="faint">The web version is always the newest. The iPhone and Android apps update from here.</p>
      ) : update.available && update.latest ? (
        <div className="list">
          <div className="notice good update-ready">
            <span>Version {update.latest.version} is ready.</span>
            {update.downloading === null ? (
              <button type="button" className="btn-primary small" onClick={() => void installUpdate()}>
                <Icon name="update" /> Update
              </button>
            ) : null}
          </div>
          {update.downloading !== null ? (
            <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={update.downloading} aria-label="Downloading the update">
              <span style={{ width: `${update.downloading}%` }} />
            </div>
          ) : null}
        </div>
      ) : (
        <p className="faint">{update.checking ? 'Checking for updates…' : update.checkedAt ? 'You have the newest version.' : 'Not checked yet.'}</p>
      )}
      {update.note ? <p className="faint">{update.note}</p> : null}
      {native ? (
        <button type="button" className="btn-outline" onClick={() => void checkForUpdate()} disabled={update.checking}>
          Check now
        </button>
      ) : null}
      {native ? (
        <p className="faint" style={{ marginTop: 8 }}>
          {platform() === 'ios'
            ? 'Updates install through SideStore, which keeps your settings.'
            : 'Android shows its own install screen; the first time, allow installs from MoveAU Test. Your settings are kept.'}
        </p>
      ) : null}
    </Card>
  );
}

/** "Send report": tells the developer what went wrong, with the app's own record of errors and failed requests. */
export function ReportCard({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  const { problems, requests } = useDiagnostics();
  const { status } = useLocation();
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: true; sent: SentReport } | { ok: false; message: string } | null>(null);
  const failed = requests.filter((request) => request.status === 0 || request.status >= 400).length;

  const send = async () => {
    setSending(true);
    setResult(null);
    try {
      const firstLine = note.trim().split('\n')[0]?.slice(0, 120);
      const sent = await sendReport({ kind: 'manual', summary: firstLine || (problems[0] ? `${problems[0].where}: ${problems[0].message}` : 'Report from the app'), note });
      setResult({ ok: true, sent });
      setNote('');
    } catch (error) {
      setResult({ ok: false, message: (error as Error).message === 'Failed to fetch' || (error as Error).name === 'TypeError' ? "Couldn't reach the MoveAU server. Check the connection and send again in a minute." : (error as Error).message });
    } finally {
      setSending(false);
    }
  };

  return (
    <Card title="Report a problem">
      <p className="muted">
        Something not working? Send a report and the developer sees exactly what the app saw: errors, server requests that failed, and checks such as whether location is on.
      </p>
      <p className="faint">
        Since the app opened: {problems.length ? `${problems.length} problem${problems.length === 1 ? '' : 's'}` : 'no problems'}, {failed ? `${failed} failed request${failed === 1 ? '' : 's'}` : 'no failed requests'}, location {status}.
      </p>
      <label className="field">
        What happened? (optional)
        <textarea rows={3} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} placeholder="e.g. The route didn't show after I chose Parramatta" />
      </label>
      <button type="button" className="btn-primary" onClick={() => void send()} disabled={sending}>
        <Icon name="report" /> {sending ? 'Sending…' : 'Send report'}
      </button>
      {result ? (
        result.ok ? (
          <p className="notice good" role="status">
            Sent. Thank you.{result.sent.issue ? ` It is GitHub issue #${result.sent.issue.number}.` : ' The developer can read it in the server log.'}
          </p>
        ) : (
          <p className="notice calm" role="status">{result.message}</p>
        )
      ) : null}
      <label className="toggle-row">
        <input type="checkbox" checked={settings.autoReports} onChange={(event) => update({ autoReports: event.target.checked })} />
        <span>Send a report by itself when the app hits an error</span>
      </label>
      <p className="faint">
        Reports never include your location, saved places, food preferences or Opal card. They include the app version, the phone's system (for example Android 16), recent server addresses without their details, and any note you write. Reports become issues on MoveAU's public GitHub page, so don't put personal details in the note.
      </p>
    </Card>
  );
}

/** Spoken directions on or off. */
export function NavigationCard({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  const sim = useSimulator();
  return (
    <Card title="Navigation">
      <label className="toggle-row">
        <input type="checkbox" checked={settings.navVoice} onChange={(event) => update({ navVoice: event.target.checked })} />
        <span>Speak turn-by-turn directions</span>
      </label>
      <p className="faint">Directions use the voice chosen under Ask MoveAU. While navigating, the screen stays on and MoveAU follows your position; it stops when you end the route.</p>
      <label className="toggle-row">
        <input type="checkbox" checked={sim.shown} onChange={(event) => showSimulator(event.target.checked)} />
        <span>Drive simulator on the map (testing)</span>
      </label>
      <p className="faint">Shows a panel on the Map tab that drives a planned route without the car: voice, rerouting, cameras, tolls and closures all work as on the road. Switch it off there to use the GPS again.</p>
    </Card>
  );
}
