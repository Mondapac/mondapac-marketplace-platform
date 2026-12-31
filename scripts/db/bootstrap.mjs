#!/usr/bin/env node
// `pnpm db:bootstrap`: runs scripts/db/bootstrap-dev.sql on this machine's database, when the role model
// changes or before the migrations of a pull (docs/design/data/platform.md 10.7). Safe to run again.
//
// It goes through the Compose container as the superuser, or with OPS_SUPERUSER_DATABASE_URL (a superuser
// on this machine) where there is no docker command. The file is sent, not named: the copy mounted in a
// running container can be the one from before the last `git pull`.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { connect } from '../ops-data/db.mjs';
import { ROOT, assertLocalDevelopment, loadDotEnv } from '../ops-data/guard.mjs';

// Without the notices about memberships that a second run finds in place.
const script =
  'SET client_min_messages = warning;\n' +
  readFileSync(new URL('./bootstrap-dev.sql', import.meta.url), 'utf8');

loadDotEnv();
const superuserUrl = process.env.OPS_SUPERUSER_DATABASE_URL;
if (superuserUrl) {
  assertLocalDevelopment({ urls: { OPS_SUPERUSER_DATABASE_URL: superuserUrl } });
  const db = await connect(superuserUrl);
  try {
    // The psql commands (\set) have no meaning here: one failing statement stops a query anyway.
    await db.query(script.replace(/^\\.*$/gm, ''));
  } catch (error) {
    console.error(`The roles were not updated: ${error.message}. ${error.hint ?? ''}`);
    process.exit(1);
  } finally {
    await db.end();
  }
} else {
  const run = spawnSync(
    'docker',
    ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', 'mondapac', '-q'],
    { cwd: ROOT, input: script, stdio: ['pipe', 'inherit', 'inherit'] },
  );
  if (run.status !== 0) {
    console.error(
      'The roles were not updated. Is the database running (docker compose up -d)? On a native ' +
        'PostgreSQL, set OPS_SUPERUSER_DATABASE_URL (a superuser on this machine) and run this again.',
    );
    process.exit(1);
  }
}
console.log('The database roles are up to date.');
