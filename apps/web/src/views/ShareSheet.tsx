import { useState } from 'react';
import { Icon } from '../components';
import type { Fix } from '../location';
import { startLocation } from '../location';
import { type ActiveShare, sendLink, SHARE_CHOICES, startShare, stopShare } from '../liveShare';
import { tap } from '../native';

const until = (at: number) => new Date(at).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });

/** Share your live location: pick how long, then choose who gets the link from the phone's share sheet. */
export function ShareSheet({ share, fix, onClose }: { share: ActiveShare | null; fix: Fix | null; onClose: () => void }) {
  const [minutes, setMinutes] = useState<number>(60);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const send = async (active: ActiveShare) => {
    const result = await sendLink(active);
    setNote(result === 'copied' ? 'Link copied. Paste it into a message to whoever you want to see where you are.' : result === 'cancelled' ? 'Not sent yet. Tap "Send the link" to choose who gets it.' : null);
  };

  const begin = async () => {
    tap();
    setBusy(true);
    setNote(null);
    try {
      void startLocation();
      const active = await startShare(minutes);
      await send(active);
    } catch (error) {
      setNote((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="list share-sheet">
      <div className="card-title" style={{ marginBottom: 0 }}>
        <div>
          <p className="section-label">Live location</p>
          <h2 style={{ fontSize: 18 }}>{share ? `Sharing until ${until(share.endsAt)}` : 'Share your live location'}</h2>
        </div>
        <button type="button" className="icon-btn small" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {share ? (
        <>
          <p className="muted">Anyone with the link sees where you are on a map, updated every few seconds while MoveAU is open on this phone.</p>
          <div className="sheet-actions">
            <button type="button" className="btn-primary" onClick={() => { tap(); void send(share); }}>
              <Icon name="share" /> Send the link
            </button>
            <button type="button" className="btn-outline danger" onClick={() => { tap(); void stopShare(); setNote('Stopped. The link no longer shows where you are.'); }}>
              <Icon name="stop" /> Stop sharing
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="muted">Choose how long, then pick who gets the link: Messages, WhatsApp, email or any app on your phone.</p>
          <div className="segmented" role="radiogroup" aria-label="How long to share">
            {SHARE_CHOICES.map((choice) => (
              <button key={choice.minutes} type="button" role="radio" aria-checked={minutes === choice.minutes} aria-pressed={minutes === choice.minutes} onClick={() => { tap(); setMinutes(choice.minutes); }}>
                {choice.label}
              </button>
            ))}
          </div>
          <div className="sheet-actions">
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void begin()}>
              <Icon name="share" /> {busy ? 'Starting…' : 'Share live location'}
            </button>
          </div>
          {!fix ? <p className="faint">Your location isn't found yet; sharing starts sending as soon as it is.</p> : null}
        </>
      )}
      {note ? <p className="faint" role="status">{note}</p> : null}
      <p className="faint">
        Only your position, how accurate it is, your heading and speed are shared: no name or other details. The server keeps just the latest position, in memory, and deletes it when sharing ends or you stop. If MoveAU is closed or the phone is locked, the people you shared with see when you were last seen.
      </p>
    </div>
  );
}
