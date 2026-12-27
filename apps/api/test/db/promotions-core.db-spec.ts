import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { PromotionsDependencies } from '../../src/modules/promotions/application/promotions-dependencies';
import { CreateOwnPromotion } from '../../src/modules/promotions/application/use-cases/create-own-promotion.use-case';
import { CreatePromotion } from '../../src/modules/promotions/application/use-cases/create-promotion.use-case';
import { DecidePromotionReview } from '../../src/modules/promotions/application/use-cases/decide-promotion-review.use-case';
import { EditOwnPromotion } from '../../src/modules/promotions/application/use-cases/edit-own-promotion.use-case';
import { EditPromotion } from '../../src/modules/promotions/application/use-cases/edit-promotion.use-case';
import { CountPromotionReviews } from '../../src/modules/promotions/application/use-cases/count-promotion-reviews.use-case';
import { ListPromotionsFull } from '../../src/modules/promotions/application/use-cases/list-promotions-full.use-case';
import { ListPromotionReviews } from '../../src/modules/promotions/application/use-cases/list-promotion-reviews.use-case';
import { ListSalePrices } from '../../src/modules/promotions/application/use-cases/list-sale-prices.use-case';
import { PauseOwnPromotion } from '../../src/modules/promotions/application/use-cases/pause-own-promotion.use-case';
import { PausePromotion } from '../../src/modules/promotions/application/use-cases/pause-promotion.use-case';
import { ViewAutomaticDiscount } from '../../src/modules/promotions/application/use-cases/view-automatic-discount.use-case';
import { saleUnitKeyOf } from '../../src/modules/promotions/contracts/promotions.facade';
import { QuoteDiscounts } from '../../src/modules/promotions/application/use-cases/quote-discounts.use-case';
import { ChangeOwnAmounts } from '../../src/modules/promotions/application/use-cases/change-own-amounts.use-case';
import { MAX_BULK_AMOUNTS } from '../../src/modules/promotions/application/own-amount-list-flow';
import { PROMOTIONS_AUDIT_ACTIONS } from '../../src/modules/promotions/domain/audit';
import { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { ExceljsSheetWriter } from '../../src/platform/list-export';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import { PersistenceModule } from '../../src/platform/persistence/persistence.module';
import { ListSellerCampaigns } from '../../src/modules/promotions/application/use-cases/list-seller-campaigns.use-case';
import { SetCoFundingOptIn } from '../../src/modules/promotions/application/use-cases/set-co-funding-opt-in.use-case';
import { SetFreeDeliverySettings } from '../../src/modules/promotions/application/use-cases/set-free-delivery-settings.use-case';
import { SetPromotionBudget } from '../../src/modules/promotions/application/use-cases/set-promotion-budget.use-case';
import { SetPromotionsStatus } from '../../src/modules/promotions/application/use-cases/set-promotions-status.use-case';
import { ViewCampaignMembers } from '../../src/modules/promotions/application/use-cases/view-campaign-members.use-case';
import { ViewPromotionsSettings } from '../../src/modules/promotions/application/use-cases/view-promotions-settings.use-case';
import { ConfigPromotionsPolicy } from '../../src/modules/promotions/infrastructure/config-promotions-policy';
import { CryptoBatchCodeCrypto } from '../../src/modules/promotions/infrastructure/crypto-batch-code-crypto';
import { PrismaCreditRepository } from '../../src/modules/promotions/infrastructure/prisma-credit.repository';
import { PrismaReferralRepository } from '../../src/modules/promotions/infrastructure/prisma-referral.repository';
import { PrismaReferralPointsRepository } from '../../src/modules/promotions/infrastructure/prisma-referral-points.repository';
import { PrismaReferralTermsRepository } from '../../src/modules/promotions/infrastructure/prisma-referral-terms.repository';
import { PrismaBatchCodeRepository } from '../../src/modules/promotions/infrastructure/prisma-batch-code.repository';
import { PrismaMarketSettingRepository } from '../../src/modules/promotions/infrastructure/prisma-market-setting.repository';
import { PrismaOptInRepository } from '../../src/modules/promotions/infrastructure/prisma-opt-in.repository';
import { PrismaPromotionRepository } from '../../src/modules/promotions/infrastructure/prisma-promotion.repository';
import type { ReviewSearch } from '../../src/modules/promotions/application/ports/review-queue.repository';
import type { OwnPromotionView } from '../../src/modules/promotions/application/views';
import { PrismaReviewQueueRepository } from '../../src/modules/promotions/infrastructure/prisma-review-queue.repository';
import {
  PrismaFirstOrderSettingsRepository,
  PrismaShippingThresholdRepository,
  PrismaFreeShippingModeRepository,
} from '../../src/modules/promotions/infrastructure/prisma-settings.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import {
  FakeInvitePoints,
  FakeFlashSales,
  FakePriceHistory,
  FakeWasPriceRules,
  FakeSellerCatalogue,
  FakeProductNames,
  FakeSellerCommission,
  FakeSellerActivity,
  FakeStepUp,
  phase3Fakes,
  withShopOffers,
  withRoomyGiftLimits,
} from '../support/promotions-fakes';
import {
  TEST_CODE_PEPPER,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { promotionsCoreOwnerTestDatabaseUrl, promotionsCoreTestDatabaseUrl } from './test-database';
import { FakeTaxTopics } from '../support/fake-tax-topics';

// Promotions as the application role in both Market fixtures: the tables' own guards (the unique
// keys, the CHECKs, never-deleted rows, column-level grants, no key to another schema) and the use
// cases on the real stores: the switch, a create, the one-code-per-Market guarantee under two
// parallel creates, the review queue and a quote through the stored promotions. Rows are never
// deleted, so every test names its own ids and codes and tolerates what earlier runs left.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const RESTRICT = '23001';
const UNIQUE = '23505';
const FOREIGN_KEY = '23503';
const TABLES = [
  'promotions',
  'promotion_targets',
  'promotion_usage',
  'co_funding_opt_ins',
  'promotion_reviews',
  'first_order_settings',
  'free_shipping_thresholds',
  'free_shipping_modes',
  'seller_free_shipping_thresholds',
  'market_settings',
  'promotion_tiers',
  'promotion_bundle_items',
  'promotion_batch_codes',
  'promotion_code_uses',
  'promotion_coupon_grants',
  'promotion_saved_codes',
] as const;

/**
 * The state of a TRUNCATE ... CASCADE. TRUNCATE takes exclusive locks on every table it reaches, so
 * while another spec file uses the same tables it can lose a deadlock (40P01) or time out (55P03);
 * the statement is then asked again, until the trigger's RESTRICT answers.
 */
async function truncateState(client: Client, table: string): Promise<string | undefined> {
  let last: string | undefined;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    last = await client.query(`TRUNCATE promotions.${table} CASCADE`).then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
    if (last !== '40P01' && last !== '55P03') return last;
    await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
  }
  return last;
}

describe.each(TEST_MARKETS)('promotions in market %s (database)', (code) => {
  const market = marketOf(code);
  const mk = market.marketId;
  const config = markets.get(market.marketId);
  const rules = config.promotions!;
  const policy = withRoomyGiftLimits(new ConfigPromotionsPolicy(markets, new FakeTaxTopics()));
  const currency = policy.settings(market)!.currency;
  const clock = new FixedClock(Temporal.Instant.from('2026-10-25T10:00:00Z'));
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'promo-db-system-1');
  const adminAccount = ids.next<'Account'>();
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: adminAccount,
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    'promo-db-admin-1',
  );
  const sellerId = ids.next<'Seller'>();
  const seller = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'seller',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId,
    }),
    'promo-db-seller-1',
  );
  // With the Market code: both Markets can get here in the same millisecond, and each looks for its
  // own code in the other.
  const run = `${Date.now().toString(36).toUpperCase()}${code}`;

  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let deps: PromotionsDependencies;
  let activity: FakeSellerActivity;
  let stepUp: FakeStepUp;

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: promotionsCoreTestDatabaseUrl() });
    sql = new Client({ connectionString: promotionsCoreTestDatabaseUrl() });
    owner = new Client({ connectionString: promotionsCoreOwnerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
    activity = new FakeSellerActivity();
    activity.since.set(sellerId, clock.now().subtract({ hours: 24 * 400 }));
    stepUp = new FakeStepUp(() => clock.now());
    deps = {
      unitOfWork: db.unitOfWork,
      promotions: new PrismaPromotionRepository(db.service),
      optIns: new PrismaOptInRepository(db.service),
      reviews: new PrismaReviewQueueRepository(db.service),
      settings: new PrismaMarketSettingRepository(db.service),
      firstOrder: new PrismaFirstOrderSettingsRepository(db.service),
      thresholds: new PrismaShippingThresholdRepository(db.service),
      freeShipping: new PrismaFreeShippingModeRepository(db.service),
      policy,
      batchCodes: new PrismaBatchCodeRepository(db.service),
      codeCrypto: new CryptoBatchCodeCrypto(TEST_CODE_PEPPER),
      flashSales: new FakeFlashSales(),
      sellerActivity: activity,
      priceHistory: new FakePriceHistory(),
      wasPriceRules: new FakeWasPriceRules(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3Fakes(),
      credits: new PrismaCreditRepository(db.service),
      referrals: new PrismaReferralRepository(db.service),
      referralTerms: new PrismaReferralTermsRepository(db.service),
      referralPoints: new PrismaReferralPointsRepository(db.service),
      invitePoints: new FakeInvitePoints(),
      stepUp,
      audit: { record: () => Promise.resolve() },
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const state = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
  const rows = async (text: string, values: unknown[] = []) =>
    (await owner.query(text, values)).rows as Record<string, unknown>[];
  const make = <U>(type: new (g: typeof gate, d: PromotionsDependencies) => U): U =>
    new type(gate, deps);

  // ---- the tables' own guards ---------------------------------------------------------------

  describe('tables', () => {
    const promotionSql = (overrides: Record<string, unknown> = {}): [string, unknown[]] => {
      const v = {
        id: ids.next<'Promotion'>(),
        market_id: mk,
        tenant_id: 'default',
        type: 'CART_DISCOUNT',
        status: 'ACTIVE',
        name: 'Platform cart',
        funding: 'PLATFORM',
        platform_split_bps: null,
        owner_seller_id: null,
        combinable: true,
        code: null,
        starts_at: new Date('2026-10-01T00:00:00Z'),
        ends_at: null,
        test_mode: true,
        special_campaign: false,
        prior_approved: false,
        paused_by: null,
        currency: 'AUD',
        reward_kind: 'PERCENT',
        reward_bps: 500,
        reward_amount_minor: null,
        cap_minor: null,
        max_per_order_minor: null,
        max_total_uses: null,
        max_uses_per_customer: null,
        budget_minor: 100000,
        min_spend_minor: null,
        created_by_account_id: ids.next<'Account'>(),
        created_at: new Date(),
        updated_at: new Date(),
        ...overrides,
      };
      const keys = Object.keys(v);
      return [
        `INSERT INTO promotions.promotions (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(v),
      ];
    };
    const attempt = (statement: [string, unknown[]], client: Client = sql) =>
      state(client.query(...statement));

    it('every table carries market_id and tenant_id, and none has a key to another schema', async () => {
      const columns = await rows(
        `SELECT table_name, column_name FROM information_schema.columns
          WHERE table_schema = 'promotions' AND column_name IN ('market_id', 'tenant_id')`,
      );
      for (const table of TABLES) {
        const own = columns.filter((c) => c.table_name === table).map((c) => c.column_name);
        expect(own.sort()).toEqual(['market_id', 'tenant_id']);
      }
      const foreign = await rows(
        `SELECT c.conname FROM pg_constraint c
           JOIN pg_namespace n ON n.oid = c.connamespace
           JOIN pg_class t ON t.oid = c.confrelid
           JOIN pg_namespace tn ON tn.oid = t.relnamespace
          WHERE c.contype = 'f' AND n.nspname = 'promotions' AND tn.nspname <> 'promotions'`,
      );
      expect(foreign).toEqual([]);
    });

    it('stores every kind of target the domain knows, and no other', async () => {
      const promotion = promotionSql();
      expect(await attempt(promotion)).toBe('allowed');
      const target = (kind: string) =>
        state(
          sql.query(
            `INSERT INTO promotions.promotion_targets
               (market_id, tenant_id, promotion_id, kind, value)
             VALUES ($1, 'default', $2, $3, $4)`,
            [mk, promotion[1][0], kind, ids.next<'Product'>()],
          ),
        );
      for (const kind of ['PRODUCT', 'CATEGORY', 'BRAND', 'COLLECTION', 'SELLER', 'ZONE']) {
        expect(await target(kind)).toBe('allowed');
      }
      expect(await target('PAGE')).toBe(CHECK);
    });

    it('accepts the shapes the domain makes and refuses the ones it must not', async () => {
      const seller = ids.next<'Seller'>();
      expect(await attempt(promotionSql())).toBe('allowed');
      expect(
        await attempt(
          promotionSql({
            type: 'SELLER_SALE',
            funding: 'SELLER',
            owner_seller_id: seller,
            budget_minor: null,
          }),
        ),
      ).toBe('allowed');
      // A platform promotion has a budget; a seller promotion has an owner; a split exists only
      // for a co-funded one.
      expect(await attempt(promotionSql({ budget_minor: null }))).toBe(CHECK);
      expect(await attempt(promotionSql({ owner_seller_id: seller }))).toBe(CHECK);
      expect(
        await attempt(promotionSql({ type: 'SELLER_SALE', funding: 'SELLER', budget_minor: null })),
      ).toBe(CHECK);
      expect(await attempt(promotionSql({ platform_split_bps: 5000 }))).toBe(CHECK);
      expect(
        await attempt(
          promotionSql({ type: 'CO_FUNDED_CAMPAIGN', funding: 'CO_FUNDED', platform_split_bps: 0 }),
        ),
      ).toBe(CHECK);
      expect(
        await attempt(
          promotionSql({
            type: 'CO_FUNDED_CAMPAIGN',
            funding: 'CO_FUNDED',
            platform_split_bps: 4000,
          }),
        ),
      ).toBe('allowed');
      // The code belongs to the code type alone and has a fixed shape.
      expect(await attempt(promotionSql({ code: `ABCD${run}` }))).toBe(CHECK);
      expect(await attempt(promotionSql({ type: 'CART_CODE', code: null }))).toBe(CHECK);
      expect(await attempt(promotionSql({ type: 'CART_CODE', code: 'lower' }))).toBe(CHECK);
      // Rewards, schedule, status, owner-only states, special campaigns, pauses.
      expect(await attempt(promotionSql({ reward_bps: 0 }))).toBe(CHECK);
      expect(await attempt(promotionSql({ reward_bps: null }))).toBe(CHECK);
      expect(await attempt(promotionSql({ reward_bps: 10001 }))).toBe(CHECK);
      expect(
        await attempt(
          promotionSql({ reward_kind: 'FIXED', reward_bps: null, reward_amount_minor: 0 }),
        ),
      ).toBe(CHECK);
      expect(await attempt(promotionSql({ reward_kind: 'FIXED', reward_amount_minor: 100 }))).toBe(
        CHECK,
      );
      expect(await attempt(promotionSql({ ends_at: new Date('2026-09-01T00:00:00Z') }))).toBe(
        CHECK,
      );
      expect(await attempt(promotionSql({ status: 'DELETED' }))).toBe(CHECK);
      // The platform's own can wait for a second admin (20261225192400).
      expect(await attempt(promotionSql({ status: 'PENDING_APPROVAL' }))).toBe('allowed');
      expect(await attempt(promotionSql({ status: 'PAUSED' }))).toBe(CHECK);
      expect(await attempt(promotionSql({ status: 'PAUSED', paused_by: 'ADMIN' }))).toBe('allowed');
      expect(await attempt(promotionSql({ paused_by: 'ADMIN' }))).toBe(CHECK);
      expect(
        await attempt(
          promotionSql({
            type: 'SELLER_SALE',
            funding: 'SELLER',
            owner_seller_id: seller,
            budget_minor: null,
            special_campaign: true,
          }),
        ),
      ).toBe(CHECK);
      expect(await attempt(promotionSql({ name: '' }))).toBe(CHECK);
      expect(await attempt(promotionSql({ name: 'x'.repeat(121) }))).toBe(CHECK);
      expect(await attempt(promotionSql({ market_id: 'bad' }))).toBe(CHECK);
      expect(await attempt(promotionSql({ tenant_id: 'Bad Tenant' }))).toBe(CHECK);
      expect(await attempt(promotionSql({ cap_minor: 0 }))).toBe(CHECK);
      expect(await attempt(promotionSql({ min_spend_minor: -1 }))).toBe(CHECK);
    });

    it('keeps a code unique inside a Market', async () => {
      const codeText = `CODE-${run}-U`;
      const base = { type: 'CART_CODE', code: codeText };
      expect(await attempt(promotionSql(base))).toBe('allowed');
      expect(await attempt(promotionSql(base))).toBe(UNIQUE);
    });

    it('never deletes a promotion, and lets the application change only the granted columns', async () => {
      const statement = promotionSql();
      await sql.query(...statement);
      const promotionId = statement[1][0];
      expect(
        await state(sql.query(`DELETE FROM promotions.promotions WHERE id = $1`, [promotionId])),
      ).toBe(NO_PRIVILEGE);
      expect(
        await state(owner.query(`DELETE FROM promotions.promotions WHERE id = $1`, [promotionId])),
      ).toBe(RESTRICT);
      for (const table of TABLES.filter(
        (t) =>
          ![
            'promotion_targets',
            'free_shipping_thresholds',
            'seller_free_shipping_thresholds',
            'promotion_tiers',
            'promotion_bundle_items',
          ].includes(t),
      )) {
        expect(await truncateState(owner, table)).toBe(RESTRICT);
      }
      expect(
        await state(
          sql.query(
            `UPDATE promotions.promotions SET status = 'PAUSED', paused_by = 'ADMIN' WHERE id = $1`,
            [promotionId],
          ),
        ),
      ).toBe('allowed');
      // What a promotion is never changes, and neither do its Market, tenant and id.
      for (const column of [
        'market_id',
        'tenant_id',
        'id',
        'type',
        'funding',
        'owner_seller_id',
        'code',
        'currency',
        'created_by_account_id',
        'created_at',
      ]) {
        expect(
          await state(
            sql.query(`UPDATE promotions.promotions SET ${column} = ${column} WHERE id = $1`, [
              promotionId,
            ]),
          ),
        ).toBe(NO_PRIVILEGE);
      }
    });

    it('lets the application change only the usage counters, with shares that add up', async () => {
      const statement = promotionSql();
      await sql.query(...statement);
      const promotionId = statement[1][0];
      const usage = (spent: number, seller: number, platform: number) =>
        state(
          sql.query(
            `INSERT INTO promotions.promotion_usage (market_id, tenant_id, promotion_id, uses_count, spent_minor, seller_share_minor, platform_share_minor, updated_at)
             VALUES ($1, 'default', $2, 0, $3, $4, $5, now())`,
            [mk, promotionId, spent, seller, platform],
          ),
        );
      expect(await usage(100, 30, 60)).toBe(CHECK);
      expect(await usage(100, 30, 70)).toBe('allowed');
      expect(await usage(0, 0, 0)).toBe(UNIQUE);
      expect(
        await state(
          sql.query(
            `UPDATE promotions.promotion_usage SET uses_count = 1, updated_at = now() WHERE promotion_id = $1`,
            [promotionId],
          ),
        ),
      ).toBe('allowed');
      // The counters move with the redemptions (package T2); the row's identity never does.
      expect(
        await state(
          sql.query(
            `UPDATE promotions.promotion_usage SET market_id = market_id WHERE promotion_id = $1`,
            [promotionId],
          ),
        ),
      ).toBe(NO_PRIVILEGE);
      expect(
        await state(
          sql.query(`DELETE FROM promotions.promotion_usage WHERE promotion_id = $1`, [
            promotionId,
          ]),
        ),
      ).toBe(NO_PRIVILEGE);
      expect(
        await state(
          owner.query(`DELETE FROM promotions.promotion_usage WHERE promotion_id = $1`, [
            promotionId,
          ]),
        ),
      ).toBe(RESTRICT);
    });

    it('refuses a child row of a promotion that does not exist, or of another Market', async () => {
      expect(
        await state(
          sql.query(
            `INSERT INTO promotions.promotion_targets (market_id, tenant_id, promotion_id, kind, value)
             VALUES ($1, 'default', $2, 'ZONE', 'city')`,
            [mk, ids.next()],
          ),
        ),
      ).toBe(FOREIGN_KEY);
      const statement = promotionSql();
      await sql.query(...statement);
      const target = (kind: string, value: string, market: string = mk) =>
        state(
          sql.query(
            `INSERT INTO promotions.promotion_targets (market_id, tenant_id, promotion_id, kind, value)
             VALUES ($1, 'default', $2, $3, $4)`,
            [market, statement[1][0], kind, value],
          ),
        );
      expect(await target('ZONE', 'city')).toBe('allowed');
      expect(await target('ZONE', 'city')).toBe(UNIQUE);
      expect(await target('ZONE', 'bad value!')).toBe(CHECK);
      expect(await target('PRODUCT', 'not-a-uuid')).toBe(CHECK);
      expect(await target('PRODUCT', ids.next())).toBe('allowed');
      expect(await target('ZONE', 'other', mk === 'TAU' ? 'TZZ' : 'TAU')).toBe(FOREIGN_KEY);
      // The target list is replaced as a set, so the application may delete from it.
      expect(
        await state(
          sql.query(`DELETE FROM promotions.promotion_targets WHERE promotion_id = $1`, [
            statement[1][0],
          ]),
        ),
      ).toBe('allowed');
    });

    it('allows one open review per promotion, and a decision with its time and decider', async () => {
      const statement = promotionSql({
        type: 'SELLER_SALE',
        funding: 'SELLER',
        owner_seller_id: ids.next<'Seller'>(),
        budget_minor: null,
      });
      await sql.query(...statement);
      const review = (status = 'OPEN', decidedAt: Date | null = null, by: string | null = null) =>
        state(
          sql.query(
            `INSERT INTO promotions.promotion_reviews (id, market_id, tenant_id, promotion_id, seller_id, reason, status, opened_at, decided_at, decided_by_account_id)
             VALUES ($1, $2, 'default', $3, $4, 'NEW_SELLER', $5, now(), $6, $7)`,
            [ids.next(), mk, statement[1][0], ids.next(), status, decidedAt, by],
          ),
        );
      expect(await review()).toBe('allowed');
      expect(await review()).toBe(UNIQUE);
      expect(await review('APPROVED')).toBe(CHECK);
      expect(await review('APPROVED', new Date(), ids.next())).toBe('allowed');
      expect(await review('OPEN', new Date(), ids.next())).toBe(CHECK);
      expect(await review('MAYBE')).toBe(CHECK);
    });

    it('keeps a rejection reason on a rejected review only, from the closed list, with its note', async () => {
      const statement = promotionSql({
        type: 'SELLER_SALE',
        funding: 'SELLER',
        owner_seller_id: ids.next<'Seller'>(),
        budget_minor: null,
      });
      await sql.query(...statement);
      const review = (status: string, reason: string | null, note: string | null) =>
        state(
          sql.query(
            `INSERT INTO promotions.promotion_reviews (id, market_id, tenant_id, promotion_id, seller_id, reason, status, opened_at, decided_at, decided_by_account_id, rejection_reason, rejection_note)
             VALUES ($1, $2, 'default', $3, $4, 'NEW_SELLER', $5, now(), now(), $6, $7, $8)`,
            [ids.next(), mk, statement[1][0], ids.next(), status, ids.next(), reason, note],
          ),
        );
      expect(await review('REJECTED', null, null)).toBe('allowed');
      expect(await review('REJECTED', 'MISLEADING', null)).toBe('allowed');
      expect(await review('REJECTED', 'OTHER', '🙂'.repeat(500))).toBe('allowed');
      expect(await review('REJECTED', 'OTHER', null)).toBe(CHECK);
      expect(await review('REJECTED', 'BORING', null)).toBe(CHECK);
      expect(await review('REJECTED', null, 'Why')).toBe(CHECK);
      expect(await review('REJECTED', 'MISLEADING', '')).toBe(CHECK);
      expect(await review('REJECTED', 'MISLEADING', 'x'.repeat(501))).toBe(CHECK);
      expect(await review('APPROVED', 'MISLEADING', null)).toBe(CHECK);
    });

    it('keeps the thresholds per zone and the switch to its two states', async () => {
      const threshold = (zone: string, amount: number) =>
        state(
          sql.query(
            `INSERT INTO promotions.free_shipping_thresholds (id, market_id, tenant_id, zone_code, threshold_minor, updated_at, updated_by_account_id)
             VALUES ($1, $2, 'default', $3, $4, now(), $5)`,
            [ids.next(), mk, zone, amount, ids.next()],
          ),
        );
      const zone = `z-${run}`;
      expect(await threshold(zone, 5000)).toBe('allowed');
      expect(await threshold(zone, 6000)).toBe(UNIQUE);
      expect(await threshold('bad zone', 1)).toBe(CHECK);
      expect(await threshold(`y-${run}`, -1)).toBe(CHECK);
      // A threshold of zero would make shipping free at any spend.
      expect(await threshold(`w-${run}`, 0)).toBe(CHECK);
      // A zone may return to the Market default, so its row may go.
      expect(
        await state(
          sql.query(`DELETE FROM promotions.free_shipping_thresholds WHERE zone_code = $1`, [zone]),
        ),
      ).toBe('allowed');
      const setting = (status: string) =>
        state(
          owner.query(
            `INSERT INTO promotions.market_settings (market_id, tenant_id, status, updated_at, updated_by_account_id)
             VALUES ($1, 'default', $2, now(), $3)`,
            [`Q${run}`.slice(0, 8), status, ids.next()],
          ),
        );
      expect(await setting('paused')).toBe(CHECK);
    });

    it('refuses a first-order setting that does not match its kind', async () => {
      const setting = (extra: Record<string, unknown>) => {
        const v = {
          market_id: `X${run}`.slice(0, 8),
          tenant_id: 'default',
          enabled: true,
          kind: 'FIXED',
          percent_bps: null,
          amount_minor: 800,
          cap_minor: null,
          min_spend_minor: 0,
          monthly_budget_minor: 0,
          updated_at: new Date(),
          updated_by_account_id: ids.next(),
          ...extra,
        };
        const keys = Object.keys(v);
        return state(
          owner.query(
            `INSERT INTO promotions.first_order_settings (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
            Object.values(v),
          ),
        );
      };
      expect(await setting({ amount_minor: null })).toBe(CHECK);
      expect(await setting({ percent_bps: 500 })).toBe(CHECK);
      expect(await setting({ kind: 'PERCENT', percent_bps: 0, amount_minor: null })).toBe(CHECK);
      expect(await setting({ min_spend_minor: -1 })).toBe(CHECK);
    });
  });

  // ---- the use cases on the real stores -----------------------------------------------------

  describe('use cases', () => {
    const platformCart = (extra: Record<string, unknown> = {}) => ({
      type: 'CART_DISCOUNT',
      name: 'Platform cart',
      funding: 'PLATFORM',
      startsAt: clock.now().subtract({ hours: 24 }).toString(),
      reward: { kind: 'PERCENT', bps: 500 },
      budgetMinor: '100000',
      testMode: true,
      ...extra,
    });
    const request = (productId: Id<'Product'>, extra: Record<string, unknown> = {}) => ({
      lines: [
        {
          id: 'l1',
          sellerId,
          productId,
          unitPrice: money(10000n, currency),
          quantity: 2,
        },
      ],
      shipping: [],
      code: null,
      isFirstOrder: false,
      testMode: true,
      orderCommission: money(5000n, currency),
      ...extra,
    });

    it('is off until an admin turns it on, and then takes a promotion and quotes it', async () => {
      // Whatever an earlier run left, the switch is on from here.
      expect((await make(SetPromotionsStatus).execute(admin, { status: 'active' })).ok).toBe(true);
      const settings = await make(ViewPromotionsSettings).execute(admin, {});
      expect(settings.ok && settings.value.status).toBe('active');

      const created = await make(CreatePromotion).execute(admin, platformCart());
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const quoted = await make(QuoteDiscounts).execute(system, request(ids.next<'Product'>()));
      expect(quoted.ok).toBe(true);
      if (!quoted.ok) return;
      expect(quoted.value.enabled).toBe(true);
      expect(quoted.value.applied.map((a) => a.promotionId)).toContain(created.value.id);
      expect(quoted.value.totals.goodsGross).toBe(20000n);

      // Paused promotions stop applying at once; a real order never sees test-mode money.
      await make(PausePromotion).execute(admin, { promotionId: created.value.id });
      const after = await make(QuoteDiscounts).execute(system, request(ids.next<'Product'>()));
      expect(after.ok && after.value.applied.map((a) => a.promotionId)).not.toContain(
        created.value.id,
      );
      const real = await make(QuoteDiscounts).execute(
        system,
        request(ids.next<'Product'>(), { testMode: false }),
      );
      expect(real.ok && real.value.applied.map((a) => a.promotionId)).not.toContain(
        created.value.id,
      );
    });

    it('prices one unit on the stored sales as a cart of it, and stops when a sale stops (PR 2.5)', async () => {
      expect((await make(SetPromotionsStatus).execute(admin, { status: 'active' })).ok).toBe(true);
      const [onSale, plain] = [ids.next<'Product'>(), ids.next<'Product'>()];
      const created = await make(CreateOwnPromotion).execute(seller, {
        type: 'SELLER_SALE',
        name: 'Unit price sale',
        funding: 'SELLER',
        productIds: [onSale],
        startsAt: clock.now().subtract({ hours: 24 }).toString(),
        reward: { kind: 'PERCENT', bps: 2000 },
      });
      expect(created).toMatchObject({ ok: true });
      if (!created.ok) return;
      const unit = (productId: Id<'Product'>) => ({
        offerId: ids.next<'Offer'>(),
        variantId: ids.next<'Variant'>(),
        sellerId,
        productId,
        price: money(10000n, currency),
      });
      const units = [unit(onSale), unit(plain)];
      const anonymous = testCallContext(market, 'anonymous', 'promo-db-anon-001');
      const prices = () => make(ListSalePrices).execute(anonymous, { units });

      const now = await prices();
      expect(now.ok && [...now.value]).toEqual([
        [saleUnitKeyOf(units[0]!), { price: money(8000n, currency), endsAt: null, packDate: null }],
      ]);
      const lines = units.map(({ offerId, productId, price }) => ({
        id: offerId,
        sellerId,
        productId,
        unitPrice: price,
        quantity: 2,
      }));
      const cart = await make(ViewAutomaticDiscount).execute(anonymous, { lines });
      expect(cart).toEqual({ ok: true, value: money(4000n, currency) });

      const paused = await make(PauseOwnPromotion).execute(seller, {
        promotionId: created.value.id,
      });
      expect(paused.ok).toBe(true);
      const after = await prices();
      expect(after.ok && after.value.size).toBe(0);

      // The was-price rule still finds the paused sale: it ran until now. Another seller has none.
      const repository = new PrismaPromotionRepository(db.service);
      const runs = async (whose: Id<'Seller'>, days: number, limit = 100) => {
        const [from, to] = [clock.now().subtract({ hours: 1 }), clock.now().add({ hours: 1 })];
        const shift = { hours: days * 24 };
        const read = await db.unitOfWork.run(
          market,
          async () =>
            ok(
              await repository.listSaleRuns(
                market,
                { sellerId: whose, from: from.add(shift), to: to.add(shift) },
                limit,
              ),
            ),
          { readOnly: true },
        );
        if (!read.ok) throw new Error('read failed');
        return read.value.filter((sale) => sale.productIds.includes(onSale));
      };
      expect(await runs(sellerId, 0)).toMatchObject([{ status: 'PAUSED', productIds: [onSale] }]);
      expect(await runs(ids.next<'Seller'>(), 0)).toEqual([]);
      // Before it was made there is nothing to find.
      expect(await runs(sellerId, -30)).toEqual([]);
    });

    it('keeps the day on a pack as it was typed, through an edit too (PR 2.4)', async () => {
      expect((await make(SetPromotionsStatus).execute(admin, { status: 'active' })).ok).toBe(true);
      const flashSales = new FakeFlashSales();
      const on = { ...deps, flashSales, policy: withShopOffers(policy) };
      const timeZone = policy.settings(market)!.timeZone;
      const today = clock.now().toZonedDateTimeISO(timeZone).toPlainDate();
      const packDate = { kind: 'BEST_BEFORE', date: today.add({ days: 5 }).toString() };
      const productId = ids.next<'Product'>();
      const body = {
        type: 'FLASH_SALE',
        name: 'Last loaves',
        funding: 'SELLER',
        productIds: [productId],
        startsAt: clock.now().subtract({ hours: 1 }).toString(),
        endsAt: clock.now().add({ hours: 72 }).toString(),
        reward: { kind: 'PERCENT', bps: 2000 },
        flash: { unitLimit: 5, timeZone, packDate },
      };
      const made = await new CreateOwnPromotion(gate, on).execute(seller, body);
      expect(made).toMatchObject({ ok: true, value: { flash: { packDate } } });
      if (!made.ok) return;
      const promotionId = made.value.id;
      const edited = await new EditOwnPromotion(gate, on).execute(seller, {
        ...body,
        promotionId,
        name: 'Last buns',
      });
      expect(edited).toMatchObject({ ok: true, value: { name: 'Last buns', flash: { packDate } } });
      expect(
        await rows(
          `SELECT pack_date::text AS day, pack_date_kind AS kind FROM promotions.promotions WHERE id = $1`,
          [promotionId],
        ),
      ).toEqual([{ day: packDate.date, kind: 'BEST_BEFORE' }]);
      const unit = {
        offerId: ids.next<'Offer'>(),
        variantId: ids.next<'Variant'>(),
        sellerId,
        productId,
        price: money(10000n, currency),
      };
      const anonymous = testCallContext(market, 'anonymous', 'promo-db-anon-001');
      flashSales.sold = new Map([[promotionId, 0]]);
      const sale = await new ListSalePrices(gate, on).execute(anonymous, { units: [unit] });
      expect(sale.ok && sale.value.get(saleUnitKeyOf(unit))?.packDate).toEqual(packDate);
    });

    it('finds a promotion by its code whatever its status, in its own Market only', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const text = `FIND-${run}`;
      const made = await make(CreatePromotion).execute(
        admin,
        platformCart({ type: 'CART_CODE', code: text, name: 'Find me' }),
      );
      if (!made.ok) throw new Error('create failed');
      await make(PausePromotion).execute(admin, { promotionId: made.value.id });
      const repository = new PrismaPromotionRepository(db.service);
      const find = (codeText: string, where = market) =>
        db.unitOfWork.run(where, async () => ok(await repository.findByCode(where, codeText)), {
          readOnly: true,
        });

      expect(await find(text)).toMatchObject({
        ok: true,
        value: { id: made.value.id, status: 'PAUSED', code: text },
      });
      expect(await find(`${text}X`)).toEqual(ok(null));
      const other = marketOf(TEST_MARKETS.find((m) => m !== code)!);
      expect(await find(text, other)).toEqual(ok(null));
    });

    it('lets only one of two parallel creates take a code', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const body = platformCart({ type: 'CART_CODE', code: `RACE-${run}`, name: 'Race' });
      const results = await Promise.all([
        make(CreatePromotion).execute(admin, body),
        make(CreatePromotion).execute(admin, body),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok).map((r) => (r.ok ? '' : r.error.code))).toEqual([
        'promotions.code-taken',
      ]);
    });

    it('queues a promotion of a new seller, approves it once and records the opt-in of a campaign', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const newcomer = ids.next<'Seller'>();
      activity.since.set(newcomer, clock.now().subtract({ hours: 24 }));
      const newSeller = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: newcomer,
        }),
        'promo-db-seller-2',
      );
      const pending = await make(CreateOwnPromotion).execute(newSeller, {
        type: 'SELLER_SALE',
        name: 'Newcomer sale',
        funding: 'SELLER',
        startsAt: clock.now().subtract({ hours: 24 }).toString(),
        reward: { kind: 'PERCENT', bps: 1000 },
        productIds: [ids.next<'Product'>()],
      });
      expect(pending.ok && pending.value.status).toBe('PENDING_APPROVAL');
      if (!pending.ok) return;

      const queue = await make(ListPromotionReviews).execute(admin, {});
      expect(queue.ok).toBe(true);
      if (!queue.ok) return;
      const entry = queue.value.find((item) => item.promotion.id === pending.value.id);
      expect(entry?.review.reason).toBe('NEW_SELLER');
      const version = entry!.promotion.updatedAt.toString();
      const decided = await make(DecidePromotionReview).execute(admin, {
        reviewId: entry!.review.id,
        decision: 'APPROVE',
        promotionVersion: version,
      });
      expect(decided.ok).toBe(true);
      expect(
        await make(DecidePromotionReview).execute(admin, {
          reviewId: entry!.review.id,
          decision: 'APPROVE',
          promotionVersion: version,
        }),
      ).toEqual({ ok: false, error: { code: 'promotions.invalid-state' } });
      const stored = await rows(`SELECT status FROM promotions.promotions WHERE id = $1`, [
        pending.value.id,
      ]);
      expect(stored[0]?.status).toBe('ACTIVE');

      const campaign = await make(CreatePromotion).execute(
        admin,
        platformCart({
          type: 'CO_FUNDED_CAMPAIGN',
          funding: 'CO_FUNDED',
          platformSplitBps: 5000,
          name: 'Campaign',
          // Leaving is only possible before the start.
          startsAt: clock.now().add({ hours: 48 }).toString(),
        }),
      );
      expect(campaign.ok).toBe(true);
      if (!campaign.ok) return;
      const opted = await make(SetCoFundingOptIn).execute(seller, {
        promotionId: campaign.value.id,
        optIn: true,
        expectedUpdatedAt: campaign.value.updatedAt.toString(),
      });
      expect(opted.ok && opted.value.optedIn).toBe(true);
      const live = await rows(
        `SELECT withdrawn_at FROM promotions.co_funding_opt_ins WHERE promotion_id = $1 AND seller_id = $2`,
        [campaign.value.id, sellerId],
      );
      expect(live).toHaveLength(1);
      expect(live[0]?.withdrawn_at).toBeNull();
      await make(SetCoFundingOptIn).execute(seller, {
        promotionId: campaign.value.id,
        optIn: false,
      });
      const withdrawn = await rows(
        `SELECT withdrawn_at FROM promotions.co_funding_opt_ins WHERE promotion_id = $1 AND seller_id = $2`,
        [campaign.value.id, sellerId],
      );
      expect(withdrawn[0]?.withdrawn_at).not.toBeNull();
      const listed = await make(ListSellerCampaigns).execute(seller, {});
      if (!listed.ok) throw new Error('list failed');
      const own = listed.value.find((view) => view.id === campaign.value.id);
      expect(own?.optedIn).toBe(false);
      expect(own?.leftAt?.epochMilliseconds).toBe((withdrawn[0]?.withdrawn_at as Date).getTime());
      // Joining names the terms the seller read; the stored version is the one that was read.
      const joined = await make(SetCoFundingOptIn).execute(seller, {
        promotionId: campaign.value.id,
        optIn: true,
        expectedUpdatedAt: own?.updatedAt.toString(),
      });
      expect(joined.ok).toBe(true);
    });

    /** The free-delivery settings at the version stored now, with every zone and seller known. */
    const freeDelivery = async (input: Record<string, unknown>) => {
      const row = await rows(
        `SELECT version FROM promotions.free_shipping_modes WHERE market_id = $1`,
        [mk],
      );
      const zones = (input.zones ?? []) as { zoneCode: string }[];
      return new SetFreeDeliverySettings(gate, {
        ...deps,
        freeDeliveryTargets: {
          areasOf: () =>
            Promise.resolve(
              zones.map(({ zoneCode }) => ({
                code: zoneCode,
                names: {},
                region: null,
                deliveryEnabled: true,
              })),
            ),
          areaDirectory: () => Promise.reject(new Error('not read here')),
          approvedStoreNames: () => Promise.resolve(new Map()),
          storeNames: () => Promise.resolve(new Map()),
          unknownSellers: () => Promise.resolve([]),
        },
      }).execute(admin, {
        expectedVersion: row[0]?.version ?? 0,
        ...input,
      });
    };

    it('stores a zone amount and the switch, and removes the amount again', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const zoneCode = `t-${run}`.toLowerCase();
      const stored = () =>
        rows(
          `SELECT threshold_minor FROM promotions.free_shipping_thresholds WHERE zone_code = $1`,
          [zoneCode],
        );
      stepUp.fresh = true;
      const on = await freeDelivery({
        enabled: true,
        defaultMinor: '9900',
        zones: [{ zoneCode, thresholdMinor: '12345' }],
      });
      expect(on.ok && on.value.enabled && on.value.defaultMinor).toBe(9900n);
      expect((await stored())[0]?.threshold_minor).toBe('12345');
      stepUp.fresh = true;
      const off = await freeDelivery({
        enabled: false,
        zones: [{ zoneCode, thresholdMinor: null }],
      });
      expect(off.ok && off.value.version).toBe((on.ok ? on.value.version : 0) + 1);
      expect(await stored()).toHaveLength(0);
    });

    it('changes 1000 areas at once with the real audit writer, well inside the unit', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const codes = Array.from({ length: MAX_BULK_AMOUNTS }, (_, n) => `bulk-${run}-${n}`);
      const areas = codes.map((zone) => ({
        code: zone,
        names: {},
        region: null,
        deliveryEnabled: true,
      }));
      const catalogue = new AuditActionCatalogue();
      catalogue.register('promotions', PROMOTIONS_AUDIT_ACTIONS);
      catalogue.seal();
      const audit = PersistenceModule.auditWriterFor('promotions').useFactory(
        catalogue,
        ids,
        clock,
        NO_PERMISSION_KEYS,
      ) as AuditWriter;
      const change = async (input: Record<string, unknown>) => {
        const row = await rows(
          `SELECT version FROM promotions.free_shipping_modes WHERE market_id = $1`,
          [mk],
        );
        const useCase = new ChangeOwnAmounts(gate, {
          ...deps,
          audit,
          sheetWriter: new ExceljsSheetWriter(),
          freeDeliveryTargets: {
            areasOf: () => Promise.resolve(areas),
            areaDirectory: () => Promise.resolve({ areas, areaOfPostcode: () => null }),
            approvedStoreNames: () => Promise.resolve(new Map()),
            storeNames: () => Promise.resolve(new Map()),
            unknownSellers: () => Promise.resolve([]),
          },
        });
        const asked = {
          kind: 'areas' as const,
          expectedVersion: Number(row[0]?.version ?? 0),
          matching: { view: 'all', q: `bulk-${run}` },
          ...input,
        };
        const seen = await useCase.execute(admin, { ...asked, dryRun: true });
        return useCase.execute(admin, {
          ...asked,
          expectedRows: seen.ok ? seen.value.rowsKey : undefined,
        });
      };
      const stored = async () =>
        rows(
          `SELECT count(*)::int AS n, min(threshold_minor)::int AS low, max(threshold_minor)::int AS high
               FROM promotions.free_shipping_thresholds WHERE market_id = $1 AND zone_code LIKE $2`,
          [mk, `bulk-${run}-%`],
        );
      const started = performance.now();
      expect(await change({ action: 'set', thresholdMinor: '99999998' })).toMatchObject({
        ok: true,
        value: { matched: MAX_BULK_AMOUNTS, changed: MAX_BULK_AMOUNTS },
      });
      // The unit may take 25 s; more than half of that here means it needs batch writes.
      expect(performance.now() - started).toBeLessThan(12_500);
      expect(await stored()).toEqual([{ n: MAX_BULK_AMOUNTS, low: 99999998, high: 99999998 }]);
      // Rows that are there already are updated in place, and one batch id names the change.
      expect((await change({ action: 'set', thresholdMinor: '99999999' })).ok).toBe(true);
      expect(await stored()).toEqual([{ n: MAX_BULK_AMOUNTS, low: 99999999, high: 99999999 }]);
      stepUp.fresh = true;
      expect((await change({ action: 'default' })).ok).toBe(true);
      expect(await stored()).toEqual([{ n: 0, low: null, high: null }]);
    }, 60_000);

    it('lets one of two changes of the same version through', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const results = await Promise.all([
        freeDelivery({ sellerDefaultMinor: '88888881' }),
        freeDelivery({ sellerDefaultMinor: '88888882' }),
      ]);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.find((result) => !result.ok)).toMatchObject({
        error: {
          code: expect.stringMatching(
            /^promotions\.(free-delivery-changed|invalid-state)$/,
          ) as string,
        },
      });
    });

    it('keeps the free-delivery mode and the per-seller thresholds to their rules', async () => {
      const fake = `Q${code}${run}`
        .slice(0, 8)
        .toUpperCase()
        .replace(/[^A-Z0-9_]/g, '_');
      const mode = (market: string, value: string, amount: number) =>
        state(
          owner.query(
            `INSERT INTO promotions.free_shipping_modes (market_id, tenant_id, mode, seller_default_minor, updated_at, updated_by_account_id)
             VALUES ($1, 'default', $2, $3, now(), $4)`,
            [market, value, amount, ids.next()],
          ),
        );
      expect(await mode(fake, 'BOTH', 5000)).toBe(CHECK);
      expect(await mode(fake, 'PER_SELLER', 0)).toBe(CHECK);
      expect(await mode(fake, 'PER_SELLER', 5000)).toBe('allowed');
      expect(await mode(fake, 'WHOLE_CART', 5000)).toBe(UNIQUE);
      // On only with a stored amount, and never an amount below 1 or a negative version.
      const put = (set: string) =>
        state(
          owner.query(`UPDATE promotions.free_shipping_modes SET ${set} WHERE market_id = $1`, [
            fake,
          ]),
        );
      expect(await put('enabled = true')).toBe(CHECK);
      expect(await put('default_threshold_minor = 0')).toBe(CHECK);
      expect(await put('version = -1')).toBe(CHECK);
      expect(await put('enabled = true, default_threshold_minor = 1')).toBe('allowed');
      // The mode is a setting: changed, never deleted or truncated, whoever asks.
      expect(
        await state(
          owner.query(`DELETE FROM promotions.free_shipping_modes WHERE market_id = $1`, [fake]),
        ),
      ).toBe(RESTRICT);
      const seller = (sellerId: string, amount: number) =>
        state(
          sql.query(
            `INSERT INTO promotions.seller_free_shipping_thresholds (id, market_id, tenant_id, seller_id, threshold_minor, updated_at, updated_by_account_id)
             VALUES ($1, $2, 'default', $3, $4, now(), $5)`,
            [ids.next(), mk, sellerId, amount, ids.next()],
          ),
        );
      const sellerId = ids.next();
      expect(await seller(sellerId, 0)).toBe(CHECK);
      expect(await seller(sellerId, 4000)).toBe('allowed');
      expect(await seller(sellerId, 4500)).toBe(UNIQUE);
      // A seller may return to the default, so its row may go.
      expect(
        await state(
          sql.query(`DELETE FROM promotions.seller_free_shipping_thresholds WHERE seller_id = $1`, [
            sellerId,
          ]),
        ),
      ).toBe('allowed');
    });

    it("stores, reads and removes a seller's own free-delivery threshold", async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const repository = new PrismaFreeShippingModeRepository(db.service);
      const sellerId = ids.next<'Seller'>();
      const other = ids.next<'Seller'>();
      // Far above any default: no two-step code is needed.
      expect((await freeDelivery({ sellers: [{ sellerId, thresholdMinor: '99999999' }] })).ok).toBe(
        true,
      );
      const read = await db.unitOfWork.run(market, async () =>
        ok(await repository.sellersOf(market, [sellerId, other])),
      );
      expect(read.ok && [...read.value]).toEqual([[sellerId, 99999999n]]);
      // Clearing a number above the default lowers what the seller needs: a fresh code.
      stepUp.fresh = true;
      expect((await freeDelivery({ sellers: [{ sellerId, thresholdMinor: null }] })).ok).toBe(true);
      expect(
        await rows(
          `SELECT 1 FROM promotions.seller_free_shipping_thresholds WHERE seller_id = $1`,
          [sellerId],
        ),
      ).toHaveLength(0);
    });

    it('moves the one open review of a promotion to the new reason when the seller edits again', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const body = (extra: Record<string, unknown> = {}) => ({
        type: 'SELLER_SALE',
        name: 'Reviewed sale',
        funding: 'SELLER',
        startsAt: clock.now().subtract({ hours: 24 }).toString(),
        reward: { kind: 'PERCENT', bps: 1000 },
        productIds: [ids.next<'Product'>()],
        ...extra,
      });
      const created = await make(CreateOwnPromotion).execute(seller, body());
      if (!created.ok) throw new Error('create failed');
      const open = () =>
        rows(
          `SELECT id, reason, opened_at, decided_at FROM promotions.promotion_reviews
            WHERE promotion_id = $1 AND status = 'OPEN'`,
          [created.value.id],
        );
      const [first] = await open();
      expect(first?.reason).toBe('POST_REVIEW');

      clock.advance(Temporal.Duration.from({ hours: 2 }));
      const edited = await make(EditOwnPromotion).execute(seller, {
        ...body({
          reward: { kind: 'PERCENT', bps: rules.priorApprovalDiscountBps + 100 },
          productIds: [...created.value.productIds],
        }),
        promotionId: created.value.id,
      });
      expect(edited.ok && edited.value.status).toBe('PENDING_APPROVAL');
      const after = await open();
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ id: first?.id, reason: 'HIGH_DISCOUNT', decided_at: null });
      expect((after[0]?.opened_at as Date).getTime()).toBe(clock.now().epochMilliseconds);

      // The admin decides on the version they read; the edit above made an older one stale.
      const stale = await make(DecidePromotionReview).execute(admin, {
        reviewId: first?.id,
        decision: 'APPROVE',
        promotionVersion: created.value.updatedAt.toString(),
      });
      expect(stale).toEqual({ ok: false, error: { code: 'promotions.invalid-state' } });
      const current = await make(DecidePromotionReview).execute(admin, {
        reviewId: first?.id,
        decision: 'APPROVE',
        promotionVersion: edited.ok ? edited.value.updatedAt.toString() : '',
      });
      expect(current.ok).toBe(true);
    });

    it('searches, sorts and counts the review queue, and keeps why an entry was rejected', async () => {
      const reviews = new PrismaReviewQueueRepository(db.service);
      const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
        const result = await db.unitOfWork.run(market, async () => ok(await work()));
        if (!result.ok) throw new Error('unit failed');
        return result.value;
      };
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const mark = `Queue ${run}`;
      const made: OwnPromotionView[] = [];
      for (const [name, starts, bps] of [
        ['A', 24, 1000],
        ['B', 72, rules.priorApprovalDiscountBps + 100],
        ['C', 48, 1000],
      ] as const) {
        const created = await make(CreateOwnPromotion).execute(seller, {
          type: 'SELLER_SALE',
          name: `${mark} ${name}`,
          funding: 'SELLER',
          startsAt: clock.now().add({ hours: starts }).toString(),
          reward: { kind: 'PERCENT', bps },
          productIds: [ids.next<'Product'>()],
        });
        if (!created.ok) throw new Error(`create failed: ${JSON.stringify(created.error)}`);
        made.push(created.value);
        clock.advance(Temporal.Duration.from({ hours: 1 }));
      }
      const [a, b, c] = made.map((one) => one.id);
      const base: ReviewSearch = {
        text: mark.toLowerCase(),
        status: null,
        reasons: [],
        types: [],
        sellerId,
        onlyIds: null,
        sort: 'OPENED',
        descending: false,
        offset: 0,
        limit: 10,
      };
      const found = async (extra: Partial<ReviewSearch> = {}) => {
        const page = await inUnit(() => reviews.search(market, { ...base, ...extra }));
        return page.entries.map((entry) => entry.promotionId);
      };
      expect(await found()).toEqual([a, b, c]);
      expect(await found({ descending: true })).toEqual([c, b, a]);
      expect(await found({ sort: 'STARTS' })).toEqual([a, c, b]);
      expect(await found({ reasons: ['HIGH_DISCOUNT'] })).toEqual([b]);
      expect(await found({ types: ['CART_CODE'] })).toEqual([]);
      expect(await found({ types: ['SELLER_SALE'], offset: 1, limit: 1 })).toEqual([b]);
      expect(await found({ sellerId: ids.next<'Seller'>() })).toEqual([]);

      const open = await inUnit(() => reviews.openOf(market, [a!, b!, c!]));
      expect([...open.keys()].sort()).toEqual([a, b, c].sort());
      const decided = await make(DecidePromotionReview).execute(admin, {
        reviewId: open.get(b!),
        decision: 'REJECT',
        promotionVersion: made[1]!.updatedAt.toString(),
        rejectionReason: 'OTHER',
        rejectionNote: 'Half price is too much for rice.',
      });
      expect(decided.ok).toBe(true);
      const rejection = { reason: 'OTHER', note: 'Half price is too much for rice.' };
      expect(await inUnit(() => reviews.rejectionsOf(market, [a!, b!]))).toEqual(
        new Map([[b, rejection]]),
      );
      // Undecided entries come last, whichever way decisions are sorted.
      expect((await found({ sort: 'DECIDED', descending: true }))[0]).toBe(b);
      expect((await found({ sort: 'DECIDED' }))[0]).toBe(b);
      expect(await found({ status: 'OPEN' })).toEqual([a, c]);
      expect(
        await inUnit(() => reviews.countByStatus(market, { ...base, status: 'OPEN' })),
      ).toEqual(
        new Map([
          ['OPEN', 2],
          ['REJECTED', 1],
        ]),
      );
      expect(await inUnit(() => reviews.sellers(market, 200))).toContain(sellerId);
    });

    it('withdraws the opt-ins of a campaign whose terms an admin changed', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const campaign = (extra: Record<string, unknown> = {}) =>
        platformCart({
          type: 'CO_FUNDED_CAMPAIGN',
          funding: 'CO_FUNDED',
          platformSplitBps: 5000,
          name: 'Terms',
          ...extra,
        });
      const created = await make(CreatePromotion).execute(admin, campaign());
      if (!created.ok) throw new Error('create failed');
      await make(SetCoFundingOptIn).execute(seller, {
        promotionId: created.value.id,
        optIn: true,
        expectedUpdatedAt: created.value.updatedAt.toString(),
      });
      const live = () =>
        rows(
          `SELECT 1 FROM promotions.co_funding_opt_ins WHERE promotion_id = $1 AND withdrawn_at IS NULL`,
          [created.value.id],
        );
      expect(await live()).toHaveLength(1);
      await make(EditPromotion).execute(admin, {
        ...campaign({ name: 'Renamed' }),
        promotionId: created.value.id,
      });
      expect(await live()).toHaveLength(1);
      const changed = await make(EditPromotion).execute(admin, {
        ...campaign({ reward: { kind: 'PERCENT', bps: 700 } }),
        promotionId: created.value.id,
      });
      expect(changed.ok).toBe(true);
      expect(await live()).toHaveLength(0);
    });

    it('reads only the promotions a cart can reach, and counts what counts against a seller', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const other = ids.next<'Seller'>();
      activity.since.set(other, clock.now().subtract({ hours: 24 * 400 }));
      const otherSeller = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: other,
        }),
        'promo-db-seller-3',
      );
      const sale = (productId: Id<'Product'>) => ({
        type: 'SELLER_SALE',
        name: 'Scoped',
        funding: 'SELLER',
        startsAt: clock.now().subtract({ hours: 24 }).toString(),
        reward: { kind: 'PERCENT', bps: 1000 },
        productIds: [productId],
      });
      const wanted = ids.next<'Product'>();
      const mine = await make(CreateOwnPromotion).execute(seller, sale(wanted));
      const elsewhere = await make(CreateOwnPromotion).execute(seller, sale(ids.next<'Product'>()));
      const theirs = await make(CreateOwnPromotion).execute(otherSeller, sale(wanted));
      const platform = await make(CreatePromotion).execute(admin, platformCart());
      if (!mine.ok || !elsewhere.ok || !theirs.ok || !platform.ok) throw new Error('setup failed');

      const inUnit = <T>(read: () => Promise<T>) =>
        deps.unitOfWork.run(market, async () => ({ ok: true as const, value: await read() }), {
          readOnly: true,
        });
      const read = await inUnit(() =>
        deps.promotions.listLive(market, clock.now(), {
          sellerIds: [sellerId],
          productIds: [wanted],
        }),
      );
      const live = read.ok ? read.value : [];
      const seen = live.map((r) => r.id);
      expect(seen).toContain(mine.value.id);
      expect(seen).toContain(platform.value.id);
      expect(seen).not.toContain(elsewhere.value.id);
      expect(seen).not.toContain(theirs.value.id);

      const count = async () => {
        const counted = await inUnit(() =>
          deps.promotions.countCounting(market, other, clock.now()),
        );
        return counted.ok ? counted.value : -1;
      };
      expect(await count()).toBe(1);
      await make(PauseOwnPromotion).execute(otherSeller, { promotionId: theirs.value.id });
      expect(await count()).toBe(0);
    });

    it('lists the open co-funded campaigns a seller may join, aimed ones only for their sellers', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const other = ids.next<'Seller'>();
      const campaign = (extra: Record<string, unknown>) =>
        make(CreatePromotion).execute(
          admin,
          platformCart({
            type: 'CO_FUNDED_CAMPAIGN',
            funding: 'CO_FUNDED',
            platformSplitBps: 5000,
            ...extra,
          }),
        );
      const everyone = await campaign({ name: 'Everyone' });
      const mineOnly = await campaign({ name: 'Mine', sellerIds: [sellerId] });
      const theirs = await campaign({ name: 'Theirs', sellerIds: [other] });
      const ended = await campaign({
        name: 'Ended',
        endsAt: clock.now().subtract({ hours: 1 }).toString(),
      });
      const later = await campaign({
        name: 'Later',
        startsAt: clock.now().add({ hours: 48 }).toString(),
      });
      const plain = await make(CreatePromotion).execute(admin, platformCart({ name: 'Cart' }));
      const paused = await campaign({ name: 'Paused' });
      const endsNow = await campaign({
        name: 'Ends now',
        startsAt: clock.now().subtract({ hours: 2 }).toString(),
        endsAt: clock.now().toString(),
      });
      if (
        !everyone.ok ||
        !mineOnly.ok ||
        !theirs.ok ||
        !ended.ok ||
        !later.ok ||
        !plain.ok ||
        !paused.ok ||
        !endsNow.ok
      ) {
        throw new Error('setup failed');
      }
      await make(PausePromotion).execute(admin, { promotionId: paused.value.id });
      const read = await deps.unitOfWork.run(
        market,
        async () => ({
          ok: true as const,
          value: await deps.promotions.listOpenCampaigns(market, clock.now(), sellerId),
        }),
        { readOnly: true },
      );
      const seen = read.ok ? read.value.map((r) => r.id) : [];
      expect(seen).toContain(everyone.value.id);
      expect(seen).toContain(mineOnly.value.id);
      expect(seen).toContain(later.value.id);
      expect(seen).not.toContain(theirs.value.id);
      expect(seen).not.toContain(ended.value.id);
      expect(seen).not.toContain(plain.value.id);
      expect(seen).not.toContain(paused.value.id);
      expect(seen).not.toContain(endsNow.value.id);
      // Soonest start first: the one that starts later is last.
      expect(seen[seen.length - 1]).toBe(later.value.id);
    });

    it('searches the admin list on the stored promotions: display statuses, counts, filters, order and paging', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const tag = `PB1 ${run}`;
      const name = (label: string) => `${tag} ${label}`;
      const made = async (label: string, extra: Record<string, unknown> = {}) => {
        const created = await make(CreatePromotion).execute(
          admin,
          platformCart({ name: name(label), ...extra }),
        );
        if (!created.ok) throw new Error(`setup ${label}: ${JSON.stringify(created.error)}`);
        return created.value.id;
      };
      await made('live');
      const spent = await made('spent', { budgetMinor: '5000' });
      const scheduled = await made('scheduled');
      const ended = await made('ended');
      const paused = await made('paused', {
        type: 'FREE_SHIPPING',
        budgetMinor: '90000',
        minSpendMinor: '5000',
      });
      await make(PausePromotion).execute(admin, { promotionId: paused });
      const sale = await make(CreateOwnPromotion).execute(seller, {
        type: 'SELLER_SALE',
        name: name('sale'),
        funding: 'SELLER',
        startsAt: clock.now().subtract({ hours: 24 }).toString(),
        reward: { kind: 'PERCENT', bps: 1000 },
        productIds: [ids.next<'Product'>()],
      });
      if (!sale.ok) throw new Error('setup sale');

      // The counters and the dates are written the way the other packages write them.
      await owner.query(
        `INSERT INTO promotions.promotion_usage (market_id, tenant_id, promotion_id, uses_count, spent_minor, seller_share_minor, platform_share_minor, updated_at)
         VALUES ($1, 'default', $2, 3, 5000, 0, 5000, now())
         ON CONFLICT (market_id, promotion_id) DO UPDATE SET uses_count = 3, spent_minor = 5000, platform_share_minor = 5000`,
        [mk, spent],
      );
      await owner.query(
        `UPDATE promotions.promotions SET starts_at = $3 WHERE market_id = $1 AND id = $2`,
        [mk, scheduled, clock.now().add({ hours: 72 }).toString()],
      );
      await owner.query(
        `UPDATE promotions.promotions SET starts_at = $3, ends_at = $4 WHERE market_id = $1 AND id = $2`,
        [
          mk,
          ended,
          clock.now().subtract({ hours: 72 }).toString(),
          clock.now().subtract({ hours: 24 }).toString(),
        ],
      );

      const list = async (query: Record<string, unknown>) => {
        const result = await make(ListPromotionsFull).execute(admin, {
          text: tag,
          limit: 100,
          ...query,
        });
        if (!result.ok) throw new Error(`list: ${JSON.stringify(result.error)}`);
        return result.value;
      };
      const every = await list({});
      expect(every.total).toBe(6);
      expect(
        Object.fromEntries(every.items.map((p) => [p.name.slice(tag.length + 1), p.displayStatus])),
      ).toEqual({
        live: 'ACTIVE',
        spent: 'BUDGET_USED_UP',
        scheduled: 'SCHEDULED',
        ended: 'ENDED',
        paused: 'PAUSED',
        sale: 'ACTIVE',
      });
      expect(every.counts).toMatchObject({
        ALL: 6,
        ACTIVE: 2,
        BUDGET_USED_UP: 1,
        SCHEDULED: 1,
        ENDED: 1,
        PAUSED: 1,
        PENDING_APPROVAL: 0,
        REJECTED: 0,
      });
      const named = async (query: Record<string, unknown>) =>
        (await list(query)).items.map((p) => p.name.slice(tag.length + 1)).sort();
      expect(await named({ view: 'ACTIVE' })).toEqual(['live', 'sale']);
      expect(await named({ status: 'BUDGET_USED_UP' })).toEqual(['spent']);
      expect(await named({ view: 'SCHEDULED' })).toEqual(['scheduled']);
      expect(await named({ view: 'ENDED' })).toEqual(['ended']);
      expect(await named({ view: 'PAUSED' })).toEqual(['paused']);
      expect(await named({ type: 'FREE_SHIPPING' })).toEqual(['paused']);
      expect(await named({ owner: 'SELLER' })).toEqual(['sale']);
      expect(await named({ owner: 'PLATFORM', view: 'ACTIVE' })).toEqual(['live']);
      expect(await named({ funding: 'SELLER' })).toEqual(['sale']);
      expect(await named({ text: `${tag} SCH` })).toEqual(['scheduled']);
      // Counts follow the filters but not the tab.
      expect((await list({ owner: 'SELLER', view: 'PAUSED' })).counts).toMatchObject({
        ALL: 1,
        ACTIVE: 1,
        PAUSED: 0,
      });

      // Order and paging: the total is the same on every page, and no row repeats or is skipped.
      const byName = (await list({ sort: 'NAME' })).items.map((p) => p.name);
      expect(byName).toEqual([...byName].sort());
      const pages = [
        await list({ sort: 'NAME', limit: 4, page: 1 }),
        await list({ sort: 'NAME', limit: 4, page: 2 }),
      ];
      expect(pages.map((p) => p.total)).toEqual([6, 6]);
      expect(pages.flatMap((p) => p.items.map((i) => i.name))).toEqual(byName);
      const byUses = (await list({ sort: 'USES' })).items.map((p) => p.name.slice(tag.length + 1));
      expect(byUses[0]).toBe('spent');
      const ends = (await list({ sort: 'ENDS', order: 'asc' })).items;
      expect(ends.at(-1)?.endsAt).toBeNull();

      // The tab for the open review queue is the id set the queue names.
      const inUnit = <T>(read: () => Promise<T>) =>
        deps.unitOfWork.run(market, async () => ({ ok: true as const, value: await read() }), {
          readOnly: true,
        });
      const review = await inUnit(() =>
        deps.promotions.search(
          market,
          {
            text: tag,
            types: [],
            owner: null,
            funding: null,
            hideBudget: false,
            criterion: 'NEEDS_REVIEW',
            reviewPromotionIds: [spent],
            sort: 'CREATED',
            descending: true,
            offset: 0,
            limit: 10,
          },
          clock.now(),
        ),
      );
      expect(review.ok && review.value.records.map((r) => r.id)).toEqual([spent]);
      // The Viewer's list hides the budget state: a spent promotion stays in the live tab.
      const hidden = await inUnit(() =>
        deps.promotions.search(
          market,
          {
            text: tag,
            types: [],
            owner: null,
            funding: null,
            hideBudget: true,
            criterion: 'ACTIVE',
            reviewPromotionIds: [],
            sort: 'CREATED',
            descending: true,
            offset: 0,
            limit: 10,
          },
          clock.now(),
        ),
      );
      expect(hidden.ok && hidden.value.records.map((r) => r.id)).toContain(spent);
      // The super list's parts: the Status filter beside the tab, chosen ids and running budgets.
      const listed = await inUnit(async () => {
        const base = {
          text: tag,
          types: [],
          owner: null,
          funding: null,
          hideBudget: false,
          criterion: null,
          reviewPromotionIds: [],
          sort: 'CREATED' as const,
          descending: true,
          offset: 0,
          limit: 10,
        };
        const found = async (search: object) =>
          (await deps.promotions.search(market, { ...base, ...search }, clock.now())).records.map(
            (r) => r.id,
          );
        return {
          both: await found({ criterion: 'PAUSED', shown: 'BUDGET_USED_UP' }),
          shown: await found({ shown: 'BUDGET_USED_UP' }),
          chosen: await found({ onlyIds: [ended, paused], shown: 'PAUSED' }),
          none: await found({ onlyIds: [] }),
          counts: await deps.promotions.countByCriterion(
            market,
            { ...base, shown: 'PAUSED' },
            clock.now(),
          ),
          budgets: await deps.promotions.runningBudgets(market, clock.now()),
          // A seller's own list: its promotions only, in the search, the counts and the warning.
          own: await found({ ownerSellerId: sellerId }),
          others: await found({ ownerSellerId: ids.next<'Seller'>() }),
          ownChosen: await found({ ownerSellerId: sellerId, onlyIds: [spent] }),
          ownCounts: await deps.promotions.countByCriterion(
            market,
            { ...base, ownerSellerId: sellerId },
            clock.now(),
          ),
          ownBudgets: await deps.promotions.runningBudgets(
            market,
            clock.now(),
            ids.next<'Seller'>(),
          ),
        };
      });
      if (!listed.ok) throw new Error('super list reads');
      expect(listed.value).toMatchObject({ both: [], shown: [spent], chosen: [paused], none: [] });
      expect(listed.value).toMatchObject({ others: [], ownChosen: [], ownBudgets: [] });
      expect(listed.value.own).toHaveLength(1);
      expect(listed.value.ownCounts.get('ALL')).toBe(1);
      expect(listed.value.ownCounts.get('PAUSED')).toBe(0);
      expect(listed.value.counts.get('ALL')).toBe(1);
      expect(listed.value.counts.get('ACTIVE')).toBe(0);
      const budgets = new Map(listed.value.budgets.map((one) => [one.id, one]));
      expect(budgets.get(spent)).toMatchObject({ budgetMinor: 5000n, spentMinor: 5000n });
      for (const gone of [scheduled, ended, paused]) expect(budgets.has(gone)).toBe(false);
      const open = await make(CountPromotionReviews).execute(admin, {});
      expect(open.ok && open.value.open).toBeGreaterThanOrEqual(0);
    });

    it('lists the opt-ins of a campaign with the withdrawn ones', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const campaign = await make(CreatePromotion).execute(
        admin,
        platformCart({
          type: 'CO_FUNDED_CAMPAIGN',
          funding: 'CO_FUNDED',
          platformSplitBps: 4000,
          startsAt: clock.now().add({ hours: 48 }).toString(),
          name: `PB1 members ${run}`,
        }),
      );
      if (!campaign.ok) throw new Error(`setup: ${JSON.stringify(campaign.error)}`);
      await make(SetCoFundingOptIn).execute(seller, {
        promotionId: campaign.value.id,
        optIn: true,
        expectedUpdatedAt: campaign.value.updatedAt.toString(),
      });
      const members = await make(ViewCampaignMembers).execute(admin, {
        promotionId: campaign.value.id,
      });
      expect(members.ok && members.value.members.map((m) => m.sellerId)).toEqual([sellerId]);
      expect(members.ok && members.value.platformSplitBps).toBe(4000);
      await make(SetCoFundingOptIn).execute(seller, {
        promotionId: campaign.value.id,
        optIn: false,
      });
      const after = await make(ViewCampaignMembers).execute(admin, {
        promotionId: campaign.value.id,
      });
      expect(after.ok && after.value.liveCount).toBe(0);
      expect(after.ok && after.value.members[0]?.withdrawnAt).not.toBeNull();
    });

    it('serialises two parallel changes of one promotion on its row', async () => {
      await make(SetPromotionsStatus).execute(admin, { status: 'active' });
      const created = await make(CreatePromotion).execute(admin, platformCart());
      if (!created.ok) throw new Error('create failed');
      const results = await Promise.all([
        make(SetPromotionBudget).execute(admin, {
          promotionId: created.value.id,
          budgetMinor: '5000',
        }),
        make(SetPromotionBudget).execute(admin, {
          promotionId: created.value.id,
          budgetMinor: '6000',
        }),
      ]);
      expect(results.map((r) => r.ok)).toEqual([true, true]);
      const stored = await rows(`SELECT budget_minor FROM promotions.promotions WHERE id = $1`, [
        created.value.id,
      ]);
      expect(['5000', '6000']).toContain(String(stored[0]?.budget_minor));
      const missing = await deps.unitOfWork.run(market, async () => ({
        ok: true as const,
        value: await deps.promotions.findForUpdate(market, ids.next<'Promotion'>()),
      }));
      expect(missing.ok && missing.value).toBeNull();
    });

    it('uses the Market rules of its own configuration', () => {
      expect(rules.platformBudgetStepUpMinor).toBeGreaterThan(0);
    });
  });
});
