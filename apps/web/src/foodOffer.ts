import type { FoodPick, Place } from './api';

/**
 * The place to eat offered in a pop-up as soon as a driving route is ready:
 * the best pick on the way that serves a cuisine the traveller likes. The
 * server ranks picks by preference already (the first choice in Profile,
 * then the other liked cuisines in order, then open before unknown, then
 * closest to the road), so this is the first liked pick that is not already
 * a stop. With no liked cuisine on the way, nothing is offered: the list in
 * the route sheet still shows whatever there is.
 */
export function foodToOffer(picks: FoodPick[], stops: Array<Pick<Place, 'name' | 'location'>>): FoodPick | null {
  return picks.find((pick) => pick.liked && !stops.some((stop) => stop.name === pick.place.name && Math.abs(stop.location.lat - pick.place.location.lat) < 0.001 && Math.abs(stop.location.lng - pick.place.location.lng) < 0.001)) ?? null;
}

/** How long the pop-up stays when it is not answered. */
export const FOOD_OFFER_MS = 20_000;

/** A pick as a place to stop at on the way. */
export const placeOfPick = (pick: FoodPick): Place => ({ name: pick.place.name, address: '', location: pick.place.location, kind: 'food' });
