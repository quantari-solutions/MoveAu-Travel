import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { envelope, type AppContext } from '../http';

/**
 * Problem reports from the app ("Send report", and automatic reports of errors
 * the app hits). Every report is written to the server log as one line with
 * "event": "app-report". With GITHUB_REPORTS_TOKEN set, it also becomes a
 * GitHub issue in GITHUB_REPORTS_REPO, labelled "app-report", where the
 * developer reads it. Reports carry no location; a note is whatever the
 * person typed, and the app tells them it may be public.
 */

const text = (maxLength: number) => ({ type: 'string', maxLength }) as const;

export interface AppReport {
  kind: 'manual' | 'automatic';
  appVersion: string;
  platform: string;
  os?: string;
  screen?: string;
  summary: string;
  note?: string;
  errors?: Array<{ message: string; where?: string; count?: number; at?: string }>;
  requests?: Array<{ path: string; status?: number; ms?: number; at?: string; error?: string }>;
  checks?: Record<string, string | number | boolean | null>;
}

const reportSchema = {
  type: 'object',
  required: ['kind', 'appVersion', 'platform', 'summary'],
  additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: ['manual', 'automatic'] },
    appVersion: text(40),
    platform: text(40),
    os: text(80),
    screen: text(40),
    summary: { type: 'string', minLength: 1, maxLength: 200 },
    note: text(2000),
    errors: {
      type: 'array',
      maxItems: 30,
      items: {
        type: 'object',
        required: ['message'],
        additionalProperties: false,
        properties: { message: text(500), where: text(200), count: { type: 'integer', minimum: 1, maximum: 1_000_000 }, at: text(40) },
      },
    },
    requests: {
      type: 'array',
      maxItems: 30,
      items: {
        type: 'object',
        required: ['path'],
        additionalProperties: false,
        properties: { path: text(200), status: { type: 'integer', minimum: 0, maximum: 999 }, ms: { type: 'integer', minimum: 0, maximum: 600_000 }, at: text(40), error: text(300) },
      },
    },
    checks: { type: 'object', maxProperties: 40, additionalProperties: { anyOf: [{ type: 'string', maxLength: 200 }, { type: 'number' }, { type: 'boolean' }, { type: 'null' }] } },
  },
} as const;

/** Paths only: a query string can carry coordinates. Long digit runs that look like coordinates are masked too. */
export function scrub(value: string): string {
  return value.split('?')[0]!.replace(/-?\d{1,3}\.\d{3,}/g, '…');
}

/** Markdown body for the GitHub issue. Everything is escaped so a report cannot format or link its way out. */
export function issueBody(report: AppReport, receivedAt: string): string {
  const cell = (value: unknown) => String(value ?? '').replace(/[|\r\n]+/g, ' ').replace(/[<>`]/g, '').slice(0, 300);
  const lines = [
    `| | |`,
    `| --- | --- |`,
    `| Kind | ${report.kind === 'manual' ? 'Sent by the person using the app' : 'Sent automatically after an error'} |`,
    `| App | ${cell(report.appVersion)} on ${cell(report.platform)}${report.os ? ` (${cell(report.os)})` : ''} |`,
    `| Screen | ${cell(report.screen ?? 'unknown')} |`,
    `| Received | ${receivedAt} |`,
  ];
  if (report.note) lines.push('', '**Note from the person**', '', ...report.note.split(/\r?\n/).map((line) => `> ${line.replace(/[<>`]/g, '')}`));
  if (report.checks && Object.keys(report.checks).length) {
    lines.push('', '**Checks**', '', '| Check | Result |', '| --- | --- |', ...Object.entries(report.checks).map(([key, value]) => `| ${cell(key)} | ${cell(value)} |`));
  }
  if (report.errors?.length) {
    lines.push('', '**Errors**', '', ...report.errors.map((error) => `- ${cell(error.at ?? '')} ${cell(error.message)}${error.where ? ` (in ${cell(error.where)})` : ''}${error.count && error.count > 1 ? ` ×${error.count}` : ''}`));
  }
  if (report.requests?.length) {
    lines.push('', '**Recent server requests**', '', '| When | Path | Status | Time | Problem |', '| --- | --- | --- | --- | --- |');
    lines.push(...report.requests.map((request) => `| ${cell(request.at)} | ${cell(scrub(request.path))} | ${cell(request.status ?? 'no answer')} | ${request.ms === undefined ? '' : `${request.ms} ms`} | ${cell(request.error)} |`));
  }
  lines.push('', '_Sent from the MoveAU app. It contains no location, and personal details only if typed in the note._');
  return lines.join('\n');
}

export interface ReportDeps {
  fetch: typeof fetch;
}

export function reportRoutes(app: FastifyInstance, context: AppContext, deps: ReportDeps): void {
  // An automatic report of the same problem in the same version becomes one issue a day, and at most 20 automatic issues a day in all.
  const seen = new Map<string, number>();
  let automaticToday = { day: '', count: 0 };

  async function fileIssue(report: AppReport, receivedAt: string): Promise<{ number: number; url: string } | { problem: string }> {
    const token = context.config.GITHUB_REPORTS_TOKEN;
    if (!token) return { problem: 'GitHub reporting is not set up on the server (no GITHUB_REPORTS_TOKEN).' };
    const title = `${report.kind === 'manual' ? 'App report' : 'App error'}: ${report.summary.replace(/\s+/g, ' ').slice(0, 110)}`;
    const send = (labels: string[] | null) =>
      deps.fetch(`https://api.github.com/repos/${context.config.GITHUB_REPORTS_REPO}/issues`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'MoveAU-server', 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, body: issueBody(report, receivedAt), ...(labels ? { labels } : {}) }),
        signal: AbortSignal.timeout(15_000),
      });
    try {
      let response = await send(['app-report', report.kind === 'manual' ? 'from-app-user' : 'automatic']);
      // A token that may not create labels gets 403 or 422 when they are missing: send it again without labels.
      if (response.status === 422 || response.status === 403) response = await send(null);
      if (response.status !== 201) return { problem: `GitHub refused the issue (HTTP ${response.status}).` };
      const issue = (await response.json()) as { number: number; html_url: string };
      return { number: issue.number, url: issue.html_url };
    } catch (error) {
      return { problem: `GitHub did not answer (${(error as Error).name}).` };
    }
  }

  app.post<{ Body: AppReport }>(
    '/reports',
    {
      bodyLimit: 64 * 1024,
      config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
      schema: { tags: ['reports'], summary: 'Send a problem report from the app', body: reportSchema },
    },
    async (request) => {
      const report: AppReport = { ...request.body, requests: request.body.requests?.map((item) => ({ ...item, path: scrub(item.path) })) };
      const now = context.now();
      const receivedAt = new Date(now).toISOString();
      let issue: Awaited<ReturnType<typeof fileIssue>> | { skipped: string };
      if (report.kind === 'automatic') {
        const fingerprint = createHash('sha256').update(`${report.appVersion}|${report.errors?.[0]?.message ?? report.summary}`).digest('hex').slice(0, 16);
        const day = receivedAt.slice(0, 10);
        if (automaticToday.day !== day) automaticToday = { day, count: 0 };
        const last = seen.get(fingerprint);
        if (last !== undefined && now - last < 86_400_000) issue = { skipped: 'Already reported in the last 24 hours.' };
        else if (automaticToday.count >= 20) issue = { skipped: 'Daily limit of automatic issues reached.' };
        else {
          seen.set(fingerprint, now);
          automaticToday.count++;
          issue = await fileIssue(report, receivedAt);
        }
      } else {
        issue = await fileIssue(report, receivedAt);
      }
      request.log.info({ event: 'app-report', report, issue });
      return envelope(context, { received: true, receivedAt, issue: 'number' in issue ? issue : null, githubProblem: 'problem' in issue ? issue.problem : null });
    },
  );
}
