import { useEffect, useId, useRef, useState } from 'react';
import { ApiRequestError, type Place as FoundPlace } from '../api';
import { farWords, instantPlaces, matchScore, placeKind, placesCredit, rankPlaces, SEARCH_DEBOUNCE_MS, searchPlaces } from '../places';
import { Icon, PlaceIcon } from '../components';
import { startLocation, useLocation } from '../location';
import { tap } from '../native';

export interface Spot {
  name: string;
  location: { lng: number; lat: number };
  /** Transport for NSW's stop id when the traveller picked a station or stop. */
  stopId?: string | null;
  /** Google's place id, so the trip can say whether the place is open. */
  googleId?: string | null;
}
export const HERE = 'My location';

interface Suggestion {
  key: string;
  name: string;
  /** "NSW 2762", "Galston NSW 2159": shown after the name, the way other apps write a place. */
  address?: string;
  detail: string;
  location: { lng: number; lat: number } | null;
  here?: boolean;
  /** Transport for NSW's stop id for a station or stop. */
  stopId?: string | null;
  /** The place itself, for its icon: a train, bus, ferry and so on for a stop. */
  place?: { kind: string | null; modes?: string[] | null; name?: string; googleId?: string };
}

/**
 * A place field that searches as you type: "Sch" offers Schofields (NSW
 * 2762, from the server's own suburb table, at once) and the stations,
 * streets and places starting with it, from Transport for NSW's place search
 * and OpenStreetMap on the MoveAU server, nearest first. What is typed is
 * not stored or logged.
 */
export function PlaceField({ label, value, onPick, onHere, onClear, here = true }: { label: string; value: Spot | null; onPick: (spot: Spot) => void; onHere: () => void; /** Removes the chosen place; the × in the field calls it. */ onClear?: () => void; /** Whether "My location" is offered: only where a trip starts, never where it ends. */ here?: boolean }) {
  const [text, setText] = useState(value?.name ?? '');
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<FoundPlace[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const { fix } = useLocation();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const clearRef = useRef(onClear);
  clearRef.current = onClear;

  // Shows the chosen place again when the field is not being edited (also after Swap).
  useEffect(() => {
    if (!open) setText(value?.name ?? '');
  }, [value?.name, open]);
  // Safari's own clear button in a search field fires "search", not a change React sees: the suggestions must go too.
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    const onSearch = () => {
      setText(field.value);
      if (!field.value) clearRef.current?.();
    };
    field.addEventListener('search', onSearch);
    return () => field.removeEventListener('search', onSearch);
  }, []);

  const query = text.trim();
  const typing = open && query.length > 0 && query !== (value?.name ?? '');
  useEffect(() => {
    setActive(0);
    if (!typing || query.length < 2) {
      setFound(null);
      setNote(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    // Suburbs the app carries show at once; the server's stations, streets and places follow.
    // Until the server answers, only earlier results that still fit what is typed stay: "Ko" found Kogarah, "Koala" must not.
    const instant = instantPlaces(query, fix);
    setFound((current) => {
      const kept = (current ?? []).filter((place) => matchScore(place, query) > 0);
      return instant.length ? instant : kept.length ? kept : null;
    });
    setNote(null);
    const timer = setTimeout(() => {
      searchPlaces(query, fix)
        .then((answer) => {
          if (cancelled) return;
          setFound(answer);
          setNote(null);
        })
        .catch((error: Error) => {
          if (cancelled) return;
          if (instant.length) return;
          setFound([]);
          setNote(error instanceof ApiRequestError && error.status === 0 ? 'Connecting to MoveAU… keep typing or try again in a moment.' : "Place search isn't answering just now. Try again in a moment.");
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // The position ranks results: the search runs again once the phone first says where it is, not on every fix after.
  }, [query, typing, fix !== null]);

  const lower = query.toLowerCase();
  // Every suburb, station, street and place comes from the server (suburbs answer at once, with their postcode); nothing is made up locally.
  const local: Suggestion[] = [];
  // This tab plans everything but driving, so stations and wharves come first, then bus and light rail stops, then other places, and a suburb last.
  const remote: Suggestion[] = (typing ? rankPlaces(found ?? [], query, fix, 'transit') : []).map((place) => ({ key: `found:${place.name}|${place.location.lng},${place.location.lat}`, name: place.name, address: place.address, detail: [placeKind(place), farWords(place, fix)].filter(Boolean).join(' · '), location: place.location, stopId: place.stopId ?? null, place }));
  const hereItem: Suggestion[] = here && (!typing || 'my location'.startsWith(lower)) ? [{ key: 'here', name: HERE, detail: fix ? 'Where you are now' : 'Uses your phone’s location', location: null, here: true }] : [];
  const suggestions = [...hereItem, ...local, ...remote].slice(0, 12);

  // Blur closes the list a moment later, by which time a pick may have changed the value: read the latest one.
  const shown = useRef(value);
  shown.current = value;
  const close = () => {
    setOpen(false);
    setText(shown.current?.name ?? '');
  };
  // The × empties the field and forgets the chosen place, and leaves the field ready to type a new one.
  const clear = () => {
    tap();
    shown.current = null;
    setText('');
    setFound(null);
    setNote(null);
    onClear?.();
    setOpen(true);
    input.current?.focus();
  };
  const pick = (item: Suggestion) => {
    tap();
    setOpen(false);
    input.current?.blur();
    if (item.here || !item.location) onHere();
    else {
      setText(item.name);
      const googleId = (item.place as { googleId?: string } | undefined)?.googleId;
      onPick({ name: item.name, location: item.location, ...(item.stopId ? { stopId: item.stopId } : {}), ...(googleId ? { googleId } : {}) });
    }
  };

  return (
    <div className="trip-field place-field">
      <label className="trip-field-label" htmlFor={`${listId}-input`}>{label}</label>
      <div className="place-input">
      <input
        ref={input}
        id={`${listId}-input`}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={open && suggestions.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && suggestions[active] ? `${listId}-${active}` : undefined}
        placeholder="Place or address"
        value={text}
        onFocus={(event) => {
          setOpen(true);
          event.currentTarget.select();
          // The phone's position ranks the nearest places first.
          void startLocation();
        }}
        onBlur={() => setTimeout(close, 150)}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActive((index) => Math.min(index + 1, suggestions.length - 1));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((index) => Math.max(index - 1, 0));
          } else if (event.key === 'Enter' && open && suggestions[active]) {
            event.preventDefault();
            pick(suggestions[active]!);
          } else if (event.key === 'Escape') {
            close();
            input.current?.blur();
          }
        }}
      />
      {text ? (
        <button type="button" className="place-clear" aria-label={`Clear ${label}`} onMouseDown={(event) => event.preventDefault()} onClick={clear}>
          <Icon name="close" />
        </button>
      ) : null}
      </div>
      {open && (suggestions.length > 0 || typing) ? (
        <div className="place-suggest" id={listId} role="listbox" aria-label={`${label} suggestions`} onMouseDown={(event) => event.preventDefault()}>
          {suggestions.map((item, index) => (
            <button
              key={item.key}
              id={`${listId}-${index}`}
              type="button"
              role="option"
              aria-selected={index === active}
              className={`dir-result${index === active ? ' active' : ''}`}
              onClick={() => pick(item)}
            >
              {item.place ? <PlaceIcon place={item.place} /> : (
                <span className={`cell-icon${item.here ? ' accent' : ''}`}>
                  <Icon name={item.here ? 'locate' : 'pin'} />
                </span>
              )}
              <span>
                <span className="place-line"><strong>{item.name}</strong>{item.address ? `, ${item.address}` : ''}</span>
                <span className="faint">{item.detail}</span>
              </span>
            </button>
          ))}
          {typing && query.length < 2 ? <p className="faint dir-note">Keep typing for every suburb, station, street and place.</p> : null}
          {typing && searching ? <p className="faint dir-note">{found?.length ? 'Looking for stations, streets and places near you…' : 'Searching…'}</p> : null}
          {typing && found && !found.length && !note && !local.length ? <p className="faint dir-note">No places found. Try a suburb, station, street address or the name of a place.</p> : null}
          {note ? <p className="faint dir-note">{note}</p> : null}
          {typing && found?.some((place) => place.source === 'google') ? <p className="faint dir-note">{placesCredit(found)}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
