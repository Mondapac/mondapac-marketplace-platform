import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeAdminNames,
  FakeSellerNames,
} from '../../../../test/support/commission-payouts-dispute-fakes';
import { AllowingStepUp, MemoryHolds } from '../../../../test/support/commission-payouts-fakes';
import {
  FakeStoreSearch,
  ScriptedProbe,
} from '../../../../test/support/commission-payouts-list-fakes';
import { FixedPayoutPolicy } from '../../../../test/support/commission-payouts-payout-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { ExceljsSheetWriter, type ExportFile } from '../../../platform/list-export';
import { COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE } from '../contracts/permissions';
import {
  amountAtStake,
  statusOf,
  type ListedDifference,
  type MoneyDifferenceFilter,
  type MoneyDifferenceSort,
} from '../domain/admin-money-check-list';
import { coverageKey, DAYS_BACK, MONEY_CHECKS, type MoneyCheckName } from '../domain/money-check';
import {
  closeMoneyDifference,
  exportMoneyDifferences,
  listMoneyDifferences,
  SUMMED_AT_MOST,
  viewMoneyChecks,
  viewMoneyDifference,
  type AdminMoneyCheckDependencies,
} from './admin-money-check-flow';
import type { AdminMoneyCheckReader, RunGroup } from './ports/admin-money-check.reader';
import type { PayoutHoldRecord } from './ports/payout-hold.repository';

// The admin page Money checks (accounting 1.4), on both Market fixtures: what each check says it did,
// the list, one difference with its holds, closing and the export. "Not run" is never "agrees".

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const NOW = Temporal.Instant.from('2026-10-20T00:30:00Z');
/** In both zones the newest whole day at {@link NOW}. */
const NEWEST = Temporal.PlainDate.from('2026-10-19');
const SELLER_A = id<'Seller'>(0x51);
const SELLER_B = id<'Seller'>(0x52);
const ADMIN = id<'Account'>(0xad);
const ZONES = { AU: 'Australia/Sydney', ZZ: 'Asia/Tokyo' };
const CURRENCIES = { AU: 'AUD', ZZ: 'JPY' };

const must = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
};

/** The reads of the page over rows in memory; the SQL has its own spec. */
class MemoryList implements AdminMoneyCheckReader {
  rows: ListedDifference[] = [];
  runs: RunGroup[] = [];
  filters: MoneyDifferenceFilter[] = [];
  /** Closed by somebody else between the read and the write. */
  raced = false;

  constructor(private readonly own: string) {}
  private of(market: MarketContext) {
    return market.marketId === this.own ? this.rows : [];
  }
  private matching(
    market: MarketContext,
    filter: MoneyDifferenceFilter,
    sort: MoneyDifferenceSort,
  ) {
    this.filters.push(filter);
    const sign = sort.direction === 'asc' ? 1 : -1;
    return this.of(market)
      .filter(
        (row) =>
          (filter.status === null || statusOf(row) === filter.status) &&
          (filter.check === null || row.check === filter.check) &&
          (filter.sellerIds === null || filter.sellerIds.some((s) => row.sellerIds.includes(s))),
      )
      .sort(
        (a, b) => sign * (Temporal.Instant.compare(a.foundAt, b.foundAt) || (a.id < b.id ? -1 : 1)),
      );
  }
  runsSince(_market: MarketContext, since: Temporal.PlainDate) {
    return Promise.resolve(
      this.runs.filter(({ day }) => Temporal.PlainDate.compare(day, since) >= 0),
    );
  }
  open(market: MarketContext, limit: number) {
    return Promise.resolve(
      this.of(market)
        .filter((row) => statusOf(row) === 'open')
        .slice(0, limit),
    );
  }
  countOpenByCheck(market: MarketContext) {
    const counts = new Map<MoneyCheckName, number>();
    for (const row of this.of(market)) {
      if (statusOf(row) === 'open') counts.set(row.check, (counts.get(row.check) ?? 0) + 1);
    }
    return Promise.resolve(counts);
  }
  countByStatus(market: MarketContext) {
    const counts = { open: 0, cleared: 0, closed: 0 };
    for (const row of this.of(market)) counts[statusOf(row)] += 1;
    return Promise.resolve(counts);
  }
  page(
    market: MarketContext,
    filter: MoneyDifferenceFilter,
    sort: MoneyDifferenceSort,
    offset: number,
    limit: number,
    after: { readonly id: string } | null = null,
  ) {
    const all = this.matching(market, filter, sort);
    const start = after === null ? offset : all.findIndex((row) => row.id === after.id) + 1;
    return Promise.resolve(all.slice(start, start + limit));
  }
  idsPage(
    market: MarketContext,
    filter: MoneyDifferenceFilter,
    sort: MoneyDifferenceSort,
    limit: number,
  ) {
    return Promise.resolve(
      this.matching(market, filter, sort)
        .slice(0, limit)
        .map((row) => row.id),
    );
  }
  count(market: MarketContext, filter: MoneyDifferenceFilter) {
    const sort = { key: 'found', direction: 'desc' } as const;
    return Promise.resolve(this.matching(market, filter, sort).length);
  }
  byIds(market: MarketContext, ids: readonly Id<'MoneyDifference'>[]) {
    return Promise.resolve(this.of(market).filter((row) => ids.includes(row.id)));
  }
  close(
    market: MarketContext,
    wanted: Id<'MoneyDifference'>,
    closed: Parameters<AdminMoneyCheckReader['close']>[2],
  ) {
    const at = this.of(market).findIndex((row) => row.id === wanted);
    if (this.raced || at < 0) return Promise.resolve(false);
    this.rows[at] = {
      ...this.rows[at]!,
      closedAt: closed.at,
      closedBy: closed.by,
      closeReason: closed.reason,
    };
    return Promise.resolve(true);
  }
}

describe('what a difference is about in money', () => {
  const side = (amountMinor: bigint, currency = 'AUD') => ({ amountMinor, currency, state: null });
  it.each([
    ['what is missing between the two', side(100n), side(90n), 10n],
    ['whichever is more', side(90n), side(100n), 10n],
    ['a book below zero', side(-5n), side(5n), 10n],
    ['the whole of it when only one side knows it', null, side(70n), 70n],
    ['the whole of it when the state differs', side(70n), side(70n), 70n],
  ])('is %s', (_name, ours, other, amountMinor) => {
    expect(amountAtStake(ours, other)).toEqual({ amountMinor, currency: 'AUD' });
  });
  it('is no figure when nothing was read or the currencies differ', () => {
    expect(amountAtStake(null, null)).toBeNull();
    expect(amountAtStake(side(1n), side(1n, 'JPY'))).toBeNull();
  });
});

describe.each([['AU'], ['ZZ']] as const)('the page Money checks in market %s', (code) => {
  const currency = CURRENCIES[code];
  const market = testMarketContext(code, 'default');
  const actorOf = (population: 'admin' | 'seller', m = market): CallContext =>
    testCallContext(
      m,
      testAuthenticatedActor(m, {
        population,
        accountId: population === 'admin' ? ADMIN : id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? SELLER_A : null,
      }),
      `cp-${population}-money-checks`,
    );
  const admin = actorOf('admin');
  const system = testCallContext(market, 'system', 'cp-system-money-checks');

  let list: MemoryList;
  let holds: MemoryHolds;
  let names: FakeSellerNames;
  let search: FakeStoreSearch;
  let admins: FakeAdminNames;
  let stepUp: AllowingStepUp;
  let close: ScriptedProbe;
  let unit: FakeUnitOfWork;
  let entries: AuditEntry[];
  let deps: AdminMoneyCheckDependencies;

  beforeEach(() => {
    list = new MemoryList(code);
    holds = new MemoryHolds();
    names = new FakeSellerNames();
    names.names.set(SELLER_A, 'Corner Shop');
    names.names.set(SELLER_B, 'Spice Lane');
    search = new FakeStoreSearch(names.names);
    admins = new FakeAdminNames();
    admins.names.set(ADMIN, 'Dana Ali');
    stepUp = new AllowingStepUp();
    close = new ScriptedProbe(true);
    unit = new FakeUnitOfWork();
    admins.onRead = () => expect(unit.open).toBe(0);
    entries = [];
    deps = {
      unitOfWork: unit,
      list,
      moneyChecks: {
        // As the store answers: every day of every run, also those older than the page reads.
        coverage: () =>
          Promise.resolve(
            new Map(
              list.runs
                .filter(({ notRun }) => notRun === null)
                .map((run) => [coverageKey(run.check, run.day), run.startedAt]),
            ),
          ),
        firstDay: () =>
          Promise.resolve(
            list.runs.map(({ day }) => day).sort((a, b) => Temporal.PlainDate.compare(a, b))[0] ??
              null,
          ),
      },
      holds,
      payoutPolicy: new FixedPayoutPolicy(ZONES, CURRENCIES),
      sellerNames: names,
      storeSearch: search,
      adminNames: admins,
      stepUp,
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          expect(unit.open).toBe(1);
          entries.push(entry);
          return Promise.resolve();
        },
      },
      probes: { [COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE.key]: close },
      sheetWriter: new ExceljsSheetWriter(),
      clock: new FixedClock(NOW),
    };
  });

  const add = (n: number, over: Partial<ListedDifference> = {}): ListedDifference => {
    const at = NOW.subtract({ hours: 1 }).add({ minutes: n });
    const row: ListedDifference = {
      id: id<'MoneyDifference'>(0x1000 + n),
      check: 'refunds',
      kind: 'amount',
      subjectType: 'refund',
      subjectRef: id(0x2000 + n),
      providerRef: `re_${n}`,
      sellerIds: [],
      orderId: null,
      ours: { amountMinor: 1100n, currency, state: 'succeeded' },
      stripe: { amountMinor: 1000n, currency, state: 'succeeded' },
      firstDay: NEWEST,
      lastDay: NEWEST,
      foundAt: at,
      lastFoundAt: at,
      goneAt: null,
      closedAt: null,
      closedBy: null,
      closeReason: null,
      ...over,
    };
    list.rows.push(row);
    return row;
  };
  const ran = (check: MoneyCheckName, over: Partial<RunGroup> = {}): RunGroup => ({
    check,
    day: NEWEST,
    notRun: null,
    truncated: false,
    startedAt: NOW.subtract({ hours: 5 }),
    finishedAt: NOW.subtract({ hours: 5 }).add({ minutes: 1 }),
    ...over,
  });
  const allDays = (check: MoneyCheckName) =>
    Array.from({ length: DAYS_BACK }, (_, back) =>
      ran(check, { day: NEWEST.subtract({ days: back }) }),
    );
  const checks = async () =>
    new Map(must(await viewMoneyChecks(deps, admin)).map((view) => [view.check, view]));

  describe('what each check said last', () => {
    it('is not run before the first night, never agreement', async () => {
      const views = await checks();
      expect([...views.keys()]).toEqual([...MONEY_CHECKS]);
      for (const view of views.values()) {
        expect(view).toMatchObject({ state: 'not-run', reason: 'not-started', lastRunAt: null });
      }
    });

    it('is run when last night has an answer and no day is missing', async () => {
      list.runs = [...allDays('refunds'), ran('store-credit')];
      const views = await checks();
      expect(views.get('refunds')).toEqual({
        check: 'refunds',
        state: 'ran',
        reason: null,
        lastRunAt: NOW.subtract({ hours: 5 }).add({ minutes: 1 }),
        daysMissing: 0,
        daysLost: 0,
        truncated: false,
        openCount: 0,
        openAmounts: [],
      });
      // A book is read whole: one night is all there is.
      expect(views.get('store-credit')).toMatchObject({ state: 'ran', daysMissing: 0 });
    });

    it('says how many days of the month nobody compared', async () => {
      list.runs = allDays('refunds').slice(0, -2);
      list.runs.push(ran('refunds', { day: NEWEST.subtract({ days: 30 }), notRun: 'too-many' }));
      expect((await checks()).get('refunds')).toMatchObject({
        state: 'days-missing',
        reason: null,
        daysMissing: 2,
      });
    });

    it('never forgets a day that got too old to be asked for without an answer', async () => {
      const older = (back: number, over: Partial<RunGroup> = {}) =>
        ran('refunds', { day: NEWEST.subtract({ days: back }), ...over });
      list.runs = [...allDays('refunds'), older(33), older(32, { notRun: 'no-key' }), older(31)];
      expect((await checks()).get('refunds')).toMatchObject({
        state: 'days-missing',
        daysMissing: 1,
        daysLost: 1,
      });
      // The first run of all was that long ago for this check only: a book has no days.
      list.runs.push(ran('store-credit'));
      expect((await checks()).get('store-credit')).toMatchObject({ state: 'ran', daysLost: 0 });
    });

    it('says that there was more than it holds, whichever day was looked at last', async () => {
      const [newest, second, ...rest] = allDays('refunds');
      const later = { finishedAt: newest!.finishedAt.add({ minutes: 5 }) };
      list.runs = [{ ...newest!, truncated: true }, { ...second!, ...later }, ...rest];
      expect((await checks()).get('refunds')).toMatchObject({ state: 'ran', truncated: true });
      // A later answer for the same day counts instead of it.
      list.runs.push({ ...newest!, ...later });
      expect((await checks()).get('refunds')).toMatchObject({ truncated: false });
      // A book is read whole every night: only the last night counts.
      const before = { day: NEWEST.subtract({ days: 1 }), truncated: true };
      list.runs = [
        ran('store-credit', { ...before, finishedAt: NOW.subtract({ hours: 29 }) }),
        ran('store-credit'),
      ];
      expect((await checks()).get('store-credit')).toMatchObject({ truncated: false });
    });

    it('is not run when only an earlier night has an answer, with the reason of last night', async () => {
      const before = ran('store-credit', {
        day: NEWEST.subtract({ days: 1 }),
        startedAt: NOW.subtract({ hours: 29 }),
        finishedAt: NOW.subtract({ hours: 29 }),
      });
      list.runs = [before, ran('store-credit', { notRun: 'books-unavailable' })];
      expect((await checks()).get('store-credit')).toMatchObject({
        state: 'not-run',
        reason: 'books-unavailable',
        lastRunAt: before.finishedAt,
      });
    });

    it('waits two hours of the night before it says so', async () => {
      // The night begins at three: in Sydney 16:00Z, in Tokyo 18:00Z of the day before.
      const begins = Temporal.Instant.from(
        code === 'AU' ? '2026-10-20T16:00:00Z' : '2026-10-20T18:00:00Z',
      );
      list.runs = [ran('store-credit')];
      const at = async (hours: number) => {
        deps = { ...deps, clock: new FixedClock(begins.add({ minutes: hours * 60 - 1 })) };
        return (await checks()).get('store-credit')!.state;
      };
      expect([await at(1), await at(2), await at(3)]).toEqual(['ran', 'ran', 'not-run']);
    });

    it('adds up the open differences per currency, and says when there are too many', async () => {
      add(1);
      add(2, { ours: null });
      add(3, { stripe: { amountMinor: 7n, currency: 'EUR', state: null }, ours: null });
      add(4, { goneAt: NOW });
      add(5, { closedAt: NOW, closedBy: ADMIN, closeReason: 'expected' });
      expect((await checks()).get('refunds')).toMatchObject({
        openCount: 3,
        openAmounts: [
          { amountMinor: 1100n, currency },
          { amountMinor: 7n, currency: 'EUR' },
        ].sort((a, b) => (a.currency < b.currency ? -1 : 1)),
      });
      for (let n = 10; n < SUMMED_AT_MOST + 10; n += 1) add(n);
      expect((await checks()).get('refunds')).toMatchObject({
        openCount: SUMMED_AT_MOST + 3,
        openAmounts: null,
      });
    });
  });

  describe('the list', () => {
    it('opens on the open ones, newest first, with the counts of every view', async () => {
      const a = add(1, { sellerIds: [SELLER_A] });
      const b = add(2);
      add(3, { goneAt: NOW });
      add(4, { closedAt: NOW, closedBy: ADMIN, closeReason: 'expected' });
      const page = must(await listMoneyDifferences(deps, admin, {}));
      expect(page.differences.map((row) => row.id)).toEqual([b.id, a.id]);
      expect(page).toMatchObject({
        counts: { open: 2, closed: 1, cleared: 1, all: 4 },
        total: 2,
        page: 1,
        pageSize: 25,
        nextCursor: null,
      });
      expect(page.differences[1]).toMatchObject({
        status: 'open',
        seller: { sellerId: SELLER_A, storeName: 'Corner Shop' },
        amount: { amountMinor: 100n, currency },
        actions: ['open', 'close'],
      });
      const all = must(await listMoneyDifferences(deps, admin, { view: 'all' }));
      expect(all.differences.map((row) => row.actions)).toEqual([
        ['open'],
        ['open'],
        ['open', 'close'],
        ['open', 'close'],
      ]);
      // Without the key the menu does not offer it; without the names the id is shown.
      close.held = false;
      names.unavailable = true;
      const plain = must(await listMoneyDifferences(deps, admin, {}));
      expect(plain.differences[1]).toMatchObject({
        actions: ['open'],
        seller: { sellerId: SELLER_A, storeName: null },
      });
    });

    it('goes from page to page with a cursor', async () => {
      const rows = [add(1), add(2), add(3)];
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let turn = 0; turn < 3; turn += 1) {
        const page = must(
          await listMoneyDifferences(deps, admin, { limit: 1, ...(cursor ? { cursor } : {}) }),
        );
        expect([page.total, page.page]).toEqual([null, null]);
        seen.push(...page.differences.map((row) => row.id));
        cursor = page.nextCursor ?? undefined;
      }
      expect(cursor).toBeUndefined();
      expect(seen).toEqual(rows.map((row) => row.id).reverse());
    });

    it('searches by store, and refuses the search when stores cannot be read', async () => {
      const a = add(1, { sellerIds: [SELLER_A] });
      add(2, { sellerIds: [SELLER_B] });
      const page = must(await listMoneyDifferences(deps, admin, { search: 'corner' }));
      expect(page.differences.map((row) => row.id)).toEqual([a.id]);
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      search.failing = true;
      expect(await listMoneyDifferences(deps, admin, { search: 'corner' })).toEqual(
        err({ code: 'commission-payouts.search-unavailable' }),
      );
      expect(JSON.stringify(warn.mock.calls)).not.toContain('corner');
      warn.mockRestore();
    });

    it('passes the filters on as they were given', async () => {
      const from = '2026-10-01T00:00:00Z';
      must(
        await listMoneyDifferences(deps, admin, {
          view: 'closed',
          check: 'store-credit',
          q: ' re_1 ',
          sellerId: SELLER_A,
          from,
        }),
      );
      expect(list.filters[0]).toEqual({
        status: 'closed',
        check: 'store-credit',
        reference: 're_1',
        from: Temporal.Instant.from(from),
        to: null,
        sellerIds: [SELLER_A],
      });
    });

    it.each([
      [{ view: 'held' }, 'view', 'value'],
      [{ check: 'stripe' }, 'check', 'value'],
      [{ q: "x' OR 1" }, 'q', 'format'],
      [{ search: 'a' }, 'search', 'length'],
      [{ sellerId: 'me' }, 'sellerId', 'format'],
      [{ from: 'yesterday' }, 'from', 'format'],
      [{ from: '2026-10-02T00:00:00Z', to: '2026-10-01T00:00:00Z' }, 'to', 'range'],
      [{ sort: 'amount' }, 'sort', 'value'],
      [{ direction: 'up' }, 'direction', 'value'],
      [{ pageSize: 101 }, 'pageSize', 'range'],
      [{ page: 1, limit: 5 }, 'page', 'with-cursor'],
      [{ cursor: 'x' }, 'cursor', 'format'],
    ])('refuses %j', async (input, path, code_) => {
      expect(await listMoneyDifferences(deps, admin, input)).toEqual(
        err({ code: 'validation.failed', fields: [{ path, code: code_ }] }),
      );
    });
  });

  describe('one difference', () => {
    it('names every seller it holds and who closed it', async () => {
      const row = add(1, {
        check: 'seller-transfers',
        sellerIds: [SELLER_A],
        closedAt: NOW,
        closedBy: ADMIN,
        closeReason: 'money-recovered',
      });
      for (const [n, sellerId, releasedAt] of [
        [1, SELLER_A, null],
        [2, SELLER_B, NOW],
      ] as const) {
        const hold = {
          id: id<'PayoutHold'>(0x700 + n),
          sellerId,
          sellerOrderId: null,
          reason: 'admin-review',
          origin: 'system',
          sourceRef: row.id,
          releasedAt,
        } as unknown as PayoutHoldRecord;
        await holds.insertIfAbsent(market, hold);
      }
      expect(must(await viewMoneyDifference(deps, admin, { differenceId: row.id }))).toMatchObject({
        status: 'closed',
        closeReason: 'money-recovered',
        closedByName: 'Dana Ali',
        actions: ['open'],
        holds: [
          { sellerId: SELLER_A, storeName: 'Corner Shop', releasedAt: null },
          { sellerId: SELLER_B, storeName: 'Spice Lane', releasedAt: NOW },
        ],
      });
    });

    it('does not know one of another Market, or a bad id', async () => {
      const row = add(1);
      const elsewhere = actorOf('admin', testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default'));
      const missing = err({ code: 'commission-payouts.money-difference-not-found' });
      expect(await viewMoneyDifference(deps, elsewhere, { differenceId: row.id })).toEqual(missing);
      expect(
        await closeMoneyDifference(deps, elsewhere, { differenceId: row.id, reason: 'expected' }),
      ).toEqual(missing);
      expect(await viewMoneyDifference(deps, admin, { differenceId: 'x' })).toMatchObject({
        error: { code: 'validation.failed' },
      });
    });
  });

  describe('closing', () => {
    const closing = (differenceId: unknown, reason: unknown = 'books-corrected') =>
      closeMoneyDifference(deps, admin, { differenceId, reason });

    it('spends one two-step code, writes the reason and an audit entry, and moves nothing else', async () => {
      const row = add(1, { check: 'seller-transfers', sellerIds: [SELLER_A] });
      expect(await closing(row.id)).toEqual(
        ok({ differenceId: row.id, reason: 'books-corrected', closedAt: NOW }),
      );
      // The code was given for this difference and opens no other.
      expect(stepUp.spent).toEqual(['commission-payouts.money-check.close']);
      expect(stepUp.subjects).toEqual([row.id]);
      expect(list.rows[0]).toEqual({
        ...row,
        closedAt: NOW,
        closedBy: ADMIN,
        closeReason: 'books-corrected',
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        action: 'commission-payouts.money-difference.close',
        targetId: row.id,
        after: {
          check: 'seller-transfers',
          kind: 'amount',
          sellerId: SELLER_A,
          reason: 'books-corrected',
        },
      });
      expect(holds.rows.size).toBe(0);
      // A second time it is not open any more, and no code is spent on finding that out.
      expect(await closing(row.id)).toEqual(
        err({ code: 'commission-payouts.money-difference.not-open' }),
      );
      expect(stepUp.spent).toHaveLength(1);
    });

    it('refuses one that has cleared, an unknown one and an unknown reason, without a code', async () => {
      const gone = add(1, { goneAt: NOW });
      const live = add(2);
      expect(await closing(gone.id)).toEqual(
        err({ code: 'commission-payouts.money-difference.not-open' }),
      );
      expect(await closing(id(0x9999))).toEqual(
        err({ code: 'commission-payouts.money-difference-not-found' }),
      );
      for (const reason of ['because', '', undefined, 1]) {
        expect(await closing(live.id, reason ?? null)).toEqual(
          err({ code: 'validation.failed', fields: [{ path: 'reason', code: 'value' }] }),
        );
      }
      expect(stepUp.spent).toEqual([]);
      expect(entries).toEqual([]);
    });

    it('writes nothing without the code, or when somebody else was faster', async () => {
      const row = add(1);
      const required = { code: 'second-factor.required', actionKey: 'x' } as const;
      const allowing = deps;
      deps = { ...deps, stepUp: { consume: () => Promise.resolve(err(required)) } };
      expect(await closing(row.id)).toEqual(err({ ...required, subject: row.id }));
      deps = allowing;
      list.raced = true;
      expect(await closing(row.id)).toEqual(
        err({ code: 'commission-payouts.money-difference.not-open' }),
      );
      expect(entries).toEqual([]);
      expect(list.rows[0]).toEqual(row);
    });
  });

  describe('the export', () => {
    const linesOf = async (file: ExportFile) => {
      let out = '';
      for await (const chunk of file.chunks) out += typeof chunk === 'string' ? chunk : '';
      return out.split('\r\n').filter(Boolean);
    };

    it('writes the rows of the list with the chosen columns, amounts as decimals', async () => {
      const row = add(1, { sellerIds: [SELLER_A] });
      add(2, { goneAt: NOW });
      const file = must(
        await exportMoneyDifferences(deps, admin, { columns: 'seller,close-reason' }),
      );
      expect(file.filename).toBe('money-differences-2026-10-20.csv');
      const lines = await linesOf(file);
      expect(lines).toHaveLength(2);
      const amounts = code === 'AU' ? ['11.00', '10.00', '1.00'] : ['1100', '1000', '100'];
      for (const text of [row.id, row.subjectRef, 'Corner Shop', 'open', currency, ...amounts]) {
        expect(lines[1]).toContain(text);
      }
      expect(lines[1]).not.toContain('re_1');
      expect(lines[0]).toContain('Closed because');
    });

    it('writes the chosen rows only, and refuses the file for one it does not know', async () => {
      const [a, , c] = [add(1), add(2), add(3, { goneAt: NOW })];
      const file = must(await exportMoneyDifferences(deps, admin, { ids: `${c.id},${a.id}` }));
      expect((await linesOf(file)).slice(1).map((line) => line.split(',')[0])).toEqual([
        c.id,
        a.id,
      ]);
      expect(await exportMoneyDifferences(deps, admin, { ids: `${a.id},${id(0x9999)}` })).toEqual(
        err({ code: 'commission-payouts.money-difference-not-found' }),
      );
      expect(await exportMoneyDifferences(deps, admin, { page: 2 })).toMatchObject({
        error: { fields: [{ path: 'page', code: 'unknown' }] },
      });
      search.capped = true;
      expect(await exportMoneyDifferences(deps, admin, { search: 'corner' })).toMatchObject({
        error: { fields: [{ path: 'search', code: 'too-broad' }] },
      });
    });
  });

  it('answers platform admins only', async () => {
    const row = add(1);
    for (const context of [actorOf('seller'), system]) {
      for (const answer of [
        viewMoneyChecks(deps, context),
        listMoneyDifferences(deps, context, {}),
        viewMoneyDifference(deps, context, { differenceId: row.id }),
        closeMoneyDifference(deps, context, { differenceId: row.id, reason: 'expected' }),
        exportMoneyDifferences(deps, context, {}),
      ]) {
        expect(await answer).toEqual(err({ code: 'access.denied' }));
      }
    }
  });
});
