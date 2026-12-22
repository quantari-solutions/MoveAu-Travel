/**
 * The morning alerts on the phone: a wake-up at the planned time and a
 * "time to leave" when it is. On iPhone and Android they are local
 * notifications, scheduled on the phone itself, so they fire with the app
 * closed. In a browser there is no way to wake a closed tab, so the plan is
 * shown in Profile and nothing is scheduled.
 *
 * A plan is only made while the app is open. So that a traveller who does not
 * open it every day is still woken, the working days after the next one (a
 * week ahead) get alerts too, at the times of the latest plan; those say they
 * were not checked for that day. Each time the app opens, all are set afresh.
 *
 * Nothing about the routine leaves the phone through this file.
 */
import { api, type TripBriefing } from './api';
import { isNative } from './native';
import { rememberMorning } from './morning';
import { arrivalsAhead, morningPlan, nextArrival, planWords, type MorningPlan } from './routine';
import { opalCardToSend, type Routine, type Settings } from './settings';

const WAKE_ID = 9101;
const LEAVE_ID = 9102;
/** The later days' alerts take a pair of ids each from here: the first later day 9110 and 9111, the next 9112 and 9113… */
const LATER_ID = 9110;
/** A week ahead holds at most this many working days after the next one. */
const LATER_DAYS = 7;
const ALL_IDS = [WAKE_ID, LEAVE_ID, ...Array.from({ length: LATER_DAYS * 2 }, (_, i) => LATER_ID + i)];
const clockOf = (epochMs: number) => new Date(epochMs).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });

export interface MorningAlert {
  id: number;
  title: string;
  body: string;
  at: number;
  wake: boolean;
}

/**
 * The alerts to set: the planned morning's, then a pair for each later working day of the week at the same times before
 * work. The later ones name no train and no warning, which belong to the day planned, and say to check.
 */
export function morningAlerts(plan: MorningPlan, routine: Pick<Routine, 'days' | 'arriveBy'> | null, now: number): MorningAlert[] {
  const words = planWords(plan);
  const alerts: MorningAlert[] = [
    { id: WAKE_ID, title: 'Wake up', body: words.wake, at: plan.wakeAt, wake: true },
    { id: LEAVE_ID, title: 'Time to leave', body: words.leave, at: plan.leaveAt, wake: false },
  ];
  const later = routine ? arrivalsAhead(routine, now).filter((arriveBy) => arriveBy > plan.arriveBy).slice(0, LATER_DAYS) : [];
  later.forEach((arriveBy, index) => {
    const wakeAt = arriveBy - (plan.arriveBy - plan.wakeAt);
    const leaveAt = arriveBy - (plan.arriveBy - plan.leaveAt);
    const check = 'These times are from an earlier day: open MoveAU to check today.';
    alerts.push(
      { id: LATER_ID + index * 2, title: 'Wake up', body: `Good morning. Leave at about ${clockOf(leaveAt)} to be at work by ${clockOf(arriveBy)}. ${check}`, at: wakeAt, wake: true },
      { id: LATER_ID + index * 2 + 1, title: 'Time to leave', body: `Time to leave for work, to be there by ${clockOf(arriveBy)}. ${check}`, at: leaveAt, wake: false },
    );
  });
  return alerts.filter((alert) => alert.at > now + 30_000);
}

/** The plan for the next working morning, from the server's briefing for that trip. Null when the routine is incomplete or no way was found. */
export async function planNextMorning(routine: Routine, settings: Pick<Settings, 'fuelType' | 'litres' | 'consumption' | 'opalCard'>, now = Date.now()): Promise<{ plan: MorningPlan; briefing: TripBriefing } | null> {
  if (!routine.home || !routine.work) return null;
  const arriveBy = nextArrival(routine, now);
  if (!arriveBy) return null;
  const spot = (place: NonNullable<Routine['home']>) => ({ location: place.location, ...(place.stopId ? { stopId: place.stopId } : {}) });
  // The trip is sent as any trip is: two positions and an arrival time. The place names and the days stay here.
  const response = await api.planTrip({
    from: spot(routine.home),
    to: spot(routine.work),
    at: new Date(arriveBy).toISOString(),
    timeKind: 'arrive',
    vehicle: { fuelType: settings.fuelType, litres: settings.litres, consumption: settings.consumption },
    suggestFood: false,
    ...opalCardToSend(settings),
  });
  const plan = morningPlan(routine, response.data, arriveBy);
  return plan ? { plan, briefing: response.data } : null;
}

/** Whether the phone lets MoveAU show notifications; asks the first time. */
export async function notificationsAllowed(): Promise<boolean> {
  if (!isNative()) return false;
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    let status = await LocalNotifications.checkPermissions();
    if (status.display === 'prompt' || status.display === 'prompt-with-rationale') status = await LocalNotifications.requestPermissions();
    return status.display === 'granted';
  } catch {
    return false;
  }
}

/** Replaces every morning alert with this plan's and the later working days', or clears them when there is none. */
export async function scheduleAlerts(plan: MorningPlan | null, routine: Pick<Routine, 'days' | 'arriveBy'> | null, now = Date.now()): Promise<'scheduled' | 'cleared' | 'unavailable'> {
  if (!isNative()) return 'unavailable';
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    await LocalNotifications.cancel({ notifications: ALL_IDS.map((id) => ({ id })) });
    if (!plan) return 'cleared';
    if (!(await notificationsAllowed())) return 'unavailable';
    const notifications = morningAlerts(plan, routine, now);
    if (!notifications.length) return 'cleared';
    await LocalNotifications.schedule({
      notifications: notifications.map((alert) => ({
        id: alert.id,
        title: alert.title,
        body: alert.body,
        schedule: { at: new Date(alert.at), allowWhileIdle: true },
        sound: alert.wake ? 'default' : undefined,
      })),
    });
    return 'scheduled';
  } catch {
    return 'unavailable';
  }
}

/** Plans the next morning and sets the phone's alerts for it; the plan comes back for the screen. */
export async function refreshMorning(settings: Settings, now = Date.now()): Promise<MorningPlan | null> {
  const routine = settings.routine;
  if (!routine || !routine.home || !routine.work) {
    rememberMorning(null);
    await scheduleAlerts(null, null, now);
    return null;
  }
  // The plan is remembered either way, so MoveAU can speak it and answer "when do I leave"; the phone's alerts only when asked.
  const planned = await planNextMorning(routine, settings, now);
  rememberMorning(planned?.plan ?? null);
  await scheduleAlerts(routine.alerts ? (planned?.plan ?? null) : null, routine, now);
  return planned?.plan ?? null;
}
