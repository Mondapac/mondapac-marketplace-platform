import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client, DatabaseError } from 'pg';
import { EmailMarks } from '../../src/modules/identity/application/accounts/email-marks';
import type { AccountState } from '../../src/modules/identity/domain/account';
import { HmacEmailMarkKeys } from '../../src/modules/identity/infrastructure/email-marks/hmac-email-mark-keys';
import { PrismaEmailMarkRepository } from '../../src/modules/identity/infrastructure/email-marks/prisma-email-mark.repository';
import { TEST_MARKETS } from '../support/test-config';
import { ids } from './outbox-support';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The marks of erased customers' addresses on PostgreSQL (marketing 3.2, R22), as the application
// role, for both Market fixtures: what the row may hold, the cut from the account, the recognition
// within the Market only, the retention and the purge.

const NOW = Temporal.Instant.from('2026-12-25T10:00:00Z');
const DAYS = 90;
/** 90 days after NOW is 25 March 2027: the start of that month. */
const END = Temporal.Instant.from('2027-03-01T00:00:00Z');

describe('identity.email_marks (database)', () => {
  let sql: Client;
  let db: Persistence;
  let repository: PrismaEmailMarkRepository;
  let marks: EmailMarks;

  beforeAll(async () => {
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    db = createPersistence();
    repository = new PrismaEmailMarkRepository(db.service);
    marks = marksWith({ 1: 'email-mark-test-key-0123456789abcdef' });
  });

  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const marksWith = (keys: Record<number, string>) =>
    new EmailMarks(
      new HmacEmailMarkKeys(keys, Math.max(...Object.keys(keys).map(Number))),
      repository,
      { erasedEmailMarkDays: () => DAYS },
    );

  async function violated(statement: Promise<unknown>): Promise<string | null> {
    try {
      await statement;
      return null;
    } catch (error) {
      if (error instanceof DatabaseError) return error.constraint ?? error.code ?? 'unknown';
      throw error;
    }
  }

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);

    // A mark under a key that another test lacks would make its answer unknown.
    afterEach(async () => {
      await sql.query('DELETE FROM identity.email_marks');
    });

    async function customer(address = `${randomUUID()}@example.com`): Promise<AccountState> {
      const id = ids.next<'Account'>();
      await sql.query(
        `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
           email_normalized, status, email_verified_at, signed_up_at, version, created_at)
         VALUES ($1, $2, 'default', 'customer', $3, $3, 'active', now(), now(), 1, now())`,
        [id, code, address],
      );
      return {
        id,
        email: { typed: address, normalized: address },
        emailVerifiedAt: NOW,
      } as AccountState;
    }
    const erase = async (account: AccountState, by = marks) => {
      const done = await db.unitOfWork.run(
        market,
        async () => {
          await by.markErased(market, account, NOW);
          return ok(undefined);
        },
        { isolation: 'serializable' },
      );
      expect(done.ok).toBe(true);
      await sql.query('DELETE FROM identity.accounts WHERE id = $1', [account.id]);
    };
    const returned = async (account: AccountState, at = NOW, by = marks, where = market) => {
      const read = await db.unitOfWork.run(
        where,
        async () => ok(await by.isReturned(where, account, at)),
        { readOnly: true },
      );
      return read.ok ? read.value : 'failed';
    };
    const keepFormer = (accountId: Id<'Account'>, address: string) =>
      db.unitOfWork.run(market, async () => {
        await marks.keepFormer(market, accountId, address);
        return ok(undefined);
      });

    it('keeps the current and the former address of an erased account, and names nobody', async () => {
      const before = `${randomUUID()}@example.com`;
      const gone = await customer();
      await keepFormer(gone.id, before);
      const former = await customer(before);
      expect(await returned(former)).toBe(false);
      await erase(gone);

      const same = await customer(gone.email.normalized);
      expect(await returned(same)).toBe(true);
      expect(await returned(former)).toBe(true);
      expect(await returned(await customer())).toBe(false);
      const { rowCount } = await sql.query(
        'SELECT 1 FROM identity.email_marks WHERE account_id = $1',
        [gone.id],
      );
      expect(rowCount).toBe(0);

      // Another Market knows nothing of it.
      const other = marketOf(TEST_MARKETS.find((each) => each !== code)!);
      expect(await returned(same, NOW, marks, other)).toBe(false);
      // Without the key it was made with, nothing can be told.
      const later = marksWith({ 2: 'email-mark-next-key-0123456789abcdef' });
      expect(await returned(same, NOW, later)).toBeNull();
    });

    it('ends with the retention, and the purge deletes only what has expired', async () => {
      const gone = await customer();
      await erase(gone);
      const living = await customer();
      await keepFormer(living.id, `${randomUUID()}@example.com`);
      const same = await customer(gone.email.normalized);
      const end = END;
      expect(await returned(same, end.subtract({ hours: 1 }))).toBe(true);
      expect(await returned(same, end)).toBe(false);

      const purge = async (at: Temporal.Instant) => {
        const run = await db.unitOfWork.run(market, async () =>
          ok(await marks.purgeExpired(market, at)),
        );
        return run.ok ? run.value : -1;
      };
      expect(await purge(end.subtract({ hours: 1 }))).toBe(0);
      expect(await purge(end)).toBeGreaterThan(0);
      const { rowCount } = await sql.query(
        'SELECT 1 FROM identity.email_marks WHERE account_id = $1',
        [living.id],
      );
      expect(rowCount).toBe(1);
    });

    it('deletes a former address’s mark whose key is gone when the account is erased', async () => {
      const before = `${randomUUID()}@example.com`;
      const gone = await customer();
      await keepFormer(gone.id, before);
      await erase(gone, marksWith({ 2: 'email-mark-next-key-0123456789abcdef' }));
      const both = marksWith({
        1: 'email-mark-test-key-0123456789abcdef',
        2: 'email-mark-next-key-0123456789abcdef',
      });
      expect(await returned(await customer(gone.email.normalized), NOW, both)).toBe(true);
      expect(await returned(await customer(before), NOW, both)).toBe(false);
    });

    it('goes with an account that is removed without an erasure', async () => {
      const account = await customer();
      await keepFormer(account.id, `${randomUUID()}@example.com`);
      await sql.query('DELETE FROM identity.accounts WHERE id = $1', [account.id]);
      const { rowCount } = await sql.query(
        'SELECT 1 FROM identity.email_marks WHERE account_id = $1',
        [account.id],
      );
      expect(rowCount).toBe(0);
    });

    it('takes a 32-byte hash that names an account or has an expiry, and never changes the hash', async () => {
      const { id } = await customer();
      const insert = (accountId: string | null, expires: string | null, bytes = 32) =>
        sql.query(
          `INSERT INTO identity.email_marks
             (id, market_id, tenant_id, account_id, key_version, email_hmac, expires_at)
           VALUES ($1, $2, 'default', $3, 1, $4, $5)`,
          [randomUUID(), code, accountId, Buffer.alloc(bytes, 7), expires],
        );
      expect(await violated(insert(id, null))).toBeNull();
      expect(await violated(insert(null, null))).toBe('email_marks_erased_check');
      expect(await violated(insert(id, '2027-01-01T00:00:00Z'))).toBe('email_marks_erased_check');
      expect(await violated(insert(null, '2027-01-02T00:00:00Z'))).toBe(
        'email_marks_expires_at_check',
      );
      expect(await violated(insert(null, '2027-01-01T00:00:00Z'))).toBeNull();
      expect(await violated(insert(id, null, 20))).toBe('email_marks_email_hmac_check');
      expect(
        await violated(
          sql.query('UPDATE identity.email_marks SET email_hmac = $1 WHERE account_id = $2', [
            Buffer.alloc(32, 8),
            id,
          ]),
        ),
      ).toBe('42501');
    });
  });
});
