import type { Client } from 'pg';

/**
 * The specs of `commission_payouts.market_commission_versions` share one database, empty the table of their
 * Market and switch its guards off for a moment. Two spec files at the same time would delete each other's
 * rows, so each holds this lock from its first hook until its connection closes.
 */
export async function holdMarketCommissionTable(connection: Client): Promise<void> {
  await connection.query("SELECT pg_advisory_lock(hashtext('test:market-commission-versions'))");
}
