import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';
import { REPO_ROOT } from './test-database';

const MIGRATIONS = join(REPO_ROOT, 'prisma', 'migrations');

/** The text of one migration: its way up, or its `down.sql`. */
export const migrationSql = (
  folder: string,
  file: 'migration.sql' | 'down.sql' = 'migration.sql',
) => readFileSync(join(MIGRATIONS, folder, file), 'utf8');

/**
 * The statements of a migration file. One query with several statements runs in an implicit
 * transaction, which `CREATE INDEX CONCURRENTLY` refuses; Prisma sends them one by one. Splits at
 * semicolons outside quotes, comments and dollar-quoted bodies.
 */
export function statementsOf(sql: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length && sql[j] !== c) j += 1;
      i = j + 1;
    } else if (c === '$') {
      const tag = /^\$[A-Za-z_0-9]*\$/.exec(sql.slice(i))?.[0];
      if (tag === undefined) i += 1;
      else {
        const end = sql.indexOf(tag, i + tag.length);
        i = end === -1 ? sql.length : end + tag.length;
      }
    } else if (c === ';') {
      out.push(sql.slice(start, i + 1));
      start = i + 1;
      i += 1;
    } else i += 1;
  }
  out.push(sql.slice(start));
  return out.filter((statement) => statement.replace(/--.*$/gm, '').trim() !== '');
}

/** Applies to an empty database every migration before this one, in order, as Prisma would. */
export async function applyMigrationsBefore(owner: Client, migration: string): Promise<void> {
  // The history Prisma keeps: a later migration reads when an earlier one started.
  await owner.query(
    'CREATE TABLE public._prisma_migrations (migration_name TEXT NOT NULL, started_at TIMESTAMPTZ NOT NULL)',
  );
  const folders = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name < migration)
    .map((entry) => entry.name)
    .sort();
  for (const folder of folders) {
    await owner.query(
      'INSERT INTO public._prisma_migrations (migration_name, started_at) VALUES ($1, now())',
      [folder],
    );
    const sql = migrationSql(folder);
    if (/CONCURRENTLY/i.test(sql)) {
      for (const statement of statementsOf(sql)) await owner.query(statement);
    } else await owner.query(sql);
  }
}
