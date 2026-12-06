import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { NoticeScope } from '../../src/modules/notifications/application/ports/in-app-notice.repository';
import {
  ADMIN_PRICE_HOLD_OPENED,
  CUSTOMER_REVIEW_HELD,
  CUSTOMER_REVIEW_REPLIED,
  SELLER_LOW_STOCK,
  SELLER_ORDER_PAID,
} from '../../src/modules/notifications/domain/in-app-notice';
import { PrismaInAppNoticeRepository } from '../../src/modules/notifications/infrastructure/prisma-in-app-notice.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The in-app notice store (notifications.in_app_notices and in_app_notice_reads) as the
// application role, in both Market fixtures: write, list, count, read per account, the cap, the
// purge with its cascade, the Market guard, and what the database refuses.

const T0 = Temporal.Instant.from('2026-10-17T10:00:00Z');
const CHECK = '23514';

describe.each(TEST_MARKETS)('in-app notice repository in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let repository: PrismaInAppNoticeRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    repository = new PrismaInAppNoticeRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const scopeOf = (
    sellerId: Id<'Seller'>,
    accountId: Id<'Account'>,
    since = T0.subtract({ hours: 1 }),
  ): NoticeScope => ({
    owner: { audience: 'seller', sellerId },
    accountId,
    kinds: [SELLER_ORDER_PAID],
    since,
  });
  /** Notices one millisecond apart, so their ids sort by creation. */
  async function addNotices(target: MarketContext, sellerId: Id<'Seller'>, count: number) {
    const added: Id<'InAppNotice'>[] = [];
    for (let n = 0; n < count; n += 1) {
      clock.advance(Temporal.Duration.from({ milliseconds: 1 }));
      const noticeId = ids.next<'InAppNotice'>();
      added.push(noticeId);
      await value(target, () =>
        repository.add(target, [
          {
            id: noticeId,
            owner: { audience: 'seller', sellerId },
            kind: SELLER_ORDER_PAID,
            params: { sellerOrderId: ids.next<'SellerOrder'>(), items: n + 1 },
            createdAt: clock.now(),
          },
        ]),
      );
    }
    return added;
  }

  it('lists newest first and pages, counts unread, and reads per account', async () => {
    const sellerId = ids.next<'Seller'>();
    const one = ids.next<'Account'>();
    const two = ids.next<'Account'>();
    const added = await addNotices(market, sellerId, 3);

    const page = await value(market, () =>
      repository.list(market, scopeOf(sellerId, one), {
        before: null,
        limit: 2,
        show: 'all',
      }),
    );
    expect(page.map((row) => row.id)).toEqual([added[2], added[1]]);
    expect(page[0]!.params).toEqual(expect.objectContaining({ items: 3 }));
    const rest = await value(market, () =>
      repository.list(market, scopeOf(sellerId, one), {
        before: added[1]!,
        limit: 2,
        show: 'all',
      }),
    );
    expect(rest.map((row) => row.id)).toEqual([added[0]]);

    expect(
      await value(market, () =>
        repository.markRead(market, one, [added[2]!, added[2]!, added[1]!], clock.now()),
      ),
    ).toBe(2);
    expect(
      await value(market, () => repository.markRead(market, one, [added[2]!], clock.now())),
    ).toBe(0);

    const mine = await value(market, () =>
      repository.unread(market, scopeOf(sellerId, one), [SELLER_ORDER_PAID]),
    );
    expect(mine.count).toBe(1);
    expect(mine.newest?.id).toBe(added[0]);
    const theirs = await value(market, () =>
      repository.unread(market, scopeOf(sellerId, two), [SELLER_ORDER_PAID]),
    );
    expect(theirs.count).toBe(3);
    expect(theirs.newest?.id).toBe(added[2]);
    expect(
      await value(market, () => repository.unreadIds(market, scopeOf(sellerId, one), 'all')),
    ).toEqual([added[0]]);
    expect(
      await value(market, () => repository.exists(market, scopeOf(sellerId, one), added[2]!)),
    ).toBe(true);
  });

  it('leaves out other kinds, older rows, other sellers and other Markets', async () => {
    const sellerId = ids.next<'Seller'>();
    const reader = ids.next<'Account'>();
    const [mine] = await addNotices(market, sellerId, 1);
    await addNotices(market, ids.next<'Seller'>(), 1);
    await addNotices(other, sellerId, 1);

    const none = { ...scopeOf(sellerId, reader), kinds: ['seller.other'] };
    expect(await value(market, () => repository.unread(market, none, none.kinds))).toEqual({
      count: 0,
      newest: null,
    });
    const later = scopeOf(sellerId, reader, clock.now().add({ seconds: 1 }));
    expect(
      await value(market, () =>
        repository.list(market, later, { before: null, limit: 20, show: 'all' }),
      ),
    ).toEqual([]);
    const listed = await value(market, () =>
      repository.list(market, scopeOf(sellerId, reader), {
        before: null,
        limit: 20,
        show: 'all',
      }),
    );
    expect(listed.map((row) => row.id)).toEqual([mine]);
  });

  it('keeps the newest notices of a seller up to the cap', async () => {
    const sellerId = ids.next<'Seller'>();
    const added = await addNotices(market, sellerId, 5);

    expect(
      await value(market, () => repository.trim(market, { audience: 'seller', sellerId }, 3)),
    ).toBe(2);
    expect(
      await value(market, () => repository.trim(market, { audience: 'seller', sellerId }, 3)),
    ).toBe(0);
    const left = await value(market, () =>
      repository.list(market, scopeOf(sellerId, ids.next()), {
        before: null,
        limit: 20,
        show: 'all',
      }),
    );
    expect(left.map((row) => row.id)).toEqual([added[4], added[3], added[2]]);
  });

  it('keeps admin notices apart from seller notices, per Market, up to the cap', async () => {
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    const since = clock.now();
    const reader = ids.next<'Account'>();
    const sellerId = ids.next<'Seller'>();
    await addNotices(market, sellerId, 1);
    const addAdmin = async (target: MarketContext) => {
      clock.advance(Temporal.Duration.from({ milliseconds: 1 }));
      const noticeId = ids.next<'InAppNotice'>();
      await value(target, () =>
        repository.add(target, [
          {
            id: noticeId,
            owner: { audience: 'admin' },
            kind: ADMIN_PRICE_HOLD_OPENED,
            params: { recordId: ids.next(), offerId: ids.next(), direction: 'up' },
            createdAt: clock.now(),
          },
        ]),
      );
      return noticeId;
    };
    const first = await addAdmin(market);
    const second = await addAdmin(market);
    const third = await addAdmin(market);
    const elsewhereId = await addAdmin(other);
    const mine = new Set([first, second, third]);
    const admin: NoticeScope = {
      owner: { audience: 'admin' },
      accountId: reader,
      kinds: [ADMIN_PRICE_HOLD_OPENED, SELLER_ORDER_PAID],
      since,
    };

    const listed = await value(market, () =>
      repository.list(market, admin, { before: null, limit: 20, show: 'all' }),
    );
    // Both Market fixtures share the database: only this test's rows are asserted.
    expect(listed.map((row) => row.id).filter((id) => mine.has(id))).toEqual([
      third,
      second,
      first,
    ]);
    expect(
      (await value(market, () => repository.unread(market, admin, admin.kinds))).count,
    ).toBeGreaterThanOrEqual(3);
    const sellerSide = await value(market, () =>
      repository.list(
        market,
        {
          ...scopeOf(sellerId, reader, since),
          kinds: [ADMIN_PRICE_HOLD_OPENED, SELLER_ORDER_PAID],
        },
        { before: null, limit: 20, show: 'all' },
      ),
    );
    expect(sellerSide.every((row) => row.kind === SELLER_ORDER_PAID)).toBe(true);

    expect(
      await value(market, () => repository.trim(market, { audience: 'admin' }, 2)),
    ).toBeGreaterThanOrEqual(1);
    const left = await value(market, () =>
      repository.list(market, admin, { before: null, limit: 20, show: 'all' }),
    );
    expect(left.map((row) => row.id)).toContain(third);
    expect(left.map((row) => row.id)).not.toContain(first);
    const elsewhere = await value(other, () =>
      repository.list(other, admin, { before: null, limit: 20, show: 'all' }),
    );
    expect(elsewhere.map((row) => row.id)).toContain(elsewhereId);
    expect(elsewhere.map((row) => row.id).some((id) => mine.has(id))).toBe(false);
  });

  it('names the newest unread of the ringing kinds only, and caps each kind on its own', async () => {
    const sellerId = ids.next<'Seller'>();
    const reader = ids.next<'Account'>();
    const [order] = await addNotices(market, sellerId, 1);
    const addLowStock = async () => {
      clock.advance(Temporal.Duration.from({ milliseconds: 1 }));
      const noticeId = ids.next<'InAppNotice'>();
      await value(market, () =>
        repository.add(market, [
          {
            id: noticeId,
            owner: { audience: 'seller', sellerId },
            kind: SELLER_LOW_STOCK,
            params: { offerId: ids.next(), variantId: ids.next(), onlyLeft: 2 },
            createdAt: clock.now(),
          },
        ]),
      );
      return noticeId;
    };
    await addLowStock();
    const newestStock = await addLowStock();
    const both = { ...scopeOf(sellerId, reader), kinds: [SELLER_ORDER_PAID, SELLER_LOW_STOCK] };

    const unread = await value(market, () => repository.unread(market, both, [SELLER_ORDER_PAID]));
    expect(unread.count).toBe(3);
    expect(unread.newest?.id).toBe(order);
    expect((await value(market, () => repository.unread(market, both, []))).newest).toBeNull();

    expect(
      await value(market, () =>
        repository.trim(market, { audience: 'seller', sellerId }, 1, SELLER_LOW_STOCK),
      ),
    ).toBe(1);
    const left = await value(market, () =>
      repository.list(market, both, { before: null, limit: 20, show: 'all' }),
    );
    expect(left.map((row) => row.id)).toEqual([newestStock, order]);
    expect(left[0]!.params).toEqual(expect.objectContaining({ onlyLeft: 2 }));
  });

  it('purges old notices of this Market only, and their reads go with them', async () => {
    const sellerId = ids.next<'Seller'>();
    const reader = ids.next<'Account'>();
    const [old] = await addNotices(market, sellerId, 1);
    const [elsewhere] = await addNotices(other, sellerId, 1);
    await value(market, () => repository.markRead(market, reader, [old!], clock.now()));
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    const [fresh] = await addNotices(market, sellerId, 1);

    const purged = await value(market, () =>
      repository.purgeBefore(market, clock.now().subtract({ minutes: 30 })),
    );
    expect(purged).toBeGreaterThanOrEqual(1);
    const { rows } = await sql.query<{ id: string; market_id: string }>(
      `SELECT id, market_id FROM notifications.in_app_notices WHERE id = ANY($1)`,
      [[old, elsewhere, fresh]],
    );
    expect(rows.map((row) => row.id).sort()).toEqual([elsewhere, fresh].sort());
    const reads = await sql.query(
      `SELECT 1 FROM notifications.in_app_notice_reads WHERE notice_id = $1`,
      [old],
    );
    expect(reads.rowCount).toBe(0);
  });

  it("keeps a buyer's notices to that account, per Market, capped per kind (reviews v2 phase 5)", async () => {
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    const since = clock.now();
    const buyer = ids.next<'Account'>();
    const otherBuyer = ids.next<'Account'>();
    const addCustomer = async (target: MarketContext, accountId: Id<'Account'>, kind: string) => {
      clock.advance(Temporal.Duration.from({ milliseconds: 1 }));
      const noticeId = ids.next<'InAppNotice'>();
      await value(target, () =>
        repository.add(target, [
          {
            id: noticeId,
            owner: { audience: 'customer', accountId },
            kind,
            params: { reviewId: ids.next(), productId: ids.next() },
            createdAt: clock.now(),
          },
        ]),
      );
      return noticeId;
    };
    const first = await addCustomer(market, buyer, CUSTOMER_REVIEW_HELD);
    const second = await addCustomer(market, buyer, CUSTOMER_REVIEW_HELD);
    const reply = await addCustomer(market, buyer, CUSTOMER_REVIEW_REPLIED);
    await addCustomer(market, otherBuyer, CUSTOMER_REVIEW_HELD);
    const elsewhere = await addCustomer(other, buyer, CUSTOMER_REVIEW_HELD);
    const scope = (accountId: Id<'Account'>): NoticeScope => ({
      owner: { audience: 'customer', accountId },
      accountId,
      kinds: [CUSTOMER_REVIEW_HELD, CUSTOMER_REVIEW_REPLIED, SELLER_ORDER_PAID],
      since,
    });

    const listed = await value(market, () =>
      repository.list(market, scope(buyer), { before: null, limit: 20, show: 'all' }),
    );
    expect(listed.map((row) => row.id)).toEqual([reply, second, first]);
    expect((await value(market, () => repository.unread(market, scope(buyer), []))).count).toBe(3);
    expect(
      await value(market, () => repository.markRead(market, buyer, [reply], clock.now())),
    ).toBe(1);
    expect(
      [...(await value(market, () => repository.unreadIds(market, scope(buyer), 'all')))].sort(),
    ).toEqual([second, first].sort());
    expect(await value(market, () => repository.exists(market, scope(otherBuyer), first))).toBe(
      false,
    );

    expect(
      await value(market, () =>
        repository.trim(
          market,
          { audience: 'customer', accountId: buyer },
          1,
          CUSTOMER_REVIEW_HELD,
        ),
      ),
    ).toBe(1);
    const left = await value(market, () =>
      repository.list(market, scope(buyer), { before: null, limit: 20, show: 'all' }),
    );
    expect(left.map((row) => row.id)).toEqual([reply, second]);
    const theirs = await value(market, () =>
      repository.list(market, scope(otherBuyer), { before: null, limit: 20, show: 'all' }),
    );
    expect(theirs).toHaveLength(1);
    const there = await value(other, () =>
      repository.list(other, scope(buyer), { before: null, limit: 20, show: 'all' }),
    );
    expect(there.map((row) => row.id)).toEqual([elsewhere]);
    // A seller scope and an admin scope never reach a buyer's notice.
    const admin = await value(market, () =>
      repository.list(
        market,
        { ...scope(buyer), owner: { audience: 'admin' } },
        { before: null, limit: 200, show: 'all' },
      ),
    );
    expect(admin.map((row) => row.id)).not.toContain(reply);
  });

  it('refuses a row that breaks a CHECK', async () => {
    const insert = (
      audience: string,
      sellerId: string | null,
      kind: string,
      params: string,
      accountId: string | null = null,
    ) =>
      sql.query(
        `INSERT INTO notifications.in_app_notices
           (market_id, id, tenant_id, audience, seller_id, account_id, kind, params, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, now())`,
        [code, ids.next(), market.tenantId, audience, sellerId, accountId, kind, params],
      );
    const seller = ids.next<'Seller'>();
    const account = ids.next<'Account'>();
    for (const [audience, sellerId, kind, params, accountId] of [
      ['admin', seller, SELLER_ORDER_PAID, '{}', null],
      ['seller', null, SELLER_ORDER_PAID, '{}', null],
      ['customer', null, CUSTOMER_REVIEW_HELD, '{}', null],
      ['customer', seller, CUSTOMER_REVIEW_HELD, '{}', account],
      ['seller', seller, SELLER_ORDER_PAID, '{}', account],
      ['admin', null, ADMIN_PRICE_HOLD_OPENED, '{}', account],
      ['buyer', null, CUSTOMER_REVIEW_HELD, '{}', account],
      ['seller', seller, 'Seller Order', '{}', null],
      ['seller', seller, SELLER_ORDER_PAID, '[]', null],
      ['seller', seller, SELLER_ORDER_PAID, JSON.stringify({ x: 'y'.repeat(1100) }), null],
    ] as const) {
      await expect(insert(audience, sellerId, kind, params, accountId)).rejects.toMatchObject({
        code: CHECK,
      });
    }
    await expect(
      insert('customer', null, CUSTOMER_REVIEW_HELD, '{}', account),
    ).resolves.toBeDefined();
  });
});
