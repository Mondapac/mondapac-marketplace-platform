import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import { TAX_CORRECTION_ATTEMPTS } from '../../src/modules/catalog/domain/product-tax-correction';
import type { AuditEntry, CallContext, Id, IdGenerator } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { MailMessage } from '../../src/platform/mail/mail-transport';
import type { ProductTaxCorrectionStore } from '../../src/modules/catalog/application/ports/product-tax-correction.store';
import { ProductTaxCorrectionConfirm } from '../../src/modules/catalog/application/use-cases/product-tax-correction-confirm.use-case';
import { ProductTaxCorrectionDraft } from '../../src/modules/catalog/application/use-cases/product-tax-correction-draft.use-case';
import { ProductTaxCorrectionRead } from '../../src/modules/catalog/application/use-cases/product-tax-correction-read.use-case';
import { ProductTaxCorrectionsRun } from '../../src/modules/catalog/application/use-cases/product-tax-corrections-run.use-case';
import { ConfigCatalogMarketPolicy } from '../../src/modules/catalog/infrastructure/config-catalog-market-policy';
import { PrismaCategoryEditStore } from '../../src/modules/catalog/infrastructure/prisma-category-edit.store';
import { PrismaCategoryTreeReader } from '../../src/modules/catalog/infrastructure/prisma-category-tree.reader';
import { PrismaOfferRepository } from '../../src/modules/catalog/infrastructure/prisma-offer.repository';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import { PrismaProductRevisionHistoryReader } from '../../src/modules/catalog/infrastructure/prisma-product-revision-history.reader';
import { PrismaProductRevisionRepository } from '../../src/modules/catalog/infrastructure/prisma-product-revision.repository';
import { PrismaProductTaxAcceptanceStore } from '../../src/modules/catalog/infrastructure/prisma-product-tax-acceptance.store';
import { PrismaProductTaxCorrectionStore } from '../../src/modules/catalog/infrastructure/prisma-product-tax-correction.store';
import { PrismaTagReevaluationRequests } from '../../src/modules/catalog/infrastructure/prisma-tag-reevaluation-requests';
import { PrismaWorkingCopyRepository } from '../../src/modules/catalog/infrastructure/prisma-working-copy.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { NO_EDITED_TEXTS } from '../../src/platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { MemoryStepUp } from '../support/catalog-category-tax-fakes';
import { RecordingOutbox } from '../support/catalog-tag-fakes';
import { fixedTaxRules } from '../support/category-tax';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// An admin corrects the tax of sellers' products (tax section PR 1.6; catalog design 4.3), from the
// prepared batch to the seller's mail, on the Prisma adapters and for both Market fixtures. The
// category rules, the two-step code, the audit and the mail are the only fakes.

const T0 = Temporal.Instant.from('2026-12-26T01:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ids: IdGenerator = { next: <K extends string>() => uuid7() as Id<K> };
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigCatalogMarketPolicy(markets);
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const REASON = 'Checked with the guide: plain food.';

describe.each(TEST_MARKETS)('product tax corrections in market %s (database)', (code) => {
  const market = marketOf(code);
  const codes = policy.taxCategoryCodes(market);
  const first = codes[0]!;
  const last = codes.at(-1)!;
  const ADMIN = uuid7() as Id<'Account'>;
  const rules: Record<string, string | null> = {};
  let db: Persistence;
  let owner: Client;
  let corrections: PrismaProductTaxCorrectionStore;
  let categoryId: Id<'Category'>;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    corrections = new PrismaProductTaxCorrectionStore(db.service);
    categoryId = uuid7() as Id<'Category'>;
    // The category gives the first tax category of the Market.
    rules[categoryId] = first;
    await write(() =>
      new PrismaCategoryEditStore(db.service).insert(market, {
        id: categoryId,
        revisionId: uuid7() as Id<'CategoryRevision'>,
        parentId: null,
        slug: `tc-${uuid7().slice(-12)}`,
        texts: [{ locale: 'en', name: 'Tea', shortDescription: null, keywords: [] }],
        seo: { title: null, description: null, noindex: false },
        showInMenu: true,
        authorAccountId: ADMIN,
        now: T0,
      }),
    );
  });
  afterAll(async () => {
    await owner.end();
    await db.close();
  });

  const write = async <T>(work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(market, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const insert = async (table: string, row: Record<string, unknown>) => {
    const columns = Object.keys(row);
    await owner.query(
      `INSERT INTO catalog.${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(row),
    );
  };
  const base = { market_id: market.marketId, tenant_id: market.tenantId };

  /** A published product of a seller (or of the platform) with this tax category. */
  async function product(options: {
    readonly tax: string;
    readonly sellerId?: string | null;
    readonly name?: string;
    readonly draft?: Record<string, unknown>;
  }) {
    const sellerId = options.sellerId === undefined ? uuid7() : options.sellerId;
    const productId = uuid7() as Id<'Product'>;
    const revisionId = uuid7() as Id<'ProductRevision'>;
    const [familyId, familyRevisionId, variantId] = [uuid7(), uuid7(), uuid7()];
    const at = T0.toString();
    await insert('attribute_families', {
      ...{ id: familyId, ...base, code: `f-${uuid7().slice(-10)}`, status: 'active' },
      ...{ created_by_kind: 'seed', version: 1, created_at: at },
    });
    await insert('attribute_family_revisions', {
      ...{ id: familyRevisionId, ...base, family_id: familyId, revision_no: 1, groups: '[]' },
      ...{ author_kind: 'seed', created_at: at },
    });
    const productCode = `R${uuid7().replaceAll('-', '').slice(-12).toUpperCase()}`;
    await insert('products', {
      ...{ id: productId, ...base, scope: sellerId === null ? 'PLATFORM' : 'SELLER' },
      ...{ owner_seller_id: sellerId, created_by_seller_id: sellerId, type_code: 'simple' },
      ...{ variant_model: 'single', family_code: 'default', product_code: productCode },
      ...{ status: 'draft', own_brand: false, last_changed_at: at, version: 1, created_at: at },
    });
    const revision = (id: string, no: number, name: string) =>
      insert('product_revisions', {
        ...{ id, ...base, product_id: productId, revision_no: no, type_code: 'simple' },
        ...{ revision_kind: 'submission', base_revision_id: null, reverted_from_revision_id: null },
        ...{ family_revision_id: familyRevisionId, definition_revision_ids: [] },
        ...{ tax_category_code: options.tax, attribute_values: '{}', field_provenance: null },
        ...{ sensitive: false, sensitive_reasons: [], content_schema_version: 1 },
        ...{ content_hash: `sha256:${'c'.repeat(64)}`, author_kind: 'admin' },
        ...{ author_account_id: uuid7(), acting_admin_account_id: null, submitted_at: at },
      }).then(() =>
        insert('product_revision_texts', {
          ...{ ...base, revision_id: id, locale: policy.locales(market).default, name },
          ...{ short_description: null, description: null },
        }),
      );
    await revision(revisionId, 1, options.name ?? 'Loose tea');
    await insert('product_variants', {
      ...{ id: variantId, ...base, product_id: productId, variant_model: 'single', variant_no: 1 },
      ...{ state: 'published', created_at: at, published_at: at },
    });
    await insert('product_revision_variants', {
      ...{ ...base, revision_id: revisionId, variant_id: variantId, product_id: productId },
      ...{ position: 0, option_key: '', option_values: '{}', labels: '{}' },
    });
    await insert('product_revision_categories', {
      ...{ ...base, revision_id: revisionId, category_id: categoryId, position: 0 },
      is_primary: true,
    });
    const publish = (id: string) =>
      owner.query(
        `UPDATE catalog.products SET status = 'published', published_revision_id = $3,
                version = version + 1
          WHERE market_id = $1 AND id = $2`,
        [market.marketId, productId, id],
      );
    await publish(revisionId);
    if (options.draft !== undefined) {
      await write(() =>
        new PrismaWorkingCopyRepository(db.service).save(market, {
          productId,
          content: options.draft!,
          contentSchemaVersion: 1,
          baseRevisionId: revisionId,
          lastSavedAt: T0,
          lastSavedByAccountId: uuid7() as Id<'Account'>,
        }),
      );
    }
    return { productId, revisionId, productCode, sellerId, revision, publish };
  }

  function setup() {
    const clock = new FixedClock(T0);
    const stepUp = new MemoryStepUp();
    const audits: AuditEntry[] = [];
    const mails: MailMessage[] = [];
    const failing = { mail: false, auditOf: '' };
    const audit = {
      record: (_c: CallContext, entry: AuditEntry) => {
        if (entry.targetId === failing.auditOf) return Promise.reject(new Error('audit down'));
        audits.push(entry);
        return Promise.resolve();
      },
    };
    const outbox = new RecordingOutbox();
    const secondAdmin = { rule: () => Promise.resolve({ required: false } as never) };
    const tax = {
      treeReader: new PrismaCategoryTreeReader(db.service),
      taxRules: fixedTaxRules(rules),
      policy,
    };
    const common = { unitOfWork: db.unitOfWork, taxCorrections: corrections, clock, ids };
    const run = new ProductTaxCorrectionsRun(gate, {
      ...common,
      ...tax,
      products: new PrismaProductRepository(db.service),
      revisions: new PrismaProductRevisionRepository(db.service),
      taxAcceptances: new PrismaProductTaxAcceptanceStore(db.service),
      workingCopies: new PrismaWorkingCopyRepository(db.service),
      offers: new PrismaOfferRepository(db.service, ids),
      requests: new PrismaTagReevaluationRequests(db.service),
      outbox,
      audit,
      ownerContacts: { emailOf: (_c, sellerId) => Promise.resolve(`${sellerId}@example.test`) },
      mailSettings: {
        sender: () => ({ address: 'noreply@example.test', name: 'Team' }),
        zone: () => 'UTC',
      },
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      mailTransport: {
        send: (mail: MailMessage) => {
          if (failing.mail) return Promise.reject(new Error('mail down'));
          mails.push(mail);
          return Promise.resolve();
        },
      },
    });
    const admin = (accountId: Id<'Account'> = ADMIN) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId,
          sessionId: uuid7() as Id<'Session'>,
          sellerId: null,
        }),
      );
    const draft = new ProductTaxCorrectionDraft(gate, { ...common, ...tax, secondAdmin });
    const confirm = new ProductTaxCorrectionConfirm(gate, {
      ...common,
      secondAdmin,
      stepUp,
      audit,
    });
    return {
      ...{ clock, stepUp, audits, mails, failing, outbox, admin, confirm },
      prepare: async (input: Record<string, unknown>, accountId?: Id<'Account'>) => {
        const result = await draft.execute(admin(accountId), { reason: REASON, ...input });
        if (!result.ok) throw new Error(result.error.code);
        return result.value;
      },
      confirmed: async (prepared: { draft: { id: string; subject: string } | null }) => {
        stepUp.proofs.add(prepared.draft!.subject);
        const result = await confirm.execute(admin(), { correctionId: prepared.draft!.id });
        if (!result.ok) throw new Error(result.error.code);
        return result.value;
      },
      read: (correctionId: string, accountId?: Id<'Account'>) =>
        new ProductTaxCorrectionRead(gate, common).execute(admin(accountId), { correctionId }),
      turn: async (budgetMs = 60_000) => {
        const result = await run.execute(testCallContext(market, 'system', 'tax-0001'), {
          budgetMs,
        });
        if (!result.ok) throw new Error('refused');
        return result.value;
      },
    };
  }

  const history = (productId: Id<'Product'>) =>
    write(() =>
      new PrismaProductRevisionHistoryReader(db.service).page(market, productId, null, 9),
    );
  const published = async (productId: string) =>
    (
      await owner.query<{ id: string; tax: string; version: number }>(
        `SELECT r.id, r.tax_category_code AS tax, p.version FROM catalog.products p
           JOIN catalog.product_revisions r
             ON r.market_id = p.market_id AND r.id = p.published_revision_id
          WHERE p.market_id = $1 AND p.id = $2`,
        [market.marketId, productId],
      )
    ).rows[0]!;

  it('takes many products to the tax of their category and mails each seller once', async () => {
    const t = setup();
    const seller = uuid7();
    const black = await product({ tax: last, sellerId: seller, name: 'Black tea' });
    const green = await product({ tax: last, sellerId: seller, name: 'Green tea' });
    const other = await product({ tax: last, name: 'Mint tea' });
    const same = await product({ tax: first });
    const platform = await product({ tax: last, sellerId: null });

    const prepared = await t.prepare({
      productIds: [black, green, other, same, platform].map((row) => row.productId),
      target: 'category',
    });
    expect(prepared).toMatchObject({
      products: 3,
      groups: [{ fromTaxCode: last, toTaxCode: first, products: 3 }],
      sellers: 2,
      differ: 0,
      pending: 0,
    });
    expect(prepared.skipped).toHaveLength(2);
    expect(prepared.skipped).toEqual(
      expect.arrayContaining([
        { code: 'tax.unchanged', products: 1 },
        { code: 'product.seller-only', products: 1 },
      ]),
    );
    // Prepared only: no worker takes it, no product changed, and it has no progress to read.
    expect(await t.turn()).toEqual({ ran: false });
    expect(await t.read(prepared.draft!.id)).toMatchObject({
      error: { code: 'tax-correction.not-found' },
    });

    expect(await t.confirmed(prepared)).toMatchObject({ state: 'queued', waiting: 3 });
    expect(await t.turn()).toMatchObject({ outcome: 'done', corrected: 3, skipped: 0, failed: 0 });
    for (const row of [black, green, other]) {
      const now = await published(row.productId);
      expect(now.tax).toBe(first);
      const { records } = await history(row.productId);
      expect(records[0]).toMatchObject({
        revisionId: now.id,
        kind: 'tax-override',
        authorKind: 'admin',
        authorAccountId: ADMIN,
        taxCorrection: { fromTaxCode: last, toTaxCode: first, reason: REASON },
        decision: { outcome: 'published', publishKind: 'admin-authored', decidedByKind: 'admin' },
      });
      expect(t.audits).toContainEqual(
        expect.objectContaining({
          action: 'catalog.product.tax-category-overridden',
          targetId: row.productId,
          before: { revisionId: row.revisionId },
          after: {
            revisionId: now.id,
            correctionId: prepared.draft!.id,
            requestedBy: ADMIN,
            differenceAccepted: false,
          },
        }),
      );
    }
    expect((await published(platform.productId)).tax).toBe(last);

    expect(t.mails).toHaveLength(2);
    const mail = t.mails.find((sent) => sent.to === `${seller}@example.test`)!;
    expect(mail.subject).toBe('We corrected the tax category of 2 of your products');
    expect(mail.text).toContain(`Black tea (${black.productCode})`);
    expect(mail.text).toContain(`Green tea (${green.productCode})`);
    expect(mail.text).not.toContain('Mint tea');
    expect(JSON.stringify(t.mails)).not.toContain(REASON);
    expect(await t.read(prepared.draft!.id)).toMatchObject({
      value: { state: 'done', waiting: 0, corrected: 3, failed: 0, skipped: [] },
    });
    expect(await t.read(prepared.draft!.id, uuid7() as Id<'Account'>)).toMatchObject({
      error: { code: 'tax-correction.not-found' },
    });
    expect(await t.turn()).toEqual({ ran: false });
  });

  it('accepts the difference it makes, and only for the category value the admin saw', async () => {
    const t = setup();
    const one = await product({ tax: first });
    const two = await product({ tax: first });
    const run = async (productId: string, between: () => void) => {
      const prepared = await t.prepare({
        productIds: [productId],
        target: 'tax-category',
        taxCategoryCode: last,
      });
      expect(prepared).toMatchObject({ products: 1, differ: 1 });
      await t.confirmed(prepared);
      between();
      expect(await t.turn()).toMatchObject({ corrected: 1 });
    };
    await run(one.productId, () => undefined);
    await run(two.productId, () => (rules[categoryId] = last));
    rules[categoryId] = first;
    const rows = await owner.query(
      `SELECT product_id, tax_category_code, category_tax_code, reason, source, accepted_by
         FROM catalog.product_tax_acceptances WHERE market_id = $1 AND product_id = ANY($2)`,
      [market.marketId, [one.productId, two.productId]],
    );
    expect(rows.rows).toEqual([
      {
        product_id: one.productId,
        tax_category_code: last,
        category_tax_code: first,
        reason: REASON,
        source: 'correction',
        accepted_by: ADMIN,
      },
    ]);
  });

  it("moves the seller's draft with it only while the draft holds the replaced value", async () => {
    const t = setup();
    const follows = await product({ tax: last, draft: { taxCategoryCode: last, taxReason: 'x' } });
    const own = await product({ tax: last, draft: { taxCategoryCode: first, name: 'New' } });
    await t.confirmed(
      await t.prepare({ productIds: [follows.productId, own.productId], target: 'category' }),
    );
    await t.turn();
    const copy = (id: Id<'Product'>) =>
      write(() => new PrismaWorkingCopyRepository(db.service).find(market, id));
    expect(await copy(follows.productId)).toMatchObject({
      content: { taxCategoryCode: first },
      baseRevisionId: (await published(follows.productId)).id,
    });
    expect((await copy(follows.productId))!.content).not.toHaveProperty('taxReason');
    expect(await copy(own.productId)).toMatchObject({
      content: { taxCategoryCode: first, name: 'New' },
      baseRevisionId: own.revisionId,
    });
  });

  it('leaves out a product published again since, and goes on after one that fails', async () => {
    const t = setup();
    const changed = await product({ tax: last });
    const failed = await product({ tax: last });
    const good = await product({ tax: last });
    const prepared = await t.prepare({
      productIds: [changed.productId, failed.productId, good.productId],
      target: 'category',
    });
    const newer = uuid7();
    await changed.revision(newer, 2, 'Renamed');
    await changed.publish(newer);
    t.failing.auditOf = failed.productId;
    await t.confirmed(prepared);
    const pending = { outcome: 'products-pending', failed: 0 };
    expect(await t.turn()).toMatchObject({ ...pending, corrected: 1, skipped: 1 });
    // Tried again in the next turns, a lease apart; the mail to the other seller waits for the end.
    for (let turn = 2; turn < TAX_CORRECTION_ATTEMPTS; turn += 1) {
      expect(await t.turn()).toEqual({ ran: false });
      t.clock.set(t.clock.now().add({ minutes: 3 }));
      expect(await t.turn()).toMatchObject({ ...pending, corrected: 0 });
    }
    expect(t.mails).toEqual([]);
    t.clock.set(t.clock.now().add({ minutes: 3 }));
    expect(await t.turn()).toMatchObject({ outcome: 'done', corrected: 0, failed: 1 });
    expect(t.mails).toHaveLength(1);
    expect(await published(changed.productId)).toMatchObject({ id: newer, tax: last });
    // The failed unit left nothing behind.
    expect(await published(failed.productId)).toMatchObject({ id: failed.revisionId, tax: last });
    expect((await history(failed.productId)).total).toBe(1);
    expect(await t.read(prepared.draft!.id)).toMatchObject({
      value: {
        corrected: 1,
        failed: 1,
        skipped: [{ code: 'product.changed', products: 1 }],
      },
    });
  });

  it('corrects a product in a later turn when another transaction held it', async () => {
    const t = setup();
    const held = await product({ tax: last });
    await t.confirmed(await t.prepare({ productIds: [held.productId], target: 'category' }));
    await owner.query('BEGIN');
    try {
      await owner.query('SELECT 1 FROM catalog.products WHERE id = $1 FOR UPDATE', [
        held.productId,
      ]);
      expect(await t.turn()).toMatchObject({ outcome: 'products-pending', failed: 0 });
    } finally {
      await owner.query('ROLLBACK');
    }
    t.clock.set(T0.add({ minutes: 3 }));
    expect(await t.turn()).toMatchObject({ outcome: 'done', corrected: 1 });
    expect(await published(held.productId)).toMatchObject({ tax: first });
  }, 30_000);

  it('publishes nothing when the stored batch is not what was confirmed', async () => {
    const t = setup();
    const one = await product({ tax: last });
    const prepared = await t.prepare({ productIds: [one.productId], target: 'category' });
    await t.confirmed(prepared);
    // Written past the application, which has no grant for it.
    await owner.query(
      `UPDATE catalog.product_tax_correction_items SET category_tax_code = NULL
        WHERE correction_id = $1`,
      [prepared.draft!.id],
    );
    expect(await t.turn()).toMatchObject({ outcome: 'done', corrected: 0, failed: 1 });
    expect(await published(one.productId)).toMatchObject({ id: one.revisionId, tax: last });
    expect(t.mails).toEqual([]);
  });

  it("removes the admin's earlier draft and the drafts out of date, nothing else", async () => {
    const t = setup();
    const one = await product({ tax: last });
    const input = { productIds: [one.productId], target: 'category' };
    const stored = async (id: string) =>
      (await owner.query(`SELECT 1 FROM catalog.product_tax_corrections WHERE id = $1`, [id]))
        .rowCount === 1;
    const queued = (await t.prepare(input)).draft!;
    await t.confirmed({ draft: queued });
    const earlier = (await t.prepare(input)).draft!.id;
    const someone = uuid7() as Id<'Account'>;
    const another = (await t.prepare(input, someone)).draft!.id;
    expect(await stored(earlier)).toBe(true);
    const newest = (await t.prepare(input)).draft!.id;
    const kept = async () => [await stored(earlier), await stored(another), await stored(newest)];
    expect(await kept()).toEqual([false, true, true]);
    t.clock.set(T0.add({ minutes: 31 }));
    await t.prepare(input, uuid7() as Id<'Account'>);
    expect(await kept()).toEqual([false, false, false]);
    expect(await stored(queued.id)).toBe(true);
    await t.turn();
  });

  it('gives a batch to one runner, also when its lease was renewed in between', async () => {
    const t = setup();
    const one = await product({ tax: last });
    await t.confirmed(await t.prepare({ productIds: [one.productId], target: 'category' }));
    const [holder, late] = [uuid7(), uuid7()];
    const at = (minutes: number) => T0.add({ minutes });
    const batch = await write(() => corrections.claim(market, holder, T0, at(2)));
    expect(batch).not.toBeNull();
    expect(await write(() => corrections.renew(market, batch!.id, holder, at(10)))).toBe(true);
    expect(await write(() => corrections.claim(market, late, at(3), at(5)))).toBeNull();
    expect(await write(() => corrections.renew(market, batch!.id, late, at(20)))).toBe(false);
    t.clock.set(at(11));
    expect(await t.turn()).toMatchObject({ outcome: 'done', corrected: 1 });
  });

  it('goes on after a stopped turn, and tries a mail again until it is given up', async () => {
    const t = setup();
    const one = await product({ tax: last });
    await t.confirmed(await t.prepare({ productIds: [one.productId], target: 'category' }));
    expect(await t.turn(0)).toMatchObject({ outcome: 'budget', corrected: 0 });
    // Its lease still holds; a turn after it ran out takes the batch over.
    expect(await t.turn()).toEqual({ ran: false });
    t.failing.mail = true;
    const outcomes: string[] = [];
    for (let turn = 0; turn < 5; turn += 1) {
      t.clock.set(t.clock.now().add({ minutes: 45 }));
      const ran = await t.turn();
      if (ran.ran) outcomes.push(ran.outcome);
    }
    expect(outcomes).toEqual([...Array<string>(4).fill('notices-pending'), 'done']);
    expect((await history(one.productId)).total).toBe(2);
  });

  it('needs the code of exactly this batch, its own admin and a fresh, untouched draft', async () => {
    const t = setup();
    const one = await product({ tax: last });
    const prepare = (accountId?: Id<'Account'>) =>
      t.prepare({ productIds: [one.productId], target: 'category' }, accountId);
    const colleague = uuid7() as Id<'Account'>;
    const prepared = await prepare();
    const { id, subject } = prepared.draft!;
    const confirm = (context: CallContext, correctionId = id) =>
      t.confirm.execute(context, { correctionId });
    expect(subject).toMatch(new RegExp(`^${id}:1:[0-9a-f]{64}$`));

    // The code of another batch.
    t.stepUp.proofs.add((await prepare(colleague)).draft!.subject);
    expect(await confirm(t.admin())).toMatchObject({ error: { code: 'second-factor.required' } });
    t.stepUp.proofs.add(subject);
    const notFound = { error: { code: 'tax-correction.not-found' } };
    expect(await confirm(t.admin(uuid7() as Id<'Account'>))).toMatchObject(notFound);

    // Another content than the prepared one, even with a code: written past the application.
    const touched = (await prepare(colleague)).draft!;
    await owner.query(
      `UPDATE catalog.product_tax_correction_items SET category_tax_code = NULL
        WHERE market_id = $1 AND correction_id = $2`,
      [market.marketId, touched.id],
    );
    t.stepUp.proofs.add(touched.subject);
    expect(await confirm(t.admin(colleague), touched.id)).toMatchObject(notFound);

    t.clock.set(T0.add({ minutes: 31 }));
    expect(await confirm(t.admin())).toMatchObject(notFound);
    t.clock.set(T0.add({ minutes: 30 }));
    expect(await confirm(t.admin())).toMatchObject({ value: { state: 'queued' } });
    // A second press finds no draft.
    t.stepUp.proofs.add(subject);
    expect(await confirm(t.admin())).toMatchObject(notFound);
    expect(t.audits.map((entry) => entry.action)).toEqual([
      'catalog.product-tax-correction.confirmed',
    ]);
    await t.turn();
  });

  it('stays in its Market and is never deleted, reworded or reopened', async () => {
    const t = setup();
    const one = await product({ tax: last });
    const prepared = await t.prepare({ productIds: [one.productId], target: 'category' });
    const id = prepared.draft!.id as Id<'ProductTaxCorrection'>;
    const other = marketOf(otherMarketOf(code));
    const store: ProductTaxCorrectionStore = corrections;
    const elsewhere = await db.unitOfWork.run(other, async () =>
      ok([await store.find(other, id), await store.products(other, [one.productId])]),
    );
    expect(elsewhere).toMatchObject({ value: [null, []] });
    await t.confirmed(prepared);
    // A confirmed batch does not become a draft again, so it cannot be deleted that way either.
    await expect(
      owner.query(
        `UPDATE catalog.product_tax_corrections SET state = 'draft', confirmed_at = NULL
          WHERE id = $1`,
        [id],
      ),
    ).rejects.toThrow('append-only');
    await t.turn();
    for (const [table, key] of [
      ['product_tax_corrections', 'id'],
      ['product_tax_correction_items', 'correction_id'],
    ]) {
      await expect(
        owner.query(`DELETE FROM catalog.${table} WHERE ${key} = $1`, [id]),
      ).rejects.toThrow();
    }
    await expect(
      owner.query(`UPDATE catalog.product_tax_corrections SET reason = $2 WHERE id = $1`, [
        id,
        'Another reason, later.',
      ]),
    ).rejects.toThrow();
    // What became of a product is written once, and a confirmed batch gets no further product.
    await expect(
      owner.query(
        `UPDATE catalog.product_tax_correction_items
            SET state = 'waiting', revision_id = NULL, handled_at = NULL,
                seller_notified_at = NULL WHERE correction_id = $1`,
        [id],
      ),
    ).rejects.toThrow('append-only');
    const extra = await product({ tax: last });
    await expect(
      insert('product_tax_correction_items', {
        ...{ ...base, correction_id: id, product_id: extra.productId, seller_id: extra.sellerId },
        ...{ from_revision_id: extra.revisionId, from_tax_code: last, to_tax_code: first },
        state: 'waiting',
      }),
    ).rejects.toThrow('only a draft gets or loses items');
  });
});
