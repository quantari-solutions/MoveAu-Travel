import { useEffect, useState } from 'react';
import type { Place } from '../api';
import { useNow } from '../clock';
import { Icon, ScreenTitle } from '../components';
import { clockTime, welcome } from '../format';
import { spokenTrip } from '../go';
import { startLocation, useLocation } from '../location';
import { requestDirections, requestJourney, requestTrip } from '../mapFocus';
import { requestProfile } from '../profileNav';
import { useMorningPlan } from '../morning';
import { tap } from '../native';
import type { Settings } from '../settings';
import { bestPlace, searchPlaces } from '../places';
import { useVoiceInput } from '../voice';
import { readHistory, type RecentTrip } from '../recentTrips';
import { isTripSaved, readSavedTrips, renameTrip, SAVED_TRIPS_MAX, saveTrip, tripTitle, unsaveTrip, type SavedTrip } from '../savedTrips';
import { OpeningNotice } from './OpeningNotice';
import { PlaceField, type Spot } from './PlaceField';

/**
 * The front screen: one question, "Where to?". Type or say the place, then
 * pick Drive (directions on the map, Powered by Google) or Public transport
 * (every step on Plan trip, from Transport for NSW). Both start from where
 * the phone is. Recent trips are underneath, one tap to go again.
 */
const clockOf = (epochMs: number) => new Date(epochMs).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ');

/** "today", "yesterday", "Saturday", or "12 Nov" for older trips. */
function dayWords(at: number, now: number): string {
  const day = (ms: number) => new Date(ms).toDateString();
  if (day(at) === day(now)) return 'today';
  if (day(at) === day(now - 86_400_000)) return 'yesterday';
  if (now - at < 6 * 86_400_000) return new Date(at).toLocaleDateString('en-AU', { weekday: 'long' });
  return new Date(at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

/** The next working morning from My routine: when to leave, when you arrive, and the ride, with See trip and Edit routine. */
function RoutineNow({ settings }: { settings: Settings }) {
  const plan = useMorningPlan();
  const routine = settings.routine;
  if (!plan || !routine?.work) return null;
  const work = routine.work;
  const home = routine.home;
  const seeTrip = () => {
    tap();
    if (home?.location && work.location) requestJourney({ from: { name: home.name, location: home.location }, to: { name: work.name, location: work.location } });
    else if (work.location) requestTrip({ name: work.name, address: '', location: work.location, kind: 'place' });
  };
  const edit = () => {
    tap();
    requestProfile('routine');
    location.hash = 'profile';
  };
  return (
    <section className="routine-now card" aria-label="Your routine">
      <p className="faint routine-kicker">Your routine, wake up {clockOf(plan.wakeAt)}</p>
      <h2 className="routine-leave">Leave at {clockOf(plan.leaveAt)}</h2>
      <p className="muted">for work by {clockOf(plan.arriveBy)}. You arrive at {clockOf(plan.arriveAt)}.</p>
      <div className="routine-line" aria-hidden="true">
        <span className="routine-node" />
        <span className="routine-dots" />
        <span className="routine-node" />
        <span className="routine-bar" />
        <span className="routine-node end" />
      </div>
      <div className="routine-legs">
        <span><strong>{plan.mode === 'drive' ? 'Drive' : 'Walk'}</strong><span className="faint">{plan.mode === 'drive' ? plan.title : 'to the stop'}</span></span>
        <span><strong>{plan.lines.length ? plan.lines.join(', ') : plan.title}</strong><span className="faint">{plan.ride ?? `arrive ${clockOf(plan.arriveAt)}`}</span></span>
      </div>
      {plan.warnings[0] ? <p className="notice calm">{plan.warnings[0]}</p> : null}
      <div className="routine-actions">
        <button type="button" className="btn-primary" onClick={seeTrip}>See trip</button>
        <button type="button" className="btn-outline" onClick={edit}>Edit routine</button>
      </div>
    </section>
  );
}

export function Go({ settings, onTripleTap }: { settings: Settings; onTripleTap?: () => void }) {
  const { fix } = useLocation();
  const now = useNow(15_000);
  const [to, setTo] = useState<Spot | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedTrip[]>(() => readSavedTrips());
  const [saveNote, setSaveNote] = useState<string | null>(null);
  /** The saved trip being renamed (by its key), and the name typed so far. */
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const keyOf = (trip: { name: string; location: { lng: number; lat: number } }) => `${trip.name}|${trip.location.lng},${trip.location.lat}`;
  /** A saved place's own name, like "Home", wherever the place shows. */
  const titleFor = (place: { name: string; location: { lng: number; lat: number } | null }) => {
    const location = place.location;
    const match = location ? saved.find((trip) => keyOf(trip) === keyOf({ name: place.name, location })) : undefined;
    return match ? tripTitle(match) : place.name;
  };
  const finishRename = (trip: SavedTrip) => {
    setSaved(renameTrip(trip, draft));
    setRenaming(null);
  };
  const recent = readHistory().slice(0, 3);
  const toSaved = to ? isTripSaved(saved, to) : false;
  const toggleSave = (spot: Spot) => {
    tap();
    if (isTripSaved(saved, spot)) {
      setSaved(unsaveTrip(spot));
      setSaveNote(null);
      return;
    }
    const { list, full } = saveTrip({ name: spot.name, location: spot.location, ...(spot.stopId ? { stopId: spot.stopId } : {}), ...(spot.googleId ? { googleId: spot.googleId } : {}) });
    setSaved(list);
    setSaveNote(full ? `You can save up to ${SAVED_TRIPS_MAX} trips. Remove one under Saved first.` : null);
  };
  const again = (item: RecentTrip) => {
    tap();
    if (item.kind === 'drive' && item.to.location) requestDirections({ name: item.to.name, address: '', location: item.to.location, kind: 'place' });
    else requestJourney(item);
  };
  useEffect(() => {
    startLocation();
  }, []);

  const place = (spot: Spot): Place => ({ name: spot.name, address: '', location: spot.location, kind: spot.stopId ? 'stop' : 'place', ...(spot.stopId ? { stopId: spot.stopId } : {}), ...(spot.googleId ? { googleId: spot.googleId } : {}) });
  const drive = (spot: Spot) => {
    tap();
    requestDirections(place(spot));
  };
  const transit = (spot: Spot) => {
    tap();
    requestTrip(place(spot));
  };

  const voice = useVoiceInput((guesses) => {
    const { query, travel } = spokenTrip(guesses[0] ?? '');
    if (!query) return;
    setNote(`Looking for ${query}…`);
    searchPlaces(query, fix)
      .then((places) => {
        // The best match, not the nearest: "Parramatta" is not the pizza shop on Parramatta Road. In the order the To field lists places, unless driving was said.
        const found = bestPlace(places, query, fix, travel === 'drive' ? 'drive' : 'transit');
        if (!found) {
          setNote(`I couldn't find ${query}. Try a suburb, station, street or place name, or type it.`);
          return;
        }
        const spot: Spot = { name: found.name, location: found.location, ...(found.stopId ? { stopId: found.stopId } : {}), ...(found.googleId ? { googleId: found.googleId } : {}) };
        setTo(spot);
        setNote(null);
        if (travel === 'drive') drive(spot);
        else if (travel === 'transit') transit(spot);
      })
      .catch(() => setNote("I can't reach the MoveAU server just now. Try again in a moment, or type."));
  });

  return (
    <div className="page go">
      <ScreenTitle eyebrow={`${welcome(now, settings.name).split('.')[0]}, ${clockTime(now)}`} title="Where to?" onTripleTap={onTripleTap} />
      <div className="go-search">
        <div className="go-field">
          <PlaceField label="To" value={to} here={false} onClear={() => { setNote(null); setTo(null); }} onPick={(spot) => { setNote(null); setTo(spot); }} onHere={() => undefined} />
        </div>
        <button
          type="button"
          className={`go-mic${voice.listening ? ' on' : ''}`}
          aria-label={voice.listening ? 'Stop listening' : 'Say where you want to go'}
          onClick={() => { tap(); if (voice.listening) voice.stop(); else voice.start(); }}
        >
          <Icon name="mic" />
        </button>
      </div>
      {voice.listening || voice.interim ? <p className="go-heard" role="status">{voice.interim || 'Listening… say a place, like "Burwood station" or "Honest Restaurant Bella Vista".'}</p> : null}
      {voice.error ? <p className="notice calm" role="status">{voice.error}</p> : null}
      {note ? <p className="notice calm" role="status">{note}</p> : null}
      {to ? (
        <div className="go-choices" aria-label={`How to get to ${to.name}`}>
          <div className="go-to-row">
            <p className="go-to">How do you want to get to <strong>{titleFor(to)}</strong>?</p>
            <button type="button" className={`go-save${toSaved ? ' on' : ''}`} aria-pressed={toSaved} onClick={() => toggleSave(to)}>
              <Icon name="saved" /> {toSaved ? 'Saved' : 'Save trip'}
            </button>
          </div>
          {saveNote ? <p className="notice calm" role="status">{saveNote}</p> : null}
          <OpeningNotice googleId={to.googleId ?? null} />
          <button type="button" className="go-choice drive" onClick={() => drive(to)}>
            <span className="go-choice-icon"><Icon name="drive" /></span>
            <span className="go-choice-main">
              <strong>Drive</strong>
              <span className="faint">Fastest routes with live traffic, then turn by turn. Powered by Google.</span>
            </span>
            <Icon name="chevron" />
          </button>
          <button type="button" className="go-choice transit" onClick={() => transit(to)}>
            <span className="go-choice-icon"><Icon name="public_transport" /></span>
            <span className="go-choice-main">
              <strong>Public transport</strong>
              <span className="faint">Train, metro, bus, ferry: the next ways from now, every step, platform and stop.</span>
            </span>
            <Icon name="chevron" />
          </button>
        </div>
      ) : null}
      <p className="faint go-from"><Icon name="locate" /> From {fix ? 'your location' : 'your location (finding it…)'}</p>
      {to ? null : <RoutineNow settings={settings} />}
      <section className="go-list" aria-labelledby="go-history-title">
        <h2 className="go-list-title" id="go-history-title">Last 3 trips</h2>
        {recent.length ? (
          <ul className="cells">
            {recent.map((item) => {
              const place = item.to.location ? { name: item.to.name, location: item.to.location } : null;
              const on = place ? isTripSaved(saved, place) : false;
              return (
                <li key={item.at} className="history-row">
                  <button type="button" className="cell history-cell" onClick={() => again(item)} aria-label={`${item.kind === 'drive' ? 'Drive' : 'Public transport'} from ${item.from.name} to ${item.to.name}, again`}>
                    <span className="cell-icon accent"><Icon name="clock" /></span>
                    <span className="cell-main">
                      <span className="cell-title">{titleFor(item.to)}</span>
                      <span className="cell-sub">{item.kind === 'drive' ? 'Drive' : 'Public transport'}, {dayWords(item.at, now)}</span>
                    </span>
                    <Icon name="chevron" />
                  </button>
                  {place ? (
                    <button type="button" className={`icon-btn history-forget${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggleSave({ name: place.name, location: place.location, ...(item.to.stopId ? { stopId: item.to.stopId } : {}) })} aria-label={on ? `Remove ${item.to.name} from saved` : `Save the trip to ${item.to.name}`} title={on ? 'Saved' : 'Save'}>
                      <Icon name="saved" />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="faint">Your last 3 trips show here.</p>
        )}
      </section>
      <section className="go-list" aria-labelledby="go-saved-title">
        <h2 className="go-list-title" id="go-saved-title">Saved <span className="faint">{saved.length}/{SAVED_TRIPS_MAX}</span></h2>
        {saved.length ? (
          <ul className="cells">
            {saved.map((trip) => (
              <li key={keyOf(trip)} className="history-row">
                {renaming === keyOf(trip) ? (
                  <form className="cell history-cell saved-rename" onSubmit={(event) => { event.preventDefault(); tap(); finishRename(trip); }}>
                    <span className="cell-icon accent"><Icon name="edit" /></span>
                    <span className="cell-main">
                      <input
                        className="saved-rename-input"
                        value={draft}
                        maxLength={40}
                        autoFocus
                        enterKeyHint="done"
                        placeholder="A name, like Home or Work"
                        aria-label={`New name for ${trip.name}`}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => { if (event.key === 'Escape') setRenaming(null); }}
                      />
                      <span className="cell-sub">{trip.name}</span>
                    </span>
                    <button type="submit" className="btn-outline small">Done</button>
                  </form>
                ) : (
                  <button type="button" className="cell history-cell" onClick={() => { tap(); setNote(null); setSaveNote(null); setTo({ name: trip.name, location: trip.location, ...(trip.stopId ? { stopId: trip.stopId } : {}), ...(trip.googleId ? { googleId: trip.googleId } : {}) }); }} aria-label={`${tripTitle(trip)}: choose Drive or Public transport`}>
                    <span className="cell-icon accent"><Icon name="saved" /></span>
                    <span className="cell-main">
                      <span className="cell-title">{tripTitle(trip)}</span>
                      <span className="cell-sub">{trip.label ? trip.name : 'From your location · tap to go'}</span>
                    </span>
                  </button>
                )}
                {renaming === keyOf(trip) ? null : (
                  <button type="button" className="icon-btn history-forget" onClick={() => { tap(); setDraft(trip.label ?? ''); setRenaming(keyOf(trip)); }} aria-label={`Rename ${tripTitle(trip)}`} title="Rename">
                    <Icon name="edit" />
                  </button>
                )}
                <button type="button" className="icon-btn history-forget" onClick={() => { tap(); setSaved(unsaveTrip(trip)); setSaveNote(null); if (renaming === keyOf(trip)) setRenaming(null); }} aria-label={`Remove ${tripTitle(trip)} from saved`} title="Remove">
                  <Icon name="close" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="faint">Pick a place above and tap Save trip to keep it here, up to {SAVED_TRIPS_MAX}.</p>
        )}
      </section>
    </div>
  );
}
