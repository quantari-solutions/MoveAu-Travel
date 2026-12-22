/**
 * My routine, in Profile: which days the traveller works, when to be there,
 * home and work, and how long getting ready takes. From those, the next
 * working morning's plan: wake, leave, the ride, arrive. On the phone the
 * wake-up and leave alerts are set from it.
 *
 * The routine stays on this phone. Only home and work positions and the
 * arrival time go to the server, as one trip to plan.
 */
import { useEffect, useState } from 'react';
import { planNextMorning, scheduleAlerts } from '../alarms';
import { Card, ErrorNote } from '../components';
import { isNative, tap } from '../native';
import { DAY_LETTERS, DAY_NAMES, daysWords, planSource, runsLate, type MorningPlan } from '../routine';
import { DEFAULT_ROUTINE, type Routine, type Settings } from '../settings';
import { PlaceField, type Spot } from './PlaceField';

const READY_CHOICES = [20, 30, 45, 60, 90];
const clockOf = (epochMs: number) => new Date(epochMs).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
const dayOf = (epochMs: number) => new Date(epochMs).toLocaleDateString('en-AU', { weekday: 'long' });

export function RoutineCard({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  const routine = settings.routine;
  const patch = (change: Partial<Routine>) => update({ routine: { ...(routine ?? DEFAULT_ROUTINE), ...change } });
  const [plan, setPlan] = useState<MorningPlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<'scheduled' | 'cleared' | 'unavailable' | null>(null);

  // The plan is worked out again whenever the routine changes, from the live planner.
  const key = routine ? JSON.stringify([routine.days, routine.arriveBy, routine.home?.location, routine.work?.location, routine.mode, routine.readyMinutes]) : '';
  useEffect(() => {
    if (!routine?.home || !routine.work) {
      setPlan(null);
      return;
    }
    let cancelled = false;
    setPlanning(true);
    setError(null);
    planNextMorning(routine, settings)
      .then((planned) => {
        if (cancelled) return;
        setPlan(planned?.plan ?? null);
        if (!planned) setError('No way to travel was found for that morning. Check the two places.');
      })
      .catch((failure: Error) => {
        if (!cancelled) setError(failure.message);
      })
      .finally(() => {
        if (!cancelled) setPlanning(false);
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const setAlertsNow = async (on: boolean) => {
    tap();
    patch({ alerts: on });
    setAlerts(await scheduleAlerts(on ? plan : null, routine));
  };

  const toSpot = (place: Routine['home']): Spot | null => (place ? { name: place.name, location: place.location, stopId: place.stopId ?? null } : null);
  const fromSpot = (spot: Spot) => ({ name: spot.name, location: spot.location, ...(spot.stopId ? { stopId: spot.stopId } : {}) });

  if (!routine) {
    return (
      <Card title="My routine">
        <p className="faint">Tell MoveAU your work days, what time you need to be there and where home and work are. It works out when to wake up and when to leave for your next working morning, and on your phone sets alerts for the week ahead. The plan is checked again each time you open MoveAU.</p>
        <button type="button" className="btn-primary" style={{ marginTop: 10 }} onClick={() => { tap(); update({ routine: DEFAULT_ROUTINE }); }}>Set up my routine</button>
      </Card>
    );
  }

  return (
    <Card title="My routine" action={<button type="button" className="link-btn" onClick={() => { tap(); update({ routine: null }); void scheduleAlerts(null, null); }}>Remove</button>}>
      <div className="routine-days" role="group" aria-label="Work days">
        {DAY_LETTERS.map((letter, index) => {
          const day = index + 1;
          const on = routine.days.includes(day);
          return (
            <button key={day} type="button" className={`routine-day${on ? ' on' : ''}`} aria-pressed={on} aria-label={DAY_NAMES[index]} onClick={() => { tap(); patch({ days: on ? routine.days.filter((d) => d !== day) : [...routine.days, day].sort((a, b) => a - b) }); }}>
              {letter}
            </button>
          );
        })}
        <span className="faint routine-days-words">{daysWords(routine.days)}</span>
      </div>
      <div className="form-grid" style={{ marginTop: 12 }}>
        <label className="field">
          Be at work by
          <input type="time" value={routine.arriveBy} onChange={(event) => patch({ arriveBy: event.target.value || routine.arriveBy })} />
        </label>
        <label className="field">
          Time to get ready
          <select value={routine.readyMinutes} onChange={(event) => patch({ readyMinutes: Number(event.target.value) })}>
            {READY_CHOICES.map((minutes) => (
              <option key={minutes} value={minutes}>{minutes} min</option>
            ))}
          </select>
        </label>
      </div>
      <div className="routine-places">
        <PlaceField label="Home" value={toSpot(routine.home)} here={false} onClear={() => patch({ home: null })} onHere={() => undefined} onPick={(spot) => patch({ home: fromSpot(spot) })} />
        <PlaceField label="Work" value={toSpot(routine.work)} here={false} onClear={() => patch({ work: null })} onHere={() => undefined} onPick={(spot) => patch({ work: fromSpot(spot) })} />
      </div>
      <div className="segmented" role="group" aria-label="How to get there" style={{ marginTop: 12 }}>
        {([['auto', 'Best way'], ['public_transport', 'Public transport'], ['drive', 'Drive']] as const).map(([mode, label]) => (
          <button key={mode} type="button" aria-pressed={routine.mode === mode} onClick={() => { tap(); patch({ mode }); }}>{label}</button>
        ))}
      </div>

      {routine.home && routine.work ? (
        <div className="routine-plan" aria-live="polite">
          {planning ? <p className="faint">Planning your next morning…</p> : null}
          {error ? <ErrorNote message={error} /> : null}
          {plan ? (
            <>
              <p className="routine-plan-day"><strong>{dayOf(plan.arriveBy)}</strong> · be at work by {clockOf(plan.arriveBy)}</p>
              <ol className="routine-steps">
                <li><span className="routine-time">{clockOf(plan.wakeAt)}</span><span>Wake up</span></li>
                <li><span className="routine-time">{clockOf(plan.leaveAt)}</span><span>Leave home{plan.mode === 'drive' ? ' and drive' : ''}</span></li>
                {plan.ride ? <li><span className="routine-time" aria-hidden="true" /><span>{plan.ride}</span></li> : null}
                <li><span className="routine-time">{clockOf(plan.arriveAt)}</span><span>{runsLate(plan) ? 'Arrive — later than you asked: no earlier service was offered' : `Arrive at work · ${plan.title}`}</span></li>
              </ol>
              {plan.warnings.length ? <p className="routine-warn">{plan.warnings.join(' · ')}</p> : null}
              <p className="faint">{planSource(plan)} The plan is checked again each time you open MoveAU.</p>
            </>
          ) : null}
        </div>
      ) : (
        <p className="faint" style={{ marginTop: 10 }}>Add home and work to see your morning plan.</p>
      )}

      <label className="switch-row" style={{ marginTop: 12 }}>
        <span>
          <strong>Wake-up and leave alerts</strong>
          <span className="faint">
            {isNative()
              ? 'Your phone alerts you when to wake and when to leave, even with MoveAU closed. The next morning uses its own plan; the working days after it, up to a week ahead, use the same times until you open MoveAU again.'
              : 'Alerts work in the iPhone and Android app. In a browser the plan is shown here only.'}
            {alerts === 'scheduled' ? ' Alerts are set.' : alerts === 'unavailable' && isNative() ? ' Allow notifications for MoveAU in your phone settings.' : ''}
          </span>
        </span>
        <input type="checkbox" role="switch" className="switch" checked={routine.alerts} onChange={(event) => void setAlertsNow(event.target.checked)} />
      </label>
      <p className="faint" style={{ marginTop: 8 }}>Your routine stays on this phone. Only the two places and the arrival time are sent, as a trip to plan.</p>
    </Card>
  );
}
