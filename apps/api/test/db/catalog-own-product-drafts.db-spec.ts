import { Temporal, ok, uuidV7 } from '@mondapac/shared-kernel';
import type { CallContext, Id, PendingEvent } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import sharp from 'sharp';
import type { CheckClaimText } from '../../src/modules/catalog/application/claim-text/check-claim-text.service';
import type { AttributeRepository } from '../../src/modules/catalog/application/ports/attribute.repository';
import type { CatalogMarketPolicy } from '../../src/modules/catalog/application/ports/catalog-market-policy';
import type { ProductRepository } from '../../src/modules/catalog/application/ports/product.repository';
import { SaveWorkingCopy } from '../../src/modules/catalog/application/working-copy/save-working-copy.service';
import { OwnProductCreate } from '../../src/modules/catalog/application/use-cases/own-product-create.use-case';
import { OwnProductDelete } from '../../src/modules/catalog/application/use-cases/own-product-delete.use-case';
import { OwnProductImageDelete } from '../../src/modules/catalog/application/use-cases/own-product-image-delete.use-case';
import { OwnProductImageUpload } from '../../src/modules/catalog/application/use-cases/own-product-image-upload.use-case';
import { Product } from '../../src/modules/catalog/domain/product';
import { simpleProductType } from '../../src/modules/catalog/domain/product-types/simple';
import { PrismaOfferRepository } from '../../src/modules/catalog/infrastructure/prisma-offer.repository';
import { PrismaProductImageRepository } from '../../src/modules/catalog/infrastructure/prisma-product-image.repository';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import { PrismaOfferSellUnitRepository } from '../../src/modules/catalog/infrastructure/prisma-offer-sell-unit.repository';
import { PrismaWorkingCopyRepository } from '../../src/modules/catalog/infrastructure/prisma-working-copy.repository';
import { SharpImageProcessor } from '../../src/modules/catalog/infrastructure/sharp-image-processor';
import type { AuthorisationCheck } from '../../src/platform/authz';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { MemoryObjectStore } from '../../src/platform/storage/disk-object-store';
import { draftingAnswers } from '../support/seller-drafting-fake';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';

// Product drafts of a seller that is not approved yet (ADR-0071 decision 2) on PostgreSQL, for both
// Market fixtures: the cap holds against creates that run at the same time, and a delete takes the
// Offer and the photos along and frees the place and the SKU.

const T0 = Temporal.Instant.from('2026-12-25T00:00:00Z');
const CAP = 3;
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ids = { next: <K extends string>() => uuid7() as Id<K> };
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(
  new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)),
  admitAll,
);

describe.each(TEST_MARKETS)('product drafts before approval in market %s (database)', (code) => {
  const market = marketOf(code);
  const clock = new FixedClock(T0);
  let persistence: Persistence;
  let products: PrismaProductRepository;
  let offers: PrismaOfferRepository;
  let images: PrismaProductImageRepository;
  let copies: PrismaWorkingCopyRepository;
  let sellUnits: PrismaOfferSellUnitRepository;
  let store: MemoryObjectStore;
  let events: PendingEvent[];
  let seller: Id<'Seller'>;
  const outbox = {
    append: (_context: unknown, pending: readonly PendingEvent[]) => {
      events.push(...pending);
      return Promise.resolve();
    },
  };

  beforeAll(() => {
    persistence = createPersistence();
    products = new PrismaProductRepository(persistence.service);
    offers = new PrismaOfferRepository(persistence.service, ids);
    images = new PrismaProductImageRepository(persistence.service);
    copies = new PrismaWorkingCopyRepository(persistence.service);
    sellUnits = new PrismaOfferSellUnitRepository(persistence.service, ids);
    store = new MemoryObjectStore();
  });
  afterAll(() => persistence.close());
  beforeEach(() => {
    events = [];
    seller = ids.next<'Seller'>();
  });

  const as = (sellerId: Id<'Seller'>): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId,
      }),
    );
  const policy = {
    sellerCanCreateProduct: () => Promise.resolve(true),
    productTypes: () => ['simple'],
    defaultFamily: () => 'default',
    conditions: () => ['new'],
    locales: () => ({ default: 'en', supported: ['en'] }),
    maxProductsBeforeApproval: () => CAP,
  } as unknown as CatalogMarketPolicy;
  const save = { reserveSaves: () => Promise.resolve(null) };

  const creator = (eligible = false) =>
    new OwnProductCreate(gate, {
      unitOfWork: persistence.unitOfWork,
      products,
      offers,
      check: { execute: () => Promise.resolve(ok([])) } as unknown as CheckClaimText,
      attributes: { loadSchema: () => Promise.resolve({}) } as unknown as AttributeRepository,
      eligibility: { isEligible: () => Promise.resolve(eligible) },
      drafting: draftingAnswers(eligible ? 'approved' : 'drafting'),
      allowedTypes: { allowedFor: () => Promise.resolve('all') },
      save,
      policy,
      contentFilter: { isBlocked: () => false },
      productTypes: () => simpleProductType,
      outbox,
      clock,
      ids,
    });
  const create = (sku: string, sellerId = seller, eligible = false) =>
    creator(eligible).execute(as(sellerId), {
      typeCode: 'simple',
      sellerSku: sku,
      conditionCode: 'new',
      description: {},
    });
  const deleter = (
    repository: ProductRepository = products,
    drafting: Parameters<typeof draftingAnswers>[0] = 'drafting',
  ) =>
    new OwnProductDelete(gate, {
      unitOfWork: persistence.unitOfWork,
      products: repository,
      offers,
      offerFinder: offers,
      workingCopies: copies,
      sellUnits,
      images,
      objectStore: store,
      drafting: draftingAnswers(drafting),
      outbox,
      clock,
    });
  const read = async <T>(work: () => Promise<T>): Promise<T> => {
    const result = await persistence.unitOfWork.run(market, async () => ok(await work()), {
      readOnly: true,
    });
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const created = async (sku: string): Promise<{ productId: string; offerId: string }> => {
    const result = await create(sku);
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };

  it('never passes the cap, however many creates run at once, and counts each seller alone', async () => {
    const results = await Promise.all(
      Array.from({ length: CAP + 5 }, (_, index) => create(`SKU-${index}`)),
    );
    expect(results.filter((result) => result.ok)).toHaveLength(CAP);
    for (const result of results) {
      if (!result.ok) {
        expect(result.error).toEqual({ code: 'product.before-approval-limit', max: CAP });
      }
    }
    expect(await read(() => products.countOfSeller(market, seller))).toBe(CAP);

    expect((await create('SKU-1', ids.next<'Seller'>())).ok).toBe(true);
    // Approval ends the limit.
    expect((await create('SKU-APPROVED', seller, true)).ok).toBe(true);
  });

  it('deletes a draft with its Offer and photos, and frees its place and its SKU', async () => {
    const drafts: { productId: string; offerId: string }[] = [];
    for (let index = 0; index < CAP; index += 1) drafts.push(await created(`SKU-${index}`));
    const [first] = drafts;
    const upload = await new OwnProductImageUpload(gate, {
      unitOfWork: persistence.unitOfWork,
      products,
      images,
      objectStore: store,
      imageProcessor: new SharpImageProcessor(),
      eligibility: { isEligible: () => Promise.resolve(false) },
      drafting: draftingAnswers('drafting'),
      save,
      clock,
      ids,
    }).execute(as(seller), {
      productId: first!.productId,
      data: (
        await sharp({ create: { width: 600, height: 400, channels: 3, background: '#1a7a5a' } })
          .png()
          .toBuffer()
      ).toString('base64'),
    });
    expect(upload.ok).toBe(true);
    const productId = first!.productId as Id<'Product'>;
    const [photo] = await read(() => images.list(market, productId));
    const file = photo!.renditions[0]!.objectKey;
    expect(await store.get(file)).not.toBeNull();

    // Another seller, and a seller the contract closed, delete nothing.
    expect(await deleter().execute(as(ids.next<'Seller'>()), { productId })).toEqual({
      ok: false,
      error: { code: 'product.not-found' },
    });
    expect(await deleter(products, 'closed').execute(as(seller), { productId })).toEqual({
      ok: false,
      error: { code: 'seller.not-eligible' },
    });
    expect((await create('SKU-9')).ok).toBe(false);

    events = [];
    expect(await deleter().execute(as(seller), { productId })).toEqual(ok({ deleted: true }));
    expect(events.map((event) => event.type).sort()).toEqual([
      'catalog.offer-deleted.v1',
      'catalog.variant-removed.v1',
    ]);
    const product = await read(() => products.findById(market, productId));
    expect(product?.state.status).toBe('discarded');
    const offer = await read(() => offers.findById(market, first!.offerId as Id<'Offer'>));
    expect(offer?.state.status ?? 'deleted').toBe('deleted');
    expect(await read(() => images.list(market, productId))).toEqual([]);
    expect(await store.get(file)).toBeNull();

    // Gone for good: the second delete finds nothing, and the place and the SKU are free.
    expect(await deleter().execute(as(seller), { productId })).toMatchObject({
      error: { code: 'product.not-found' },
    });
    expect((await create('SKU-0')).ok).toBe(true);
    expect((await create('SKU-10')).ok).toBe(false);
  });

  /** The real save, whose read of the product may wait for something else to happen first. */
  const saver = (afterRead: () => Promise<void> = () => Promise.resolve()) => {
    const reading = Object.create(products) as ProductRepository;
    reading.findById = async (m, id) => {
      const product = await products.findById(m, id);
      await afterRead();
      return product;
    };
    return new SaveWorkingCopy({
      unitOfWork: persistence.unitOfWork,
      products: reading,
      workingCopies: copies,
      policy: { maxVariantsPerProduct: () => 3 },
      outbox,
      clock,
      ids,
    } as unknown as ConstructorParameters<typeof SaveWorkingCopy>[0]);
  };
  const saveDraft = async (
    { productId, variantIds }: { productId: string; variantIds: readonly Id<'Variant'>[] },
    via = saver(),
  ) =>
    via.execute(
      as(seller),
      { productId: productId as Id<'Product'>, content: { texts: {} }, variantIds },
      { savesReserved: true },
    );
  const copyOf = (productId: string) => read(() => copies.find(market, productId as Id<'Product'>));

  it('deletes the draft content, and a save that read the product before does not bring it back', async () => {
    const result = await create('SKU-COPY');
    if (!result.ok) throw new Error(result.error.code);
    const product = result.value;
    expect(await saveDraft(product)).toMatchObject({ ok: true });
    expect(await copyOf(product.productId)).not.toBeNull();

    // The late save reads the product, then waits until the delete has committed.
    let wasRead!: () => void;
    const hasRead = new Promise<void>((resolve) => (wasRead = resolve));
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const late = saveDraft(
      product,
      saver(() => {
        wasRead();
        return held;
      }),
    );
    await Promise.race([hasRead, late]);
    expect(await deleter().execute(as(seller), { productId: product.productId })).toEqual(
      ok({ deleted: true }),
    );
    release();
    expect(await late).toEqual({ ok: false, error: { code: 'conflict.stale' } });
    expect(await copyOf(product.productId)).toBeNull();
  });

  it('frees the variant SKUs of the deleted Offer', async () => {
    const made = async (sku: string) => {
      const result = await create(sku);
      if (!result.ok) throw new Error(result.error.code);
      return result.value;
    };
    const nameSize = async (product: Awaited<ReturnType<typeof made>>) => {
      const written = await persistence.unitOfWork.run(market, async () =>
        ok(
          await sellUnits.save(
            market,
            {
              id: product.offerId as Id<'Offer'>,
              sellerId: seller,
              productId: product.productId as Id<'Product'>,
            },
            [
              {
                variantId: product.variantIds[0] as Id<'Variant'>,
                variantSku: 'TEE-S',
                selling: true,
              },
            ],
            T0,
          ),
        ),
      );
      if (!written.ok) throw new Error('unit failed');
      return written.value.refusal;
    };
    const first = await made('TEE');
    expect(await nameSize(first)).toBeNull();
    expect(await deleter().execute(as(seller), { productId: first.productId })).toEqual(
      ok({ deleted: true }),
    );
    expect(await nameSize(await made('TEE'))).toBeNull();
  });

  it('never deletes a product that was submitted once, also of an approved seller', async () => {
    const { productId } = await created('SKU-SENT');
    const sent = Object.create(products) as ProductRepository;
    sent.findById = async (m, id) => {
      const product = await products.findById(m, id);
      return product === null
        ? null
        : Product.restore({ ...product.state, status: 'unpublished' as const });
    };
    expect(await deleter(sent, 'approved').execute(as(seller), { productId })).toEqual({
      ok: false,
      error: { code: 'product.not-a-draft' },
    });
    expect(
      await read(async () => (await products.findById(market, productId as Id<'Product'>))?.state),
    ).toMatchObject({ status: 'draft' });
  });

  it('removes a photo while drafting, and keeps it when the contract is closed', async () => {
    const remove = (drafting: Parameters<typeof draftingAnswers>[0]) =>
      new OwnProductImageDelete(gate, {
        unitOfWork: persistence.unitOfWork,
        products,
        images,
        objectStore: store,
        drafting: draftingAnswers(drafting),
      }).execute(as(seller), { productId: uuid7(), imageId: uuid7() });
    expect(await remove('closed')).toMatchObject({ error: { code: 'seller.not-eligible' } });
    expect(await remove('drafting')).toMatchObject({ error: { code: 'image.not-found' } });
  });
});
