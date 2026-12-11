import { createHash } from 'node:crypto';
import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { Product } from '../../src/modules/catalog/domain/product';
import { configurableProductType } from '../../src/modules/catalog/domain/product-types/configurable';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import { PrismaPublishedImagesReader } from '../../src/modules/catalog/infrastructure/prisma-published-images.reader';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// The buyer-facing photo reads on PostgreSQL, for both Market fixtures: only photos of the
// CURRENT PUBLISHED revision of a PUBLISHED product that are not taken down, in revision order and
// at most the asked number, the rendition key of a public photo only, and the Market boundary
// (canary). A draft or pending-only photo, a photo of an older revision, a taken-down photo, an
// unpublished product and another Market's photo are never answered.

const T0 = Temporal.Instant.from('2026-10-21T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('catalog published images in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let owner: Client;
  let products: PrismaProductRepository;
  let reader: PrismaPublishedImagesReader;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    products = new PrismaProductRepository(db.service);
    reader = new PrismaPublishedImagesReader(db.service);
  });
  afterAll(async () => {
    await owner.end();
    await db.close();
  });

  const run = async <T>(target: typeof market, work: () => Promise<T>, readOnly = false) => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()), { readOnly });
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

  interface Photo {
    readonly id: string;
    readonly width: number;
    readonly height: number;
  }
  interface Made {
    readonly productId: Id<'Product'>;
    readonly publishedRevisionId: string | null;
    readonly revisions: string[];
    /** A photo uploaded to the product's library: in no revision until `attach`. */
    photo(width?: number, height?: number): Promise<Photo>;
    /** One more rendition row of a photo: a WebP or AVIF file besides its JPEG. */
    addFormat(photo: Photo, size: 'thumb' | 'medium' | 'large', format: string): Promise<void>;
    attach(revisionNo: number, ...photos: Photo[]): Promise<void>;
    takeDown(photo: Photo): Promise<void>;
  }

  /** A product with `revisionCount` revisions; the `published`-th one (if any) is published. */
  async function product(
    target: typeof market,
    options: { revisionCount: number; published: number | null },
  ): Promise<Made> {
    const created = Product.create({
      id: uuid7() as Id<'Product'>,
      marketId: target.marketId,
      scope: 'PLATFORM',
      sellerId: null,
      handler: configurableProductType,
      familyCode: 'default',
      productCode: `P${uuid7().replaceAll('-', '').slice(-12).toUpperCase()}`,
      variantId: null,
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    const productId = created.value.state.id;
    await run(target, () => products.add(target, created.value));
    const base = { market_id: target.marketId, tenant_id: target.tenantId };
    const familyId = uuid7();
    const familyRevisionId = uuid7();
    await insert('attribute_families', {
      id: familyId,
      ...base,
      code: `f-${uuid7().slice(-10)}`,
      status: 'active',
      created_by_kind: 'seed',
      version: 1,
      created_at: T0.toString(),
    });
    await insert('attribute_family_revisions', {
      id: familyRevisionId,
      ...base,
      family_id: familyId,
      revision_no: 1,
      groups: '[]',
      author_kind: 'seed',
      created_at: T0.toString(),
    });
    const revisions: string[] = [];
    for (let no = 1; no <= options.revisionCount; no++) {
      const revisionId = uuid7();
      await insert('product_revisions', {
        id: revisionId,
        ...base,
        product_id: productId,
        revision_no: no,
        revision_kind: 'submission',
        type_code: 'simple',
        base_revision_id: null,
        reverted_from_revision_id: null,
        family_revision_id: familyRevisionId,
        definition_revision_ids: [],
        tax_category_code: 'standard',
        attribute_values: '{}',
        field_provenance: null,
        sensitive: false,
        sensitive_reasons: [],
        content_schema_version: 1,
        content_hash: `sha256:${String(no).repeat(64)}`,
        author_kind: 'admin',
        author_account_id: uuid7(),
        acting_admin_account_id: null,
        submitted_at: T0.toString(),
      });
      revisions.push(revisionId);
    }
    const publishedRevisionId =
      options.published === null ? null : (revisions[options.published - 1] ?? null);
    if (publishedRevisionId !== null) {
      await owner.query(
        `UPDATE catalog.products SET status = 'published', published_revision_id = $3
           WHERE market_id = $1 AND id = $2`,
        [target.marketId, productId, publishedRevisionId],
      );
    }
    return {
      productId,
      publishedRevisionId,
      revisions,
      async photo(width = 1600, height = 1200): Promise<Photo> {
        const id = uuid7();
        await insert('product_images', {
          ...base,
          id,
          product_id: productId,
          uploader_account_id: uuid7(),
          state: 'clean',
          pixel_width: width,
          pixel_height: height,
          byte_size: 1234,
          created_at: T0.toString(),
        });
        for (const size of ['thumb', 'medium', 'large']) {
          await insert('product_image_renditions', {
            ...base,
            image_id: id,
            product_id: productId,
            size_code: size,
            object_key: `${productId}/${id}-${size}`,
            sha256: createHash('sha256').update(`${id}${size}`).digest(),
            byte_size: 99,
            pixel_width: width,
            pixel_height: height,
          });
        }
        return { id, width, height };
      },
      async addFormat(photo: Photo, size, format): Promise<void> {
        await insert('product_image_renditions', {
          ...base,
          image_id: photo.id,
          product_id: productId,
          size_code: size,
          format_code: format,
          object_key: `${productId}/${photo.id}/${size}-${format}`,
          sha256: createHash('sha256').update(`${photo.id}${size}${format}`).digest(),
          byte_size: 50,
          pixel_width: photo.width,
          pixel_height: photo.height,
        });
      },
      async attach(revisionNo: number, ...photos: Photo[]): Promise<void> {
        for (const [index, photo] of photos.entries()) {
          await insert('product_revision_images', {
            ...base,
            revision_id: revisions[revisionNo - 1],
            product_id: productId,
            image_id: photo.id,
            position: index + 1,
          });
        }
      },
      async takeDown(photo: Photo): Promise<void> {
        await owner.query(
          `UPDATE catalog.product_images
              SET state = 'taken-down', taken_down_at = now(),
                  taken_down_by_account_id = $3, takedown_reason_code = 'misleading'
            WHERE market_id = $1 AND id = $2`,
          [target.marketId, photo.id, uuid7()],
        );
      },
    };
  }

  const imagesOf = (productIds: Id<'Product'>[], perProduct = 8, target = market) =>
    run(target, () => reader.imagesOf(target, productIds, perProduct), true);
  const keyOf = (
    made: Made,
    photo: Photo,
    size: 'thumb' | 'medium' | 'large' | 'zoom' | 'og' = 'medium',
    target = market,
    productId: Id<'Product'> = made.productId,
    format: 'jpeg' | 'webp' | 'avif' = 'jpeg',
  ) =>
    run(
      target,
      () => reader.renditionKey(target, productId, photo.id as Id<'ProductImage'>, size, format),
      true,
    );
  const shape = (photos: Photo[]) =>
    photos.map(({ id, width, height }) => ({ imageId: id, width, height }));

  describe('imagesOf', () => {
    it("lists the published revision's photos in revision order, with their pixel sizes", async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const [a, b, c] = [
        await made.photo(1600, 1200),
        await made.photo(800, 800),
        await made.photo(640, 480),
      ] as [Photo, Photo, Photo];
      await made.attach(1, c, a, b);

      const answer = await imagesOf([made.productId]);

      expect(answer.get(made.productId)).toEqual(shape([c, a, b]));
    });

    it('answers many products at once and caps each at the asked number', async () => {
      const one = await product(market, { revisionCount: 1, published: 1 });
      const two = await product(market, { revisionCount: 1, published: 1 });
      const none = await product(market, { revisionCount: 1, published: 1 });
      const photos = [await one.photo(), await one.photo(), await one.photo()];
      await one.attach(1, ...photos);
      const second = await two.photo(500, 500);
      await two.attach(1, second);

      const answer = await imagesOf([one.productId, two.productId, none.productId], 2);

      expect(answer.get(one.productId)).toEqual(shape(photos.slice(0, 2)));
      expect(answer.get(two.productId)).toEqual(shape([second]));
      expect(answer.has(none.productId)).toBe(false);
    });

    it('never answers a photo that only a newer, unpublished revision holds', async () => {
      const made = await product(market, { revisionCount: 2, published: 1 });
      const live = await made.photo();
      const pendingOnly = await made.photo();
      await made.attach(1, live);
      await made.attach(2, live, pendingOnly);

      const answer = await imagesOf([made.productId]);

      expect(answer.get(made.productId)).toEqual(shape([live]));
    });

    it('never answers a photo of an older revision once a newer one is published', async () => {
      const made = await product(market, { revisionCount: 2, published: 2 });
      const old = await made.photo();
      const current = await made.photo();
      await made.attach(1, old);
      await made.attach(2, current);

      const answer = await imagesOf([made.productId]);

      expect(answer.get(made.productId)).toEqual(shape([current]));
    });

    it('never answers a photo in the library that no revision holds', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      await made.photo();

      expect((await imagesOf([made.productId])).size).toBe(0);
    });

    it('skips a taken-down photo and keeps the rest in order', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const [a, b, c] = [await made.photo(), await made.photo(), await made.photo()] as [
        Photo,
        Photo,
        Photo,
      ];
      await made.attach(1, a, b, c);
      await made.takeDown(a);

      const answer = await imagesOf([made.productId]);

      expect(answer.get(made.productId)).toEqual(shape([b, c]));
    });

    it('answers nothing for a product that is not published, however many photos it holds', async () => {
      const draft = await product(market, { revisionCount: 1, published: null });
      const gone = await product(market, { revisionCount: 1, published: 1 });
      for (const made of [draft, gone]) {
        const photo = await made.photo();
        await made.attach(1, photo);
      }
      await owner.query(
        `UPDATE catalog.products SET status = 'unpublished' WHERE market_id = $1 AND id = $2`,
        [market.marketId, gone.productId],
      );

      expect((await imagesOf([draft.productId, gone.productId])).size).toBe(0);
      expect((await imagesOf([uuid7() as Id<'Product'>])).size).toBe(0);
      expect((await imagesOf([])).size).toBe(0);
    });

    it("never answers another Market's product or photo (canary)", async () => {
      const foreign = await product(other, { revisionCount: 1, published: 1 });
      const photo = await foreign.photo();
      await foreign.attach(1, photo);

      expect((await imagesOf([foreign.productId])).size).toBe(0);
      expect((await imagesOf([foreign.productId], 8, other)).get(foreign.productId)).toEqual(
        shape([photo]),
      );
    });
  });

  describe('renditionKey', () => {
    it('gives the stored key of each rendition of a public photo', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const photo = await made.photo();
      await made.attach(1, photo);

      for (const size of ['thumb', 'medium', 'large'] as const) {
        expect(await keyOf(made, photo, size)).toBe(`${made.productId}/${photo.id}-${size}`);
      }
    });

    it('gives the WebP and AVIF key of a size beside its JPEG, and null for a format that was never written', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const photo = await made.photo();
      await made.attach(1, photo);
      await made.addFormat(photo, 'large', 'webp');

      expect(await keyOf(made, photo, 'large', market, made.productId, 'webp')).toBe(
        `${made.productId}/${photo.id}/large-webp`,
      );
      expect(await keyOf(made, photo, 'large')).toBe(`${made.productId}/${photo.id}-large`);
      expect(await keyOf(made, photo, 'large', market, made.productId, 'avif')).toBeNull();
      expect(await keyOf(made, photo, 'thumb', market, made.productId, 'webp')).toBeNull();
    });

    it('refuses a format outside jpeg, webp and avif, and a second row of the same size and format', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const photo = await made.photo();
      await made.addFormat(photo, 'large', 'avif');

      await expect(made.addFormat(photo, 'large', 'gif')).rejects.toThrow();
      await expect(made.addFormat(photo, 'large', 'avif')).rejects.toThrow();
    });

    it('is null for a photo that only a draft or pending revision holds, or that no revision holds', async () => {
      const made = await product(market, { revisionCount: 2, published: 1 });
      const pendingOnly = await made.photo();
      const unattached = await made.photo();
      await made.attach(2, pendingOnly);

      expect(await keyOf(made, pendingOnly)).toBeNull();
      expect(await keyOf(made, unattached)).toBeNull();
    });

    it('is null for a photo of an older revision', async () => {
      const made = await product(market, { revisionCount: 2, published: 2 });
      const old = await made.photo();
      await made.attach(1, old);

      expect(await keyOf(made, old)).toBeNull();
    });

    it('is null for a taken-down photo, and a takedown takes effect on the next read', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const photo = await made.photo();
      await made.attach(1, photo);
      expect(await keyOf(made, photo)).not.toBeNull();

      await made.takeDown(photo);

      expect(await keyOf(made, photo)).toBeNull();
    });

    it('is null for an unpublished product, an unknown id and a photo asked under another product', async () => {
      const draft = await product(market, { revisionCount: 1, published: null });
      const draftPhoto = await draft.photo();
      await draft.attach(1, draftPhoto);
      const live = await product(market, { revisionCount: 1, published: 1 });
      const livePhoto = await live.photo();
      await live.attach(1, livePhoto);

      expect(await keyOf(draft, draftPhoto)).toBeNull();
      expect(await keyOf(live, { id: uuid7(), width: 1, height: 1 })).toBeNull();
      expect(await keyOf(live, livePhoto, 'medium', market, draft.productId)).toBeNull();
    });

    it('is null from another Market, even with the same ids (canary)', async () => {
      const foreign = await product(other, { revisionCount: 1, published: 1 });
      const photo = await foreign.photo();
      await foreign.attach(1, photo);

      expect(await keyOf(foreign, photo)).toBeNull();
      expect(await keyOf(foreign, photo, 'medium', other)).not.toBeNull();
    });
  });
  describe('the studio version of a photo (photo studio 1d)', () => {
    const studioSettings = new Map<string, number>();
    /** A studio job of the photo with its files; `status` decides whether the files may be shown. */
    async function addStudio(
      made: Made,
      photo: Photo,
      options: {
        status?: string;
        createdAt?: string;
        size?: number;
        zoom?: boolean;
        og?: boolean;
      } = {},
    ): Promise<{ jobId: string; key: (size: string, format?: string) => string }> {
      const base = { market_id: market.marketId, tenant_id: market.tenantId };
      let version = studioSettings.get(market.marketId);
      if (version === undefined) {
        version = 2_000_000 + Math.floor(Math.random() * 1_000_000);
        studioSettings.set(market.marketId, version);
        await insert('photo_studio_settings', {
          ...base,
          version,
          enabled: false,
          background_hex: '#FFFFFF',
          fill_percent: 85,
          shadow_strength: 25,
          retouch_strength: 50,
          created_at: T0.toString(),
        });
      }
      const jobId = uuid7();
      const status = options.status ?? 'done';
      await insert('photo_studio_jobs', {
        ...base,
        id: jobId,
        image_id: photo.id,
        product_id: made.productId,
        settings_version: version,
        engine_version: `studio-${jobId.slice(-6)}`,
        status,
        priority: 0,
        attempts: 1,
        steps: '[]',
        created_at: options.createdAt ?? T0.toString(),
        ...(status === 'done' ? { finished_at: T0.toString() } : {}),
        ...(status === 'failed' ? { failure_code: 'unreadable', finished_at: T0.toString() } : {}),
        ...(status === 'running'
          ? {
              locked_by: 'w',
              lease_expires_at: T0.add({ hours: 1 }).toString(),
              heartbeat_at: T0.toString(),
              started_at: T0.toString(),
            }
          : {}),
      });
      const key = (size: string, format = 'jpeg') =>
        `${made.productId}/${photo.id}/studio-${jobId}/${size}${format === 'jpeg' ? '' : `-${format}`}`;
      const side = options.size ?? 1600;
      for (const size of ['thumb', 'medium', 'large', ...(options.zoom === true ? ['zoom'] : [])]) {
        for (const format of ['jpeg', 'webp']) {
          await insert('product_image_studio_renditions', {
            ...base,
            image_id: photo.id,
            product_id: made.productId,
            job_id: jobId,
            size_code: size,
            format_code: format,
            object_key: key(size, format),
            sha256: createHash('sha256').update(key(size, format)).digest(),
            byte_size: 80,
            pixel_width: side,
            pixel_height: side,
          });
        }
      }
      if (options.og === true) {
        await insert('product_image_studio_renditions', {
          ...base,
          image_id: photo.id,
          product_id: made.productId,
          job_id: jobId,
          size_code: 'og',
          format_code: 'jpeg',
          object_key: key('og'),
          sha256: createHash('sha256').update(key('og')).digest(),
          byte_size: 80,
          pixel_width: 1200,
          pixel_height: 630,
        });
      }
      return { jobId, key };
    }

    it('serves the studio files and reports the square size once the job is done', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const photo = await made.photo(900, 600);
      await made.attach(1, photo);
      const set = await addStudio(made, photo);

      expect(await keyOf(made, photo, 'medium')).toBe(set.key('medium'));
      expect(await keyOf(made, photo, 'large', market, made.productId, 'webp')).toBe(
        set.key('large', 'webp'),
      );
      expect((await imagesOf([made.productId])).get(made.productId)).toEqual([
        { imageId: photo.id, width: 1600, height: 1600 },
      ]);
    });

    it('serves the Original again when the Original was chosen', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const photo = await made.photo(900, 600);
      await made.attach(1, photo);
      await addStudio(made, photo);
      await owner.query(
        `INSERT INTO catalog.product_image_studio_choices
           (market_id, tenant_id, image_id, product_id, choice, chosen_at, chosen_by_account_id)
         VALUES ($1, $2, $3, $4, 'original', now(), $5)`,
        [market.marketId, market.tenantId, photo.id, made.productId, uuid7()],
      );

      expect(await keyOf(made, photo, 'medium')).toBe(`${made.productId}/${photo.id}-medium`);
      expect((await imagesOf([made.productId])).get(made.productId)).toEqual(shape([photo]));
    });

    it('keeps serving the Original while the job is not done, and after it failed', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const [queued, failed] = [await made.photo(900, 600), await made.photo(900, 600)] as [
        Photo,
        Photo,
      ];
      await made.attach(1, queued, failed);
      await addStudio(made, queued, { status: 'running' });
      await addStudio(made, failed, { status: 'failed' });

      for (const photo of [queued, failed]) {
        expect(await keyOf(made, photo, 'medium')).toBe(`${made.productId}/${photo.id}-medium`);
      }
      expect((await imagesOf([made.productId])).get(made.productId)).toEqual(
        shape([queued, failed]),
      );
    });

    it('serves the newest finished set, and the Original for a size or format the set lacks', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const photo = await made.photo(900, 600);
      await made.attach(1, photo);
      await addStudio(made, photo, { createdAt: T0.toString(), size: 1000 });
      const newer = await addStudio(made, photo, { createdAt: T0.add({ hours: 1 }).toString() });

      expect(await keyOf(made, photo, 'thumb')).toBe(newer.key('thumb'));
      // The set has no AVIF: the Original's file answers (here there is none either).
      expect(await keyOf(made, photo, 'thumb', market, made.productId, 'avif')).toBeNull();
    });

    it('serves the zoom file of the newest set, else its large file, else the Original large (3f)', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const [zoomed, plain, original] = [
        await made.photo(900, 600),
        await made.photo(900, 600),
        await made.photo(900, 600),
      ] as [Photo, Photo, Photo];
      await made.attach(1, zoomed, plain, original);
      const withZoom = await addStudio(made, zoomed, { zoom: true });
      expect(await keyOf(made, zoomed, 'zoom')).toBe(withZoom.key('zoom'));
      expect(await keyOf(made, zoomed, 'zoom', market, made.productId, 'webp')).toBe(
        withZoom.key('zoom', 'webp'),
      );
      // The zoom file never answers another size, and it does not change the reported size.
      expect(await keyOf(made, zoomed, 'large')).toBe(withZoom.key('large'));

      // An older set's zoom is never mixed with a newer set that has none.
      await addStudio(made, plain, { zoom: true, createdAt: T0.toString() });
      const newer = await addStudio(made, plain, { createdAt: T0.add({ hours: 1 }).toString() });
      expect(await keyOf(made, plain, 'zoom')).toBe(newer.key('large'));

      expect(await keyOf(made, original, 'zoom')).toBe(`${made.productId}/${original.id}-large`);
      await owner.query(
        `INSERT INTO catalog.product_image_studio_choices
           (market_id, tenant_id, image_id, product_id, choice, chosen_at, chosen_by_account_id)
         VALUES ($1, $2, $3, $4, 'original', now(), $5)`,
        [market.marketId, market.tenantId, zoomed.id, made.productId, uuid7()],
      );
      expect(await keyOf(made, zoomed, 'zoom')).toBe(`${made.productId}/${zoomed.id}-large`);
    });

    it('serves the og link preview of the newest set, else the large file (3f)', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const [withOg, older] = [await made.photo(900, 600), await made.photo(900, 600)] as [
        Photo,
        Photo,
      ];
      await made.attach(1, withOg, older);
      const set = await addStudio(made, withOg, { og: true });
      expect(await keyOf(made, withOg, 'og')).toBe(set.key('og'));
      const plain = await addStudio(made, older);
      expect(await keyOf(made, older, 'og')).toBe(plain.key('large'));
      // Not a square: the reported photo size stays the large one.
      expect((await imagesOf([made.productId])).get(made.productId)?.[0]).toEqual({
        imageId: withOg.id,
        width: 1600,
        height: 1600,
      });
    });

    it('refuses an og file that is not a 1200 x 630 JPEG', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const photo = await made.photo(900, 600);
      await made.attach(1, photo);
      const set = await addStudio(made, photo);
      const row = (format: string, width: number, height: number) =>
        insert('product_image_studio_renditions', {
          market_id: market.marketId,
          tenant_id: market.tenantId,
          image_id: photo.id,
          product_id: made.productId,
          job_id: set.jobId,
          size_code: 'og',
          format_code: format,
          object_key: set.key('og', format),
          sha256: createHash('sha256').update(`${format}${width}`).digest(),
          byte_size: 80,
          pixel_width: width,
          pixel_height: height,
        });
      await expect(row('webp', 1200, 630)).rejects.toThrow(/og_jpeg_check/);
      await expect(row('jpeg', 1200, 1200)).rejects.toThrow(/og_jpeg_check/);
    });

    it('never serves studio files of a taken-down photo or of another Market', async () => {
      const made = await product(market, { revisionCount: 1, published: 1 });
      const photo = await made.photo(900, 600);
      await made.attach(1, photo);
      await addStudio(made, photo);
      await made.takeDown(photo);
      expect(await keyOf(made, photo, 'medium')).toBeNull();

      const foreign = await product(other, { revisionCount: 1, published: 1 });
      const foreignPhoto = await foreign.photo();
      await foreign.attach(1, foreignPhoto);
      expect(await keyOf(foreign, foreignPhoto, 'medium')).toBeNull();
    });
  });
});
