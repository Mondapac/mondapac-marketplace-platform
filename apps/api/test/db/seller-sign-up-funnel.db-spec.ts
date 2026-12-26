import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { PrismaSellerSignUpJourneyRepository } from '../../src/modules/identity/infrastructure/seller-sign-up/prisma-seller-sign-up-journey.repository';
import { SellerSignUpsStartedSince } from '../../src/modules/identity/application/use-cases/seller-sign-ups-started-since.use-case';
import { SyncSellerSignUps } from '../../src/modules/reporting/application/use-cases/sync-seller-sign-ups.use-case';
import { PrismaSellerSignUpStore } from '../../src/modules/reporting/infrastructure/prisma-seller-sign-up-store';
import { SELLER_SETUP_PROGRESS, type SellerSetupProgressReader } from '../../src/modules/sellers';
import { createTestApp } from '../support/test-app';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The seller sign-up funnel (seller sign-up 4.2) on PostgreSQL as the application role, for both
// Market fixtures: identity's short-lived rows, the setup times of sellers, reporting's own rows and
// the hourly sync through the real modules. catalog's part: catalog-sellers-with-products.db-spec.ts.

const newId = <T extends string>(): Id<T> =>
  `01990000-0000-7000-8000-${randomBytes(6).toString('hex')}` as Id<T>;
const minutesAgo = (minutes: number) =>
  Temporal.Instant.fromEpochMilliseconds(Date.now()).subtract({ minutes });

describe.each(TEST_MARKETS)('the seller sign-up funnel in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const context = testCallContext(market, 'system', 'seller-sign-ups-db-1');
  let app: NestExpressApplication;
  let db: Persistence;
  let owner: Client;
  let sql: Client;
  let journeys: PrismaSellerSignUpJourneyRepository;
  let store: PrismaSellerSignUpStore;

  beforeAll(async () => {
    ({ app } = await createTestApp({ env: { DATABASE_URL: testDatabaseUrl() } }));
    db = createPersistence();
    journeys = new PrismaSellerSignUpJourneyRepository(db.service);
    store = new PrismaSellerSignUpStore(db.service);
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    sql = new Client({ connectionString: testDatabaseUrl() });
    await owner.connect();
    await sql.connect();
  });
  afterAll(async () => {
    await owner.end();
    await sql.end();
    await db.close();
    await app.close();
  });

  const unit = async <T>(work: () => Promise<T>, target: MarketContext = market): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  /** A sign-up started `minutes` ago. */
  const asked = async (minutes: number) => {
    const requestId = newId<'SellerSignUpRequest'>();
    const id = newId<'SellerSignUpJourney'>();
    await unit(() =>
      journeys.asked(market, { id, requestId, replaces: null, at: minutesAgo(minutes) }),
    );
    return { id, requestId };
  };
  const journeyRows = async (ids: readonly string[]) =>
    (
      await owner.query<Record<string, unknown>>(
        `SELECT id, request_id, email_proven_at IS NOT NULL AS proven, seller_id, had_account
           FROM identity.seller_sign_up_journeys WHERE id = ANY($1) ORDER BY started_at, id`,
        [ids],
      )
    ).rows;
  const reportRow = async (signUpId: string) =>
    (
      await owner.query<Record<string, unknown>>(
        `SELECT * FROM reporting.seller_sign_ups WHERE market_id = $1 AND sign_up_id = $2`,
        [code, signUpId],
      )
    ).rows[0];
  const sync = async () => {
    const result = await app.get(SyncSellerSignUps).execute(context, {});
    if (!result.ok) throw new Error('the sync refused');
    expect(result.value.failed).toBe(0);
    return result.value;
  };

  async function sellerFile(sellerId: Id<'Seller'>, target = market): Promise<void> {
    await owner.query(
      `INSERT INTO sellers.seller_files (seller_id, market_id, tenant_id, origin,
         approval_required_at_registration, draft_complete, last_changed_at, version, created_at,
         step_business_completed_at, step_store_completed_at)
       VALUES ($1, $2, $3, 'self', true, false, now(), 1, now(), '2026-12-01T01:00:00Z',
         '2026-12-01T02:00:00Z')`,
      [sellerId, target.marketId, target.tenantId],
    );
  }
  async function revision(
    sellerId: Id<'Seller'>,
    no: number,
    kind: string,
    status: string,
    createdAt: string,
    decidedAt: string | null,
  ): Promise<void> {
    await owner.query(
      `INSERT INTO sellers.business_file_revisions
        (id, market_id, tenant_id, seller_id, kind, revision_no, status, author_kind,
         author_account_id, content_ciphertext, content_schema_version, content_hash,
         operating_timezone, service_area_code, register_outcome, register_mismatches, created_at,
         status_changed_at, decided_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'seller', $8, $9, 1, $10, 'Australia/Brisbane', 'open',
               'not-performed', '{}', $11, $11, $12)`,
      [
        newId(),
        code,
        market.tenantId,
        sellerId,
        kind,
        no,
        status,
        newId(),
        `v1.${'A'.repeat(77)}`,
        `hmac-sha256:${randomBytes(32).toString('hex')}`,
        createdAt,
        decidedAt,
      ],
    );
  }

  it('keeps one row per sign-up, moved to each new code, and ends it once', async () => {
    const first = await asked(30);
    const again = newId<'SellerSignUpRequest'>();
    const ask = (replaces: Id<'SellerSignUpRequest'>, requestId: Id<'SellerSignUpRequest'>) => {
      const id = newId<'SellerSignUpJourney'>();
      return unit(() =>
        journeys.asked(market, { id, requestId, replaces, at: minutesAgo(20) }),
      ).then(() => id);
    };
    const unused = await ask(first.requestId, again);
    const at = minutesAgo(19);
    await unit(() => journeys.emailProven(market, again, at));
    await unit(() => journeys.emailProven(market, again, minutesAgo(1)));
    // Another Market never reaches it.
    await unit(() => journeys.hadAccount(other, again), other);
    const sellerId = newId<'Seller'>();
    await unit(() => journeys.accountMade(market, again, sellerId));
    await unit(() => journeys.hadAccount(market, again));
    expect(await journeyRows([first.id, unused])).toEqual([
      { id: first.id, request_id: again, proven: true, seller_id: sellerId, had_account: false },
    ]);

    // A finished sign-up is not continued: the next code starts another one.
    const next = newId<'SellerSignUpRequest'>();
    const second = await ask(again, next);
    await unit(() => journeys.hadAccount(market, next));
    expect(await journeyRows([second])).toMatchObject([{ seller_id: null, had_account: true }]);

    const page = await app
      .get(SellerSignUpsStartedSince)
      .execute(context, { since: minutesAgo(31), after: null });
    if (!page.ok) throw new Error('expected a page');
    const mine = page.value.items.filter(({ signUpId }) => [first.id, second].includes(signUpId));
    expect(mine).toMatchObject([
      { signUpId: first.id, emailProvenAt: at, sellerId, hadAccount: false },
      { signUpId: second, hadAccount: true },
    ]);
    // The next page starts just after a row, also when several started together.
    const rest = await unit(() => journeys.startedSince(market, minutesAgo(31), mine[0]!, 1000));
    expect(rest.map(({ signUpId }) => signUpId)).toContain(second);
    expect(rest.map(({ signUpId }) => signUpId)).not.toContain(first.id);
  });

  it('deletes only the sign-ups started before the day given', async () => {
    const [old, recent] = [await asked(36 * 24 * 60), await asked(34 * 24 * 60)];
    await unit(() => journeys.purgeStartedBefore(market, minutesAgo(35 * 24 * 60)));
    expect((await journeyRows([old.id, recent.id])).map(({ id }) => id)).toEqual([recent.id]);
  });

  it('reads the setup times, the first time sent and the first approval', async () => {
    const reader = app.get<SellerSetupProgressReader>(SELLER_SETUP_PROGRESS);
    const [sellerId, bare, elsewhere] = [newId<'Seller'>(), newId<'Seller'>(), newId<'Seller'>()];
    await sellerFile(sellerId);
    await sellerFile(bare);
    await sellerFile(elsewhere, other);
    await revision(
      sellerId,
      1,
      'onboarding',
      'rejected',
      '2026-12-02T00:00:00Z',
      '2026-12-03T00:00:00Z',
    );
    await revision(
      sellerId,
      2,
      'onboarding',
      'superseded',
      '2026-12-04T00:00:00Z',
      '2026-12-05T00:00:00Z',
    );
    await revision(
      sellerId,
      3,
      'identity-change',
      'approved',
      '2026-12-06T00:00:00Z',
      '2026-12-07T00:00:00Z',
    );
    const read = await reader.setupProgressOf(context, [sellerId, bare, elsewhere]);
    if (!read.ok) throw new Error(read.error.code);
    expect([...read.value.keys()].sort()).toEqual([sellerId, bare].sort());
    expect(read.value.get(sellerId)).toEqual({
      businessAt: Temporal.Instant.from('2026-12-01T01:00:00Z'),
      storeAt: Temporal.Instant.from('2026-12-01T02:00:00Z'),
      addressAt: null,
      submittedAt: Temporal.Instant.from('2026-12-02T00:00:00Z'),
      approvedAt: Temporal.Instant.from('2026-12-05T00:00:00Z'),
    });
    expect(read.value.get(bare)).toMatchObject({ submittedAt: null, approvedAt: null });
  });

  it('follows a sign-up from the first code to the first sale, and keeps it without its file', async () => {
    const signUp = await asked(10);
    const wrong = await asked(9);
    await sync();
    expect(await reportRow(signUp.id)).toMatchObject({ seller_id: null, email_proven_at: null });
    expect(await reportRow(wrong.id)).toBeDefined();

    const sellerId = newId<'Seller'>();
    await unit(() => journeys.emailProven(market, signUp.requestId, minutesAgo(8)));
    await unit(() => journeys.accountMade(market, signUp.requestId, sellerId));
    await unit(() => journeys.hadAccount(market, wrong.requestId));
    await sellerFile(sellerId);
    await revision(sellerId, 1, 'onboarding', 'pending', '2026-12-02T00:00:00Z', null);
    await sync();
    expect(await reportRow(wrong.id)).toBeUndefined();
    const sent = await reportRow(signUp.id);
    expect(sent).toMatchObject({
      seller_id: sellerId,
      email_proven_at: expect.any(Date) as Date,
      business_at: new Date('2026-12-01T01:00:00Z'),
      store_at: new Date('2026-12-01T02:00:00Z'),
      address_at: null,
      submitted_at: new Date('2026-12-02T00:00:00Z'),
      approved_at: null,
      first_sale_at: null,
    });
    // Nothing new: nothing is written.
    await sync();
    expect(await reportRow(signUp.id)).toEqual(sent);

    // Two days of sales; the first order of the first day is the first sale.
    for (const [day, times] of [
      ['2026-12-10', ['2026-12-10T03:00:00Z', '2026-12-10T02:00:00Z']],
      ['2026-12-12', ['2026-12-12T02:00:00Z']],
    ] as const) {
      await owner.query(
        `INSERT INTO reporting.daily_seller_sales (market_id, tenant_id, market_day, seller_id,
           currency, orders_paid, goods_amount, goods_tax_amount, units, shipping_amount,
           shipping_tax_amount, orders_cancelled, orders_shipped, orders_shipped_on_time,
           orders_delivered, refunds, refund_goods_amount, refund_goods_tax_amount,
           refund_shipping_amount, refund_shipping_tax_amount, refreshed_at)
         VALUES ($1, $2, $3, $4, 'AUD', $5, 1000, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, now())`,
        [code, market.tenantId, day, sellerId, times.length],
      );
      for (const paidAt of times) {
        await owner.query(
          `INSERT INTO reporting.seller_orders (market_id, tenant_id, seller_order_id, order_id,
             seller_id, currency, goods_amount, goods_tax_amount, units, shipping_amount,
             shipping_tax_amount, paid_at, paid_day, recorded_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, 'AUD', 1000, 0, 1, 0, 0, $6, $7, now(), now())`,
          [code, market.tenantId, newId(), newId(), sellerId, paidAt, day],
        );
      }
    }
    // The file is gone, as after a purge: what was reached stays.
    await owner.query('DELETE FROM sellers.business_file_revisions WHERE seller_id = $1', [
      sellerId,
    ]);
    await owner.query('DELETE FROM sellers.seller_files WHERE seller_id = $1', [sellerId]);
    await sync();
    expect(await reportRow(signUp.id)).toMatchObject({
      seller_id: sellerId,
      submitted_at: new Date('2026-12-02T00:00:00Z'),
      first_sale_at: new Date('2026-12-10T02:00:00Z'),
    });
  });

  it('counts the sign-ups of a window in one Market, and purges the old', async () => {
    const day = Temporal.Instant.from('2024-03-01T00:00:00Z');
    const started = (hours: number, proven: boolean) => ({
      signUpId: newId(),
      startedAt: day.add({ hours }),
      emailProvenAt: proven ? day.add({ hours: hours + 1 }) : null,
      sellerId: null,
      hadAccount: false,
    });
    const rows = [started(-1, true), started(0, true), started(23, false), started(24, true)];
    expect(await unit(() => store.keepStarted(market, rows, day))).toBe(4);
    expect(await unit(() => store.keepStarted(market, rows, day))).toBe(0);
    await unit(() => store.keepStarted(other, [started(1, true)], day), other);
    const window = { from: day, to: day.add({ hours: 24 }) };
    const read = await unit(() => store.startedIn(market, window));
    expect(read.started).toBe(2);
    expect(read.proven).toMatchObject([{ started: day, emailProven: day.add({ hours: 1 }) }]);

    expect(await unit(() => store.purgeStartedBefore(market, window.to))).toBe(3);
    expect((await unit(() => store.startedIn(market, window))).started).toBe(0);
    await unit(() => store.purgeStartedBefore(market, window.to.add({ hours: 1 })));
    await unit(() => store.purgeStartedBefore(other, window.to), other);
  });

  it('never clears what is kept when an older reading is written late', async () => {
    const [at, sellerId, signUpId] = [minutesAgo(50), newId<'Seller'>(), newId()];
    const signUp = { signUpId, startedAt: minutesAgo(60), hadAccount: false };
    const nothing = {
      business: null,
      store: null,
      address: null,
      submitted: null,
      approved: null,
      firstProduct: null,
      firstSale: null,
    };
    await unit(() =>
      store.keepStarted(market, [{ ...signUp, emailProvenAt: at, sellerId: null }], at),
    );
    await unit(() => store.keepTimes(market, signUpId, { ...nothing, approved: at }, at));

    await unit(() => store.keepStarted(market, [{ ...signUp, emailProvenAt: null, sellerId }], at));
    await unit(() => store.keepTimes(market, signUpId, { ...nothing, business: at }, at));
    expect(await reportRow(signUpId)).toMatchObject({
      email_proven_at: expect.any(Date) as Date,
      seller_id: sellerId,
      approved_at: expect.any(Date) as Date,
      business_at: expect.any(Date) as Date,
    });
  });

  it('refuses a sign-up that both had an account and made one, and an edited start', async () => {
    const { id } = await asked(5);
    await expect(
      owner.query(
        `UPDATE identity.seller_sign_up_journeys SET had_account = true, seller_id = id
          WHERE id = $1`,
        [id],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql.query('UPDATE identity.seller_sign_up_journeys SET started_at = now() WHERE id = $1', [
        id,
      ]),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
