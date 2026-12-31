import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { AuditEntry, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import sharp from 'sharp';
import type { ObjectStore } from '../../src/platform/storage/object-store';
import { readMark } from '../../src/platform/images/invisible-mark';
import type { AuthorisationCheck } from '../../src/platform/authz';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { MemoryObjectStore } from '../../src/platform/storage/disk-object-store';
import type { ImageProcessor } from '../../src/modules/catalog/application/ports/image-processor';
import {
  STUDIO_ENGINE_VERSION,
  type PhotoStudioRepository,
  type StudioSettings,
} from '../../src/modules/catalog/application/ports/photo-studio.repository';
import { ProductImageForceOriginal } from '../../src/modules/catalog/application/use-cases/product-image-force-original.use-case';
import { ProductImageStudioReprocess } from '../../src/modules/catalog/application/use-cases/product-image-studio-reprocess.use-case';
import { OwnProductImageDelete } from '../../src/modules/catalog/application/use-cases/own-product-image-delete.use-case';
import { OwnProductImageList } from '../../src/modules/catalog/application/use-cases/own-product-image-list.use-case';
import { OwnProductImageStudioChoice } from '../../src/modules/catalog/application/use-cases/own-product-image-studio-choice.use-case';
import { OwnProductImageRemoveBackground } from '../../src/modules/catalog/application/use-cases/own-product-image-remove-background.use-case';
import { OwnPhotoStudioQuotaRead } from '../../src/modules/catalog/application/use-cases/own-photo-studio-quota.use-case';
import { OwnProductImageRead } from '../../src/modules/catalog/application/use-cases/own-product-image-read.use-case';
import { ProductImageAdminRead } from '../../src/modules/catalog/application/use-cases/product-image-admin-read.use-case';
import { OwnProductImageUpload } from '../../src/modules/catalog/application/use-cases/own-product-image-upload.use-case';
import { ProductImageTakeDown } from '../../src/modules/catalog/application/use-cases/product-image-take-down.use-case';
import {
  RunPhotoStudioJob,
  studioObjectKey,
} from '../../src/modules/catalog/application/use-cases/run-photo-studio-job.use-case';
import { SweepOrphanImageFiles } from '../../src/modules/catalog/application/use-cases/sweep-orphan-image-files.use-case';
import type { SaveWorkingCopy } from '../../src/modules/catalog/application/working-copy/save-working-copy.service';
import { Product } from '../../src/modules/catalog/domain/product';
import { simpleProductType } from '../../src/modules/catalog/domain/product-types/simple';
import type { PhotoStudioJobStore } from '../../src/modules/catalog/application/ports/photo-studio-job.store';
import type { SellerCutoutGrant } from '../../src/modules/catalog/application/ports/photo-studio-entitlements';
import { PrismaPhotoStudioJobStore } from '../../src/modules/catalog/infrastructure/prisma-photo-studio-job.store';
import { PrismaSellerPhotoStudioReader } from '../../src/modules/catalog/infrastructure/prisma-seller-photo-studio.reader';
import { PrismaPhotoMarkReader } from '../../src/modules/catalog/infrastructure/prisma-photo-mark.reader';
import { RegistryMarketDayCalendar } from '../../src/modules/catalog/infrastructure/registry-market-day-calendar';
import { PrismaPhotoStudioRepository } from '../../src/modules/catalog/infrastructure/prisma-photo-studio.repository';
import { PrismaProductImageRepository } from '../../src/modules/catalog/infrastructure/prisma-product-image.repository';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import { SharpImageProcessor } from '../../src/modules/catalog/infrastructure/sharp-image-processor';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { testDatabaseUrl } from './test-database';
import { draftingAnswers } from '../support/seller-drafting-fake';

// Photo studio phase 1a on PostgreSQL, for both Market fixtures: the private master of a photo, the
// versioned settings and the job queue. The settings rows this file writes are all `enabled = false`
// (a row is never removed), so no other spec's upload ever gets a master; the studio is switched on
// for these uploads by a wrapper that answers a settings version this file owns.

const T0 = Temporal.Instant.from('2026-12-09T00:00:00Z');
const clock = new FixedClock(T0);
let sequence = 0;
const SELLER = '01990000-0000-7000-8000-00000000d001' as Id<'Seller'>;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);

const photo = async (width = 900, height = 600): Promise<string> =>
  (
    await sharp({ create: { width, height, channels: 3, background: '#336699' } })
      .withExif({ IFD0: { Copyright: 'secret-owner' } })
      .jpeg()
      .toBuffer()
  ).toString('base64');

/** A detailed picture (seeded noise in blocks), so its fingerprint is not plain (photo studio 3e). */
const textured = async (seed: number, width = 640, height = 480): Promise<string> => {
  const block = 40;
  const raw = Buffer.alloc(width * height * 3);
  let state = seed;
  const shades: number[] = [];
  for (let i = 0; i < Math.ceil(width / block) * Math.ceil(height / block); i += 1) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    shades.push(30 + (state % 190));
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const shade =
        shades[Math.floor(y / block) * Math.ceil(width / block) + Math.floor(x / block)]!;
      const i = (y * width + x) * 3;
      raw[i] = shade;
      raw[i + 1] = shade;
      raw[i + 2] = shade;
    }
  }
  return (
    await sharp(raw, { raw: { width, height, channels: 3 } })
      .jpeg({ quality: 92 })
      .toBuffer()
  ).toString('base64');
};

/** A studio set of a test photo (no zoom: smaller than large's box): 4 squares x 3 formats + the og JPEG (3f). */
const STUDIO_FILES = 13;

describe.each(TEST_MARKETS)('photo studio base in market %s (database integration)', (code) => {
  const market = marketOf(code);
  const base = { market_id: market.marketId, tenant_id: market.tenantId };
  // A version no other row of this Market has; every row this file writes is switched off.
  const OWN_VERSION = 1_000_000 + Math.floor(Math.random() * 1_000_000);
  let persistence: Persistence;
  let app: Client;
  let products: PrismaProductRepository;
  let images: PrismaProductImageRepository;
  let studio: PrismaPhotoStudioRepository;
  let store: MemoryObjectStore;
  let studioOn: boolean;
  let upload: OwnProductImageUpload;
  let importUpload: OwnProductImageUpload;
  let draftingUpload: OwnProductImageUpload;
  let remove: OwnProductImageDelete;
  let takeDown: ProductImageTakeDown;
  let sweepFiles: SweepOrphanImageFiles;
  let runJob: RunPhotoStudioJob;
  let runFlaky: RunPhotoStudioJob;
  let putFailures = 0;
  const workerClock = new FixedClock(T0);

  const inUnit = <T>(work: () => Promise<T>): Promise<T> =>
    persistence.unitOfWork
      .run(market, async () => ({ ok: true as const, value: await work() }))
      .then((result) => {
        if (!result.ok) throw new Error('unit failed');
        return result.value;
      });

  const sellerContext = (sellerId: Id<'Seller'> = SELLER) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: uuid7() as Id<'Account'>,
        sessionId: uuid7() as Id<'Session'>,
        sellerId,
      }),
    );

  async function newProduct(sellerId: Id<'Seller'> = SELLER): Promise<Product> {
    const created = Product.create({
      id: uuid7() as Id<'Product'>,
      marketId: market.marketId,
      scope: 'SELLER',
      sellerId,
      handler: simpleProductType,
      familyCode: 'default',
      productCode: `X${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`,
      variantId: uuid7() as Id<'Variant'>,
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    await inUnit(() => products.add(market, created.value));
    return created.value;
  }

  /** The rows of a first revision of the product, so that it can be published. */
  async function revisionOf(productId: Id<'Product'>): Promise<string> {
    const [familyId, familyRevisionId, revisionId] = [uuid7(), uuid7(), uuid7()];
    const scope = [market.marketId, market.tenantId];
    await app.query(
      `INSERT INTO catalog.attribute_families
         (id, market_id, tenant_id, code, status, created_by_kind, version, created_at)
       VALUES ($1, $2, $3, $4, 'active', 'seed', 1, $5)`,
      [familyId, ...scope, `f-${familyId.slice(-10)}`, T0.toString()],
    );
    await app.query(
      `INSERT INTO catalog.attribute_family_revisions
         (id, market_id, tenant_id, family_id, revision_no, groups, author_kind, created_at)
       VALUES ($1, $2, $3, $4, 1, '[]', 'seed', $5)`,
      [familyRevisionId, ...scope, familyId, T0.toString()],
    );
    await app.query(
      `INSERT INTO catalog.product_revisions
         (id, market_id, tenant_id, product_id, revision_no, revision_kind, type_code,
          family_revision_id, definition_revision_ids, tax_category_code, attribute_values,
          sensitive, sensitive_reasons, content_schema_version, content_hash, author_kind,
          author_account_id, submitted_at)
       VALUES ($1, $2, $3, $4, 1, 'submission', 'simple', $5, '{}', 'standard', '{}', false, '{}',
          1, $6, 'admin', $7, $8)`,
      [
        revisionId,
        ...scope,
        productId,
        familyRevisionId,
        `sha256:${'1'.repeat(64)}`,
        uuid7(),
        T0.toString(),
      ],
    );
    return revisionId;
  }

  const uploaded = async (
    productId: Id<'Product'>,
    via = upload,
    options: { readonly sellerId?: Id<'Seller'>; readonly data?: string } = {},
  ) => {
    const result = await via.execute(sellerContext(options.sellerId), {
      productId,
      data: options.data ?? (await photo()),
    });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };

  const jobsOf = async (imageId: string): Promise<Record<string, unknown>[]> =>
    (
      await app.query<Record<string, unknown>>(
        'SELECT status, priority, attempts, settings_version, engine_version, steps FROM catalog.photo_studio_jobs WHERE market_id = $1 AND image_id = $2',
        [market.marketId, imageId],
      )
    ).rows;
  const masterRows = async (imageId: string): Promise<Record<string, unknown>[]> =>
    (
      await app.query<Record<string, unknown>>(
        'SELECT object_key, pixel_width, pixel_height, byte_size FROM catalog.product_image_masters WHERE market_id = $1 AND image_id = $2',
        [market.marketId, imageId],
      )
    ).rows;

  beforeAll(async () => {
    persistence = createPersistence();
    app = new Client({ connectionString: testDatabaseUrl() });
    await app.connect();
    products = new PrismaProductRepository(persistence.service);
    images = new PrismaProductImageRepository(persistence.service);
    studio = new PrismaPhotoStudioRepository(persistence.service);
    store = new MemoryObjectStore();
    await app.query(
      `INSERT INTO catalog.photo_studio_settings
         (market_id, tenant_id, version, enabled, background_hex, fill_percent, shadow_strength, retouch_strength, created_at)
       VALUES ($1, $2, $3, false, '#FFFFFF', 85, 25, 50, $4)`,
      [market.marketId, market.tenantId, OWN_VERSION, T0.toString()],
    );
    // Answers "on" for the version this file owns; everything else is the real repository.
    const switchedOn: PhotoStudioRepository = {
      currentSettings: (): Promise<StudioSettings | null> =>
        Promise.resolve(
          studioOn
            ? {
                version: OWN_VERSION,
                enabled: true,
                backgroundHex: '#FFFFFF',
                fillPercent: 85,
                shadowStrength: 25,
                retouchStrength: 50,
                cutoutMode: 'off',
                cutoutDailyCap: 100,
                invisibleMark: true,
              }
            : null,
        ),
      currentSettingsRecord: (...args) => studio.currentSettingsRecord(...args),
      appendSettings: (...args) => studio.appendSettings(...args),
      cutoutRunsSince: (...args) => studio.cutoutRunsSince(...args),
      addMaster: (...args) => studio.addMaster(...args),
      enqueue: (...args) => studio.enqueue(...args),
      sellerCutoutsInMonth: (...args) => studio.sellerCutoutsInMonth(...args),
      cutoutCounted: (...args) => studio.cutoutCounted(...args),
      cutoutRequestsSince: (...args) => studio.cutoutRequestsSince(...args),
      reprocessCandidates: (...args) => studio.reprocessCandidates(...args),
      countReprocessCandidates: (...args) => studio.countReprocessCandidates(...args),
      enqueueMany: (...args) => studio.enqueueMany(...args),
    };
    const save = { reserveSaves: () => Promise.resolve(null) } as unknown as SaveWorkingCopy;
    const common = { unitOfWork: persistence.unitOfWork, products, images, objectStore: store };
    const ids = { next: <K extends string>() => uuid7() as Id<K> };
    const uploadDeps = {
      ...common,
      imageProcessor: new SharpImageProcessor(),
      eligibility: { isEligible: () => Promise.resolve(true) },
      drafting: draftingAnswers(),
      save,
      clock,
      ids,
      photoStudio: switchedOn,
    };
    upload = new OwnProductImageUpload(gate, uploadDeps);
    importUpload = new OwnProductImageUpload(gate, { ...uploadDeps, studioPriority: 1 });
    draftingUpload = new OwnProductImageUpload(gate, {
      ...uploadDeps,
      eligibility: { isEligible: () => Promise.resolve(false) },
      drafting: draftingAnswers('drafting'),
    });
    remove = new OwnProductImageDelete(gate, { ...common, drafting: draftingAnswers() });
    takeDown = new ProductImageTakeDown(gate, {
      audit: { record: () => Promise.resolve() },
      unitOfWork: persistence.unitOfWork,
      images,
      objectStore: store,
      outbox: { append: () => Promise.resolve() },
      clock,
    });
    sweepFiles = new SweepOrphanImageFiles(gate, {
      unitOfWork: persistence.unitOfWork,
      images,
      objectStore: store,
      clock: new FixedClock(T0.add({ hours: 24 * 30 })),
    });
    const jobStore = new PrismaPhotoStudioJobStore(persistence.service);
    const workerDeps = {
      unitOfWork: persistence.unitOfWork,
      studioJobs: jobStore,
      clock: workerClock,
      ids,
      studioRunLimits: { jobTimeoutMs: 60_000, cutoutMaxQueue: 50, cutoutMaxLoadPerCpu: 0.85 },
    };
    runJob = new RunPhotoStudioJob(gate, { ...workerDeps, objectStore: store });
    // A store whose next writes fail on demand, over the same files.
    const flakyStore: ObjectStore = {
      put: (key, bytes) =>
        putFailures > 0 && key.includes('/studio-')
          ? (putFailures--, Promise.reject(new Error('disk full')))
          : store.put(key, bytes),
      get: (key) => store.get(key),
      list: (prefix, options) => store.list(prefix, options),
      delete: (key) => store.delete(key),
    };
    runFlaky = new RunPhotoStudioJob(gate, { ...workerDeps, objectStore: flakyStore });
  });
  beforeEach(() => {
    studioOn = true;
    putFailures = 0;
  });
  afterAll(async () => {
    await app.end();
    await persistence.close();
  });

  it('reads the highest settings version, and none for a Market that never saved one', async () => {
    const current = await inUnit(() => studio.currentSettings(market));
    // Every row this file wrote is off; the highest version of the Market is read.
    expect(current).toMatchObject({ enabled: false });
    expect(current?.version).toBeGreaterThanOrEqual(OWN_VERSION);
  });

  it('a settings version is never changed or removed', async () => {
    await expect(
      app.query('UPDATE catalog.photo_studio_settings SET enabled = true WHERE version = $1', [
        OWN_VERSION,
      ]),
    ).rejects.toThrow();
    await expect(
      app.query('DELETE FROM catalog.photo_studio_settings WHERE version = $1', [OWN_VERSION]),
    ).rejects.toThrow();
    await expect(
      app.query(
        `INSERT INTO catalog.photo_studio_settings
           (market_id, tenant_id, version, enabled, background_hex, fill_percent, shadow_strength, retouch_strength, created_at)
         VALUES ($1, $2, $3, false, 'white', 85, 25, 50, $4)`,
        [market.marketId, market.tenantId, OWN_VERSION + 1, T0.toString()],
      ),
    ).rejects.toThrow(/background_check/);
  });

  it('keeps today’s behaviour while the studio is off: no master, no job', async () => {
    studioOn = false;
    const product = await newProduct();
    const view = await uploaded(product.state.id);
    expect(await masterRows(view.imageId)).toEqual([]);
    expect(await jobsOf(view.imageId)).toEqual([]);
    expect([...store.objects.keys()].some((key) => key.endsWith(`${view.imageId}/master`))).toBe(
      false,
    );
  });

  // ADR-0071 decision 2: the studio is part of the seller's plan, which starts with the approval.
  it('keeps the master of a photo of a seller that waits for approval, and queues no job', async () => {
    const product = await newProduct();
    const view = await uploaded(product.state.id, draftingUpload);
    expect(await masterRows(view.imageId)).toHaveLength(1);
    expect(await jobsOf(view.imageId)).toEqual([]);

    // The submit asks for exactly these: a photo with a job of its own is not checked again.
    const checked = await uploaded(product.state.id);
    expect(await jobsOf(checked.imageId)).toHaveLength(1);
    const both = [view.imageId, checked.imageId];
    const unchecked = (imageIds: readonly string[], productId = product.state.id) =>
      inUnit(() => studio.photosWithoutJob(market, productId, imageIds));
    expect(await unchecked(both)).toEqual([view.imageId]);
    expect(await unchecked([checked.imageId])).toEqual([]);
    expect(await unchecked(both, uuid7() as Id<'Product'>)).toEqual([]);
  });

  it('stores a private metadata-free master and queues one job in the unit of the photo', async () => {
    const product = await newProduct();
    const view = await uploaded(product.state.id, upload);
    const key = `${product.state.id}/${view.imageId}/master`;

    const bytes = store.objects.get(key);
    expect(bytes).toBeDefined();
    const meta = await sharp(bytes).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.exif).toBeUndefined();
    expect([meta.width, meta.height]).toEqual([900, 600]);

    const rows = await masterRows(view.imageId);
    expect(rows).toEqual([
      { object_key: key, pixel_width: 900, pixel_height: 600, byte_size: bytes?.length },
    ]);
    expect(await jobsOf(view.imageId)).toEqual([
      {
        status: 'queued',
        priority: 0,
        attempts: 0,
        settings_version: OWN_VERSION,
        engine_version: STUDIO_ENGINE_VERSION,
        steps: [],
      },
    ]);

    // The master is not a rendition (never served) but is known to the photo.
    const found = await inUnit(() =>
      images.find(market, product.state.id, view.imageId as Id<'ProductImage'>),
    );
    expect(found?.masterObjectKey).toBe(key);
    expect(found?.renditions.some((r) => r.objectKey === key)).toBe(false);
  });

  it('the master is never served: both read use cases answer not-found for it', async () => {
    const product = await newProduct();
    const view = await uploaded(product.state.id);
    const key = `${product.state.id}/${view.imageId}/master`;
    expect(store.objects.has(key)).toBe(true);
    const common = { unitOfWork: persistence.unitOfWork, products, images, objectStore: store };
    const ownRead = new OwnProductImageRead(gate, common);
    const adminRead = new ProductImageAdminRead(gate, common);
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: uuid7() as Id<'Account'>,
        sessionId: uuid7() as Id<'Session'>,
        sellerId: null,
      }),
    );
    for (const size of ['master', 'master.webp', 'MASTER', 'card', 'card.avif', 'studio-x/card']) {
      const own = await ownRead.execute(sellerContext(), {
        productId: product.state.id,
        imageId: view.imageId,
        size,
      });
      expect(own.ok).toBe(false);
      const adm = await adminRead.execute(admin, {
        productId: product.state.id,
        imageId: view.imageId,
        size,
      });
      expect(adm.ok).toBe(false);
    }
    // A rendition of the same photo is still served, so the refusal is about the master.
    const thumb = await ownRead.execute(sellerContext(), {
      productId: product.state.id,
      imageId: view.imageId,
      size: 'thumb',
    });
    expect(thumb.ok).toBe(true);
  });

  it('a master never grows past 4096 px', async () => {
    const product = await newProduct();
    const big = await sharp({
      create: { width: 5000, height: 1000, channels: 3, background: '#aa5500' },
    })
      .jpeg({ quality: 40 })
      .toBuffer();
    const result = await upload.execute(sellerContext(), {
      productId: product.state.id,
      data: big.toString('base64'),
    });
    if (!result.ok) throw new Error(result.error.code);
    const master = await sharp(
      store.objects.get(`${product.state.id}/${result.value.imageId}/master`),
    ).metadata();
    expect(master.width).toBe(4096);
  });

  it('queues the same work once, and an import photo with the lower priority', async () => {
    const product = await newProduct();
    const view = await uploaded(product.state.id, importUpload);
    expect((await jobsOf(view.imageId))[0]).toMatchObject({ priority: 1 });
    const again = await inUnit(() =>
      studio.enqueue(market, {
        id: uuid7() as Id<'PhotoStudioJob'>,
        imageId: view.imageId as Id<'ProductImage'>,
        productId: product.state.id,
        settingsVersion: OWN_VERSION,
        engineVersion: STUDIO_ENGINE_VERSION,
        priority: 0,
        createdAt: T0,
      }),
    );
    expect(again).toBe(false);
    expect(await jobsOf(view.imageId)).toHaveLength(1);
    // New engine, new work.
    const other = await inUnit(() =>
      studio.enqueue(market, {
        id: uuid7() as Id<'PhotoStudioJob'>,
        imageId: view.imageId as Id<'ProductImage'>,
        productId: product.state.id,
        settingsVersion: OWN_VERSION,
        engineVersion: 'studio-2',
        priority: 0,
        createdAt: T0,
      }),
    );
    expect(other).toBe(true);
  });

  it('a studio fault never fails the upload: the photo is stored without a master', async () => {
    const failing: ImageProcessor = {
      process: (bytes, options) => new SharpImageProcessor().process(bytes, options),
      makeMaster: () => Promise.resolve({ ok: false as const, error: { code: 'file.unreadable' } }),
    };
    const product = await newProduct();
    const via = new OwnProductImageUpload(gate, {
      unitOfWork: persistence.unitOfWork,
      products,
      images,
      objectStore: store,
      imageProcessor: failing,
      eligibility: { isEligible: () => Promise.resolve(true) },
      drafting: draftingAnswers(),
      save: { reserveSaves: () => Promise.resolve(null) },
      clock,
      ids: { next: <K extends string>() => uuid7() as Id<K> },
      photoStudio: {
        currentSettings: () =>
          Promise.resolve({
            version: OWN_VERSION,
            enabled: true,
            backgroundHex: '#FFFFFF',
            fillPercent: 85,
            shadowStrength: 25,
            retouchStrength: 50,
            cutoutMode: 'off' as const,
            cutoutDailyCap: 100,
            invisibleMark: true,
          }),
        currentSettingsRecord: (...args) => studio.currentSettingsRecord(...args),
        appendSettings: (...args) => studio.appendSettings(...args),
        cutoutRunsSince: (...args) => studio.cutoutRunsSince(...args),
        addMaster: (...args) => studio.addMaster(...args),
        enqueue: (...args) => studio.enqueue(...args),
        sellerCutoutsInMonth: (...args) => studio.sellerCutoutsInMonth(...args),
        cutoutCounted: (...args) => studio.cutoutCounted(...args),
        cutoutRequestsSince: (...args) => studio.cutoutRequestsSince(...args),
        reprocessCandidates: (...args) => studio.reprocessCandidates(...args),
        countReprocessCandidates: (...args) => studio.countReprocessCandidates(...args),
        enqueueMany: (...args) => studio.enqueueMany(...args),
      },
    });
    const view = await uploaded(product.state.id, via);
    expect(await masterRows(view.imageId)).toEqual([]);
    expect(await jobsOf(view.imageId)).toEqual([]);
  });

  it('deletes the master file, its row and the jobs with the photo', async () => {
    const product = await newProduct();
    const view = await uploaded(product.state.id);
    const key = `${product.state.id}/${view.imageId}/master`;
    expect(store.objects.has(key)).toBe(true);
    const removed = await remove.execute(sellerContext(), {
      productId: product.state.id,
      imageId: view.imageId,
    });
    expect(removed.ok).toBe(true);
    expect(store.objects.has(key)).toBe(false);
    expect([...store.objects.keys()].some((k) => k.includes(view.imageId))).toBe(false);
    expect(await masterRows(view.imageId)).toEqual([]);
    expect(await jobsOf(view.imageId)).toEqual([]);
  });

  it('keeps the master of a taken-down photo for the dispute, and removes the public files', async () => {
    const product = await newProduct();
    const view = await uploaded(product.state.id);
    const key = `${product.state.id}/${view.imageId}/master`;
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: uuid7() as Id<'Account'>,
        sessionId: uuid7() as Id<'Session'>,
        sellerId: null,
      }),
    );
    const down = await takeDown.execute(admin, {
      productId: product.state.id,
      imageId: view.imageId,
      reasonCode: 'rights',
    });
    if (!down.ok) throw new Error(down.error.code);
    expect(store.objects.has(key)).toBe(true);
    expect(store.objects.has(`${product.state.id}/${view.imageId}/large`)).toBe(false);
    expect(await masterRows(view.imageId)).toHaveLength(1);
  });

  it('the file sweep removes a master no row names and keeps one a row names', async () => {
    const product = await newProduct();
    const view = await uploaded(product.state.id);
    const named = `${product.state.id}/${view.imageId}/master`;
    const orphan = `${product.state.id}/${uuid7()}/master`;
    await store.put(orphan, Buffer.from('x'));
    const swept = await sweepFiles.execute(testCallContext(market, 'system', 'sweep-db-0001'), {});
    if (!swept.ok) throw new Error(swept.error.code);
    expect(store.objects.has(orphan)).toBe(false);
    expect(store.objects.has(named)).toBe(true);
  });

  describe('the photo worker', () => {
    const system = () => testCallContext(market, 'system', 'photo-worker-db-0001');
    const runOnce = async (via: RunPhotoStudioJob = runJob): Promise<boolean> => {
      const result = await via.execute(system(), {});
      if (!result.ok) throw new Error(result.error.code);
      return result.value.more;
    };
    /** Runs until the queue holds no more work (jobs of earlier tests of this file included). */
    const drain = async (): Promise<void> => {
      for (let i = 0; i < 50 && (await runOnce()); i += 1) {
        /* keep going */
      }
    };
    type Row = {
      id: string;
      object_key: string;
      size_code: string;
      pixel_width: number;
      pixel_height: number;
      steps: { step: string }[];
      [column: string]: unknown;
    };
    const jobRow = async (imageId: string): Promise<Row> => {
      const rows = await app.query<Row>(
        `SELECT id, status, attempts, failure_code, finished_at, locked_by, lease_expires_at, steps
           FROM catalog.photo_studio_jobs WHERE market_id = $1 AND image_id = $2`,
        [market.marketId, imageId],
      );
      return rows.rows[0]!;
    };
    const renditionRows = async (imageId: string): Promise<Row[]> =>
      (
        await app.query<Row>(
          `SELECT size_code, format_code, object_key, pixel_width, pixel_height
             FROM catalog.product_image_studio_renditions WHERE market_id = $1 AND image_id = $2
             ORDER BY object_key`,
          [market.marketId, imageId],
        )
      ).rows;

    // The jobs the uploads of the tests above queued are built here, once, with their own time
    // allowance. Inside the first test the same drain ran in its 30 s budget with its own job, and
    // on a loaded CI machine (each job builds every size with the invisible mark, 3g) the sum
    // passed the limit. The tests below still call drain() and find the queue empty.
    beforeAll(async () => {
      studioOn = true;
      await drain();
    }, 180_000);

    it('builds the studio version of a queued photo and marks the job done', async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      expect(await runOnce()).toBe(true);
      const row = await jobRow(view.imageId);
      expect(row).toMatchObject({
        status: 'done',
        attempts: 1,
        failure_code: null,
        locked_by: null,
        lease_expires_at: null,
      });
      expect(row.finished_at).not.toBeNull();
      expect(row.steps.map((step) => step.step)).toEqual(
        expect.arrayContaining(['decode', 'retouch', 'cutout', 'shadow', 'layout']),
      );
      const rows = await renditionRows(view.imageId);
      // Four squares in three formats, and the JPEG link preview (3f).
      expect(rows).toHaveLength(STUDIO_FILES);
      for (const rendition of rows) {
        if (rendition.size_code === 'og') {
          expect([rendition.pixel_width, rendition.pixel_height]).toEqual([1200, 630]);
        } else {
          expect(rendition.pixel_width).toBe(rendition.pixel_height);
        }
        expect(store.objects.has(rendition.object_key)).toBe(true);
        expect(rendition.object_key).toContain(`/studio-${row.id}/`);
      }
      expect(rows.map((r) => r.size_code)).toEqual(
        expect.arrayContaining(['thumb', 'card', 'medium', 'large']),
      );
      // The public renditions are untouched and the studio files are not among them.
      expect(store.objects.has(`${product.state.id}/${view.imageId}/large`)).toBe(true);
      expect(await runOnce()).toBe(false);
    });

    it("hides the photo's own mark number in its studio files and keeps it for the next set (3g)", async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      expect(await runOnce()).toBe(true);
      const marks = async () =>
        (
          await app.query<{ mark: string; product_id: string }>(
            `SELECT mark, product_id FROM catalog.product_image_marks
              WHERE market_id = $1 AND image_id = $2`,
            [market.marketId, view.imageId],
          )
        ).rows;
      const [first] = await marks();
      expect(first?.product_id).toBe(product.state.id);
      const mark = Number(first!.mark);
      const readBack = async (): Promise<number | null> => {
        const [thumb] = (await renditionRows(view.imageId)).filter(
          (r) => r.size_code === 'thumb' && r.object_key.endsWith('/thumb'),
        );
        const { data, info } = await sharp(store.objects.get(thumb!.object_key))
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        return readMark(data, info.width, info.height).mark;
      };
      expect(await readBack()).toBe(mark);
      expect((await jobRow(view.imageId)).steps).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ step: 'mark', outcome: 'ok:invisible;sizes=5' }),
        ]),
      );
      // A new engine is new work: the next set carries the same number, and no second row.
      await inUnit(() =>
        studio.enqueue(market, {
          id: uuid7() as Id<'PhotoStudioJob'>,
          imageId: view.imageId as Id<'ProductImage'>,
          productId: product.state.id,
          settingsVersion: OWN_VERSION,
          engineVersion: 'studio-mark-again',
          priority: 0,
          createdAt: T0,
        }),
      );
      expect(await runOnce()).toBe(true);
      expect(await marks()).toHaveLength(1);
      expect(await readBack()).toBe(mark);
      // Check a photo (3g part 2) finds the photo, product and seller by the number.
      const reader = new PrismaPhotoMarkReader(persistence.service);
      const owner = await inUnit(() => reader.ownerOf(market, mark));
      expect(owner).toMatchObject({
        imageId: view.imageId,
        productId: product.state.id,
        productScope: 'SELLER',
        photoState: 'clean',
      });
      expect(owner?.productCode).toEqual(expect.any(String));
      expect(owner?.sellerId).toEqual(expect.any(String));
      expect(await inUnit(() => reader.ownerOf(market, (mark + 1) % 2 ** 32))).toBeNull();
    });

    it("marks no file when the job's settings version has the mark off (3g)", async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      expect(await runOnce()).toBe(true);
      const offVersion = OWN_VERSION + 500_000;
      await app.query(
        `INSERT INTO catalog.photo_studio_settings
           (market_id, tenant_id, version, enabled, background_hex, fill_percent, shadow_strength, retouch_strength, invisible_mark, created_at)
         VALUES ($1, $2, $3, false, '#FFFFFF', 85, 25, 50, false, $4)
         ON CONFLICT DO NOTHING`,
        [market.marketId, market.tenantId, offVersion, T0.toString()],
      );
      await inUnit(() =>
        studio.enqueue(market, {
          id: uuid7() as Id<'PhotoStudioJob'>,
          imageId: view.imageId as Id<'ProductImage'>,
          productId: product.state.id,
          settingsVersion: offVersion,
          engineVersion: STUDIO_ENGINE_VERSION,
          priority: 0,
          // After the upload's job (earlier tests moved the clock on): the newer job's set is the
          // one kept.
          createdAt: clock.now().add({ seconds: 1 }),
        }),
      );
      expect(await runOnce()).toBe(true);
      const jobs = await app.query<{ id: string; steps: { step: string; outcome: string }[] }>(
        `SELECT id, steps FROM catalog.photo_studio_jobs
          WHERE market_id = $1 AND image_id = $2 AND settings_version = $3`,
        [market.marketId, view.imageId, offVersion],
      );
      expect(jobs.rows[0]?.steps).toEqual(
        expect.arrayContaining([expect.objectContaining({ step: 'mark', outcome: 'skipped:off' })]),
      );
      const [thumb] = (await renditionRows(view.imageId)).filter((r) =>
        r.object_key.endsWith(`/studio-${jobs.rows[0]!.id}/thumb`),
      );
      const { data, info } = await sharp(store.objects.get(thumb!.object_key))
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect(readMark(data, info.width, info.height).mark).toBeNull();
    });

    it('shows the studio state, lets the seller choose the version, and reads both versions (1d)', async () => {
      await drain();
      const common = { unitOfWork: persistence.unitOfWork, products, images, objectStore: store };
      const list = new OwnProductImageList(gate, common);
      const read = new OwnProductImageRead(gate, common);
      const choose = new OwnProductImageStudioChoice(gate, { ...common, clock });
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      expect(view.studio).toEqual({
        state: 'processing',
        choice: 'studio',
        flags: [],
        background: 'kept',
      });
      const stateOf = async () => {
        const result = await list.execute(sellerContext(), { productId: product.state.id });
        if (!result.ok) throw new Error(result.error.code);
        return result.value.find((image) => image.imageId === view.imageId)!.studio;
      };
      expect((await stateOf()).state).toBe('processing');
      expect(await runOnce()).toBe(true);
      expect((await stateOf()).state).toBe('studio');
      const ask = (size: string, version?: string, context = sellerContext()) =>
        read.execute(context, {
          productId: product.state.id,
          imageId: view.imageId,
          size,
          ...(version === undefined ? {} : { version }),
        });
      const dims = async (size: string, version?: string) => {
        const answer = await ask(size, version);
        if (!answer.ok) throw new Error(answer.error.code);
        const meta = await sharp(answer.value.bytes).metadata();
        return [meta.width, meta.height];
      };
      // The Original keeps its shape; the studio version is square, and has the extra card size.
      expect((await dims('large'))[0]).not.toBe((await dims('large'))[1]);
      const [studioWidth, studioHeight] = await dims('card', 'studio');
      expect(studioWidth).toBe(studioHeight);
      expect((await ask('card')).ok).toBe(false);
      expect((await ask('large', 'bogus')).ok).toBe(false);

      const pick = (choice: unknown, context = sellerContext(), id = view.imageId) =>
        choose.execute(context, { productId: product.state.id, imageId: id, choice });
      expect((await pick('original')).ok).toBe(true);
      expect(await stateOf()).toMatchObject({ state: 'original-used', choice: 'original' });
      expect((await pick('studio')).ok).toBe(true);
      expect((await stateOf()).state).toBe('studio');
      expect((await pick('sepia')).ok).toBe(false);

      // Another seller cannot choose, read or see the photo.
      const stranger = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: uuid7() as Id<'Account'>,
          sessionId: uuid7() as Id<'Session'>,
          sellerId: '01990000-0000-7000-8000-00000000d002' as Id<'Seller'>,
        }),
      );
      const refused = await pick('original', stranger);
      expect(refused.ok ? null : refused.error.code).toBe('image.not-found');
      expect((await ask('card', 'studio', stranger)).ok).toBe(false);
      expect((await stateOf()).choice).toBe('studio');
    });

    it('lets only one of two workers take the same job', async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      const results = await Promise.all([runOnce(), runOnce()]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await jobRow(view.imageId)).toMatchObject({ status: 'done', attempts: 1 });
      expect(await renditionRows(view.imageId)).toHaveLength(STUDIO_FILES);
    });

    it('fails a job whose photo was taken down, with no studio files', async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      const admin = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: uuid7() as Id<'Account'>,
          sessionId: uuid7() as Id<'Session'>,
          sellerId: null,
        }),
      );
      const down = await takeDown.execute(admin, {
        productId: product.state.id,
        imageId: view.imageId,
        reasonCode: 'rights',
      });
      if (!down.ok) throw new Error(down.error.code);
      await runOnce();
      expect(await jobRow(view.imageId)).toMatchObject({
        status: 'failed',
        failure_code: 'taken-down',
      });
      expect(await renditionRows(view.imageId)).toEqual([]);
    });

    it('fails at once a master that is missing or is not a picture, and retries nothing', async () => {
      await drain();
      const a = await newProduct();
      const missing = await uploaded(a.state.id);
      store.objects.delete(`${a.state.id}/${missing.imageId}/master`);
      const b = await newProduct();
      const broken = await uploaded(b.state.id);
      store.objects.set(`${b.state.id}/${broken.imageId}/master`, Buffer.from('not a picture'));
      await drain();
      expect(await jobRow(missing.imageId)).toMatchObject({
        status: 'failed',
        failure_code: 'master-missing',
        attempts: 1,
      });
      expect(await jobRow(broken.imageId)).toMatchObject({
        status: 'failed',
        failure_code: 'unreadable',
        attempts: 1,
      });
    });

    it('Re-process all lists the photos with no job at the version and builds a legacy photo from its large JPEG (3b)', async () => {
      await drain();
      const work = { settingsVersion: OWN_VERSION, engineVersion: STUDIO_ENGINE_VERSION };
      // A photo of before the studio: no master, no job.
      studioOn = false;
      const legacyProduct = await newProduct();
      const legacy = await uploaded(legacyProduct.state.id);
      studioOn = true;
      // A photo with a master and its job at this version already.
      const queuedProduct = await newProduct();
      const queued = await uploaded(queuedProduct.state.id);
      // A second legacy photo, uploaded after the first: its id sorts after it (uuid7).
      studioOn = false;
      const laterProduct = await newProduct();
      const later = await uploaded(laterProduct.state.id);
      studioOn = true;
      const listed = async () =>
        new Map(
          (
            await inUnit(() =>
              studio.reprocessCandidates(market, work, { afterId: null, limit: 50_000 }),
            )
          ).map((c) => [c.imageId as string, c]),
        );
      const before = await listed();
      expect(before.get(legacy.imageId)).toEqual({
        imageId: legacy.imageId,
        productId: legacyProduct.state.id,
        legacy: true,
      });
      expect(before.has(queued.imageId)).toBe(false);
      const counted = await inUnit(() =>
        studio.countReprocessCandidates(market, work, { legacy: true }),
      );
      expect(counted.legacy).toBeGreaterThanOrEqual(1);
      expect(counted.photos).toBeGreaterThanOrEqual(counted.legacy!);
      expect((await inUnit(() => studio.countReprocessCandidates(market, work))).legacy).toBeNull();
      // A page after the legacy photo starts past it (the keyset cursor).
      const after = await inUnit(() =>
        studio.reprocessCandidates(market, work, {
          afterId: legacy.imageId,
          limit: 50_000,
        }),
      );
      // Only this test's own photos are asserted: other specs share the database and may add or
      // queue photos at any moment, so a count of the whole page is not stable.
      const afterIds = after.map((c) => c.imageId as string);
      expect(afterIds.every((id) => id > legacy.imageId)).toBe(true);
      expect(afterIds).toEqual([...afterIds].sort());
      expect(afterIds).toContain(later.imageId);
      expect(afterIds).not.toContain(legacy.imageId);
      expect(afterIds).not.toContain(queued.imageId);

      const reprocessJob = {
        id: uuid7() as Id<'PhotoStudioJob'>,
        imageId: legacy.imageId as Id<'ProductImage'>,
        productId: legacyProduct.state.id,
        ...work,
        priority: 2 as const,
        createdAt: T0,
      };
      expect(await inUnit(() => studio.enqueueMany(market, [reprocessJob]))).toBe(1);
      // The same work again adds nothing (the upload's key).
      expect(
        await inUnit(() =>
          studio.enqueueMany(market, [{ ...reprocessJob, id: uuid7() as Id<'PhotoStudioJob'> }]),
        ),
      ).toBe(0);
      expect((await listed()).has(legacy.imageId)).toBe(false);
      expect(await jobsOf(legacy.imageId)).toEqual([
        expect.objectContaining({ status: 'queued', priority: 2 }),
      ]);

      await drain();
      const row = await jobRow(legacy.imageId);
      expect(row).toMatchObject({ status: 'done', failure_code: null });
      expect(row.steps[0]).toMatchObject({ step: 'source', outcome: 'legacy-large' });
      const rows = await renditionRows(legacy.imageId);
      expect(rows).toHaveLength(STUDIO_FILES);
      // Still no master: the legacy photo keeps none.
      expect(await masterRows(legacy.imageId)).toEqual([]);
    });

    it('fails a legacy job whose large JPEG is gone, and retries nothing', async () => {
      await drain();
      studioOn = false;
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      studioOn = true;
      store.objects.delete(`${product.state.id}/${view.imageId}/large`);
      await inUnit(() =>
        studio.enqueueMany(market, [
          {
            id: uuid7() as Id<'PhotoStudioJob'>,
            imageId: view.imageId as Id<'ProductImage'>,
            productId: product.state.id,
            settingsVersion: OWN_VERSION,
            engineVersion: STUDIO_ENGINE_VERSION,
            priority: 2,
            createdAt: T0,
          },
        ]),
      );
      await drain();
      expect(await jobRow(view.imageId)).toMatchObject({
        status: 'failed',
        failure_code: 'master-missing',
        attempts: 1,
      });
    });

    it('puts a job back in the queue after a storage fault, then finishes it', async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      putFailures = 1;
      expect(await runOnce(runFlaky)).toBe(true);
      expect(await jobRow(view.imageId)).toMatchObject({
        status: 'queued',
        attempts: 1,
        failure_code: null,
        finished_at: null,
        locked_by: null,
        lease_expires_at: null,
      });
      expect(await renditionRows(view.imageId)).toEqual([]);
      expect(await runOnce()).toBe(true);
      expect(await jobRow(view.imageId)).toMatchObject({ status: 'done', attempts: 2 });
      expect(await renditionRows(view.imageId)).toHaveLength(STUDIO_FILES);
    });

    it('gives a job up after the last allowed try', async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      putFailures = 1000;
      await runOnce(runFlaky);
      await runOnce(runFlaky);
      await runOnce(runFlaky);
      expect(await jobRow(view.imageId)).toMatchObject({
        status: 'failed',
        failure_code: 'storage-unavailable',
        attempts: 3,
      });
      putFailures = 0;
    });

    it('takes a job again when its lease ended, and gives it up after the last try', async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      const jobs = new PrismaPhotoStudioJobStore(persistence.service);
      const claimAs = (worker: string) =>
        inUnit(() =>
          jobs.claim(market, worker, workerClock.now(), workerClock.now().add({ seconds: 120 })),
        );
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const claimed = await claimAs(`crashed-${attempt}`);
        expect(claimed?.imageId).toBe(view.imageId);
        expect(claimed?.attempts).toBe(attempt);
        // Held: nobody else gets it.
        expect(await claimAs('other')).toBeNull();
        workerClock.advance(Temporal.Duration.from({ minutes: 5 }));
      }
      // The third try's lease ended too: it is given up, not taken a fourth time.
      expect(await claimAs('late')).toBeNull();
      expect(await inUnit(() => jobs.failExhausted(market, workerClock.now()))).toBe(1);
      expect(await jobRow(view.imageId)).toMatchObject({
        status: 'failed',
        failure_code: 'attempts-exceeded',
        locked_by: null,
        lease_expires_at: null,
      });
    });

    it('a worker that lost its lease cannot record a result', async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      const jobs = new PrismaPhotoStudioJobStore(persistence.service);
      const first = await inUnit(() =>
        jobs.claim(market, 'slow', workerClock.now(), workerClock.now().add({ seconds: 10 })),
      );
      if (first === null) throw new Error('no job');
      workerClock.advance(Temporal.Duration.from({ minutes: 1 }));
      const second = await inUnit(() =>
        jobs.claim(market, 'fast', workerClock.now(), workerClock.now().add({ seconds: 120 })),
      );
      expect(second?.attempts).toBe(2);
      const late = await inUnit(() =>
        jobs.complete(market, first, 'slow', workerClock.now(), [], []),
      );
      expect(late).toEqual({ kind: 'lost' });
      expect(
        await inUnit(() =>
          jobs.heartbeat(market, first.id, 'slow', workerClock.now(), workerClock.now()),
        ),
      ).toBe(false);
      expect(await jobRow(view.imageId)).toMatchObject({ status: 'running', locked_by: 'fast' });
      await drain();
    });

    it('a new studio version replaces the old files, and deleting the photo removes them all', async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      await drain();
      const first = (await renditionRows(view.imageId)).map((r) => r.object_key);
      expect(first).toHaveLength(STUDIO_FILES);
      // A second job (another engine version) for the same photo.
      await app.query(
        `INSERT INTO catalog.photo_studio_jobs
           (market_id, tenant_id, id, image_id, product_id, settings_version, engine_version, status, priority, attempts, steps, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'studio-next', 'queued', 0, 0, '[]', $7)`,
        [
          market.marketId,
          market.tenantId,
          uuid7(),
          view.imageId,
          product.state.id,
          OWN_VERSION,
          T0.add({ hours: 1 }).toString(),
        ],
      );
      await drain();
      const second = (await renditionRows(view.imageId)).map((r) => r.object_key);
      expect(second).toHaveLength(STUDIO_FILES);
      expect(second.some((key) => first.includes(key))).toBe(false);
      for (const key of first) expect(store.objects.has(key)).toBe(false);
      for (const key of second) expect(store.objects.has(key)).toBe(true);

      const gone = await remove.execute(sellerContext(), {
        productId: product.state.id,
        imageId: view.imageId,
      });
      if (!gone.ok) throw new Error(gone.error.code);
      for (const key of second) expect(store.objects.has(key)).toBe(false);
      expect(await renditionRows(view.imageId)).toEqual([]);
    });

    it('a late older job never removes the set of a newer job of the same photo', async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      await app.query(
        `INSERT INTO catalog.photo_studio_jobs
           (market_id, tenant_id, id, image_id, product_id, settings_version, engine_version, status, priority, attempts, steps, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'studio-newer', 'queued', 0, 0, '[]', $7)`,
        [
          market.marketId,
          market.tenantId,
          uuid7(),
          view.imageId,
          product.state.id,
          OWN_VERSION,
          T0.add({ hours: 1 }).toString(),
        ],
      );
      const jobs = new PrismaPhotoStudioJobStore(persistence.service);
      const take = () =>
        inUnit(() =>
          jobs.claim(
            market,
            `w-${uuid7()}`,
            workerClock.now(),
            workerClock.now().add({ minutes: 30 }),
          ),
        );
      const older = await take();
      const newer = await take();
      if (older === null || newer === null) throw new Error('two jobs expected');
      const records = (job: typeof older) =>
        (['thumb', 'card'] as const).map((size) => ({
          size,
          format: 'jpeg' as const,
          objectKey: studioObjectKey(job, size),
          sha256: Buffer.alloc(32, 1),
          byteSize: 10,
          width: 10,
          height: 10,
        }));
      const workerOf = async (id: string): Promise<string> =>
        (
          await app.query<{ locked_by: string }>(
            'SELECT locked_by FROM catalog.photo_studio_jobs WHERE market_id = $1 AND id = $2',
            [market.marketId, id],
          )
        ).rows[0]!.locked_by;
      const newerDone = await inUnit(async () =>
        jobs.complete(
          market,
          newer,
          await workerOf(newer.id),
          workerClock.now(),
          [],
          records(newer),
        ),
      );
      expect(newerDone).toEqual({ kind: 'done', supersededKeys: [] });
      // The older job finishes late: it records nothing and hands back its own files.
      const olderDone = await inUnit(async () =>
        jobs.complete(
          market,
          older,
          await workerOf(older.id),
          workerClock.now(),
          [],
          records(older),
        ),
      );
      expect(olderDone).toEqual({
        kind: 'done',
        supersededKeys: records(older).map((record) => record.objectKey),
      });
      const rows = await renditionRows(view.imageId);
      expect(rows.map((row) => row.object_key)).toEqual(
        records(newer)
          .map((record) => record.objectKey)
          .sort(),
      );
    });

    it('records the quality control of a photo once, with the job result', async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      await drain();
      const rows = await app.query<{
        flags: string[];
        dhash: Buffer;
        metrics: { longestSide: number };
        duplicate_of_image_id: string | null;
      }>(
        'SELECT flags, dhash, metrics, duplicate_of_image_id FROM catalog.product_image_quality WHERE market_id = $1 AND image_id = $2',
        [market.marketId, view.imageId],
      );
      expect(rows.rows).toHaveLength(1);
      // A flat 900 x 600 picture: small (under 1000 px) and blurred (no detail), not a duplicate.
      expect(rows.rows[0]!.flags).toEqual(expect.arrayContaining(['small', 'blurry']));
      expect(rows.rows[0]!.flags).not.toContain('duplicate');
      expect(rows.rows[0]!.dhash).toHaveLength(8);
      expect(rows.rows[0]!.metrics.longestSide).toBe(900);
      const found = await inUnit(() =>
        images.find(market, product.state.id, view.imageId as Id<'ProductImage'>),
      );
      expect(found?.qualityFlags).toEqual(rows.rows[0]!.flags);
      expect((await jobRow(view.imageId)).steps.map((step) => step.step)).toContain('quality');
      await expect(
        app.query(
          'UPDATE catalog.product_image_quality SET flags = $3 WHERE market_id = $1 AND image_id = $2',
          [market.marketId, view.imageId, []],
        ),
      ).rejects.toThrow();
    });

    it('flags the later of two like photos of one product as a duplicate of the earlier', async () => {
      await drain();
      const product = await newProduct();
      const first = await uploaded(product.state.id);
      clock.advance(Temporal.Duration.from({ seconds: 5 }));
      const second = await uploaded(product.state.id);
      await drain();
      const flagsOf = async (imageId: string) =>
        (
          await app.query<{ flags: string[]; duplicate_of_image_id: string | null }>(
            'SELECT flags, duplicate_of_image_id FROM catalog.product_image_quality WHERE market_id = $1 AND image_id = $2',
            [market.marketId, imageId],
          )
        ).rows[0]!;
      expect((await flagsOf(first.imageId)).flags).not.toContain('duplicate');
      const later = await flagsOf(second.imageId);
      expect(later.flags).toContain('duplicate');
      expect(later.duplicate_of_image_id).toBe(first.imageId);
    });

    // Photo studio 3e: the same picture on another seller's product is kept as the admin's hint on
    // the later photo; the seller's own products, a plain picture and another picture are not.
    it("finds the same picture on another seller's product and keeps it on the later photo only", async () => {
      await drain();
      const OTHER = uuid7() as Id<'Seller'>;
      const seed = 1000 + Math.floor(Math.random() * 100000);
      const picture = await textured(seed);
      const hintOf = async (imageId: string) =>
        (
          await app.query<{
            copied_from_image_id: string | null;
            copied_from_product_id: string | null;
            dhash_bands: number[];
            flags: string[];
          }>(
            'SELECT copied_from_image_id, copied_from_product_id, dhash_bands, flags FROM catalog.product_image_quality WHERE market_id = $1 AND image_id = $2',
            [market.marketId, imageId],
          )
        ).rows[0]!;
      // Checked earlier than every other photo, on a product never submitted: nobody could copy it,
      // and it may be the private draft of a seller that waits for approval (ADR-0071).
      const WAITING = uuid7() as Id<'Seller'>;
      const draft = await newProduct(WAITING);
      const unseen = await uploaded(draft.state.id, upload, { sellerId: WAITING, data: picture });
      await drain();
      clock.advance(Temporal.Duration.from({ seconds: 5 }));
      const original = await newProduct();
      const first = await uploaded(original.state.id, upload, { data: picture });
      await app.query(
        `UPDATE catalog.products SET status = 'unpublished' WHERE market_id = $1 AND id = $2`,
        [market.marketId, original.state.id],
      );
      await drain();
      clock.advance(Temporal.Duration.from({ seconds: 5 }));
      // The same seller's other product: no hint (not a copy across sellers).
      const sameSeller = await newProduct();
      const own = await uploaded(sameSeller.state.id, upload, { data: picture });
      // Another seller: the same picture, re-encoded smaller (a copy saved from the shop).
      const copier = await newProduct(OTHER);
      const smaller = (
        await sharp(Buffer.from(picture, 'base64'))
          .resize({ width: 560 })
          .jpeg({ quality: 80 })
          .toBuffer()
      ).toString('base64');
      const copy = await uploaded(copier.state.id, upload, { sellerId: OTHER, data: smaller });
      // Another seller's different picture, and a plain one: no hint.
      const different = await uploaded(copier.state.id, upload, {
        sellerId: OTHER,
        data: await textured(seed + 1),
      });
      const plain = await uploaded(copier.state.id, upload, { sellerId: OTHER });
      await drain();

      const firstRow = await hintOf(first.imageId);
      expect((await hintOf(unseen.imageId)).dhash_bands).toEqual(firstRow.dhash_bands);
      expect(firstRow.dhash_bands.length).toBeGreaterThan(0);
      expect(firstRow.copied_from_image_id).toBeNull();
      expect((await hintOf(own.imageId)).copied_from_image_id).toBeNull();
      const copyRow = await hintOf(copy.imageId);
      expect(copyRow).toMatchObject({
        copied_from_image_id: first.imageId,
        copied_from_product_id: original.state.id,
      });
      // A hint for the admin, not a warning the seller sees.
      expect(copyRow.flags).not.toContain('duplicate');
      expect((await hintOf(different.imageId)).copied_from_image_id).toBeNull();
      const plainRow = await hintOf(plain.imageId);
      expect(plainRow.dhash_bands).toEqual([]);
      expect(plainRow.copied_from_image_id).toBeNull();

      // A discarded original is not named; one on sale is.
      const nextCopy = async () => {
        clock.advance(Temporal.Duration.from({ seconds: 5 }));
        const again = await uploaded(copier.state.id, upload, { sellerId: OTHER, data: smaller });
        await drain();
        return (await hintOf(again.imageId)).copied_from_image_id;
      };
      const key = [market.marketId, original.state.id];
      await app.query(
        `UPDATE catalog.products SET status = 'discarded', discarded_at = now()
           WHERE market_id = $1 AND id = $2`,
        key,
      );
      expect(await nextCopy()).toBeNull();
      await app.query(
        `UPDATE catalog.products SET status = 'published', discarded_at = NULL,
           published_revision_id = $3 WHERE market_id = $1 AND id = $2`,
        [...key, await revisionOf(original.state.id)],
      );
      expect(await nextCopy()).toBe(first.imageId);
    }, 120_000);

    it('refuses a photo under 500 px while the studio is on, and accepts it while off', async () => {
      const product = await newProduct();
      const tiny = await photo(300, 300);
      const refused = await upload.execute(sellerContext(), {
        productId: product.state.id,
        data: tiny,
      });
      expect(refused).toMatchObject({ ok: false, error: { code: 'file.too-small' } });
      expect(
        [...store.objects.keys()].filter((key) => key.startsWith(`${product.state.id}/`)),
      ).toEqual([]);
      studioOn = false;
      const accepted = await upload.execute(sellerContext(), {
        productId: product.state.id,
        data: tiny,
      });
      expect(accepted.ok).toBe(true);
    });

    it('the file sweep keeps a studio file a row names and removes one no row names', async () => {
      await drain();
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      await drain();
      const [named] = (await renditionRows(view.imageId)).map((r) => r.object_key);
      const jobId = (await jobRow(view.imageId)).id;
      const orphan = studioObjectKey(
        {
          id: uuid7() as Id<'PhotoStudioJob'>,
          imageId: view.imageId as Id<'ProductImage'>,
          productId: product.state.id,
        } as never,
        'card-webp',
      );
      await store.put(orphan, Buffer.from('x'));
      const swept = await sweepFiles.execute(system(), {});
      if (!swept.ok) throw new Error(swept.error.code);
      expect(store.objects.has(orphan)).toBe(false);
      expect(store.objects.has(named!)).toBe(true);
      expect(named).toContain(jobId);
    });

    it('a studio file is no rendition: the photo’s public files stay the three sizes', async () => {
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      await drain();
      const read = await app.query(
        `SELECT size_code FROM catalog.product_image_renditions WHERE market_id = $1 AND image_id = $2`,
        [market.marketId, view.imageId],
      );
      expect(new Set(read.rows.map((r: { size_code: string }) => r.size_code))).toEqual(
        new Set(['thumb', 'medium', 'large']),
      );
    });
    describe('the Market cutout switch (phase 2c-1)', () => {
      const squareMask = (width: number, height: number) => {
        const data = new Uint8Array(width * height);
        const mx = Math.floor(width * 0.3);
        const my = Math.floor(height * 0.3);
        for (let y = my; y < height - my; y += 1)
          for (let x = mx; x < width - mx; x += 1) data[y * width + x] = 255;
        return { width, height, data };
      };
      let cutouts = 0;
      const engine = {
        name: 'local-cpu',
        version: 'fake01',
        cutout: (_rgb: Uint8Array, w: number, h: number) => {
          cutouts += 1;
          return Promise.resolve({ ok: true as const, value: squareMask(w, h) });
        },
      };
      const calendar = new RegistryMarketDayCalendar(markets);
      /** The seller's membership answer the worker gets (phase 2d); null = it cannot be read. */
      let sellerGrant: SellerCutoutGrant | null = {
        cutoutMode: 'automatic',
        cutoutsPerMonth: 100_000,
      };
      const withEngine = (
        limits: Record<string, unknown> = {},
        studioJobs: PhotoStudioJobStore = new PrismaPhotoStudioJobStore(persistence.service),
      ) =>
        new RunPhotoStudioJob(gate, {
          unitOfWork: persistence.unitOfWork,
          studioJobs,
          photoStudioEntitlements: {
            ofSeller: () => Promise.resolve(sellerGrant),
            ofOwnSeller: () => Promise.resolve(sellerGrant),
          },
          calendar,
          objectStore: store,
          clock: workerClock,
          ids: { next: <K extends string>() => uuid7() as Id<K> },
          studioRunLimits: {
            jobTimeoutMs: 60_000,
            cutoutMaxQueue: 50,
            cutoutMaxLoadPerCpu: 0.85,
            hostLoadPerCpu: () => 0.1,
            ...limits,
          },
          cutoutEngine: engine,
        });
      /** Saves the next settings version of the Market with this cutout mode and cap. */
      const switchTo = async (mode: 'off' | 'local-cpu', dailyCap: number): Promise<void> => {
        const saved = await inUnit(async () => {
          const current = await studio.currentSettings(market);
          if (current === null) throw new Error('the file wrote a version');
          return studio.appendSettings(
            market,
            {
              ...current,
              version: current.version + 1,
              cutoutMode: mode,
              cutoutDailyCap: dailyCap,
            },
            T0,
            uuid7() as Id<'Account'>,
          );
        });
        expect(saved).toBe(true);
      };
      const runsNow = () =>
        inUnit(() => studio.cutoutRunsSince(market, T0.subtract({ hours: 24 })));
      const cutoutStep = async (imageId: string): Promise<string> => {
        const steps = (await jobRow(imageId)).steps as { step: string; outcome: string }[];
        return steps.find((step) => step.step === 'cutout')?.outcome ?? '';
      };
      const queuedPhoto = async (): Promise<string> => {
        const product = await newProduct();
        return (await uploaded(product.state.id)).imageId;
      };
      afterAll(async () => {
        // Leave the Market's switch off for the other files.
        await switchTo('off', 100);
      });

      it('runs no cutout while the switch is off, even with an engine', async () => {
        await drain();
        await switchTo('off', 100);
        const imageId = await queuedPhoto();
        const before = cutouts;
        expect(await runOnce(withEngine())).toBe(true);
        expect(cutouts).toBe(before);
        expect(await cutoutStep(imageId)).toBe('skipped:switch-off');
      });

      it('cuts out while on, records the run, and stops at the daily cap', async () => {
        await drain();
        const runs = await runsNow();
        await switchTo('local-cpu', runs + 1);
        const first = await queuedPhoto();
        expect(await runOnce(withEngine())).toBe(true);
        expect(await cutoutStep(first)).toMatch(/^ok:local-cpu@fake01/);
        const job = await jobRow(first);
        const recorded = await app.query<Record<string, unknown>>(
          'SELECT attempt, engine FROM catalog.photo_studio_cutout_runs WHERE market_id = $1 AND job_id = $2',
          [market.marketId, job.id],
        );
        expect(recorded.rows).toEqual([{ attempt: 1, engine: 'local-cpu-fake01' }]);
        expect(await runsNow()).toBe(runs + 1);

        const second = await queuedPhoto();
        expect(await runOnce(withEngine())).toBe(true);
        expect(await cutoutStep(second)).toBe('skipped:daily-cap');
        expect(await runsNow()).toBe(runs + 1);
      });

      it('runs no cutout while the machine is busy or the queue is long', async () => {
        await drain();
        await switchTo('local-cpu', 5000);
        const busy = await queuedPhoto();
        expect(await runOnce(withEngine({ hostLoadPerCpu: () => 3 }))).toBe(true);
        expect(await cutoutStep(busy)).toBe('skipped:load-high');

        const first = await queuedPhoto();
        const waiting = await queuedPhoto();
        expect(await runOnce(withEngine({ cutoutMaxQueue: 0 }))).toBe(true);
        expect(await cutoutStep(first)).toBe('skipped:queue-long');
        expect((await jobRow(waiting)).status).toBe('queued');
        await drain();

        // Re-process all jobs (priority 2) are not the queue that holds back cutouts (3.19j): with
        // only they waiting, an upload's job still gets its cutout.
        await switchTo('local-cpu', 5000);
        const now = await inUnit(() => studio.currentSettings(market));
        for (const [index, imageId] of [first, waiting].entries()) {
          const productId = (
            await app.query<{ product_id: Id<'Product'> }>(
              `SELECT product_id FROM catalog.product_images WHERE market_id = $1 AND id = $2`,
              [market.marketId, imageId],
            )
          ).rows[0]!.product_id;
          const added = await inUnit(() =>
            studio.enqueueMany(market, [
              {
                id: uuid7() as Id<'PhotoStudioJob'>,
                imageId: imageId as Id<'ProductImage'>,
                productId,
                settingsVersion: now!.version,
                engineVersion: STUDIO_ENGINE_VERSION,
                priority: 2,
                createdAt: T0.add({ seconds: index }),
              },
            ]),
          );
          expect(added).toBe(1);
        }
        const upload = await queuedPhoto();
        expect(await runOnce(withEngine({ cutoutMaxQueue: 0 }))).toBe(true);
        expect(await cutoutStep(upload)).toMatch(/^ok:local-cpu@fake01/);
        await drain();
      });

      it('deleting a photo never lowers the cap count, and a gate fault means no cutout', async () => {
        await drain();
        await switchTo('local-cpu', 5000);
        const product = await newProduct();
        const view = await uploaded(product.state.id);
        expect(await runOnce(withEngine())).toBe(true);
        expect(await cutoutStep(view.imageId)).toMatch(/^ok:local-cpu@fake01/);
        const counted = await runsNow();
        const removed = await remove.execute(sellerContext(), {
          productId: product.state.id,
          imageId: view.imageId,
        });
        expect(removed.ok).toBe(true);
        expect(await jobsOf(view.imageId)).toEqual([]);
        expect(await runsNow()).toBe(counted);

        // A store whose switch read fails: the photo is processed without the cutout.
        const real = new PrismaPhotoStudioJobStore(persistence.service);
        const broken: PhotoStudioJobStore = {
          failExhausted: (...args) => real.failExhausted(...args),
          claim: (...args) => real.claim(...args),
          heartbeat: (...args) => real.heartbeat(...args),
          complete: (...args) => real.complete(...args),
          release: (...args) => real.release(...args),
          recordCutoutRun: (...args) => real.recordCutoutRun(...args),
          sellerCutoutUse: (...args) => real.sellerCutoutUse(...args),
          recordSellerCutout: (...args) => real.recordSellerCutout(...args),
          readySetHasCutout: (...args) => real.readySetHasCutout(...args),
          cutoutGate: () => Promise.reject(new Error('down')),
        };
        const faulty = new RunPhotoStudioJob(gate, {
          unitOfWork: persistence.unitOfWork,
          studioJobs: broken,
          objectStore: store,
          clock: workerClock,
          ids: { next: <K extends string>() => uuid7() as Id<K> },
          studioRunLimits: { jobTimeoutMs: 60_000, cutoutMaxQueue: 50, cutoutMaxLoadPerCpu: 0.85 },
          cutoutEngine: engine,
        });
        const next = await queuedPhoto();
        const before = cutouts;
        expect(await runOnce(faulty)).toBe(true);
        expect(cutouts).toBe(before);
        expect(await cutoutStep(next)).toBe('skipped:gate-unavailable');
      });

      describe('the seller membership quota (phase 2d)', () => {
        const month = Temporal.PlainDate.from(calendar.dayOf(market, T0)).with({ day: 1 });
        afterEach(() => {
          sellerGrant = { cutoutMode: 'automatic', cutoutsPerMonth: 100_000 };
        });
        const useOf = (imageId: string) =>
          inUnit(() =>
            new PrismaPhotoStudioJobStore(persistence.service).sellerCutoutUse(
              market,
              SELLER,
              imageId as Id<'ProductImage'>,
              month,
            ),
          );
        const countRows = async (imageId: string) =>
          (
            await app.query<Record<string, unknown>>(
              `SELECT seller_id, to_char(month, 'YYYY-MM-DD') AS month
                 FROM catalog.photo_studio_seller_cutouts WHERE market_id = $1 AND image_id = $2`,
              [market.marketId, imageId],
            )
          ).rows;

        it('automatic counts each photo once and stops at the month’s photos', async () => {
          await drain();
          await switchTo('local-cpu', 5000);
          const used = (await useOf(uuid7())).used;
          sellerGrant = { cutoutMode: 'automatic', cutoutsPerMonth: used + 1 };
          const first = await queuedPhoto();
          expect(await runOnce(withEngine())).toBe(true);
          expect(await cutoutStep(first)).toMatch(/^ok:local-cpu@fake01/);
          expect(await countRows(first)).toEqual([{ seller_id: SELLER, month: month.toString() }]);
          expect(await useOf(first)).toEqual({ counted: true, used: used + 1 });

          const second = await queuedPhoto();
          const before = cutouts;
          expect(await runOnce(withEngine())).toBe(true);
          expect(cutouts).toBe(before);
          expect(await cutoutStep(second)).toBe('skipped:monthly-limit');
          expect(await countRows(second)).toEqual([]);

          // A photo counted before runs again without counting, even at the limit.
          const recount = await inUnit(async () => {
            const real = new PrismaPhotoStudioJobStore(persistence.service);
            await real.recordSellerCutout(market, {
              imageId: first as Id<'ProductImage'>,
              sellerId: SELLER,
              month,
              countedAt: T0,
            });
            return real.sellerCutoutUse(market, SELLER, first as Id<'ProductImage'>, month);
          });
          expect(recount).toEqual({ counted: true, used: used + 1 });
        });

        it('manual, off and an unreadable membership cut nothing out and count nothing', async () => {
          await drain();
          await switchTo('local-cpu', 5000);
          const cases: [SellerCutoutGrant | null, string][] = [
            [{ cutoutMode: 'manual', cutoutsPerMonth: 100 }, 'skipped:plan-manual'],
            [{ cutoutMode: 'off', cutoutsPerMonth: 100 }, 'skipped:plan-off'],
            [null, 'skipped:plan-unavailable'],
          ];
          for (const [grant, outcome] of cases) {
            sellerGrant = grant;
            const imageId = await queuedPhoto();
            const before = cutouts;
            expect(await runOnce(withEngine())).toBe(true);
            expect(cutouts).toBe(before);
            expect(await cutoutStep(imageId)).toBe(outcome);
            expect(await countRows(imageId)).toEqual([]);
          }
        });

        it('the Market switch comes first: off means no cutout whatever the plan', async () => {
          await drain();
          await switchTo('off', 5000);
          const imageId = await queuedPhoto();
          expect(await runOnce(withEngine())).toBe(true);
          expect(await cutoutStep(imageId)).toBe('skipped:switch-off');
          expect(await countRows(imageId)).toEqual([]);
        });

        it('a platform product has no quota: cut out without a count', async () => {
          await drain();
          await switchTo('local-cpu', 5000);
          sellerGrant = { cutoutMode: 'off', cutoutsPerMonth: 0 };
          const real = new PrismaPhotoStudioJobStore(persistence.service);
          const asPlatform: PhotoStudioJobStore = {
            failExhausted: (...args) => real.failExhausted(...args),
            claim: async (...args) => {
              const job = await real.claim(...args);
              return job === null ? null : { ...job, sellerId: null };
            },
            heartbeat: (...args) => real.heartbeat(...args),
            complete: (...args) => real.complete(...args),
            release: (...args) => real.release(...args),
            recordCutoutRun: (...args) => real.recordCutoutRun(...args),
            sellerCutoutUse: (...args) => real.sellerCutoutUse(...args),
            recordSellerCutout: (...args) => real.recordSellerCutout(...args),
            readySetHasCutout: (...args) => real.readySetHasCutout(...args),
            cutoutGate: (...args) => real.cutoutGate(...args),
          };
          const imageId = await queuedPhoto();
          expect(await runOnce(withEngine({}, asPlatform))).toBe(true);
          expect(await cutoutStep(imageId)).toMatch(/^ok:local-cpu@fake01/);
          expect(await countRows(imageId)).toEqual([]);
        });

        it('the claimed job names the owning seller of a seller product', async () => {
          await drain();
          await queuedPhoto();
          const job = await inUnit(() =>
            new PrismaPhotoStudioJobStore(persistence.service).claim(
              market,
              'test-worker',
              T0,
              T0.add({ minutes: 2 }),
            ),
          );
          expect(job?.sellerId).toBe(SELLER);
          // Back in the queue, then processed like any other.
          await inUnit(() =>
            new PrismaPhotoStudioJobStore(persistence.service).release(
              market,
              job!.id,
              'test-worker',
              T0,
              { retry: true, steps: [] },
            ),
          );
          await drain();
        });

        describe('Remove background and the seller quota read (phase 2d, PR 3)', () => {
          // The real settings with the studio on (this file keeps the Market's stored studio off).
          const studioOnRepo = (): PrismaPhotoStudioRepository =>
            Object.assign(Object.create(studio) as PrismaPhotoStudioRepository, {
              currentSettings: async (...args: Parameters<typeof studio.currentSettings>) => {
                const current = await studio.currentSettings(...args);
                return current === null ? null : { ...current, enabled: true };
              },
            });
          const common = () => ({
            unitOfWork: persistence.unitOfWork,
            products,
            images,
            photoStudio: studioOnRepo(),
            photoStudioEntitlements: {
              ofSeller: () => Promise.resolve(sellerGrant),
              ofOwnSeller: () => Promise.resolve(sellerGrant),
            },
            calendar,
            clock: workerClock,
          });
          const ask = (productId: string, imageId: string, context = sellerContext()) =>
            new OwnProductImageRemoveBackground(gate, {
              ...common(),
              // A request comes after the upload's job (the newer set replaces the older one).
              clock: new FixedClock(T0.add({ minutes: 1 })),
              ids: { next: <K extends string>() => uuid7() as Id<K> },
            }).execute(context, { productId, imageId });
          const codeOf = async (answer: ReturnType<typeof ask>) => {
            const result = await answer;
            return result.ok ? 'ok' : result.error.code;
          };
          const quota = async () => {
            const result = await new OwnPhotoStudioQuotaRead(gate, common()).execute(
              sellerContext(),
              {},
            );
            if (!result.ok) throw new Error(result.error.code);
            return result.value;
          };
          const backgroundOf = async (productId: string, imageId: string) => {
            const result = await new OwnProductImageList(gate, {
              unitOfWork: persistence.unitOfWork,
              products,
              images,
            }).execute(sellerContext(), { productId });
            if (!result.ok) throw new Error(result.error.code);
            return result.value.find((image) => image.imageId === imageId)!.studio.background;
          };
          const newestCutoutStep = async (imageId: string): Promise<string> => {
            const rows = await app.query<{ steps: { step: string; outcome: string }[] }>(
              `SELECT steps FROM catalog.photo_studio_jobs WHERE market_id = $1 AND image_id = $2
                ORDER BY created_at DESC, id DESC LIMIT 1`,
              [market.marketId, imageId],
            );
            return rows.rows[0]?.steps.find((step) => step.step === 'cutout')?.outcome ?? '';
          };
          const processedPhoto = async () => {
            const product = await newProduct();
            const imageId = (await uploaded(product.state.id)).imageId;
            expect(await runOnce(withEngine())).toBe(true);
            return { productId: product.state.id, imageId };
          };

          // The jobs the tests above queued are built here with their own allowance, not inside
          // the first test's 30 s (each job builds every size with the invisible mark, 3g).
          beforeAll(async () => {
            await drain();
          }, 180_000);

          // The manual-plan story runs in four tests, in order, each with its own 30 s: every
          // processed photo and every worker run builds all the studio sizes, and the whole story
          // in one test passed the limit on a loaded CI machine. The tests share the first photo
          // and the month's use count; nothing is weakened and no timeout is raised.
          let manualUsed = 0;
          let manualFirst: { productId: Id<'Product'>; imageId: string };
          const reprocessAgain = (imageId: string, productId: Id<'Product'>, version: number) =>
            inUnit(() =>
              studio.enqueueMany(market, [
                {
                  id: uuid7() as Id<'PhotoStudioJob'>,
                  imageId: imageId as Id<'ProductImage'>,
                  productId,
                  settingsVersion: version,
                  engineVersion: STUDIO_ENGINE_VERSION,
                  priority: 2,
                  createdAt: T0.add({ seconds: 2 }),
                },
              ]),
            );
          const manualPlan = () => {
            // The four tests share state and run in order; a lone run (-t) needs the first test.
            expect(manualFirst).toBeDefined();
            sellerGrant = { cutoutMode: 'manual', cutoutsPerMonth: manualUsed + 1 };
          };

          it('a manual plan cuts out only the photo the seller asks for, counted once', async () => {
            await drain();
            await switchTo('local-cpu', 5000);
            const used = (await useOf(uuid7())).used;
            manualUsed = used;
            sellerGrant = { cutoutMode: 'manual', cutoutsPerMonth: used + 1 };
            const first = await processedPhoto();
            manualFirst = first;
            expect(await newestCutoutStep(first.imageId)).toBe('skipped:plan-manual');
            expect(await backgroundOf(first.productId, first.imageId)).toBe('kept');
            expect(await quota()).toEqual({
              available: true,
              cutoutMode: 'manual',
              cutoutsPerMonth: used + 1,
              used,
              resetsOn: month.add({ months: 1 }).toString(),
            });

            expect(await codeOf(ask(first.productId, first.imageId))).toBe('ok');
            expect(await backgroundOf(first.productId, first.imageId)).toBe('requested');
            // One open request per photo.
            expect(await codeOf(ask(first.productId, first.imageId))).toBe('cutout.in-progress');

            const before = cutouts;
            expect(await runOnce(withEngine())).toBe(true);
            expect(cutouts).toBe(before + 1);
            expect(await newestCutoutStep(first.imageId)).toMatch(/^ok:local-cpu@fake01/);
            expect(await countRows(first.imageId)).toEqual([
              { seller_id: SELLER, month: month.toString() },
            ]);
            expect(await backgroundOf(first.productId, first.imageId)).toBe('removed');
            expect((await quota()).used).toBe(used + 1);
            expect(await codeOf(ask(first.productId, first.imageId))).toBe(
              'cutout.already-removed',
            );

            // Re-process all (3b) queues the photo again under the manual plan: it was counted, so
            // its background is removed again without counting, not brought back (gap of 3.19i).
            const current = await inUnit(() => studio.currentSettings(market));
            await inUnit(() =>
              studio.enqueueMany(market, [
                {
                  id: uuid7() as Id<'PhotoStudioJob'>,
                  imageId: first.imageId as Id<'ProductImage'>,
                  productId: first.productId,
                  settingsVersion: current!.version,
                  engineVersion: STUDIO_ENGINE_VERSION,
                  priority: 2,
                  createdAt: T0.add({ seconds: 1 }),
                },
              ]),
            );
            expect(await runOnce(withEngine())).toBe(true);
            expect(await newestCutoutStep(first.imageId)).toMatch(/^ok:local-cpu@fake01/);
            expect(await backgroundOf(first.productId, first.imageId)).toBe('removed');
            expect((await quota()).used).toBe(used + 1);
          });

          it('a refused or unreadable cutout keeps the removed background (manual plan, Re-process all)', async () => {
            manualPlan();
            const first = manualFirst;

            // The Market refuses the cutout for now (daily cap reached) on a later Re-process all:
            // the job is deferred and the removed background is kept, not replaced.
            await switchTo('local-cpu', Math.max(1, await runsNow()));
            const later = await inUnit(() => studio.currentSettings(market));
            await reprocessAgain(first.imageId, first.productId, later!.version);
            expect(await runOnce(withEngine())).toBe(true);
            const deferred = await app.query<{ status: string; failure_code: string }>(
              `SELECT status, failure_code FROM catalog.photo_studio_jobs
                WHERE market_id = $1 AND image_id = $2 AND settings_version = $3`,
              [market.marketId, first.imageId, later!.version],
            );
            expect(deferred.rows).toEqual([{ status: 'failed', failure_code: 'cutout-deferred' }]);
            expect(await backgroundOf(first.productId, first.imageId)).toBe('removed');

            // The membership answer cannot be read (an outage): a passing refusal too, so the
            // removed background is kept (Mohammad).
            await switchTo('local-cpu', 5000);
            const outage = await inUnit(() => studio.currentSettings(market));
            const grantBefore = sellerGrant;
            sellerGrant = null;
            try {
              await reprocessAgain(first.imageId, first.productId, outage!.version);
              expect(await runOnce(withEngine())).toBe(true);
              const unread = await app.query<{ status: string; failure_code: string }>(
                `SELECT status, failure_code FROM catalog.photo_studio_jobs
                  WHERE market_id = $1 AND image_id = $2 AND settings_version = $3`,
                [market.marketId, first.imageId, outage!.version],
              );
              expect(unread.rows).toEqual([{ status: 'failed', failure_code: 'cutout-deferred' }]);
              expect(await backgroundOf(first.productId, first.imageId)).toBe('removed');
            } finally {
              sellerGrant = grantBefore;
            }
          });

          it('a photo removed before quotas is not counted (manual plan, Re-process all)', async () => {
            manualPlan();
            await switchTo('local-cpu', 5000);

            // A photo whose background was removed before quotas (phase 2c-1) is not counted:
            // under this manual plan a Re-process all keeps the removed background (Mohammad).
            const early = await processedPhoto();
            await app.query(
              `UPDATE catalog.photo_studio_jobs
                  SET steps = steps || '[{"step":"cutout","outcome":"ok:local-cpu@seeded"}]'::jsonb
                WHERE market_id = $1 AND image_id = $2 AND status = 'done'`,
              [market.marketId, early.imageId],
            );
            expect(await backgroundOf(early.productId, early.imageId)).toBe('removed');
            await switchTo('local-cpu', 5000);
            const afterEarly = await inUnit(() => studio.currentSettings(market));
            await reprocessAgain(early.imageId, early.productId, afterEarly!.version);
            expect(await runOnce(withEngine())).toBe(true);
            const kept = await app.query<{ status: string; failure_code: string }>(
              `SELECT status, failure_code FROM catalog.photo_studio_jobs
                WHERE market_id = $1 AND image_id = $2 AND settings_version = $3`,
              [market.marketId, early.imageId, afterEarly!.version],
            );
            expect(kept.rows).toEqual([{ status: 'failed', failure_code: 'cutout-deferred' }]);
            expect(await backgroundOf(early.productId, early.imageId)).toBe('removed');
            expect(await countRows(early.imageId)).toEqual([]);
          });

          it('Re-process all never spends the quota, and a month with no photos left refuses a new photo', async () => {
            manualPlan();
            const used = manualUsed;
            // Re-process all never spends the quota: a photo not counted before keeps its
            // background even under an automatic plan with photos left this month.
            await switchTo('local-cpu', 5000);
            const uncounted = await processedPhoto();
            sellerGrant = { cutoutMode: 'automatic', cutoutsPerMonth: 100_000 };
            const latest = await inUnit(() => studio.currentSettings(market));
            await reprocessAgain(uncounted.imageId, uncounted.productId, latest!.version);
            const runsBefore = cutouts;
            expect(await runOnce(withEngine())).toBe(true);
            expect(cutouts).toBe(runsBefore);
            const reprocessed = await app.query<{ steps: { step: string; outcome: string }[] }>(
              `SELECT steps FROM catalog.photo_studio_jobs
                WHERE market_id = $1 AND image_id = $2 AND priority = 2`,
              [market.marketId, uncounted.imageId],
            );
            expect(reprocessed.rows[0]?.steps.find((step) => step.step === 'cutout')?.outcome).toBe(
              'skipped:reprocess-uncounted',
            );
            expect(await countRows(uncounted.imageId)).toEqual([]);
            sellerGrant = { cutoutMode: 'manual', cutoutsPerMonth: used + 1 };

            // The month's photos are used: a new photo is refused before it is queued.
            const second = await processedPhoto();
            expect(await codeOf(ask(second.productId, second.imageId))).toBe(
              'cutout.monthly-limit',
            );
            expect(await backgroundOf(second.productId, second.imageId)).toBe('kept');
          });

          it('refuses for the plan, the Market switch, the daily cap and another seller', async () => {
            await drain();
            await switchTo('local-cpu', 5000);
            sellerGrant = { cutoutMode: 'manual', cutoutsPerMonth: 100_000 };
            const { productId, imageId } = await processedPhoto();

            sellerGrant = { cutoutMode: 'off', cutoutsPerMonth: 100 };
            expect(await codeOf(ask(productId, imageId))).toBe('cutout.plan-off');
            sellerGrant = null;
            expect(await codeOf(ask(productId, imageId))).toBe('cutout.unavailable');
            expect(await quota()).toMatchObject({ cutoutMode: 'off', cutoutsPerMonth: 0 });

            sellerGrant = { cutoutMode: 'manual', cutoutsPerMonth: 100_000 };
            const stranger = testCallContext(
              market,
              testAuthenticatedActor(market, {
                population: 'seller',
                accountId: uuid7() as Id<'Account'>,
                sessionId: uuid7() as Id<'Session'>,
                sellerId: '01990000-0000-7000-8000-00000000d002' as Id<'Seller'>,
              }),
            );
            expect(await codeOf(ask(productId, imageId, stranger))).toBe('image.not-found');
            expect(await codeOf(ask(productId, uuid7()))).toBe('image.not-found');
            expect(await codeOf(ask(productId, 'not-an-id'))).toBe('validation.failed');

            await switchTo('local-cpu', Math.max(1, await runsNow()));
            expect(await codeOf(ask(productId, imageId))).toBe('cutout.daily-cap');

            // A seller never asks for more than half of the Market's daily cap (at most 100) in 24 hours.
            await switchTo('local-cpu', 5000);
            const busySeller = Object.assign(
              Object.create(studioOnRepo()) as PrismaPhotoStudioRepository,
              {
                cutoutRequestsSince: (_m: unknown, of: object) =>
                  Promise.resolve('sellerId' in of ? 100 : 0),
              },
            );
            const limited = await new OwnProductImageRemoveBackground(gate, {
              ...common(),
              photoStudio: busySeller,
              ids: { next: <K extends string>() => uuid7() as Id<K> },
            }).execute(sellerContext(), { productId, imageId });
            expect(limited.ok ? 'ok' : limited.error.code).toBe('cutout.retry-later');

            // A photo counted before runs without counting: at most one try in 24 hours.
            await switchTo('local-cpu', 5000);
            await inUnit(() =>
              new PrismaPhotoStudioJobStore(persistence.service).recordSellerCutout(market, {
                imageId: imageId as Id<'ProductImage'>,
                sellerId: SELLER,
                month,
                countedAt: T0,
              }),
            );
            expect(await codeOf(ask(productId, imageId))).toBe('ok');
            await switchTo('off', 5000);
            expect(await runOnce(withEngine())).toBe(true);
            expect(await newestCutoutStep(imageId)).toBe('skipped:switch-off');
            await switchTo('local-cpu', 5000);
            expect(await codeOf(ask(productId, imageId))).toBe('cutout.retry-later');

            await switchTo('off', 5000);
            expect(await codeOf(ask(productId, imageId))).toBe('cutout.unavailable');
            expect((await quota()).available).toBe(false);
            expect(await backgroundOf(productId, imageId)).toBe('kept');
          });

          it('a photo has at most one open request, and the upload key stays unique', async () => {
            const { productId, imageId } = await processedPhoto();
            const version = (
              await app.query<{ settings_version: number }>(
                'SELECT settings_version FROM catalog.photo_studio_jobs WHERE market_id = $1 AND image_id = $2',
                [market.marketId, imageId],
              )
            ).rows[0]!.settings_version;
            const insert = (requestedBy: string | null) =>
              app.query(
                `INSERT INTO catalog.photo_studio_jobs
                   (market_id, tenant_id, id, image_id, product_id, settings_version, engine_version,
                    status, priority, attempts, steps, created_at, cutout_requested_by)
                 VALUES ($1, $2, $3, $4, $5, $6, 'studio-1', 'queued', 0, 0, '[]', $7, $8)`,
                [
                  market.marketId,
                  market.tenantId,
                  uuid7(),
                  imageId,
                  productId,
                  version,
                  T0.toString(),
                  requestedBy,
                ],
              );
            await insert(uuid7());
            await expect(insert(uuid7())).rejects.toThrow(/photo_studio_jobs_open_request_key/);
            await expect(insert(null)).rejects.toThrow(/photo_studio_jobs_work_key/);
            await drain();
          });

          it('an admin re-processes one photo: one open job outside the upload key, no seller quota (3c)', async () => {
            const { productId, imageId } = await processedPhoto();
            const audits: AuditEntry[] = [];
            const admin = uuid7() as Id<'Account'>;
            const reprocess = new ProductImageStudioReprocess(gate, {
              unitOfWork: persistence.unitOfWork,
              images,
              photoStudio: studioOnRepo(),
              audit: {
                record: (_c: unknown, entry: AuditEntry) => {
                  audits.push(entry);
                  return Promise.resolve();
                },
              },
              clock: new FixedClock(T0.add({ minutes: 2 })),
              ids: { next: <K extends string>() => uuid7() as Id<K> },
            });
            const adminContext = testCallContext(
              market,
              testAuthenticatedActor(market, {
                population: 'admin',
                accountId: admin,
                sessionId: uuid7() as Id<'Session'>,
                sellerId: null,
              }),
            );
            const press = async () => {
              const result = await reprocess.execute(adminContext, { productId, imageId });
              return result.ok ? result.value : result.error.code;
            };
            // The upload's job at this version is done: the admin's is extra work all the same.
            const first = await press();
            expect(first).toEqual({ queued: true, settingsVersion: expect.any(Number) as number });
            expect(await press()).toBe('reprocess.pending');
            expect(audits).toHaveLength(1);
            const rows = await app.query<{
              priority: number;
              reprocess_requested_by: string | null;
              cutout_requested_by: string | null;
            }>(
              `SELECT priority, reprocess_requested_by, cutout_requested_by FROM catalog.photo_studio_jobs
                WHERE market_id = $1 AND image_id = $2 AND status = 'queued'`,
              [market.marketId, imageId],
            );
            expect(rows.rows).toEqual([
              { priority: 0, reprocess_requested_by: admin, cutout_requested_by: null },
            ]);

            // The worker takes it as Re-process all's: no seller quota.
            const store = new PrismaPhotoStudioJobStore(persistence.service);
            const claimed = await inUnit(() =>
              store.claim(market, 'w-3c', workerClock.now(), workerClock.now().add({ minutes: 5 })),
            );
            expect(claimed).toMatchObject({ imageId, reprocess: true, cutoutRequested: false });
            await inUnit(() =>
              store.release(market, claimed!.id, 'w-3c', workerClock.now(), {
                retry: false,
                code: 'unreadable',
                steps: [],
              }),
            );
            // Finished (failed here), it no longer holds the photo's one open slot.
            expect(await press()).toEqual({
              queued: true,
              settingsVersion: expect.any(Number) as number,
            });

            // A job is never both kinds of request.
            await expect(
              app.query(
                `INSERT INTO catalog.photo_studio_jobs
                   (market_id, tenant_id, id, image_id, product_id, settings_version, engine_version,
                    status, priority, attempts, steps, created_at, cutout_requested_by, reprocess_requested_by)
                 SELECT market_id, tenant_id, $3, image_id, product_id, settings_version, engine_version,
                        'queued', 0, 0, '[]', created_at, $4, $4
                   FROM catalog.photo_studio_jobs WHERE market_id = $1 AND image_id = $2 LIMIT 1`,
                [market.marketId, imageId, uuid7(), uuid7()],
              ),
            ).rejects.toThrow(/photo_studio_jobs_one_request_kind_check/);
            await drain();
          });

          it("an admin forces a photo's Original: the seller cannot choose the studio version until lifted (3c)", async () => {
            const { productId, imageId } = await processedPhoto();
            const audits: AuditEntry[] = [];
            const force = new ProductImageForceOriginal(gate, {
              unitOfWork: persistence.unitOfWork,
              images,
              audit: {
                record: (_c: unknown, entry: AuditEntry) => {
                  audits.push(entry);
                  return Promise.resolve();
                },
              },
              clock: workerClock,
            });
            const adminContext = testCallContext(
              market,
              testAuthenticatedActor(market, {
                population: 'admin',
                accountId: uuid7() as Id<'Account'>,
                sessionId: uuid7() as Id<'Session'>,
                sellerId: null,
              }),
            );
            const choose = (choice: 'studio' | 'original') =>
              new OwnProductImageStudioChoice(gate, {
                unitOfWork: persistence.unitOfWork,
                products,
                images,
                clock: workerClock,
              }).execute(sellerContext(), { productId, imageId, choice });
            const viewOf = async () => {
              const result = await new OwnProductImageList(gate, {
                unitOfWork: persistence.unitOfWork,
                products,
                images,
              }).execute(sellerContext(), { productId });
              if (!result.ok) throw new Error(result.error.code);
              return result.value.find((image) => image.imageId === imageId)!.studio;
            };

            // No choice row yet: the force writes one.
            const forced = await force.execute(adminContext, { productId, imageId, forced: true });
            expect(forced.ok && forced.value).toEqual({ forced: true, choice: 'original' });
            expect(await viewOf()).toMatchObject({ choice: 'original', originalForced: true });
            const refused = await choose('studio');
            expect(!refused.ok && refused.error.code).toBe('image.original-forced');
            // Choosing the Original again is fine and keeps the lock.
            expect((await choose('original')).ok).toBe(true);
            expect(await viewOf()).toMatchObject({ choice: 'original', originalForced: true });
            // The database keeps a locked photo on its Original.
            await expect(
              app.query(
                `UPDATE catalog.product_image_studio_choices SET choice = 'studio'
                  WHERE market_id = $1 AND image_id = $2`,
                [market.marketId, imageId],
              ),
            ).rejects.toThrow(/product_image_studio_choices_forced_check/);

            const lifted = await force.execute(adminContext, { productId, imageId, forced: false });
            expect(lifted.ok && lifted.value).toEqual({ forced: false, choice: 'original' });
            expect(await viewOf()).not.toHaveProperty('originalForced');
            expect((await choose('studio')).ok).toBe(true);
            expect(audits.map((a) => a.action)).toEqual([
              'catalog.product.image-original-forced-changed',
              'catalog.product.image-original-forced-changed',
            ]);
          });
        });

        it('a count row is written once and its month is a first day', async () => {
          await expect(
            app.query(
              'UPDATE catalog.photo_studio_seller_cutouts SET seller_id = seller_id WHERE market_id = $1',
              [market.marketId],
            ),
          ).rejects.toThrow(/permission denied|rejected|not allowed/i);
          await expect(app.query('TRUNCATE catalog.photo_studio_seller_cutouts')).rejects.toThrow();
          await expect(
            app.query(
              `INSERT INTO catalog.photo_studio_seller_cutouts
                 (market_id, tenant_id, image_id, seller_id, month, counted_at)
               VALUES ($1, $2, $3, $4, '2026-12-09', $5)`,
              [market.marketId, market.tenantId, uuid7(), SELLER, T0.toString()],
            ),
          ).rejects.toThrow(/month_check/);
        });
      });

      it('a mark number is written once, one per photo, and is a 32-bit number (3g)', async () => {
        await expect(
          app.query('UPDATE catalog.product_image_marks SET mark = mark WHERE market_id = $1', [
            market.marketId,
          ]),
        ).rejects.toThrow(/permission denied|rejected|not allowed/i);
        await expect(app.query('TRUNCATE catalog.product_image_marks')).rejects.toThrow();
        const insert = (mark: number | string, imageId: string) =>
          app.query(
            `INSERT INTO catalog.product_image_marks
               (market_id, tenant_id, mark, image_id, product_id, created_at)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [market.marketId, market.tenantId, mark, imageId, uuid7(), T0.toString()],
          );
        await expect(insert('4294967296', uuid7())).rejects.toThrow(/mark_check/);
        await expect(insert(-1, uuid7())).rejects.toThrow(/mark_check/);
        const image = uuid7();
        const free = 4_000_000_000 + Math.floor(Math.random() * 200_000_000);
        await insert(free, image);
        await expect(insert(free + 1, image)).rejects.toThrow(/image_id_key|duplicate/);
        await expect(insert(free, uuid7())).rejects.toThrow(/pkey|duplicate/);
      });

      it('a run row is written once, and the switch values are checked', async () => {
        await expect(
          app.query(
            'UPDATE catalog.photo_studio_cutout_runs SET engine = $2 WHERE market_id = $1',
            [market.marketId, 'other'],
          ),
        ).rejects.toThrow(/permission denied|rejected|not allowed/i);
        await expect(app.query('TRUNCATE catalog.photo_studio_cutout_runs')).rejects.toThrow();
        await expect(
          app.query(
            `INSERT INTO catalog.photo_studio_settings
               (market_id, tenant_id, version, enabled, background_hex, fill_percent, shadow_strength, retouch_strength, cutout_mode, created_at)
             VALUES ($1, $2, $3, false, '#FFFFFF', 85, 25, 50, 'gpu', $4)`,
            [market.marketId, market.tenantId, OWN_VERSION - 1, T0.toString()],
          ),
        ).rejects.toThrow(/cutout_mode_check/);
        await expect(
          app.query(
            `INSERT INTO catalog.photo_studio_settings
               (market_id, tenant_id, version, enabled, background_hex, fill_percent, shadow_strength, retouch_strength, cutout_daily_cap, created_at)
             VALUES ($1, $2, $3, false, '#FFFFFF', 85, 25, 50, 0, $4)`,
            [market.marketId, market.tenantId, OWN_VERSION - 1, T0.toString()],
          ),
        ).rejects.toThrow(/cutout_daily_cap_check/);
      });

      it('a second save of the same settings version adds nothing', async () => {
        const current = await inUnit(() => studio.currentSettingsRecord(market));
        expect(current?.settings.cutoutMode).toBeDefined();
        const again = await inUnit(() =>
          studio.appendSettings(market, current!.settings, T0, uuid7() as Id<'Account'>),
        );
        expect(again).toBe(false);
      });
    });
  });

  describe('one seller’s photo counts (3i)', () => {
    it('counts each clean photo once: Original, Studio, Processing, Failed, Waiting', async () => {
      const reader = new PrismaSellerPhotoStudioReader(persistence.service);
      // Studio off while the photos are uploaded: no job of its own, so each state is set by hand.
      const was = studioOn;
      studioOn = false;
      const seller = uuid7() as Id<'Seller'>;
      const other = uuid7() as Id<'Seller'>;
      type Pic = { productId: string; imageId: string };
      const photoOf = async (owner: Id<'Seller'>): Promise<Pic> => {
        const product = await newProduct(owner);
        const view = await uploaded(product.state.id, upload, { sellerId: owner });
        return { productId: product.state.id, imageId: view.imageId };
      };
      const addJob = async (p: Pic, status: 'queued' | 'done' | 'failed'): Promise<string> => {
        const id = uuid7();
        const extra =
          status === 'done'
            ? { finished_at: T0.toString() }
            : status === 'failed'
              ? { finished_at: T0.toString(), failure_code: 'engine' }
              : {};
        const row: Record<string, unknown> = {
          ...base,
          id,
          image_id: p.imageId,
          product_id: p.productId,
          settings_version: OWN_VERSION,
          engine_version: `e-${randomUUID().slice(0, 8)}`,
          status,
          priority: 0,
          attempts: 0,
          steps: '[]',
          created_at: T0.toString(),
          ...extra,
        };
        const columns = Object.keys(row);
        await app.query(
          `INSERT INTO catalog.photo_studio_jobs (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
          Object.values(row),
        );
        return id;
      };
      const addSet = async (p: Pic): Promise<void> => {
        const jobId = await addJob(p, 'done');
        await app.query(
          `INSERT INTO catalog.product_image_studio_renditions
             (market_id, tenant_id, image_id, product_id, job_id, size_code, format_code, object_key, sha256, byte_size, pixel_width, pixel_height)
           VALUES ($1, $2, $3, $4, $5, 'large', 'jpeg', $6, $7, 10, 10, 10)`,
          [
            market.marketId,
            market.tenantId,
            p.imageId,
            p.productId,
            jobId,
            `${p.productId}/${p.imageId}/studio-${jobId}/large.jpg`,
            Buffer.alloc(32),
          ],
        );
      };
      const choose = (p: Pic, forced: boolean) =>
        app.query(
          `INSERT INTO catalog.product_image_studio_choices
             (market_id, tenant_id, image_id, product_id, choice, chosen_at, chosen_by_account_id, original_forced)
           VALUES ($1, $2, $3, $4, 'original', $5, $6, $7)`,
          [
            market.marketId,
            market.tenantId,
            p.imageId,
            p.productId,
            T0.toString(),
            uuid7(),
            forced,
          ],
        );

      const chosen = await photoOf(seller);
      const forced = await photoOf(seller);
      const studioPhoto = await photoOf(seller);
      const queued = await photoOf(seller);
      const failed = await photoOf(seller);
      const retried = await photoOf(seller);
      await photoOf(seller);
      await photoOf(other);
      await choose(chosen, false);
      await choose(forced, true);
      await addSet(studioPhoto);
      await addJob(queued, 'queued');
      await addJob(failed, 'failed');
      // A failed job followed by a queued retry is Processing, not Failed.
      await addJob(retried, 'failed');
      await addJob(retried, 'queued');
      // A photo with a set and an Original choice counts as Original only.
      await addSet(chosen);

      studioOn = was;
      const counts = await inUnit(() => reader.counts(market, seller));
      expect(counts).toEqual({
        photos: 7,
        original: 2,
        originalForced: 1,
        studio: 1,
        processing: 2,
        failed: 1,
        waiting: 1,
      });
      const otherCounts = await inUnit(() => reader.counts(market, other));
      expect(otherCounts).toMatchObject({ photos: 1, waiting: 1 });
    });
  });

  describe('the table rules', () => {
    async function aPhoto() {
      const product = await newProduct();
      const view = await uploaded(product.state.id);
      return { productId: product.state.id, imageId: view.imageId };
    }
    const job = (productId: string, imageId: string, extra: Record<string, unknown>) => ({
      ...base,
      id: uuid7(),
      image_id: imageId,
      product_id: productId,
      settings_version: OWN_VERSION,
      engine_version: `e-${randomUUID().slice(0, 8)}`,
      status: 'queued',
      priority: 0,
      attempts: 0,
      steps: '[]',
      created_at: T0.toString(),
      ...extra,
    });
    const insertJob = (row: Record<string, unknown>) => {
      const columns = Object.keys(row);
      return app.query(
        `INSERT INTO catalog.photo_studio_jobs (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(row),
      );
    };

    it('refuses a master under a key that is not the photo’s own master key', async () => {
      const { productId, imageId } = await aPhoto();
      await expect(
        app.query(
          `INSERT INTO catalog.product_image_masters
             (market_id, tenant_id, image_id, product_id, object_key, sha256, byte_size, pixel_width, pixel_height, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, 10, 10, 10, $7)`,
          [
            market.marketId,
            market.tenantId,
            uuid7(),
            productId,
            `${productId}/${imageId}/large`,
            Buffer.alloc(32),
            T0.toString(),
          ],
        ),
      ).rejects.toThrow();
    });

    it('a master is written once', async () => {
      const { imageId } = await aPhoto();
      await expect(
        app.query(
          'UPDATE catalog.product_image_masters SET byte_size = 1 WHERE market_id = $1 AND image_id = $2',
          [market.marketId, imageId],
        ),
      ).rejects.toThrow();
    });

    it('a running job needs a lease, a finished one a time, a failed one a code', async () => {
      const { productId, imageId } = await aPhoto();
      await expect(insertJob(job(productId, imageId, { status: 'running' }))).rejects.toThrow(
        /running_check/,
      );
      await expect(insertJob(job(productId, imageId, { status: 'done' }))).rejects.toThrow(
        /finished_check/,
      );
      await expect(
        insertJob(job(productId, imageId, { status: 'failed', finished_at: T0.toString() })),
      ).rejects.toThrow(/failure_check/);
      await expect(insertJob(job(productId, imageId, { priority: 3 }))).rejects.toThrow(
        /priority_check/,
      );
      await expect(insertJob(job(productId, imageId, { steps: '{}' }))).rejects.toThrow(
        /steps_check/,
      );
      await expect(
        insertJob(job(productId, imageId, { settings_version: 2_000_000_000 })),
      ).rejects.toThrow(/settings_version_fkey/);
    });

    it('the worker can move a job along but not rewrite what it is', async () => {
      const { productId, imageId } = await aPhoto();
      const row = job(productId, imageId, {});
      await insertJob(row);
      const moved = await app.query(
        `UPDATE catalog.photo_studio_jobs
           SET status = 'running', locked_by = 'w1', lease_expires_at = $3, attempts = 1, started_at = $3
         WHERE market_id = $1 AND id = $2`,
        [market.marketId, row.id, T0.add({ seconds: 60 }).toString()],
      );
      expect(moved.rowCount).toBe(1);
      await expect(
        app.query(
          'UPDATE catalog.photo_studio_jobs SET engine_version = $3 WHERE market_id = $1 AND id = $2',
          [market.marketId, row.id, 'other'],
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(
        app.query('DELETE FROM catalog.photo_studio_jobs WHERE market_id = $1 AND id = $2', [
          market.marketId,
          row.id,
        ]),
      ).rejects.toThrow(/permission denied/);
    });
  });
});
