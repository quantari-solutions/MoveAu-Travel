import { useState } from 'react';
import { tap } from '../native';
import { placeTestClosure, playSimulator, seekSimulator, setSimulatorOn, setSimulatorSpeed, SPEEDS, useSimulator, wrongTurn } from '../simulator';

const km = (metres: number) => (metres / 1000).toFixed(1);

/**
 * The drive simulator's controls, floating on the map while it is switched on in Profile. For testing only:
 * the car it drives stands in for the GPS, so everything on the Map tab reacts as it would on the road.
 */
export function SimulatorPanel() {
  const sim = useSimulator();
  const [open, setOpen] = useState(true);
  if (!sim.shown) return null;
  if (!open) {
    return (
      <button type="button" className={`sim-pill glass${sim.on ? ' on' : ''}`} aria-label="Open the drive simulator" onClick={() => { tap(); setOpen(true); }}>
        SIM{sim.on ? ` · ${sim.kmh} km/h` : ''}
      </button>
    );
  }
  return (
    <section className="sim-panel glass" aria-label="Drive simulator">
      <div className="sim-head">
        <strong>Drive simulator</strong>
        <label className="sim-switch">
          <input type="checkbox" checked={sim.on} onChange={(event) => { tap(); setSimulatorOn(event.target.checked); }} />
          <span>{sim.on ? 'On' : 'Off'}</span>
        </label>
        <button type="button" className="icon-btn small" aria-label="Make the simulator small" onClick={() => { tap(); setOpen(false); }}>–</button>
      </div>
      {!sim.on ? (
        <p className="faint">Switch on to drive a route without the car. The GPS is set aside until you switch off.</p>
      ) : !sim.hasRoute ? (
        <p className="faint">Plan a drive and press Start: the simulated car drives it from the start of the route.</p>
      ) : (
        <>
          <p className="sim-status">
            <strong>{sim.detouring ? 'Off route' : `${sim.kmh} km/h`}</strong>
            <span className="faint"> · {km(sim.metres)} of {km(sim.total)} km</span>
          </p>
          <input
            className="sim-seek"
            type="range"
            min={0}
            max={1000}
            value={sim.total ? Math.round((sim.metres / sim.total) * 1000) : 0}
            aria-label="Skip along the route"
            disabled={sim.detouring}
            onChange={(event) => seekSimulator(Number(event.target.value) / 1000)}
          />
          <div className="sim-row">
            <button type="button" className="btn-primary small" onClick={() => { tap(); playSimulator(!sim.playing); }}>
              {sim.playing ? 'Pause' : 'Drive'}
            </button>
            <div className="segmented sim-speeds" role="radiogroup" aria-label="Simulation speed">
              {SPEEDS.map((speed) => (
                <button key={speed} type="button" role="radio" aria-checked={sim.speed === speed} onClick={() => { tap(); setSimulatorSpeed(speed); }}>
                  {speed}×
                </button>
              ))}
            </div>
          </div>
          <div className="sim-row">
            <button type="button" className="btn-outline small" disabled={sim.detouring} onClick={() => { tap(); wrongTurn(); }}>
              Wrong turn
            </button>
            <button type="button" className="btn-outline small" onClick={() => { tap(); placeTestClosure(!sim.closure); }}>
              {sim.closure ? 'Clear closure' : 'Test closure'}
            </button>
          </div>
        </>
      )}
      {sim.on ? <p className="sim-note">Simulated drive: not your real position.</p> : null}
    </section>
  );
}
