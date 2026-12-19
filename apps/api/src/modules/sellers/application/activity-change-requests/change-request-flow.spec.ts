import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { ActivityChangeRequestRecord } from '../../domain/seller-activity-change-request';
import type { StoredActivityAssignment } from '../../domain/seller-business-activities';
import type { AdminStoreNamesReader } from '../ports/admin-store-names.reader';
import type {
  BusinessActivityDirectory,
  BusinessActivityLabels,
} from '../ports/business-activity-directory';
import type {
  ActivityChangeRequestFilter,
  SellerActivityChangeRequestRepository,
} from '../ports/seller-activity-change-request.repository';
import type { SellerBusinessActivityRepository } from '../ports/seller-business-activity.repository';
import { bulkDecide, exportQueue } from './change-request-bulk-export';
import {
  approveRequest,
  countOpen,
  createOwnRequest,
  listQueue,
  readOwnRequests,
  turnDownRequest,
  withdrawOwnRequest,
} from './change-request-flow';

// Seller activity change requests (business activities v2 phase 3) in memory, on both Market
// fixtures. The table, its CHECKs, the one-open index and the grants are covered by
// test/db/seller-activity-change-requests.db-spec.ts.

const START = Temporal.Instant.from('2026-12-19T10:00:00Z');
const k = (market: MarketContext, id: string): string => `${market.marketId}|${id}`;

class Requests implements SellerActivityChangeRequestRepository {
  readonly rows = new Map<string, ActivityChangeRequestRecord>();

  create(
    market: MarketContext,
    entry: Parameters<SellerActivityChangeRequestRepository['create']>[1],
  ) {
    const open = [...this.rows.entries()].some(
      ([key, row]) =>
        key.startsWith(`${market.marketId}|`) &&
        row.sellerId === entry.sellerId &&
        row.status === 'open',
    );
    if (open) throw new Error('unique');
    this.rows.set(k(market, entry.id), {
      id: entry.id,
      sellerId: entry.sellerId,
      status: 'open',
      version: 1,
      before: entry.before,
      requested: entry.requested,
      note: entry.note,
      requestedBy: entry.by,
      requestedAt: entry.at,
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
    });
    return Promise.resolve();
  }
  findById(market: MarketContext, id: Id<'SellerActivityChangeRequest'>) {
    return Promise.resolve(this.rows.get(k(market, id)) ?? null);
  }
  #of(market: MarketContext) {
    return [...this.rows.entries()]
      .filter(([key]) => key.startsWith(`${market.marketId}|`))
      .map(([, row]) => row);
  }
  findOpen(market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(
      this.#of(market).find((row) => row.sellerId === sellerId && row.status === 'open') ?? null,
    );
  }
  latestOf(market: MarketContext, sellerId: Id<'Seller'>, limit: number) {
    return Promise.resolve(
      this.#of(market)
        .filter((row) => row.sellerId === sellerId)
        .sort(
          (a, b) =>
            Temporal.Instant.compare(b.requestedAt, a.requestedAt) || b.id.localeCompare(a.id),
        )
        .slice(0, limit),
    );
  }
  countSince(market: MarketContext, sellerId: Id<'Seller'>, since: Temporal.Instant) {
    return Promise.resolve(
      this.#of(market).filter(
        (row) => row.sellerId === sellerId && Temporal.Instant.compare(row.requestedAt, since) >= 0,
      ).length,
    );
  }
  decide(
    market: MarketContext,
    id: Id<'SellerActivityChangeRequest'>,
    version: number,
    decision: Parameters<SellerActivityChangeRequestRepository['decide']>[3],
  ) {
    const row = this.rows.get(k(market, id));
    if (row === undefined || row.status !== 'open' || row.version !== version) {
      return Promise.resolve(false);
    }
    this.rows.set(k(market, id), {
      ...row,
      status: decision.status,
      version: version + 1,
      decidedBy: decision.by,
      decidedAt: decision.at,
      decisionReason: decision.reason,
    });
    return Promise.resolve(true);
  }
  #match(market: MarketContext, filter: ActivityChangeRequestFilter) {
    return this.#of(market).filter(
      (row) =>
        (filter.statuses === null || filter.statuses.includes(row.status)) &&
        (filter.sellerId === null || row.sellerId === filter.sellerId) &&
        (filter.activityId === null ||
          row.requested.mainActivityId === filter.activityId ||
          row.requested.extraActivityIds.includes(filter.activityId) ||
          row.before.mainActivityId === filter.activityId ||
          row.before.extraActivityIds.includes(filter.activityId)),
    );
  }
  page(
    market: MarketContext,
    filter: ActivityChangeRequestFilter,
    sort: { direction: 'asc' | 'desc' },
    offset: number,
    limit: number,
  ) {
    const sign = sort.direction === 'asc' ? 1 : -1;
    return Promise.resolve(
      this.#match(market, filter)
        .sort(
          (a, b) =>
            sign *
            (Temporal.Instant.compare(a.requestedAt, b.requestedAt) || a.id.localeCompare(b.id)),
        )
        .slice(offset, offset + limit),
    );
  }
  count(market: MarketContext, filter: ActivityChangeRequestFilter) {
    return Promise.resolve(this.#match(market, filter).length);
  }
  async ids(
    market: MarketContext,
    filter: ActivityChangeRequestFilter,
    sort: { direction: 'asc' | 'desc' },
    limit: number,
  ) {
    return (await this.page(market, filter, sort, 0, limit)).map((row) => row.id);
  }
  byIds(market: MarketContext, ids: readonly Id<'SellerActivityChangeRequest'>[]) {
    return Promise.resolve(
      ids.flatMap((id) => (this.rows.has(k(market, id)) ? [this.rows.get(k(market, id))!] : [])),
    );
  }
}

function setUp() {
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const requests = new Requests();
  const held = new Map<string, StoredActivityAssignment>();
  const sellers = new Set<string>();
  const changeLog: { reason: string; sellerId: string }[] = [];
  const businessActivities = {
    lock: (market: MarketContext, sellerId: Id<'Seller'>) =>
      Promise.resolve(sellers.has(k(market, sellerId))),
    find: (market: MarketContext, sellerIds: readonly Id<'Seller'>[]) => {
      const found = new Map<Id<'Seller'>, StoredActivityAssignment>();
      for (const id of sellerIds) {
        const row = held.get(k(market, id));
        if (row !== undefined) found.set(id, row);
      }
      return Promise.resolve(found);
    },
    replace: (market: MarketContext, sellerId: Id<'Seller'>, next: StoredActivityAssignment) => {
      held.set(k(market, sellerId), {
        mainActivityId: next.mainActivityId,
        extraActivityIds: next.extraActivityIds,
      });
      return Promise.resolve();
    },
    appendChange: (_m: MarketContext, entry: { reason: string; sellerId: string }) => {
      changeLog.push({ reason: entry.reason, sellerId: entry.sellerId });
      return Promise.resolve();
    },
  } as unknown as SellerBusinessActivityRepository;
  const audits: AuditEntry[] = [];
  const audit: AuditWriter = {
    record: (_c, entry) => {
      audits.push(entry);
      return Promise.resolve();
    },
  };
  const events: { type: string; payload: unknown }[] = [];
  const outbox = {
    append: (_c: CallContext, records: readonly { type: string; payload: unknown }[]) => {
      events.push(...records.map((record) => ({ type: record.type, payload: record.payload })));
      return Promise.resolve();
    },
  } as unknown as OutboxWriter;
  const active = new Set<string>();
  let directoryDown = false;
  const activityDirectory: BusinessActivityDirectory = {
    activeIds: (_c, requested) =>
      directoryDown
        ? Promise.resolve(err({ code: 'business-activity-directory.unavailable' }))
        : Promise.resolve(ok(new Set(requested.filter((id) => active.has(id))))),
  };
  const activityLabels: BusinessActivityLabels = {
    labelsOf: (_c, wanted) =>
      Promise.resolve(
        ok(
          new Map(
            wanted.map((id) => [
              id,
              {
                code: `c-${id.slice(-4)}`,
                name: `Activity ${id.slice(-4)}`,
                active: active.has(id),
              },
            ]),
          ),
        ),
      ),
  };
  const names = new Map<string, string>();
  const adminStoreNames: AdminStoreNamesReader = {
    storeNames: (market, sellerIds) =>
      Promise.resolve(
        new Map(
          sellerIds.flatMap((id) =>
            names.has(k(market, id))
              ? [[id, { approved: names.get(k(market, id))!, file: null }]]
              : [],
          ),
        ),
      ),
  };
  const actors: ChangeActorSource = {
    labelsOf: (_c, wanted) =>
      Promise.resolve(
        new Map(wanted.map((id) => [id, { kind: 'member', displayName: 'Ava Admin' } as never])),
      ),
  };
  let over = false;
  const counters = {
    reserve: (_m: MarketContext, list: readonly { limit: { kind: string } }[]) =>
      Promise.resolve(
        list.map((c) => ({
          kind: c.limit.kind,
          count: over ? 1_000_000 : 1,
          windowStartedAt: START,
        })),
      ),
  } as never;
  const unitOfWork: UnitOfWork = { run: (_market, work) => work(), runOnce: noRunOnce };
  const deps = {
    unitOfWork,
    activityChangeRequests: requests,
    businessActivities,
    activityDirectory,
    audit,
    outbox,
    ids,
    clock,
    counters,
    counterKeys: { keyOf: () => new Uint8Array(32) },
  };
  const queue = {
    unitOfWork,
    activityChangeRequests: requests,
    businessActivities,
    adminStoreNames,
    actors,
    activityLabels,
    audit,
    sheetWriter: { xlsx: () => (async function* () {})() } as never,
    clock,
  };
  return {
    clock,
    ids,
    requests,
    held,
    sellers,
    changeLog,
    audits,
    events,
    active,
    names,
    deps,
    queue,
    breakDirectory: () => void (directoryDown = true),
    throttle: () => void (over = true),
  };
}
type Setup = ReturnType<typeof setUp>;

const contextOf = (
  t: Setup,
  market: MarketContext,
  population: 'seller' | 'admin',
  sellerId: Id<'Seller'> | null,
): CallContext =>
  testCallContext(
    market,
    testAuthenticatedActor(market, {
      population,
      accountId: t.ids.next<'Account'>(),
      sessionId: t.ids.next<'Session'>(),
      sellerId,
    }),
  );

async function textOf(chunks: AsyncIterable<string | Uint8Array>): Promise<string> {
  let text = '';
  for await (const chunk of chunks) text += typeof chunk === 'string' ? chunk : '';
  return text;
}

beforeAll(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});
afterAll(() => jest.restoreAllMocks());

describe.each([['AU'], ['ZZ']])('seller activity change requests in %s', (code) => {
  const market = testMarketContext(code, 'default');

  /** An approved seller carrying `a` as main, with `b` and `c` active too. */
  function withSeller() {
    const t = setUp();
    const sellerId = t.ids.next<'Seller'>();
    t.sellers.add(k(market, sellerId));
    const [a, b, c] = [
      t.ids.next<'BusinessActivity'>(),
      t.ids.next<'BusinessActivity'>(),
      t.ids.next<'BusinessActivity'>(),
    ];
    for (const id of [a, b, c]) t.active.add(id);
    t.held.set(k(market, sellerId), { mainActivityId: a, extraActivityIds: [] });
    t.names.set(k(market, sellerId), 'Corner Butcher');
    const seller = contextOf(t, market, 'seller', sellerId);
    const admin = contextOf(t, market, 'admin', null);
    return { t, sellerId, a, b, c, seller, admin };
  }

  it('lets a seller ask for another set, once at a time, and keeps what they carry', async () => {
    const { t, sellerId, a, b, seller } = withSeller();
    const made = await createOwnRequest(t.deps, seller, {
      mainActivityId: a,
      extraActivityIds: [b],
      note: '  We now sell fish too.  ',
    });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.value).toMatchObject({
      status: 'open',
      version: 1,
      note: 'We now sell fish too.',
      before: { mainActivityId: a, extraActivityIds: [] },
      requested: { mainActivityId: a, extraActivityIds: [b] },
    });
    expect(t.held.get(k(market, sellerId))).toEqual({ mainActivityId: a, extraActivityIds: [] });
    expect(t.audits.map((entry) => entry.action)).toEqual([
      'sellers.activity-change-request.create',
    ]);

    const again = await createOwnRequest(t.deps, seller, {
      mainActivityId: b,
      extraActivityIds: [],
    });
    expect(again).toEqual(err({ code: 'activity-request.open-exists' }));

    const read = await readOwnRequests(t.deps, seller);
    expect(read.ok && read.value.open?.id).toBe(made.value.id);
    expect(read.ok && read.value.latest.length).toBe(1);
  });

  it('refuses the set the seller already carries, an inactive activity and a long note', async () => {
    const { t, a, b, c, seller } = withSeller();
    expect(
      await createOwnRequest(t.deps, seller, { mainActivityId: a, extraActivityIds: [] }),
    ).toEqual(err({ code: 'validation.failed', fields: [{ path: '', code: 'unchanged' }] }));
    t.active.delete(c);
    expect(
      await createOwnRequest(t.deps, seller, { mainActivityId: a, extraActivityIds: [c] }),
    ).toEqual(
      err({
        code: 'validation.failed',
        fields: [{ path: 'extraActivityIds.0', code: 'not-active' }],
      }),
    );
    expect(
      await createOwnRequest(t.deps, seller, {
        mainActivityId: b,
        extraActivityIds: [],
        note: 'x'.repeat(501),
      }),
    ).toEqual(err({ code: 'validation.failed', fields: [{ path: 'note', code: 'length' }] }));
    // A hidden or reordering character is refused; the Persian joiners are not.
    expect(
      await createOwnRequest(t.deps, seller, {
        mainActivityId: b,
        extraActivityIds: [],
        note: 'abc\u202Edef',
      }),
    ).toEqual(err({ code: 'validation.failed', fields: [{ path: 'note', code: 'characters' }] }));
    expect(
      await createOwnRequest(t.deps, seller, { mainActivityId: b, extraActivityIds: [], extra: 1 }),
    ).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'extra', code: 'unknown-field' }] }),
    );
    t.breakDirectory();
    expect(
      await createOwnRequest(t.deps, seller, { mainActivityId: b, extraActivityIds: [] }),
    ).toEqual(err({ code: 'sellers.unavailable' }));
    expect(t.requests.rows.size).toBe(0);
  });

  it('refuses an admin, and an eleventh request in a day', async () => {
    const { t, a, b, seller, admin } = withSeller();
    expect(
      await createOwnRequest(t.deps, admin, { mainActivityId: b, extraActivityIds: [] }),
    ).toEqual(err({ code: 'access.denied' }));
    for (let n = 0; n < 10; n += 1) {
      const made = await createOwnRequest(t.deps, seller, {
        mainActivityId: n % 2 === 0 ? b : a,
        extraActivityIds: n % 2 === 0 ? [] : [b],
      });
      expect(made.ok).toBe(true);
      if (made.ok) await withdrawOwnRequest(t.deps, seller, made.value.id, { version: 1 });
    }
    expect(
      await createOwnRequest(t.deps, seller, { mainActivityId: b, extraActivityIds: [] }),
    ).toEqual(err({ code: 'activity-request.too-many' }));
    t.throttle();
    const throttled = await createOwnRequest(t.deps, seller, {
      mainActivityId: b,
      extraActivityIds: [],
    });
    expect(!throttled.ok && throttled.error.code).toBe('request.throttled');
  });

  it("withdraws the seller's own open request only, at the version read", async () => {
    const { t, b, seller } = withSeller();
    const made = await createOwnRequest(t.deps, seller, {
      mainActivityId: b,
      extraActivityIds: [],
    });
    if (!made.ok) throw new Error('setup');
    const strangerId = t.ids.next<'Seller'>();
    t.sellers.add(k(market, strangerId));
    const stranger = contextOf(t, market, 'seller', strangerId);
    expect(await withdrawOwnRequest(t.deps, stranger, made.value.id, { version: 1 })).toEqual(
      err({ code: 'activity-request.not-found' }),
    );
    expect(await withdrawOwnRequest(t.deps, seller, made.value.id, { version: 2 })).toEqual(
      err({ code: 'conflict.stale' }),
    );
    const done = await withdrawOwnRequest(t.deps, seller, made.value.id, { version: 1 });
    expect(done.ok && done.value.status).toBe('withdrawn');
    expect(await withdrawOwnRequest(t.deps, seller, made.value.id, { version: 2 })).toEqual(
      err({ code: 'activity-request.not-open' }),
    );
    // No mail goes out for a withdrawal.
    expect(t.events).toEqual([]);
  });

  it('approves: the seller carries the requested set, with a change-log row and an event', async () => {
    const { t, sellerId, a, b, seller, admin } = withSeller();
    const made = await createOwnRequest(t.deps, seller, {
      mainActivityId: b,
      extraActivityIds: [a],
    });
    if (!made.ok) throw new Error('setup');
    expect(await approveRequest(t.deps, admin, made.value.id, { version: 3 })).toEqual(
      err({ code: 'conflict.stale' }),
    );
    const done = await approveRequest(t.deps, admin, made.value.id, { version: 1 });
    expect(done).toEqual(ok({ id: made.value.id, status: 'approved', version: 2, changed: true }));
    expect(t.held.get(k(market, sellerId))).toEqual({ mainActivityId: b, extraActivityIds: [a] });
    expect(t.changeLog).toEqual([{ reason: 'Approved the seller request', sellerId }]);
    expect(t.audits.map((entry) => entry.action)).toEqual([
      'sellers.activity-change-request.create',
      'sellers.business-activities.change',
      'sellers.activity-change-request.close',
    ]);
    expect(t.events).toEqual([
      {
        type: 'sellers.activity-change-request-decided.v1',
        payload: { requestId: made.value.id, sellerId, outcome: 'approved' },
      },
    ]);
    expect(await approveRequest(t.deps, admin, made.value.id, { version: 2 })).toEqual(
      err({ code: 'activity-request.not-open' }),
    );
    expect(await approveRequest(t.deps, seller, made.value.id, { version: 2 })).toEqual(
      err({ code: 'access.denied' }),
    );
  });

  it('refuses to approve a request naming an activity that is no longer active', async () => {
    const { t, sellerId, a, b, seller, admin } = withSeller();
    const made = await createOwnRequest(t.deps, seller, {
      mainActivityId: b,
      extraActivityIds: [],
    });
    if (!made.ok) throw new Error('setup');
    t.active.delete(b);
    expect(
      await approveRequest(t.deps, admin, made.value.id, { version: 1, reason: 'ok' }),
    ).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'mainActivityId', code: 'not-active' }] }),
    );
    expect(t.held.get(k(market, sellerId))).toEqual({ mainActivityId: a, extraActivityIds: [] });
    expect(t.requests.rows.get(k(market, made.value.id))?.status).toBe('open');
  });

  it('turns down with a reason the seller reads, and refuses one without', async () => {
    const { t, sellerId, a, b, seller, admin } = withSeller();
    const made = await createOwnRequest(t.deps, seller, {
      mainActivityId: b,
      extraActivityIds: [],
    });
    if (!made.ok) throw new Error('setup');
    expect(await turnDownRequest(t.deps, admin, made.value.id, { version: 1 })).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'reason', code: 'required' }] }),
    );
    const done = await turnDownRequest(t.deps, admin, made.value.id, {
      version: 1,
      // A Persian reason keeps its zero-width non-joiner (U+200C).
      reason: 'اول مجوز غذای دریایی لازم\u200Cاست.',
    });
    expect(done.ok && done.value.status).toBe('turned-down');
    expect(t.held.get(k(market, sellerId))).toEqual({ mainActivityId: a, extraActivityIds: [] });
    expect(t.events.map((event) => (event.payload as { outcome: string }).outcome)).toEqual([
      'turned-down',
    ]);
    const read = await readOwnRequests(t.deps, seller);
    expect(read.ok && read.value.latest[0]).toMatchObject({
      status: 'turned-down',
      reason: 'اول مجوز غذای دریایی لازم\u200Cاست.',
    });
  });

  it('lists the queue by view with counts, store names and the current set', async () => {
    const one = withSeller();
    const { t, a, b, admin } = one;
    const made = await createOwnRequest(t.deps, one.seller, {
      mainActivityId: b,
      extraActivityIds: [a],
    });
    if (!made.ok) throw new Error('setup');
    const page = await listQueue(t.queue, admin, {});
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    expect(page.value.counts).toEqual({
      open: 1,
      approved: 0,
      'turned-down': 0,
      withdrawn: 0,
      all: 1,
    });
    expect(page.value.total).toBe(1);
    expect(page.value.items[0]).toMatchObject({
      id: made.value.id,
      storeName: 'Corner Butcher',
      current: { mainActivityId: a, extraActivityIds: [] },
      added: [b],
      removed: [],
      mainChanged: true,
      actions: ['approve', 'turn-down'],
      decidedBy: null,
    });
    await turnDownRequest(t.deps, admin, made.value.id, { version: 1, reason: 'Not yet.' });
    const decided = await listQueue(t.queue, admin, { view: 'turned-down' });
    expect(decided.ok && decided.value.items[0]).toMatchObject({
      status: 'turned-down',
      decidedBy: { kind: 'staff', name: 'Ava Admin' },
      actions: [],
    });
    expect((await listQueue(t.queue, admin, { view: 'open' })).ok).toBe(true);
    expect(await listQueue(t.queue, admin, { view: 'nope' })).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'view', code: 'value' }] }),
    );
    expect(await listQueue(t.queue, admin, { colour: 'red' })).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'colour', code: 'unknown' }] }),
    );
    expect(await listQueue(t.queue, one.seller, {})).toEqual(err({ code: 'access.denied' }));
    expect(await countOpen(t.queue, admin)).toEqual(ok({ open: 0 }));
  });

  it('decides in bulk, each on its own, and refuses more than 50', async () => {
    const one = withSeller();
    const { t, b, admin } = one;
    const made = await createOwnRequest(t.deps, one.seller, {
      mainActivityId: b,
      extraActivityIds: [],
    });
    if (!made.ok) throw new Error('setup');
    const missing = t.ids.next<'SellerActivityChangeRequest'>();
    const done = await bulkDecide(t.deps, admin, {
      action: 'approve',
      items: [
        { id: made.value.id, version: 1 },
        { id: missing, version: 1 },
      ],
    });
    expect(done).toEqual(
      ok({
        action: 'approve',
        results: [
          { id: made.value.id, outcome: 'done' },
          { id: missing, outcome: 'failed', reason: 'activity-request.not-found' },
        ],
        counts: { done: 1, skipped: 0, failed: 1 },
      }),
    );
    // Decided meanwhile: skipped, never forced.
    expect(
      await bulkDecide(t.deps, admin, {
        action: 'turn-down',
        reason: 'Late',
        items: [{ id: made.value.id, version: 1 }],
      }),
    ).toEqual(
      ok({
        action: 'turn-down',
        results: [{ id: made.value.id, outcome: 'skipped', reason: 'activity-request.not-open' }],
        counts: { done: 0, skipped: 1, failed: 0 },
      }),
    );
    const many = Array.from({ length: 51 }, () => ({
      id: t.ids.next<'SellerActivityChangeRequest'>(),
      version: 1,
    }));
    expect(await bulkDecide(t.deps, admin, { action: 'approve', items: many })).toEqual(
      err({ code: 'batch.too-large', max: 50 }),
    );
    expect(await bulkDecide(t.deps, admin, { action: 'delete', items: [] })).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'action', code: 'value' }] }),
    );
    // The same request twice is refused before anything is decided.
    expect(
      await bulkDecide(t.deps, admin, {
        action: 'turn-down',
        reason: 'Twice',
        items: [
          { id: missing, version: 1 },
          { id: missing, version: 1 },
        ],
      }),
    ).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'items.1.id', code: 'duplicate' }] }),
    );
  });

  it('writes the file with activity names and records who took it', async () => {
    const one = withSeller();
    const { t, a, b, admin } = one;
    const made = await createOwnRequest(t.deps, one.seller, {
      mainActivityId: b,
      extraActivityIds: [a],
      note: '=cmd',
    });
    if (!made.ok) throw new Error('setup');
    const file = await exportQueue(t.queue, admin, { format: 'csv', columns: 'request-id' });
    expect(file.ok).toBe(true);
    if (!file.ok) return;
    const text = await textOf(file.value.chunks);
    expect(text).toContain('Requested,Store,Status');
    expect(text).toContain('Corner Butcher');
    expect(text).toContain(`Activity ${b.slice(-4)}`);
    expect(text).toContain(made.value.id);
    // A note that looks like a formula is guarded.
    expect(text).not.toContain(',=cmd');
    expect(t.audits.at(-1)?.action).toBe('sellers.activity-change-requests.exported');
    expect(
      await exportQueue(t.queue, admin, { ids: t.ids.next<'SellerActivityChangeRequest'>() }),
    ).toEqual(err({ code: 'activity-request.not-found' }));
  });
});
