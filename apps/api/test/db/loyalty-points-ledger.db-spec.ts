import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { ActivityOffer } from '../../src/modules/loyalty/application/activity-points';
import type { LedgerDependencies } from '../../src/modules/loyalty/application/loyalty-dependencies';
import {
  decideNothing,
  giveForOrder,
  settlePart,
  type OrderGift,
} from '../../src/modules/loyalty/application/points-ledger';
import type { ShopGift } from '../../src/modules/loyalty/application/shop-points';
import { GiveInvitePoints } from '../../src/modules/loyalty/application/use-cases/give-invite-points.use-case';
import { ForgetPointsBuyer } from '../../src/modules/loyalty/application/use-cases/forget-points-buyer.use-case';
import type { DuePart } from '../../src/modules/loyalty/application/ports/points.repository';
import { endPoints, type PartFacts } from '../../src/modules/loyalty/domain/ledger';
import type { ShopPointsTerms } from '../../src/modules/loyalty/domain/shop-points';
import { PrismaActivityRepository } from '../../src/modules/loyalty/infrastructure/prisma-activity.repository';
import { PrismaCorrectionsRepository } from '../../src/modules/loyalty/infrastructure/prisma-corrections.repository';
import { PrismaPointsRepository } from '../../src/modules/loyalty/infrastructure/prisma-points.repository';
import { PrismaRedemptionRepository } from '../../src/modules/loyalty/infrastructure/prisma-redemption.repository';
import { PrismaShopPointsRepository } from '../../src/modules/loyalty/infrastructure/prisma-shop-points.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';
import { truncateRefusal } from './truncate-support';

// The points ledger as the application role, in both Market fixtures (marketing PR 6.1, R19): points
// once per order under repeated and concurrent calls, refunds down to exactly zero, erasure against
// earning at once, and the checks, triggers and grants that hold the sums whoever writes. Only this
// file writes the loyalty schema in these two Markets.

const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const CHECK = '23514';
const DENIED = '42501';
const RESTRICT = '23001';
const UNIQUE = '23505';
const FOREIGN = '23503';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('the points ledger in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let db: Persistence;
  let sql: Client;
  let deps: LedgerDependencies;
  let forget: ForgetPointsBuyer;

  const next = <K extends string>() => ids.next() as string as Id<K>;
  const LATER = { checkAt: T0.add({ hours: 24 }) };
  const facts = (over: Partial<PartFacts> = {}): PartFacts => ({
    refundedGoods: 0n,
    disputeLost: false,
    final: LATER,
    ...over,
  });
  const gift = (over: Partial<OrderGift> = {}): OrderGift => ({
    orderId: next<'Order'>(),
    accountId: next<'Account'>(),
    currency,
    placedAt: T0,
    month: '2027-03-01',
    activities: null,
    programVersion: 1,
    plan: { id: next<'MembershipPlan'>(), key: 'gold' },
    rate: 200,
    parts: [
      {
        sellerId: next<'Seller'>(),
        sellerOrderId: next<'SellerOrder'>(),
        goods: 8000n,
        points: 160n,
      },
      { sellerId: next<'Seller'>(), sellerOrderId: next<'SellerOrder'>(), goods: 50n, points: 1n },
    ],
    ...over,
  });
  const one = (points = 160n) => ({
    parts: [
      { sellerId: next<'Seller'>(), sellerOrderId: next<'SellerOrder'>(), goods: 8000n, points },
    ],
  });
  /** What a shop gives, saved. */
  const shopTerms = async (over: Partial<ShopPointsTerms> = {}): Promise<ShopPointsTerms> => {
    const terms: ShopPointsTerms = {
      sellerId: next<'Seller'>(),
      version: 1,
      perMajor: 2,
      productIds: null,
      pricePer100: 150n,
      currency,
      setAt: T0,
      setBy: next<'Account'>(),
      ...over,
    };
    await db.unitOfWork.run(market, async () => ok(await deps.shopPoints.addTerms(market, terms)));
    return terms;
  };
  /** 160 extra points on the first part of an order. */
  const extra = (order: OrderGift, terms: ShopPointsTerms): ShopGift => ({
    sellerOrderId: order.parts[0]!.sellerOrderId,
    orderId: order.orderId,
    accountId: order.accountId,
    sellerId: terms.sellerId,
    termsVersion: terms.version,
    offerIds: null,
    goods: 8000n,
    given: 160n,
    reversed: 0n,
    state: 'WAITING',
    pricePer100: terms.pricePer100,
    currency,
    taxRateBps: 1000,
    settledAt: null,
  });
  const erase = (accountId: Id<'Account'>, target = market) =>
    forget.execute(testCallContext(target, 'system'), { accountId });
  const account = async (accountId: string, marketId: string = code) => {
    const { rows } = await sql.query<Record<string, string | Date | null>>(
      `SELECT pending, available, last_seq, closed_at FROM loyalty.accounts
        WHERE market_id = $1 AND account_id = $2`,
      [marketId, accountId],
    );
    return rows[0];
  };
  const entries = async (accountId: string) => {
    const { rows } = await sql.query<Record<string, unknown>>(
      `SELECT kind, pending_delta || '/' || available_delta AS delta, source_step AS step,
              program_version AS version, plan_key AS plan, rate
         FROM loyalty.point_entries WHERE market_id = $1 AND account_id = $2 ORDER BY seq`,
      [code, accountId],
    );
    return rows;
  };
  const refused = async (statement: string, values: unknown[], state: string) =>
    expect(sql.query(statement, values)).rejects.toMatchObject({ code: state });

  /** The SQLSTATE of the refusal; the checks at commit are among them. */
  const refusedWith = async (statement: string, values: unknown[]) => {
    try {
      await sql.query(statement, values);
      return 'committed';
    } catch (error) {
      return (error as { code: string }).code;
    }
  };

  const publish = (version: number, effectiveFrom: Temporal.Instant, rates: unknown) =>
    sql.query(
      `INSERT INTO loyalty.program_versions (market_id, tenant_id, version, currency, rates,
         rewards, expiry_months, worse, effective_from, published_at, published_by_account_id)
       VALUES ($1, 'default', $2, $3, $4, '[]', 12, false, $5, $6, $7)`,
      [
        code,
        version,
        currency,
        JSON.stringify(rates),
        effectiveFrom.toString(),
        T0.toString(),
        ids.next(),
      ],
    );
  const rates = (base: number) => ({ rows: [{ fromMinor: 0, on: true, base, plans: {} }] });

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    const points = new PrismaPointsRepository(db.service, ids);
    const activities = new PrismaActivityRepository(db.service);
    const shopPoints = new PrismaShopPointsRepository(db.service);
    deps = { unitOfWork: db.unitOfWork, points, activities, shopPoints, ids, clock };
    const redemptions = new PrismaRedemptionRepository(db.service);
    const corrections = new PrismaCorrectionsRepository(db.service);
    forget = new ForgetPointsBuyer(gate, { ...deps, redemptions, corrections });
    await publish(1, T0, rates(100));
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  it('takes the version in force when the order was placed, not the newest one', async () => {
    const at = async (instant: Temporal.Instant, target = market) => {
      const read = await db.unitOfWork.run(target, async () =>
        ok(await deps.points.programAt(target, instant)),
      );
      return read.ok ? (read.value?.version ?? null) : 'failed';
    };
    // A cut that waits its 60 days, and a raise published after it.
    await publish(2, T0.add({ hours: 60 * 24 }), rates(50));
    await publish(3, T0.add({ hours: 24 }), rates(150));
    expect(await at(T0.subtract({ hours: 1 }))).toBeNull();
    expect(await at(T0)).toBe(1);
    expect(await at(T0.add({ hours: 24 }))).toBe(3);
    expect(await at(T0.add({ hours: 60 * 24 }))).toBe(2);
    await publish(4, T0.add({ hours: 24 }), rates(160));
    expect(await at(T0.add({ hours: 25 }))).toBe(4);

    await publish(5, T0.add({ hours: 100 * 24 }), { rows: [] });
    await expect(at(T0.add({ hours: 100 * 24 }))).rejects.toThrow('unreadable');
    await expect(publish(6, T0.subtract({ hours: 1 }), rates(1))).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(publish(6, T0, { rates: 1 })).rejects.toMatchObject({ code: CHECK });
  });

  it('gives the points of an order once, all of its parts, whoever calls at once', async () => {
    const order = gift();
    const outcomes = await Promise.all([1, 2, 3].map(() => giveForOrder(deps, market, order)));
    expect([...outcomes].sort()).toEqual(['decided-before', 'decided-before', 'given']);
    expect(await account(order.accountId)).toEqual({
      pending: '161',
      available: '0',
      last_seq: '2',
      closed_at: null,
    });
    const row = { kind: 'PENDING', step: '0', version: 1, plan: 'gold', rate: 200 };
    expect(await entries(order.accountId)).toEqual([
      { ...row, delta: '160/0' },
      { ...row, delta: '1/0' },
    ]);
    expect(await account(order.accountId, other.marketId)).toBeUndefined();
  });

  it('gives the points of an invite once a side, also when the event comes twice at once', async () => {
    const give = new GiveInvitePoints(gate, deps);
    const system = testCallContext(market, 'system');
    const accountId = next<'Account'>();
    const invite = {
      referralId: next<'Referral'>(),
      side: 'referrer' as const,
      accountId,
      points: 500,
    };
    const answers = await Promise.all([1, 2, 3].map(() => give.execute(system, invite)));
    expect(answers.map((answer) => answer.ok && answer.value).sort()).toEqual([
      'given',
      'given-before',
      'given-before',
    ]);
    await give.execute(system, { ...invite, side: 'friend', points: 70 });
    expect(await account(accountId)).toMatchObject({ pending: '0', available: '570' });
    const none = { version: null, plan: null, rate: null };
    expect(await entries(accountId)).toEqual([
      { kind: 'PENDING', delta: '500/0', step: '0', ...none },
      { kind: 'FINAL', delta: '-500/500', step: '0', ...none },
      { kind: 'PENDING', delta: '70/0', step: '1', ...none },
      { kind: 'FINAL', delta: '-70/70', step: '1', ...none },
    ]);
    // The database takes no other step, kind or source.
    const { rows } = await sql.query<{ name: string }>(
      `SELECT column_name AS name FROM information_schema.columns
        WHERE table_schema = 'loyalty' AND table_name = 'point_entries'`,
    );
    const names = rows.map((row) => row.name);
    for (const [column, value] of [
      ['source_step', '2'],
      ['kind', "'REVERSAL'"],
      ['award_id', 'source_id'],
      ['rate', '1'],
    ] as const) {
      const other: Record<string, string> = { id: '$3', seq: 'seq + 100', [column]: value };
      const state = await refusedWith(
        `INSERT INTO loyalty.point_entries (${names.join(', ')})
         SELECT ${names.map((name) => other[name] ?? name).join(', ')} FROM loyalty.point_entries
          WHERE market_id = $1 AND account_id = $2 AND seq = 1`,
        [code, accountId, ids.next()],
      );
      expect([column, state]).toEqual([column, CHECK]);
    }
    await erase(accountId);
    const late = await give.execute(system, { ...invite, referralId: next<'Referral'>() });
    expect(late).toEqual({ ok: true, value: 'account-closed' });
  });

  it('never makes up for an order that was decided to give nothing', async () => {
    const order = gift();
    expect(await decideNothing(deps, market, order.orderId, 'PROGRAM_OFF', null)).toBe('nothing');
    expect(await decideNothing(deps, market, order.orderId, 'NO_RATES', order)).toBe(
      'decided-before',
    );
    expect(await giveForOrder(deps, market, order)).toBe('decided-before');
    expect(await account(order.accountId)).toMatchObject({ pending: '0', last_seq: '0' });
    const small = gift(one(0n));
    await expect(giveForOrder(deps, market, small)).rejects.toThrow('under one point');
    // A buyer without points gets no account for it.
    expect(await decideNothing(deps, market, small.orderId, 'BELOW_ONE_POINT', small)).toBe(
      'nothing',
    );
    expect(await account(small.accountId)).toBeUndefined();
  });

  it('finds the accounts whose points may end, and moves them when the buyer buys', async () => {
    const repository = new PrismaPointsRepository(db.service, ids);
    const long = T0.subtract({ hours: 24 * 400 });
    const [quiet, busy, waiting] = [next<'Account'>(), next<'Account'>(), next<'Account'>()];
    for (const accountId of [quiet, busy, waiting]) {
      const given = gift({ accountId, placedAt: long, ...one() });
      await giveForOrder(deps, market, given);
      if (accountId === waiting) continue;
      await settlePart(deps, market, given.parts[0]!.sellerOrderId, facts({ final: true }));
    }
    // The account was made at T0: only the purchase says since when it is quiet.
    await sql.query('UPDATE loyalty.accounts SET active_at = $2 WHERE account_id = ANY($1)', [
      [quiet, waiting],
      long.toString(),
    ]);
    const mine = [quiet, busy, waiting] as string[];
    const found = (before: Temporal.Instant | null, target = market) =>
      db.unitOfWork
        .run(target, async () => ok(await repository.mayEnd(target, before, null, 500)))
        .then((read) =>
          (read.ok ? read.value : []).map((row) => row.accountId).filter((id) => mine.includes(id)),
        );
    expect(await found(T0)).toEqual([quiet]);
    expect(await found(null)).toEqual([]);
    const endsAt = T0.add({ hours: 24 * 30 });
    await db.unitOfWork.run(market, async () => {
      const account = await repository.lockAccount(market, quiet, null);
      await repository.saveMovement(market, { ...account!, endsAt }, [], T0);
      return ok(undefined);
    });
    expect(await found(null)).toEqual([quiet]);
    expect(await found(T0, other)).toEqual([]);
    // An order that gives nothing keeps the points too.
    await decideNothing(deps, market, next<'Order'>(), 'BELOW_ONE_POINT', {
      accountId: quiet,
      placedAt: T0,
    });
    expect(await found(T0)).toEqual([]);
  });

  it('undoes the end of points whose order is refunded later', async () => {
    const accountId = next<'Account'>();
    const given = gift({ accountId, ...one() });
    const { sellerOrderId } = given.parts[0]!;
    await giveForOrder(deps, market, given);
    await settlePart(deps, market, sellerOrderId, facts({ final: true }));
    const repository = new PrismaPointsRepository(db.service, ids);
    await db.unitOfWork.run(market, async () => {
      const ended = endPoints((await repository.lockAccount(market, accountId, null))!, T0);
      await repository.saveMovement(market, ended.account, ended.entries, T0);
      return ok(undefined);
    });
    expect(await account(accountId)).toMatchObject({ available: '0' });
    await settlePart(deps, market, sellerOrderId, facts({ refundedGoods: 8000n, final: true }));
    expect(await account(accountId)).toMatchObject({ available: '0' });
    expect((await entries(accountId)).slice(-3).map(({ kind, delta }) => [kind, delta])).toEqual([
      ['EXPIRY', '0/-160'],
      ['REVERSAL', '0/-160'],
      ['EXPIRY', '0/160'],
    ]);
  });

  it('takes what a shop gave when the order was placed, each shop its newest version', async () => {
    const sellerId = next<'Seller'>();
    const product = next<'Product'>();
    await shopTerms({ sellerId, perMajor: 1 });
    await shopTerms({ sellerId, version: 2, productIds: [product], setAt: T0.add({ hours: 2 }) });
    const at = async (instant: Temporal.Instant, target = market) => {
      const read = await db.unitOfWork.run(target, async () =>
        ok(await deps.shopPoints.termsAt(target, [sellerId, next<'Seller'>()], instant)),
      );
      return read.ok && read.value.map(({ version, productIds }) => [version, productIds]);
    };
    expect(await at(T0.subtract({ seconds: 1 }))).toEqual([]);
    expect(await at(T0.add({ hours: 1 }))).toEqual([[1, null]]);
    expect(await at(T0.add({ hours: 2 }))).toEqual([[2, [product]]]);
    expect(await at(T0.add({ hours: 2 }), other)).toEqual([]);
    // Two saves of the same version at once: one of them is told.
    const third = { ...(await shopTerms()), sellerId, version: 3 };
    const save = () =>
      db.unitOfWork.run(market, async () => ok(await deps.shopPoints.addTerms(market, third)));
    expect((await Promise.all([save(), save()])).map((saved) => saved.ok && saved.value)).toEqual(
      expect.arrayContaining([true, false]),
    );
  });

  it('gives the extra points of a shop with the order, and charges it once when they are final', async () => {
    const placed = gift(one());
    const terms = await shopTerms();
    const order = { ...placed, shops: [extra(placed, terms)] };
    const { sellerOrderId } = placed.parts[0]!;
    await Promise.all([1, 2, 3].map(() => giveForOrder(deps, market, order)));
    expect(await account(placed.accountId)).toMatchObject({ pending: '320', available: '0' });
    const settle = (refundedGoods: bigint) =>
      Promise.all(
        [1, 2].map(() =>
          settlePart(deps, market, sellerOrderId, facts({ refundedGoods, final: true })),
        ),
      );
    await settle(4000n);
    expect(await account(placed.accountId)).toMatchObject({ pending: '0', available: '160' });
    await settle(8000n);
    expect(await account(placed.accountId)).toMatchObject({ pending: '0', available: '0' });
    const open = async (target = market) => {
      const read = await db.unitOfWork.run(target, async () =>
        ok(await deps.shopPoints.openCharges(target, sellerOrderId, null, 10)),
      );
      return read.ok ? read.value : [];
    };
    const charges = await open();
    // 80 and then 0 points, at 150 for 100.
    // Written at one and the same moment here, so in either order.
    expect(charges.map(({ charge }) => [charge.kind, charge.points, charge.amount]).sort()).toEqual(
      [
        ['CHARGE', 80n, 120n],
        ['RETURN', 80n, 120n],
      ],
    );
    expect(charges[0]!.points).toMatchObject({ sellerId: terms.sellerId, taxRateBps: 1000 });
    expect(await open(other)).toEqual([]);
    await db.unitOfWork.run(market, async () => {
      await deps.shopPoints.markPosted(market, charges[0]!.charge.id, T0);
      return ok(undefined);
    });
    expect(await open()).toEqual([charges[1]]);
  });

  it('ends the extra points of an erased buyer, and charges the shop nothing for them', async () => {
    const placed = gift(one());
    await giveForOrder(deps, market, { ...placed, shops: [extra(placed, await shopTerms())] });
    await erase(placed.accountId);
    const { sellerOrderId } = placed.parts[0]!;
    expect(await settlePart(deps, market, sellerOrderId, facts({ final: true }))).not.toBe('final');
    const { rows } = await sql.query(
      `SELECT state, (SELECT count(*)::int FROM loyalty.shop_charges c
          WHERE c.market_id = p.market_id AND c.seller_order_id = p.seller_order_id) AS charges
         FROM loyalty.shop_points p WHERE market_id = $1 AND seller_order_id = $2`,
      [code, sellerOrderId],
    );
    expect(rows).toEqual([{ state: 'ENDED', charges: 0 }]);
  });

  it('keeps two orders of one buyer apart when they come at once', async () => {
    const accountId = next<'Account'>();
    const orders = Array.from({ length: 5 }, () => gift({ accountId, ...one() }));
    await Promise.all(orders.map((order) => giveForOrder(deps, market, order)));
    expect(await account(accountId)).toMatchObject({ pending: '800', last_seq: '5' });
    await Promise.all(
      orders.map((order) =>
        settlePart(deps, market, order.parts[0]!.sellerOrderId, facts({ final: true })),
      ),
    );
    expect(await account(accountId)).toMatchObject({
      pending: '0',
      available: '800',
      last_seq: '10',
    });
  });

  it('takes refunds back to exactly zero, before and after the points are final', async () => {
    const order = gift(one());
    const { sellerOrderId } = order.parts[0]!;
    const settle = (over: Partial<PartFacts>) =>
      settlePart(deps, market, sellerOrderId, facts(over));
    expect(await settle({})).toBe('unknown-part');
    await giveForOrder(deps, market, order);
    // The same refund twice at once takes its share once.
    await Promise.all([settle({ refundedGoods: 2667n }), settle({ refundedGoods: 2667n })]);
    expect(await account(order.accountId)).toMatchObject({ pending: '106', last_seq: '2' });
    expect(await settle({ refundedGoods: 2667n, final: true })).toBe('final');
    expect(await settle({ refundedGoods: 8000n, final: true })).toBe('final');
    expect(await settle({ refundedGoods: 5334n })).toBe('final');
    expect(await account(order.accountId)).toMatchObject({ pending: '0', available: '0' });
    expect(
      (await entries(order.accountId)).map(({ kind, delta, step }) => [kind, delta, step]),
    ).toEqual([
      ['PENDING', '160/0', '0'],
      ['REVERSAL', '-54/0', '54'],
      ['FINAL', '-106/106', '0'],
      ['REVERSAL', '0/-106', '160'],
    ]);
  });

  it('walks the parts to look at by their time, and tells what is final or not decided', async () => {
    const at = T0.subtract({ hours: 48 });
    const orders = [gift(one()), gift(one()), gift(one()), gift(one())];
    for (const order of orders)
      await giveForOrder({ ...deps, clock: new FixedClock(at) }, market, order);
    const parts = orders.map((order) => order.parts[0]!.sellerOrderId);
    await settlePart(deps, market, parts[2]!, facts({ final: true }));
    // Not to be looked at before `LATER`.
    await settlePart(deps, market, parts[3]!, facts());

    const read = async <T>(work: () => Promise<T>, target = market) => {
      const answer = await db.unitOfWork.run(target, async () => ok(await work()));
      if (!answer.ok) throw new Error('failed');
      return answer.value;
    };
    const due = async (target = market) => {
      const found: string[] = [];
      let after: DuePart | null = null;
      for (;;) {
        const last: DuePart | null = after;
        const [part]: readonly DuePart[] = await read(
          () => deps.points.dueParts(target, at, last, 1),
          target,
        );
        if (part === undefined) return found;
        found.push(part.sellerOrderId);
        after = part;
      }
    };
    expect(await due()).toEqual([parts[0], parts[1]].sort());
    expect(await due(other)).not.toContain(parts[0]);
    expect(await read(() => deps.points.finalAmong(market, parts))).toEqual([parts[2]]);
    const unknown = next<'Order'>();
    const asked = [...orders.map((order) => order.orderId), unknown];
    expect(await read(() => deps.points.undecidedAmong(market, asked))).toEqual([unknown]);
    expect(await read(() => deps.points.undecidedAmong(other, asked), other)).toEqual(asked);
  });

  it('ends the points of an erased buyer, once, and writes nothing after it', async () => {
    const order = gift(one());
    await giveForOrder(deps, market, order);
    const final = gift({ accountId: order.accountId, ...one(40n) });
    await giveForOrder(deps, market, final);
    const finalPart = final.parts[0]!.sellerOrderId;
    await settlePart(deps, market, finalPart, facts({ final: true }));

    expect(await erase(order.accountId, other)).toEqual(ok({ closed: true }));
    expect(await account(order.accountId)).toMatchObject({ pending: '160', available: '40' });
    expect(await erase(order.accountId)).toEqual(ok({ closed: true }));
    expect(await erase(order.accountId)).toEqual(ok({ closed: false }));
    expect(await account(order.accountId)).toMatchObject({
      pending: '0',
      available: '0',
      closed_at: new Date(T0.epochMilliseconds),
    });
    expect((await entries(order.accountId)).at(-1)).toMatchObject({
      kind: 'EXPIRY',
      delta: '-160/-40',
      step: '4',
    });

    const waiting = order.parts[0]!.sellerOrderId;
    expect(await settlePart(deps, market, waiting, facts({ final: true }))).toBe('account-closed');
    expect(await settlePart(deps, market, finalPart, facts({ refundedGoods: 8000n }))).toBe(
      'account-closed',
    );
    const late = gift({ accountId: order.accountId });
    expect(await giveForOrder(deps, market, late)).toBe('nothing');
    expect(await entries(order.accountId)).toHaveLength(4);
  });

  it('leaves no points when a buyer is erased while an order is being paid', async () => {
    for (let round = 0; round < 5; round += 1) {
      const order = gift(one());
      await Promise.all([giveForOrder(deps, market, order), erase(order.accountId)]);
      expect(await account(order.accountId)).toMatchObject({ pending: '0', available: '0' });
      expect((await account(order.accountId))?.closed_at).not.toBeNull();
    }
  });

  describe('the points of activities and missions (marketing PR 6.5)', () => {
    // Each test has a month of its own: the budget of a month is one row for all buyers.
    let months = 0;
    let month: string;
    beforeEach(() => {
      month = Temporal.PlainDate.from('2030-01-01')
        .add({ months: (months += 1) })
        .toString();
    });
    const offer = (budget = 10_000, monthCap = 200): ActivityOffer => ({
      terms: {
        ways: [{ kind: 'FIRST_ORDER', on: true, points: 100, perMonth: null, shops: null }],
        monthCap,
        monthBudget: budget,
      },
      facts: { firstOrder: true, accountComplete: false, newShops: [], newCategories: [] },
    });
    const mission: ActivityOffer = {
      terms: {
        ways: [
          { kind: 'SHOPS_IN_MONTH', on: true, points: 100, perMonth: null, shops: 2 },
          { kind: 'NEW_SHOP', on: true, points: 30, perMonth: 1, shops: null },
        ],
        monthCap: 200,
        monthBudget: 10_000,
      },
      facts: { firstOrder: false, accountComplete: false, newShops: [], newCategories: [] },
    };
    const awards = async (accountId: string) => {
      const { rows } = await sql.query<{ kind: string; points: number; state: string }>(
        `SELECT kind, points, state FROM loyalty.activity_awards
          WHERE market_id = $1 AND account_id = $2 ORDER BY kind, state`,
        [code, accountId],
      );
      return rows.map(({ kind, points, state }) => `${kind} ${points} ${state}`);
    };
    const given = async () => {
      const { rows } = await sql.query<{ given: string }>(
        `SELECT given FROM loyalty.activity_months WHERE market_id = $1 AND month = $2`,
        [code, month],
      );
      return rows[0]?.given;
    };

    it('gives them with the order once, makes them final with it and takes them back', async () => {
      const order = gift({ ...one(), month, activities: offer() });
      const again = () => giveForOrder(deps, market, order);
      expect((await Promise.all([again(), again()])).sort()).toEqual(['decided-before', 'given']);
      const { accountId } = order;
      const { sellerOrderId } = order.parts[0]!;
      expect(await account(accountId)).toMatchObject({ pending: '260', available: '0' });
      expect(await given()).toBe('100');
      const done = facts({ final: true });
      await Promise.all([1, 2].map(() => settlePart(deps, market, sellerOrderId, done)));
      expect(await account(accountId)).toMatchObject({ pending: '0', available: '260' });
      expect(await awards(accountId)).toEqual(['FIRST_ORDER 100 FINAL']);
      const back = facts({ final: true, refundedGoods: 8000n });
      await Promise.all([1, 2].map(() => settlePart(deps, market, sellerOrderId, back)));
      expect(await account(accountId)).toMatchObject({ pending: '0', available: '0' });
      expect(await awards(accountId)).toEqual(['FIRST_ORDER 100 ENDED']);
      expect(await given()).toBe('0');
      // It can be earned again, by an order that is kept.
      await giveForOrder(deps, market, gift({ ...one(), accountId, month, activities: offer() }));
      expect(await awards(accountId)).toEqual(['FIRST_ORDER 100 ENDED', 'FIRST_ORDER 100 WAITING']);
    });

    it('gives a buyer one first order for two orders paid at once', async () => {
      const accountId = next<'Account'>();
      const orders = [1, 2, 3].map(() => gift({ ...one(), accountId, month, activities: offer() }));
      await Promise.all(orders.map((order) => giveForOrder(deps, market, order)));
      expect(await awards(accountId)).toEqual(['FIRST_ORDER 100 WAITING']);
      expect(await account(accountId)).toMatchObject({ pending: '580' });
    });

    it('never gives more than the budget of a month to buyers at once', async () => {
      const orders = Array.from({ length: 6 }, () =>
        gift({ ...one(), month, activities: offer(250) }),
      );
      await Promise.all(orders.map((order) => giveForOrder(deps, market, order)));
      expect(await given()).toBe('200');
      const got = await Promise.all(orders.map(({ accountId }) => awards(accountId)));
      expect(got.flat()).toHaveLength(2);
    });

    it('counts the shops of a month over orders, and keeps what each award rests on', async () => {
      const accountId = next<'Account'>();
      const orderOf = (activities: ActivityOffer) =>
        gift({ ...one(), accountId, month, activities });
      const first = orderOf(mission);
      await giveForOrder(deps, market, first);
      expect(await awards(accountId)).toEqual([]);
      const second = orderOf(mission);
      const newShops = [second.parts[0]!.sellerOrderId];
      await giveForOrder(deps, market, {
        ...second,
        activities: { ...mission, facts: { ...mission.facts, newShops } },
      });
      expect(await awards(accountId)).toEqual([
        'NEW_SHOP 30 WAITING',
        'SHOPS_IN_MONTH 100 WAITING',
      ]);
      const read = await db.unitOfWork.run(market, async () =>
        ok({
          live: await deps.activities.live(market, accountId, '2029-01-01', [
            second.parts[0]!.sellerId,
          ]),
          resting: await deps.activities.restingOn(market, accountId, first.orderId, month),
          parts: await deps.points.partsOf(market, accountId, { orderId: null, month }),
          ended: await deps.points.endedAmong(market, [first.parts[0]!.sellerOrderId]),
        }),
      );
      if (!read.ok) throw new Error('unreachable');
      expect(read.value.ended).toEqual([]);
      expect(read.value.live.map(({ kind }) => kind)).toEqual(['NEW_SHOP']);
      expect(read.value.resting).toMatchObject([{ kind: 'SHOPS_IN_MONTH', month, shops: 2 }]);
      expect(read.value.parts.map(({ shop }) => shop)).toEqual(
        expect.arrayContaining(
          [first, second].map(({ parts }) => ({ sellerId: parts[0]!.sellerId, month })),
        ),
      );
      const { sellerOrderId } = first.parts[0]!;
      await settlePart(deps, market, sellerOrderId, facts({ disputeLost: true }));
      expect(await awards(accountId)).toEqual(['NEW_SHOP 30 WAITING', 'SHOPS_IN_MONTH 100 ENDED']);
      const both = [first, second].map(({ parts }) => parts[0]!.sellerOrderId);
      expect(
        await db.unitOfWork.run(market, async () => ok(await deps.points.endedAmong(market, both))),
      ).toEqual(ok([sellerOrderId]));
      expect(await given()).toBe('30');
    });

    it('ends what waits with the account of an erased buyer', async () => {
      const order = gift({ ...one(), month, activities: offer() });
      await giveForOrder(deps, market, order);
      await erase(order.accountId);
      expect(await awards(order.accountId)).toEqual(['FIRST_ORDER 100 ENDED']);
      expect(await given()).toBe('0');
      expect(await account(order.accountId)).toMatchObject({ pending: '0', available: '0' });
    });

    it('refuses an award that says something else than its entries, or that changes', async () => {
      const order = gift({ ...one(), month, activities: offer() });
      await giveForOrder(deps, market, order);
      const { accountId } = order;
      const set = (columns: string) =>
        refusedWith(`UPDATE loyalty.activity_awards SET ${columns} WHERE account_id = $1`, [
          accountId,
        ]);
      expect(await set(`state = 'FINAL', settled_at = now()`)).toBe(CHECK);
      expect(await set(`state = 'ENDED', settled_at = now()`)).toBe(CHECK);
      expect(await set(`state = 'WAITING'`)).toBe(RESTRICT);
      expect(await set('points = 1')).toBe(DENIED);
      const insert = (over: Record<string, unknown>) => {
        const row = {
          id: ids.next(),
          market_id: code,
          tenant_id: 'default',
          account_id: accountId,
          kind: 'ACCOUNT_COMPLETE',
          subject: 'once',
          month,
          points: 50,
          program_version: 1,
          order_id: order.orderId,
          state: 'WAITING',
          created_at: T0.toString(),
          ...over,
        };
        const names = Object.keys(row);
        return refusedWith(
          `INSERT INTO loyalty.activity_awards (${names.join(', ')})
           VALUES (${names.map((_, n) => `$${n + 1}`).join(', ')})`,
          Object.values(row),
        );
      };
      // Without its entry; a second one; and shapes that no kind has.
      expect(await insert({})).toBe(CHECK);
      expect(await insert({ kind: 'FIRST_ORDER' })).toBe(UNIQUE);
      for (const over of [
        { kind: 'REVIEW' },
        { subject: 'twice' },
        { shops: 2 },
        { kind: 'NEW_SHOP', subject: ids.next() },
        { points: 0 },
        { month: '2030-01-02' },
        { kind: 'SHOPS_IN_MONTH', subject: '2031-05-01', shops: 2 },
        { state: 'FINAL' },
      ]) {
        expect(await insert(over)).toBe(CHECK);
      }
      expect(await refusedWith('UPDATE loyalty.activity_months SET given = -1', [])).toBe(CHECK);
      for (const table of ['activity_awards', 'activity_months']) {
        await refused(`DELETE FROM loyalty.${table}`, [], DENIED);
      }
      const price = {
        version: 1,
        pricePer100: 100n,
        currency,
        setAt: T0,
        setBy: next<'Account'>(),
      };
      const priced = () =>
        db.unitOfWork.run(market, async () => ok(await deps.shopPoints.addPrice(market, price)));
      expect([await priced(), await priced()]).toEqual([ok(true), ok(false)]);
      const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await owner.connect();
      try {
        for (const table of ['activity_awards', 'activity_months']) {
          await expect(owner.query(`DELETE FROM loyalty.${table}`)).rejects.toMatchObject({
            code: RESTRICT,
          });
          expect(await truncateRefusal(owner, `loyalty.${table}`)).toBe(RESTRICT);
        }
        await expect(
          owner.query('UPDATE loyalty.activity_awards SET points = points + 1'),
        ).rejects.toMatchObject({ code: RESTRICT });
      } finally {
        await owner.end();
      }
    });
  });

  describe('what the database refuses', () => {
    /** Runs the statements in one transaction; the answer is the SQLSTATE of the refusal. */
    const together = async (...statements: readonly (readonly [string, unknown[]])[]) => {
      await sql.query('BEGIN');
      try {
        for (const [statement, values] of statements) await sql.query(statement, values);
        await sql.query('COMMIT');
        return 'committed';
      } catch (error) {
        await sql.query('ROLLBACK');
        return (error as { code: string }).code;
      }
    };
    const insertEntry = (
      accountId: string,
      over: Record<string, unknown> = {},
    ): readonly [string, unknown[]] => {
      const row: Record<string, unknown> = {
        id: ids.next(),
        market_id: code,
        tenant_id: 'default',
        account_id: accountId,
        seq: 2,
        kind: 'CORRECTION',
        pending_delta: 0,
        available_delta: 5,
        pending_after: 160,
        available_after: 5,
        source_kind: 'ACCOUNT',
        source_id: accountId,
        source_step: over.seq ?? 2,
        recorded_at: T0.toString(),
        ...over,
      };
      const names = Object.keys(row);
      return [
        `INSERT INTO loyalty.point_entries (${names.join(', ')})
         VALUES (${names.map((_, n) => `$${n + 1}`).join(', ')})`,
        Object.values(row),
      ];
    };
    /** A correction by hand and its entry. */
    const byHand = (accountId: string, over: Record<string, unknown> = {}) => {
      const id = ids.next();
      const values = [id, code, accountId, over.available_delta ?? 5, ids.next(), ids.next()];
      const correction: readonly [string, unknown[]] = [
        `INSERT INTO loyalty.point_corrections (id, market_id, tenant_id, account_id, points, reason,
           request_key, month, by_account_id, created_at)
         VALUES ($1, $2, 'default', $3, $4, 'OTHER', $5, '2027-03-01', $6, now())`,
        values,
      ];
      const source = {
        source_kind: 'CORRECTION',
        source_id: id,
        correction_id: id,
        source_step: 0,
      };
      return [correction, insertEntry(accountId, { ...source, ...over })] as const;
    };
    const setAccount = (accountId: string, set: string): readonly [string, unknown[]] => [
      `UPDATE loyalty.accounts SET ${set} WHERE market_id = $1 AND account_id = $2`,
      [code, accountId],
    ];
    let order: OrderGift;
    beforeEach(async () => {
      order = gift(one());
      await giveForOrder(deps, market, order);
    });

    it('a balance without its entry, or an entry without its balance', async () => {
      const { accountId } = order;
      expect(await together(setAccount(accountId, 'available = 5'))).toBe(CHECK);
      expect(await together(...byHand(accountId))).toBe(CHECK);
      expect(
        await together(
          ...byHand(accountId, { available_after: 6 }),
          setAccount(accountId, 'available = 6, last_seq = 2'),
        ),
      ).toBe(CHECK);
      expect(
        await together(
          ...byHand(accountId, { seq: 3 }),
          setAccount(accountId, 'available = 5, last_seq = 3'),
        ),
      ).toBe(CHECK);
      expect(
        await together(...byHand(accountId), setAccount(accountId, 'available = 5, last_seq = 2')),
      ).toBe('committed');
    });

    it('points below zero by anything but a reversal, and a kind that moves the wrong side', async () => {
      const { accountId } = order;
      const taken = { kind: 'EXPIRY', available_delta: -5, available_after: 0 };
      const below = { available_delta: -5, available_after: -5 };
      for (const kind of ['SPEND', 'CORRECTION', 'EXPIRY', 'REVERSAL']) {
        expect(await together(insertEntry(accountId, { kind, ...below }))).toBe(CHECK);
      }
      expect(await together(...byHand(accountId, below))).toBe(CHECK);
      // The account itself is the source of an EXPIRY only.
      expect(await together(insertEntry(accountId))).toBe(CHECK);
      expect(await together(insertEntry(accountId, { kind: 'EXPIRY' }))).toBe(CHECK);
      expect(await together(insertEntry(accountId, { kind: 'BONUS' }))).toBe(CHECK);
      expect(await together(insertEntry(accountId, { source_id: ids.next() }))).toBe(CHECK);
      expect(await together(insertEntry(ids.next(), taken))).toBe(FOREIGN);
    });

    it('the same fact twice', async () => {
      const { accountId, orderId, parts } = order;
      const [{ sellerOrderId }] = parts as [OrderGift['parts'][number]];
      const again = {
        kind: 'PENDING',
        pending_delta: 160,
        available_delta: 0,
        pending_after: 320,
        available_after: 0,
        source_kind: 'SELLER_ORDER',
        source_id: sellerOrderId,
        source_step: 0,
        order_id: orderId,
        seller_order_id: sellerOrderId,
        program_version: 1,
        rate: 200,
      };
      expect(await together(insertEntry(accountId, again))).toBe(UNIQUE);
      // Nor for the part of another buyer.
      const stranger = gift(one());
      await giveForOrder(deps, market, stranger);
      expect(
        await together(
          insertEntry(stranger.accountId, {
            ...again,
            kind: 'REVERSAL',
            source_step: 1,
            pending_delta: -1,
            pending_after: 159,
          }),
        ),
      ).toBe(FOREIGN);
    });

    it('a part of an order that says something else than its entries', async () => {
      const { sellerOrderId } = order.parts[0]!;
      const set = (columns: string): readonly [string, unknown[]] => [
        `UPDATE loyalty.order_points SET ${columns} WHERE market_id = $1 AND seller_order_id = $2`,
        [code, sellerOrderId],
      ];
      const now = `'${T0.toString()}'`;
      expect(await together(set('reversed = 1'))).toBe(CHECK);
      expect(await together(set(`state = 'FINAL', check_at = NULL, settled_at = ${now}`))).toBe(
        CHECK,
      );
      expect(await together(set(`state = 'ENDED', check_at = NULL, settled_at = ${now}`))).toBe(
        CHECK,
      );
      expect(await together(set('check_at = NULL'))).toBe(CHECK);
      expect(await together(set('given = 1'))).toBe(DENIED);
      // While a part waits, a refund comes out of its pending points, never out of the usable ones.
      const { accountId, orderId } = order;
      const wrongSide = insertEntry(accountId, {
        kind: 'REVERSAL',
        pending_delta: 0,
        available_delta: -1,
        available_after: -1,
        source_kind: 'SELLER_ORDER',
        source_id: sellerOrderId,
        source_step: 1,
        order_id: orderId,
        seller_order_id: sellerOrderId,
        program_version: 1,
        rate: 200,
      });
      expect(
        await together(
          wrongSide,
          setAccount(accountId, 'available = -1, last_seq = 2'),
          set('reversed = 1'),
        ),
      ).toBe(CHECK);

      await settlePart(deps, market, sellerOrderId, facts({ refundedGoods: 4000n, final: true }));
      expect(await together(set('reversed = 0'))).toBe(RESTRICT);
      expect(await together(set(`state = 'WAITING', check_at = ${now}, settled_at = NULL`))).toBe(
        RESTRICT,
      );
    });

    it('extra points of a shop that say something else than their entries or charges', async () => {
      const [placed, terms] = [gift(one()), await shopTerms()];
      const given = { ...placed, shops: [extra(placed, terms)] };
      await giveForOrder(deps, market, given);
      const { sellerOrderId } = placed.parts[0]!;
      const set = (columns: string): readonly [string, unknown[]] => [
        `UPDATE loyalty.shop_points SET ${columns} WHERE market_id = $1 AND seller_order_id = $2`,
        [code, sellerOrderId],
      ];
      const now = `'${T0.toString()}'`;
      expect(await together(set('reversed = 1'))).toBe(CHECK);
      expect(await together(set(`state = 'FINAL', settled_at = ${now}`))).toBe(CHECK);
      expect(await together(set('given = 1'))).toBe(DENIED);
      const charge = (amount: number, kind = 'CHARGE'): readonly [string, unknown[]] => [
        `INSERT INTO loyalty.shop_charges (id, market_id, tenant_id, seller_order_id, kind, points,
           amount_minor, created_at) VALUES ($1, $2, 'default', $3, $4, 1, $5, $6)`,
        [ids.next(), code, sellerOrderId, kind, amount, T0.toString()],
      ];
      expect(await together(charge(1))).toBe(CHECK); // nothing is owed while they wait
      await settlePart(deps, market, sellerOrderId, facts({ final: true }));
      expect(await together(charge(1, 'RETURN'))).toBe(CHECK);
      expect(await together(charge(1))).toBe(UNIQUE);
      expect(await together(set(`state = 'WAITING', settled_at = NULL`))).toBe(RESTRICT);
      const post = (at: string): readonly [string, unknown[]] => [
        `UPDATE loyalty.shop_charges SET posted_at = ${at} WHERE market_id = $1 AND seller_order_id = $2`,
        [code, sellerOrderId],
      ];
      expect(await together(post(now))).toBe('committed');
      expect(await together(post('NULL'))).toBe(RESTRICT);
    });

    it('any change of a closed account', async () => {
      const { accountId } = order;
      expect(await together(setAccount(accountId, `closed_at = '${T0.toString()}'`))).toBe(CHECK);
      await erase(accountId);
      expect(await together(setAccount(accountId, 'closed_at = NULL'))).toBe(RESTRICT);
      expect(await together(insertEntry(accountId, { seq: 3 }))).toBe(RESTRICT);
    });

    it('a change or a removal of the ledger, by the application or by the owner of the tables', async () => {
      const tables = [
        'program_versions',
        'order_decisions',
        'point_entries',
        'point_corrections',
        'shop_prices',
        'shop_terms',
        'shop_charges',
      ];
      for (const table of tables) {
        await refused(`UPDATE loyalty.${table} SET tenant_id = 'x'`, [], DENIED);
      }
      for (const table of [...tables, 'accounts', 'order_points', 'shop_points']) {
        await refused(`DELETE FROM loyalty.${table}`, [], DENIED);
      }
      const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await owner.connect();
      try {
        for (const table of [...tables, 'accounts', 'order_points', 'shop_points']) {
          await expect(owner.query(`DELETE FROM loyalty.${table}`)).rejects.toMatchObject({
            code: RESTRICT,
          });
          expect(await truncateRefusal(owner, `loyalty.${table}`)).toBe(RESTRICT);
        }
        await expect(
          owner.query(`UPDATE loyalty.point_entries SET tenant_id = 'x'`),
        ).rejects.toMatchObject({ code: RESTRICT });
      } finally {
        await owner.end();
      }
    });
  });
});
