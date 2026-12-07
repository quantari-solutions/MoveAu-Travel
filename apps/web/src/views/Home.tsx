import { api } from '../api';
import { Card, DemoTag, ErrorNote, Loading, Pin } from '../components';
import { age, distance, duration, greeting, journeyLabel, money } from '../format';
import type { Settings } from '../settings';
import { useApi } from '../settings';

const TALLAWONG = { lng: 150.906, lat: -33.6916 };
const KELLYVILLE = { lng: 150.9541, lat: -33.7066 };

export function Home({ settings, go }: { settings: Settings; go: (tab: string) => void }) {
  const commute = useApi(() => api.demoCommute(), [], 60_000);
  const parkRide = useApi(() => api.parkingNearby(TALLAWONG.lng, TALLAWONG.lat, 12_000, 'park_and_ride'), [], 30_000);
  const fuel = useApi(() => api.cheapest(KELLYVILLE.lng, KELLYVILLE.lat, settings.fuelType, settings.litres, settings.consumption, 15_000), [settings.fuelType, settings.litres, settings.consumption]);
  const alerts = useApi(() => api.alerts(), [], 120_000);
  const incidents = useApi(() => api.incidents(), [], 60_000);
  const now = Date.now();

  const journeys = commute.data?.data.journeys ?? [];
  const pick = (label: string) => journeys.find((journey) => journey.labels.includes(label));
  const highlights = [pick('fastest'), pick('cheapest'), pick('best_park_and_ride')]
    .map((journey, index) => (journey ? { journey, label: ['fastest', 'cheapest', 'best_park_and_ride'][index]! } : null))
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  return (
    <div className="page">
      <section className="card hero grid-bg">
        <p className="section-label">{greeting(now)}</p>
        <h1 className="page-title" style={{ marginTop: 6 }}>
          Rouse Hill <span className="accent">→</span> Martin Place
        </h1>
        <p className="muted" style={{ marginTop: 4 }}>
          Your weekday commute, compared across driving, Park&Ride, Metro, train and bus. <DemoTag />
        </p>
        {commute.error && !commute.data ? (
          <p className="notice" style={{ marginTop: 12 }}>Journey comparison needs the TfNSW Trip Planner (Phase 2). {commute.error}</p>
        ) : !commute.data ? (
          <Loading what="journeys" />
        ) : (
          <div className="kpis" style={{ marginTop: 14 }}>
            {highlights.map(({ journey, label }) => (
              <button key={label} type="button" className="kpi" style={{ textAlign: 'left' }} onClick={() => go('trips')}>
                <div className="kpi-label">{journeyLabel(label)}</div>
                <div className="kpi-value">{duration(journey.totalMinutes)}</div>
                <div className="faint">
                  {journey.title} · {money(journey.cost.totalCents, 'cost unknown')}
                </div>
              </button>
            ))}
          </div>
        )}
        <div className="legs" style={{ marginTop: 14 }}>
          <button type="button" className="btn-primary" onClick={() => go('trips')}>
            Compare all options
          </button>
          <button type="button" className="btn-outline" onClick={() => go('map')}>
            Open live map
          </button>
        </div>
      </section>

      <div className="grid-2">
        <Card title="Park&Ride near Tallawong" action={<button type="button" className="faint" onClick={() => go('map')}>Map →</button>}>
          {parkRide.error && !parkRide.data ? <ErrorNote message={parkRide.error} /> : null}
          {!parkRide.data ? (
            <Loading what="car parks" />
          ) : (
            <div className="list">
              {parkRide.data.data.slice(0, 6).map((item) => (
                <div key={item.facility.id} className="row">
                  <Pin indicator={item.indicator} compact />
                  <div className="row-main">
                    <div className="row-title">{item.facility.name.replace('Park&Ride – ', '')}</div>
                    <div className="faint">
                      {distance(item.distanceMetres)} from Tallawong · updated {age(item.occupancy?.source.observedAt, now)}
                    </div>
                  </div>
                </div>
              ))}
              <p className="faint">Counts are estimates from the source; "~" marks them. Unknown is shown as "P ?", never as empty.</p>
            </div>
          )}
        </Card>

        <Card title={`Cheapest ${settings.fuelType} after the detour`}>
          {fuel.error && !fuel.data ? <ErrorNote message={fuel.error} /> : null}
          {!fuel.data ? (
            <Loading what="fuel prices" />
          ) : fuel.data.data.stations.length === 0 ? (
            <div className="empty">No current {settings.fuelType} prices nearby.</div>
          ) : (
            <div className="list">
              {fuel.data.data.stations.slice(0, 4).map((station, index) => (
                <div key={station.stationId} className="row">
                  <span className={`tag ${index === 0 ? 'good' : 'neutral'}`}>#{index + 1}</span>
                  <div className="row-main">
                    <div className="row-title">{station.name}</div>
                    <div className="faint">
                      {station.centsPerLitre.toFixed(1)} c/L · {station.detourKm} km detour · {settings.litres} L costs {money(station.effectiveCostCents)}
                    </div>
                  </div>
                  <span className={`mono ${station.savingsVersusNearestCents > 0 ? 'accent' : 'faint'}`}>
                    {station.savingsVersusNearestCents > 0 ? `save ${money(station.savingsVersusNearestCents)}` : ''}
                  </span>
                </div>
              ))}
              <p className="faint">Ranked by fill cost plus fuel burnt on the detour ({settings.consumption} L/100 km). Detours are estimated.</p>
            </div>
          )}
        </Card>
      </div>

      <Card title="Disruptions">
        <div className="list">
          {(alerts.data?.data ?? []).map((alert) => (
            <div key={alert.id} className="row">
              <span className={`tag ${alert.severity === 'severe' ? 'bad' : ''}`}>{alert.severity}</span>
              <div className="row-main">
                <div className="row-title">{alert.title}</div>
                {alert.description ? <div className="faint">{alert.description}</div> : null}
              </div>
            </div>
          ))}
          {(incidents.data?.data ?? []).map((incident) => (
            <button key={incident.id} type="button" className="row" onClick={() => go('map')}>
              <span className={`tag ${incident.isClosure ? 'bad' : 'neutral'}`}>{incident.isClosure ? 'closure' : incident.category}</span>
              <div className="row-main">
                <div className="row-title">{incident.title}</div>
                <div className="faint">Updated {age(incident.lastUpdatedAt, now)}</div>
              </div>
            </button>
          ))}
          {alerts.data && incidents.data && alerts.data.data.length + incidents.data.data.length === 0 ? <div className="empty">No reported disruptions.</div> : null}
        </div>
      </Card>
    </div>
  );
}
