#!/usr/bin/env node
// Refuses a database that is not the one of the pictures, before anything is written to it: it must
// be on this machine, and carry the operational test marker or (with --new) be empty.
import { connect } from '../../../scripts/ops-data/db.mjs';
import {
  assertDatabaseMarker,
  assertLocalDevelopment,
  readDatabaseMarker,
} from '../../../scripts/ops-data/guard.mjs';

const url = process.env.MIGRATION_DATABASE_URL;
assertLocalDevelopment({ urls: { MIGRATION_DATABASE_URL: url } });
const db = await connect(url);
try {
  const { rows } = await db.query(
    "SELECT count(*)::int AS tables FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')",
  );
  const empty = rows[0].tables === 0 && (await readDatabaseMarker(db)) === null;
  if (!(process.argv.includes('--new') && empty)) await assertDatabaseMarker(db);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
