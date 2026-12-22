import { useState } from 'react';
import { Icon } from '../components';
import { tap } from '../native';
import { requestProfile } from '../profileNav';
import type { Settings, TravelStyle, VehicleKind } from '../settings';

type Car = VehicleKind | 'none';
const STEPS = ['name', 'style', 'car', 'commute', 'record'] as const;

const STYLES: Array<[TravelStyle, string, string]> = [
  ['drive', 'Mostly driving', 'drive'],
  ['transit', 'Mostly public transport', 'public_transport'],
  ['active', 'Mostly walking or cycling', 'walk'],
  ['mixed', 'A mix', 'directions'],
];
const CARS: Array<[Car, string, string]> = [
  ['fuel', 'Yes, petrol or diesel', 'fuel'],
  ['electric', 'Yes, electric', 'ev'],
  ['hybrid', 'Yes, plug-in hybrid', 'ev'],
  ['none', 'No car', 'walk'],
];

/**
 * Five short questions the first time MoveAU opens, one at a time. Every one
 * can be skipped, and so can the lot: the app works without any of them, and
 * all of it can be changed in Profile. The answers stay on this phone.
 */
export function Onboarding({ settings, update, go }: { settings: Settings; update: (patch: Partial<Settings>) => void; go: (tab: string) => void }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState(settings.name);
  const [style, setStyle] = useState<TravelStyle | null>(null);
  const [car, setCar] = useState<Car | null>(null);
  const [commute, setCommute] = useState<boolean | null>(null);
  const [record, setRecord] = useState<boolean | null>(null);

  const finish = (skipped: boolean) => {
    tap();
    if (skipped) return update({ onboarded: true });
    update({
      onboarded: true,
      name: name.trim(),
      ...(style ? { travelStyle: style } : {}),
      ...(car && car !== 'none' ? { vehicleKind: car } : {}),
      ...(record !== null ? { recordTrips: record } : {}),
    });
    if (commute) {
      requestProfile('routine');
      go('profile');
    }
  };
  const next = () => {
    tap();
    if (step === STEPS.length - 1) finish(false);
    else setStep(step + 1);
  };
  const choice = <T,>(value: T, picked: T | null, set: (value: T) => void, label: string, icon: string) => (
    <button key={label} type="button" className="onboard-choice" aria-pressed={picked === value} onClick={() => { tap(); set(value); }}>
      <Icon name={icon} /> {label}
    </button>
  );
  const kind = STEPS[step]!;
  return (
    <div className="onboard" role="dialog" aria-modal="true" aria-label="Welcome to MoveAU">
      <div className="onboard-sheet">
        <div className="onboard-top">
          <span className="onboard-dots" aria-label={`Question ${step + 1} of ${STEPS.length}`}>
            {STEPS.map((id, index) => <span key={id} className={index <= step ? 'on' : ''} />)}
          </span>
          <button type="button" className="onboard-skip" onClick={() => finish(true)}>Skip all</button>
        </div>
        {kind === 'name' ? (
          <>
            <h2>What should we call you?</h2>
            <p className="onboard-sub">Optional. It stays on this phone.</p>
            <input type="text" maxLength={40} autoComplete="given-name" placeholder="Your first name" aria-label="Your first name" value={name} onChange={(event) => setName(event.target.value)} />
          </>
        ) : null}
        {kind === 'style' ? (
          <>
            <h2>How do you usually travel?</h2>
            <p className="onboard-sub">MoveAU puts what matters to you first.</p>
            <div className="onboard-choices">{STYLES.map(([value, label, icon]) => choice(value, style, setStyle, label, icon))}</div>
          </>
        ) : null}
        {kind === 'car' ? (
          <>
            <h2>Do you own a vehicle?</h2>
            <p className="onboard-sub">For fuel prices or EV chargers on your map.</p>
            <div className="onboard-choices">{CARS.map(([value, label, icon]) => choice(value, car, setCar, label, icon))}</div>
          </>
        ) : null}
        {kind === 'commute' ? (
          <>
            <h2>Set up your regular commute?</h2>
            <p className="onboard-sub">MoveAU tells you when to wake and when to leave, from live times.</p>
            <div className="onboard-choices">
              {choice(true, commute, setCommute, 'Yes, set it up next', 'history')}
              {choice(false, commute, setCommute, 'Maybe later', 'close')}
            </div>
          </>
        ) : null}
        {kind === 'record' ? (
          <>
            <h2>Record your travel history?</h2>
            <p className="onboard-sub">Fills in your Dashboard with distance, time and cost. Kept on this phone only, with no places or positions.</p>
            <div className="onboard-choices">
              {choice(true, record, setRecord, 'Yes, record my trips', 'chart')}
              {choice(false, record, setRecord, 'No thanks', 'close')}
            </div>
          </>
        ) : null}
        <div className="onboard-actions">
          {step > 0 ? <button type="button" className="btn-outline" onClick={() => { tap(); setStep(step - 1); }}>Back</button> : null}
          <button type="button" className="btn-primary" onClick={next}>{step === STEPS.length - 1 ? 'Done' : 'Next'}</button>
        </div>
      </div>
    </div>
  );
}
