/**
 * Text made ready to be read aloud. Addresses come from many places
 * (Transport for NSW, OpenStreetMap, Google, TomTom) with road words cut
 * short: "Swordfish St", "Windsor Rd", "Mt Druitt". Voices read those as
 * written ("Swordfish state", "Windsor R D"), so every line is spelt out here
 * before it is spoken, by the phone's voice and by the natural voice alike.
 * What is shown on screen keeps the short form.
 */

/** Road words, written short → said in full. Only spelt out after a name ("Windsor Rd"), never on their own. */
const ROAD_WORDS: Record<string, string> = {
  rd: 'Road',
  ave: 'Avenue',
  av: 'Avenue',
  hwy: 'Highway',
  pde: 'Parade',
  bvd: 'Boulevard',
  blvd: 'Boulevard',
  cres: 'Crescent',
  cr: 'Crescent',
  pl: 'Place',
  ln: 'Lane',
  mwy: 'Motorway',
  fwy: 'Freeway',
  tce: 'Terrace',
  esp: 'Esplanade',
  cct: 'Circuit',
  ct: 'Court',
  gr: 'Grove',
  cl: 'Close',
  pkwy: 'Parkway',
  pky: 'Parkway',
  dr: 'Drive',
  wy: 'Way',
  sq: 'Square',
  gdns: 'Gardens',
  cir: 'Circle',
  hts: 'Heights',
  stn: 'Station',
  rdwy: 'Roadway',
  trk: 'Track',
  bwy: 'Broadway',
  cnr: 'Corner',
};

/** Said in full wherever they stand. */
const ALWAYS: Record<string, string> = {
  nth: 'North',
  sth: 'South',
  qld: 'Queensland',
  vic: 'Victoria',
  tas: 'Tasmania',
};

/** A word that starts with a capital letter or a digit: part of a name or a house number. */
const NAME_WORD = /[A-Z0-9][\w'’.-]*$/;

/** Lower-case words that come before a name ("onto St Marys Road"): after these, "St" is Saint. */
function previousWord(text: string, index: number): string {
  const before = text.slice(0, index).trimEnd();
  const match = /([\w'’.-]+)$/.exec(before);
  return match ? match[1]! : '';
}

export function speakable(text: string): string {
  let out = text;

  // "St": Street after a name ("Swordfish St", "George St North"); Saint before a name at the start or after an
  // ordinary word ("St Marys", "onto St Leonards"). On its own at the end of a name it is always Street.
  out = out.replace(/\bSt\b\.?(?=(\s*)([A-Za-z]?))/g, (match, ...rest) => {
    const offset = rest[rest.length - 2] as number;
    const whole = rest[rest.length - 1] as string;
    const after = whole.slice(offset + match.length);
    const nextIsName = /^\s+[A-Z]/.test(after);
    const prior = previousWord(whole, offset);
    const priorIsName = prior !== '' && NAME_WORD.test(prior) && !/[.,;:!?]$/.test(whole.slice(0, offset).trimEnd());
    if (priorIsName) return 'Street';
    if (nextIsName) return 'Saint';
    return 'Street';
  });

  // Other road words, after a name: "Windsor Rd" → "Windsor Road", "Old Northern Rd." → "Old Northern Road".
  out = out.replace(/\b([A-Za-z]{2,5})\b\.?/g, (match: string, word: string, offset: number, whole: string) => {
    const full = ROAD_WORDS[word.toLowerCase()];
    // Only the short forms as people write them ("Rd", "RD", "rd"), and only straight after a name or house number.
    if (!full || !(word === word.toUpperCase() || word === word[0]!.toUpperCase() + word.slice(1).toLowerCase() || word === word.toLowerCase())) return match;
    const before = whole.slice(0, offset);
    if (!/\s$/.test(before)) return match;
    const prior = previousWord(whole, offset);
    if (!prior || !NAME_WORD.test(prior) || /[.,;:!?]$/.test(before.trimEnd())) return match;
    return full;
  });

  // "Mt Druitt" → "Mount Druitt".
  out = out.replace(/\bMt\b\.?(?=\s+[A-Z])/g, 'Mount');

  for (const [short, full] of Object.entries(ALWAYS)) out = out.replace(new RegExp(`\\b${short}\\b`, 'gi'), full);

  // "NSW 2762": a postcode is said digit by digit.
  out = out.replace(/\b(NSW|Victoria|Queensland|Tasmania|SA|WA|NT|ACT)(\s+)(\d{4})\b/g, (_, state: string, space: string, code: string) => `${state}${space}${code.split('').join(' ')}`);

  // Units from the routing services' own words: "60 km/h", "2.5 km", "300 m".
  out = out.replace(/(\d)\s?km\/h\b/g, '$1 kilometres an hour');
  out = out.replace(/(\d)\s?kms?\b/g, (_, digit: string) => `${digit} kilometres`);
  out = out.replace(/\b1 kilometres\b/g, '1 kilometre');
  out = out.replace(/(\d)\s?m\b(?![\w'’])/g, '$1 metres');

  // "3/12 Swordfish Street": unit 3, number 12.
  out = out.replace(/\b(\d+[A-Za-z]?)\/(\d+[A-Za-z]?)(?=\s+[A-Z])/g, 'unit $1, $2');

  return out;
}
