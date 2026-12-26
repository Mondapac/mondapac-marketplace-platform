import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { createHash, randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { ConfigPromotionsPolicy } from '../../src/modules/promotions/infrastructure/config-promotions-policy';
import { PrismaCouponFiguresReader } from '../../src/modules/promotions/infrastructure/prisma-coupon-figures.reader';
import { PrismaCouponRepository } from '../../src/modules/promotions/infrastructure/prisma-coupon.repository';
import { PrismaPromotionRepository } from '../../src/modules/promotions/infrastructure/prisma-promotion.repository';
import { PrismaSavedCodeRepository } from '../../src/modules/promotions/infrastructure/prisma-saved-code.repository';
import { PrismaReferralFiguresReader } from '../../src/modules/promotions/infrastructure/prisma-referral-figures.reader';
import { PrismaRedemptionRepository } from '../../src/modules/promotions/infrastructure/prisma-redemption.repository';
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
import {
  promotionsRedemptionsOwnerTestDatabaseUrl,
  promotionsRedemptionsTestDatabaseUrl,
} from './test-database';
import { FakeTaxTopics } from '../support/fake-tax-topics';

// The counts of the Coupons card (marketing plan PR 1.6) on the real tables in both Market fixtures.
// Other files share the Market and rows are never deleted: each test names its own promotions, and
// the apologies are read in days of 2031 that no other file uses.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const at = (text: string) => Temporal.Instant.from(text);
const FROM = at('2031-03-01T00:00:00Z');
const TO = at('2031-03-08T00:00:00Z');
const INSIDE = at('2031-03-04T00:00:00Z');
const NOW = at('2031-03-20T00:00:00Z');
const START = at('2031-02-01T00:00:00Z');

describe.each(TEST_MARKETS)('the coupon figures in market %s (database)', (marketCode) => {
  const market = marketOf(marketCode);
  const currency = new ConfigPromotionsPolicy(markets, new FakeTaxTopics()).settings(
    market,
  )!.currency;
  const ids = new UuidV7IdGenerator(new FixedClock(START));

  let db: Persistence;
  let owner: Client;
  let reader: PrismaCouponFiguresReader;
  let redemptions: PrismaRedemptionRepository;

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: promotionsRedemptionsTestDatabaseUrl() });
    owner = new Client({ connectionString: promotionsRedemptionsOwnerTestDatabaseUrl() });
    await owner.connect();
    reader = new PrismaCouponFiguresReader(db.service);
    redemptions = new PrismaRedemptionRepository(db.service);
  });
  afterAll(async () => {
    await db.close();
    await owner.end();
  });

  const run = async <T>(work: () => Promise<T>): Promise<T> => {
    const answer = await db.unitOfWork.run(market, async () => ok(await work()));
    if (!answer.ok) throw new Error('the unit failed');
    return answer.value;
  };

  const promotion = async (
    type: 'BATCH_CODE' | 'CART_CODE' | 'CART_DISCOUNT' = 'BATCH_CODE',
    endsAt: Temporal.Instant | null = null,
  ) => {
    const id = ids.next<'Promotion'>();
    await owner.query(
      `INSERT INTO promotions.promotions (id, market_id, tenant_id, type, status, name, funding,
         combinable, code, starts_at, test_mode, special_campaign, prior_approved, currency,
         reward_kind, reward_amount_minor, budget_minor, created_by_account_id, created_at, updated_at, ends_at)
       VALUES ($1, $2, $3, $4, 'ACTIVE', 'Thanks', 'PLATFORM', true, $5, $6, false, false, false, $7,
         'FIXED', 500, 100000, $1, $6, $6, $8)`,
      [
        id,
        market.marketId,
        market.tenantId,
        type,
        type === 'CART_CODE' ? `T${id.replace(/-/g, '').slice(-12).toUpperCase()}` : null,
        START.toString(),
        currency,
        endsAt?.toString() ?? null,
      ],
    );
    return id;
  };
  interface CodeFields {
    readonly uses?: number;
    readonly maxUses?: number;
    /** A personal coupon with this grant; left out: a plain generated code. */
    readonly grant?: {
      readonly endsAt?: Temporal.Instant;
      readonly cancelled?: boolean;
      readonly testMode?: boolean;
      readonly source?: 'GIFT' | 'APOLOGY' | 'INVITE';
    };
  }
  const code = async (promotionId: string, { uses = 0, maxUses = 1, grant }: CodeFields = {}) => {
    const hash = createHash('sha256').update(randomUUID()).digest('hex');
    await owner.query(
      `INSERT INTO promotions.promotion_batch_codes (market_id, tenant_id, code_hash, promotion_id,
         batch_id, created_at, max_uses, max_uses_per_account)
       VALUES ($1, $2, $3, $4, $4, $5, $6, 1)`,
      [market.marketId, market.tenantId, hash, promotionId, START.toString(), maxUses],
    );
    const customer = ids.next<'Account'>();
    if (grant !== undefined) {
      const id = randomUUID();
      await owner.query(
        `INSERT INTO promotions.promotion_coupon_grants (id, market_id, tenant_id, code_hash,
           customer_account_id, source, issue_key, test_mode, ends_at, granted_at,
           granted_by_account_id)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $1::text, $7, $8, $9,
           CASE WHEN $6 = 'INVITE' THEN NULL ELSE $1::uuid END)`,
        [
          id,
          market.marketId,
          market.tenantId,
          hash,
          customer,
          grant.source ?? 'GIFT',
          grant.testMode ?? false,
          grant.endsAt?.toString() ?? null,
          START.toString(),
        ],
      );
      if (grant.cancelled === true) {
        await owner.query(
          `UPDATE promotions.promotion_coupon_grants SET cancelled_at = granted_at,
             cancelled_by_account_id = id, cancel_reason = 'ADMIN' WHERE id = $1`,
          [id],
        );
      }
    }
    for (let n = 0; n < uses; n += 1) {
      const by = grant === undefined ? ids.next<'Account'>() : customer;
      expect(await claim(hash, ids.next<'Order'>(), by)).toBe(true);
    }
    return { hash, customer };
  };
  const claim = (hash: string, orderId: Id<'Order'>, by: Id<'Account'>) =>
    run(() => redemptions.claimCode(market, hash, orderId, by, START));

  it('knows a public code from generated ones, and leaves the rest out', async () => {
    const [open, batch] = [await promotion('CART_CODE'), await promotion()];
    const missing = ids.next<'Promotion'>();
    const kinds = await run(() => reader.codeKinds(market, [open, batch, missing]));
    expect(new Map(kinds)).toEqual(
      new Map([
        [open, 'public'],
        [batch, 'generated'],
      ]),
    );
    expect((await run(() => reader.codeKinds(market, []))).size).toBe(0);
  });

  it('counts what ended in the window without one use, by the end that came first', async () => {
    const [endedNow, goesOn, unasked] = [await promotion(), await promotion(), await promotion()];
    // Under a promotion that ended in the window: a plain code, and coupons that were still good.
    await code(endedNow);
    await code(endedNow, { uses: 1, maxUses: 3 });
    await code(endedNow, { grant: {} });
    await code(endedNow, { grant: { endsAt: NOW } });
    await code(endedNow, { grant: { endsAt: INSIDE } });
    await code(endedNow, { grant: { endsAt: FROM.subtract({ hours: 1 }) } });
    await code(endedNow, { grant: { cancelled: true } });
    await code(endedNow, { grant: { testMode: true } });
    // Under one that goes on, only a coupon with an end of its own in the window.
    await code(goesOn);
    await code(goesOn, { grant: {} });
    await code(goesOn, { grant: { endsAt: FROM } });
    await code(goesOn, { grant: { endsAt: TO } });
    await code(unasked, { grant: { endsAt: INSIDE } });
    const count = (endsWithin: Id<'Promotion'>[], endsLater: Id<'Promotion'>[]) =>
      run(() => reader.countEndedUnused(market, { from: FROM, to: TO, endsWithin, endsLater }));
    expect(await count([endedNow], [endedNow, goesOn])).toBe(5);
    expect(await count([], [goesOn])).toBe(1);
    expect(await count([], [])).toBe(0);
  });

  it('counts what can be used now, and what of it ends soon', async () => {
    const soon = NOW.add({ hours: 7 * 24 });
    const [stays, ending] = [await promotion(), await promotion()];
    await code(stays);
    await code(stays, { uses: 1 });
    await code(stays, { uses: 2, maxUses: 3 });
    await code(stays, { uses: 2, maxUses: 2 });
    await code(stays, { grant: {} });
    await code(stays, { grant: { endsAt: soon } });
    await code(stays, { grant: { endsAt: soon.add({ hours: 1 }) } });
    await code(stays, { grant: { endsAt: NOW } });
    await code(stays, { grant: { cancelled: true } });
    await code(stays, { grant: { testMode: true } });
    await code(ending);
    await code(ending, { grant: {} });
    const count = (asked: Id<'Promotion'>[]) =>
      run(() => reader.countReady(market, asked, { at: soon, promotionIds: [ending] }, NOW));
    expect(await count([stays, ending])).toEqual({ ready: 7, endingSoon: 3 });
    expect(await count([await promotion()])).toEqual({ ready: 0, endingSoon: 0 });
    expect(await count([])).toEqual({ ready: 0, endingSoon: 0 });
  });

  it('reads what the apology coupons took from the orders paid in the window', async () => {
    const [sorry, other] = [await promotion(), await promotion()];
    const paid = async (
      promotionId: Id<'Promotion'>,
      grant: CodeFields['grant'],
      confirmedAt: Temporal.Instant | null,
    ) => {
      const { hash, customer } = await code(promotionId, grant === undefined ? {} : { grant });
      const orderId = ids.next<'Order'>();
      expect(await claim(hash, orderId, customer)).toBe(true);
      // The coupon's discount, and another one of the same order that needed no code.
      for (const [promotionOf, codeHash, amount] of [
        [promotionId, hash, 500],
        [other, null, 70],
      ] as const) {
        await owner.query(
          `INSERT INTO promotions.redemptions (id, market_id, tenant_id, order_id, promotion_key,
             promotion_id, kind, customer_account_id, code_hash, currency, amount_minor,
             seller_share_minor, platform_share_minor, status, reserved_at)
           VALUES ($1, $2, $3, $4, $5::text, $5::uuid, 'PROMOTION', $6, $7, $8, $9, 0, $9,
             'RESERVED', $10)`,
          [
            randomUUID(),
            market.marketId,
            market.tenantId,
            orderId,
            promotionOf,
            customer,
            codeHash,
            currency,
            amount,
            START.toString(),
          ],
        );
      }
      if (confirmedAt !== null) {
        await run(async () => {
          await redemptions.confirm(market, orderId, confirmedAt);
          await redemptions.confirmCodeUse(market, orderId, confirmedAt);
        });
      }
      return orderId;
    };
    const apology = { source: 'APOLOGY' as const };
    const first = await paid(sorry, apology, INSIDE);
    const second = await paid(sorry, apology, FROM);
    await paid(sorry, apology, TO);
    await paid(sorry, apology, null);
    await paid(sorry, {}, INSIDE);
    await paid(sorry, undefined, INSIDE);
    const cancelled = await paid(sorry, apology, INSIDE);
    await run(() => redemptions.release(market, cancelled, 'ORDER_CANCELLED', NOW, true));
    const uses = (inCurrency: string) =>
      run(() =>
        reader.apologyUses(market, { window: { from: FROM, to: TO }, currency: inCurrency }),
      );
    // The coupons of friends' invites are read the same way, and are never among the apologies.
    const invited = await paid(sorry, { source: 'INVITE' }, INSIDE);
    const invites = (target = market) =>
      db.unitOfWork.run(target, async () =>
        ok(
          await new PrismaReferralFiguresReader(db.service).inviteCouponUses(target, {
            window: { from: FROM, to: TO },
            currency,
          }),
        ),
      );
    expect(await invites()).toEqual(ok([{ orderId: invited, key: sorry, amount: 500n }]));
    const elsewhere = await invites(marketOf(otherMarketOf(marketCode)));
    expect(elsewhere).toEqual(ok([]));
    const found = await uses(currency);
    expect(new Map(found.map((use) => [use.orderId, use]))).toEqual(
      new Map([first, second].map((orderId) => [orderId, { orderId, key: sorry, amount: 500n }])),
    );
    expect(found).toHaveLength(2);
    expect(await uses('XTS')).toEqual([]);
  });

  it('sums what came with a code apart, inside the promotions', async () => {
    // Days of its own, and a sum by promotion: the split is the same one reporting shows.
    const [from, to] = [at('2032-05-01T00:00:00Z'), at('2032-05-02T00:00:00Z')];
    const [open, batch, plain] = [
      await promotion('CART_CODE'),
      await promotion(),
      await promotion('CART_DISCOUNT'),
    ];
    for (const [id, amount] of [
      [open, 300],
      [open, 200],
      [batch, 90],
      [plain, 5_000],
    ] as const) {
      const orderId = ids.next<'Order'>();
      await owner.query(
        `INSERT INTO promotions.redemptions (id, market_id, tenant_id, order_id, promotion_key,
           promotion_id, kind, customer_account_id, currency, amount_minor, seller_share_minor,
           platform_share_minor, status, reserved_at)
         VALUES ($1, $2, $3, $4, $5::text, $5::uuid, 'PROMOTION', $1, $6, $7, 10, $8, 'RESERVED', $9)`,
        [
          randomUUID(),
          market.marketId,
          market.tenantId,
          orderId,
          id,
          currency,
          amount,
          amount - 10,
          START.toString(),
        ],
      );
      await run(() => redemptions.confirm(market, orderId, from));
    }
    const cost = await run(() => redemptions.discountCost(market, currency, { from, to }));
    expect(cost.codes).toEqual({
      uses: 3,
      publicUses: 2,
      amount: 590n,
      platformShare: 560n,
      sellerShare: 30n,
    });
    expect(cost.kept.amount).toBe(5_590n);
    expect(cost.byKind.find((row) => row.kind === 'PROMOTION')).toMatchObject({
      uses: 4,
      amount: 5_590n,
    });
  });

  it('names the customers whose coupons or added codes end in a window (marketing plan PR 5.4)', async () => {
    const coupons = new PrismaCouponRepository(db.service);
    const saved = new PrismaSavedCodeRepository(db.service);
    const promotions = new PrismaPromotionRepository(db.service);
    // A time no other test of the file ends anything in.
    const from = at('2031-06-01T00:00:00Z');
    const to = at('2031-06-03T00:00:00Z');
    const inside = at('2031-06-02T00:00:00Z');
    const open = await promotion();
    const ending = await promotion('BATCH_CODE', inside);
    const shared = await promotion('CART_CODE', from);
    await promotion('CART_DISCOUNT', inside);
    await promotion('CART_CODE', to);
    const own = await code(open, { grant: { endsAt: inside } });
    const ofPromotion = await code(ending, { grant: {} });
    await code(open, { grant: { endsAt: to } });
    await code(open, { grant: { endsAt: inside, cancelled: true } });
    await code(open, { grant: { endsAt: inside, testMode: true } });
    const adder = ids.next<'Account'>();
    await run(() =>
      saved.save(market, {
        id: ids.next<'SavedCode'>(),
        customerAccountId: adder,
        promotionId: shared,
        code: 'SHARED',
        codeHash: null,
        savedAt: START,
      }),
    );

    const promotionIds = await run(() => promotions.codesEndingBetween(market, from, to));
    expect(new Set(promotionIds)).toEqual(new Set([ending, shared]));
    const owners = (after: Id<'Account'> | null, limit: number) =>
      run(() => coupons.ownersOfEnding(market, { from, to, promotionIds }, after, limit));
    const expected = [own.customer, ofPromotion.customer].sort();
    expect(await owners(null, 10)).toEqual(expected);
    expect(await owners(null, 1)).toEqual([expected[0]]);
    expect(await owners(expected[0]!, 10)).toEqual([expected[1]]);
    expect(await run(() => saved.ownersOf(market, promotionIds, null, 10))).toEqual([adder]);
    expect(await run(() => saved.ownersOf(market, promotionIds, adder, 10))).toEqual([]);
  });
});
