import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ClientBase } from 'pg';

export interface Migration {
  version: string;
  sql: string;
  checksum: string;
}

/** Arbitrary constant so two deploys cannot migrate at the same time. */
const ADVISORY_LOCK_KEY = 0x6d6f7665; // "move"

export const DEFAULT_MIGRATIONS_DIR = new URL('../../../database/migrations/', import.meta.url).pathname;

export async function loadMigrations(directory = DEFAULT_MIGRATIONS_DIR): Promise<Migration[]> {
  const files = (await readdir(directory)).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
  return Promise.all(
    files.map(async (file) => {
      const sql = await readFile(join(directory, file), 'utf8');
      return { version: file.replace(/\.sql$/, ''), sql, checksum: createHash('sha256').update(sql).digest('hex') };
    }),
  );
}

export interface MigrationReport {
  applied: string[];
  alreadyApplied: string[];
  /** Tables whose row-level security was switched on, and views switched to the caller's rights, by this run. */
  protected: string[];
}

const NAME = '([a-z_][a-z0-9_]*)';

/** The tables and views the migrations create, and the migrations table itself. */
export function createdRelations(migrations: Migration[]): { tables: string[]; views: string[] } {
  const find = (pattern: RegExp) => [...new Set(migrations.flatMap((m) => [...m.sql.matchAll(pattern)].map((match) => match[1]!.toLowerCase())))];
  return {
    tables: ['schema_migrations', ...find(new RegExp(`create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?${NAME}\\s*\\(`, 'gi'))],
    views: find(new RegExp(`create\\s+(?:or\\s+replace\\s+)?view\\s+${NAME}\\b`, 'gi')),
  };
}

/**
 * Switches on row-level security for every MoveAU table, and makes every MoveAU
 * view run with the rights of whoever queries it. MoveAU connects as the owner
 * of its tables, and an owner is not restricted by row-level security, so the
 * server sees everything as before. Any other database role sees nothing.
 *
 * This matters on Supabase: its Data API lets anyone holding the project's
 * public key read and change tables in the public schema whose row-level
 * security is off. With it on and no policies, that key gets no rows.
 */
export async function protectRelations(client: ClientBase, migrations: Migration[]): Promise<string[]> {
  const { tables, views } = createdRelations(migrations);
  const { rows } = await client.query<{ name: string; kind: string; rls: boolean; options: string[] }>(
    `select c.relname as name, c.relkind as kind, c.relrowsecurity as rls, coalesce(c.reloptions, '{}') as options
       from unnest($1::text[]) as wanted(name)
       join pg_class c on c.oid = to_regclass(wanted.name)`,
    [[...tables, ...views]],
  );
  const changed: string[] = [];
  for (const row of rows) {
    const name = `"${row.name.replace(/"/g, '""')}"`;
    if ((row.kind === 'r' || row.kind === 'p') && !row.rls) {
      await client.query(`alter table ${name} enable row level security`);
      changed.push(row.name);
    } else if (row.kind === 'v' && !row.options.some((option) => /^security_invoker=(true|on|1)$/i.test(option))) {
      await client.query(`alter view ${name} set (security_invoker = true)`);
      changed.push(row.name);
    }
  }
  return changed;
}

/**
 * Applies pending migrations in order, each in its own transaction.
 * An applied migration whose file has changed is an error: write a new
 * migration instead of editing an old one.
 */
export async function migrate(client: ClientBase, migrations: Migration[]): Promise<MigrationReport> {
  await client.query('select pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
  try {
    await client.query(`create table if not exists schema_migrations (
      version text primary key,
      checksum text not null,
      applied_at timestamptz not null default now()
    )`);
    const { rows } = await client.query<{ version: string; checksum: string }>('select version, checksum from schema_migrations');
    const applied = new Map(rows.map((row) => [row.version, row.checksum]));
    const report: MigrationReport = { applied: [], alreadyApplied: [], protected: [] };

    for (const migration of migrations) {
      const existing = applied.get(migration.version);
      if (existing !== undefined) {
        if (existing !== migration.checksum) {
          throw new Error(`Migration ${migration.version} was changed after it was applied. Add a new migration instead.`);
        }
        report.alreadyApplied.push(migration.version);
        continue;
      }
      await client.query('begin');
      try {
        await client.query(migration.sql);
        await client.query('insert into schema_migrations (version, checksum) values ($1, $2)', [migration.version, migration.checksum]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw new Error(`Migration ${migration.version} failed: ${(error as Error).message}`);
      }
      report.applied.push(migration.version);
    }
    report.protected = await protectRelations(client, migrations);
    return report;
  } finally {
    await client.query('select pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]);
  }
}
