import { useSyncExternalStore } from 'react';
import { apiUrl } from './apiBase';
import { appVersion, osName, platform } from './native';

/**
 * What the app needs to tell the developer when something goes wrong: the
 * last server requests (paths only, never query strings, so no location),
 * the errors it hit, and a few checks. "Send report" in Profile sends them
 * with a note; serious errors are sent automatically unless that is switched
 * off. Reports go to the MoveAU server, which logs them and, when it is set up
 * for it, files them as GitHub issues.
 */

export interface RequestRecord {
  path: string;
  status: number;
  ms: number;
  at: string;
  error?: string;
}

export interface ProblemRecord {
  message: string;
  where: string;
  count: number;
  at: string;
}

const MAX = 30;
const requests: RequestRecord[] = [];
const problems = new Map<string, ProblemRecord>();
const checks = new Map<string, () => string | number | boolean | null>();
const listeners = new Set<() => void>();
let version = 0;
let automatic = true;
let automaticSent = 0;
const automaticKeys = new Set<string>();
let pendingAutomatic: ReturnType<typeof setTimeout> | null = null;

const notify = () => {
  version++;
  listeners.forEach((listener) => listener());
};

/** Query strings can carry coordinates, so only the path is kept. */
export const pathOnly = (path: string): string => path.split('?')[0]!;

export function recordRequest(entry: { path: string; status: number; ms: number; error?: string }): void {
  const record: RequestRecord = { path: pathOnly(entry.path), status: entry.status, ms: Math.round(entry.ms), at: new Date().toISOString(), ...(entry.error ? { error: entry.error.slice(0, 300) } : {}) };
  requests.push(record);
  if (requests.length > MAX) requests.shift();
  // A server error (5xx) is a fault worth reporting; "no answer" is usually the phone being offline or the server waking up.
  if (entry.status >= 500 && !record.path.startsWith('/reports')) recordProblem(`server ${record.path}`, `HTTP ${entry.status}: ${record.error ?? ''}`.trim(), { report: true });
  notify();
}

/** Notes a problem. With `report`, it is also sent automatically (once per kind of problem per app session). */
export function recordProblem(where: string, message: string, options: { report?: boolean } = {}): void {
  const text = String(message).replace(/-?\d{1,3}\.\d{4,}/g, '…').slice(0, 500);
  const key = `${where}|${text}`;
  const existing = problems.get(key);
  if (existing) {
    existing.count++;
    existing.at = new Date().toISOString();
  } else {
    if (problems.size >= MAX) problems.delete(problems.keys().next().value!);
    problems.set(key, { message: text, where, count: 1, at: new Date().toISOString() });
  }
  notify();
  if (options.report) scheduleAutomatic(key, where, text);
}

/** Adds a check that every report includes, e.g. whether location is on. */
export function addCheck(name: string, read: () => string | number | boolean | null): void {
  checks.set(name, read);
}

export function setAutomaticReports(on: boolean): void {
  automatic = on;
}

function scheduleAutomatic(key: string, where: string, message: string): void {
  if (!automatic || automaticKeys.has(key) || automaticSent >= 3) return;
  automaticKeys.add(key);
  // Waits a little so related errors go in the same report.
  if (pendingAutomatic) return;
  pendingAutomatic = setTimeout(() => {
    pendingAutomatic = null;
    automaticSent++;
    void sendReport({ kind: 'automatic', summary: `${where}: ${message}`.slice(0, 200) }).catch(() => undefined);
  }, 8_000);
}

function readChecks(): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = { online: navigator.onLine };
  for (const [name, read] of checks) {
    try {
      out[name] = read();
    } catch (error) {
      out[name] = `check failed: ${(error as Error).message}`.slice(0, 200);
    }
  }
  return out;
}

export interface SentReport {
  issue: { number: number; url: string } | null;
  githubProblem: string | null;
}

/** Sends a report to the MoveAU server. Rejects only if the server could not be reached. */
export async function sendReport(input: { kind: 'manual' | 'automatic'; summary: string; note?: string }): Promise<SentReport> {
  const body = {
    kind: input.kind,
    appVersion: (await appVersion()).label,
    platform: platform(),
    os: osName(),
    screen: location.hash.replace(/^#\/?/, '') || 'map',
    summary: input.summary.trim().slice(0, 200) || 'No summary',
    ...(input.note?.trim() ? { note: input.note.trim().slice(0, 2000) } : {}),
    errors: [...problems.values()].slice(-MAX).map((problem) => ({ message: problem.message, where: problem.where.slice(0, 200), count: problem.count, at: problem.at })),
    requests: requests.slice(-MAX).map((request) => ({ path: request.path.slice(0, 200), status: request.status, ms: Math.min(request.ms, 600_000), at: request.at, ...(request.error ? { error: request.error } : {}) })),
    checks: readChecks(),
  };
  // Sent with fetch directly, so a failing report does not record (and report) itself.
  const response = await fetch(apiUrl('/reports'), { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
  const json = (await response.json().catch(() => null)) as { data?: SentReport; error?: { message?: string } } | null;
  if (!response.ok || !json?.data) throw new Error(json?.error?.message ?? ([502, 503, 504].includes(response.status) ? "MoveAU's server isn't answering just now. Try again in a moment." : `The server did not accept the report (HTTP ${response.status}).`));
  return json.data;
}

export interface DiagnosticsSnapshot {
  requests: RequestRecord[];
  problems: ProblemRecord[];
}

let snapshot: DiagnosticsSnapshot = { requests: [], problems: [] };
let snapshotVersion = -1;

function getSnapshot(): DiagnosticsSnapshot {
  if (snapshotVersion !== version) {
    snapshot = { requests: [...requests], problems: [...problems.values()] };
    snapshotVersion = version;
  }
  return snapshot;
}

/** What has been recorded so far, for the Send report screen. */
export function useDiagnostics(): DiagnosticsSnapshot {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getSnapshot);
}

/** Catches errors nothing else handled. Call once at start-up. */
export function startDiagnostics(): void {
  addEventListener('error', (event) => {
    const where = event.filename ? `${pathOnly(event.filename).split('/').pop()}:${event.lineno}` : 'app';
    recordProblem(where, event.message || String(event.error), { report: true });
  });
  addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { message?: string } | string | undefined;
    recordProblem('promise', typeof reason === 'string' ? reason : (reason?.message ?? 'Unhandled rejection'), { report: true });
  });
}
