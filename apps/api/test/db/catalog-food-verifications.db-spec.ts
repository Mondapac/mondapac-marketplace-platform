import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, MarketContext, PendingEvent } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { FoodVerificationIntake } from '../../src/modules/catalog/application/use-cases/food-verification-intake.use-case';
import { OwnFoodFactsConfirm } from '../../src/modules/catalog/application/use-cases/own-food-facts-confirm.use-case';
import { OwnFoodVerification } from '../../src/modules/catalog/application/use-cases/own-food-verification.use-case';
import { PlatformFoodFactsConfirm } from '../../src/modules/catalog/application/use-cases/platform-food-facts-confirm.use-case';
import { PlatformFoodVerification } from '../../src/modules/catalog/application/use-cases/platform-food-verification.use-case';
import { SendFoodFactsReminders } from '../../src/modules/catalog/application/use-cases/send-food-facts-reminders.use-case';
import { ConfigCatalogMarketPolicy } from '../../src/modules/catalog/infrastructure/config-catalog-market-policy';
import {
  PrismaDietReviewSourceReader,
  PrismaFoodVerificationRepository,
} from '../../src/modules/catalog/infrastructure/prisma-diet-review.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import type { OutboxWriter } from '../../src/platform/events/outbox-writer';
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

// The "last verified" date of food facts on PostgreSQL, for both Market fixtures (diet and allergen
// DA2 part 4; migration 20261220060000_catalog_product_food_verifications): a publish of changed
// facts verifies them, the same facts keep their date, the owner confirms the facts shown now
// (stale facts refused), another owner's or Market's product is not found, the yearly reminder
// goes out once per verification, and rows are never deleted.

const T0 = '2026-12-19T00:00:00Z';
const HASH = `sha256:${'c'.repeat(64)}`;
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigCatalogMarketPolicy(markets);
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

describe.each(TEST_MARKETS)(
  'catalog food facts last verified in market %s (database integration)',
  (code) => {
    const market = marketOf(code);
    const other = marketOf(otherMarketOf(code));
    let owner: Client;
    let persistence: Persistence;

    beforeAll(async () => {
      owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await owner.connect();
      persistence = createPersistence();
    });
    afterAll(async () => {
      await owner.end();
      await persistence.close();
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

    const sources = () => new PrismaDietReviewSourceReader(persistence.service);
    const verifications = () => new PrismaFoodVerificationRepository(persistence.service);
    let now = Temporal.Instant.fromEpochMilliseconds(Date.now());
    const clock: Clock = { now: () => now };
    const deps = () => ({
      unitOfWork: persistence.unitOfWork,
      dietSources: sources(),
      foodVerifications: verifications(),
      clock,
    });
    const system = () => testCallContext(market, 'system');
    const sellerOf = (sellerId: Id<'Seller'>, target: MarketContext = market): CallContext =>
      testCallContext(
        target,
        testAuthenticatedActor(target, {
          population: 'seller',
          accountId: uuid7() as Id<'Account'>,
          sessionId: uuid7() as Id<'Session'>,
          sellerId,
        }),
      );
    const admin = (target: MarketContext = market): CallContext =>
      testCallContext(
        target,
        testAuthenticatedActor(target, {
          population: 'admin',
          accountId: uuid7() as Id<'Account'>,
          sessionId: uuid7() as Id<'Session'>,
          sellerId: null,
        }),
      );
    const stored = async (productId: string) =>
      (
        await owner.query<{ source: string; version: number; account_id: string | null }>(
          `SELECT source, version, account_id FROM catalog.product_food_verifications
          WHERE market_id = $1 AND product_id = $2`,
          [code, productId],
        )
      ).rows;
    const vegetarian = { 'food-diet': ['vegetarian'], 'food-ingredients': 'Rice, salt' };

    beforeEach(() => {
      now = Temporal.Instant.fromEpochMilliseconds(Date.now());
    });

    it('verifies changed facts at publish and keeps the date of the same facts', async () => {
      const { productId, sellerId, familyRevisionId, author } = await product(vegetarian);
      const intake = new FoodVerificationIntake(gate, deps());
      expect(await intake.execute(system(), { productId })).toEqual({
        ok: true,
        value: { code: 'food-verification.verified' },
      });
      expect(await intake.execute(system(), { productId })).toEqual({
        ok: true,
        value: { code: 'food-verification.unchanged' },
      });
      const read = await new OwnFoodVerification(gate, deps()).execute(sellerOf(sellerId), {
        productId,
      });
      if (!read.ok) throw new Error(read.error.code);
      expect(read.value).toMatchObject({ source: 'publish', due: false });
      expect(read.value.factsHash).toMatch(/^sha256:[0-9a-f]{64}$/);
      // Changed facts: verified again by the publish.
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
      // Before the intake runs, the old row does not verify the new facts.
      const between = await new OwnFoodVerification(gate, deps()).execute(sellerOf(sellerId), {
        productId,
      });
      expect(between).toMatchObject({ ok: true, value: { verifiedAt: null, due: true } });
      expect(await intake.execute(system(), { productId })).toMatchObject({
        ok: true,
        value: { code: 'food-verification.verified' },
      });
      expect(await stored(productId)).toEqual([
        { source: 'publish', version: 2, account_id: null },
      ]);
      // No food facts: nothing recorded.
      const plain = await product({ brand: 'acme' });
      expect(await intake.execute(system(), { productId: plain.productId })).toMatchObject({
        ok: true,
        value: { code: 'food-verification.no-food-facts' },
      });
    });

    it('lets the seller confirm the facts shown now, a year later', async () => {
      const { productId, sellerId } = await product(vegetarian);
      await new FoodVerificationIntake(gate, deps()).execute(system(), { productId });
      now = now.add({ hours: 24 * 366 });
      const view = new OwnFoodVerification(gate, deps());
      const read = await view.execute(sellerOf(sellerId), { productId });
      if (!read.ok) throw new Error(read.error.code);
      expect(read.value.due).toBe(true);
      const confirm = new OwnFoodFactsConfirm(gate, deps());
      expect(
        await confirm.execute(sellerOf(sellerId), {
          productId,
          factsHash: `sha256:${'0'.repeat(64)}`,
        }),
      ).toEqual({ ok: false, error: { code: 'catalog.food-facts-changed' } });
      expect(
        await confirm.execute(sellerOf(sellerId), { productId, factsHash: read.value.factsHash }),
      ).toMatchObject({
        ok: true,
        value: { source: 'confirm', due: false, verifiedAt: now.toString() },
      });
      expect(await stored(productId)).toEqual([
        { source: 'confirm', version: 2, account_id: expect.any(String) as string },
      ]);
      // Another seller, the admin routes and another Market do not reach it.
      expect(await view.execute(sellerOf(uuid7() as Id<'Seller'>), { productId })).toEqual({
        ok: false,
        error: { code: 'catalog.product-not-found' },
      });
      expect(
        await new PlatformFoodVerification(gate, deps()).execute(admin(), { productId }),
      ).toEqual({ ok: false, error: { code: 'catalog.product-not-found' } });
      expect(await view.execute(sellerOf(sellerId, other), { productId })).toEqual({
        ok: false,
        error: { code: 'catalog.product-not-found' },
      });
      expect(await view.execute(admin(), { productId })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    });

    it('lets an admin confirm a PLATFORM product', async () => {
      const { productId } = await product(vegetarian);
      await owner.query(
        `UPDATE catalog.products SET scope = 'PLATFORM', owner_seller_id = NULL,
          created_by_seller_id = NULL WHERE id = $1`,
        [productId],
      );
      const read = await new PlatformFoodVerification(gate, deps()).execute(admin(), { productId });
      if (!read.ok) throw new Error(read.error.code);
      expect(read.value).toMatchObject({ verifiedAt: null, due: true });
      expect(
        await new PlatformFoodFactsConfirm(gate, deps()).execute(admin(), {
          productId,
          factsHash: read.value.factsHash,
        }),
      ).toMatchObject({ ok: true, value: { source: 'confirm' } });
      expect(await stored(productId)).toEqual([
        { source: 'confirm', version: 1, account_id: expect.any(String) as string },
      ]);
    });

    it('reminds the seller once a year, once per verification, only for the facts verified', async () => {
      const events: PendingEvent[] = [];
      const outbox: OutboxWriter = {
        append: (_context, appended) => {
          events.push(...appended);
          return Promise.resolve();
        },
      };
      const intake = new FoodVerificationIntake(gate, deps());
      const verifiedDaysAgo = async (productId: string, days: number) => {
        await intake.execute(system(), { productId });
        await owner.query(
          `UPDATE catalog.product_food_verifications SET verified_at = $3
          WHERE market_id = $1 AND product_id = $2`,
          [code, productId, now.subtract({ hours: days * 24 }).toString()],
        );
      };
      const due = await product(vegetarian);
      await verifiedDaysAgo(due.productId, 400);
      const fresh = await product(vegetarian);
      await verifiedDaysAgo(fresh.productId, 300);
      // Due, but the product shows other facts now (the intake has not run): not reminded.
      const changed = await product(vegetarian);
      await verifiedDaysAgo(changed.productId, 400);
      const next = await revision(
        changed.productId,
        changed.familyRevisionId,
        2,
        { ...vegetarian, 'food-ingredients': 'Rice' },
        changed.author,
      );
      await owner.query(`UPDATE catalog.products SET published_revision_id = $2 WHERE id = $1`, [
        changed.productId,
        next,
      ]);
      // Another Market's due product is never reminded from this Market.
      const elsewhere = await product(vegetarian, other);
      await new FoodVerificationIntake(gate, deps()).execute(testCallContext(other, 'system'), {
        productId: elsewhere.productId,
      });
      await owner.query(
        `UPDATE catalog.product_food_verifications SET verified_at = $2 WHERE product_id = $1`,
        [elsewhere.productId, now.subtract({ hours: 400 * 24 }).toString()],
      );

      const send = new SendFoodFactsReminders(gate, { ...deps(), outbox });
      const first = await send.execute(system(), {});
      expect(first.ok).toBe(true);
      const mine = (productId: string) =>
        events.filter((event) => event.payload.productId === productId);
      expect(mine(due.productId)).toEqual([
        expect.objectContaining({
          type: 'catalog.food-facts-confirmation-due.v1',
          aggregateId: due.productId,
          aggregateVersion: 2,
          payload: { productId: due.productId, sellerId: due.sellerId },
        }),
      ]);
      for (const skipped of [fresh, changed, elsewhere]) {
        expect(mine(skipped.productId)).toEqual([]);
      }
      const remindedOf = async (productId: string) =>
        (
          await owner.query<{ reminded_at: Date | null }>(
            `SELECT reminded_at FROM catalog.product_food_verifications WHERE product_id = $1`,
            [productId],
          )
        ).rows[0]?.reminded_at ?? null;
      expect(await remindedOf(due.productId)).not.toBeNull();
      // Marked without a reminder, so it never heads the next scan again.
      expect(await remindedOf(changed.productId)).not.toBeNull();
      expect(await remindedOf(fresh.productId)).toBeNull();
      // A second run does not remind again.
      events.length = 0;
      expect(await send.execute(system(), {})).toMatchObject({ ok: true });
      expect(mine(due.productId)).toEqual([]);
      // A confirmation starts the year again and clears the reminder.
      const read = await new OwnFoodVerification(gate, deps()).execute(sellerOf(due.sellerId), {
        productId: due.productId,
      });
      if (!read.ok) throw new Error(read.error.code);
      expect(read.value.due).toBe(true);
      await new OwnFoodFactsConfirm(gate, deps()).execute(sellerOf(due.sellerId), {
        productId: due.productId,
        factsHash: read.value.factsHash,
      });
      expect(await remindedOf(due.productId)).toBeNull();
    });

    it('never deletes a row, and keeps the source and the account together', async () => {
      const { productId } = await product(vegetarian);
      await new FoodVerificationIntake(gate, deps()).execute(system(), { productId });
      await expect(
        owner.query(`DELETE FROM catalog.product_food_verifications WHERE product_id = $1`, [
          productId,
        ]),
      ).rejects.toThrow();
      await expect(
        owner.query(
          `UPDATE catalog.product_food_verifications SET source = 'confirm' WHERE product_id = $1`,
          [productId],
        ),
      ).rejects.toThrow(/product_food_verifications_source_check/);
    });
  },
);
