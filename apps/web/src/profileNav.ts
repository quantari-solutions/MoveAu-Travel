/** Opening a Profile category from elsewhere (a Dashboard suggestion, Ask MoveAU): the Profile tab reads it once when it opens. */
export type ProfileCategory =
  | 'personal'
  | 'vehicles'
  | 'transport'
  | 'routine'
  | 'preferences'
  | 'history'
  | 'budget'
  | 'places'
  | 'food'
  | 'safety'
  | 'notifications'
  | 'privacy';

let pending: ProfileCategory | null = null;

export function requestProfile(category: ProfileCategory): void {
  pending = category;
}

/** The category asked for, once; null after it has been read. */
export function takeProfileRequest(): ProfileCategory | null {
  const asked = pending;
  pending = null;
  return asked;
}
