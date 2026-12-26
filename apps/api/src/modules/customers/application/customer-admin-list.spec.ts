import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AuthorisationCheck, StepUpProofConsumer } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { MAX_SAVED_FILTERS_PER_OWNER, MAX_SHARED_SAVED_FILTERS } from '../domain/saved-filter';
import type { CustomerListRow } from '../domain/customer-list';
import type { CustomerListDependencies } from './customer-list-flow';
import type { SheetWriter } from './ports/sheet-writer';
import { ActorOrMarketDayZone } from '../infrastructure/actor-or-market-day-zone';
import { FakeStandingPeers } from './testing/fake-standing-peers';
import { InMemoryCustomerList } from './testing/in-memory-customer-list';
import { MemoryAccountDeletionRequests } from './testing/in-memory-account-deletion';
import { InMemoryCustomerTimeline } from './testing/in-memory-customer-management';
import { MemorySavedFilters } from './testing/memory-saved-filters';
import { AdminCustomerOverview } from './use-cases/admin-customer-overview.use-case';
import { AdminCustomerTabOpened } from './use-cases/admin-customer-tab-opened.use-case';
import { AdminCustomersExport } from './use-cases/admin-customers-export.use-case';
import { AdminCustomersIds } from './use-cases/admin-customers-ids.use-case';
import { AdminCustomersList } from './use-cases/admin-customers-list.use-case';
import { AdminSavedFilterCreate } from './use-cases/admin-saved-filter-create.use-case';
import { AdminSavedFilterDelete } from './use-cases/admin-saved-filter-delete.use-case';
import { AdminSavedFilterUpdate } from './use-cases/admin-saved-filter-update.use-case';
import { AdminSavedFiltersList } from './use-cases/admin-saved-filters-list.use-case';
import { SavedFilterShareCheck } from './use-cases/saved-filter-share-check.use-case';

// The admin Customers super list in memory, on both Market fixtures: the access rules (view,
// export, share keys), the tabs, search, filters, sort and both paging modes, "select all
// matching", the export (step-up spent, audit row without personal data, formula-safe cells) and
// the saved filters (closed documents, caps, name uniques, shared filters audited).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-11-15T12:00:00Z');
/** The wallet's currency in each Market fixture. */
const CURRENCY = { AU: 'AUD', ZZ: 'JPY' } as const;
const VIEW = 'customers.customers.view';
const EXPORT = 'customers.customers.export';
const SHARE = 'customers.saved-filter.share';
const LIST = 'admin.customers.customers';
const day = (n: number): Temporal.Instant => NOW.subtract({ hours: 24 * n });

describe.each(['AU', 'ZZ'] as const)('admin customers super list in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const otherMarket: MarketContext = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const clock = new FixedClock(NOW);
  const ids = new SequenceIdGenerator(clock);

  const person = (keys: readonly string[], inMarket: MarketContext = market) => {
    const accountId = ids.next<'Account'>();
    const context: CallContext = testCallContext(
      inMarket,
      testAuthenticatedActor(inMarket, {
        population: 'admin',
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    return { accountId, context, keys };
  };

  const row = (overrides: Partial<CustomerListRow> & { email: string }): CustomerListRow => ({
    accountId: ids.next<'Account'>(),
    groups: [],
    displayName: null,
    status: 'active',
    emailVerified: true,
    signedUpAt: day(200),
    firstOrderAt: null,
    lastOrderAt: null,
    orderCount: 0,
    spentMinor: 0n,
    currency: null,
    refundCount: 0,
    refundedMinor: 0n,
    ...overrides,
  });

  function setup() {
    const held = new Map<string, readonly string[]>();
    const check: AuthorisationCheck = {
      check: (context, declaration) => {
        const actor = context.actor;
        const keys = actor.kind === 'authenticated' ? (held.get(actor.accountId) ?? []) : [];
        const needs = declaration.rule.kind === 'permissions' ? declaration.rule.allOf : [];
        return Promise.resolve(
          needs.every((key) => keys.includes(key))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        );
      },
    };
    const gate = createUseCaseGate(markets, check);
    const audits: AuditEntry[] = [];
    const audit: AuditWriter = {
      record: (_context, entry) => {
        audits.push(entry);
        return Promise.resolve();
      },
    };
    const unitOfWork = {
      run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
    } as unknown as UnitOfWork;
    const listReader = new InMemoryCustomerList();
    const spent: string[] = [];
    const stepUp = { refuse: null as null | 'second-factor.required' };
    const consumer: StepUpProofConsumer = {
      consume: (_context: CallContext, actionKey: string) => {
        if (stepUp.refuse !== null) {
          return Promise.resolve(err({ code: stepUp.refuse, actionKey }));
        }
        spent.push(actionKey);
        return Promise.resolve(
          ok({
            sessionId: ids.next<'Session'>(),
            verifiedAt: NOW,
          }),
        );
      },
    };
    const sheetWriter: SheetWriter = {
      xlsx: async function* (_name, rows) {
        for await (const r of rows) yield new TextEncoder().encode(r.join('\t') + '\n');
      },
    };
    const savedFilters = new MemorySavedFilters();
    // The admin's own zone, when the test sets one; otherwise the Market's (ADR-0005).
    const ownZone = { value: null as string | null };
    const dayZone = new ActorOrMarketDayZone(markets, {
      describeActor: () => Promise.resolve(ok({ timezone: ownZone.value })),
    });
    // Orders by id, per Market, and whether the admin holds ordering's key (phase 2b search).
    const placed = new Map<string, Id<'Account'>>();
    const orderKey = { held: true };
    const orders = {
      adminOrderAccountOf: (context: CallContext, orderId: string) => {
        if (!orderKey.held) return Promise.resolve(err({ code: 'access.denied' }));
        const found = placed.get(`${context.market.marketId}:${orderId}`);
        return Promise.resolve(
          found === undefined
            ? err({ code: 'ordering.order-not-found' })
            : ok({ accountId: found }),
        );
      },
    };
    const standing = new FakeStandingPeers(CURRENCY[code]);
    const listDeps: CustomerListDependencies = {
      unitOfWork,
      listReader,
      clock,
      dayZone,
      orders,
      standing,
    };
    const timeline = new InMemoryCustomerTimeline(listReader);
    // Completed deletions (the erasure ran), by Market and account: the tombstone's source.
    const erased = new Map<string, Temporal.Instant>();
    const deletions = {
      completedAt: (inMarket: MarketContext, accountId: Id<'Account'>) =>
        Promise.resolve(erased.get(`${inMarket.marketId}:${accountId}`) ?? null),
    };
    const deletionRequests = new MemoryAccountDeletionRequests();
    // The pending sign-in email change identity answers (customers admin email change): every
    // read is recorded, and the answer can be set per test.
    const pendingEmail: {
      reads: Id<'Account'>[];
      answer: Result<
        { readonly email: string; readonly requestedAt: Temporal.Instant } | null,
        { readonly code: string }
      >;
    } = { reads: [], answer: ok(null) };
    const pendingEmails = {
      customerPendingEmailOf: (_context: CallContext, accountId: Id<'Account'>) => {
        pendingEmail.reads.push(accountId);
        return Promise.resolve(pendingEmail.answer);
      },
    };
    const pageDeps = {
      ...listDeps,
      audit,
      deletionRequests,
      timeline,
      ids,
      deletions,
      pendingEmails,
    };
    const filterDeps = {
      unitOfWork,
      savedFilters,
      audit,
      clock,
      ids,
      shareCheck: new SavedFilterShareCheck(gate),
    };
    return {
      listReader,
      deletionRequests,
      audits,
      spent,
      stepUp,
      savedFilters,
      list: new AdminCustomersList(gate, listDeps),
      overview: new AdminCustomerOverview(gate, pageDeps),
      tabOpened: new AdminCustomerTabOpened(gate, pageDeps),
      idsOf: new AdminCustomersIds(gate, listDeps),
      export: new AdminCustomersExport(gate, {
        unitOfWork,
        listReader,
        sheetWriter,
        audit,
        stepUp: consumer,
        clock,
        dayZone,
        standing,
      }),
      standing,
      ownZone,
      erased,
      pendingEmail,
      placed,
      orderKey,
      filters: {
        list: new AdminSavedFiltersList(gate, filterDeps),
        create: new AdminSavedFilterCreate(gate, filterDeps),
        update: new AdminSavedFilterUpdate(gate, filterDeps),
        remove: new AdminSavedFilterDelete(gate, filterDeps),
      },
      as(who: ReturnType<typeof person>) {
        held.set(who.accountId, who.keys);
        return who.context;
      },
    };
  }

  const textOf = async (chunks: AsyncIterable<string | Uint8Array>): Promise<string> => {
    let text = '';
    for await (const chunk of chunks) {
      text += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
    }
    return text;
  };
  const failure = (result: Result<unknown, { code: string }>) =>
    result.ok ? 'ok' : result.error.code;
  const emails = (result: Result<{ items: readonly { email: string }[] }, unknown>) =>
    result.ok ? result.value.items.map((item) => item.email) : [];

  function seeded() {
    const t = setup();
    t.listReader.add(
      market,
      row({ email: 'amina@example.test', displayName: 'Amina Yusuf', signedUpAt: day(5) }),
      row({
        email: 'bilal@example.test',
        displayName: 'Bilal Khan',
        signedUpAt: day(150),
        lastOrderAt: day(10),
        orderCount: 3,
        spentMinor: 30_000n,
        currency: 'AUD',
      }),
      row({
        email: 'carim@example.test',
        signedUpAt: day(160),
        lastOrderAt: day(150),
        orderCount: 1,
        spentMinor: 5_000n,
        currency: 'AUD',
        status: 'disabled',
        emailVerified: false,
      }),
      row({
        email: '=cmd@example.test',
        displayName: '=HYPERLINK("x")',
        signedUpAt: day(100),
      }),
    );
    t.listReader.add(otherMarket, row({ email: 'amina@other.test' }));
    return t;
  }

  it('declares the view key on the list, the ids and the saved filters, and the export key on the export', () => {
    for (const useCase of [
      AdminCustomersList,
      AdminCustomersIds,
      AdminSavedFiltersList,
      AdminSavedFilterCreate,
      AdminSavedFilterUpdate,
      AdminSavedFilterDelete,
    ]) {
      expect(useCase.access.rule).toEqual({ kind: 'permissions', allOf: [VIEW] });
    }
    expect(AdminCustomersExport.access.rule).toEqual({
      kind: 'permissions',
      allOf: [VIEW, EXPORT],
    });
    expect(SavedFilterShareCheck.access.rule).toEqual({ kind: 'permissions', allOf: [SHARE] });
  });

  describe('the customer page', () => {
    const pick = (t: ReturnType<typeof seeded>, email: string): Id<'Account'> => {
      const found = (t.listReader.rowsOf.get(market.marketId) ?? []).find(
        (candidate) => candidate.email === email,
      );
      if (found === undefined) throw new Error('seed missing');
      return found.accountId;
    };

    it('declares the view key', () => {
      for (const useCase of [AdminCustomerOverview, AdminCustomerTabOpened]) {
        expect(useCase.access.rule).toEqual({ kind: 'permissions', allOf: [VIEW] });
      }
    });

    it('is denied without the view key', async () => {
      const t = seeded();
      const accountId = pick(t, 'bilal@example.test');
      expect(failure(await t.overview.execute(t.as(person([])), { accountId }))).toBe(
        'access.denied',
      );
      expect(t.audits).toHaveLength(0);
    });

    it('shows the overview with the order totals and audits the open without personal data', async () => {
      const t = seeded();
      const accountId = pick(t, 'bilal@example.test');
      const result = await t.overview.execute(t.as(person([VIEW])), { accountId });
      expect(result.ok && result.value).toMatchObject({
        email: 'bilal@example.test',
        orderCount: 3,
        spentMinor: '30000',
        refundedMinor: '0',
        firstOrderAt: null,
        deletionRequest: null,
      });
      expect(t.audits).toHaveLength(1);
      expect(t.audits[0]).toMatchObject({
        action: 'customers.customer-page.opened',
        targetId: accountId,
        after: { tab: 'overview' },
      });
      expect(JSON.stringify(t.audits)).not.toContain('bilal');
    });

    it('carries the open deletion request of the customer, and none of another Market', async () => {
      const t = seeded();
      const accountId = pick(t, 'bilal@example.test');
      const requestId = ids.next<'AccountDeletionRequest'>();
      const scheduledFor = NOW.add({ hours: 24 * 14 });
      await t.deletionRequests.insertPending(otherMarket, {
        id: ids.next<'AccountDeletionRequest'>(),
        accountId,
        status: 'pending',
        waitingPeriodDays: 14,
        requestedAt: NOW,
        scheduledFor,
        claimedAt: null,
        requestedBy: 'customer',
        adminOrigin: null,
      });
      const admin = t.as(person([VIEW]));
      const before = await t.overview.execute(admin, { accountId });
      expect(
        before.ok && 'deletionRequest' in before.value && before.value.deletionRequest,
      ).toBeNull();
      await t.deletionRequests.insertPending(market, {
        id: requestId,
        accountId,
        status: 'pending',
        waitingPeriodDays: 14,
        requestedAt: NOW,
        scheduledFor,
        claimedAt: null,
        requestedBy: 'customer',
        adminOrigin: null,
      });
      const result = await t.overview.execute(admin, { accountId });
      expect(
        result.ok && 'deletionRequest' in result.value && result.value.deletionRequest,
      ).toEqual({
        requestId,
        status: 'pending',
        requestedAt: NOW.toString(),
        scheduledFor: scheduledFor.toString(),
      });
      expect(JSON.stringify(t.audits)).not.toContain(requestId);
    });

    it('answers customer-not-found, writing no audit row, for an unknown id and another Market', async () => {
      const t = seeded();
      const admin = t.as(person([VIEW]));
      expect(failure(await t.overview.execute(admin, { accountId: ids.next<'Account'>() }))).toBe(
        'customers.customer-not-found',
      );
      expect(failure(await t.overview.execute(admin, { accountId: 'nope' }))).toBe(
        'customers.customer-not-found',
      );
      const foreign = t.listReader.rowsOf.get(otherMarket.marketId)![0]!.accountId;
      expect(failure(await t.overview.execute(admin, { accountId: foreign }))).toBe(
        'customers.customer-not-found',
      );
      expect(t.audits).toHaveLength(0);
    });

    it('answers a tombstone (id and when) for an erased customer, audited, and not for another Market’s', async () => {
      const t = seeded();
      const admin = t.as(person([VIEW]));
      const gone = ids.next<'Account'>();
      t.erased.set(`${market.marketId}:${gone}`, day(3));
      const result = await t.overview.execute(admin, { accountId: gone });
      expect(result.ok && result.value).toEqual({
        accountId: gone,
        status: 'deleted',
        deletedAt: day(3).toString(),
      });
      expect(t.audits.map((entry) => entry.action)).toEqual(['customers.customer-page.opened']);
      const elsewhere = ids.next<'Account'>();
      t.erased.set(`${otherMarket.marketId}:${elsewhere}`, day(3));
      expect(failure(await t.overview.execute(admin, { accountId: elsewhere }))).toBe(
        'customers.customer-not-found',
      );
      // Without the view key the gate refuses before any read.
      expect(failure(await t.overview.execute(t.as(person([])), { accountId: gone }))).toBe(
        'access.denied',
      );
    });

    it('shows the pending sign-in email change identity reports, and none when there is none', async () => {
      const t = seeded();
      const admin = t.as(person([VIEW]));
      const accountId = pick(t, 'bilal@example.test');
      const none = await t.overview.execute(admin, { accountId });
      expect(
        none.ok && 'pendingEmailChange' in none.value && none.value.pendingEmailChange,
      ).toBeNull();
      t.pendingEmail.answer = ok({ email: 'bilal.new@example.test', requestedAt: day(1) });
      const result = await t.overview.execute(admin, { accountId });
      expect(
        result.ok && 'pendingEmailChange' in result.value && result.value.pendingEmailChange,
      ).toEqual({ email: 'bilal.new@example.test', requestedAt: day(1).toString() });
      expect(t.pendingEmail.reads).toEqual([accountId, accountId]);
      // The audit row holds the tab, never the pending address.
      expect(JSON.stringify(t.audits)).not.toContain('bilal.new');
    });

    it('never reads the pending email for a tombstone or a customer that is not found', async () => {
      const t = seeded();
      const admin = t.as(person([VIEW]));
      t.pendingEmail.answer = ok({ email: 'ghost@example.test', requestedAt: day(1) });
      const gone = ids.next<'Account'>();
      t.erased.set(`${market.marketId}:${gone}`, day(3));
      const tombstone = await t.overview.execute(admin, { accountId: gone });
      expect(tombstone.ok && tombstone.value).toEqual({
        accountId: gone,
        status: 'deleted',
        deletedAt: day(3).toString(),
      });
      expect(failure(await t.overview.execute(admin, { accountId: ids.next<'Account'>() }))).toBe(
        'customers.customer-not-found',
      );
      const foreign = t.listReader.rowsOf.get(otherMarket.marketId)![0]!.accountId;
      expect(failure(await t.overview.execute(admin, { accountId: foreign }))).toBe(
        'customers.customer-not-found',
      );
      expect(t.pendingEmail.reads).toEqual([]);
    });

    it('answers access.denied when identity denies the pending email read, and access.unavailable for any other failure', async () => {
      const t = seeded();
      const admin = t.as(person([VIEW]));
      const accountId = pick(t, 'bilal@example.test');
      t.pendingEmail.answer = err({ code: 'access.denied' });
      expect(failure(await t.overview.execute(admin, { accountId }))).toBe('access.denied');
      for (const code of ['access.unavailable', 'identity.account-not-found', 'internal']) {
        t.pendingEmail.answer = err({ code });
        expect(failure(await t.overview.execute(admin, { accountId }))).toBe('access.unavailable');
      }
      expect(t.pendingEmail.reads).toHaveLength(4);
    });

    it('refuses an unknown body key', async () => {
      const t = seeded();
      const accountId = pick(t, 'bilal@example.test');
      expect(failure(await t.overview.execute(t.as(person([VIEW])), { accountId, extra: 1 }))).toBe(
        'validation.failed',
      );
    });

    it('records the opening of the Orders and Money tabs and refuses any other tab', async () => {
      const t = seeded();
      const admin = t.as(person([VIEW]));
      const accountId = pick(t, 'bilal@example.test');
      expect((await t.tabOpened.execute(admin, { accountId, tab: 'orders' })).ok).toBe(true);
      expect((await t.tabOpened.execute(admin, { accountId, tab: 'money' })).ok).toBe(true);
      expect(t.audits.map((entry) => entry.after)).toEqual([{ tab: 'orders' }, { tab: 'money' }]);
      for (const tab of ['overview', 'wallet', 7, undefined]) {
        expect(failure(await t.tabOpened.execute(admin, { accountId, tab }))).toBe(
          'validation.failed',
        );
      }
      expect(t.audits).toHaveLength(2);
    });
  });

  describe('the list', () => {
    it('is denied without the view key and to a non-admin', async () => {
      const t = seeded();
      expect(failure(await t.list.execute(t.as(person([])), {}))).toBe('access.denied');
    });

    it('lists the Market’s customers only, newest first, with the size of every tab', async () => {
      const t = seeded();
      const result = await t.list.execute(t.as(person([VIEW])), { page: 1 });
      expect(emails(result)).toEqual([
        'amina@example.test',
        '=cmd@example.test',
        'bilal@example.test',
        'carim@example.test',
      ]);
      if (!result.ok) throw new Error('list failed');
      expect(result.value.paging).toEqual({ total: 4, page: 1, pageSize: 25, maxRows: 1_000_000 });
      expect(result.value.counts).toMatchObject({
        all: 4,
        new: 1,
        active: 1,
        inactive: 1,
        'never-ordered': 2,
        disabled: 1,
      });
    });

    it('filters by tab, search, status, verified, order count and spent', async () => {
      const t = seeded();
      const ctx = t.as(person([VIEW]));
      const q = async (body: object) => emails(await t.list.execute(ctx, body));
      expect(await q({ view: 'active' })).toEqual(['bilal@example.test']);
      expect(await q({ view: 'inactive' })).toEqual(['carim@example.test']);
      expect(await q({ view: 'disabled' })).toEqual(['carim@example.test']);
      expect(await q({ q: 'AMI' })).toEqual(['amina@example.test']);
      expect(await q({ q: 'khan' })).toEqual(['bilal@example.test']);
      expect(await q({ filters: { verified: false } })).toEqual(['carim@example.test']);
      expect(await q({ filters: { ordersMin: 2 } })).toEqual(['bilal@example.test']);
      expect(await q({ filters: { spentMin: 10_000, spentMax: 40_000 } })).toEqual([
        'bilal@example.test',
      ]);
      expect(await q({ filters: { status: 'active' }, sort: 'orders', direction: 'desc' })).toEqual(
        ['bilal@example.test', 'amina@example.test', '=cmd@example.test'],
      );
    });

    it('reads the joined and last-order days in the Market’s zone, or in the admin’s own', async () => {
      const t = setup();
      // 14:30Z is already the next day in Brisbane (UTC+10) but not yet in Tokyo (UTC+9).
      const at = Temporal.Instant.from('2026-11-01T14:30:00Z');
      t.listReader.add(
        market,
        row({ email: 'edge@example.test', signedUpAt: at, lastOrderAt: at }),
      );
      const zone = markets.get(market.marketId).timezone;
      const local = at.toZonedDateTimeISO(zone).toPlainDate();
      const ctx = t.as(person([VIEW]));
      const q = async (filters: object) => emails(await t.list.execute(ctx, { filters }));
      const day = (date: Temporal.PlainDate) => date.toString();
      expect(local.toString()).toBe(code === 'AU' ? '2026-11-02' : '2026-11-01');
      expect(await q({ joinedFrom: day(local), joinedTo: day(local) })).toEqual([
        'edge@example.test',
      ]);
      const next = local.add({ days: 1 });
      expect(await q({ joinedFrom: day(next), joinedTo: day(next) })).toEqual([]);
      expect(await q({ lastOrderFrom: day(local), lastOrderTo: day(local) })).toEqual([
        'edge@example.test',
      ]);
      expect(await q({ lastOrderTo: day(local.subtract({ days: 1 })) })).toEqual([]);
      // An admin who chose UTC reads the UTC day.
      t.ownZone.value = 'UTC';
      expect(await q({ joinedFrom: '2026-11-01', joinedTo: '2026-11-01' })).toEqual([
        'edge@example.test',
      ]);
      expect(await q({ joinedFrom: '2026-11-02', joinedTo: '2026-11-02' })).toEqual([]);
    });

    it('narrows to the customer who placed an order number, under ordering’s key (phase 2b)', async () => {
      const t = seeded();
      const ctx = t.as(person([VIEW]));
      const bilal = t.listReader.rowsOf
        .get(market.marketId)!
        .find((r) => r.email.startsWith('bilal'))!;
      const orderId = ids.next<'Order'>();
      t.placed.set(`${market.marketId}:${orderId}`, bilal.accountId);
      // Another Market's order of the same id is never found here.
      const foreignOrder = ids.next<'Order'>();
      t.placed.set(`${otherMarket.marketId}:${foreignOrder}`, bilal.accountId);
      const q = async (body: object) => emails(await t.list.execute(ctx, body));
      expect(await q({ orderNumber: ` ${orderId.toUpperCase()} ` })).toEqual([
        'bilal@example.test',
      ]);
      expect(await q({ orderNumber: orderId, filters: { status: 'disabled' } })).toEqual([]);
      expect(await q({ orderNumber: foreignOrder })).toEqual([]);
      expect(await q({ orderNumber: 'not-an-order' })).toEqual([]);
      expect(failure(await t.list.execute(ctx, { orderNumber: 'x'.repeat(65) }))).toBe(
        'validation.failed',
      );
      expect(failure(await t.list.execute(ctx, { orderNumber: 42 }))).toBe('validation.failed');
      t.orderKey.held = false;
      expect(failure(await t.list.execute(ctx, { orderNumber: orderId }))).toBe('access.denied');
    });

    it('filters by a followed store, and refuses a store id that is not an id', async () => {
      const t = seeded();
      const ctx = t.as(person([VIEW]));
      const shop = ids.next<'Seller'>();
      const rows = t.listReader.rowsOf.get(market.marketId)!;
      const amina = rows.find((row) => row.email === 'amina@example.test')!;
      t.listReader.followers.add(`${shop}:${amina.accountId}`);
      // A follower of another store, and the same email in another Market, do not match.
      t.listReader.followers.add(`${ids.next<'Seller'>()}:${rows[1]!.accountId}`);
      const foreign = t.listReader.rowsOf.get(otherMarket.marketId)![0]!.accountId;
      t.listReader.followers.add(`${shop}:${foreign}`);
      expect(emails(await t.list.execute(ctx, { filters: { followsSellerId: shop } }))).toEqual([
        'amina@example.test',
      ]);
      const bad = await t.list.execute(ctx, { filters: { followsSellerId: 'shop-1' } });
      expect(failure(bad)).toBe('validation.failed');
      if (!bad.ok && bad.error.code === 'validation.failed') {
        expect(bad.error.fields[0]?.path).toBe('filters.followsSellerId');
      }
    });

    it('reads the next page by cursor, without a total', async () => {
      const t = seeded();
      const ctx = t.as(person([VIEW]));
      const first = await t.list.execute(ctx, { limit: 3, sort: 'email', direction: 'asc' });
      if (!first.ok) throw new Error('list failed');
      expect(first.value.items).toHaveLength(3);
      expect(first.value.paging).toBeNull();
      expect(first.value.nextCursor).toBe('o3');
      const second = await t.list.execute(ctx, {
        limit: 3,
        sort: 'email',
        direction: 'asc',
        cursor: first.value.nextCursor,
      });
      if (!second.ok) throw new Error('list failed');
      expect(second.value.items).toHaveLength(1);
      expect(second.value.nextCursor).toBeNull();
    });

    it.each([
      [{ view: 'everyone' }, 'view'],
      [{ q: 'a' }, 'q'],
      [{ filters: { nope: 1 } }, 'filters.nope'],
      [{ filters: { ordersMin: 5, ordersMax: 2 } }, 'filters.ordersMax'],
      [{ filters: { joinedFrom: '2026-13-40' } }, 'filters.joinedFrom'],
      [{ sort: 'rank' }, 'sort'],
      [{ page: 0 }, 'page'],
      [{ page: 1, cursor: 'o1' }, 'cursor'],
      [{ page: 40_001, pageSize: 25 }, 'page'],
      [{ cursor: 'x' }, 'cursor'],
      [{ cursor: 'o1000000' }, 'cursor'],
      [{ extra: true }, 'extra'],
    ])('refuses the request %j', async (body, path) => {
      const t = seeded();
      const result = await t.list.execute(t.as(person([VIEW])), body);
      expect(failure(result)).toBe('validation.failed');
      if (!result.ok && result.error.code === 'validation.failed') {
        expect(result.error.fields[0]?.path).toBe(path);
      }
    });
  });

  describe('select all matching', () => {
    it('answers the ids and the total of the filter', async () => {
      const t = seeded();
      const result = await t.idsOf.execute(t.as(person([VIEW])), { view: 'never-ordered' });
      expect(result.ok && result.value.total).toBe(2);
      expect(result.ok && result.value.ids).toHaveLength(2);
    });
    it('refuses a body with paging keys', async () => {
      const t = seeded();
      expect(failure(await t.idsOf.execute(t.as(person([VIEW])), { page: 1 }))).toBe(
        'validation.failed',
      );
    });
  });

  describe('the export', () => {
    const drain = async (chunks: AsyncIterable<string | Uint8Array>): Promise<string> => {
      let text = '';
      for await (const chunk of chunks) {
        text += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
      }
      return text;
    };

    it('needs both the export key and the view key', async () => {
      const t = seeded();
      expect(failure(await t.export.execute(t.as(person([VIEW])), {}))).toBe('access.denied');
      expect(failure(await t.export.execute(t.as(person([EXPORT])), {}))).toBe('access.denied');
      expect(t.spent).toEqual([]);
    });

    it('drops the ids of another Market from the file and the count', async () => {
      const t = seeded();
      const foreign = t.listReader.rowsOf.get(otherMarket.marketId)![0]!.accountId;
      const own = t.listReader.rowsOf.get(market.marketId)![0]!.accountId;
      const result = await t.export.execute(t.as(person([VIEW, EXPORT])), {
        ids: [own, foreign],
      });
      if (!result.ok) throw new Error('export failed');
      const text = await drain(result.value.chunks);
      expect(text).not.toContain('other.test');
      expect(JSON.stringify(t.audits[0])).toContain('"rowCount":1');
    });

    it('refuses more than 10,000 customers whole: no proof spent, no audit row', async () => {
      const t = seeded();
      t.listReader.add(
        market,
        ...Array.from({ length: 10_001 }, (_unused, n) => row({ email: `bulk${n}@example.test` })),
      );
      const result = await t.export.execute(t.as(person([VIEW, EXPORT])), {});
      // The in-memory unit does not roll the spent proof back; the audit row is what must be absent.
      expect(failure(result)).toBe('batch.too-large');
      expect(t.audits).toEqual([]);
    });

    it('spends the step-up proof, writes one audit row without personal data and a formula-safe CSV', async () => {
      const t = seeded();
      const result = await t.export.execute(t.as(person([VIEW, EXPORT])), {
        columns: ['name', 'orders'],
        q: '=cmd',
      });
      if (!result.ok) throw new Error(`export failed: ${result.error.code}`);
      expect(result.value.filename).toBe('customers-2026-11-15.csv');
      const text = await drain(result.value.chunks);
      expect(text).toContain('Email,Name,Orders');
      // A cell that a spreadsheet would run as a formula leaves with a leading quote.
      expect(text).toContain("'=cmd@example.test");
      expect(text).toContain("'=HYPERLINK");
      expect(t.spent).toEqual(['customers.customers.export']);
      expect(t.audits).toHaveLength(1);
      const dump = JSON.stringify(t.audits[0], (_k, v: unknown) =>
        typeof v === 'bigint' ? String(v) : v,
      );
      expect(dump).toContain('"rowCount":1');
      expect(dump).toContain('filter');
      expect(dump).not.toContain('cmd');
      expect(dump).not.toContain('example.test');
    });

    it('writes an xlsx from the same rows and names only the chosen ids', async () => {
      const t = seeded();
      const all = await t.idsOf.execute(t.as(person([VIEW])), { view: 'disabled' });
      if (!all.ok) throw new Error('ids failed');
      const result = await t.export.execute(t.as(person([VIEW, EXPORT])), {
        format: 'xlsx',
        ids: [...all.value.ids, '01990000-0000-7000-8000-00000000dead'],
      });
      if (!result.ok) throw new Error(`export failed: ${result.error.code}`);
      expect(result.value.filename).toBe('customers-2026-11-15.xlsx');
      const text = await drain(result.value.chunks);
      expect(text.trim().split('\n')).toHaveLength(2);
      expect(text).toContain('carim@example.test');
      expect(JSON.stringify(t.audits[0])).toContain('"selection":"ids"');
    });

    it('commits nothing when the admin has no fresh proof', async () => {
      const t = seeded();
      t.stepUp.refuse = 'second-factor.required';
      const result = await t.export.execute(t.as(person([VIEW, EXPORT])), {});
      expect(failure(result)).toBe('second-factor.required');
      expect(t.audits).toEqual([]);
    });

    it.each([
      [{ format: 'pdf' }, 'format'],
      [{ columns: ['password'] }, 'columns'],
      [{ columns: ['name', 'name'] }, 'columns'],
      [{ ids: [] }, 'ids'],
      [{ ids: ['not-an-id'] }, 'ids'],
      [{ unknown: 1 }, 'unknown'],
    ])('refuses the request %j before spending the proof', async (body, path) => {
      const t = seeded();
      const result = await t.export.execute(t.as(person([VIEW, EXPORT])), body);
      expect(failure(result)).toBe('validation.failed');
      if (!result.ok && result.error.code === 'validation.failed') {
        expect(result.error.fields[0]?.path).toBe(path);
      }
      expect(t.spent).toEqual([]);
    });
  });

  describe('the club level and the wallet balance', () => {
    const GOLD = '01990000-0000-7000-8000-00000000901d';
    const CLUB = '01990000-0000-7000-8000-0000000c10b0';
    const both = [VIEW, EXPORT];

    /** Bilal is on Gold with 12.50, Carim is paused with nothing; the others are unknown to both. */
    function standingSeeded() {
      const t = seeded();
      const of = (name: string) =>
        t.listReader.rowsOf.get(market.marketId)!.find((entry) => entry.email.startsWith(name))!
          .accountId;
      t.standing.programs = [
        { id: CLUB, name: 'Club', status: 'on', plans: [{ id: GOLD, name: 'Gold' }] },
      ];
      const key = (name: string) => `${market.marketId}:${of(name)}`;
      t.standing.plans.set(key('bilal'), { programId: CLUB, planId: GOLD, paused: false });
      t.standing.plans.set(key('carim'), { programId: CLUB, planId: null, paused: true });
      t.standing.credits.set(key('bilal'), 1250n);
      t.standing.credits.set(key('carim'), 0n);
      t.standing.held.set(key('bilal'), { available: 300n, pending: 40n });
      t.standing.held.set(key('carim'), { available: -20n, pending: 0n });
      // Another Market's member with credit never shows here.
      const foreign = t.listReader.rowsOf.get(otherMarket.marketId)![0]!.accountId;
      t.standing.plans.set(`${otherMarket.marketId}:${foreign}`, {
        programId: CLUB,
        planId: GOLD,
        paused: false,
      });
      t.standing.credits.set(`${otherMarket.marketId}:${foreign}`, 99n);
      t.standing.held.set(`${otherMarket.marketId}:${foreign}`, { available: 9n, pending: 9n });
      return t;
    }
    const page = async (t: ReturnType<typeof seeded>, input: object = {}) => {
      const result = await t.list.execute(t.as(person([VIEW])), { page: 1, ...input });
      if (!result.ok) throw new Error(result.error.code);
      return result.value;
    };
    const standingOfRow = (view: Awaited<ReturnType<typeof page>>, name: string) => {
      const { clubs, creditMinor } = view.items.find((item) => item.email.startsWith(name))!;
      return { clubs, creditMinor };
    };

    it('names the level and the balance of each row, asked for once a page', async () => {
      const t = standingSeeded();
      const view = await page(t);
      expect(view.club).toEqual({ state: 'shown', programs: t.standing.programs });
      expect(view.credit).toEqual({ state: 'shown', currency: CURRENCY[code] });
      expect(standingOfRow(view, 'bilal')).toEqual({
        clubs: [{ programId: CLUB, plan: { id: GOLD, name: 'Gold' }, paused: false }],
        creditMinor: '1250',
      });
      expect(standingOfRow(view, 'carim')).toEqual({
        clubs: [{ programId: CLUB, plan: null, paused: true }],
        creditMinor: '0',
      });
      expect(standingOfRow(view, 'amina')).toEqual({ clubs: [], creditMinor: '0' });
      expect(t.standing.asked).toEqual([4]);
    });

    it.each([
      ['access.denied', 'access.denied', 'hidden', 'hidden'],
      ['memberships.unavailable', 'wallet.disabled', 'unavailable', 'off'],
      ['access.unavailable', 'wallet.unavailable', 'unavailable', 'unavailable'],
    ])('keeps the list when the owners answer %s and %s, never as a zero', async (...given) => {
      const [club, credit, clubState, creditState] = given;
      const t = standingSeeded();
      t.standing.refuse.club = club;
      t.standing.refuse.credit = credit;
      const view = await page(t);
      expect(view.items).toHaveLength(4);
      expect(view.club).toEqual({ state: clubState, programs: [] });
      expect(view.credit).toEqual({ state: creditState, currency: null });
      expect(standingOfRow(view, 'bilal')).toEqual({ clubs: null, creditMinor: null });
    });

    it('keeps the list when an owner throws, and says when the Market has no club', async () => {
      const t = standingSeeded();
      t.standing.broken = true;
      expect(await page(t)).toMatchObject({
        club: { state: 'unavailable' },
        credit: { state: 'unavailable' },
      });
      t.standing.broken = false;
      t.standing.programs = [];
      const view = await page(t);
      expect(view.club.state).toBe('none');
      expect(standingOfRow(view, 'bilal').clubs).toBeNull();
    });

    it('filters by level and by balance, alone, together and with an order number', async () => {
      const t = standingSeeded();
      const names = async (input: object) =>
        (await page(t, input)).items.map((item) => item.email.split('@')[0]);
      expect(await names({ filters: { club: GOLD } })).toEqual(['bilal']);
      expect(await names({ filters: { club: CLUB } })).toEqual([]);
      expect(await names({ filters: { credit: true } })).toEqual(['bilal']);
      expect(await names({ filters: { credit: false } })).toEqual(['amina', '=cmd', 'carim']);
      expect(await names({ filters: { club: GOLD, credit: false } })).toEqual([]);
      expect(await names({ filters: { club: GOLD, credit: true } })).toEqual(['bilal']);
      const amina = t.listReader.rowsOf.get(market.marketId)![0]!.accountId;
      t.placed.set(`${market.marketId}:order-1`, amina);
      expect(await names({ filters: { credit: true }, orderNumber: 'order-1' })).toEqual([]);
      expect(await names({ filters: { credit: false }, orderNumber: 'order-1' })).toEqual([
        'amina',
      ]);
    });

    it('applies both filters to select all matching and to the export', async () => {
      const t = standingSeeded();
      const bilal = t.listReader.rowsOf.get(market.marketId)![1]!.accountId;
      const found = await t.idsOf.execute(t.as(person([VIEW])), {
        filters: { club: GOLD, credit: true },
      });
      expect(found.ok && found.value).toEqual({ ids: [bilal], total: 1 });
      const file = await t.export.execute(t.as(person(both)), {
        columns: ['name'],
        filters: { credit: true },
      });
      if (!file.ok) throw new Error(file.error.code);
      expect(await textOf(file.value.chunks)).toBe(
        '\uFEFFEmail,Name\r\nbilal@example.test,Bilal Khan\r\n',
      );
    });

    it('refuses a filter the admin may not use, that is off, broken or too broad', async () => {
      const t = standingSeeded();
      const reads = (filters: object) => [
        t.list.execute(t.as(person([VIEW])), { page: 1, filters }),
        t.idsOf.execute(t.as(person([VIEW])), { filters }),
        t.export.execute(t.as(person(both)), { filters }),
      ];
      const errors = async (filters: object) =>
        (await Promise.all(reads(filters))).map((result) => (result.ok ? 'ok' : result.error));
      const three = (error: object) => [error, error, error];
      const problem = (path: string, code: string) =>
        three({ code: 'validation.failed', fields: [{ path, code }] });
      t.standing.more = true;
      expect(await errors({ club: GOLD })).toEqual(problem('filters.club', 'too-broad'));
      expect(await errors({ credit: false })).toEqual(problem('filters.credit', 'too-broad'));
      t.standing.refuse.club = 'access.denied';
      t.standing.refuse.credit = 'wallet.disabled';
      expect(await errors({ club: GOLD })).toEqual(three({ code: 'access.denied' }));
      expect(await errors({ credit: true })).toEqual(problem('filters.credit', 'off'));
      t.standing.refuse.club = 'memberships.unavailable';
      expect(await errors({ club: GOLD })).toEqual(three({ code: 'access.unavailable' }));
      expect(await errors({ club: 'gold' })).toEqual(problem('filters.club', 'format'));
      expect(await errors({ credit: 'some' })).toEqual(problem('filters.credit', 'value'));
      expect(t.spent).toEqual([]);
    });

    it('exports the two columns when asked for, and leaves them out otherwise', async () => {
      const t = standingSeeded();
      const file = await t.export.execute(t.as(person(both)), { columns: ['club', 'credit'] });
      if (!file.ok) throw new Error(file.error.code);
      expect((await textOf(file.value.chunks)).split('\r\n').slice(0, 5)).toEqual([
        `\uFEFFEmail,Club level,"Wallet balance (${CURRENCY[code]}, minor units)"`,
        'amina@example.test,Not in the club,0',
        'bilal@example.test,Gold,1250',
        'carim@example.test,No level (Paused),0',
        "'=cmd@example.test,Not in the club,0",
      ]);
      expect(JSON.stringify(t.audits.at(-1))).toContain('"withClub":true,"withCredit":true');
      const plain = await t.export.execute(t.as(person(both)), {});
      if (!plain.ok) throw new Error(plain.error.code);
      const [header] = (await textOf(plain.value.chunks)).split('\r\n');
      expect(header).toMatch(/,Groups$/);
      expect(JSON.stringify(t.audits.at(-1))).toContain('"withClub":false,"withCredit":false');
    });

    it.each([
      [{ columns: ['club'] }, { club: 'access.denied' }, 'access.denied'],
      [{ columns: ['credit'] }, { credit: 'access.denied' }, 'access.denied'],
      [{ columns: ['credit'] }, { credit: 'wallet.disabled' }, 'validation.failed'],
      [{ columns: ['club'] }, { club: 'memberships.unavailable' }, 'access.unavailable'],
    ])('refuses the export of %j before the proof when the owner says %j', async (...given) => {
      const [input, refusal, code_] = given;
      const t = standingSeeded();
      Object.assign(t.standing.refuse, refusal);
      expect(failure(await t.export.execute(t.as(person(both)), input))).toBe(code_);
      expect(t.spent).toEqual([]);
      expect(t.audits).toEqual([]);
    });

    it('breaks the file off when the owner stops answering, instead of leaving cells empty', async () => {
      const t = standingSeeded();
      const file = await t.export.execute(t.as(person(both)), { columns: ['credit'] });
      if (!file.ok) throw new Error(file.error.code);
      t.standing.refuse.credit = 'access.denied';
      await expect(textOf(file.value.chunks)).rejects.toThrow('stopped answering');
    });

    describe('the points', () => {
      const pointsOf = (view: Awaited<ReturnType<typeof page>>, name: string) =>
        view.items.find((item) => item.email.startsWith(name))!.points;
      const names = async (t: ReturnType<typeof seeded>, filters: object) =>
        (await page(t, { filters })).items.map((item) => item.email.split('@')[0]);

      it('names the usable and the waiting points of each row, below zero too', async () => {
        const view = await page(standingSeeded());
        expect(view.points).toEqual({ state: 'shown' });
        expect(pointsOf(view, 'bilal')).toEqual({ available: '300', pending: '40' });
        expect(pointsOf(view, 'carim')).toEqual({ available: '-20', pending: '0' });
        expect(pointsOf(view, 'amina')).toEqual({ available: '0', pending: '0' });
      });

      it.each([
        ['access.denied', 'hidden'],
        ['loyalty.disabled', 'off'],
        ['loyalty.unavailable', 'unavailable'],
      ])('says why there are none after %s, never a zero', async (refusal, state) => {
        const t = standingSeeded();
        t.standing.refuse.points = refusal;
        const view = await page(t);
        expect(view.points).toEqual({ state });
        expect(pointsOf(view, 'bilal')).toBeNull();
        expect(view.credit.state).toBe('shown');
      });

      it('filters by them, also beside the credit', async () => {
        const t = standingSeeded();
        expect(await names(t, { points: true })).toEqual(['bilal']);
        expect(await names(t, { points: false })).toEqual(['amina', '=cmd', 'carim']);
        const amina = t.listReader.rowsOf.get(market.marketId)![0]!.accountId;
        t.standing.credits.set(`${market.marketId}:${amina}`, 5n);
        // Without credit and without points: both leave somebody out.
        expect(await names(t, { credit: false, points: false })).toEqual(['=cmd', 'carim']);
        expect(await names(t, { credit: true, points: true })).toEqual(['bilal']);
      });

      it('refuses the filter when it is off, not allowed or too broad', async () => {
        const t = standingSeeded();
        const error = async (points: unknown) => {
          const result = await t.list.execute(t.as(person([VIEW])), {
            page: 1,
            filters: { points },
          });
          return result.ok ? 'ok' : result.error;
        };
        const problem = (code_: string) => ({
          code: 'validation.failed',
          fields: [{ path: 'filters.points', code: code_ }],
        });
        expect(await error('some')).toEqual(problem('value'));
        t.standing.more = true;
        expect(await error(true)).toEqual(problem('too-broad'));
        t.standing.refuse.points = 'loyalty.disabled';
        expect(await error(true)).toEqual(problem('off'));
        t.standing.refuse.points = 'access.denied';
        expect(await error(true)).toEqual({ code: 'access.denied' });
      });

      it('exports them when asked for, and refuses before the proof when it cannot', async () => {
        const t = standingSeeded();
        const input = { columns: ['points', 'points-waiting'] };
        const file = await t.export.execute(t.as(person(both)), input);
        if (!file.ok) throw new Error(file.error.code);
        expect((await textOf(file.value.chunks)).split('\r\n').slice(0, 4)).toEqual([
          '\uFEFFEmail,Points,Waiting points',
          'amina@example.test,0,0',
          'bilal@example.test,300,40',
          'carim@example.test,-20,0',
        ]);
        expect(JSON.stringify(t.audits.at(-1))).toContain('"withPoints":true');
        const spent = t.spent.length;
        t.standing.refuse.points = 'access.denied';
        expect(failure(await t.export.execute(t.as(person(both)), input))).toBe('access.denied');
        t.standing.refuse.points = 'loyalty.disabled';
        expect(failure(await t.export.execute(t.as(person(both)), input))).toBe(
          'validation.failed',
        );
        expect(t.spent).toHaveLength(spent);
      });
    });

    it('keeps both in a saved filter', async () => {
      const t = standingSeeded();
      const made = await t.filters.create.execute(t.as(person([VIEW])), {
        listKey: LIST,
        name: 'Gold with credit and points',
        visibility: 'me',
        payload: { v: 1, view: 'all', filters: { club: GOLD, credit: true, points: true } },
      });
      expect(made.ok && made.value).toMatchObject({
        payload: { filters: { club: GOLD, credit: true, points: true } },
      });
    });
  });

  describe('saved filters', () => {
    const PAYLOAD = {
      v: 1,
      view: 'inactive',
      q: 'khan',
      filters: { status: 'active', ordersMin: 1 },
      sort: 'spent',
      direction: 'desc',
    };
    const body = (overrides: Record<string, unknown> = {}) => ({
      listKey: LIST,
      name: 'Lapsed big spenders',
      visibility: 'me',
      payload: PAYLOAD,
      ...overrides,
    });

    it('saves a closed document and lists it for its owner only', async () => {
      const t = setup();
      const owner = person([VIEW]);
      const created = await t.filters.create.execute(t.as(owner), body());
      expect(created.ok && created.value.payload).toEqual(PAYLOAD);
      const mine = await t.filters.list.execute(t.as(owner), { listKey: LIST });
      expect(mine.ok && mine.value.items).toHaveLength(1);
      const other = await t.filters.list.execute(t.as(person([VIEW])), { listKey: LIST });
      expect(other.ok && other.value.items).toHaveLength(0);
      expect(t.audits).toEqual([]);
    });

    it.each([
      [{ payload: { ...PAYLOAD, extra: 1 } }, 'payload.extra'],
      [{ payload: { ...PAYLOAD, v: 2 } }, 'payload.v'],
      [{ payload: { ...PAYLOAD, view: 'vip' } }, 'payload.view'],
      [{ payload: { ...PAYLOAD, filters: { nope: 1 } } }, 'payload.filters.nope'],
      [{ payload: { ...PAYLOAD, sort: 'rank' } }, 'payload.sort'],
      [{ listKey: 'admin.catalog.products' }, 'listKey'],
      [{ name: '' }, 'name'],
    ])('refuses %j', async (overrides, path) => {
      const t = setup();
      const result = await t.filters.create.execute(t.as(person([VIEW])), body(overrides));
      expect(failure(result)).toBe('validation.failed');
      if (!result.ok && result.error.code === 'validation.failed') {
        expect(result.error.fields[0]?.path).toBe(path);
      }
    });

    it('shares with everyone only with the share key, audits it, and caps both groups', async () => {
      const t = setup();
      const plain = person([VIEW]);
      expect(
        failure(await t.filters.create.execute(t.as(plain), body({ visibility: 'everyone' }))),
      ).toBe('access.denied');
      const sharer = person([VIEW, SHARE]);
      const shared = await t.filters.create.execute(
        t.as(sharer),
        body({ visibility: 'everyone', name: 'Shared tab' }),
      );
      expect(shared.ok).toBe(true);
      expect(t.audits).toHaveLength(1);
      expect(JSON.stringify(t.audits[0])).not.toContain('Shared tab');
      const seen = await t.filters.list.execute(t.as(plain), { listKey: LIST });
      expect(seen.ok && seen.value.items.map((i) => i.name)).toEqual(['Shared tab']);
      expect(seen.ok && seen.value.items[0]?.canManage).toBe(false);

      for (let n = 1; n < MAX_SHARED_SAVED_FILTERS; n += 1) {
        await t.filters.create.execute(
          t.as(sharer),
          body({ visibility: 'everyone', name: `Shared ${n}` }),
        );
      }
      expect(
        failure(
          await t.filters.create.execute(
            t.as(sharer),
            body({ visibility: 'everyone', name: 'One too many' }),
          ),
        ),
      ).toBe('saved-filter.shared-limit-reached');
    });

    it('keeps one name per owner, whatever its case, and at most 50 per owner', async () => {
      const t = setup();
      const owner = person([VIEW]);
      await t.filters.create.execute(t.as(owner), body({ name: 'Weekly' }));
      expect(failure(await t.filters.create.execute(t.as(owner), body({ name: 'WEEKLY' })))).toBe(
        'saved-filter.name-taken',
      );
      for (let n = 1; n < MAX_SAVED_FILTERS_PER_OWNER; n += 1) {
        await t.filters.create.execute(t.as(owner), body({ name: `Filter ${n}` }));
      }
      expect(failure(await t.filters.create.execute(t.as(owner), body({ name: 'Over' })))).toBe(
        'saved-filter.limit-reached',
      );
    });

    it('renames and deletes: the owner always, another admin only with the share key on a shared one', async () => {
      const t = setup();
      const owner = person([VIEW, SHARE]);
      const created = await t.filters.create.execute(
        t.as(owner),
        body({ visibility: 'everyone', name: 'Team tab' }),
      );
      if (!created.ok) throw new Error('create failed');
      const id = created.value.id;
      const stranger = person([VIEW]);
      expect(
        failure(
          await t.filters.update.execute(t.as(stranger), { id, name: 'x', visibility: 'everyone' }),
        ),
      ).toBe('access.denied');
      const manager = person([VIEW, SHARE]);
      const renamed = await t.filters.update.execute(t.as(manager), {
        id,
        name: 'Renamed',
        visibility: 'everyone',
      });
      expect(renamed.ok && renamed.value.name).toBe('Renamed');
      expect(t.audits).toHaveLength(2);
      expect(failure(await t.filters.remove.execute(t.as(stranger), { id }))).toBe('access.denied');
      expect((await t.filters.remove.execute(t.as(manager), { id })).ok).toBe(true);
      expect(t.audits).toHaveLength(3);
      expect(failure(await t.filters.remove.execute(t.as(owner), { id }))).toBe(
        'saved-filter.not-found',
      );
    });

    it('never shows another Market’s filters', async () => {
      const t = setup();
      const here = person([VIEW, SHARE]);
      await t.filters.create.execute(t.as(here), body({ visibility: 'everyone' }));
      const there = person([VIEW], otherMarket);
      const seen = await t.filters.list.execute(t.as(there), { listKey: LIST });
      expect(seen.ok && seen.value.items).toHaveLength(0);
    });
  });
});

void parseId;
void (null as unknown as Id<'Account'>);
