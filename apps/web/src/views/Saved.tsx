import { api } from '../api';
import { Card, Pin } from '../components';
import { age } from '../format';
import type { SavedItem } from '../settings';
import { useApi } from '../settings';

function SavedCarPark({ item, onRemove }: { item: SavedItem; onRemove: () => void }) {
  const facility = useApi(() => api.facility(item.id), [item.id], 30_000);
  const data = facility.data?.data;
  return (
    <div className="row">
      {data ? <Pin indicator={data.indicator} compact /> : <span className="pin unknown outline">P …</span>}
      <div className="row-main">
        <div className="row-title">{item.name}</div>
        <div className="faint">{facility.error ? 'No longer available from the source.' : data ? `Updated ${age(data.occupancy?.source.observedAt, Date.now())}` : 'Loading…'}</div>
      </div>
      <button type="button" className="btn-outline" onClick={onRemove} aria-label={`Remove ${item.name}`}>Remove</button>
    </div>
  );
}

export function Saved({ saved, toggle, go }: { saved: SavedItem[]; toggle: (item: Omit<SavedItem, 'savedAt'>) => void; go: (tab: string) => void }) {
  const carParks = saved.filter((item) => item.kind === 'car_park');
  const stations = saved.filter((item) => item.kind === 'fuel_station');
  return (
    <div className="page">
      <div>
        <p className="section-label">Saved</p>
        <h1 className="page-title">Your places</h1>
        <p className="muted">Saved on this device only. Nothing is uploaded.</p>
      </div>
      <Card title="Car parks">
        {carParks.length === 0 ? (
          <div className="empty">
            Open a car park on the <button type="button" className="accent" onClick={() => go('map')}>live map</button> and tap Save to watch its spaces here.
          </div>
        ) : (
          <div className="list">
            {carParks.map((item) => (
              <SavedCarPark key={item.id} item={item} onRemove={() => toggle(item)} />
            ))}
          </div>
        )}
      </Card>
      <Card title="Fuel stations">
        {stations.length === 0 ? (
          <div className="empty">Turn on the Fuel layer on the map and save a station.</div>
        ) : (
          <div className="list">
            {stations.map((item) => (
              <div key={item.id} className="row">
                <div className="row-main"><div className="row-title">{item.name}</div></div>
                <button type="button" className="btn-outline" onClick={() => toggle(item)}>Remove</button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
