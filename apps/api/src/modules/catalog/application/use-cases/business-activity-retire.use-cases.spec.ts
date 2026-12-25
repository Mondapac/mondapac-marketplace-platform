import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { BusinessActivityState } from '../../domain/business-activity';
import type { ActivityRevisionMeta } from '../../domain/business-activity-revision';
import type { BusinessActivityReader } from '../ports/business-activity.reader';
import type { BusinessActivityRepository } from '../ports/business-activity.repository';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import type { ActivitySellerUsage, SellerActivityReader } from '../ports/seller-activity.reader';
import { BusinessActivityBulk } from './business-activity-bulk.use-case';
import { BusinessActivityImpact } from './business-activity-impact.use-case';
import { BusinessActivityActivate } from './business-activity-activate.use-case';
import { BusinessActivityDeactivate } from './business-activity-deactivate.use-case';
import { BusinessActivityDelete } from './business-activity-delete.use-case';

// Retiring a business activity in memory, on both Market fixtures: impact counts, the replacement
// rule, the order (sellers move before the activity turns inactive), activate, delete only when
// unused, and the per-item results of the bulk call. The sellers' move itself is tested in sellers.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');

const act = (n: number): Id<'BusinessActivity'> =>
  `01990000-0000-7000-8000-${(0xa00 + n).toString(16).padStart(12, '0')}` as Id<'BusinessActivity'>;

describe.each(['AU', 'ZZ'] as const)('retiring business activities in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const clock = new FixedClock(T0);
  const rows = new Map<string, BusinessActivityState>();
  const usage = new Map<string, ActivitySellerUsage>();
  let usageDown = false;
  let moveCalls: { from: string; to: string | null; reason: string }[] = [];
  let revisions: (ActivityRevisionMeta & { activityId: string })[] = [];
  let moveDown = false;

  const stateOf = (n: number, status: 'active' | 'inactive' = 'active'): BusinessActivityState => ({
    id: act(n),
    code: `activity-${n}`,
    status,
    description: null,
    reviewChecklist: [],
    names: [{ locale: 'en', name: `Activity ${n}` }],
    categoryIds: [],
    createdBy: '01990000-0000-7000-8000-000000000001' as Id<'Account'>,
    createdAt: T0,
    updatedAt: T0,
    version: 1,
  });

  const activities: BusinessActivityRepository = {
    add: () => Promise.resolve(null),
    findById: (_m, id) => Promise.resolve(rows.get(id) ?? null),
    codeTaken: () => Promise.resolve(false),
    save: (_m, state, expected, revision) => {
      if (rows.get(state.id)?.version !== expected) {
        throw new StaleAggregateError('business-activity', state.id);
      }
      rows.set(state.id, state);
      revisions.push({ activityId: state.id, ...revision });
      return Promise.resolve(null);
    },
    remove: (_m, id, revision) => {
      revisions.push({ activityId: id, ...revision });
      return Promise.resolve(rows.delete(id));
    },
  };
  const activityReader = {
    activeIds: (_m: MarketContext, ids: readonly Id<'BusinessActivity'>[]) =>
      Promise.resolve(new Set(ids.filter((id) => rows.get(id)?.status === 'active'))),
    publishedProductCount: () => Promise.resolve(7),
  } as unknown as BusinessActivityReader;
  const treeReader: CategoryTreeReader = { nodes: () => Promise.resolve([]) };
  const sellerActivities: SellerActivityReader = {
    requestedActivityIds: () => Promise.resolve({ ok: true as const, value: [] }),
    activityIdsOf: () => Promise.resolve({ ok: true, value: [] }),
    usageOf: (_c, ids) =>
      usageDown
        ? Promise.resolve({ ok: false, error: { code: 'access.unavailable' } })
        : Promise.resolve({
            ok: true,
            value: new Map(
              ids.map((id) => [id, usage.get(id) ?? { sellerCount: 0, mainSellerCount: 0 }]),
            ),
          }),
    moveOff: (_c, input) => {
      if (moveDown) return Promise.resolve({ ok: false, error: { code: 'access.unavailable' } });
      moveCalls.push({
        from: input.fromActivityId,
        to: input.replacementActivityId,
        reason: input.reason,
      });
      const had = usage.get(input.fromActivityId) ?? { sellerCount: 0, mainSellerCount: 0 };
      usage.set(input.fromActivityId, { sellerCount: 0, mainSellerCount: 0 });
      return Promise.resolve(
        ok({ moved: had.sellerCount, mainMoved: had.mainSellerCount }) as Result<
          { moved: number; mainMoved: number },
          never
        >,
      );
    },
  };
  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;
  const deps = {
    unitOfWork,
    activities,
    activityReader,
    sellerActivities,
    clock,
    ids: new SequenceIdGenerator(clock),
  };

  const deactivate = new BusinessActivityDeactivate(gate, deps);
  const activate = new BusinessActivityActivate(gate, deps);
  const remove = new BusinessActivityDelete(gate, deps);
  const bulk = new BusinessActivityBulk(gate, deps);
  const impact = new BusinessActivityImpact(gate, {
    unitOfWork,
    activities,
    activityReader,
    treeReader,
    sellerActivities,
  });

  const adminContext: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>,
      sessionId: '01990000-0000-7000-8000-0000000000a2' as Id<'Session'>,
      sellerId: null,
    }),
  );
  const sellerContext: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'seller',
      accountId: '01990000-0000-7000-8000-0000000000b1' as Id<'Account'>,
      sessionId: '01990000-0000-7000-8000-0000000000b2' as Id<'Session'>,
      sellerId: '01990000-0000-7000-8000-0000000000b3' as Id<'Seller'>,
    }),
  );

  beforeEach(() => {
    rows.clear();
    usage.clear();
    usageDown = false;
    moveDown = false;
    moveCalls = [];
    revisions = [];
    for (const n of [1, 2, 3]) rows.set(act(n), stateOf(n));
  });

  it('reports the sellers, main sellers and products an activity touches', async () => {
    usage.set(act(1), { sellerCount: 4, mainSellerCount: 3 });

    const result = await impact.execute(adminContext, { activityId: act(1) });

    expect(result.ok && result.value.impact).toMatchObject({
      activityId: act(1),
      status: 'active',
      sellerCount: 4,
      mainSellerCount: 3,
      replacementRequired: true,
    });
  });

  it('needs no replacement when no seller has the activity as main', async () => {
    usage.set(act(1), { sellerCount: 2, mainSellerCount: 0 });

    const result = await impact.execute(adminContext, { activityId: act(1) });

    expect(result.ok && result.value.impact.replacementRequired).toBe(false);
  });

  it('moves the sellers to the replacement, then turns the activity inactive', async () => {
    usage.set(act(1), { sellerCount: 5, mainSellerCount: 2 });

    const result = await deactivate.execute(adminContext, {
      activityId: act(1),
      version: 1,
      replacementActivityId: act(2),
      reason: 'Merged into Grocery',
    });

    expect(result.ok && result.value).toMatchObject({ moved: 5, mainMoved: 2 });
    expect(moveCalls).toEqual([{ from: act(1), to: act(2), reason: 'Merged into Grocery' }]);
    expect(rows.get(act(1))).toMatchObject({ status: 'inactive', version: 2 });
    expect(revisions).toEqual([
      expect.objectContaining({
        activityId: act(1),
        action: 'deactivated',
        reason: 'Merged into Grocery',
        authorAccountId: '01990000-0000-7000-8000-0000000000a1',
      }),
    ]);
  });

  it('appends an activated and a deleted revision with the admin as author', async () => {
    rows.set(act(1), { ...stateOf(1), status: 'inactive' });
    expect((await activate.execute(adminContext, { activityId: act(1), version: 1 })).ok).toBe(
      true,
    );
    rows.set(act(3), { ...stateOf(3), status: 'inactive' });
    expect((await remove.execute(adminContext, { activityId: act(3) })).ok).toBe(true);

    expect(revisions.map((r) => [r.activityId, r.action, r.reason])).toEqual([
      [act(1), 'activated', null],
      [act(3), 'deleted', null],
    ]);
    expect(new Set(revisions.map((r) => r.id)).size).toBe(2);
  });

  it('asks for a replacement when a seller has the activity as main, and changes nothing', async () => {
    usage.set(act(1), { sellerCount: 1, mainSellerCount: 1 });

    const result = await deactivate.execute(adminContext, {
      activityId: act(1),
      version: 1,
      reason: 'No longer needed',
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [{ path: 'replacementActivityId', code: 'required' }],
      },
    });
    expect(moveCalls).toEqual([]);
    expect(rows.get(act(1))?.status).toBe('active');
  });

  it('refuses an inactive or same replacement and a missing reason', async () => {
    rows.set(act(2), stateOf(2, 'inactive'));

    const inactive = await deactivate.execute(adminContext, {
      activityId: act(1),
      version: 1,
      replacementActivityId: act(2),
      reason: 'x',
    });
    const same = await deactivate.execute(adminContext, {
      activityId: act(1),
      version: 1,
      replacementActivityId: act(1),
      reason: 'x',
    });
    const noReason = await deactivate.execute(adminContext, { activityId: act(1), version: 1 });

    expect(inactive).toMatchObject({
      ok: false,
      error: { fields: [{ path: 'replacementActivityId', code: 'not-active' }] },
    });
    expect(same).toMatchObject({
      ok: false,
      error: { fields: [{ path: 'replacementActivityId', code: 'same-activity' }] },
    });
    expect(noReason).toMatchObject({
      ok: false,
      error: { fields: [{ path: 'reason', code: 'required' }] },
    });
    expect(rows.get(act(1))?.status).toBe('active');
  });

  it('does not touch the activity when the sellers could not be moved', async () => {
    usage.set(act(1), { sellerCount: 1, mainSellerCount: 0 });
    moveDown = true;

    const result = await deactivate.execute(adminContext, {
      activityId: act(1),
      version: 1,
      reason: 'x',
    });

    expect(result).toEqual({ ok: false, error: { code: 'access.unavailable' } });
    expect(rows.get(act(1))?.status).toBe('active');
  });

  it('refuses a stale version and an activity that is already inactive', async () => {
    const stale = await deactivate.execute(adminContext, {
      activityId: act(1),
      version: 9,
      reason: 'x',
    });
    rows.set(act(3), stateOf(3, 'inactive'));
    const again = await deactivate.execute(adminContext, {
      activityId: act(3),
      version: 1,
      reason: 'x',
    });

    expect(stale).toEqual({ ok: false, error: { code: 'conflict.stale' } });
    expect(again).toEqual({ ok: false, error: { code: 'business-activity.already-inactive' } });
  });

  it('activates an inactive activity and refuses one that is already active', async () => {
    rows.set(act(3), stateOf(3, 'inactive'));

    const done = await activate.execute(adminContext, { activityId: act(3), version: 1 });
    const again = await activate.execute(adminContext, { activityId: act(3), version: 2 });

    expect(done.ok && done.value.activity.status).toBe('active');
    expect(again).toEqual({ ok: false, error: { code: 'business-activity.already-active' } });
  });

  it('deletes an unused inactive activity; refuses an active one, one sellers carry, and fails closed', async () => {
    rows.set(act(1), stateOf(1, 'inactive'));
    rows.set(act(2), stateOf(2, 'inactive'));
    rows.set(act(3), stateOf(3, 'inactive'));
    usage.set(act(2), { sellerCount: 1, mainSellerCount: 0 });
    rows.set(act(4), stateOf(4));

    const gone = await remove.execute(adminContext, { activityId: act(1) });
    const busy = await remove.execute(adminContext, { activityId: act(2) });
    const active = await remove.execute(adminContext, { activityId: act(4) });
    usageDown = true;
    const unknown = await remove.execute(adminContext, { activityId: act(3) });

    expect(gone).toEqual({ ok: true, value: { deleted: true } });
    expect(rows.has(act(1))).toBe(false);
    expect(busy).toEqual({ ok: false, error: { code: 'business-activity.in-use' } });
    expect(active).toEqual({ ok: false, error: { code: 'business-activity.not-inactive' } });
    expect(rows.has(act(4))).toBe(true);
    expect(unknown).toEqual({ ok: false, error: { code: 'access.unavailable' } });
    expect(rows.has(act(3))).toBe(true);
  });

  it('refuses everyone who is not an admin', async () => {
    const result = await deactivate.execute(sellerContext, {
      activityId: act(1),
      version: 1,
      reason: 'x',
    });

    expect(result.ok).toBe(false);
    expect(rows.get(act(1))?.status).toBe('active');
  });

  it('bulk: answers per activity and one failure does not stop the others', async () => {
    usage.set(act(2), { sellerCount: 1, mainSellerCount: 1 });
    rows.set(act(3), stateOf(3, 'inactive'));

    const result = await bulk.execute(adminContext, {
      action: 'deactivate',
      ids: [act(1), act(2), act(3), act(9)],
      replacementActivityId: null,
      reason: 'Cleanup',
    });

    expect(result.ok && result.value.results).toEqual([
      { id: act(1), ok: true },
      {
        id: act(2),
        ok: false,
        code: 'validation.failed',
        fields: [{ path: 'replacementActivityId', code: 'required' }],
      },
      { id: act(3), ok: false, code: 'business-activity.already-inactive' },
      { id: act(9), ok: false, code: 'business-activity.not-found' },
    ]);
    expect(rows.get(act(1))?.status).toBe('inactive');
    expect(rows.get(act(2))?.status).toBe('active');
  });

  it('bulk: a refusal inside one item (the sellers module) is that item result, not the whole answer', async () => {
    usage.set(act(1), { sellerCount: 1, mainSellerCount: 0 });
    usage.set(act(2), { sellerCount: 0, mainSellerCount: 0 });
    moveDown = true;

    const result = await bulk.execute(adminContext, {
      action: 'deactivate',
      ids: [act(2), act(1)],
      reason: 'Cleanup',
    });

    expect(result.ok && result.value.results).toEqual([
      { id: act(2), ok: true },
      { id: act(1), ok: false, code: 'access.unavailable' },
    ]);
  });

  it('bulk: activates and deletes with fresh versions, and refuses a bad request', async () => {
    rows.set(act(3), stateOf(3, 'inactive'));
    rows.set(act(1), stateOf(1, 'inactive'));
    rows.set(act(2), stateOf(2, 'inactive'));
    usage.set(act(2), { sellerCount: 2, mainSellerCount: 0 });

    const activated = await bulk.execute(adminContext, { action: 'activate', ids: [act(3)] });
    const deleted = await bulk.execute(adminContext, { action: 'delete', ids: [act(1), act(2)] });
    const tooMany = await bulk.execute(adminContext, {
      action: 'activate',
      ids: Array.from({ length: 51 }, (_, i) => act(i + 10)),
    });
    const noAction = await bulk.execute(adminContext, { action: 'burn', ids: [act(1)] });

    expect(activated.ok && activated.value.results).toEqual([{ id: act(3), ok: true }]);
    expect(deleted.ok && deleted.value.results).toEqual([
      { id: act(1), ok: true },
      { id: act(2), ok: false, code: 'business-activity.in-use' },
    ]);
    expect(tooMany).toMatchObject({
      ok: false,
      error: { fields: [{ path: 'ids', code: 'too-many' }] },
    });
    expect(noAction).toMatchObject({
      ok: false,
      error: { fields: [{ path: 'action', code: 'invalid' }] },
    });
  });
});
