import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import { FakeAccess, FakeDirectory } from '../../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_ACCESS_VIEW } from '../../../identity';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import { cursorText, SEARCH_CAP, type ListCursor } from '../../domain/seller-list';
import type {
  ListCounts,
  ListedSeller,
  ListPageQuery,
  SearchCandidates,
  SellerListRepository,
} from '../ports/seller-list.repository';
import { SellerAccountAccessRefused } from '../ports/seller-account-directory';
import type { SellerHealthStore, SellerHealthSummary } from '../ports/seller-health.store';
import type { OnboardingAreas } from '../ports/seller-market-formats';
import type { AreaNameSource } from '../ports/service-area-names.repository';
import { SellerList, type SellerListPage } from './list.use-case';

// The admin seller list (sellers design 7.8; slice 6) on both Market fixtures: the gate, the
// Market scope, the three tabs, paging by keyset, one identity call per page, fail-closed on an
// identity or read failure, clear fields only and a log without the search term. The SQL itself
// is covered by test/db/seller-list.db-spec.ts.

const START = Temporal.Instant.from('2026-10-08T10:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const SECRET_TERM = 'canary-term-zebra';
const SECRET_NAME = 'Canary Store Zebra';

/** The health store of the list: summaries by seller, counting its calls, failing on demand. */
class FakeHealth {
  readonly summaries = new Map<string, SellerHealthSummary>();
  failing = false;
  readonly asked: { ids: readonly string[]; from: string; to: string }[] = [];

  readonly store = {
    latest: (
      _market: MarketContext,
      sellerIds: readonly Id<'Seller'>[],
      from: Temporal.PlainDate,
      to: Temporal.PlainDate,
    ) => {
      this.asked.push({ ids: sellerIds, from: from.toString(), to: to.toString() });
      if (this.failing) return Promise.reject(new Error('health down'));
      return Promise.resolve(
        new Map(
          sellerIds.flatMap((one) => {
            const found = this.summaries.get(one);
            return found === undefined ? [] : [[one, found] as const];
          }),
        ),
      );
    },
  } as unknown as SellerHealthStore;
}

const healthClock = new FixedClock(START);

/** In-memory rows with the filters and keyset order of the real queries. */
class FakeListRepository implements SellerListRepository {
  readonly rows = new Map<string, ListedSeller[]>();
  candidates: SearchCandidates | null = null;
  failing = false;
  calls = 0;

  add(code: string, row: ListedSeller): void {
    this.rows.set(code, [...(this.rows.get(code) ?? []), row]);
  }

  private of(market: MarketContext): ListedSeller[] {
    this.calls += 1;
    if (this.failing) throw new Error('database down');
    return [...(this.rows.get(market.marketId) ?? [])];
  }

  awaitingReview(market: MarketContext, query: ListPageQuery): Promise<readonly ListedSeller[]> {
    const cursor = query.after;
    const rows = this.of(market)
      .filter((row) => row.pending !== null)
      .filter((row) => query.kind === null || row.pending!.kind === query.kind)
      .filter((row) => query.areaCode === null || row.serviceAreaCode === query.areaCode)
      .filter((row) => query.onlyIds === null || query.onlyIds.includes(row.sellerId))
      .sort(
        (a, b) =>
          Temporal.Instant.compare(a.pending!.submittedAt, b.pending!.submittedAt) ||
          a.pending!.revisionId.localeCompare(b.pending!.revisionId),
      )
      .filter((row) => {
        if (cursor?.tab !== 'awaiting-review') return true;
        const order =
          Temporal.Instant.compare(row.pending!.submittedAt, cursor.createdAt) ||
          row.pending!.revisionId.localeCompare(cursor.revisionId);
        return order > 0;
      });
    return Promise.resolve(rows.slice(0, query.take));
  }

  incomplete(market: MarketContext, query: ListPageQuery): Promise<readonly ListedSeller[]> {
    const cursor = query.after;
    const open = new Set(query.openAreaCodes);
    const rows = this.of(market)
      .filter((row) => !row.hasApprovedRevision && !row.draftComplete && row.pending === null)
      .filter((row) => !row.changesRequested)
      .filter((row) => query.areaCode === null || row.serviceAreaCode === query.areaCode)
      .filter((row) => query.onlyIds === null || query.onlyIds.includes(row.sellerId))
      .filter(
        (row) =>
          !query.outsideArea ||
          (row.hasAddress && (row.serviceAreaCode === null || !open.has(row.serviceAreaCode))),
      )
      .sort(
        (a, b) =>
          Temporal.Instant.compare(b.lastChangedAt, a.lastChangedAt) ||
          b.sellerId.localeCompare(a.sellerId),
      )
      .filter((row) => {
        if (cursor?.tab !== 'incomplete') return true;
        const order =
          Temporal.Instant.compare(row.lastChangedAt, cursor.changedAt) ||
          row.sellerId.localeCompare(cursor.sellerId);
        return order < 0;
      });
    return Promise.resolve(rows.slice(0, query.take));
  }

  changesNeeded(market: MarketContext, query: ListPageQuery): Promise<readonly ListedSeller[]> {
    return this.newestFirst(market, query, 'changes-needed', (row) => {
      return row.changesRequested && row.pending === null;
    });
  }

  all(market: MarketContext, query: ListPageQuery): Promise<readonly ListedSeller[]> {
    return this.newestFirst(market, query, 'all', () => true);
  }

  private newestFirst(
    market: MarketContext,
    query: ListPageQuery,
    tab: 'all' | 'changes-needed',
    keep: (row: ListedSeller) => boolean,
  ): Promise<readonly ListedSeller[]> {
    const cursor = query.after;
    const rows = this.of(market)
      .filter(keep)
      .filter((row) => query.areaCode === null || row.serviceAreaCode === query.areaCode)
      .filter((row) => query.onlyIds === null || query.onlyIds.includes(row.sellerId))
      .sort((a, b) => b.sellerId.localeCompare(a.sellerId))
      .filter((row) => cursor?.tab !== tab || row.sellerId < cursor.sellerId);
    return Promise.resolve(rows.slice(0, query.take));
  }

  counts(market: MarketContext): Promise<ListCounts> {
    const rows = this.of(market);
    const pending = (kind: string) => rows.filter((row) => row.pending?.kind === kind).length;
    return Promise.resolve({
      awaitingReview: {
        onboarding: pending('onboarding'),
        identityChange: pending('identity-change'),
      },
      changesNeeded: rows.filter((row) => row.changesRequested && row.pending === null).length,
      incomplete: rows.filter(
        (row) =>
          !row.hasApprovedRevision &&
          !row.draftComplete &&
          !row.changesRequested &&
          row.pending === null,
      ).length,
      all: rows.length,
    });
  }

  countMatching(): Promise<number> {
    // The keyset list never counts a filtered tab (only the super list, list 15, does).
    return Promise.reject(new Error('countMatching is not a read of the keyset list'));
  }

  searchCandidates(market: MarketContext): Promise<SearchCandidates> {
    this.of(market);
    return Promise.resolve(this.candidates ?? { ids: [], overflow: false });
  }
}

const ids = new SequenceIdGenerator(new FixedClock(START));
const START_MS = START.epochMilliseconds;

function row(over: Partial<ListedSeller> = {}): ListedSeller {
  return {
    sellerId: ids.next<'Seller'>(),
    origin: 'self',
    storeName: 'A shop',
    heldSlug: null,
    draftSlug: 'a-shop',
    serviceAreaCode: 'open-area',
    operatingTimezone: 'Australia/Brisbane',
    draftComplete: true,
    hasApprovedRevision: false,
    changesRequested: false,
    hasAddress: true,
    createdAt: START,
    lastChangedAt: START,
    pending: null,
    ...over,
  };
}

const pendingOf = (n: number, kind: 'onboarding' | 'identity-change' = 'onboarding') => ({
  revisionId: ids.next<'BusinessFileRevision'>(),
  kind,
  revisionNo: 1,
  submittedAt: Temporal.Instant.fromEpochMilliseconds(START_MS + n * 1000),
  reviewDueAt: null,
});

const logged: string[] = [];
beforeAll(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
      logged.push(JSON.stringify(args[0]));
    });
  }
});
afterAll(() => jest.restoreAllMocks());
beforeEach(() => {
  logged.length = 0;
});

describe.each(TEST_MARKET_IDS)('sellers.list in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  // Who holds which key: `sellers.seller.view` for the gate, `identity.seller-access.view` for
  // the status column. The check answers per key, as identity's does.
  const holders = new Map<string, Set<string>>();
  const holds = (key: string, accountId: string) => holders.get(key)?.has(accountId) ?? false;
  const strict: AuthorisationCheck = {
    check: (context, declaration) => {
      const actor = context.actor;
      return Promise.resolve(
        actor.kind === 'authenticated' &&
          actor.population === 'admin' &&
          declaration.rule.kind === 'permissions' &&
          declaration.rule.allOf.every((key) => holds(key, actor.accountId))
          ? { allowed: true }
          : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  };
  const unitOfWork: UnitOfWork = { run: (_market, work) => work(), runOnce: noRunOnce };
  const noEditedNames: AreaNameSource = {
    edited: () => Promise.resolve(new Map()),
    forget: () => {},
  };
  const areas: OnboardingAreas = {
    openCodes: () => Promise.resolve(['open-area']),
    nameOf: (_market, code) => Promise.resolve(code === 'open-area' ? 'Open Area' : null),
    namesOf: () => Promise.resolve(new Map([['open-area', 'Open Area']])),
    all: () => Promise.resolve([{ code: 'open-area', name: 'Open Area' }]),
    configured: () =>
      Promise.resolve([
        {
          code: 'open-area',
          region: null,
          names: { en: 'Open Area' },
          sellerOnboardingEnabled: true,
          deliveryEnabled: false,
        },
      ]),
  };

  function setUp() {
    const repository = new FakeListRepository();
    const access = new FakeAccess();
    const health = new FakeHealth();
    const useCase = new SellerList(createUseCaseGate(markets, strict), {
      unitOfWork,
      list: repository,
      directory: new FakeDirectory(access),
      authorisation: strict,
      onboardingAreas: areas,
      healthStore: health.store,
      clock: healthClock,
      areaNames: noEditedNames,
    });
    return { repository, access, useCase, health };
  }

  function admin(
    holdsList = true,
    inMarket: MarketContext = market,
    holdsStatus = true,
  ): CallContext {
    const accountId = ids.next<'Account'>();
    const grant = (key: string) => {
      const set = holders.get(key) ?? new Set<string>();
      set.add(accountId);
      holders.set(key, set);
    };
    if (holdsList) grant(SELLERS_SELLER_VIEW.key);
    if (holdsStatus) grant(SELLER_ACCESS_VIEW.key);
    return testCallContext(
      inMarket,
      testAuthenticatedActor(inMarket, {
        population: 'admin',
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
  }

  const page = (value: unknown) => value as SellerListPage;

  it('refuses an admin without sellers.seller.view and a customer, before any read', async () => {
    const t = setUp();
    t.repository.add(code, row());

    const withoutKey = await t.useCase.execute(admin(false), {});
    const customer = await t.useCase.execute(
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'customer',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: null,
        }),
      ),
      {},
    );

    expect(withoutKey).toEqual({ ok: false, error: { code: 'access.denied' } });
    expect(customer).toEqual({ ok: false, error: { code: 'access.denied' } });
    expect(t.repository.calls).toBe(0);
    expect(t.access.manyCalls).toHaveLength(0);
  });

  it('lists awaiting review oldest first, with kind, status and counts, and one identity call', async () => {
    const t = setUp();
    const second = row({ pending: pendingOf(2), storeName: 'Second' });
    const first = row({ pending: pendingOf(1, 'identity-change'), hasApprovedRevision: true });
    t.repository.add(code, second);
    t.repository.add(code, first);
    t.repository.add(code, row({ draftComplete: false }));
    t.access.set(second.sellerId, 'pending');
    t.access.set(first.sellerId, 'approved');

    const result = await t.useCase.execute(admin(), {});

    expect(result.ok).toBe(true);
    const listed = page(result.ok && result.value);
    expect(listed.tab).toBe('awaiting-review');
    expect(listed.items.map((item) => [item.sellerId, item.kind, item.status])).toEqual([
      [first.sellerId, 'identity-change', 'approved'],
      [second.sellerId, 'onboarding', 'awaiting-review'],
    ]);
    expect(listed.counts).toEqual({
      awaitingReview: { onboarding: 1, identityChange: 1 },
      changesNeeded: 0,
      incomplete: 1,
      all: 3,
    });
    expect(listed.next).toBeNull();
    expect(t.access.manyCalls).toHaveLength(1);
    expect(t.access.manyCalls[0]).toEqual([first.sellerId, second.sellerId]);
  });

  describe('the status column needs identity.seller-access.view (Ali, slice 6 review)', () => {
    it('shows the status to an actor that holds both keys', async () => {
      const t = setUp();
      const r = row({ pending: pendingOf(1) });
      t.repository.add(code, r);
      t.access.set(r.sellerId, 'pending');

      const result = await t.useCase.execute(admin(true, market, true), {});

      expect(result.ok && result.value.items.map((item) => item.status)).toEqual([
        'awaiting-review',
      ]);
      expect(t.access.manyCalls).toHaveLength(1);
    });

    it('answers hidden, not null, to an actor with sellers.seller.view alone, and asks identity nothing', async () => {
      const t = setUp();
      const known = row({ pending: pendingOf(1) });
      const unknownToIdentity = row({ pending: pendingOf(2) });
      t.repository.add(code, known);
      t.repository.add(code, unknownToIdentity);
      t.access.set(known.sellerId, 'pending');

      const result = await t.useCase.execute(admin(true, market, false), {});

      expect(result.ok && result.value.items.map((item) => item.status)).toEqual([
        'hidden',
        'hidden',
      ]);
      expect(t.access.manyCalls).toHaveLength(0);
      // Everything else of the row is unchanged.
      expect(result.ok && result.value.items[0]).toMatchObject({
        sellerId: known.sellerId,
        kind: 'onboarding',
      });
    });

    it('keeps null for a seller identity does not know when the actor may see statuses', async () => {
      const t = setUp();
      const r = row();
      t.repository.add(code, r);

      const result = await t.useCase.execute(admin(true, market, true), { tab: 'all' });

      expect(result.ok && result.value.items.map((item) => item.status)).toEqual([null]);
    });

    it('is hidden, fail-closed, when the key check itself fails', async () => {
      const t = setUp();
      t.repository.add(code, row());
      const failing = new SellerList(createUseCaseGate(markets, strict), {
        unitOfWork,
        list: t.repository,
        directory: new FakeDirectory(t.access),
        authorisation: {
          check: (context, declaration) =>
            declaration.name === 'sellers.list-status'
              ? Promise.reject(new Error('identity down'))
              : strict.check(context, declaration),
        },
        onboardingAreas: areas,
        healthStore: t.health.store,
        clock: healthClock,
        areaNames: noEditedNames,
      });

      const result = await failing.execute(admin(true, market, true), { tab: 'all' });

      expect(result.ok && result.value.items.map((item) => item.status)).toEqual(['hidden']);
    });
  });

  it('filters awaiting review by kind', async () => {
    const t = setUp();
    t.repository.add(code, row({ pending: pendingOf(1) }));
    const change = row({ pending: pendingOf(2, 'identity-change'), hasApprovedRevision: true });
    t.repository.add(code, change);
    t.access.set(change.sellerId, 'approved');

    const result = await t.useCase.execute(admin(), { kind: 'identity-change' });

    expect(result.ok && result.value.items.map((item) => item.sellerId)).toEqual([change.sellerId]);
  });

  it('pages by keyset and gives a cursor that continues exactly after the last row', async () => {
    const t = setUp();
    const rows = [1, 2, 3, 4, 5].map((n) =>
      row({
        draftComplete: false,
        lastChangedAt: Temporal.Instant.fromEpochMilliseconds(START_MS + n * 1000),
      }),
    );
    rows.forEach((r) => {
      t.repository.add(code, r);
      t.access.set(r.sellerId, 'pending');
    });
    const newestFirst = [...rows].reverse().map((r) => r.sellerId);

    const first = await t.useCase.execute(admin(), { tab: 'incomplete', limit: 2 });
    const firstPage = page(first.ok && first.value);
    const second = await t.useCase.execute(admin(), {
      tab: 'incomplete',
      limit: 2,
      after: firstPage.next,
    });
    const secondPage = page(second.ok && second.value);
    const third = await t.useCase.execute(admin(), {
      tab: 'incomplete',
      limit: 2,
      after: secondPage.next,
    });
    const thirdPage = page(third.ok && third.value);

    expect(firstPage.items.map((item) => item.sellerId)).toEqual(newestFirst.slice(0, 2));
    expect(secondPage.items.map((item) => item.sellerId)).toEqual(newestFirst.slice(2, 4));
    expect(thirdPage.items.map((item) => item.sellerId)).toEqual(newestFirst.slice(4));
    expect(thirdPage.next).toBeNull();
    // One identity call per page, never one per row.
    expect(t.access.manyCalls.map((call) => call.length)).toEqual([2, 2, 1]);
    expect(firstPage.items.every((item) => item.status === 'details-incomplete')).toBe(true);
  });

  it('filters the file tabs by service area and lists the areas of the Market', async () => {
    const t = setUp();
    const inOpen = row({ draftComplete: false });
    const inOther = row({ draftComplete: false, serviceAreaCode: 'other-area' });
    for (const r of [inOpen, inOther]) {
      t.repository.add(code, r);
      t.access.set(r.sellerId, 'pending');
    }

    const all = await t.useCase.execute(admin(), { tab: 'all', areaCode: 'other-area' });
    const incomplete = await t.useCase.execute(admin(), {
      tab: 'incomplete',
      areaCode: 'open-area',
    });
    const unknown = await t.useCase.execute(admin(), { tab: 'all', areaCode: 'no-such-area' });
    const state = await t.useCase.execute(admin(), { tab: 'approved', areaCode: 'open-area' });

    expect(all.ok && all.value.items.map((item) => item.sellerId)).toEqual([inOther.sellerId]);
    expect(incomplete.ok && incomplete.value.items.map((item) => item.sellerId)).toEqual([
      inOpen.sellerId,
    ]);
    expect(unknown.ok && unknown.value.items).toEqual([]);
    expect(all.ok && all.value.areas).toEqual([{ code: 'open-area', name: 'Open Area' }]);
    expect(state).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'areaCode', code: 'tab' }] },
    });
  });

  it('shows the outside-service-area status and filters on it', async () => {
    const t = setUp();
    const outside = row({ draftComplete: false, serviceAreaCode: null });
    const closed = row({ draftComplete: false, serviceAreaCode: 'closed-area' });
    const inside = row({ draftComplete: false });
    const noAddress = row({ draftComplete: false, hasAddress: false, serviceAreaCode: null });
    for (const r of [outside, closed, inside, noAddress]) {
      t.repository.add(code, r);
      t.access.set(r.sellerId, 'pending');
    }

    const all = await t.useCase.execute(admin(), { tab: 'incomplete' });
    const filtered = await t.useCase.execute(admin(), { tab: 'incomplete', outsideArea: true });

    const statusOf = (id: Id<'Seller'>) =>
      all.ok ? all.value.items.find((item) => item.sellerId === id)?.status : undefined;
    expect(statusOf(outside.sellerId)).toBe('outside-service-area');
    expect(statusOf(closed.sellerId)).toBe('outside-service-area');
    expect(statusOf(inside.sellerId)).toBe('details-incomplete');
    expect(statusOf(noAddress.sellerId)).toBe('details-incomplete');
    expect(filtered.ok && filtered.value.items.map((item) => item.sellerId).sort()).toEqual(
      [outside.sellerId, closed.sellerId].sort(),
    );
  });

  it('gives the display name of the area, and null for no area or a code left in no area', async () => {
    const t = setUp();
    const named = row({ draftComplete: false });
    const removed = row({ draftComplete: false, serviceAreaCode: 'removed-area' });
    const none = row({ draftComplete: false, hasAddress: false, serviceAreaCode: null });
    for (const r of [named, removed, none]) {
      t.repository.add(code, r);
      t.access.set(r.sellerId, 'pending');
    }

    const result = await t.useCase.execute(admin(), { tab: 'incomplete' });

    const nameOf = (id: Id<'Seller'>) =>
      result.ok
        ? result.value.items.find((item) => item.sellerId === id)?.serviceAreaName
        : undefined;
    expect(nameOf(named.sellerId)).toBe('Open Area');
    expect(nameOf(removed.sellerId)).toBeNull();
    expect(nameOf(none.sellerId)).toBeNull();
  });

  it('lists all sellers newest first, with the slug held else the draft slug', async () => {
    const t = setUp();
    const older = row({
      heldSlug: 'held-slug',
      draftSlug: 'draft-slug',
      hasApprovedRevision: true,
    });
    const newer = row({ heldSlug: null, draftSlug: 'only-draft' });
    t.repository.add(code, older);
    t.repository.add(code, newer);
    t.access.set(older.sellerId, 'suspended');
    t.access.set(newer.sellerId, 'pending');

    const result = await t.useCase.execute(admin(), { tab: 'all' });

    expect(result.ok && result.value.items.map((item) => [item.slug, item.status])).toEqual([
      ['only-draft', 'ready-to-submit'],
      ['held-slug', 'suspended'],
    ]);
  });

  it('flags an approved seller with no approved revision for the admin, and never guesses an unknown one', async () => {
    const t = setUp();
    const phase2 = row({ hasApprovedRevision: false });
    const unknown = row();
    t.repository.add(code, phase2);
    t.repository.add(code, unknown);
    t.access.set(phase2.sellerId, 'approved');

    const result = await t.useCase.execute(admin(), { tab: 'all' });

    const byId = new Map(result.ok ? result.value.items.map((item) => [item.sellerId, item]) : []);
    expect(byId.get(phase2.sellerId)?.status).toBe('file-check-needed');
    expect(byId.get(unknown.sellerId)?.status).toBeNull();
  });

  describe('the health column (seller health package 5b)', () => {
    const summary: SellerHealthSummary = {
      day: Temporal.PlainDate.from('2026-10-08'),
      kind: 'scored',
      band: 'at-risk',
      score: 55,
      lowestMetric: 'late-ready',
    };

    it('shows the latest band and score of each row, read once for the whole page', async () => {
      const t = setUp();
      const first = row({ pending: pendingOf(1), storeName: 'A' });
      const second = row({ pending: pendingOf(2), storeName: 'B' });
      t.repository.add(code, first);
      t.repository.add(code, second);
      t.health.summaries.set(first.sellerId, summary);

      const result = await t.useCase.execute(admin(), {});

      const byId = new Map(
        result.ok ? result.value.items.map((item) => [item.sellerId, item]) : [],
      );
      expect(byId.get(first.sellerId)?.health).toEqual({
        day: '2026-10-08',
        kind: 'scored',
        band: 'at-risk',
        score: 55,
        lowestMetric: 'late-ready',
      });
      expect(byId.get(second.sellerId)?.health).toBeNull();
      expect(result.ok && result.value.healthUnavailable).toBe(false);
      expect(t.health.asked).toHaveLength(1);
      expect(t.health.asked[0]).toMatchObject({ from: '2026-10-06', to: '2026-10-09' });
      expect(new Set(t.health.asked[0]!.ids)).toEqual(new Set([first.sellerId, second.sellerId]));
    });

    it('still lists, says the health is unavailable, and logs the failure without personal data', async () => {
      const t = setUp();
      const listed = row({ pending: pendingOf(1), storeName: 'Canary Store Narwhal' });
      t.repository.add(code, listed);
      t.health.failing = true;

      const result = await t.useCase.execute(admin(), {});

      expect(result.ok && result.value.items.map((item) => item.health)).toEqual([null]);
      expect(result.ok && result.value.healthUnavailable).toBe(true);
      const failures = logged.filter((line) => line.includes('sellers.list.health-failed'));
      expect(failures).toHaveLength(1);
      const entry = JSON.parse(failures[0]!) as Record<string, unknown>;
      expect(entry).toMatchObject({
        msg: 'sellers.list.health-failed',
        error: 'Error',
        marketId: code,
      });
      // The error name only: no message, no store name, no seller id.
      expect(failures[0]).not.toContain('health down');
      expect(failures[0]).not.toContain('Narwhal');
      expect(failures[0]).not.toContain(listed.sellerId);
    });

    it('does not read health for an empty page', async () => {
      const t = setUp();

      const result = await t.useCase.execute(admin(), {});

      expect(result.ok && result.value.items).toEqual([]);
      expect(t.health.asked).toEqual([]);
    });
  });

  it('returns clear fields of the file only, no business data, and the owner from identity', async () => {
    const t = setUp();
    const r = row({ pending: pendingOf(1), storeName: 'Shop' });
    t.repository.add(code, r);
    t.access.set(r.sellerId, 'pending');

    const result = await t.useCase.execute(admin(), {});

    expect(result.ok && Object.keys(result.value.items[0]!).sort()).toEqual(
      [
        'createdAt',
        'health',
        'kind',
        'lastChangedAt',
        'origin',
        'owner',
        'serviceAreaCode',
        'serviceAreaName',
        'mainActivityId',
        'mayApplyAgain',
        'activityCount',
        'sellerId',
        'slug',
        'status',
        'storeName',
        'submittedAt',
        'reviewDueAt',
        'answerLate',
        'timezone',
      ].sort(),
    );
  });

  it('marks an answer late once the promised day is over in the zone of the seller', async () => {
    const t = setUp();
    const dueAt = (offset: Temporal.DurationLike) => ({
      ...pendingOf(1),
      reviewDueAt: healthClock.now().add(offset),
    });
    const late = row({ pending: dueAt({ hours: -48 }) });
    const inTime = row({ pending: dueAt({ hours: 48 }) });
    const none = row({ pending: pendingOf(1) });
    for (const one of [late, inTime, none]) {
      t.repository.add(code, one);
      t.access.set(one.sellerId, 'pending');
    }

    const result = await t.useCase.execute(admin(), {});

    if (!result.ok) throw new Error(result.error.code);
    expect(new Map(result.value.items.map((i) => [i.sellerId, i.answerLate]))).toEqual(
      new Map([
        [late.sellerId, true],
        [inTime.sellerId, false],
        [none.sellerId, false],
      ]),
    );
  });

  describe('identity state tabs and the owner (slice 6b, R-6 and 8.1)', () => {
    const OWNER = { displayName: 'Canary Owner Quokka', email: 'canary-owner-quokka@example.com' };

    function stateSetUp() {
      const t = setUp();
      const directory = new FakeDirectory(t.access);
      const useCase = new SellerList(createUseCaseGate(markets, strict), {
        unitOfWork,
        list: t.repository,
        directory,
        authorisation: strict,
        onboardingAreas: areas,
        healthStore: t.health.store,
        clock: healthClock,
        areaNames: noEditedNames,
      });
      return { ...t, directory, useCase };
    }

    it('pages approved sellers newest first from identity, decorated from the files, with the owner and the state counts', async () => {
      const t = stateSetUp();
      const older = row({ hasApprovedRevision: true, storeName: 'Older' });
      const newer = row({ hasApprovedRevision: true, storeName: 'Newer' });
      const rejected = row({ storeName: 'Rejected' });
      const noFile = ids.next<'Seller'>();
      for (const r of [older, newer, rejected]) t.repository.add(code, r);
      t.access.set(older.sellerId, 'approved');
      t.access.set(newer.sellerId, 'approved');
      t.access.set(noFile, 'approved');
      t.access.set(rejected.sellerId, 'rejected');
      t.directory.owners.set(newer.sellerId, OWNER);

      const first = await t.useCase.execute(admin(), { tab: 'approved', limit: 2 });

      expect(first.ok).toBe(true);
      const listed = page(first.ok && first.value);
      // The id identity pages without a file in `sellers` is left out of the page.
      expect(listed.items.map((item) => [item.storeName, item.status, item.owner])).toEqual([
        ['Newer', 'approved', OWNER],
      ]);
      expect(listed.stateCounts).toEqual({
        notApproved: 1,
        approved: 3,
        suspended: 0,
      });
      expect(listed.next).toBe(`approved.${newer.sellerId}`);
      expect(t.directory.idCalls).toEqual([
        { state: 'approved', before: null, limit: 2, reapplyLimitReached: null },
      ]);
      expect(t.access.manyCalls).toEqual([[newer.sellerId]]);

      const second = await t.useCase.execute(admin(), {
        tab: 'approved',
        limit: 2,
        after: listed.next,
      });
      expect(second.ok && second.value.items.map((item) => item.storeName)).toEqual(['Older']);
      expect(second.ok && second.value.next).toBeNull();
      expect(t.directory.idCalls[1]).toEqual({
        state: 'approved',
        before: newer.sellerId,
        limit: 2,
        reapplyLimitReached: null,
      });

      const refused = await t.useCase.execute(admin(), { tab: 'not-approved' });
      expect(refused.ok && refused.value.items.map((item) => item.status)).toEqual([
        'not-approved',
      ]);
      expect(logged.join('\n')).not.toMatch(/quokka/i);
    });

    it('puts every rejected seller under Not approved and the asked ones under Changes needed (ADR-0071)', async () => {
      const t = stateSetUp();
      const open = row({ storeName: 'Can try again' });
      const spent = row({ storeName: 'Out of tries' });
      const asked = row({ storeName: 'Asked for changes', changesRequested: true });
      const sentAgain = row({
        storeName: 'Sent again',
        changesRequested: true,
        pending: pendingOf(1),
      });
      for (const r of [open, spent, asked, sentAgain]) t.repository.add(code, r);
      t.access.set(open.sellerId, 'rejected');
      t.access.set(spent.sellerId, 'rejected', true);
      t.access.set(asked.sellerId, 'pending');
      t.access.set(sentAgain.sellerId, 'pending');

      const changes = await t.useCase.execute(admin(), { tab: 'changes-needed' });
      const notApproved = await t.useCase.execute(admin(), { tab: 'not-approved' });

      expect(changes.ok && changes.value.items.map((i) => [i.storeName, i.status])).toEqual([
        ['Asked for changes', 'changes-needed'],
      ]);
      expect(changes.ok && changes.value.counts?.changesNeeded).toBe(1);
      expect(
        notApproved.ok &&
          notApproved.value.items.map((i) => [i.storeName, i.status, i.mayApplyAgain]),
      ).toEqual([
        ['Out of tries', 'not-approved', false],
        ['Can try again', 'not-approved', true],
      ]);
      expect(notApproved.ok && notApproved.value.stateCounts).toEqual({
        notApproved: 2,
        approved: 0,
        suspended: 0,
      });
    });

    it('pages Changes needed newest first from the files, also without the identity key', async () => {
      const t = stateSetUp();
      const asked = [1, 2, 3].map((n) => row({ storeName: `Asked ${n}`, changesRequested: true }));
      for (const r of asked) t.repository.add(code, r);
      const noKey = admin(true, market, false);

      const first = await t.useCase.execute(noKey, { tab: 'changes-needed', limit: 2 });
      const next = first.ok ? first.value.next : null;
      const second = await t.useCase.execute(noKey, {
        tab: 'changes-needed',
        limit: 2,
        after: next,
      });

      expect(first.ok && first.value.items.map((i) => i.storeName)).toEqual(['Asked 3', 'Asked 2']);
      expect(next).toBe(`changes-needed.${asked[1]!.sellerId}`);
      expect(second.ok && second.value.items.map((i) => i.storeName)).toEqual(['Asked 1']);
      expect(t.directory.idCalls).toHaveLength(0);
    });

    it('refuses a state tab without identity.seller-access.view, and never calls identity', async () => {
      const t = stateSetUp();
      t.repository.add(code, row());

      for (const tab of ['not-approved', 'approved', 'suspended']) {
        await expect(t.useCase.execute(admin(true, market, false), { tab })).resolves.toEqual({
          ok: false,
          error: { code: 'access.denied' },
        });
      }
      const files = await t.useCase.execute(admin(true, market, false), { tab: 'all' });
      expect(files.ok && files.value.stateCounts).toBeNull();
      expect(files.ok && files.value.items.map((item) => item.owner)).toEqual([null]);
      expect(t.directory.idCalls).toHaveLength(0);
      expect(t.access.manyCalls).toHaveLength(0);
    });

    it('refuses a search, a kind or a file-tab cursor on a state tab, before any read', async () => {
      const t = stateSetUp();
      const r = row();
      t.repository.add(code, r);

      for (const [body, path, fieldCode] of [
        [{ tab: 'approved', search: 'shop' }, 'search', 'tab'],
        [{ tab: 'suspended', kind: 'onboarding' }, 'kind', 'tab'],
        [{ tab: 'approved', after: `all.${r.sellerId}` }, 'after', 'format'],
      ] as const) {
        await expect(t.useCase.execute(admin(), body)).resolves.toEqual({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path, code: fieldCode }] },
        });
      }
      expect(t.repository.calls).toBe(0);
      expect(t.directory.idCalls).toHaveLength(0);
    });

    it('asks identity for the state counts with the first page only, and refuses a tab with a prototype name', async () => {
      const t = stateSetUp();
      const rows = [row(), row()];
      for (const r of rows) {
        t.repository.add(code, r);
        t.access.set(r.sellerId, 'pending');
      }

      const first = await t.useCase.execute(admin(), { tab: 'all', limit: 1 });
      const second = await t.useCase.execute(admin(), {
        tab: 'all',
        limit: 1,
        after: first.ok ? first.value.next : null,
      });

      expect(first.ok && first.value.stateCounts).toEqual({
        notApproved: 0,
        approved: 0,
        suspended: 0,
      });
      expect(second.ok && second.value.stateCounts).toBeNull();
      expect(t.directory.idCalls).toHaveLength(1);
      await expect(t.useCase.execute(admin(), { tab: '__proto__' })).resolves.toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'tab', code: 'value' }] },
      });
    });

    it('answers access.denied, not unavailable, when identity refuses an admin who lost the key', async () => {
      const t = stateSetUp();
      t.repository.add(code, row());
      t.directory.idsByState = () =>
        Promise.reject(new SellerAccountAccessRefused('identity.sellerIdsByState refused'));

      await expect(t.useCase.execute(admin(), { tab: 'approved' })).resolves.toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    });

    it('is sellers.unavailable when identity cannot page or count, never an empty tab', async () => {
      const t = stateSetUp();
      t.repository.add(code, row());
      t.access.failing = true;

      for (const tab of ['approved', 'all']) {
        await expect(t.useCase.execute(admin(), { tab })).resolves.toEqual({
          ok: false,
          error: { code: 'sellers.unavailable' },
        });
      }
    });
  });

  it('never lists a seller of another Market', async () => {
    const t = setUp();
    const other = TEST_MARKET_IDS.find((id) => id !== code)!;
    const foreign = row({ pending: pendingOf(1) });
    t.repository.add(other, foreign);
    t.access.set(foreign.sellerId, 'pending');

    const result = await t.useCase.execute(admin(), { tab: 'all' });

    expect(result.ok && result.value.items).toEqual([]);
    expect(result.ok && result.value.counts.all).toBe(0);
  });

  describe('search', () => {
    it('lists only the candidates the search names', async () => {
      const t = setUp();
      const wanted = row({ storeName: SECRET_NAME });
      t.repository.add(code, wanted);
      t.repository.add(code, row());
      t.repository.candidates = { ids: [wanted.sellerId], overflow: false };
      t.access.set(wanted.sellerId, 'pending');

      const result = await t.useCase.execute(admin(), { tab: 'all', search: SECRET_TERM });

      expect(result.ok && result.value.items.map((item) => item.sellerId)).toEqual([
        wanted.sellerId,
      ]);
    });

    it('answers an empty list without reading a page or calling identity when nothing matches', async () => {
      const t = setUp();
      t.repository.add(code, row());

      const result = await t.useCase.execute(admin(), { tab: 'all', search: SECRET_TERM });

      expect(result.ok && result.value.items).toEqual([]);
      expect(result.ok && result.value.next).toBeNull();
      // The search found nobody: the page query is skipped and so is identity (an empty page has
      // nothing to ask about).
      expect(t.access.manyCalls).toHaveLength(0);
    });

    it('does not call identity for an empty page of a plain tab either', async () => {
      const t = setUp();

      const result = await t.useCase.execute(admin(), { tab: 'incomplete' });

      expect(result.ok && result.value.items).toEqual([]);
      expect(t.access.manyCalls).toHaveLength(0);
    });

    it('combines a search with the tab filters: kind on awaiting review', async () => {
      const t = setUp();
      const hit = row({ pending: pendingOf(1, 'identity-change'), hasApprovedRevision: true });
      const wrongKind = row({ pending: pendingOf(2) });
      const notNamed = row({ pending: pendingOf(3, 'identity-change'), hasApprovedRevision: true });
      for (const r of [hit, wrongKind, notNamed]) {
        t.repository.add(code, r);
        t.access.set(r.sellerId, 'approved');
      }
      t.repository.candidates = { ids: [hit.sellerId, wrongKind.sellerId], overflow: false };

      const result = await t.useCase.execute(admin(), {
        tab: 'awaiting-review',
        kind: 'identity-change',
        search: SECRET_TERM,
      });

      expect(result.ok && result.value.items.map((item) => item.sellerId)).toEqual([hit.sellerId]);
    });

    it('pages a search with a cursor: the second page continues inside the named sellers', async () => {
      const t = setUp();
      const named = [1, 2, 3].map((n) =>
        row({
          draftComplete: false,
          lastChangedAt: Temporal.Instant.fromEpochMilliseconds(START_MS + n * 1000),
        }),
      );
      for (const r of named) {
        t.repository.add(code, r);
        t.access.set(r.sellerId, 'pending');
      }
      t.repository.add(code, row({ draftComplete: false }));
      t.repository.candidates = { ids: named.map((r) => r.sellerId), overflow: false };
      const newestFirst = [...named].reverse().map((r) => r.sellerId);

      const one = await t.useCase.execute(admin(), {
        tab: 'incomplete',
        search: SECRET_TERM,
        limit: 2,
      });
      const firstPage = page(one.ok && one.value);
      const two = await t.useCase.execute(admin(), {
        tab: 'incomplete',
        search: SECRET_TERM,
        limit: 2,
        after: firstPage.next,
      });
      const secondPage = page(two.ok && two.value);

      expect(firstPage.items.map((item) => item.sellerId)).toEqual(newestFirst.slice(0, 2));
      expect(firstPage.next).not.toBeNull();
      expect(secondPage.items.map((item) => item.sellerId)).toEqual(newestFirst.slice(2));
      expect(secondPage.next).toBeNull();
    });

    it('keeps the counts tab-wide under a filter and under a search', async () => {
      const t = setUp();
      const change = row({ pending: pendingOf(1, 'identity-change'), hasApprovedRevision: true });
      const application = row({ pending: pendingOf(2) });
      const draft = row({ draftComplete: false });
      for (const r of [change, application, draft]) {
        t.repository.add(code, r);
        t.access.set(r.sellerId, 'pending');
      }
      t.repository.candidates = { ids: [change.sellerId], overflow: false };
      const tabWide = {
        awaitingReview: { onboarding: 1, identityChange: 1 },
        changesNeeded: 0,
        incomplete: 1,
        all: 3,
      };

      const plain = await t.useCase.execute(admin(), {});
      const filtered = await t.useCase.execute(admin(), { kind: 'identity-change' });
      const searched = await t.useCase.execute(admin(), { tab: 'all', search: SECRET_TERM });
      const outside = await t.useCase.execute(admin(), { tab: 'incomplete', outsideArea: true });

      for (const result of [plain, filtered, searched, outside]) {
        expect(result.ok && result.value.counts).toEqual(tabWide);
      }
      expect(filtered.ok && filtered.value.items).toHaveLength(1);
      expect(searched.ok && searched.value.items).toHaveLength(1);
    });

    it('refuses a term that names more than the cap, instead of cutting the list', async () => {
      const t = setUp();
      t.repository.candidates = { ids: [], overflow: true };

      const result = await t.useCase.execute(admin(), { tab: 'all', search: 'ab' });

      expect(result).toEqual({ ok: false, error: { code: 'search.too-broad' } });
      expect(SEARCH_CAP).toBe(500);
    });

    it('never logs the term or a store name', async () => {
      const t = setUp();
      const wanted = row({ storeName: SECRET_NAME });
      t.repository.add(code, wanted);
      t.repository.candidates = { ids: [wanted.sellerId], overflow: false };
      t.access.set(wanted.sellerId, 'pending');

      await t.useCase.execute(admin(), { tab: 'all', search: SECRET_TERM });

      const lines = logged.join('\n');
      expect(lines).toContain('sellers.list');
      expect(lines).not.toContain(SECRET_TERM);
      expect(lines).not.toContain('Zebra');
    });
  });

  describe('validation and failure', () => {
    it.each([
      [{ tab: 'x' }, [{ path: 'tab', code: 'value' }]],
      [{ sellerId: 'x' }, [{ path: 'sellerId', code: 'unknown-field' }]],
      [{ tab: 'all', kind: 'onboarding' }, [{ path: 'kind', code: 'tab' }]],
    ])('refuses %j as validation.failed, before any read', async (input, fields) => {
      const t = setUp();

      const result = await t.useCase.execute(admin(), input);

      expect(result).toEqual({ ok: false, error: { code: 'validation.failed', fields } });
      expect(t.repository.calls).toBe(0);
    });

    it('is sellers.unavailable, not an empty list, when identity cannot answer', async () => {
      const t = setUp();
      t.repository.add(code, row({ pending: pendingOf(1) }));
      t.access.failing = true;

      const result = await t.useCase.execute(admin(), {});

      expect(result).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
    });

    it('is sellers.unavailable when the read fails, and the log holds no driver text', async () => {
      const t = setUp();
      t.repository.failing = true;

      const result = await t.useCase.execute(admin(), {});

      expect(result).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
      expect(logged.join('\n')).not.toContain('database down');
    });

    it('treats a cursor of another tab as validation.failed', async () => {
      const t = setUp();
      const cursor: ListCursor = { tab: 'all', sellerId: ids.next<'Seller'>() };

      const result = await t.useCase.execute(admin(), {
        tab: 'incomplete',
        after: cursorText(cursor),
      });

      expect(result).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'after', code: 'format' }] },
      });
    });
  });
});
