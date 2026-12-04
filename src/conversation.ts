import { preferences, type Mode, type Preferences } from './model.ts';
import type { RequestedTime } from './time.ts';

export type Action = 'plan' | 'parking' | 'fuel' | 'traffic' | 'delays' | 'vehicle';

export interface Intent {
  from: string;
  to: string;
  focus: string;
  useLocation: boolean;
  action: Action;
  fill: boolean;
  compare: boolean;
  time: RequestedTime | null;
  prefs: Preferences;
  bus: string | null;
  issue: string | null;
}

function placePhrase(input: string): string {
  return input.split(/[,;!?]|\s+(?=(?:i (?:need|want|am|would)|(?:and )?(?:fill|refuel|with (?:the )?cheapest|avoiding|leav(?:e|ing)|depart(?:ing)?|arriv(?:e|ing)|by\s+\d|today\b|tonight\b|tomorrow\b)))/i)[0]
    .replace(/\.$/, '').trim().slice(0, 120);
}

function updatePlaces(intent: Intent, message: string) {
  const pair = /\bfrom\s+(.+?)\s+to\s+(.+)/i.exec(message);
  if (pair) {
    intent.from = placePhrase(pair[1]);
    intent.to = placePhrase(pair[2].replace(/^(Town Hall),\s*Sydney\b/i, '$1'));
    return true;
  }
  const from = /\b(?:start(?:ing)?|leav(?:e|ing)|depart(?:ing)?)\s+from\s+(.+)|^from\s+(.+)/i.exec(message);
  if (from) {
    intent.from = placePhrase(from[1] ?? from[2]);
    return true;
  }
  const destination = /(?:\b(?:drive|travel|go|get|head|train|metro|bus|ferry|coach|light rail)\s+to\s+|(?:^|\b)destination(?:\s+is|:)?\s+|^to\s+)(.+)/i.exec(message);
  if (destination) {
    const candidate = placePhrase(destination[1]);
    if (!/^(?:there|my destination)$/i.test(candidate)) intent.to = candidate;
    return true;
  }
  return false;
}

function clockIn(message: string): RequestedTime | null {
  const twelve = /\b(0?[1-9]|1[0-2])(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)(?=\W|$)/i.exec(message);
  const twentyFour = /\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*[ap]m)/i.exec(message);
  const match = twelve ?? twentyFour;
  if (!match) return null;
  const prefix = message.slice(0, match.index);
  const kind = /\b(?:depart|leave|set off|start)\b[^.;!?]*$/i.test(prefix) ? 'depart' : 'arrive';
  const hour = twelve ? Number(match[1]) % 12 + (match[3].toLowerCase().startsWith('p') ? 12 : 0) : Number(match[1]);
  const date = message.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1]
    ?? message.match(/\btomorrow\b/i)?.[0].toLowerCase()
    ?? (/(?:\btoday\b|\btonight\b)/i.test(message) ? 'today' : null);
  return { kind, date, hour, minute: Number(match[2] ?? 0) };
}

function applyControls(intent: Intent, message: string): boolean {
  const updates: Record<string, unknown> = {};
  if (/\b(?:avoid|no|without) tolls?\b/.test(message)) updates.avoidTolls = true;
  if (/\b(?:allow|use|include) tolls?\b/.test(message) && !/\b(?:don't|do not) use tolls?\b/.test(message)) updates.avoidTolls = false;
  if (/\b(?:don't|do not) use tolls?\b/.test(message)) updates.avoidTolls = true;
  if (/\b(?:step[- ]free|wheelchair|accessible)\b/.test(message)) updates.accessible = true;
  if (/\b(?:allow stairs|stairs are fine)\b/.test(message)) updates.accessible = false;
  if (/\bpark[- ]and[- ]ride\b/.test(message)) updates.parking = 'park and ride';
  if (/\bany parking\b/.test(message)) updates.parking = 'any';
  const fuel = /\b(?:u|p)(91|95|98)\b|\b(e10|e85|diesel|lpg)\b/.exec(message);
  if (fuel) updates.fuelType = fuel[1] ? `U${fuel[1]}` : fuel[2].toUpperCase();
  const litres = /\b(\d+(?:\.\d+)?)\s*(?:litres?|liters?|l)\b(?!\s*\/)/.exec(message);
  if (litres) updates.litres = Number(litres[1]);
  const consumption = /\b(\d+(?:\.\d+)?)\s*l\s*\/\s*100\s*km\b/.exec(message);
  if (consumption) updates.consumption = Number(consumption[1]);
  const detour = /\b(\d+(?:\.\d+)?)\s*(?:minutes?|mins?)\s*(?:of\s+)?detour\b/.exec(message);
  if (detour) updates.maxDetourMinutes = Number(detour[1]);
  const buffer = /\b(\d+)\s*(?:minutes?|mins?)\s*(?:arrival\s+)?buffer\b/.exec(message);
  if (buffer) updates.bufferMinutes = Number(buffer[1]);
  const walking = /\b(\d+)\s*(?:minutes?|mins?)\s*(?:of\s+)?(?:walking|walk)\b/.exec(message);
  if (walking) updates.maxWalkMinutes = Number(walking[1]);
  const range = /\b(\d+(?:\.\d+)?)\s*km\s*(?:of\s+)?(?:range|left)\b/.exec(message);
  if (range) updates.rangeKm = Number(range[1]);
  const budget = /\b(?:budget(?: of)?|under|at most)\s*\$\s*(\d+(?:\.\d{1,2})?)\b/.exec(message);
  if (budget) updates.budgetCents = Math.round(Number(budget[1]) * 100);
  if (/\b(?:cheapest way|lowest cost|sort by cheapest)\b/.test(message)) updates.priority = 'cheapest';
  if (/\b(?:fastest|quickest)\b/.test(message)) updates.priority = 'fastest';
  if (/\b(?:reliable|reliability)\b/.test(message)) updates.priority = 'reliable';
  try {
    intent.prefs = preferences({ ...intent.prefs, ...updates });
    if (litres) intent.fill = true;
  } catch (error) {
    intent.issue = (error as Error).message;
  }
  return Object.keys(updates).length > 0;
}

function selectedMode(message: string): Mode | null {
  const selection = /\b(?:take(?: the)?|use|switch to|by|prefer)\s+(public transport|light rail|train|metro|bus|ferry|coach|car)\b/.exec(message)
    ?? /^(light rail|train|metro|bus|ferry|coach|public transport|car)[.!]?$/.exec(message);
  const mode = selection?.[1];
  if (mode === 'public transport') return 'transit';
  if (mode === 'car' || (!mode && /\b(?:drive|driving)\b/.test(message))) return 'drive';
  return (mode ?? null) as Mode | null;
}

function lookup(message: string): Action | null {
  if (/\bwhere (?:is|are) (?:my|the) bus\b/.test(message)) return 'vehicle';
  if (/\b(?:delays?|delayed|disruptions?|cancelled)\b/.test(message) && /\b(?:trains?|metro|buses|transit|ferry|light rail|services?)\b/.test(message)) return 'delays';
  if (/\b(?:closures?|roads? closed|roadworks|traffic incidents)\b/.test(message)) return 'traffic';
  if (/\b(?:parking (?:near|around|at|availability)|live parking|spaces available)\b/.test(message)) return 'parking';
  if (/\b(?:fuel|petrol|diesel|u9[158]|e10|lpg)\b.*\b(?:nearby|near me|around here|near |around )|\bnearby fuel\b/.test(message)) return 'fuel';
  return null;
}

export function conversation(turns: string[], saved: Preferences): Intent {
  const intent: Intent = {
    from: '', to: '', focus: '', useLocation: false, action: 'plan', time: null, fill: false, compare: false,
    prefs: { ...saved }, bus: null, issue: null,
  };
  for (const input of turns) {
    const message = input.trim().replace(/’/g, "'");
    const lower = message.toLowerCase();
    intent.issue = null;
    const action = lookup(lower);
    const mode = action ? null : selectedMode(lower);
    const placesChanged = action ? false : updatePlaces(intent, message);
    const controlsChanged = applyControls(intent, lower);
    const clock = action ? null : clockIn(message);
    if (clock) intent.time = clock;
    const day = lower.match(/\b(today|tomorrow|20\d{2}-\d{2}-\d{2})\b/)?.[1];
    if (!clock && !action && intent.time && day) intent.time.date = day;
    const alternatives = /\b(?:compare|cheapest way|drive or|driving or|either mode|all modes)\b/.test(lower);
    if (alternatives) intent.compare = true;
    else if (mode) {
      intent.prefs.mode = mode;
      intent.compare = false;
    }
    if (/\b(?:fill up|refuel|cheapest petrol on|stop for petrol)\b/.test(lower)) intent.fill = true;
    if (/\b(?:skip fuel|no fuel stop|no refuelling)\b/.test(lower)) intent.fill = false;
    if (action) {
      intent.action = action;
      intent.useLocation = /\b(?:near me|around here|my location|nearby)\b/i.test(message) && !/\bmy destination\b/i.test(message);
      const focus = /\b(?:near|around|at|in)\s+(.+)/i.exec(message)?.[1];
      intent.focus = focus && !/^(?:my destination|me|here)\b/i.test(focus) ? placePhrase(focus) : '';
      if (action === 'vehicle') intent.bus = /\bbus\s+([a-z]*\d+[a-z0-9]*)\b/i.exec(message)?.[1].toUpperCase() ?? null;
    } else if (mode || alternatives || placesChanged || clock || controlsChanged || /\b(?:replan|refresh|recalculate)\b/.test(lower)) {
      intent.action = 'plan';
    } else if (intent.action === 'vehicle' && /^[a-z]*\d+[a-z0-9]*[.!]?$/i.test(message)) {
      intent.bus = message.replace(/[^a-z0-9]/gi, '').toUpperCase();
    } else if (intent.action !== 'plan' && !intent.focus && message.length <= 120) {
      intent.focus = placePhrase(message);
    } else if (!day && !intent.to && message.length <= 120) {
      intent.to = placePhrase(message);
    } else if (!day && !intent.from && message.length <= 120) {
      intent.from = placePhrase(message);
    }
  }
  return intent;
}
