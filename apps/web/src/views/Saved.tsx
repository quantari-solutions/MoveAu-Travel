import { useEffect, useRef, useState } from 'react';
import { api, type Eatery } from '../api';
import { Card, ErrorNote, Icon, Pin, ScreenTitle } from '../components';
import { age } from '../format';
import { useLocation } from '../location';
import { requestDirections, showOnMap } from '../mapFocus';
import { tap } from '../native';
import { ratingLine, ratingWord } from '../places';
import type { SavedItem, Settings } from '../settings';
import { SafetyCard, WeekDashboard } from './Dashboard';
import { readTripLog, thisAndLastWeek } from '../tripLog';
import { MapExtras } from './Extras';
import { useApi } from '../settings';

const EATERY_WORDS: Record<string, string> = { restaurant: 'Restaurant', cafe: 'Cafe', fast_food: 'Fast food', food_court: 'Food court', ice_cream: 'Ice cream', pub: 'Pub', bar: 'Bar' };
/** "indian_restaurant" reads "Indian restaurant"; the OpenStreetMap kinds keep their short words. */
const kindWords = (kind: string) => EATERY_WORDS[kind] ?? kind.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** A favourite restaurant: directions to it from the map, or remove it. */
function SavedRestaurant({ item, onRemove }: { item: SavedItem; onRemove: () => void }) {
  const open = () => {
    if (!item.location) return;
    tap();
    requestDirections({ name: item.name, address: item.address ?? '', location: item.location, kind: 'food' });
  };
  return (
    <div className="row">
      <button type="button" className="row-open" onClick={open} disabled={!item.location} aria-label={`${item.name}: directions`}>
        <span className="cell-icon good"><Icon name="food" /></span>
        <div className="row-main">
          <div className="row-title">{item.name}</div>
          {item.address ? <div className="faint">{item.address}</div> : null}
          <div className="row-hint">Tap for directions</div>
        </div>
      </button>
      <button type="button" className="btn-outline" onClick={onRemove} aria-label={`Remove ${item.name}`}>Remove</button>
    </div>
  );
}

/**
 * Find a restaurant, cafe or other place to eat by name anywhere in Australia and save it. The search goes to the
 * server as typed (and the phone's rough position, so nearby ones come first); the favourites stay on the phone.
 */
function RestaurantFinder({ isSaved, toggle }: { isSaved: (id: string) => boolean; toggle: (item: Omit<SavedItem, 'savedAt'>) => void }) {
  const [typed, setTyped] = useState('');
  const [results, setResults] = useState<Eatery[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const location = useLocation();
  const latest = useRef(0);
  const q = typed.trim();
  useEffect(() => {
    if (q.length < 2) {
      setResults(null);
      setError(null);
      setSearching(false);
      return;
    }
    const run = ++latest.current;
    setSearching(true);
    const timer = setTimeout(() => {
      const near = location.fix ? { lng: location.fix.lng, lat: location.fix.lat } : null;
      api.foodSearch(q, near).then(
        (answer) => {
          if (run !== latest.current) return;
          setResults(answer.data);
          setError(null);
          setSearching(false);
        },
        (failure: Error) => {
          if (run !== latest.current) return;
          setError(failure.message);
          setSearching(false);
        },
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [q]);
  return (
    <div className="list">
      <label className="field">
        Find a restaurant anywhere in Australia
        <div className="search-box">
          <Icon name="search" />
          <input
            type="search"
            inputMode="search"
            autoComplete="off"
            placeholder="Name, for example Riverstone Thai"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            aria-label="Restaurant name"
          />
        </div>
      </label>
      {error ? <ErrorNote message={error} /> : null}
      {q.length >= 2 && results && results.length === 0 && !searching ? <div className="empty">Nothing by that name in OpenStreetMap. Try the name as the sign spells it, or add the suburb.</div> : null}
      {results && results.length ? (
        <ul className="cells inset" aria-label="Restaurants found">
          {results.map((eatery) => {
            const saved = isSaved(eatery.id);
            return (
              <li className="cell" key={eatery.id}>
                <span className="cell-icon"><Icon name="food" /></span>
                <div className="cell-main">
                  <div className="cell-title">{eatery.name}</div>
                  <div className="cell-sub">{[kindWords(eatery.kind), eatery.address].filter(Boolean).join(' · ')}</div>
                  {ratingWord(eatery) ? <div className={`rating-badge ${ratingWord(eatery)!.toLowerCase()}`}>{ratingLine(eatery)}</div> : null}
                </div>
                <button
                  type="button"
                  className={`cell-action${saved ? ' on' : ''}`}
                  aria-pressed={saved}
                  aria-label={saved ? `Remove ${eatery.name} from favourites` : `Save ${eatery.name} as a favourite`}
                  onClick={() => {
                    tap();
                    toggle({ id: eatery.id, kind: 'restaurant', name: eatery.name, address: eatery.address, location: eatery.location });
                  }}
                >
                  <Icon name="saved" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="faint">
        {results?.some((eatery) => eatery.id.startsWith('g:')) ? 'Places to eat: Powered by Google. Ratings are Google\'s. ' : 'Places to eat: © OpenStreetMap contributors. '}
        No ratings or prices. Only the name you type goes to the server; your favourites stay on this phone.
      </p>
    </div>
  );
}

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

export function Saved({ saved, toggle, isSaved, go, settings }: { saved: SavedItem[]; toggle: (item: Omit<SavedItem, 'savedAt'>) => void; isSaved: (id: string) => boolean; go: (tab: string) => void; settings: Settings }) {
  const carParks = saved.filter((item) => item.kind === 'car_park');
  const stations = saved.filter((item) => item.kind === 'fuel_station');
  const restaurants = saved.filter((item) => item.kind === 'restaurant');
  return (
    <div className="page">
      <ScreenTitle title="Dashboard" sub="Your week of travel, what is near you now, and your saved places (all kept on this device only)." />
      <WeekDashboard electric={settings.vehicleKind === 'electric'} />
      <SafetyCard week={thisAndLastWeek(readTripLog()).thisWeek} />
      <MapExtras settings={settings} go={go} />
      <Card title="Favourite restaurants">
        {restaurants.length ? (
          <div className="list" style={{ marginBottom: 14 }}>
            {restaurants.map((item) => (
              <SavedRestaurant key={item.id} item={item} onRemove={() => toggle(item)} />
            ))}
          </div>
        ) : null}
        <RestaurantFinder isSaved={isSaved} toggle={toggle} />
      </Card>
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
          <div className="empty">Turn on Fuel on the Drive map, open a station and save it.</div>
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
