// Refuses to go on unless the API of the pictures writes to a database that carries the operational
// test marker, so that no other stack on this machine gets sample orders. It asks both: the
// database itself for its marker, and the database again for the sign-in the API has just stored.
import { connect } from '../../../scripts/ops-data/db.mjs';
import { assertDatabaseMarker, assertLocalDevelopment } from '../../../scripts/ops-data/guard.mjs';

/**
 * `signIn` signs the admin with this `email` in through the API and returns the session. It is the
 * only thing the API does before the check is over.
 */
export async function signInOnMarkedDatabase({ url, email, signIn, open = connect }) {
  assertLocalDevelopment({ urls: { MIGRATION_DATABASE_URL: url } });
  const db = await open(url);
  try {
    await assertDatabaseMarker(db);
    const { rows } = await db.query('SELECT clock_timestamp() AS at');
    const session = await signIn();
    const stored = await db.query(
      `SELECT 1 FROM identity.sessions s JOIN identity.accounts a ON a.id = s.account_id
        WHERE a.population = 'admin' AND a.email_normalized = $1 AND s.created_at >= $2 LIMIT 1`,
      [email.toLowerCase(), rows[0].at],
    );
    if (stored.rowCount === 0) throw new Error('The API uses another database: nothing was made');
    return session;
  } finally {
    await db.end();
  }
}
