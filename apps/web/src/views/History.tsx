import { useState } from 'react';
import { Card, Icon, ScreenTitle } from '../components';
import { requestDirections, requestJourney } from '../mapFocus';
import { tap } from '../native';
import { clearHistory, forgetTrip, readHistory, type RecentTrip } from '../recentTrips';

/**
 * History: every trip planned on the Plan trip tab and every place
 * directions were asked for on the map, latest first, kept on this phone
 * only. One tap plans it again; nothing has to be typed twice.
 */

const DAY_MS = 24 * 60 * 60_000;

/** "Today", "Yesterday", "Mon 8 Dec", "8 Dec 2025". */
export function dayLabel(at: number, now = Date.now()): string {
  const start = (time: number) => {
    const date = new Date(time);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  };
  const days = Math.round((start(now) - start(at)) / DAY_MS);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const date = new Date(at);
  if (days < 7) return date.toLocaleDateString('en-AU', { weekday: 'long' });
  return date.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
}

const clock = (at: number) => new Date(at).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ');

/** The history in groups by day, latest first. */
export function groupByDay(history: RecentTrip[], now = Date.now()): Array<{ day: string; items: RecentTrip[] }> {
  const groups: Array<{ day: string; items: RecentTrip[] }> = [];
  for (const item of [...history].sort((a, b) => b.at - a.at)) {
    const day = dayLabel(item.at, now);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
}

export function History({ embedded = false }: { embedded?: boolean } = {}) {
  const [history, setHistory] = useState<RecentTrip[]>(() => readHistory());
  const [confirm, setConfirm] = useState(false);
  const open = (item: RecentTrip) => {
    tap();
    if (item.kind === 'drive' && item.to.location) requestDirections({ name: item.to.name, address: '', location: item.to.location, kind: 'place' });
    else requestJourney(item);
  };
  const forget = (item: RecentTrip) => {
    tap();
    setHistory(forgetTrip(item.at));
  };
  const groups = groupByDay(history);
  return (
    <div className={embedded ? 'go-recent' : 'page'}>
      {embedded ? (history.length ? <h3 className="group-title">Recent: tap to go again</h3> : null) : <ScreenTitle title="History" sub="Every trip and destination you asked for, kept on this phone. Tap one to go again." />}
      {!history.length && !embedded ? (
        <Card title="Nothing yet">
          <p className="faint">Plan a trip on the Plan trip tab, or ask for directions on the map, and it will be here for next time.</p>
        </Card>
      ) : null}
      {groups.map((group) => (
        <Card key={group.day} title={group.day}>
          <ul className="cells history-list" aria-label={`Trips ${group.day.toLowerCase()}`}>
            {group.items.map((item) => (
              <li key={item.at} className="history-row">
                <button type="button" className="cell history-cell" onClick={() => open(item)} aria-label={`${item.kind === 'drive' ? 'Drive' : 'Public transport'} from ${item.from.name} to ${item.to.name}, again`}>
                  <span className="cell-icon accent"><Icon name={item.kind === 'drive' ? 'map' : 'trips'} /></span>
                  <span className="cell-main">
                    <span className="cell-title">{item.to.name}</span>
                    <span className="cell-sub">
                      {item.kind === 'drive' ? 'Drive' : 'Public transport'} from {item.from.name} · {clock(item.at)}
                      {(item.count ?? 1) > 1 ? ` · ${item.count} times` : ''}
                    </span>
                  </span>
                </button>
                <button type="button" className="icon-btn history-forget" onClick={() => forget(item)} aria-label={`Forget the trip to ${item.to.name}`} title="Forget">
                  <Icon name="close" />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {history.length ? (
        <div className="history-clear">
          {confirm ? (
            <>
              <span className="faint">Forget every trip on this phone?</span>
              <button type="button" className="btn-outline small" onClick={() => { tap(); clearHistory(); setHistory([]); setConfirm(false); }}>Yes, clear history</button>
              <button type="button" className="btn-outline small" onClick={() => setConfirm(false)}>Keep it</button>
            </>
          ) : (
            <button type="button" className="btn-outline small" onClick={() => { tap(); setConfirm(true); }}>Clear history</button>
          )}
        </div>
      ) : null}
    </div>
  );
}
