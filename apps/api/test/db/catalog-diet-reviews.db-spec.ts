import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { AuditEntry, Clock, Id, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { AdminDietReviewApprove } from '../../src/modules/catalog/application/use-cases/admin-diet-review-approve.use-case';
import { AdminDietReviewReject } from '../../src/modules/catalog/application/use-cases/admin-diet-review-reject.use-case';
import { AdminDietReviewView } from '../../src/modules/catalog/application/use-cases/admin-diet-review-view.use-case';
import { AdminDietReviewsList } from '../../src/modules/catalog/application/use-cases/admin-diet-reviews-list.use-case';
import { DietReviewIntake } from '../../src/modules/catalog/application/use-cases/diet-review-intake.use-case';
import type { DietReviewSampler } from '../../src/modules/catalog/application/ports/diet-review';
import { ConfigCatalogMarketPolicy } from '../../src/modules/catalog/infrastructure/config-catalog-market-policy';
import {
  PrismaDietReviewRepository,
  PrismaDietReviewSourceReader,
} from '../../src/modules/catalog/infrastructure/prisma-diet-review.repository';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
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

// The Diet review queue on PostgreSQL, for both Market fixtures (diet and allergen DA2; migration
// 20261219180000_catalog_product_diet_reviews): the intake after a publish (open, idempotent,
// superseded by newer facts, nothing for facts that need no review, nothing again for decided
// facts), the admin list, read and decisions (own revision refused, stale version, the guard),
// and the Market boundary.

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
  'catalog Diet review queue in market %s (database integration)',
  (code) => {
    const market = marketOf(code);
    const other = marketOf(otherMarketOf(code));
    let owner: Client;
    let persistence: Persistence;
    let audits: AuditEntry[];
    const audit: AuditWriter = {
      record: (_context, entry) => {
        audits.push(entry);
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
      audits = [];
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
    const sources = () => new PrismaDietReviewSourceReader(persistence.service);
    // The guard checks the times against the statement's clock: the real time.
    const clock: Clock = { now: () => Temporal.Instant.fromEpochMilliseconds(Date.now()) };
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
      clock,
    });
    const admin = (target: MarketContext = market, accountId = uuid7() as Id<'Account'>) =>
      testCallContext(
        target,
        testAuthenticatedActor(target, {
          population: 'admin',
          accountId,
          sessionId: uuid7() as Id<'Session'>,
          sellerId: null,
        }),
      );
    const rows = async (productId: string) =>
      (
        await owner.query<{ status: string; reasons: string[]; version: number }>(
          `SELECT status, reasons, version FROM catalog.product_diet_reviews
          WHERE market_id = $1 AND product_id = $2 ORDER BY opened_at, id`,
          [code, productId],
        )
      ).rows;

    const glutenFree = { 'food-diet': ['gluten-free'], 'food-ingredients': 'Rice, salt' };

    it('opens a row for a legal claim once, and supersedes it when newer facts are published', async () => {
      const { productId, familyRevisionId, author } = await product(glutenFree);
      const system = testCallContext(market, 'system');
      expect(await intake().execute(system, { productId })).toEqual({
        ok: true,
        value: { code: 'diet-review.opened', superseded: false },
      });
      // A redelivery, or a revision with the same facts: nothing new.
      expect(await intake().execute(system, { productId })).toMatchObject({
        ok: true,
        value: { code: 'diet-review.unchanged' },
      });
      expect(await rows(productId)).toEqual([
        { status: 'open', reasons: ['legal-claim'], version: 1 },
      ]);
      // Newer facts that need no review: the open row is superseded, nothing new opens.
      const next = await revision(
        productId,
        familyRevisionId,
        2,
        { 'food-diet': ['vegetarian'] },
        author,
      );
      await owner.query(`UPDATE catalog.products SET published_revision_id = $2 WHERE id = $1`, [
        productId,
        next,
      ]);
      expect(await intake().execute(system, { productId })).toEqual({
        ok: true,
        value: { code: 'diet-review.not-needed', superseded: true },
      });
      expect(await rows(productId)).toEqual([
        { status: 'superseded', reasons: ['legal-claim'], version: 2 },
      ]);
    });

    it('opens nothing for a product without food facts, and refuses a request actor', async () => {
      const { productId } = await product({ brand: 'acme' });
      expect(
        await intake().execute(testCallContext(market, 'system'), { productId }),
      ).toMatchObject({
        ok: true,
        value: { code: 'diet-review.no-food-facts' },
      });
      expect(await intake().execute(admin(), { productId })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(await rows(productId)).toEqual([]);
    });

    it('lets another admin approve, refuses the revision author, and never reopens decided facts', async () => {
      const { productId, author } = await product({
        ...glutenFree,
        'food-allergen-statement-complete': true,
        'food-contains': ['soy'],
      });
      const system = testCallContext(market, 'system');
      await intake().execute(system, { productId });
      const listed = await new AdminDietReviewsList(gate, {
        unitOfWork: persistence.unitOfWork,
        dietReviews: reviews(),
        dietSources: sources(),
        policy,
        sellerNames: noNames,
      }).execute(admin(), { reasons: 'high-risk-allergen', paging: 'pages' });
      if (!listed.ok) throw new Error(listed.error.code);
      const row = listed.value.items.find((item) => item.productId === productId);
      expect(row).toMatchObject({
        status: 'open',
        reasons: ['legal-claim', 'high-risk-allergen'],
        productName: 'Rice crackers',
        scope: 'seller',
        version: 1,
      });
      const view = await new AdminDietReviewView(gate, {
        unitOfWork: persistence.unitOfWork,
        dietReviews: reviews(),
        dietSources: sources(),
        policy,
        sellerNames: noNames,
        productApproveProbe: approveProbe,
      }).execute(admin(), { id: row!.id });
      expect(view).toMatchObject({
        ok: true,
        value: {
          facts: { diet: ['gluten-free'], contains: ['soy'], statementComplete: true },
          note: null,
        },
      });
      const approve = new AdminDietReviewApprove(gate, decisionDeps());
      expect(await approve.execute(admin(market, author), { id: row!.id, version: 1 })).toEqual({
        ok: false,
        error: { code: 'diet-review.own-submission' },
      });
      expect(await approve.execute(admin(), { id: row!.id, version: 2 })).toEqual({
        ok: false,
        error: { code: 'conflict.stale' },
      });
      expect(
        await approve.execute(admin(), { id: row!.id, version: 1, note: 'Label matches' }),
      ).toMatchObject({
        ok: true,
        value: { status: 'approved', version: 2 },
      });
      expect(audits.map((entry) => entry.action)).toEqual(['catalog.product.diet-review-approved']);
      // Decided once: a second decision is refused, and the same facts never reopen.
      expect(
        await new AdminDietReviewReject(gate, decisionDeps()).execute(admin(), {
          id: row!.id,
          version: 2,
          reason: 'other',
        }),
      ).toEqual({ ok: false, error: { code: 'diet-review.not-open' } });
      expect(await intake().execute(system, { productId })).toMatchObject({
        ok: true,
        value: { code: 'diet-review.already-decided' },
      });
      const hash = (await rowHash(productId))!;
      const decision = await persistence.unitOfWork.run(market, async () => ({
        ok: true as const,
        value: await reviews().latestDecision(market, productId, hash),
      }));
      expect(decision).toEqual({ ok: true, value: 'approved' });
    });

    async function rowHash(productId: string): Promise<string | undefined> {
      const result = await owner.query<{ facts_hash: string }>(
        `SELECT facts_hash FROM catalog.product_diet_reviews WHERE market_id = $1 AND product_id = $2 LIMIT 1`,
        [code, productId],
      );
      return result.rows[0]?.facts_hash;
    }

    it('rejects with a reason code, and another Market never reads the row', async () => {
      const { productId } = await product(glutenFree);
      await intake().execute(testCallContext(market, 'system'), { productId });
      const open = await persistence.unitOfWork.run(market, async () => ({
        ok: true as const,
        value: await reviews().findOpenByProduct(market, productId),
      }));
      const id = open.ok ? open.value!.state.id : ('' as Id<'DietReview'>);
      const reject = new AdminDietReviewReject(gate, decisionDeps());
      expect(await reject.execute(admin(), { id, version: 1, reason: 'nope' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await reject.execute(admin(other), { id, version: 1, reason: 'other' })).toEqual({
        ok: false,
        error: { code: 'diet-review.not-found' },
      });
      expect(
        await reject.execute(admin(), { id, version: 1, reason: 'label-photo-missing' }),
      ).toMatchObject({ ok: true, value: { status: 'rejected' } });
      expect(await rows(productId)).toEqual([
        { status: 'rejected', reasons: ['legal-claim'], version: 2 },
      ]);
    });

    it('keeps the guard: a decided row never changes and no row is deleted', async () => {
      const { productId } = await product(glutenFree);
      await intake().execute(testCallContext(market, 'system'), { productId });
      await owner.query(
        `UPDATE catalog.product_diet_reviews SET status = 'superseded', decided_at = now(), updated_at = now(),
         version = version + 1 WHERE market_id = $1 AND product_id = $2`,
        [code, productId],
      );
      await expect(
        owner.query(
          `UPDATE catalog.product_diet_reviews SET reasons = ARRAY['sample'], updated_at = now(),
           version = version + 1 WHERE market_id = $1 AND product_id = $2`,
          [code, productId],
        ),
      ).rejects.toThrow(/a decided row never changes/);
      await expect(
        owner.query(
          `DELETE FROM catalog.product_diet_reviews WHERE market_id = $1 AND product_id = $2`,
          [code, productId],
        ),
      ).rejects.toThrow(/DELETE is not allowed/);
    });

    it('keeps the guard on every path: insert, open row, decision and TRUNCATE', async () => {
      const { productId, revisionId } = await product(glutenFree);
      const base = { ...baseOf(market), product_id: productId, revision_id: revisionId };
      const direct = (row: Record<string, unknown>) =>
        owner.query(
          `INSERT INTO catalog.product_diet_reviews (id, market_id, tenant_id, product_id, revision_id,
           facts_hash, status, reasons, opened_at, updated_at, decided_at, decided_by_account_id,
           reject_reason, version) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), now(), $9, $10, $11, $12)`,
          [
            uuid7(),
            base.market_id,
            base.tenant_id,
            base.product_id,
            base.revision_id,
            HASH,
            row.status ?? 'open',
            row.reasons ?? ['legal-claim'],
            row.decided_at ?? null,
            row.decided_by ?? null,
            row.reject_reason ?? null,
            row.version ?? 1,
          ],
        );
      await expect(
        direct({ status: 'approved', decided_at: new Date(), decided_by: uuid7() }),
      ).rejects.toThrow(/inserted open at version 1/);
      await expect(direct({ version: 2 })).rejects.toThrow(/inserted open at version 1/);
      await expect(direct({ reasons: ['legal-claim', 'legal-claim'] })).rejects.toThrow(
        /a reason is listed once/,
      );

      await intake().execute(testCallContext(market, 'system'), { productId });
      const change = (set: string, params: unknown[] = []) =>
        owner.query(
          `UPDATE catalog.product_diet_reviews SET ${set}
           WHERE market_id = $1 AND product_id = $2 AND status = 'open'`,
          [code, productId, ...params],
        );
      await expect(
        change(`facts_hash = $3, updated_at = now(), version = version + 1`, [
          `sha256:${'d'.repeat(64)}`,
        ]),
      ).rejects.toThrow(/immutable column changed/);
      await expect(change(`updated_at = now(), version = version + 2`)).rejects.toThrow(
        /version must rise by one/,
      );
      await expect(
        change(`reasons = ARRAY['sample'], updated_at = now(), version = version + 1`),
      ).rejects.toThrow(/an open row only gains reasons/);
      await expect(
        change(
          `reasons = ARRAY['legal-claim', 'legal-claim'], updated_at = now(), version = version + 1`,
        ),
      ).rejects.toThrow(/a reason is listed once/);
      await expect(
        change(
          `status = 'approved', reasons = ARRAY['legal-claim', 'sample'], decided_at = now(),
          decided_by_account_id = $3, updated_at = now(), version = version + 1`,
          [uuid7()],
        ),
      ).rejects.toThrow(/a decision changes no reason/);
      await expect(
        change(
          `status = 'approved', decided_at = now() + interval '1 hour',
          decided_by_account_id = $3, updated_at = now(), version = version + 1`,
          [uuid7()],
        ),
      ).rejects.toThrow(/decided_at outside tolerance/);
      await expect(
        change(
          `status = 'rejected', decided_at = now(), decided_by_account_id = $3,
          updated_at = now(), version = version + 1`,
          [uuid7()],
        ),
      ).rejects.toThrow(/product_diet_reviews_decided_check/);
      await expect(owner.query(`TRUNCATE catalog.product_diet_reviews`)).rejects.toThrow(
        /append-only, TRUNCATE is not allowed/,
      );
      expect(await rows(productId)).toEqual([
        { status: 'open', reasons: ['legal-claim'], version: 1 },
      ]);
    });
  },
);
