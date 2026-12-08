import { api } from '../api';
import { Card, Pin, ScreenTitle } from '../components';
import { age } from '../format';
import { showOnMap } from '../mapFocus';
import { tap } from '../native';
import type { SavedItem } from '../settings';
import { useApi } from '../settings';

function SavedCarPark({ item, onRemove }: { item: SavedItem; onRemove: () => void }) {
  const facility = useApi(() => api.facility(item.id), [item.id], 30_000);
  const data = facility.data?.data;
  const location = data?.facility.location ?? item.location;
  const open = () => {
    if (!location) return;
    tap();
    showOnMap({ kind: 'parking', id: item.id, location });
  };
  return (
    <div className="row">
      <button type="button" className="row-open" onClick={open} disabled={!location} aria-label={`${item.name}: open on the map for spaces, the estimate on arrival and directions`}>
        {data ? <Pin indicator={data.indicator} compact /> : <span className="pin unknown outline">P …</span>}
        <div className="row-main">
          <div className="row-title">{item.name}</div>
          <div className="faint">
            {facility.error ? 'No longer available from the source.' : data ? `${data.indicator.description.replace(/\.$/, '')} · updated ${age(data.occupancy?.source.observedAt, Date.now())}` : 'Loading…'}
          </div>
          {location ? <div className="row-hint">Tap for details on the map</div> : null}
        </div>
      </button>
      <button type="button" className="btn-outline" onClick={onRemove} aria-label={`Remove ${item.name}`}>Remove</button>
    </div>
  );
}

function SavedStation({ item, onRemove, go }: { item: SavedItem; onRemove: () => void; go: (tab: string) => void }) {
  const open = () => {
    tap();
    if (item.location) showOnMap({ kind: 'fuel', id: item.id, location: item.location });
    else go('map');
  };
  return (
    <div className="row">
      <button type="button" className="row-open" onClick={open} aria-label={`${item.name}: open on the map for prices and directions`}>
        <div className="row-main">
          <div className="row-title">{item.name}</div>
          <div className="row-hint">{item.location ? 'Tap for prices and directions on the map' : 'Saved before places kept their location: tap to open the map, then save it again'}</div>
        </div>
      </button>
      <button type="button" className="btn-outline" onClick={onRemove} aria-label={`Remove ${item.name}`}>Remove</button>
    </div>
  );
}

export function Saved({ saved, toggle, go }: { saved: SavedItem[]; toggle: (item: Omit<SavedItem, 'savedAt'>) => void; go: (tab: string) => void }) {
  const carParks = saved.filter((item) => item.kind === 'car_park');
  const stations = saved.filter((item) => item.kind === 'fuel_station');
  return (
    <div className="page">
      <ScreenTitle title="Saved" sub="Your places, saved on this device only. Nothing is uploaded." />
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
              <SavedStation key={item.id} item={item} onRemove={() => toggle(item)} go={go} />
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
