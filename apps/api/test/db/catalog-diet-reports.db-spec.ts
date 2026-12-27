import { dietReportRetentionCounterProvider } from '../../src/modules/catalog/infrastructure/diet-report-retention-counter';
import { RetentionCounters } from '../../src/platform/retention/retention-periods';
import { LAW_RULES } from '../../src/modules/settings/domain/law-rules';
import { FakeRetentionPeriods } from '../support/fake-retention-periods';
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
import { ForgetDietReporter } from '../../src/modules/catalog/application/use-cases/forget-diet-reporter.use-case';
import {
  PurgeDietReports,
  dietReportPurgeEdge,
} from '../../src/modules/catalog/application/use-cases/purge-diet-reports.use-case';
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
// the permissive facts until a decision, survives a seller's edit, and stays in its Market. Since
// migration 20261220150000: the abuse signal, account erasure, the two-year purge and the races.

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
    const report = (over: Partial<ConstructorParameters<typeof ReportDietMistake>[1]> = {}) =>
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
        ...over,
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
        clock,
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
            reopenedApproval: false,
            frequentReporters: 0,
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
      // The abuse signal: the admin sees that this report reopened an approval.
      expect(await view((await openId(productId))!)).toMatchObject({
        ok: true,
        value: { buyerReports: { count: 1, reopenedApproval: true, frequentReporters: 0 } },
      });
      expect(await view(id)).toMatchObject({
        ok: true,
        value: { buyerReports: { count: 1, reopenedApproval: false } },
      });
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
            reopenedApproval: false,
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

    /** Stores reports of `accountId` as the use case would, at `when` each. */
    async function storeReports(
      productId: Id<'Product'>,
      reviewId: Id<'DietReview'>,
      accountId: Id<'Account'>,
      count: number,
      /** How long before now, or the exact instant. */
      when: Temporal.Duration | Temporal.Instant,
    ) {
      const reportedAt = when instanceof Temporal.Instant ? when : clock.now().subtract(when);
      await persistence.unitOfWork.run(market, async () => {
        for (let n = 0; n < count; n += 1) {
          await reports().insert(market, {
            id: uuid7() as Id<'DietReport'>,
            marketId: market.marketId,
            productId,
            factsHash: `sha256:${randomUUID().replaceAll('-', '').padEnd(64, '0')}`,
            accountId,
            reason: 'other',
            reviewId,
            reopenedApproval: false,
            reportedAt,
          });
        }
        return { ok: true as const, value: undefined };
      });
    }

    it('counts the daily cap over exactly the last 24 hours, its start included', async () => {
      // A frozen clock: the window's start is an exact instant.
      const at = Temporal.Instant.fromEpochMilliseconds(Date.now());
      const frozen = report({ clock: { now: () => at } });
      const day = Temporal.Duration.from({ hours: 24 });
      const { productId } = await product(vegetarian);
      const accountId = uuid7() as Id<'Account'>;
      await frozen.execute(buyer(market, accountId), { productId, reason: 'other' });
      const reviewId = (await openId(productId))!;
      // 18 exactly at the window's start (counted) and 30 a millisecond before it (not counted).
      await storeReports(productId, reviewId, accountId, 18, at.subtract(day));
      await storeReports(
        productId,
        reviewId,
        accountId,
        30,
        at.subtract(day).subtract({ milliseconds: 1 }),
      );
      const second = await product(vegetarian);
      expect(
        await frozen.execute(buyer(market, accountId), {
          productId: second.productId,
          reason: 'other',
        }),
      ).toEqual({ ok: true, value: { reported: true } });
      // That was the 20th in the window: the next is refused.
      const third = await product(vegetarian);
      expect(
        await frozen.execute(buyer(market, accountId), {
          productId: third.productId,
          reason: 'other',
        }),
      ).toEqual({ ok: false, error: { code: 'catalog.diet-report-limit' } });
    });

    it('supersedes an open row of older facts the intake has not caught up with', async () => {
      const { productId, familyRevisionId, author } = await product(glutenFree);
      await intake().execute(testCallContext(market, 'system'), { productId });
      const older = await hashOf(productId);
      // The seller publishes new facts; the intake has not run yet.
      const next = await revision(
        productId,
        familyRevisionId,
        2,
        { ...glutenFree, 'food-ingredients': 'Rice, sea salt' },
        author,
      );
      await owner.query(`UPDATE catalog.products SET published_revision_id = $2 WHERE id = $1`, [
        productId,
        next,
      ]);
      await report().execute(buyer(), { productId, reason: 'ingredients-wrong' });
      expect(await rows(productId)).toEqual([
        { status: 'superseded', reasons: ['legal-claim'], version: 2 },
        { status: 'open', reasons: ['buyer-report', 'legal-claim'], version: 1 },
      ]);
      expect(await hashOf(productId)).not.toBe(older);
      expect(events.map((event) => event.type)).toEqual(['catalog.diet-review-reported.v1']);
    });

    /**
     * Holds the first two calls of `method` until both arrived (3 s at most), so two units read
     * before either writes: the race is forced, not left to timing. Counts every call.
     */
    function latched<T extends object>(target: T, method: keyof T) {
      const counter = { calls: 0 };
      const original = (target[method] as (...args: unknown[]) => Promise<unknown>).bind(target);
      let waiting: (() => void)[] = [];
      let open = false;
      let fallback: ReturnType<typeof setTimeout> | undefined;
      (target as Record<keyof T, unknown>)[method] = async (...args: unknown[]) => {
        counter.calls += 1;
        if (!open) {
          await new Promise<void>((resolve) => {
            waiting.push(resolve);
            if (waiting.length >= 2) {
              open = true;
              clearTimeout(fallback);
              for (const release of waiting) release();
              waiting = [];
            } else {
              fallback = setTimeout(() => {
                open = true;
                resolve();
              }, 3_000);
            }
          });
        }
        return original(...args);
      };
      return counter;
    }

    it('stores one report when the same buyer reports twice at once (the loser retries)', async () => {
      const { productId } = await product(vegetarian);
      const accountId = uuid7() as Id<'Account'>;
      const dietReports = reports();
      const asked = latched(dietReports, 'exists');
      const shared = report({ dietReports });
      const answers = await Promise.all([
        shared.execute(buyer(market, accountId), { productId, reason: 'other' }),
        shared.execute(buyer(market, accountId), { productId, reason: 'diet-label-wrong' }),
      ]);
      expect(answers).toEqual([
        { ok: true, value: { reported: true } },
        { ok: true, value: { reported: true } },
      ]);
      // Both read "not reported" first; the loser lost on the open-row unique, asked again and
      // found its report already stored ("repeated").
      expect(asked.calls).toBe(3);
      expect(await reportCount(productId)).toBe(1);
      expect(await rows(productId)).toEqual([
        { status: 'open', reasons: ['buyer-report'], version: 1 },
      ]);
      expect(events).toHaveLength(1);
    });

    it('opens one row when two buyers report at once (the loser retries and joins it)', async () => {
      const { productId } = await product(vegetarian);
      const dietReviews = reviews();
      const asked = latched(dietReviews, 'findOpenByProduct');
      const shared = report({ dietReviews });
      const answers = await Promise.all([
        shared.execute(buyer(), { productId, reason: 'other' }),
        shared.execute(buyer(), { productId, reason: 'nutrition-wrong' }),
      ]);
      expect(answers).toEqual([
        { ok: true, value: { reported: true } },
        { ok: true, value: { reported: true } },
      ]);
      // Both saw no open row and opened one; the partial unique refused the loser, which retried.
      expect(asked.calls).toBe(3);
      expect(await reportCount(productId)).toBe(2);
      expect(await rows(productId)).toEqual([
        { status: 'open', reasons: ['buyer-report'], version: 1 },
      ]);
      expect(events).toHaveLength(1);
    });

    it("opens nothing when the seller's edit goes back to facts an admin decided", async () => {
      const { productId, familyRevisionId, author } = await product(vegetarian);
      await report().execute(buyer(), { productId, reason: 'diet-label-wrong' });
      expect(
        await new AdminDietReviewApprove(gate, decisionDeps()).execute(actor('admin'), {
          id: (await openId(productId))!,
          version: 1,
        }),
      ).toMatchObject({ ok: true });
      const publish = async (revisionNo: number, values: Record<string, unknown>) => {
        const next = await revision(productId, familyRevisionId, revisionNo, values, author);
        await owner.query(`UPDATE catalog.products SET published_revision_id = $2 WHERE id = $1`, [
          productId,
          next,
        ]);
        return intake().execute(testCallContext(market, 'system'), { productId });
      };
      // Other facts, reported: a row of them opens.
      await publish(2, { ...vegetarian, 'food-ingredients': 'Rice, sea salt' });
      await report().execute(buyer(), { productId, reason: 'ingredients-wrong' });
      // Back to the approved facts: the report's row is superseded and nothing opens.
      expect(await publish(3, vegetarian)).toMatchObject({ ok: true });
      expect((await rows(productId)).map((row) => row.status)).toEqual(['approved', 'superseded']);
      expect(await reviewState(productId)).toMatchObject({ openRow: false });
    });

    it('flags the reports of accounts that report a lot, without naming them', async () => {
      const { productId } = await product(vegetarian);
      const busy = uuid7() as Id<'Account'>;
      const quiet = uuid7() as Id<'Account'>;
      const almost = uuid7() as Id<'Account'>;
      await report().execute(buyer(market, busy), { productId, reason: 'other' });
      await report().execute(buyer(market, quiet), { productId, reason: 'other' });
      const reviewId = (await openId(productId))!;
      const hours = (value: number) => Temporal.Duration.from({ hours: value });
      // busy: 10 in the last 7 days (one just inside); quiet: 12 just outside; almost: 9 inside.
      await storeReports(productId, reviewId, busy, 8, hours(1));
      await storeReports(productId, reviewId, busy, 1, hours(7 * 24 - 1));
      await storeReports(productId, reviewId, quiet, 12, hours(7 * 24 + 1));
      await storeReports(productId, reviewId, almost, 9, hours(1));
      const answer = await view(reviewId);
      expect(answer).toMatchObject({
        ok: true,
        value: { buyerReports: { count: 32, frequentReporters: 10, reopenedApproval: false } },
      });
      expect(JSON.stringify(answer)).not.toContain(busy);
      // An erased account never counts.
      await new ForgetDietReporter(gate, {
        unitOfWork: persistence.unitOfWork,
        dietReports: reports(),
      }).execute(testCallContext(market, 'system'), { accountId: busy });
      expect(await view(reviewId)).toMatchObject({
        ok: true,
        value: { buyerReports: { count: 32, frequentReporters: 0 } },
      });
    });

    it('erases the account of its reports, and keeps the reasons', async () => {
      const { productId } = await product(vegetarian);
      const accountId = uuid7() as Id<'Account'>;
      const keep = uuid7() as Id<'Account'>;
      await report().execute(buyer(market, accountId), {
        productId,
        reason: 'allergen-not-listed',
      });
      await report().execute(buyer(market, keep), { productId, reason: 'other' });
      // The same account in the other Market keeps its report there.
      const elsewhere = await product(vegetarian, other);
      await report().execute(buyer(other, accountId), {
        productId: elsewhere.productId,
        reason: 'other',
      });
      const forget = () =>
        new ForgetDietReporter(gate, {
          unitOfWork: persistence.unitOfWork,
          dietReports: reports(),
        });
      expect(await forget().execute(buyer(market, accountId), { accountId })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      const system = testCallContext(market, 'system');
      expect(await forget().execute(system, { accountId })).toEqual({
        ok: true,
        value: { reports: 1 },
      });
      expect(await forget().execute(system, { accountId })).toEqual({
        ok: true,
        value: { reports: 0 },
      });
      const stored = await owner.query<{
        account_id: string | null;
        reason: string;
        market_id: string;
      }>(
        `SELECT account_id, reason, market_id FROM catalog.product_diet_reports
        WHERE product_id = ANY($1) ORDER BY market_id, reason`,
        [[productId, elsewhere.productId]],
      );
      expect(stored.rows).toEqual(
        expect.arrayContaining([
          { account_id: null, reason: 'allergen-not-listed', market_id: market.marketId },
          { account_id: keep, reason: 'other', market_id: market.marketId },
          { account_id: accountId, reason: 'other', market_id: other.marketId },
        ]),
      );
      expect(await view((await openId(productId))!)).toMatchObject({
        ok: true,
        value: { buyerReports: { count: 2 } },
      });
    });

    it('deletes reports after two years, and only those', async () => {
      const { productId } = await product(vegetarian);
      await report().execute(buyer(), { productId, reason: 'other' });
      const reviewId = (await openId(productId))!;
      const account = uuid7() as Id<'Account'>;
      const days = (value: number) => Temporal.Duration.from({ hours: 24 * value });
      await storeReports(productId, reviewId, account, 3, days(800));
      await storeReports(productId, reviewId, account, 2, days(700));
      // Two years and 12 hours: past the guard's period, inside the job's extra day.
      const justPast = clock
        .now()
        .toZonedDateTimeISO('UTC')
        .subtract({ years: 2, hours: 12 })
        .toInstant();
      await storeReports(productId, reviewId, account, 1, justPast);
      expect(dietReportPurgeEdge(Temporal.Instant.from('2026-12-20T10:00:00Z'), 2).toString()).toBe(
        '2024-12-19T10:00:00Z',
      );
      expect(dietReportPurgeEdge(Temporal.Instant.from('2028-02-29T10:00:00Z'), 2).toString()).toBe(
        '2026-02-27T10:00:00Z',
      );
      const counters = new RetentionCounters();
      dietReportRetentionCounterProvider.useFactory(
        persistence.service,
        persistence.unitOfWork,
        counters,
      );
      const count = (before: { years: number } | null, after: { years: number }, limit = 100) =>
        counters.get('diet-reports')!(buyer(), { before, after, at: clock.now() }, limit);
      // What the clean-up below deletes, and what a shorter period adds to it.
      expect(await count(null, { years: 2 })).toBe(3);
      expect(await count({ years: 2 }, { years: 1 })).toBe(3);
      expect(await count({ years: 2 }, { years: 1 }, 2)).toBe(2);
      const purge = new PurgeDietReports(gate, {
        unitOfWork: persistence.unitOfWork,
        dietReports: reports(),
        retention: new FakeRetentionPeriods(),
        clock,
      });
      expect(await purge.execute(buyer(), {})).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      const system = testCallContext(market, 'system');
      expect(await purge.execute(system, {})).toEqual({ ok: true, value: { deleted: 3 } });
      expect(await reportCount(productId)).toBe(4);
      expect(await purge.execute(system, {})).toEqual({ ok: true, value: { deleted: 0 } });
      // The guard itself lets the 2-years-and-12-hours report go.
      await owner.query(
        `DELETE FROM catalog.product_diet_reports
        WHERE product_id = $1 AND reported_at < now() - interval '2 years'`,
        [productId],
      );
      expect(await reportCount(productId)).toBe(3);
      // The Diet review row stays.
      expect(await rows(productId)).toEqual([
        { status: 'open', reasons: ['buyer-report'], version: 1 },
      ]);
    });

    it('keeps a report for the least the law rule allows, whatever deletes it', async () => {
      const definition = await owner.query<{ body: string }>(
        `SELECT pg_get_functiondef('catalog.product_diet_reports_guard'::regproc) AS body`,
      );
      const years = LAW_RULES['diet-reports'].fields[0]!;
      const least = 'min' in years ? years.min : null;
      expect(definition.rows[0]!.body).toContain(`now() - interval '${least} year'`);
    });

    it('the table refuses any other change: only erasure and the purge pass its guard', async () => {
      const { productId } = await product(vegetarian);
      await report().execute(buyer(), { productId, reason: 'other' });
      // Only erasure makes an account id NULL: never an insert.
      await expect(
        owner.query(
          `INSERT INTO catalog.product_diet_reports (id, market_id, tenant_id, product_id,
            facts_hash, account_id, reason, review_id, reported_at)
          SELECT $1, market_id, tenant_id, product_id, facts_hash, NULL, 'other', review_id, now()
          FROM catalog.product_diet_reports WHERE product_id = $2`,
          [uuid7(), productId],
        ),
      ).rejects.toThrow(/a new report names its account/);
      await expect(
        owner.query(
          `UPDATE catalog.product_diet_reports SET reason = 'nutrition-wrong'
          WHERE product_id = $1`,
          [productId],
        ),
      ).rejects.toThrow(/only the erasure of account_id/);
      // Erasing and changing another column at once is refused too.
      await expect(
        owner.query(
          `UPDATE catalog.product_diet_reports SET account_id = NULL, reopened_approval = true
          WHERE product_id = $1`,
          [productId],
        ),
      ).rejects.toThrow(/only the erasure of account_id/);
      // A report younger than the shortest period of the law rule is never deleted.
      await expect(
        owner.query(`DELETE FROM catalog.product_diet_reports WHERE product_id = $1`, [productId]),
      ).rejects.toThrow(/kept for at least one year/);
      await expect(owner.query(`TRUNCATE catalog.product_diet_reports`)).rejects.toThrow();
      // An erased account id never comes back.
      await owner.query(
        `UPDATE catalog.product_diet_reports SET account_id = NULL WHERE product_id = $1`,
        [productId],
      );
      await expect(
        owner.query(
          `UPDATE catalog.product_diet_reports SET account_id = $2 WHERE product_id = $1`,
          [productId, uuid7()],
        ),
      ).rejects.toThrow(/only the erasure of account_id/);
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
