import { useEffect, useRef } from 'react';
import type { Place, RoutePreference } from './api';
import { alongQuery } from './stops';
import type { Travel } from './ways';

/**
 * Hands-free commands: what a traveller says to the microphone becomes one
 * of these, and the screen that can act on it does. Quick phrases are read
 * here, on the device, with no network; anything else goes to Ask MoveAU.
 */

export type Command =
  | { type: 'navigate'; to: Place; travel?: Travel }
  | { type: 'navigate-to'; query: string; travel?: Travel }
  /** Find something along the route and add it as a stop: "find me an Indian restaurant on the way". */
  | { type: 'along'; query: string }
  /** Add this place as a stop on the trip being driven (a fuel station tapped on the map). */
  | { type: 'stop'; place: Place }
  | { type: 'mode'; travel: Travel }
  | { type: 'preference'; preference: RoutePreference }
  | { type: 'start' }
  | { type: 'end' }
  | { type: 'mute' }
  | { type: 'unmute' }
  | { type: 'repeat' }
  | { type: 'status' }
  | { type: 'switch' }
  | { type: 'keep' }
  | { type: 'food' }
  | { type: 'fuel' }
  | { type: 'routine' };

/** A screen's answer: `true` when it acted; a string to say; or a promise of one, for an answer that needs a search first. */
export type CommandResult = true | string | Promise<string>;
type Handler = (command: Command) => CommandResult | void;

const handlers = new Set<Handler>();
let pending: { command: Command; at: number } | null = null;
const PENDING_MS = 10_000;

/** Sends a command to the open screens. One with no taker waits for the next screen to open (10 s), e.g. Directions after "take me to…". */
export function sendCommand(command: Command): CommandResult | null {
  let answer: CommandResult | null = null;
  for (const handler of handlers) {
    const result = handler(command);
    if (result === true || result instanceof Promise) return result;
    if (typeof result === 'string' && answer === null) answer = result;
  }
  // "Find … on the way" belongs to the trip on screen now; it never waits for a later one.
  if (answer === null && command.type !== 'along') pending = { command, at: Date.now() };
  return answer;
}

/** A screen takes commands while mounted. The handler is always the latest one given. */
export function useCommands(handler: Handler): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const run: Handler = (command) => latest.current(command);
    handlers.add(run);
    if (pending && Date.now() - pending.at < PENDING_MS) {
      const { command } = pending;
      pending = null;
      // After this render, so the screen's state is ready.
      setTimeout(() => run(command), 0);
    }
    return () => {
      handlers.delete(run);
    };
  }, []);
}

const TRAVEL_WORDS: Array<[RegExp, Travel]> = [
  [/\b(public transport|transit|train|trains|metro|bus|buses|ferry|light rail|tram)\b/, 'transit'],
  [/\b(drive|driving|by car|car)\b/, 'drive'],
  [/\b(walk|walking|on foot)\b/, 'walk'],
  [/\b(cycle|cycling|bike|bicycle)\b/, 'cycle'],
];

const travelIn = (text: string): Travel | undefined => TRAVEL_WORDS.find(([pattern]) => pattern.test(text))?.[1];

/**
 * Reads a quick command from what was said, or null when it is a question for
 * Ask MoveAU. Kept short and literal: a phrase that is not clearly one of
 * these is better answered than guessed.
 */
/**
 * A request with more than one place to go, or one that asks for a plan:
 * "to Chatkazz in Harris Park, then from there to Parramatta", "plan my
 * trip…". These are for Ask MoveAU, which plans every leg; a quick command
 * would take the whole sentence as one place name.
 */
export function isItinerary(said: string): boolean {
  const text = said.toLowerCase();
  return /\b(?:and then|then|after that|afterwards|after which|from there|next (?:i|we))\b/.test(text) || /\b(?:plan (?:my|the|a) (?:trip|day|journey|route)|plan (?:it|this)|my itinerary)\b/.test(text);
}

/** Ends guidance: the asking verb first, then what to end. "The next stop on this route" is a question, not a request to stop. */
const END = /^(?:(?:please|hey|ok|okay|moveau|can you|could you|i want to|i'd like to|let'?s)\s+)*(?:(?:end|stop|cancel|finish|exit|quit)\s+(?:(?:giving|the|this|my|our|me|current)\s+)*(?:navigation|navigating|directions|guidance|trip|route|journey|drive)(?:\s+to\s+.+)?|(?:stop|end|cancel)(?:\s+(?:it|this))?)(?:\s+(?:please|now|thanks|thank you|for me))*$/;

const STATUS = /\b(how long|how far|how much longer|eta|when (?:do|will) (?:i|we) (?:get there|arrive)|arrival time|time left)\b/;
const LEAVING = /\bwhen (?:do|should|must) i (?:need to |have to )?(?:leave|wake|get up|be up|head off)\b|\bwhat time (?:do|should) i (?:need to |have to )?(?:leave|wake|get up)\b/;

/** The words such a question is made of when it is about the trip on screen, or the morning routine. Anything else names a place or a different trip. */
const COMMON_WORDS = "please hey ok okay moveau can could you tell me what what's whats is the when how do does will should must i we i'm we're are am it this that there my our us to go going get getting got have need be until till before by at in on for and or of from here now about time long far much more longer left still away arrive arrival arriving";
const ABOUT_TRIP = new Set(`${COMMON_WORDS} eta take trip drive ride route journey way destination end next stop turn remaining minutes hours km kilometres expected estimated current`.split(' '));
const ABOUT_ROUTINE = new Set(`${COMMON_WORDS} leave wake up head off out work office job morning today tomorrow monday tuesday wednesday thursday friday saturday sunday am pm o'clock`.split(' '));
const onlyWords = (text: string, known: Set<string>) => text.split(' ').every((word) => known.has(word) || /^\d[\d:]*(?:am|pm)?$/.test(word));

export function localCommand(said: string): Command | null {
  const text = said.toLowerCase().replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (isItinerary(text)) return null;
  const to = /^(?:(?:please |hey |ok |okay )?(?:can you |could you )?)(?:(?:take|get|bring|drive|navigate|direct|guide) (?:me|us)(?: back)? to|(?:directions|navigate|navigation|route|go|head|travel) to|let'?s go to|i want to go to|i need to get to)\s+(.+)$/.exec(text);
  if (to) {
    const rest = to[1]!.replace(/\s+(?:by|on|via|using)\s+(?:public transport|transit|train|metro|bus|ferry|light rail|tram|car|foot|bike|bicycle)\s*$/, (match) => {
      return match;
    });
    const travel = /\s(?:by|on|via|using)\s+(public transport|transit|train|metro|bus|ferry|light rail|tram|car|foot|bike|bicycle)$/.exec(rest);
    const query = travel ? rest.slice(0, travel.index).trim() : rest.trim();
    const how = travel ? (travel[1] === 'car' ? 'drive' : travel[1] === 'foot' ? 'walk' : travel[1] === 'bike' || travel[1] === 'bicycle' ? 'cycle' : 'transit') : undefined;
    return query ? { type: 'navigate-to', query, ...(how ? { travel: how } : {}) } : null;
  }
  // "Find me an Indian restaurant on the way", "add a stop at Woolworths": before the food and fuel phrases, which would only list what is coming up.
  const wanted = alongQuery(text);
  if (wanted) return { type: 'along', query: wanted };
  // "What's my routine", "when do I need to leave", "when should I wake up": answered from the remembered morning plan.
  if (/\b(?:my routine|what(?:'s| is) (?:my|the) (?:routine|plan for (?:tomorrow|the morning)))\b/.test(text)) return { type: 'routine' };
  // "When do I need to leave to get to the airport by 9" is about another trip: Ask MoveAU plans it.
  if (LEAVING.test(text)) return onlyWords(text.replace(/\bleave (?:home|the house)\b/, 'leave'), ABOUT_ROUTINE) ? { type: 'routine' } : null;
  if (END.test(text)) return { type: 'end' };
  if (/\b(mute|be quiet|stop talking|quiet please|silence)\b/.test(text)) return { type: 'mute' };
  if (/\b(unmute|talk to me|speak to me|voice on|start talking)\b/.test(text)) return { type: 'unmute' };
  if (/\b(repeat|say (?:that |it )?again|what was that|what did you say|next turn|what'?s next)\b/.test(text)) return { type: 'repeat' };
  // "How far is Katoomba" names a place, so it is not about the trip on screen.
  if (STATUS.test(text)) return onlyWords(text, ABOUT_TRIP) ? { type: 'status' } : null;
  if (/\b(?:switch|take|use|yes take|go with) (?:to )?(?:the )?(?:new|faster|better|other|that) (?:route|way)\b|^(?:switch|yes switch)$/.test(text)) return { type: 'switch' };
  if (/\b(?:keep|stay on) (?:this|my|the|the current) (?:route|way)\b|^(?:keep|no keep|keep it)$/.test(text)) return { type: 'keep' };
  if (/\b(fastest|quickest) (?:route|way)\b/.test(text)) return { type: 'preference', preference: 'fastest' };
  if (/\bshortest (?:route|way)\b/.test(text)) return { type: 'preference', preference: 'shortest' };
  if (/\b(?:start|begin) (?:the )?(?:navigation|guidance|directions|trip|route)\b|^(?:start|go|let'?s go|begin)$/.test(text)) return { type: 'start' };
  if (/\b(hungry|something to eat|food|eat|coffee|lunch|dinner|breakfast|snack|restaurant|cafe)\b/.test(text) && !/\b(like|love|hate|don'?t|avoid|vegetarian|vegan|halal|kosher|gluten|prefer|allergic)\b/.test(text)) return { type: 'food' };
  if (/\b(fuel|petrol|diesel|fill up|servo|service station)\b/.test(text) && /\b(cheapest|cheap|nearest|near|find|where|need|low)\b/.test(text)) return { type: 'fuel' };
  const switching = /\b(?:switch to|change to|go by|take|use|show|by|let'?s)\s+(?:the\s+)?(public transport|transit|train|trains|metro|bus|buses|ferry|light rail|tram|driving|drive|car|walking|walk|cycling|cycle|bike|bicycle)(?:\s+(?:instead|please|mode|options?))?$/.exec(text);
  if (switching) {
    const travel = travelIn(switching[1]!);
    if (travel) return { type: 'mode', travel };
  }
  return null;
}
