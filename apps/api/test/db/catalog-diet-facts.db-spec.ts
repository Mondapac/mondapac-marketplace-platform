import { randomUUID } from 'node:crypto';
import { err, ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type {
  AuditEntry,
  Clock,
  Id,
  IdGenerator,
  MarketContext,
  PendingEvent,
} from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { AdminDietReviewApprove } from '../../src/modules/catalog/application/use-cases/admin-diet-review-approve.use-case';
import { DietFactsSystemQuery } from '../../src/modules/catalog/application/use-cases/diet-facts-system.use-case';
import { DietFactsQuery } from '../../src/modules/catalog/application/use-cases/diet-facts.use-case';
import { DietReviewIntake } from '../../src/modules/catalog/application/use-cases/diet-review-intake.use-case';
import type { HandledAllergensReader } from '../../src/modules/catalog/application/ports/diet-facts';
import type { DietReviewSampler } from '../../src/modules/catalog/application/ports/diet-review';
import { ConfigCatalogMarketPolicy } from '../../src/modules/catalog/infrastructure/config-catalog-market-policy';
import { PrismaDietFactsReader } from '../../src/modules/catalog/infrastructure/prisma-diet-facts.reader';
import {
  PrismaDietReviewRepository,
  PrismaDietReviewSourceReader,
} from '../../src/modules/catalog/infrastructure/prisma-diet-review.repository';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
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

// `dietFacts` on PostgreSQL, for both Market fixtures (diet and allergen DA2 part 2): restrictive
// facts at once, permissive ones only after approval (needs review worked out at read time, so a
// product the intake has not reached hides them too), the shop-level "may contain" on handled
// Offers, "free from" from the Market's list, fail closed on the sellers' read, and the Market
// boundary.

const T0 = '2026-12-19T00:00:00Z';
const HASH = `sha256:${'c'.repeat(64)}`;
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ids: IdGenerator = { next: <K extends string>() => uuid7() as Id<K> };
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigCatalogMarketPolicy(markets);
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const neverSampled: DietReviewSampler = { bucketOf: () => 9_999 };
const thresholds = {
  thresholds: () => Promise.resolve({ lowSugarMax: 5, lowSaltMax: 120, lowCarbMax: 5 }),
};
/** The Market's allergen list in these tests (the test database seeds no Food facts). */
const OFFERED = ['peanut', 'milk', 'egg', 'sesame', 'soy'];

describe.each(TEST_MARKETS)('catalog dietFacts in market %s (database integration)', (code) => {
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
  const events: PendingEvent[] = [];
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
    outbox,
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

  let handled: ReadonlyMap<Id<'Seller'>, readonly string[]> | 'unavailable' = new Map();
  const handledAllergens: HandledAllergensReader = { of: () => Promise.resolve(handled) };
  const deps = () => ({
    unitOfWork: persistence.unitOfWork,
    dietFactsReader: new PrismaDietFactsReader(persistence.service),
    dietSampler: neverSampled,
    handledAllergens,
    foodThresholds: thresholds,
  });
  const system = () => testCallContext(market, 'system');
  const facts = (offerIds: readonly string[], context = system()) =>
    new DietFactsSystemQuery(gate, deps()).execute(context, { offerIds });

  beforeAll(async () => {
    for (const target of [market, other]) {
      const existing = await owner.query(
        `SELECT 1 FROM catalog.attribute_definitions WHERE market_id = $1 AND code = 'food-contains'`,
        [target.marketId],
      );
      if (existing.rowCount !== 0) continue;
      const id = uuid7();
      const revisionId = uuid7();
      await insert('attribute_definitions', {
        id,
        ...baseOf(target),
        code: 'food-contains',
        data_type: 'multi-select',
        localizable: false,
        status: 'active',
        created_by_kind: 'seed',
        version: 1,
        created_at: T0,
      });
      await insert('attribute_definition_revisions', {
        id: revisionId,
        ...baseOf(target),
        definition_id: id,
        revision_no: 1,
        material: true,
        is_variant_option: false,
        bounds: '{}',
        names: JSON.stringify({ [policy.locales(target).default]: 'Contains' }),
        author_kind: 'seed',
        author_account_id: null,
        created_at: T0,
      });
      for (const [position, option] of [...OFFERED, 'lupin'].entries()) {
        await insert('attribute_definition_revision_options', {
          ...baseOf(target),
          revision_id: revisionId,
          option_code: option,
          labels: JSON.stringify({ [policy.locales(target).default]: option }),
          // An inactive option is never in "free from".
          active: option !== 'lupin',
          position,
        });
      }
      await owner.query(
        `UPDATE catalog.attribute_definitions SET published_revision_id = $3
            WHERE market_id = $1 AND id = $2`,
        [target.marketId, id, revisionId],
      );
    }
  });
  beforeEach(() => {
    handled = new Map();
  });

  /** A published Offer of the product, with this handling. */
  async function offer(
    productId: string,
    sellerId: string,
    handling: string,
    target: MarketContext = market,
  ) {
    const offerId = uuid7();
    await insert('offers', {
      id: offerId,
      ...baseOf(target),
      seller_id: sellerId,
      product_id: productId,
      seller_sku: `SKU-${uuid7().slice(-12)}`,
      condition_code: 'new',
      description: '{}',
      handling,
      attestation_recorded_at: null,
      attestation_account_id: null,
      status: 'published',
      off_sale_type_not_allowed: false,
      off_sale_product_retired: false,
      off_sale_product_not_listed: false,
      off_sale_product_paused: false,
      off_sale_tag_suspended: false,
      off_sale_description_claim_text: false,
      listed: true,
      submitted_at: T0,
      first_published_at: T0,
      deleted_at: null,
      version: 1,
      created_at: T0,
    });
    return offerId as Id<'Offer'>;
  }

  const complete = {
    'food-diet': ['gluten-free'],
    'food-contains': ['milk'],
    'food-allergen-statement-complete': true,
    'food-ingredients': 'Rice, milk',
  };

  it('shows restrictive facts at once and permissive ones only after approval', async () => {
    const { productId, sellerId } = await product(complete);
    const offerId = await offer(productId, sellerId, 'SEALED_ORIGINAL');
    // The intake has not run: the facts need review, so nothing permissive shows.
    expect(await facts([offerId])).toEqual(
      ok(
        new Map([
          [
            offerId,
            {
              recorded: true,
              reviewed: false,
              contains: ['milk'],
              mayContain: [],
              statementComplete: false,
              freeFrom: [],
              diets: [],
            },
          ],
        ]),
      ),
    );
    await intake().execute(system(), { productId });
    expect(await facts([offerId])).toMatchObject({ ok: true });
    const open = await owner.query<{ id: string }>(
      `SELECT id FROM catalog.product_diet_reviews WHERE market_id = $1 AND product_id = $2`,
      [code, productId],
    );
    const approved = await new AdminDietReviewApprove(gate, decisionDeps()).execute(admin(), {
      id: open.rows[0]!.id,
      version: 1,
    });
    expect(approved.ok).toBe(true);
    expect(await facts([offerId])).toEqual(
      ok(
        new Map([
          [
            offerId,
            {
              recorded: true,
              reviewed: true,
              contains: ['milk'],
              mayContain: [],
              statementComplete: true,
              freeFrom: ['peanut', 'egg', 'sesame', 'soy'],
              diets: ['gluten-free'],
            },
          ],
        ]),
      ),
    );
  });

  it('adds the shop level on a handled Offer only, and fails closed when it cannot be read', async () => {
    const { productId, sellerId } = await product({
      'food-contains': ['milk'],
      'food-ingredients': 'Milk',
    });
    // One open Offer per seller and product: the sealed one is another seller's, who handles
    // the same allergens on site.
    const otherSeller = uuid7() as Id<'Seller'>;
    const fresh = await offer(productId, sellerId, 'FRESH');
    const sealed = await offer(productId, otherSeller, 'SEALED_ORIGINAL');
    handled = new Map([
      [sellerId, ['peanut', 'milk']],
      [otherSeller, ['peanut', 'milk']],
    ]);
    const answer = await facts([fresh, sealed]);
    if (!answer.ok) throw new Error(answer.error.code);
    expect(answer.value.get(fresh)).toMatchObject({ contains: ['milk'], mayContain: ['peanut'] });
    expect(answer.value.get(sealed)).toMatchObject({ contains: ['milk'], mayContain: [] });
    handled = 'unavailable';
    expect(await facts([fresh, sealed])).toEqual(err({ code: 'catalog.unavailable' }));
  });

  it('answers "not recorded" without food facts, leaves out another Market and other Offers, and checks the actor', async () => {
    const plain = await product({ brand: 'acme' });
    const plainOffer = await offer(plain.productId, plain.sellerId, 'SEALED_ORIGINAL');
    const foreign = await product(complete, other);
    const foreignOffer = await offer(foreign.productId, foreign.sellerId, 'SEALED_ORIGINAL', other);
    expect(await facts([plainOffer, foreignOffer, uuid7()])).toEqual(
      ok(new Map([[plainOffer, { recorded: false }]])),
    );
    expect(await facts(['not-an-id'])).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
    // The request-actor twin answers the same; a system actor is refused there.
    const guest = new DietFactsQuery(gate, deps());
    expect(
      await guest.execute(testCallContext(market, 'anonymous'), { offerIds: [plainOffer] }),
    ).toEqual(ok(new Map([[plainOffer, { recorded: false }]])));
    expect(await guest.execute(system(), { offerIds: [plainOffer] })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
  });
});
