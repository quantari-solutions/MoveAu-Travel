/**
 * What a spoken "where to" means: the place, and how, when the words say.
 * "Take me to Burwood station by train" → { query: 'Burwood station', travel: 'transit' }.
 */
export interface SpokenTrip {
  query: string;
  travel: 'drive' | 'transit' | null;
}

const DRIVE = /\b(?:by car|drive|driving|in the car|take the car)\b/i;
const TRANSIT = /\b(?:by (?:train|metro|bus|ferry|light rail|public transport|tram)|on the (?:train|metro|bus|ferry)|public transport|catch(?:ing)? (?:a|the) (?:train|metro|bus|ferry))\b/i;

export function spokenTrip(heard: string): SpokenTrip {
  const travel = DRIVE.test(heard) ? 'drive' : TRANSIT.test(heard) ? 'transit' : null;
  const query = heard
    .replace(DRIVE, ' ')
    .replace(TRANSIT, ' ')
    .replace(/^\s+/, '')
    .replace(/^\s*(?:hey\s+moveau[,\s]*)?(?:please\s+)?(?:i\s+(?:want|need|would like|'d like)\s+to\s+(?:go|get|travel)\s+to|i'm\s+(?:going|travelling|traveling|heading)\s+to|(?:can you\s+)?(?:take|get)\s+me\s+to|(?:navigate|directions|go|head|travel|drive)\s+to|how do i get to|route to)\s+/i, '')
    .replace(/^\s*to\s+/i, '')
    .replace(/\b(?:please|now|from here|from my location)\b/gi, ' ')
    .replace(/[.?!]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { query, travel };
}
