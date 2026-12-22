import { useCallback, useEffect, useRef, useState } from 'react';
import { mergeFood } from '@moveau/assistant';
import { api } from './api';
import { localCommand, sendCommand } from './commands';
import { Icon } from './components';
import { recordProblem } from './diagnostics';
import { useLocation } from './location';
import { openTrips, requestDirections } from './mapFocus';
import { tap } from './native';
import { farWords, bestPlace, searchPlaces } from './places';
import { foodToSend, opalCardToSend, type Settings } from './settings';
import type { Travel } from './ways';
import { morningPlan, routineAnswer } from './morning';
import { useSpeech, useVoiceInput } from './voice';

/**
 * The hands-free button: tap, say what you want, and MoveAU does it.
 * Quick phrases ("take me to Chatswood", "switch to train", "stop navigation",
 * "I'm hungry") are handled on the device at once. Anything else goes to Ask
 * MoveAU, which understands it with Claude when the server has that switched
 * on and with its built-in rules otherwise, and the answer is read aloud.
 * Nothing is sent until the traveller taps the microphone.
 */

const TOAST_MS = 9_000;

export function VoiceCommand({ settings, update, navigating }: { settings: Settings; update: (patch: Partial<Settings>) => void; navigating: boolean }) {
  const { fix } = useLocation();
  const speech = useSpeech(settings.voice);
  const [toast, setToast] = useState<{ heard: string; said: string | null; busy: boolean } | null>(null);
  const fixRef = useRef(fix);
  fixRef.current = fix;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const say = useCallback(
    (text: string, heard: string, busy = false) => {
      setToast({ heard, said: text, busy });
      if (text) speech.speak(text);
    },
    [speech],
  );

  /** Finds the place that was named and starts directions to it; `nearest` when a kind of place was asked for, not one by name. */
  const goTo = useCallback(
    async (query: string, heard: string, travel?: Travel, nearest = false) => {
      setToast({ heard, said: null, busy: true });
      try {
        const places = await searchPlaces(query, fixRef.current);
        const place = nearest ? places[0] : bestPlace(places, query, fixRef.current, travel === 'transit' ? 'transit' : 'drive');
        if (!place) {
          say(`I couldn't find ${query}. Try the name of a suburb, a station or a street.`, heard);
          return;
        }
        const far = farWords(place, fixRef.current);
        say(`${travel === 'transit' ? 'Public transport to' : 'Starting directions to'} ${place.name}${place.address ? `, ${place.address}` : ''}${far ? `, ${far}` : ''}.`, heard);
        requestDirections(place);
        sendCommand({ type: 'navigate', to: place, ...(travel ? { travel } : {}) });
      } catch {
        say("I can't reach the MoveAU server just now. Try again in a moment.", heard);
      }
    },
    [say],
  );

  /** Asks Ask MoveAU, reads the answer, acts on a trip or a food preference. */
  const ask = useCallback(
    async (heard: string) => {
      setToast({ heard, said: null, busy: true });
      const current = settingsRef.current;
      const near = fixRef.current ? { lng: fixRef.current.lng, lat: fixRef.current.lat } : null;
      const food = foodToSend(current);
      try {
        const answer = await api.assistant({
          text: heard,
          ...(near ? { near } : {}),
          defaults: { fuelType: current.fuelType, litres: current.litres, consumption: current.consumption },
          ...(food ? { food } : {}),
          suggestFood: current.suggestFood,
          ...opalCardToSend(current),
        });
        const data = answer.data;
        if (data.preferences) {
          const merged = mergeFood(current.food, data.preferences) ?? current.food;
          const favourite = current.favouriteCuisine && merged.avoid.includes(current.favouriteCuisine) ? null : current.favouriteCuisine;
          update({ food: { ...merged, likes: merged.likes.filter((cuisine) => cuisine !== favourite) }, favouriteCuisine: favourite });
        }
        // A planned trip goes on the Public Transport board, every leg of it; a drive is directions on the map.
        if (data.understood.intent === 'plan_trip' && data.trip && data.status === 'ANSWERED') {
          const driving = /\b(drive|driving|by car|in the car|take the car)\b/i.test(heard) && !data.trips;
          const place = data.understood.place;
          if (driving && place) {
            say(`${data.speech} Starting directions to ${place.name}.`, heard);
            const target = { name: place.name, address: '', location: place.location, kind: 'place' };
            requestDirections(target);
            sendCommand({ type: 'navigate', to: target });
            return;
          }
          say(data.speech, heard);
          openTrips(data.trips ?? [data.trip]);
          return;
        }
        if (data.understood.intent === 'plan_trip' && data.understood.place && data.understood.placeSource === 'named' && data.status !== 'ANSWERED') {
          const place = data.understood.place;
          say(`${data.speech} Starting directions to ${place.name}.`, heard);
          const target = { name: place.name, address: '', location: place.location, kind: 'place' };
          requestDirections(target);
          sendCommand({ type: 'navigate', to: target });
          return;
        }
        if (data.understood.intent === 'plan_trip' && data.status === 'UNKNOWN_PLACE') {
          const named = /\b(?:to|towards)\s+([^,]+?)(?:\s+(?:from|by|at|leaving|arriving)\b.*)?$/i.exec(heard)?.[1];
          if (named) return goTo(named, heard);
        }
        say(data.speech, heard);
      } catch (error) {
        recordProblem('voice-command', (error as Error).message, { report: true });
        say("I couldn't get an answer just now. Try again in a moment.", heard);
      }
    },
    [goTo, say, update],
  );

  const onHeard = useCallback(
    (guesses: string[]) => {
      const heard = (guesses[0] ?? '').replace(/\s+/g, ' ').trim();
      if (!heard) return;
      const command = localCommand(heard);
      if (!command) return void ask(heard);
      if (command.type === 'navigate-to') return void goTo(command.query, heard, command.travel);
      if (command.type === 'routine') return say(routineAnswer(morningPlan(), Date.now(), !!settingsRef.current.routine?.home), heard);
      const result = sendCommand(command);
      if (result instanceof Promise) {
        setToast({ heard, said: null, busy: true });
        void result.then((text) => say(text, heard), () => say("I couldn't search just now. Try again in a moment.", heard));
        return;
      }
      // "Find an Indian restaurant" with no trip on screen: directions to the nearest one.
      if (command.type === 'along' && result === null) return void goTo(command.query, heard, undefined, true);
      if (result === true) {
        setToast({ heard, said: null, busy: false });
        return;
      }
      if (typeof result === 'string') return say(result, heard);
      // No screen took it: Directions is not open.
      if (command.type === 'mode' || command.type === 'start' || command.type === 'preference') {
        say('Tell me where to go first, for example "take me to Parramatta".', heard);
        return;
      }
      if (command.type === 'food' || command.type === 'fuel') return void ask(heard);
      say("There's no trip running.", heard);
    },
    [ask, goTo, say],
  );
  const voice = useVoiceInput(onHeard);

  useEffect(() => {
    if (!toast || toast.busy) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  if (!voice.supported) return null;
  const label = voice.listening ? 'Stop listening' : 'Say what you want: a destination, a change of route, food or fuel';
  return (
    <>
      <button
        type="button"
        className={`fab voice${navigating ? ' navigating' : ' glass'}${voice.listening ? ' listening' : ''}`}
        aria-label={label}
        title={label}
        aria-pressed={voice.listening}
        onClick={() => {
          tap();
          speech.cancel();
          if (voice.listening) voice.stop();
          else {
            setToast({ heard: '', said: null, busy: false });
            voice.start();
          }
        }}
      >
        <Icon name="mic" />
        {voice.listening ? <span className="mic-bars" aria-hidden="true"><i /><i /><i /></span> : null}
      </button>
      {voice.listening || toast || voice.error ? (
        <div className={`voice-toast glass${navigating ? ' navigating' : ''}`} role="status" aria-live="polite">
          {voice.listening ? <p className="voice-heard">{voice.interim ? `“${voice.interim}”` : 'Listening…'}</p> : null}
          {!voice.listening && toast?.heard ? <p className="voice-heard">“{toast.heard}”</p> : null}
          {!voice.listening && toast?.busy ? <p className="faint">Working on it…</p> : null}
          {!voice.listening && toast?.said ? <p>{toast.said}</p> : null}
          {!voice.listening && voice.error && !toast?.said ? <p>{voice.error}</p> : null}
        </div>
      ) : null}
    </>
  );
}
