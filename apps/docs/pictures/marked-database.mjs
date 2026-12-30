// Refuses to go on unless the API of the pictures writes to a database that carries the operational
// test marker, so that no other stack on this machine gets samples. It asks twice: the database for
// its marker, and then for the sign-in that the API has just stored in it.
import { connect } from '../../../scripts/ops-data/db.mjs';
import { assertDatabaseMarker, assertLocalDevelopment } from '../../../scripts/ops-data/guard.mjs';
import { API, adminSignIn } from '../../../scripts/ops-data/lib.mjs';
import { PASSWORD } from './sample.mjs';

/** The database of `stack.sh` and of `docker compose`. */
const LOCAL = 'postgresql://mondapac_migrator:mondapac_migrator@localhost:5432/mondapac';

/**
 * Signs the sample admin of `state` in through the API, the only thing the API does before the check
 * is over, and returns the session. Call it before the first sample is made, inside the run's lock.
 */
export async function adminOnMarkedDatabase(
  state,
  market,
  {
    url = process.env.MIGRATION_DATABASE_URL || LOCAL,
    open = connect,
    signIn = ({ email, secret }) => adminSignIn(email, PASSWORD, secret, market),
  } = {},
) {
  assertLocalDevelopment({ urls: { API, MIGRATION_DATABASE_URL: url } });
  // With both admins there, the loader's admin step never starts the operator command, which writes to
  // DATABASE_URL and not through the API.
  if (!state.admin?.accepted || !state.reviewer?.accepted)
    throw new Error('Run stack.sh up first: no sample admins yet');
  const db = await open(url);
  try {
    await assertDatabaseMarker(db);
    const { rows } = await db.query('SELECT clock_timestamp() AS at');
    const session = await signIn(state.admin);
    const stored = await db.query(
      `SELECT 1 FROM identity.sessions s JOIN identity.accounts a ON a.id = s.account_id
        WHERE a.population = 'admin' AND a.email_normalized = $1 AND s.created_at >= $2 LIMIT 1`,
      [state.admin.email.toLowerCase(), rows[0].at],
    );
    if (stored.rowCount === 0) throw new Error('The API uses another database: nothing was made');
    return session;
  } finally {
    await db.end();
  }
}
