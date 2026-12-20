import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  MarketContext,
  PendingEvent,
} from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { AdminDietReviewApprove } from '../../src/modules/catalog/application/use-cases/admin-diet-review-approve.use-case';
import { AdminDietReviewReject } from '../../src/modules/catalog/application/use-cases/admin-diet-review-reject.use-case';
import { AdminDietReviewView } from '../../src/modules/catalog/application/use-cases/admin-diet-review-view.use-case';
import { DietReviewIntake } from '../../src/modules/catalog/application/use-cases/diet-review-intake.use-case';
import { ReportDietMistake } from '../../src/modules/catalog/application/use-cases/report-diet-mistake.use-case';
import type { DietReviewSampler } from '../../src/modules/catalog/application/ports/diet-review';
import { ConfigCatalogMarketPolicy } from '../../src/modules/catalog/infrastructure/config-catalog-market-policy';
import {
  PrismaDietReportRepository,
  PrismaDietReviewRepository,
  PrismaDietReviewSourceReader,
} from '../../src/modules/catalog/infrastructure/prisma-diet-review.repository';
import { PrismaDietFactsReader } from '../../src/modules/catalog/infrastructure/prisma-diet-facts.reader';
import type { OutboxWriter } from '../../src/platform/events/outbox-writer';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// Buyer reports of a mistake in food facts on PostgreSQL, for both Market fixtures (diet and
// allergen DA2 part 4; migration 20261220090000_catalog_product_diet_reports): a report opens a row
// (also for facts that needed no review and facts an admin approved) or joins the open one, is
// idempotent per buyer and facts, counts against the daily cap, follows the display switch, hides
// the permissive facts until a decision, survives a seller's edit, and stays in its Market.

const T0 = '2026-12-19T00:00:00Z';
const HASH = `sha256:${'c'.repeat(64)}`;
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ids: IdGenerator = { next: <K extends string>() => uuid7() as Id<K> };
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigCatalogMarketPolicy(markets);
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
/** Never draws the sample, so only the rules decide. */
const neverSampled: DietReviewSampler = { bucketOf: () => 9_999 };
const noNames = { storeNames: () => Promise.resolve(new Map()) };
const approveProbe = { execute: () => Promise.resolve({ ok: true }) };

describe.each(TEST_MARKETS)(
  'catalog buyer diet reports in market %s (database integration)',
  (code) => {
    const market = marketOf(code);
    const other = marketOf(otherMarketOf(code));
    let owner: Client;
    let persistence: Persistence;
    const audit = { record: () => Promise.resolve() };
    let events: PendingEvent[] = [];
    const outbox: OutboxWriter = {
      append: (_context, appended) => {
        events.push(...appended);
        return Promise.resolve();
      },
    };

    beforeAll(async () => {
      owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await owner.connect();
      persistence = createPersistence();
    });
    afterAll(async () => {
      await owner.end();
      await persistence.close();
    });
    beforeEach(() => {
      events = [];
    });

    const baseOf = (target: MarketContext) => ({
      market_id: target.marketId,
      tenant_id: target.tenantId,
    });
    async function insert(table: string, row: Record<string, unknown>) {
      await owner.query(
        `INSERT INTO catalog.${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row)
          .map((_, i) => `$${i + 1}`)
          .join(', ')})`,
        Object.values(row),
      );
    }

    /** A published SELLER product whose revision holds `values`; answers its ids. */
    async function product(values: Record<string, unknown>, target: MarketContext = market) {
      const base = baseOf(target);
      const sellerId = uuid7();
      const productId = uuid7();
      const familyId = uuid7();
      const familyRevisionId = uuid7();
      const author = uuid7();
      await insert('products', {
        id: productId,
        ...base,
        scope: 'SELLER',
        owner_seller_id: sellerId,
        created_by_seller_id: sellerId,
        type_code: 'simple',
        variant_model: 'single',
        family_code: 'default',
        product_code: `Z${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`,
        status: 'draft',
        own_brand: false,
        last_changed_at: T0,
        version: 1,
        created_at: T0,
      });
      await insert('attribute_families', {
        id: familyId,
        ...base,
        code: `f-${randomUUID().slice(0, 10)}`,
        status: 'active',
        created_by_kind: 'seed',
        version: 1,
        created_at: T0,
      });
      await insert('attribute_family_revisions', {
        id: familyRevisionId,
        ...base,
        family_id: familyId,
        revision_no: 1,
        groups: '[]',
        author_kind: 'seed',
        created_at: T0,
      });
      const revisionId = await revision(productId, familyRevisionId, 1, values, author, target);
      await owner.query(
        `UPDATE catalog.products SET status = 'published', published_revision_id = $2, version = 2
        WHERE id = $1`,
        [productId, revisionId],
      );
      return {
        productId: productId as Id<'Product'>,
        sellerId: sellerId as Id<'Seller'>,
        familyRevisionId,
        author: author as Id<'Account'>,
        revisionId,
      };
    }

    async function revision(
      productId: string,
      familyRevisionId: string,
      revisionNo: number,
      values: Record<string, unknown>,
      author: string,
      target: MarketContext = market,
    ) {
      const revisionId = uuid7();
      await insert('product_revisions', {
        id: revisionId,
        ...baseOf(target),
        product_id: productId,
        revision_no: revisionNo,
        revision_kind: 'submission',
        type_code: 'simple',
        base_revision_id: null,
        reverted_from_revision_id: null,
        family_revision_id: familyRevisionId,
        definition_revision_ids: [],
        tax_category_code: 'standard',
        attribute_values: JSON.stringify(values),
        field_provenance: null,
        sensitive: false,
        sensitive_reasons: [],
        content_schema_version: 1,
        content_hash: HASH,
        author_kind: 'seller',
        author_account_id: author,
        acting_admin_account_id: null,
        submitted_at: T0,
      });
      await insert('product_revision_texts', {
        ...baseOf(target),
        revision_id: revisionId,
        locale: policy.locales(target).default,
        name: 'Rice crackers',
        short_description: null,
        description: null,
      });
      return revisionId;
    }
    const reviews = () => new PrismaDietReviewRepository(persistence.service);
    const reports = () => new PrismaDietReportRepository(persistence.service);
    const sources = () => new PrismaDietReviewSourceReader(persistence.service);
    // The guard checks the times against the statement's clock: the real time.
    const clock: Clock = { now: () => Temporal.Instant.fromEpochMilliseconds(Date.now()) };
    let displayOn = true;
    const report = () =>
      new ReportDietMistake(gate, {
        unitOfWork: persistence.unitOfWork,
        dietReviews: reviews(),
        dietReports: reports(),
        dietSources: sources(),
        dietSampler: neverSampled,
        foodBuyerDisplay: { shown: () => Promise.resolve(displayOn) },
        outbox,
        ids,
        clock,
      });
    const intake = () =>
      new DietReviewIntake(gate, {
        unitOfWork: persistence.unitOfWork,
        dietReviews: reviews(),
        dietSources: sources(),
        dietSampler: neverSampled,
        ids,
        clock,
      });
    const decisionDeps = () => ({
      unitOfWork: persistence.unitOfWork,
      dietReviews: reviews(),
      dietSources: sources(),
      audit,
      outbox,
      clock,
    });
    const actor = (
      population: 'customer' | 'admin',
      target: MarketContext = market,
      accountId = uuid7() as Id<'Account'>,
    ): CallContext =>
      testCallContext(
        target,
        testAuthenticatedActor(target, {
          population,
          accountId,
          sessionId: uuid7() as Id<'Session'>,
          sellerId: null,
        }),
      );
    const buyer = (target: MarketContext = market, accountId?: Id<'Account'>) =>
      actor('customer', target, accountId);
    const rows = async (productId: string) =>
      (
        await owner.query<{ status: string; reasons: string[]; version: number }>(
          `SELECT status, reasons, version FROM catalog.product_diet_reviews
          WHERE market_id = $1 AND product_id = $2 ORDER BY opened_at, id`,
          [code, productId],
        )
      ).rows;
    const openId = async (productId: string) =>
      (
        await owner.query<{ id: string }>(
          `SELECT id FROM catalog.product_diet_reviews
          WHERE market_id = $1 AND product_id = $2 AND status = 'open'`,
          [code, productId],
        )
      ).rows[0]?.id as Id<'DietReview'> | undefined;
    const reportCount = async (productId: string) =>
      Number(
        (
          await owner.query<{ n: string }>(
            `SELECT count(*) AS n FROM catalog.product_diet_reports
            WHERE market_id = $1 AND product_id = $2`,
            [code, productId],
          )
        ).rows[0]!.n,
      );
    const hashOf = async (productId: string) =>
      (
        await owner.query<{ facts_hash: string }>(
          `SELECT facts_hash FROM catalog.product_diet_reviews
          WHERE market_id = $1 AND product_id = $2 ORDER BY opened_at DESC, id DESC LIMIT 1`,
          [code, productId],
        )
      ).rows[0]!.facts_hash;
    const reviewState = async (productId: Id<'Product'>) => {
      const factsHash = await hashOf(productId);
      const read = await persistence.unitOfWork.run(
        market,
        async () => ({
          ok: true as const,
          value: await new PrismaDietFactsReader(persistence.service).reviewStates(market, [
            { productId, factsHash },
          ]),
        }),
        { readOnly: true },
      );
      if (!read.ok) throw new Error('read failed');
      const [state] = read.value;
      return { openRow: state!.openRow, latestDecision: state!.latestDecision };
    };
    const view = (id: Id<'DietReview'>) =>
      new AdminDietReviewView(gate, {
        unitOfWork: persistence.unitOfWork,
        dietReviews: reviews(),
        dietSources: sources(),
        dietReports: reports(),
        policy,
        sellerNames: noNames,
        productApproveProbe: approveProbe,
      }).execute(actor('admin'), { id });

    // Facts the rules send to no review: their permissive facts show until a buyer reports them.
    const vegetarian = { 'food-diet': ['vegetarian'], 'food-ingredients': 'Rice, salt' };
    const glutenFree = { 'food-diet': ['gluten-free'], 'food-ingredients': 'Rice, salt' };

    beforeEach(() => {
      displayOn = true;
    });

    it('opens a row for facts that needed no review, once per buyer, and counts each reason', async () => {
      const { productId } = await product(vegetarian);
      const first = uuid7() as Id<'Account'>;
      expect(
        await report().execute(buyer(market, first), { productId, reason: 'diet-label-wrong' }),
      ).toEqual({ ok: true, value: { reported: true } });
      expect(await rows(productId)).toEqual([
        { status: 'open', reasons: ['buyer-report'], version: 1 },
      ]);
      const id = (await openId(productId))!;
      // Search re-indexes the product: ids only, never the buyer or the reason.
      expect(events.map((event) => [event.type, event.payload, event.aggregateVersion])).toEqual([
        ['catalog.diet-review-reported.v1', { dietReviewId: id, productId }, 1],
      ]);
      expect(await reviewState(productId)).toEqual({ openRow: true, latestDecision: null });
      // The same buyer again (another reason too): the same answer, nothing new.
      expect(await report().execute(buyer(market, first), { productId, reason: 'other' })).toEqual({
        ok: true,
        value: { reported: true },
      });
      // Another buyer joins the open row: no event (nothing a buyer sees changes).
      expect(await report().execute(buyer(), { productId, reason: 'allergen-not-listed' })).toEqual(
        { ok: true, value: { reported: true } },
      );
      expect(events).toHaveLength(1);
      expect(await reportCount(productId)).toBe(2);
      expect(await rows(productId)).toEqual([
        { status: 'open', reasons: ['buyer-report'], version: 1 },
      ]);
      expect(await view(id)).toMatchObject({
        ok: true,
        value: {
          reasons: ['buyer-report'],
          buyerReports: {
            count: 2,
            reasons: { 'diet-label-wrong': 1, 'allergen-not-listed': 1 },
          },
        },
      });
    });

    it('joins the open row of a legal claim, and reopens facts an admin approved before', async () => {
      const { productId } = await product(glutenFree);
      await intake().execute(testCallContext(market, 'system'), { productId });
      await report().execute(buyer(), { productId, reason: 'allergen-not-listed' });
      expect(await rows(productId)).toEqual([
        { status: 'open', reasons: ['legal-claim', 'buyer-report'], version: 2 },
      ]);
      expect(events).toEqual([]);
      const id = (await openId(productId))!;
      expect(
        await new AdminDietReviewApprove(gate, decisionDeps()).execute(actor('admin'), {
          id,
          version: 2,
        }),
      ).toMatchObject({ ok: true });
      events = [];
      // An approved set of facts reported again: a new row, the permissive facts hide again.
      await report().execute(buyer(), { productId, reason: 'allergen-listed-wrongly' });
      expect(await rows(productId)).toEqual([
        { status: 'approved', reasons: ['legal-claim', 'buyer-report'], version: 3 },
        { status: 'open', reasons: ['buyer-report', 'legal-claim'], version: 1 },
      ]);
      expect(events.map((event) => event.type)).toEqual(['catalog.diet-review-reported.v1']);
      expect(await reviewState(productId)).toEqual({ openRow: true, latestDecision: 'approved' });
    });

    it('keeps the facts hidden when the admin rejects a reported row', async () => {
      const { productId } = await product(vegetarian);
      await report().execute(buyer(), { productId, reason: 'diet-label-wrong' });
      const id = (await openId(productId))!;
      expect(
        await new AdminDietReviewReject(gate, decisionDeps()).execute(actor('admin'), {
          id,
          version: 1,
          reason: 'differs-from-label',
        }),
      ).toMatchObject({ ok: true });
      expect(await reviewState(productId)).toEqual({ openRow: false, latestDecision: 'rejected' });
    });

    it("carries the report to the seller's next facts", async () => {
      const { productId, familyRevisionId, author } = await product(vegetarian);
      await report().execute(buyer(), { productId, reason: 'ingredients-wrong' });
      const next = await revision(
        productId,
        familyRevisionId,
        2,
        { ...vegetarian, 'food-ingredients': 'Rice, sea salt' },
        author,
      );
      await owner.query(`UPDATE catalog.products SET published_revision_id = $2 WHERE id = $1`, [
        productId,
        next,
      ]);
      expect(
        await intake().execute(testCallContext(market, 'system'), { productId }),
      ).toMatchObject({ ok: true, value: { code: 'diet-review.opened', superseded: true } });
      expect(await rows(productId)).toEqual([
        { status: 'superseded', reasons: ['buyer-report'], version: 2 },
        { status: 'open', reasons: ['buyer-report'], version: 1 },
      ]);
    });

    it('stops an account at 20 reports in 24 hours', async () => {
      const { productId } = await product(vegetarian);
      const accountId = uuid7() as Id<'Account'>;
      await report().execute(buyer(market, accountId), { productId, reason: 'other' });
      const reviewId = (await openId(productId))!;
      // 19 more reports of the account (other facts of the product), stored as the use case would.
      await persistence.unitOfWork.run(market, async () => {
        for (let n = 0; n < 19; n += 1) {
          await reports().insert(market, {
            id: uuid7() as Id<'DietReport'>,
            marketId: market.marketId,
            productId,
            factsHash: `sha256:${n.toString(16).padStart(64, '0')}`,
            accountId,
            reason: 'other',
            reviewId,
            reportedAt: clock.now(),
          });
        }
        return { ok: true as const, value: undefined };
      });
      const another = await product(vegetarian);
      expect(
        await report().execute(buyer(market, accountId), {
          productId: another.productId,
          reason: 'other',
        }),
      ).toEqual({ ok: false, error: { code: 'catalog.diet-report-limit' } });
      expect(await rows(another.productId)).toEqual([]);
      // Another account is not limited by it.
      expect(
        await report().execute(buyer(), { productId: another.productId, reason: 'other' }),
      ).toMatchObject({ ok: true });
    });

    it('refuses other callers, bad input, the display switch off, and another Market', async () => {
      const { productId } = await product(vegetarian);
      const noFacts = await product({ brand: 'acme' });
      const run = (context: CallContext, input: Record<string, unknown>) =>
        report().execute(context, input);
      expect(await run(actor('admin'), { productId, reason: 'other' })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(
        await run(testCallContext(market, 'anonymous'), { productId, reason: 'other' }),
      ).toEqual({ ok: false, error: { code: 'access.unauthenticated' } });
      // A seller user, and a customer session an admin acts in (acting-as), never report.
      const sellerUser = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: uuid7() as Id<'Account'>,
          sessionId: uuid7() as Id<'Session'>,
          sellerId: uuid7() as Id<'Seller'>,
        }),
      );
      expect(await run(sellerUser, { productId, reason: 'other' })).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      const asBuyer = buyer();
      const actingAs = {
        ...asBuyer,
        actor: { ...asBuyer.actor, actingAs: { adminAccountId: uuid7() } },
      } as unknown as CallContext;
      expect(await run(actingAs, { productId, reason: 'other' })).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(await run(buyer(), { productId, reason: 'gluten' })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'reason', code: 'value' }] },
      });
      expect(await run(buyer(), { productId: 'nope', reason: 'other' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'productId' }] },
      });
      expect(await run(buyer(), { productId: noFacts.productId, reason: 'other' })).toEqual({
        ok: false,
        error: { code: 'catalog.product-not-found' },
      });
      expect(await run(buyer(other), { productId, reason: 'other' })).toEqual({
        ok: false,
        error: { code: 'catalog.product-not-found' },
      });
      displayOn = false;
      expect(await run(buyer(), { productId, reason: 'other' })).toEqual({
        ok: false,
        error: { code: 'catalog.food-data-off' },
      });
      expect(await rows(productId)).toEqual([]);
      expect(events).toEqual([]);
    });

    it('a report whose event cannot be written is rolled back with its row (one unit)', async () => {
      const { productId } = await product(vegetarian);
      const failing = new ReportDietMistake(gate, {
        unitOfWork: persistence.unitOfWork,
        dietReviews: reviews(),
        dietReports: reports(),
        dietSources: sources(),
        dietSampler: neverSampled,
        foodBuyerDisplay: { shown: () => Promise.resolve(true) },
        outbox: { append: () => Promise.reject(new Error('outbox down')) },
        ids,
        clock,
      });
      await expect(failing.execute(buyer(), { productId, reason: 'other' })).rejects.toThrow(
        'outbox down',
      );
      expect(await rows(productId)).toEqual([]);
      expect(await reportCount(productId)).toBe(0);
    });

    it('never changes or deletes a stored report', async () => {
      const { productId } = await product(vegetarian);
      await report().execute(buyer(), { productId, reason: 'other' });
      await expect(
        owner.query(
          `UPDATE catalog.product_diet_reports SET reason = 'nutrition-wrong'
          WHERE product_id = $1`,
          [productId],
        ),
      ).rejects.toThrow();
      await expect(
        owner.query(`DELETE FROM catalog.product_diet_reports WHERE product_id = $1`, [productId]),
      ).rejects.toThrow();
      await expect(
        owner.query(
          `INSERT INTO catalog.product_diet_reports (id, market_id, tenant_id, product_id,
            facts_hash, account_id, reason, review_id, reported_at)
          SELECT $1, market_id, tenant_id, product_id, facts_hash, $2, 'free text', review_id, now()
          FROM catalog.product_diet_reports WHERE product_id = $3`,
          [uuid7(), uuid7(), productId],
        ),
      ).rejects.toThrow(/product_diet_reports_reason_check/);
    });
  },
);
