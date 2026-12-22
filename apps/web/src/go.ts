/**
 * What a spoken "where to" means: the place, and how, when the words say.
 * "Take me to Burwood station by train" → { query: 'Burwood station', travel: 'transit' }.
 */
export interface SpokenTrip {
  query: string;
  travel: 'drive' | 'transit' | null;
}

const RIDES = '(?:train|metro|bus|ferry|light rail|tram|public transport)';
/** How to go, said as a phrase of its own. Never one word alone, which may be part of a name: Aerodrome Drive, the Metro Hotel. */
const HOW = `(?:(?:by|via|using)\\s+(?:${RIDES}|car)|on\\s+(?:the\\s+)?${RIDES}|in\\s+(?:the|my)\\s+car)`;
const HERE = '(?:from\\s+(?:here|my location))';

/** What comes before the place: "please take me by train to", "I want to drive to", "how do I get to". */
const LEAD = new RegExp(
  '^(?:(?:hey|ok|okay)\\s+moveau[,\\s]*|hey\\s+)?(?:please\\s+)?(?:(?:can|could)\\s+you\\s+)?(?:please\\s+)?' +
    "(?:(?:i\\s+(?:want|need|would like)|i'd like)\\s+to\\s+|let'?s\\s+|how\\s+do\\s+i\\s+)?" +
    '(?:' +
    "(?:i'm\\s+)?(?:going|travelling|traveling|heading|driving)" +
    '|(?:take|get|drive|navigate|direct|guide)(?:\\s+(?:me|us))?|go|travel|head|directions|route' +
    `|(?:take|catch|get|catching)\\s+(?:a|the|my)\\s+(?:${RIDES}|car)|${RIDES}` +
    `)(?:\\s+(?:${HOW}|${HERE}))*\\s+to\\s+`,
  'i',
);
/** What comes after it: "by train", "please", "now". */
const TAIL = new RegExp(`[\\s,]+(?:please|now|driving|${HOW}|${HERE})$`, 'i');

export function spokenTrip(heard: string): SpokenTrip {
  let query = heard.trim().replace(/[.?!]+$/, '');
  let how = '';
  const lead = LEAD.exec(query);
  if (lead) {
    how = lead[0];
    query = query.slice(lead[0].length);
  } else query = query.replace(/^(?:please\s+)?to\s+/i, '');
  for (let tail = TAIL.exec(query); tail; tail = TAIL.exec(query)) {
    how += ` ${tail[0]}`;
    query = query.slice(0, tail.index);
  }
  // Public transport first: "drive me to the station by train" is a train trip. The words of the place itself never count.
  const travel = new RegExp(`\\b${RIDES}\\b`, 'i').test(how) ? 'transit' : /\b(?:drive|driving|car)\b/i.test(how) ? 'drive' : null;
  return { query: query.replace(/\s+/g, ' ').trim(), travel };
}
