import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { mergeFood } from '@moveau/assistant';
import { api, type AssistantAnswer, type AssistantOption, type Envelope } from './api';
import { DemoTag, Icon, Notices } from './components';
import { openTrip, showOnMap } from './mapFocus';
import { currentPosition, LocationError, onBack, tap } from './native';
import { foodToSend, type Settings } from './settings';
import { TripView } from './TripView';
import { useSpeech, useVoiceInput } from './voice';

const EXAMPLES = ['From Kellyville to Parramatta', 'Where can I park at Tallawong at 8am tomorrow?', 'Cheapest E10 near Castle Hill', 'Any traffic near Glenhaven?', "I'm vegetarian and I love Thai"];
const MAX_LENGTH = 300;
const inAustralia = (point: { lng: number; lat: number }) => point.lng >= 112 && point.lng <= 154.5 && point.lat >= -44.5 && point.lat <= -9;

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
          Compare in Trips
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
  const speech = useSpeech();

  const ask = useCallback(
    async (question: string, how: { spoken: boolean; near?: { lng: number; lat: number } | null }) => {
      const words = question.replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH);
      if (!words) return;
      const ticket = ++latest.current;
      speech.cancel();
      input.current?.blur();
      setText(words);
      setOpen(true);
      setLoading(true);
      setError(null);
      const position = how.near === undefined ? near : how.near;
      const food = foodToSend(settings);
      try {
        const answer = await api.assistant({
          text: words,
          ...(position ? { near: position } : {}),
          defaults: { fuelType: settings.fuelType, litres: settings.litres, consumption: settings.consumption },
          ...(food ? { food } : {}),
          suggestFood: settings.suggestFood,
        });
        if (ticket !== latest.current) return;
        setResult(answer);
        // Food preferences the traveller just said are kept on this device, like the rest of their settings.
        if (answer.data.preferences) update({ food: mergeFood(settings.food, answer.data.preferences) ?? settings.food });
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

  const voice = useVoiceInput((heard) => void ask(heard, { spoken: true }));
  const voiceNow = useRef(voice);
  voiceNow.current = voice;

  const close = useCallback(() => {
    setOpen(false);
    input.current?.blur();
  }, []);

  // The shell styles itself around the full-screen sheet on a phone.
  useEffect(() => {
    document.documentElement.classList.toggle('ask-open', open);
    return () => document.documentElement.classList.remove('ask-open');
  }, [open]);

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
    void ask(text, { spoken: false });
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
    if (result?.data.trip) openTrip(result.data.trip);
    else go('trips');
  };

  const data = result?.data ?? null;
  const others = data ? data.options.filter((option) => !option.best) : [];
  const understood = data?.understood;
  const wantsLocation = data !== null && !near && (data.status === 'NEEDS_PLACE' || understood?.placeSource === 'demo_home' || understood?.originSource === 'demo_home');
  const placeholder = voice.listening ? 'Listening…' : 'Ask MoveAU: a trip, parking, fuel…';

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
            <Icon name={voice.listening ? 'stop' : 'mic'} />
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
            {voice.listening ? <p className="ask-status"><span className="ask-dot" aria-hidden="true" /> Listening in Australian English… say something like “from Kellyville to Parramatta”.</p> : null}
            {loading ? <p className="ask-status" aria-busy="true"><span className="spinner" aria-hidden="true" /> Finding the best option…</p> : null}
          </div>
          {voice.error ? <p className="notice error" role="alert">{voice.error}</p> : null}
          {error ? <p className="notice error" role="alert">{error}</p> : null}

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
              <p className="ask-answer">{data.answer}</p>

              {data.trip ? (
                <>
                  <TripView briefing={data.trip} compact />
                  <button type="button" className="btn-primary block" onClick={onTrips}>
                    Open in Trips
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

          {!data && !loading && !voice.listening ? (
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
