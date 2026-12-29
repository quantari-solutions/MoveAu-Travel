import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { mergeFood, readingsToOffer, understand, type Reading, type UnderstoodSlot } from '@moveau/assistant';
import { api, type AssistantAnswer, type AssistantOption, type Envelope } from './api';
import { DemoTag, Icon, Notices } from './components';
import { openTrips, showOnMap } from './mapFocus';
import { currentPosition, LocationError } from './location';
import { onBack, tap } from './native';
import { foodToSend, opalCardToSend, type Settings } from './settings';
import { TripView } from './TripView';
import { useSpeech, useVoiceInput } from './voice';
import { localCommand, sendCommand } from './commands';
import { requestDirections } from './mapFocus';
import { farWords, bestPlace, searchPlaces } from './places';

const EXAMPLES = ['From Kellyville to Parramatta', 'Where can I park at Tallawong at 8am tomorrow?', 'Cheapest E10 near Castle Hill', 'Any traffic near Glenhaven?', "I'm vegetarian and I love Thai"];
const MAX_LENGTH = 300;
const inAustralia = (point: { lng: number; lat: number }) => point.lng >= 112 && point.lng <= 154.5 && point.lat >= -44.5 && point.lat <= -9;
const orList = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} or ${items.at(-1)}` : (items[0] ?? ''));

/** What MoveAU asks out loud when it isn't sure what it heard. */
function choicePrompt(offers: Reading[]): string {
  const places = [...new Set(offers.flatMap((offer) => offer.changed))].slice(0, 3);
  return `Sorry, I didn't quite catch that. Did you mean ${places.length ? orList(places) : offers[0]!.label}?`;
}

/** The parts of a request MoveAU has picked up, updated as it is said or typed. A place it doesn't know is marked. */
function Understood({ slots, title }: { slots: UnderstoodSlot[]; title: string }) {
  return (
    <div className="ask-live">
      <p className="section-label">{title}</p>
      <ul className="ask-slots">
        {slots.map((slot) => (
          <li key={`${slot.key}-${slot.value}`} className={`ask-slot${slot.known ? '' : ' unsure'}`} title={slot.known ? undefined : "MoveAU doesn't know this place"}>
            <span className="ask-slot-label">{slot.label}</span>
            <span className="ask-slot-value">
              {slot.value}
              {slot.known ? '' : '?'}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function OptionView({ option, onMap, onTrips }: { option: AssistantOption; onMap: (option: AssistantOption) => void; onTrips: () => void }) {
  const mappable = option.location !== null && option.kind !== 'journey';
  return (
    <div className={option.best ? 'ask-best' : 'row ask-option'}>
      <div className="row-main">
        {option.best ? <p className="section-label">Best option</p> : null}
        <div className="ask-option-title">
          {option.title} {option.synthetic ? <DemoTag /> : null}
        </div>
        <div className="faint">{option.detail}</div>
      </div>
      {mappable ? (
        <button type="button" className={option.best ? 'btn-primary' : 'btn-outline small'} onClick={() => onMap(option)}>
          Show on map
        </button>
      ) : option.kind === 'journey' && option.best ? (
        <button type="button" className="btn-primary" onClick={onTrips}>
          Compare in Plan trip
        </button>
      ) : null}
    </div>
  );
}

/**
 * Ask MoveAU: one box at the top of every screen. Type or speak a request;
 * the answer and the best option come back from MoveAU's own data. On a phone
 * it opens full screen, like a search screen.
 */
export function AskBar({ settings, update, go }: { settings: Settings; update: (patch: Partial<Settings>) => void; go: (tab: string) => void }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Envelope<AssistantAnswer> | null>(null);
  // The traveller's position, kept for this visit only and only after they choose to share it.
  const [near, setNear] = useState<{ lng: number; lat: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(0);
  const speech = useSpeech(settings.voice);
  // When MoveAU isn't sure what it heard: the words, and the readings to choose from.
  const [choice, setChoice] = useState<{ heard: string; spoken: boolean; offers: Reading[] } | null>(null);
  // Other readings of the request just answered, offered as "Did you mean".
  const [alsoMeant, setAlsoMeant] = useState<Reading[]>([]);

  const ask = useCallback(
    async (question: string, how: { spoken: boolean; near?: { lng: number; lat: number } | null; offers?: Reading[] }) => {
      const words = question.replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH);
      if (!words) return;
      const ticket = ++latest.current;
      speech.cancel();
      input.current?.blur();
      setText(words);
      setOpen(true);
      setLoading(true);
      setError(null);
      setChoice(null);
      setAlsoMeant(how.offers ?? []);
      const position = how.near === undefined ? near : how.near;
      const food = foodToSend(settings);
      try {
        const answer = await api.assistant({
          text: words,
          ...(position ? { near: position } : {}),
          defaults: { fuelType: settings.fuelType, litres: settings.litres, consumption: settings.consumption },
          ...(food ? { food } : {}),
          suggestFood: settings.suggestFood,
          ...opalCardToSend(settings),
        });
        if (ticket !== latest.current) return;
        setResult(answer);
        // Food preferences the traveller just said are kept on this device, like the rest of their settings.
        if (answer.data.preferences) {
          const food = mergeFood(settings.food, answer.data.preferences) ?? settings.food;
          // Saying you don't want your first choice any more clears it; saying you like it keeps it first.
          const favourite = settings.favouriteCuisine && food.avoid.includes(settings.favouriteCuisine) ? null : settings.favouriteCuisine;
          update({ food: { ...food, likes: food.likes.filter((cuisine) => cuisine !== favourite) }, favouriteCuisine: favourite });
        }
        if (settings.speakAnswers === 'always' || (settings.speakAnswers === 'voice' && how.spoken)) speech.speak(answer.data.speech);
      } catch (failure) {
        if (ticket !== latest.current) return;
        setResult(null);
        setError((failure as Error).message);
      } finally {
        if (ticket === latest.current) setLoading(false);
      }
    },
    [near, settings, update, speech],
  );

  /**
   * Decides what to do with a request: ask it, or, when a place in it isn't
   * one MoveAU knows but sounds like one it does, ask the traveller which they
   * meant first. Recogniser guesses that mean something else are kept as
   * "Did you mean" choices under the answer.
   */
  const consider = useCallback(
    (guesses: string[], spoken: boolean) => {
      const heard = (guesses[0] ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH);
      if (!heard) return;
      // "Take me to Chatswood": said aloud, it starts directions on the map straight away.
      const command = spoken ? localCommand(heard) : null;
      if (command?.type === 'navigate-to') {
        latest.current += 1;
        speech.cancel();
        setText(heard);
        setOpen(false);
        // An answer still on its way is dropped by the new ticket, so it can't clear this itself.
        setLoading(false);
        void searchPlaces(command.query, near)
          .then((places) => {
            const place = bestPlace(places, command.query, near, command.travel === 'transit' ? 'transit' : 'drive');
            if (!place) {
              setOpen(true);
              setError(`MoveAU doesn't know "${command.query}". Try the name of a suburb, a station or a street.`);
              return;
            }
            const far = farWords(place, near);
            if (settings.speakAnswers !== 'never') speech.speak(`Starting directions to ${place.name}${place.address ? `, ${place.address}` : ''}${far ? `, ${far}` : ''}.`);
            requestDirections(place);
            sendCommand({ type: 'navigate', to: place, ...(command.travel ? { travel: command.travel } : {}) });
          })
          .catch((failure: Error) => {
            setOpen(true);
            setError(failure.message);
          });
        return;
      }
      const offers = readingsToOffer(guesses, { soundAlikes: spoken });
      if (!understand(heard).sure && offers.length) {
        latest.current += 1;
        speech.cancel();
        input.current?.blur();
        setText(heard);
        setOpen(true);
        setLoading(false);
        setError(null);
        setResult(null);
        setAlsoMeant([]);
        setChoice({ heard, spoken, offers });
        if (spoken && settings.speakAnswers !== 'never') speech.speak(choicePrompt(offers));
        return;
      }
      void ask(heard, { spoken, offers });
    },
    [ask, near, speech, settings.speakAnswers],
  );

  const voice = useVoiceInput((guesses) => consider(guesses, true));
  const voiceNow = useRef(voice);
  voiceNow.current = voice;

  // While the traveller speaks or types, show what MoveAU has picked up so far.
  const draft = voice.listening ? voice.interim : !loading && !choice && text.trim() !== (result?.data.query ?? '') ? text : '';
  const live = useMemo(() => (draft.trim().length >= 3 ? understand(draft) : null), [draft]);
  const heardNow = useMemo(() => (choice ? understand(choice.heard) : null), [choice]);
  // Keep the end of what is being said in view in the box.
  useEffect(() => {
    if (voice.listening && input.current) input.current.scrollLeft = input.current.scrollWidth;
  }, [voice.listening, voice.interim]);

  const close = useCallback(() => {
    setOpen(false);
    input.current?.blur();
  }, []);

  // The shell styles itself around the full-screen sheet on a phone.
  useEffect(() => {
    document.documentElement.classList.toggle('ask-open', open);
    return () => document.documentElement.classList.remove('ask-open');
  }, [open]);

  // A screen's Ask button opens the box (it lives in the app shell, over every screen).
  useEffect(() => {
    const onAsk = () => {
      setOpen(true);
      setTimeout(() => input.current?.focus(), 50);
    };
    addEventListener('moveau:ask', onAsk);
    return () => removeEventListener('moveau:ask', onAsk);
  }, []);
  // Close on Escape, a click outside the box and its answer, or Android's back button.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    const onPointer = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    addEventListener('keydown', onKey);
    addEventListener('pointerdown', onPointer);
    const stopBack = onBack(() => {
      if (voiceNow.current.listening) voiceNow.current.stop();
      close();
    });
    return () => {
      removeEventListener('keydown', onKey);
      removeEventListener('pointerdown', onPointer);
      stopBack();
    };
  }, [open, close]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (voice.listening) voice.stop();
    consider([text], false);
  };

  const listenAgain = () => {
    setChoice(null);
    speech.cancel();
    voice.start();
  };
  const editHeard = (words: string) => {
    setChoice(null);
    speech.cancel();
    setText(words);
    input.current?.focus();
  };

  const locate = async () => {
    setLocating(true);
    setLocationNote(null);
    try {
      const point = await currentPosition();
      if (!inAustralia(point)) {
        setLocationNote("Your location is outside the area MoveAU covers, so it wasn't used.");
        return;
      }
      setNear(point);
      setLocationNote('Using your location for this visit only. It is not stored.');
      if (result) void ask(result.data.query, { spoken: false, near: point });
    } catch (failure) {
      const reason = failure instanceof LocationError ? failure.reason : 'unavailable';
      setLocationNote(
        reason === 'denied'
          ? 'Location access was refused. Name a station or suburb instead, or allow location for MoveAU in Settings.'
          : reason === 'unsupported'
            ? 'This device cannot share a location. Name a station or suburb instead.'
            : 'Your location could not be found. Name a station or suburb instead.',
      );
    } finally {
      setLocating(false);
    }
  };

  const onMap = (option: AssistantOption) => {
    if (!option.location || option.kind === 'journey') return;
    close();
    showOnMap({ kind: option.kind, id: option.id, location: option.location });
  };
  const onTrips = () => {
    close();
    if (result?.data.trip) openTrips(result.data.trips ?? [result.data.trip]);
    else go('trips');
  };

  const data = result?.data ?? null;
  const others = data ? data.options.filter((option) => !option.best) : [];
  const understood = data?.understood;
  const wantsLocation = data !== null && !near && (data.status === 'NEEDS_PLACE' || understood?.placeSource === 'demo_home' || understood?.originSource === 'demo_home');
  const placeholder = voice.listening ? 'Listening…' : 'Ask MoveAU';

  return (
    <div className={`ask${open ? ' open' : ''}`} ref={root}>
      <div className="ask-bar">
        <form className="ask-form" role="search" aria-label="Ask MoveAU" onSubmit={submit}>
          <span className="ask-icon" aria-hidden="true"><Icon name="spark" /></span>
          <input
            ref={input}
            className="ask-input"
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            maxLength={MAX_LENGTH}
            aria-label="Ask MoveAU a question"
            placeholder={placeholder}
            value={voice.listening ? voice.interim : text}
            readOnly={voice.listening}
            onChange={(event) => setText(event.target.value)}
            onFocus={() => setOpen(true)}
          />
          <button
            type="button"
            className={`ask-mic${voice.listening ? ' listening' : ''}`}
            aria-label={voice.listening ? 'Stop listening' : 'Ask by voice'}
            aria-pressed={voice.listening}
            title={voice.supported ? (voice.listening ? 'Stop listening' : 'Ask by voice') : 'Speech input is not available here'}
            onClick={() => {
              tap();
              setOpen(true);
              if (voice.listening) voice.stop();
              else {
                speech.cancel();
                voice.start();
              }
            }}
          >
            <Icon name="mic" />
            {voice.listening ? <span className="mic-bars" aria-hidden="true"><i /><i /><i /></span> : null}
          </button>
          <button type="submit" className="ask-send" aria-label="Ask" disabled={!text.trim() && !voice.listening}>
            <Icon name="send" />
          </button>
        </form>
        {open ? (
          <button
            type="button"
            className="ask-cancel"
            onClick={() => {
              if (voice.listening) voice.stop();
              close();
            }}
          >
            Cancel
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="ask-panel" role="region" aria-label="Ask MoveAU answer">
          <div aria-live="polite">
            {voice.listening ? (
              <p className="ask-status">
                <span className="ask-dot" aria-hidden="true" /> {voice.interim ? "Listening… pause when you're done." : 'Listening… say where you’re going, like “from Kellyville to Parramatta at 8 tomorrow”.'}
              </p>
            ) : null}
            {loading ? <p className="ask-status" aria-busy="true"><span className="spinner" aria-hidden="true" /> Finding the best option…</p> : null}
          </div>
          {voice.listening && voice.interim ? <p className="ask-heard">“{voice.interim}”</p> : null}
          {live && live.slots.length ? <Understood slots={live.slots} title={voice.listening ? 'Hearing' : 'Understanding'} /> : null}
          {voice.error ? <p className="notice error" role="alert">{voice.error}</p> : null}
          {error ? <p className="notice error" role="alert">{error}</p> : null}

          {choice && heardNow && !loading ? (
            <div className="ask-result ask-choice" role="group" aria-labelledby="ask-choice-title">
              <div className="ask-head">
                <p id="ask-choice-title" className="ask-choice-title">
                  I heard “{choice.heard}”, but I'm not sure of the place. Did you mean:
                </p>
                <button type="button" className="icon-btn ask-close" aria-label="Close" onClick={close}>
                  <Icon name="close" />
                </button>
              </div>
              {heardNow.slots.length ? <Understood slots={heardNow.slots} title="What I understood" /> : null}
              <div className="ask-choice-options">
                {choice.offers.map((offer) => (
                  <button key={offer.text} type="button" className="ask-choice-option" onClick={() => void ask(offer.text, { spoken: choice.spoken })}>
                    <span className="ask-choice-label">{offer.label}</span>
                    <span className="ask-choice-go" aria-hidden="true">
                      <Icon name="send" />
                    </span>
                  </button>
                ))}
              </div>
              <div className="ask-choice-actions">
                <button type="button" className="btn-outline small" onClick={() => void ask(choice.heard, { spoken: choice.spoken })}>
                  Ask as I said it
                </button>
                {voice.supported ? (
                  <button type="button" className="btn-outline small" onClick={listenAgain}>
                    Say it again
                  </button>
                ) : null}
                <button type="button" className="btn-outline small" onClick={() => editHeard(choice.heard)}>
                  Edit the words
                </button>
              </div>
            </div>
          ) : null}

          {data && !loading ? (
            <div className="ask-result">
              <div className="ask-head">
                <div className="ask-understood">
                  <span className="tag">{data.understood.summary}</span>
                  <span className="tag neutral" title={data.engine === 'claude' ? 'Claude understood the words; the answer comes from MoveAU data.' : 'Understood by the built-in parser, without AI services.'}>
                    {data.engine === 'claude' ? 'Understood by Claude' : 'Built-in'}
                  </span>
                </div>
                <div className="ask-head-actions">
                  {speech.supported ? (
                    <button type="button" className="icon-btn" aria-label={speech.speaking ? 'Stop reading the answer' : 'Read the answer aloud'} onClick={() => (speech.speaking ? speech.cancel() : speech.speak(data.speech))}>
                      <Icon name={speech.speaking ? 'stop' : 'speaker'} />
                    </button>
                  ) : null}
                  <button type="button" className="icon-btn ask-close" aria-label="Close the answer" onClick={close}>
                    <Icon name="close" />
                  </button>
                </div>
              </div>
              {alsoMeant.length ? (
                <div className="ask-also" role="group" aria-label="Did you mean">
                  <span className="faint">Did you mean</span>
                  {alsoMeant.map((offer) => (
                    <button key={offer.text} type="button" className="chip" onClick={() => void ask(offer.text, { spoken: false })}>
                      {offer.label}
                    </button>
                  ))}
                </div>
              ) : null}
              <p className="ask-answer">{data.answer}</p>

              {data.trip ? (
                <>
                  {(data.trips ?? [data.trip]).map((leg, index, all) => (
                    <div key={index}>
                      {all.length > 1 ? <p className="section-label">Leg {index + 1} of {all.length}: {leg.from.name} → {leg.to.name}</p> : null}
                      <TripView briefing={leg} compact />
                    </div>
                  ))}
                  <button type="button" className="btn-primary block" onClick={onTrips}>
                    {data.trips && data.trips.length > 1 ? 'Open the legs in Plan trip' : 'Open in Plan trip'}
                  </button>
                </>
              ) : (
                <>
                  {data.best ? <OptionView option={data.best} onMap={onMap} onTrips={onTrips} /> : null}
                  {others.length ? (
                    <div className="list">
                      <p className="section-label">Other options</p>
                      {others.map((option) => (
                        <OptionView key={option.id} option={option} onMap={onMap} onTrips={onTrips} />
                      ))}
                    </div>
                  ) : null}
                </>
              )}

              {wantsLocation ? (
                <button type="button" className="btn-outline" onClick={() => void locate()} disabled={locating}>
                  <span style={{ width: 16, height: 16, display: 'block' }}><Icon name="locate" /></span>
                  {locating ? 'Finding you…' : 'Use my location instead'}
                </button>
              ) : null}
              {locationNote ? <p className="faint">{locationNote}</p> : null}
              {near ? (
                <p className="faint">
                  Near you is on.{' '}
                  <button type="button" className="link" onClick={() => { setNear(null); setLocationNote('Your location is no longer used.'); }}>
                    Stop using my location
                  </button>
                </p>
              ) : null}
              <Notices notices={data.notices} />
              <div className="ask-suggestions">
                {data.suggestions.map((suggestion) => (
                  <button key={suggestion} type="button" className="chip" onClick={() => void ask(suggestion, { spoken: false })}>
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {!data && !loading && !voice.listening && !choice ? (
            <div className="ask-result">
              <div className="ask-head">
                <p className="muted">Type, or tap the microphone and say where you're going. MoveAU compares every way to get there, checks for delays, and finds fuel, food and parking on the way.</p>
                <button type="button" className="icon-btn ask-close" aria-label="Close" onClick={close}>
                  <Icon name="close" />
                </button>
              </div>
              <p className="section-label">Try</p>
              <div className="ask-suggestions">
                {EXAMPLES.map((example) => (
                  <button key={example} type="button" className="chip" onClick={() => void ask(example, { spoken: false })}>
                    {example}
                  </button>
                ))}
              </div>
              {!voice.supported ? <p className="faint">Speech input isn't available here, so type your question.</p> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
