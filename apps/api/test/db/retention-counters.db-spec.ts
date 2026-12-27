import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { engagementRetentionCountersProvider } from '../../src/modules/engagement/infrastructure/engagement-retention-counters';
import { identityRetentionCountersProvider } from '../../src/modules/identity/infrastructure/identity-retention-counters';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import {
  RetentionCounters,
  type RetentionRule,
  type RetentionValues,
} from '../../src/platform/retention/retention-periods';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// What a shorter retention period deletes on its first day (ADR-0076), counted in PostgreSQL on both
// Market fixtures. The days are long ago, so no other test's rows are among them; the reports of a
// diet label are counted in catalog-diet-reports.db-spec.ts.

const AT = Temporal.Instant.from('2003-07-01T00:00:00Z');

describe.each(TEST_MARKETS)('what a shorter period deletes in market %s (database)', (code) => {
  const market = marketOf(code);
  const ids = new UuidV7IdGenerator(new FixedClock(AT));
  const ago = (days: number, hours = 1) =>
    new Date(AT.subtract({ hours: 24 * days + hours }).epochMilliseconds);
  let db: Persistence;
  let sql: Client;
  let counters: RetentionCounters;

  beforeAll(async () => {
    db = createPersistence();
    counters = new RetentionCounters();
    for (const provider of [
      engagementRetentionCountersProvider,
      identityRetentionCountersProvider,
    ]) {
      provider.useFactory(db.service, db.unitOfWork, counters);
    }
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await db.close();
  });

  const count = <R extends RetentionRule>(
    rule: R,
    before: RetentionValues[R] | null,
    after: RetentionValues[R],
    limit = 100,
  ) =>
    counters.get(rule)!(
      testCallContext(market, 'system', 'retention-count'),
      { before, after, at: AT },
      limit,
    );

  it('counts sign-in records between the new cutoff and the old one', async () => {
    for (const days of [20, 40, 60, 100]) {
      await sql.query(
        `INSERT INTO identity.sign_in_records (id, market_id, tenant_id, population, account_id, outcome,
           occurred_at, origin, session_id, correlation_id)
         VALUES ($1, $2, 'default', 'customer', NULL, 'credentials.invalid', $3, '192.0.2.1', NULL,
           'retention-count')`,
        [ids.next(), code, ago(days)],
      );
    }
    expect(await count('sign-in-records', { days: 90 }, { days: 30 })).toBe(2);
    expect(await count('sign-in-records', null, { days: 30 })).toBe(3);
    expect(await count('sign-in-records', null, { days: 30 }, 2)).toBe(2);
    expect(await count('sign-in-records', { days: 90 }, { days: 70 })).toBe(0);
  });

  it('counts only the accounts nobody verified', async () => {
    for (const [days, verified] of [
      [3, false],
      [5, false],
      [5, true],
      [9, false],
    ] as const) {
      const at = ago(days);
      const id = ids.next();
      await sql.query(
        `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
           email_normalized, display_name, status, email_verified_at, signed_up_at, version, created_at)
         VALUES ($1, $2, 'default', 'customer', $3, $3, 'Test', 'active', $4, $5, 1, $5)`,
        [id, code, `${id}@example.test`, verified ? at : null, at],
      );
    }
    expect(await count('unverified-accounts', { days: 7 }, { days: 4 })).toBe(1);
    expect(await count('unverified-accounts', null, { days: 2 })).toBe(3);
  });

  it('counts behaviour by the months of buyers and the days of guests', async () => {
    const add = (subject: 'account_id' | 'guest_hash', value: string, days: number) =>
      sql.query(
        `INSERT INTO engagement.behaviour_events (id, market_id, tenant_id, ${subject}, kind,
           product_id, occurred_at)
         VALUES ($1, $2, 'default', $3, 'product-viewed', $4, $5)`,
        [ids.next(), code, value, ids.next(), ago(days)],
      );
    for (const days of [100, 200, 400]) await add('account_id', ids.next(), days);
    for (const days of [5, 15, 25, 40])
      await add('guest_hash', ids.next().replaceAll('-', '').repeat(2), days);
    const now = { accountMonths: 12, guestDays: 30 };
    expect(await count('behaviour', now, { accountMonths: 6, guestDays: 10 })).toBe(3);
    // One part shorter, the other longer: the longer one deletes nothing.
    expect(await count('behaviour', now, { accountMonths: 24, guestDays: 20 })).toBe(1);
    expect(await count('behaviour', null, now)).toBe(2);
  });
});
