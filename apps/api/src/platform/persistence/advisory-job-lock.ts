import type { JobLock, JobLockOutcome } from '../scheduler/job-lock';
import type { PrismaRoot } from './prisma-root';

/** Older servers do not know the setting, and a plain SET LOCAL of it would fail there. */
const SWITCH_OFF_TRANSACTION_TIMEOUT = `
SELECT pg_catalog.set_config('transaction_timeout', '0', true)
 WHERE pg_catalog.current_setting('server_version_num')::int >= 170000`;

/**
 * The scheduler's lock (platform persistence design, "P", 7; PA3): a transaction of its own on
 * the base client holds `pg_try_advisory_xact_lock(key)` for the whole run and ends at
 * `maxRunMs` (Prisma's transaction timeout) or with a lost connection. The transaction-scoped
 * form, because the pool gives no session affinity outside a transaction.
 *
 * The holder is idle in its transaction while the job works in units of its own, so it first
 * sets `idle_in_transaction_session_timeout` to 0 for this transaction only (`SET LOCAL`): the
 * login role's 60 s limit (PK1) would otherwise end it (Ali, F2). On PostgreSQL 17 it switches off
 * `transaction_timeout` the same way: a job runs up to 10 minutes and the login's limit is 40 s
 * (10.7). Setting it to 0 also stops the timer that already runs (measured, 11.14). It holds a lock
 * and writes nothing, so the audit log's settle window does not depend on it. Nothing else is
 * changed, and both settings end with the transaction.
 */
export class AdvisoryJobLock implements JobLock {
  constructor(private readonly root: PrismaRoot) {}

  async runExclusive(
    key: bigint,
    maxRunMs: number,
    work: () => Promise<void>,
  ): Promise<JobLockOutcome> {
    return this.root.$transaction(
      async (transaction) => {
        await transaction.$executeRawUnsafe('SET LOCAL idle_in_transaction_session_timeout = 0');
        await transaction.$executeRawUnsafe(SWITCH_OFF_TRANSACTION_TIMEOUT);
        const rows = await transaction.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(${key}) AS locked`;
        if (rows[0]?.locked !== true) return 'skipped';
        await work();
        return 'ran';
      },
      { maxWait: this.root.connectionWaitMs, timeout: maxRunMs },
    );
  }
}
