import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { expectSystemOnly } from '../../../../test/support/system-only-denial';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { AUTHOR_REVIEW_REASONS, AUTHOR_REVIEW_UPDATES } from '../../reviews';
import type { CatalogFacade } from '../../catalog';
import type { OrderingFacade } from '../../ordering';
import {
  CUSTOMER_NOTICE_KINDS,
  CUSTOMER_REVIEW_HELD,
  CUSTOMER_REVIEW_HIDDEN,
  CUSTOMER_REVIEW_PUBLISHED,
  CUSTOMER_REVIEW_REASONS,
  CUSTOMER_REVIEW_REMOVED,
  CUSTOMER_REVIEW_REPLIED,
  CUSTOMER_REVIEW_RESTORED,
  NOTICES_PER_CUSTOMER,
  parseNoticeParams,
} from '../domain/in-app-notice';
import type { InAppNoticeDependencies } from './in-app-notice-flow';
import type {
  InAppNoticeRepository,
  NewNotice,
  NoticeFilter,
  NoticeOwner,
  NoticeScope,
  StoredNotice,
} from './ports/in-app-notice.repository';
import { CountOwnUnreadNotices } from './use-cases/count-own-unread-notices.use-case';
import { ListOwnNotices } from './use-cases/list-own-notices.use-case';
import { MarkOwnNoticesRead } from './use-cases/mark-own-notices-read.use-case';
import {
  RecordCustomerNotice,
  type CustomerNoticeItem,
} from './use-cases/record-customer-notice.use-case';

// Reviews v2 phase 5: the buyer's notices about their own reviews, in memory on both Market
// fixtures. Each update of reviews' event becomes one notice for the author's account, once; a
// buyer sees only their own, never in an acting-as session; a seller member never sees them.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-06T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const BUYER_A = id<'Account'>(0xc1);
const BUYER_B = id<'Account'>(0xc2);
const REVIEW = id<'ProductReview'>(0x41);
const PRODUCT = id<'Product'>(0x51);

type MemoryRow = NewNotice & { readonly market: string };
const ownedBy = (row: MemoryRow, owner: NoticeOwner) =>
  JSON.stringify(row.owner) === JSON.stringify(owner);

/** The table in memory, with the same owner and scope rules as the Prisma repository. */
class MemoryNotices implements InAppNoticeRepository {
  rows: MemoryRow[] = [];
  reads = new Set<string>();
  private inScope(market: MarketContext, scope: NoticeScope) {
    return this.rows
      .filter(
        (row) =>
          row.market === market.marketId &&
          ownedBy(row, scope.owner) &&
          scope.kinds.includes(row.kind) &&
          Temporal.Instant.compare(row.createdAt, scope.since) >= 0,
      )
      .sort((a, b) => (a.id < b.id ? 1 : -1));
  }
  private stored(row: MemoryRow, accountId: string): StoredNotice {
    return {
      id: row.id,
      kind: row.kind,
      params: row.params,
      createdAt: row.createdAt,
      read: this.reads.has(`${row.id}|${accountId}`),
    };
  }
  add(market: MarketContext, notices: readonly NewNotice[]) {
    this.rows.push(...notices.map((notice) => ({ ...notice, market: market.marketId })));
    return Promise.resolve();
  }
  trim(market: MarketContext, owner: NoticeOwner, keep: number, kind?: string) {
    const mine = this.rows
      .filter(
        (row) =>
          row.market === market.marketId &&
          ownedBy(row, owner) &&
          (kind === undefined || row.kind === kind),
      )
      .sort((a, b) => (a.id < b.id ? 1 : -1));
    const gone = new Set(mine.slice(keep).map((row) => row.id));
    this.rows = this.rows.filter((row) => !gone.has(row.id));
    return Promise.resolve(gone.size);
  }
  list(
    market: MarketContext,
    scope: NoticeScope,
    page: { before: Id<'InAppNotice'> | null; limit: number; show: NoticeFilter },
  ) {
    const isRead = (row: MemoryRow) => this.reads.has(`${row.id}|${scope.accountId}`);
    return Promise.resolve(
      this.inScope(market, scope)
        .filter((row) => page.before === null || row.id < page.before)
        .filter((row) => page.show === 'all' || (page.show === 'read') === isRead(row))
        .slice(0, page.limit)
        .map((row) => this.stored(row, scope.accountId)),
    );
  }
  unread(market: MarketContext, scope: NoticeScope, newestOf: readonly string[]) {
    const unread = this.inScope(market, scope)
      .map((row) => this.stored(row, scope.accountId))
      .filter((row) => !row.read);
    const newest = unread.find((row) => newestOf.includes(row.kind)) ?? null;
    return Promise.resolve({ count: unread.length, newest });
  }
  exists(market: MarketContext, scope: NoticeScope, noticeId: Id<'InAppNotice'>) {
    return Promise.resolve(this.inScope(market, scope).some((row) => row.id === noticeId));
  }
  unreadIds(market: MarketContext, scope: NoticeScope, ids: readonly Id<'InAppNotice'>[] | 'all') {
    return Promise.resolve(
      this.inScope(market, scope)
        .filter((row) => ids === 'all' || ids.includes(row.id))
        .filter((row) => !this.reads.has(`${row.id}|${scope.accountId}`))
        .map((row) => row.id),
    );
  }
  markRead(_market: MarketContext, accountId: Id<'Account'>, ids: readonly Id<'InAppNotice'>[]) {
    let added = 0;
    for (const noticeId of ids) {
      const key = `${noticeId}|${accountId}`;
      if (!this.reads.has(key)) added += 1;
      this.reads.add(key);
    }
    return Promise.resolve(added);
  }
  purgeBefore() {
    return Promise.resolve(0);
  }
}

class CountingIds implements IdGenerator {
  n = 0x1000;
  next<K extends string>(): Id<K> {
    this.n += 1;
    return id<K>(this.n);
  }
}

describe("the buyer notice codes match reviews' event, both ways", () => {
  it('has one kind per update', () => {
    expect(CUSTOMER_NOTICE_KINDS).toHaveLength(AUTHOR_REVIEW_UPDATES.length);
  });

  it('has every reason but "none"', () => {
    expect([...CUSTOMER_REVIEW_REASONS].sort()).toEqual(
      AUTHOR_REVIEW_REASONS.filter((reason) => reason !== 'none').sort(),
    );
  });

  it('reads back only the review, the product and a known reason', () => {
    const ids = { reviewId: REVIEW, productId: PRODUCT };
    expect(parseNoticeParams(CUSTOMER_REVIEW_HELD, { ...ids, sellerId: id(0x99) })).toEqual(ids);
    expect(parseNoticeParams(CUSTOMER_REVIEW_HIDDEN, { ...ids, reason: 'spam' })).toEqual({
      ...ids,
      reason: 'spam',
    });
    expect(parseNoticeParams(CUSTOMER_REVIEW_HIDDEN, { ...ids, reason: 'negative' })).toBeNull();
    expect(parseNoticeParams(CUSTOMER_REVIEW_REMOVED, ids)).toBeNull();
  });
});

describe.each([['AU'], ['ZZ']] as const)('buyer review notices in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const system = testCallContext(market, 'system', 'notice-sys-0001');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let notices: MemoryNotices;
  let unitOfWork: FakeUnitOfWork;
  let clock: FixedClock;
  let deps: InAppNoticeDependencies;
  let nextEvent: number;

  const buyer = (accountId: Id<'Account'>, on = market) =>
    testCallContext(
      on,
      testAuthenticatedActor(on, {
        population: 'customer',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      'notice-buyer-0001',
    );
  const delivery = (eventNo: number): EventDelivery => ({
    eventId: id<'event'>(0xe00 + eventNo),
    subscriber: 'notifications.customer-review-notice',
    attempt: 1,
  });
  const item = (over: Partial<CustomerNoticeItem> = {}): CustomerNoticeItem => ({
    accountId: BUYER_A,
    reviewId: REVIEW,
    productId: PRODUCT,
    update: 'held',
    reason: 'none',
    ...over,
  });
  const record = (over: Partial<CustomerNoticeItem> = {}, eventNo = nextEvent++) =>
    new RecordCustomerNotice(gate, deps).execute(system, {
      delivery: delivery(eventNo),
      item: item(over),
    });
  const list = (context: CallContext, show?: unknown) =>
    new ListOwnNotices(gate, deps).execute(context, show === undefined ? {} : { show });
  const count = (context: CallContext) =>
    new CountOwnUnreadNotices(gate, deps).execute(context, {});
  const mark = (context: CallContext, target: { all: true } | { id: unknown }) =>
    new MarkOwnNoticesRead(gate, deps).execute(context, { target });

  beforeEach(() => {
    notices = new MemoryNotices();
    unitOfWork = new FakeUnitOfWork();
    clock = new FixedClock(T0);
    nextEvent = 1;
    // A buyer's kinds need no permission: a check asked at all is a failure of the test.
    const authorisation: AuthorisationCheck = {
      check: () => Promise.reject(new Error('no permission is asked for a buyer')),
    };
    deps = {
      unitOfWork,
      notices,
      ordering: {} as OrderingFacade,
      catalog: {} as CatalogFacade,
      authorisation,
      ids: new CountingIds(),
      clock,
    };
  });

  describe('recording', () => {
    it.each([
      ['published', CUSTOMER_REVIEW_PUBLISHED],
      ['held', CUSTOMER_REVIEW_HELD],
      ['restored', CUSTOMER_REVIEW_RESTORED],
      ['seller-replied', CUSTOMER_REVIEW_REPLIED],
    ] as const)('writes one %s notice for the author, ids only', async (update, kind) => {
      expect(await record({ update })).toEqual(ok({ code: 'notices.recorded', notices: 1 }));
      expect(notices.rows).toEqual([
        expect.objectContaining({
          market: code,
          owner: { audience: 'customer', accountId: BUYER_A },
          kind,
          params: { reviewId: REVIEW, productId: PRODUCT },
        }),
      ]);
      expect(unitOfWork.onceUnits).toEqual([{ market: code, options: {} }]);
    });

    it('keeps the reason of a hide or a removal, "other" when the event left it out', async () => {
      await record({ update: 'hidden', reason: 'abusive' });
      await record({ update: 'removed', reason: 'none' });
      expect(notices.rows.map((row) => [row.kind, row.params])).toEqual([
        [CUSTOMER_REVIEW_HIDDEN, { reviewId: REVIEW, productId: PRODUCT, reason: 'abusive' }],
        [CUSTOMER_REVIEW_REMOVED, { reviewId: REVIEW, productId: PRODUCT, reason: 'other' }],
      ]);
    });

    it('adds nothing for a repeated delivery', async () => {
      await record({}, 7);
      expect(await record({}, 7)).toEqual(ok({ code: 'notices.already-handled' }));
      expect(notices.rows).toHaveLength(1);
    });

    it(`keeps the newest ${NOTICES_PER_CUSTOMER} notices of a buyer per kind`, async () => {
      await record({ update: 'seller-replied' });
      for (let n = 0; n <= NOTICES_PER_CUSTOMER; n += 1) await record();
      const held = notices.rows.filter((row) => row.kind === CUSTOMER_REVIEW_HELD);
      expect(held).toHaveLength(NOTICES_PER_CUSTOMER);
      // Another kind is not pushed out by a flood of one.
      expect(notices.rows.filter((row) => row.kind === CUSTOMER_REVIEW_REPLIED)).toHaveLength(1);
    });

    it('is system-only', async () => {
      await expectSystemOnly(code, (context) =>
        new RecordCustomerNotice(gate, deps).execute(context, {
          delivery: delivery(1),
          item: item(),
        }),
      );
    });
  });

  describe('reading', () => {
    beforeEach(async () => {
      await record({ update: 'held' });
      clock.advance(Temporal.Duration.from({ minutes: 5 }));
      await record({ update: 'hidden', reason: 'spam' });
      await record({ accountId: BUYER_B, update: 'seller-replied' });
    });

    it('shows a buyer their own notices, newest first, and nobody else’s', async () => {
      const result = await list(buyer(BUYER_A));
      expect(result.ok && result.value.items.map((view) => [view.kind, view.params])).toEqual([
        [CUSTOMER_REVIEW_HIDDEN, { reviewId: REVIEW, productId: PRODUCT, reason: 'spam' }],
        [CUSTOMER_REVIEW_HELD, { reviewId: REVIEW, productId: PRODUCT }],
      ]);
      expect(result.ok && result.value.items.every((view) => view.customerShortName === null)).toBe(
        true,
      );
      const theirs = await list(buyer(BUYER_B));
      expect(theirs.ok && theirs.value.items.map((view) => view.kind)).toEqual([
        CUSTOMER_REVIEW_REPLIED,
      ]);
      // Another Market's buyer with the same id sees nothing of this Market.
      expect(await list(buyer(BUYER_A, other))).toEqual(ok({ items: [], next: null }));
    });

    it('counts the unread and rings nothing', async () => {
      expect(await count(buyer(BUYER_A))).toEqual(ok({ unread: 2, newest: null }));
    });

    it('marks one, then all, read for the buyer only', async () => {
      const page = await list(buyer(BUYER_A), 'all');
      const first = page.ok ? page.value.items[0]!.id : null;
      expect(await mark(buyer(BUYER_A), { id: first })).toEqual(ok({ marked: 1 }));
      expect(await count(buyer(BUYER_A))).toEqual(ok({ unread: 1, newest: null }));
      // Another buyer cannot mark (or learn of) it.
      expect(await mark(buyer(BUYER_B), { id: first })).toEqual(
        expect.objectContaining({ ok: false, error: { code: 'notifications.notice-not-found' } }),
      );
      expect(await mark(buyer(BUYER_A), { all: true })).toEqual(ok({ marked: 1 }));
      expect(await count(buyer(BUYER_A))).toEqual(ok({ unread: 0, newest: null }));
      expect(await count(buyer(BUYER_B))).toEqual(ok({ unread: 1, newest: null }));
    });

    it('refuses an acting-as session', async () => {
      const context = buyer(BUYER_A);
      const acting = {
        ...context,
        actor: { ...context.actor, actingAs: { adminAccountId: id<'Account'>(0xad) } },
      } as unknown as CallContext;
      expect(await list(acting)).toEqual(expect.objectContaining({ ok: false }));
      expect(await count(acting)).toEqual(expect.objectContaining({ ok: false }));
      expect(await mark(acting, { all: true })).toEqual(expect.objectContaining({ ok: false }));
    });

    it("never shows a seller member or an admin a buyer's notice", async () => {
      const member = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: BUYER_A,
          sessionId: id<'Session'>(0x62),
          sellerId: id<'Seller'>(0x5a),
        }),
        'notice-member-0001',
      );
      deps = {
        ...deps,
        authorisation: { check: () => Promise.resolve({ allowed: true }) },
      };
      expect(await list(member, 'all')).toEqual(ok({ items: [], next: null }));
    });
  });
});
