import { useEffect, useState } from 'react';
import type { Place } from '../api';
import { Icon } from '../components';
import { spokenTrip } from '../go';
import { startLocation, useLocation } from '../location';
import { requestDirections, requestTrip } from '../mapFocus';
import { tap } from '../native';
import { searchPlaces } from '../places';
import { useVoiceInput } from '../voice';
import { History } from './History';
import { OpeningNotice } from './OpeningNotice';
import { PlaceField, type Spot } from './Trips';

/**
 * The front screen: one question, "Where to?". Type or say the place, then
 * pick Drive (directions on the map, Powered by Google) or Public transport
 * (every step on Plan trip, from Transport for NSW). Both start from where
 * the phone is. Recent trips are underneath, one tap to go again.
 */
export function Go() {
  const { fix } = useLocation();
  const [to, setTo] = useState<Spot | null>(null);
  const [note, setNote] = useState<string | null>(null);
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
        const found = places[0];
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
      <header className="go-head">
        <h1 className="large-title">Where to?</h1>
        <p className="faint go-from"><Icon name="locate" /> From {fix ? 'your location' : 'your location (finding it…)'}</p>
      </header>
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
          <p className="go-to">How do you want to get to <strong>{to.name}</strong>?</p>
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
      ) : (
        <p className="faint go-hint">Type a suburb, station, street, shop or restaurant, or tap the microphone and say it.</p>
      )}
      <History embedded />
    </div>
  );
}
