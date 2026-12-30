import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { reminderWindow } from '../../src/modules/sellers/domain/application-reminder';
import { PrismaApplicationReminderStore } from '../../src/modules/sellers/infrastructure/application-reminder-adapters';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The reminders of unfinished applications on PostgreSQL (seller sign-up journey PR 4.1), as the
// application role, on both Market fixtures: who is a candidate, one count for two runs at once, the
// stop, and the checks and grants of the table. The use cases on top:
// application-reminders.use-cases.spec.ts; the purge: sellers-purge-abandoned.db-spec.ts.

// Files of the year 2003, so no other file of the run database is in the span.
const NOW = Temporal.Instant.from('2003-05-20T00:00:00Z');
const daysAgo = (days: number) => NOW.subtract({ hours: days * 24 });
const CHECK = '23514';
const NO_PRIVILEGE = '42501';

describe.each(TEST_MARKETS)('the reminders of applications in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  const created: string[] = [];
  let db: Persistence;
  let app: Client;
  let owner: Client;
  let store: PrismaApplicationReminderStore;

  beforeAll(async () => {
    db = createPersistence();
    store = new PrismaApplicationReminderStore(db.service);
    app = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await Promise.all([app.connect(), owner.connect()]);
  });
  afterEach(async () => {
    for (const table of ['application_reminders', 'business_file_revisions', 'seller_files']) {
      await owner.query(`DELETE FROM sellers.${table} WHERE seller_id = ANY($1::uuid[])`, [
        created,
      ]);
    }
    created.length = 0;
  });
  afterAll(async () => {
    await Promise.all([app.end(), owner.end()]);
    await db.close();
  });

  const unit = async <T>(work: () => Promise<T>, where: MarketContext = market): Promise<T> => {
    const result = await db.unitOfWork.run<T, never>(where, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  async function file(lastWork: Temporal.Instant, where = market): Promise<Id<'Seller'>> {
    const sellerId = ids.next<'Seller'>();
    created.push(sellerId);
    await app.query(
      `INSERT INTO sellers.seller_files
         (seller_id, market_id, tenant_id, origin, approval_required_at_registration,
          draft_complete, last_changed_at, version, created_at)
       VALUES ($1, $2, $3, 'self', true, false, $4, 1, $4)`,
      [sellerId, where.marketId, where.tenantId, lastWork.toString()],
    );
    return sellerId;
  }
  const submit = (sellerId: string) =>
    owner.query(
      `INSERT INTO sellers.business_file_revisions
         (id, market_id, tenant_id, seller_id, kind, revision_no, status, author_kind, author_account_id,
          content_ciphertext, content_schema_version, content_hash, operating_timezone, service_area_code,
          register_outcome, register_mismatches, created_at, status_changed_at,
          withdraw_cause, withdrawn_by_kind, withdrawn_at)
       VALUES ($1, $2, 'default', $3, 'onboarding', 1, 'withdrawn', 'seller', $4, $5, 1, $6,
               'Australia/Brisbane', 'open', 'not-performed', '{}', $7, $7, 'edited', 'seller', $7)`,
      [
        ids.next(),
        code,
        sellerId,
        randomUUID(),
        `v1.${'A'.repeat(80)}`,
        `hmac-sha256:${'1'.padStart(64, '0')}`,
        NOW.toString(),
      ],
    );
  const candidates = async (after: Id<'Seller'> | null = null, limit = 100) =>
    (await unit(() => store.candidates(market, reminderWindow(NOW), after, limit))).map(
      ({ sellerId }) => sellerId,
    );
  const sentOf = (sellerId: Id<'Seller'>, where = market) =>
    unit(() => store.sentOf(where, sellerId), where);
  const count = async (sellerId: Id<'Seller'>) => {
    const sent = await sentOf(sellerId);
    return unit(() => store.count(market, sellerId, sent, NOW));
  };

  it('finds what was left between 1 and 30 days ago, never submitted, of its own Market', async () => {
    await file(daysAgo(0));
    await file(daysAgo(31));
    await file(daysAgo(5), other);
    const sent = await file(daysAgo(5));
    await submit(sent);
    // In the order of the seller id, which two ids of one instant do not get from being made in turn.
    const left = [await file(daysAgo(1)), await file(daysAgo(30))].sort();
    const [first, second] = [left[0]!, left[1]!];
    expect(await candidates()).toEqual([first, second]);
    expect(await candidates(null, 1)).toEqual([first]);
    expect(await candidates(first)).toEqual([second]);
    expect(await unit(() => store.everSubmitted(market, sent))).toBe(true);
    expect(await unit(() => store.everSubmitted(market, first))).toBe(false);
  });

  it('leaves out who got all three, and who stopped them', async () => {
    const [three, stopped] = [await file(daysAgo(9)), await file(daysAgo(9))];
    for (let n = 1; n <= 3; n += 1) {
      expect(await candidates()).toContain(three);
      expect(await count(three)).toBe(true);
    }
    expect(await sentOf(three)).toEqual({ sentCount: 3, lastSentAt: NOW, stoppedAt: null });
    // Nothing to stop before the first one.
    expect(await unit(() => store.stop(market, stopped, NOW))).toBe(false);
    expect(await count(stopped)).toBe(true);
    // The other Market reaches neither.
    expect(await unit(() => store.stop(other, stopped, NOW), other)).toBe(false);
    expect(await sentOf(stopped, other)).toBeNull();
    expect(await unit(() => store.stop(market, stopped, NOW))).toBe(true);
    expect(await unit(() => store.stop(market, stopped, NOW))).toBe(false);
    expect(await count(stopped)).toBe(false);
    expect(await candidates()).toEqual([]);
  });

  it('counts one when two runs come at once, the first time and later', async () => {
    const sellerId = await file(daysAgo(9));
    for (const expected of [1, 2]) {
      const sent = await sentOf(sellerId);
      const both = await Promise.all(
        [0, 1].map(() => unit(() => store.count(market, sellerId, sent, NOW))),
      );
      expect(both.sort()).toEqual([false, true]);
      expect(await sentOf(sellerId)).toMatchObject({ sentCount: expected });
    }
  });

  it('holds the limit itself, and gives no row to a delete that is not the purge', async () => {
    const sellerId = await file(daysAgo(9));
    await count(sellerId);
    const change = (set: string) =>
      app.query(`UPDATE sellers.application_reminders SET ${set} WHERE seller_id = $1`, [sellerId]);
    await expect(change('sent_count = 4')).rejects.toMatchObject({ code: CHECK });
    await expect(change("market_id = 'NZ'")).rejects.toMatchObject({ code: NO_PRIVILEGE });
    await expect(
      app.query('DELETE FROM sellers.application_reminders WHERE seller_id = $1', [sellerId]),
    ).rejects.toThrow();
    expect(await sentOf(sellerId)).toMatchObject({ sentCount: 1 });
  });
});
