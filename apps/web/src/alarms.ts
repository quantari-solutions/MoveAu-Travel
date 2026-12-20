/**
 * The morning alerts on the phone: a wake-up at the planned time and a
 * "time to leave" when it is. On iPhone and Android they are local
 * notifications, scheduled on the phone itself, so they fire with the app
 * closed. In a browser there is no way to wake a closed tab, so the plan is
 * shown in Profile and nothing is scheduled.
 *
 * Nothing about the routine leaves the phone through this file.
 */
import { api, type TripBriefing } from './api';
import { isNative } from './native';
import { rememberMorning } from './morning';
import { morningPlan, nextArrival, planWords, type MorningPlan } from './routine';
import { opalCardToSend, type Routine, type Settings } from './settings';

const WAKE_ID = 9101;
const LEAVE_ID = 9102;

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

/** Replaces the morning alerts with this plan's, or clears them when there is none. */
export async function scheduleAlerts(plan: MorningPlan | null, now = Date.now()): Promise<'scheduled' | 'cleared' | 'unavailable'> {
  if (!isNative()) return 'unavailable';
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    await LocalNotifications.cancel({ notifications: [{ id: WAKE_ID }, { id: LEAVE_ID }] });
    if (!plan) return 'cleared';
    if (!(await notificationsAllowed())) return 'unavailable';
    const words = planWords(plan);
    const notifications = [
      { id: WAKE_ID, title: 'Wake up', body: words.wake, at: plan.wakeAt },
      { id: LEAVE_ID, title: 'Time to leave', body: words.leave, at: plan.leaveAt },
    ].filter((alert) => alert.at > now + 30_000);
    if (!notifications.length) return 'cleared';
    await LocalNotifications.schedule({
      notifications: notifications.map((alert) => ({
        id: alert.id,
        title: alert.title,
        body: alert.body,
        schedule: { at: new Date(alert.at), allowWhileIdle: true },
        sound: alert.id === WAKE_ID ? 'default' : undefined,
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
    await scheduleAlerts(null, now);
    return null;
  }
  // The plan is remembered either way, so MoveAU can speak it and answer "when do I leave"; the phone's alerts only when asked.
  const planned = await planNextMorning(routine, settings, now);
  rememberMorning(planned?.plan ?? null);
  await scheduleAlerts(routine.alerts ? (planned?.plan ?? null) : null, now);
  return planned?.plan ?? null;
}
