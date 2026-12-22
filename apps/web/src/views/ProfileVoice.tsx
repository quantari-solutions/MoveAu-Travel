/**
 * Set up the profile by voice. The traveller says who they are, what they
 * drive, their Opal card, what they eat and their work routine; MoveAU fills
 * the profile in and reads back what it set. Understanding runs on this phone
 * (see profileVoice.ts); only the names of home and work go to the place
 * search. With cloud hearing on, the recording goes to the hearing service to
 * become words, and nowhere else.
 */
import { useCallback, useRef, useState } from 'react';
import { Card, ErrorNote, Icon } from '../components';
import { useLocation } from '../location';
import { tap } from '../native';
import { bestPlace, searchPlaces } from '../places';
import { applyProfileWords, profileReply, profileWordsIn } from '../profileVoice';
import { DEFAULT_ROUTINE, type Settings } from '../settings';
import { cloudHearingReady, useServerVoiceStatus, useSpeech, useVoiceInput } from '../voice';

const EXAMPLE = '“My name is Sam. I drive a white Mazda 3 on 95. Adult Opal. I’m vegetarian and love Indian. I work Monday to Friday, need to be at Parramatta by 9, home is Schofields, I catch the train and need 45 minutes to get ready.”';

export function ProfileVoiceCard({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  const { fix } = useLocation();
  const speech = useSpeech(settings.voice);
  const server = useServerVoiceStatus();
  const [heard, setHeard] = useState<string | null>(null);
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const fixRef = useRef(fix);
  fixRef.current = fix;

  const onHeard = useCallback(
    (guesses: string[]) => {
      const said = (guesses[0] ?? '').trim();
      if (!said) return;
      setHeard(said);
      setReply(null);
      setBusy(true);
      const words = profileWordsIn(said);
      const mode = words.routine?.mode ?? (settingsRef.current.routine ?? DEFAULT_ROUTINE).mode;
      // Home and work: the best place for the name, near the traveller; stations first unless they drive to work.
      const findPlace = async (name: string) => bestPlace(await searchPlaces(name, fixRef.current).catch(() => []), name, fixRef.current, mode === 'drive' ? 'drive' : 'transit');
      void applyProfileWords(words, settingsRef.current, findPlace)
        .then((result) => {
          if (Object.keys(result.patch).length) update(result.patch);
          const answer = profileReply(result, true);
          setReply(answer);
          if (settingsRef.current.speakAnswers !== 'never') speech.speak(answer);
        })
        .catch(() => setReply('Something went wrong setting that up. Try again, or fill the fields in below.'))
        .finally(() => setBusy(false));
    },
    [speech, update],
  );
  const voice = useVoiceInput(onHeard);
  const cloud = cloudHearingReady(server);

  return (
    <Card title="Set up by voice">
      <div className="profile-voice">
        <button
          type="button"
          className={`ask-mic profile-mic${voice.listening ? ' listening' : ''}`}
          aria-label={voice.listening ? 'Stop listening' : 'Set up my profile by voice'}
          aria-pressed={voice.listening}
          disabled={!voice.supported || busy}
          onClick={() => {
            tap();
            if (voice.listening) voice.stop();
            else {
              speech.cancel();
              setReply(null);
              voice.start();
            }
          }}
        >
          <Icon name="mic" />
          {voice.listening ? <span className="mic-bars" aria-hidden="true"><i /><i /><i /></span> : null}
        </button>
        <div className="profile-voice-text">
          {voice.listening ? <p className="profile-voice-live">{voice.interim || 'Listening…'}</p> : busy ? <p className="profile-voice-live">Setting that up…</p> : heard ? <p className="faint">You said: “{heard}”</p> : <p>Tap the microphone and tell MoveAU about yourself, your car, your Opal card, what you eat and your work routine. It fills the profile in and reads back what it set.</p>}
          {reply ? <p className="profile-voice-reply" role="status">{reply}</p> : null}
          {voice.error ? <ErrorNote message={voice.error} /> : null}
        </div>
      </div>
      <p className="faint" style={{ marginTop: 10 }}>For example: {EXAMPLE}</p>
      <p className="faint" style={{ marginTop: 6 }}>
        What you say is understood on this phone; your name, car and days stay here. Only the names of home and work go to the place search, to find them on the map.
        {cloud ? ' Cloud hearing is on, so the recording goes to the speech service to be turned into words and is not kept.' : ' Your phone turns the recording into words.'}
      </p>
    </Card>
  );
}
