import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import {
  MIGRATION_DATABASE_URL,
  OPERATOR_DATABASE_URL,
  WORKER_DATABASE_URL,
} from './platform/config/app-config';

const OWN_LOGIN_OF: Readonly<Record<string, string | undefined>> = {
  worker: WORKER_DATABASE_URL,
  operator: OPERATOR_DATABASE_URL,
};
const NEVER_GIVEN: ReadonlySet<string> = new Set([
  MIGRATION_DATABASE_URL,
  WORKER_DATABASE_URL,
  OPERATOR_DATABASE_URL,
]);

/**
 * Loads the repository's `.env` file for local development, if there is one. Variables
 * already set in the environment win, so deployed environments are unaffected.
 *
 * The local `.env` also holds the migration role's URL for `pnpm db:*` and the tests; the
 * application skips it, so it never receives that URL (docs/design/data/platform.md 10.7).
 * The logins of the worker and of the operator commands stand there as `WORKER_DATABASE_URL` and
 * `OPERATOR_DATABASE_URL`: each role gets its own as its `DATABASE_URL`, and no other role gets it.
 */
export function loadEnvFile(
  // apps/api/{src|dist} -> repository root
  file: string = path.resolve(__dirname, '../../../.env'),
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!existsSync(file)) return;
  const values = parseEnv(readFileSync(file, 'utf8'));
  const role = env.APP_ROLE ?? values.APP_ROLE;
  const own = role === undefined ? undefined : OWN_LOGIN_OF[role];
  if (own !== undefined && values[own]) values.DATABASE_URL = values[own];
  for (const [key, value] of Object.entries(values)) {
    if (NEVER_GIVEN.has(key) || key in env) continue;
    env[key] = value;
  }
}
