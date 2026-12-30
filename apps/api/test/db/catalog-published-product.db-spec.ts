import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PlatformCategory } from '../../src/modules/catalog/domain/platform-category';
import { Product } from '../../src/modules/catalog/domain/product';
import { configurableProductType } from '../../src/modules/catalog/domain/product-types/configurable';
import { PrismaPlatformCategoryRepository } from '../../src/modules/catalog/infrastructure/prisma-platform-category.repository';
import { PrismaProductRepository } from '../../src/modules/catalog/infrastructure/prisma-product.repository';
import {
  VariantTypeSettings,
  type VariantTypeSettingsContent,
} from '../../src/modules/catalog/domain/variant-type-settings';
import { PrismaVariantTypeSettingsStore } from '../../src/modules/catalog/infrastructure/prisma-variant-type-settings.store';
import { PrismaBrandReader } from '../../src/modules/catalog/infrastructure/prisma-brand.reader';
import { PrismaPublishedProductReader } from '../../src/modules/catalog/infrastructure/prisma-published-product.reader';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// `publishedProduct` reader on PostgreSQL, for both Market fixtures: the PUBLISHED revision's
// texts, categories (in revision order) and published Variants (in position order) only, a newer
// unpublished revision is never read, the locale fallback, a product that is not published, and
// the Market boundary (canary).

const T0 = Temporal.Instant.from('2026-10-16T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const LOCALES = { requested: 'en', fallback: 'ja' };

// A variant number is unique within its product; one running number is unique everywhere.
let variantNoSeq = 0;

describe.each(TEST_MARKETS)('catalog published product in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let owner: Client;
  let products: PrismaProductRepository;
  let reader: PrismaPublishedProductReader;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    products = new PrismaProductRepository(db.service);
    const units: Array<{ code: string; labels: Record<string, string> }> = [
      { code: 'kg', labels: { en: 'kg', 'fa-IR': 'کیلوگرم' } },
      { code: 'g', labels: { en: 'g' } },
    ];
    reader = new PrismaPublishedProductReader(db.service, () => units);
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

  interface Spec {
    texts: Record<string, { name: string; shortDescription?: string; description?: string }>;
    /** Variants of the revision in position order; `state` is the registry state. */
    variants: {
      state: 'proposed' | 'published' | 'retired';
      labels: Record<string, string>;
      /** Attribute code to option code; `size` and the position when absent. */
      options?: Record<string, string>;
    }[];
    /** The family groups of the (one) family revision and this revision's attribute values. */
    attributes?: { groups: unknown[]; values: Record<string, unknown> };
  }

  /** A product; `published` becomes the published revision, `draft` a newer one. */
  async function product(
    target: typeof market,
    published: Spec | null,
    draft: Spec | null = null,
  ): Promise<{ productId: Id<'Product'>; variantIds: string[]; categoryIds: string[] }> {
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
      groups: JSON.stringify((published ?? draft)?.attributes?.groups ?? []),
      author_kind: 'seed',
      created_at: T0.toString(),
    });
    const categoryIds: string[] = [];
    for (let index = 0; index < 2; index++) {
      const category = PlatformCategory.create({
        id: uuid7() as Id<'Category'>,
        revisionId: uuid7() as Id<'CategoryRevision'>,
        marketId: target.marketId,
        parentId: null,
        verticalRootCode: null,
        slug: `pp-${uuid7().slice(-10)}`,
        names: [{ locale: 'en', name: `Category ${index}` }],
        createdByKind: 'seed',
        now: T0,
      });
      if (!category.ok) throw new Error(category.error.code);
      await run(target, () =>
        new PrismaPlatformCategoryRepository(db.service).add(target, category.value),
      );
      categoryIds.push(category.value.state.id);
    }
    const variantIds: string[] = [];
    const states: string[] = [];
    const variantFor = async (state: string): Promise<string> => {
      const variantId = uuid7();
      await insert('product_variants', {
        id: variantId,
        ...base,
        product_id: productId,
        variant_model: 'options',
        variant_no: ++variantNoSeq,
        state: 'proposed',
        created_at: T0.toString(),
      });
      states.push(state);
      return variantId;
    };
    const revision = async (no: number, spec: Spec): Promise<string> => {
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
        attribute_values: JSON.stringify(spec.attributes?.values ?? {}),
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
      for (const [locale, text] of Object.entries(spec.texts)) {
        await insert('product_revision_texts', {
          ...base,
          revision_id: revisionId,
          locale,
          name: text.name,
          short_description: text.shortDescription ?? null,
          description: text.description ?? null,
        });
      }
      // Position order is the reverse of the categories' creation order.
      for (const [index, categoryId] of [...categoryIds].reverse().entries()) {
        await insert('product_revision_categories', {
          ...base,
          revision_id: revisionId,
          category_id: categoryId,
          position: index,
        });
      }
      for (const [index, variant] of spec.variants.entries()) {
        if (variantIds.length <= index) variantIds.push(await variantFor(variant.state));
        await insert('product_revision_variants', {
          ...base,
          revision_id: revisionId,
          variant_id: variantIds[index],
          product_id: productId,
          position: index,
          option_key: Object.entries(variant.options ?? { size: String(index) })
            .map(([key, value]) => `${key}=${value}`)
            .join('|'),
          option_values: JSON.stringify(variant.options ?? { size: String(index) }),
          labels: JSON.stringify(variant.labels),
        });
      }
      return revisionId;
    };
    if (published !== null) {
      const revisionId = await revision(1, published);
      await owner.query(
        `UPDATE catalog.products SET status = 'published', published_revision_id = $3
           WHERE market_id = $1 AND id = $2`,
        [target.marketId, productId, revisionId],
      );
    }
    if (draft !== null) await revision(2, draft);
    // The registry state is set last: a revision cannot carry a retired variant.
    for (const [index, state] of states.entries()) {
      if (state === 'proposed') continue;
      await owner.query(
        `UPDATE catalog.product_variants
            SET state = $3, published_at = now(), retired_at = CASE WHEN $3 = 'retired' THEN now() END
          WHERE market_id = $1 AND id = $2`,
        [target.marketId, variantIds[index], state],
      );
    }
    return { productId, variantIds, categoryIds };
  }

  const read = (productId: Id<'Product'>, locales = LOCALES) =>
    run(market, () => reader.read(market, productId, locales), true);

  it('returns the published content, never a newer unpublished revision', async () => {
    const a = await product(
      market,
      {
        texts: { en: { name: 'Dates', shortDescription: 'Sweet', description: 'Medjool' } },
        variants: [
          { state: 'published', labels: { en: '500 g' } },
          { state: 'published', labels: { en: '1 kg' } },
        ],
      },
      { texts: { en: { name: 'DRAFT NAME' } }, variants: [] },
    );

    const answer = await read(a.productId);

    expect(answer).toEqual({
      productId: a.productId,
      publishedRevisionId: expect.any(String) as unknown,
      name: 'Dates',
      shortDescription: 'Sweet',
      description: 'Medjool',
      categoryIds: [...a.categoryIds].reverse(),
      variants: [
        expect.objectContaining({ variantId: a.variantIds[0], position: 0, label: '500 g' }),
        expect.objectContaining({ variantId: a.variantIds[1], position: 1, label: '1 kg' }),
      ],
      // The Market has no `size` definition here: codes stand in, with the default settings.
      variantTypes: [
        {
          code: 'size',
          name: 'size',
          displayStyle: 'buttons',
          options: [
            { code: '0', label: '0', swatch: null },
            { code: '1', label: '1', swatch: null },
          ],
        },
      ],
      brand: null,
      specifications: [],
    });
    expect(JSON.stringify(answer)).not.toContain('DRAFT');
  });

  /**
   * An attribute definition with one PUBLISHED revision (and its options), by code; the code is
   * unique in the Market, so each test makes its own.
   */
  async function definition(
    target: typeof market,
    code: string,
    kind: {
      dataType: string;
      localizable?: boolean;
      status?: string;
      showOnProductPage?: boolean;
      names: Record<string, string>;
      /** The revision's `bounds` object (a measure keeps its unit settings in `measure`). */
      bounds?: Record<string, unknown>;
      options?: Record<string, { labels: Record<string, string>; mergedInto?: string }>;
      /** Archives the definition at the end, merged into another (attributes A8). */
      mergedInto?: { id: string; options: Record<string, string> };
    },
  ): Promise<string> {
    const base = { market_id: target.marketId, tenant_id: target.tenantId };
    const definitionId = uuid7();
    const revisionId = uuid7();
    await insert('attribute_definitions', {
      id: definitionId,
      ...base,
      code,
      data_type: kind.dataType,
      localizable: kind.localizable ?? false,
      status: kind.status ?? 'active',
      created_by_kind: 'seed',
      version: 1,
      created_at: T0.toString(),
    });
    await insert('attribute_definition_revisions', {
      id: revisionId,
      ...base,
      definition_id: definitionId,
      revision_no: 1,
      material: false,
      is_variant_option: false,
      bounds: JSON.stringify(kind.bounds ?? {}),
      names: JSON.stringify(kind.names),
      show_on_product_page: kind.showOnProductPage ?? true,
      author_kind: 'seed',
      created_at: T0.toString(),
    });
    for (const [index, [optionCode, option]] of Object.entries(kind.options ?? {}).entries()) {
      await insert('attribute_definition_revision_options', {
        ...base,
        revision_id: revisionId,
        option_code: optionCode,
        labels: JSON.stringify(option.labels),
        active: true,
        position: index,
        merged_into: option.mergedInto ?? null,
      });
    }
    await owner.query(
      `UPDATE catalog.attribute_definitions SET published_revision_id = $3
         WHERE market_id = $1 AND id = $2`,
      [target.marketId, definitionId, revisionId],
    );
    if (kind.mergedInto !== undefined) {
      await owner.query(
        `UPDATE catalog.attribute_definitions SET status = 'archived', merged_into_id = $3, version = 2
           WHERE market_id = $1 AND id = $2`,
        [target.marketId, definitionId, kind.mergedInto.id],
      );
      for (const [sourceCode, targetCode] of Object.entries(kind.mergedInto.options)) {
        await insert('attribute_merge_options', {
          ...base,
          source_id: definitionId,
          source_code: sourceCode,
          target_code: targetCode,
        });
      }
    }
    return definitionId;
  }

  describe('variant types', () => {
    const option = (label: string, extra: Record<string, string> = {}) => ({
      labels: { en: label, ...extra },
    });
    const axis = (code: string) => ({ code, required: true, isVariantOption: true });
    const settle = (
      definitionId: string,
      content: Pick<VariantTypeSettingsContent, 'displayStyle' | 'optionOrder' | 'swatches'>,
      optionCodes: readonly string[],
      target = market,
    ) => {
      const settings = VariantTypeSettings.create({
        marketId: target.marketId,
        definitionId: definitionId as Id<'AttributeDefinition'>,
        revisionId: uuid7() as Id<'VariantTypeSettingRevision'>,
        content: { ...content, sellerHelp: {} },
        optionCodes: new Set(optionCodes),
        locales: ['en'],
        now: T0,
      });
      if (!settings.ok) throw new Error(settings.error.code);
      return run(target, () =>
        new PrismaVariantTypeSettingsStore(db.service).add(
          target,
          settings.value,
          uuid7() as Id<'Account'>,
        ),
      );
    };
    const PACKS = { big: option('1 kg'), tiny: option('250 g'), mid: option('500 g') };

    it.each([
      ['manual', ['big', 'tiny', 'mid']],
      ['alphabetical', ['big', 'tiny', 'mid']],
      ['by-size', ['tiny', 'mid', 'big']],
    ] as const)('gives the options in the %s order', async (optionOrder, expected) => {
      const pack = `pack-${uuid7().slice(-8)}`;
      const id = await definition(market, pack, {
        dataType: 'select',
        names: { en: 'Pack' },
        options: { ...PACKS, unused: option('2 kg') },
      });
      await settle(id, { displayStyle: 'dropdown', optionOrder, swatches: {} }, []);
      const a = await product(market, {
        texts: { en: { name: 'Rice' } },
        variants: ['mid', 'big', 'tiny'].map((code) => ({
          state: 'published' as const,
          labels: { en: code },
          options: { [pack]: code },
        })),
      });

      const types = (await read(a.productId))?.variantTypes;

      expect(types?.map(({ code, name, displayStyle }) => ({ code, name, displayStyle }))).toEqual([
        { code: pack, name: 'Pack', displayStyle: 'dropdown' },
      ]);
      expect(types?.[0]?.options.map((o) => o.code)).toEqual(expected);
    });

    it('gives two axes in the feature set order, with colours only for swatches', async () => {
      const tag = uuid7().slice(-8);
      const [size, colour] = [`asize-${tag}`, `zcolour-${tag}`];
      await definition(market, size, {
        dataType: 'select',
        names: { en: 'Size' },
        options: { s: option('Small'), l: option('Large') },
      });
      const colourId = await definition(market, colour, {
        dataType: 'select',
        names: { en: 'Colour', 'fa-IR': 'رنگ' },
        options: { red: option('Red', { 'fa-IR': 'قرمز' }), blue: option('Blue') },
      });
      await settle(
        colourId,
        { displayStyle: 'swatches', optionOrder: 'alphabetical', swatches: { red: '#CC0000' } },
        ['red', 'blue'],
      );
      const pair = (s: string, c: string) => ({
        state: 'published' as const,
        labels: { en: `${s} ${c}` },
        options: { [size]: s, [colour]: c },
      });
      const a = await product(market, {
        texts: { en: { name: 'Shirt' } },
        variants: [pair('s', 'red'), pair('l', 'red'), pair('s', 'blue')],
        attributes: {
          groups: [{ groupCode: 'options', attributes: [axis(colour), axis(size)] }],
          values: {},
        },
      });

      expect((await read(a.productId))?.variantTypes).toEqual([
        {
          code: colour,
          name: 'Colour',
          displayStyle: 'swatches',
          options: [
            { code: 'blue', label: 'Blue', swatch: null },
            { code: 'red', label: 'Red', swatch: '#CC0000' },
          ],
        },
        {
          code: size,
          name: 'Size',
          displayStyle: 'buttons',
          options: [
            { code: 's', label: 'Small', swatch: null },
            { code: 'l', label: 'Large', swatch: null },
          ],
        },
      ]);
      const persian = (await read(a.productId, { requested: 'fa-IR', fallback: 'en' }))
        ?.variantTypes[0];
      expect(persian?.name).toBe('رنگ');
      expect(persian?.options.find((o) => o.code === 'red')?.label).toBe('قرمز');
    });

    it('gives attribute names, options and Variant labels in their own language, the texts unchanged', async () => {
      const tag = uuid7().slice(-8);
      const [size, colour, storage] = [`size-${tag}`, `colour-${tag}`, `storage-${tag}`];
      await definition(market, size, {
        dataType: 'select',
        names: { en: 'Size' },
        options: { s: option('Small', { fa: 'کوچک' }), l: option('Large', { fa: 'بزرگ' }) },
      });
      await definition(market, colour, {
        dataType: 'select',
        names: { en: 'Colour', fa: 'رنگ' },
        options: { red: option('Red', { fa: 'قرمز' }), blue: option('Blue') },
      });
      await definition(market, storage, {
        dataType: 'select',
        names: { en: 'Storage', fa: 'نگهداری' },
        options: { chilled: option('Chilled', { fa: 'در یخچال' }) },
      });
      const pair = (s: string, c: string, label: string) => ({
        state: 'published' as const,
        // As a revision submitted before the language was added: no Persian label is stored.
        labels: { en: label },
        options: { [size]: s, [colour]: c },
      });
      const a = await product(market, {
        texts: { en: { name: 'Shirt' }, fa: { name: 'پیراهن' } },
        variants: [
          pair('s', 'red', 'Red · Small'),
          pair('l', 'red', 'Family pack'),
          pair('s', 'blue', 'Blue · Small'),
        ],
        attributes: {
          groups: [
            { groupCode: 'options', attributes: [axis(colour), axis(size)] },
            {
              groupCode: 'details',
              attributes: [{ code: storage, required: false, isVariantOption: false }],
            },
          ],
          values: { [storage]: 'chilled' },
        },
      });

      const answer = await run(
        market,
        () =>
          reader.read(market, a.productId, {
            requested: 'en',
            fallback: 'en',
            attributes: 'fa',
          }),
        true,
      );

      // The page address is made of the name, so the texts do not follow the attributes' language.
      expect(answer?.name).toBe('Shirt');
      expect(answer?.specifications).toEqual([
        {
          groupCode: 'details',
          specifications: [
            { code: storage, name: 'نگهداری', value: { kind: 'text', text: 'در یخچال' } },
          ],
        },
      ]);
      expect(answer?.variantTypes.map((type) => type.name)).toEqual(['رنگ', 'Size']);
      expect(answer?.variantTypes[0]?.options.map((o) => [o.code, o.label]).sort()).toEqual([
        ['blue', 'Blue'],
        ['red', 'قرمز'],
      ]);
      // Built from the options; a typed label and one with an option without a name stay English.
      expect(answer?.variants.map((v) => v.label)).toEqual([
        'قرمز · کوچک',
        'Family pack',
        'Blue · Small',
      ]);
    });

    it('are empty for one Variant, and never read another Market settings', async () => {
      const pack = `pack-${uuid7().slice(-8)}`;
      await definition(market, pack, {
        dataType: 'select',
        names: { en: 'Pack' },
        options: PACKS,
      });
      const foreign = await definition(other, pack, {
        dataType: 'select',
        names: { en: 'CANARY' },
        options: PACKS,
      });
      await settle(
        foreign,
        { displayStyle: 'swatches', optionOrder: 'by-size', swatches: { big: '#00FF00' } },
        ['big'],
        other,
      );
      const packed = (code: string) => ({
        state: 'published' as const,
        labels: { en: code },
        options: { [pack]: code },
      });
      const one = await product(market, {
        texts: { en: { name: 'One' } },
        variants: [packed('big')],
      });
      const two = await product(market, {
        texts: { en: { name: 'Two' } },
        variants: [packed('big'), packed('tiny')],
      });

      expect((await read(one.productId))?.variantTypes).toEqual([]);
      const types = (await read(two.productId))?.variantTypes;
      expect(types?.[0]).toMatchObject({ name: 'Pack', displayStyle: 'buttons' });
      expect(JSON.stringify(types)).not.toMatch(/CANARY|00FF00/u);
    });
  });

  it('lists the published revision attribute values by family group, with names and labels in the asked locale', async () => {
    const tag = uuid7().slice(-8);
    const [origin, roast, tags, hidden, draftAttr, material] = [
      'origin',
      'roast',
      'tags',
      'hidden',
      'draftattr',
      'material',
    ].map((name) => `${name}-${tag}`) as [string, string, string, string, string, string];
    await definition(market, origin, {
      dataType: 'text',
      names: { en: 'Country of origin', 'fa-IR': 'کشور سازنده' },
    });
    await definition(market, roast, {
      dataType: 'select',
      names: { en: 'Roast' },
      options: {
        dark: { labels: { en: 'Dark', 'fa-IR': 'تیره' } },
        black: { labels: { en: 'Black' }, mergedInto: 'dark' },
      },
    });
    await definition(market, tags, {
      dataType: 'multi-select',
      names: { en: 'Diet' },
      options: { halal: { labels: { en: 'Halal' } }, vegan: { labels: { en: 'Vegan' } } },
    });
    await definition(market, hidden, {
      dataType: 'text',
      names: { en: 'Hidden' },
      showOnProductPage: false,
    });
    await definition(market, draftAttr, {
      dataType: 'text',
      names: { en: 'Draft' },
      status: 'draft',
    });
    await definition(market, material, {
      dataType: 'text',
      localizable: true,
      names: { en: 'Material' },
    });
    const entry = (code: string) => ({ code, required: false, isVariantOption: false });
    const a = await product(market, {
      texts: { en: { name: 'Dates' } },
      variants: [],
      attributes: {
        groups: [
          { groupCode: 'details', attributes: [entry(roast), entry(tags), entry(hidden)] },
          { groupCode: 'general', attributes: [entry(draftAttr), entry(origin), entry(material)] },
        ],
        values: {
          [origin]: 'Iran',
          [roast]: 'black',
          [tags]: ['halal', 'gone', 'vegan'],
          [hidden]: 'secret',
          [draftAttr]: 'not yet',
          [material]: { en: 'Cotton' },
        },
      },
    });

    const english = (await read(a.productId))?.specifications;
    expect(english).toEqual([
      {
        groupCode: 'details',
        specifications: [
          { code: roast, name: 'Roast', value: { kind: 'text', text: 'Dark' } },
          { code: tags, name: 'Diet', value: { kind: 'list', items: ['Halal', 'Vegan'] } },
        ],
      },
      {
        groupCode: 'general',
        specifications: [
          { code: origin, name: 'Country of origin', value: { kind: 'text', text: 'Iran' } },
          { code: material, name: 'Material', value: { kind: 'text', text: 'Cotton' } },
        ],
      },
    ]);
    expect(JSON.stringify(english)).not.toContain('secret');
    // The asked locale wins where the admin wrote it, the fallback fills the rest.
    const persian = (await read(a.productId, { requested: 'fa-IR', fallback: 'en' }))
      ?.specifications;
    expect(persian?.[0]?.specifications[0]).toEqual({
      code: roast,
      name: 'Roast',
      value: { kind: 'text', text: 'تیره' },
    });
    expect(persian?.[1]?.specifications[0]).toEqual({
      code: origin,
      name: 'کشور سازنده',
      value: { kind: 'text', text: 'Iran' },
    });
  });

  it('shows a measure in the seller unit with the Market unit label, from the published revision', async () => {
    const tag = uuid7().slice(-8);
    const weight = `weight-${tag}`;
    const volume = `volume-${tag}`;
    await definition(market, weight, {
      dataType: 'measure',
      names: { en: 'Net weight' },
      bounds: { measure: { dimension: 'mass', units: ['g', 'kg'], defaultUnit: 'g', decimals: 3 } },
    });
    // A unit the Market does not list ('l' has no label) leaves the row out; a count shows none.
    await definition(market, volume, {
      dataType: 'measure',
      names: { en: 'Volume' },
      bounds: { measure: { dimension: 'volume', units: ['l'], defaultUnit: 'l', decimals: 2 } },
    });
    const entry = (code: string) => ({ code, required: false, isVariantOption: false });
    const a = await product(market, {
      texts: { en: { name: 'Rice' } },
      variants: [],
      attributes: {
        groups: [{ groupCode: 'details', attributes: [entry(weight), entry(volume)] }],
        values: {
          [weight]: { value: '500', unit: 'kg' },
          [volume]: { value: '1500', unit: 'l' },
        },
      },
    });
    expect((await read(a.productId))?.specifications).toEqual([
      {
        groupCode: 'details',
        specifications: [
          {
            code: weight,
            name: 'Net weight',
            value: { kind: 'measure', value: '0.5', unitLabel: 'kg' },
          },
        ],
      },
    ]);
    const persian = (await read(a.productId, { requested: 'fa-IR', fallback: 'en' }))
      ?.specifications[0]?.specifications[0]?.value;
    expect(persian).toEqual({ kind: 'measure', value: '0.5', unitLabel: 'کیلوگرم' });
  });

  it('reads a merged attribute as its target: name, label, code, and the target value wins', async () => {
    const tag = uuid7().slice(-8);
    const [container, pack] = [`container-${tag}`, `pack-${tag}`];
    const targetId = await definition(market, container, {
      dataType: 'select',
      names: { en: 'Container' },
      options: { tin: { labels: { en: 'Tin' } }, jar: { labels: { en: 'Jar' } } },
    });
    await definition(market, pack, {
      dataType: 'select',
      names: { en: 'Pack type' },
      options: { can: { labels: { en: 'Can' } } },
      mergedInto: { id: targetId, options: { can: 'tin' } },
    });
    const entry = (code: string) => ({ code, required: false, isVariantOption: false });
    // The family lists only the merged attribute: the target is read for it.
    const alone = await product(market, {
      texts: { en: { name: 'Tins' } },
      variants: [],
      attributes: {
        groups: [{ groupCode: 'details', attributes: [entry(pack)] }],
        values: { [pack]: 'can' },
      },
    });
    expect((await read(alone.productId))?.specifications).toEqual([
      {
        groupCode: 'details',
        specifications: [
          { code: container, name: 'Container', value: { kind: 'text', text: 'Tin' } },
        ],
      },
    ]);
    // A product that has a value of the target too shows that one, once.
    const both = await product(market, {
      texts: { en: { name: 'Jars' } },
      variants: [],
      attributes: {
        groups: [{ groupCode: 'details', attributes: [entry(pack), entry(container)] }],
        values: { [pack]: 'can', [container]: 'jar' },
      },
    });
    expect((await read(both.productId))?.specifications).toEqual([
      {
        groupCode: 'details',
        specifications: [
          { code: container, name: 'Container', value: { kind: 'text', text: 'Jar' } },
        ],
      },
    ]);
  });

  it('has no specifications for a product whose family lists none', async () => {
    const plain = await product(market, SPEC);
    expect((await read(plain.productId))?.specifications).toEqual([]);
  });

  /** A brand row (brands are shared by every Market); `draft` needs the seller who proposed it. */
  async function brand(status: 'active' | 'draft', name: string): Promise<string> {
    const id = uuid7();
    const slug = `pp-${uuid7().slice(-12)}`;
    await insert('brands', {
      id,
      slug,
      name,
      name_key: slug.replaceAll('-', ''),
      status,
      ...(status === 'draft' ? { proposed_by_seller_id: uuid7() } : {}),
      created_at: T0.toString(),
      updated_at: T0.toString(),
      version: 1,
    });
    return slug;
  }
  const setBrand = (target: typeof market, productId: string, slug: string) =>
    owner.query(
      `UPDATE catalog.products SET brand_id = (SELECT id FROM catalog.brands WHERE slug = $3)
        WHERE market_id = $1 AND id = $2`,
      [target.marketId, productId, slug],
    );
  const SPEC: Spec = {
    texts: { en: { name: 'Branded' } },
    variants: [{ state: 'published', labels: { en: 'A' } }],
  };

  it("carries the product's active brand, and none for a draft brand or no brand", async () => {
    const withBrand = await product(market, SPEC);
    const withDraft = await product(market, SPEC);
    const plain = await product(market, SPEC);
    const active = await brand('active', 'Saffron & Co');
    const draft = await brand('draft', 'Not Yet');
    await setBrand(market, withBrand.productId, active);
    await setBrand(market, withDraft.productId, draft);

    expect((await read(withBrand.productId))?.brand).toEqual({
      slug: active,
      name: 'Saffron & Co',
    });
    expect((await read(withDraft.productId))?.brand).toBeNull();
    expect((await read(plain.productId))?.brand).toBeNull();
  });

  it('lists the live products of an active brand in this Market only (public brand ids)', async () => {
    const brands = new PrismaBrandReader(db.service);
    const live = await product(market, SPEC);
    const unlisted = await product(market, SPEC);
    const foreign = await product(other, SPEC);
    const slug = await brand('active', 'Live Brand');
    const draftSlug = await brand('draft', 'Draft Brand');
    await setBrand(market, live.productId, slug);
    await setBrand(market, unlisted.productId, slug);
    await setBrand(other, foreign.productId, slug);
    const offer = async (target: typeof market, productId: string, listed: boolean) => {
      await owner.query(
        `INSERT INTO catalog.offers (id, market_id, tenant_id, seller_id, product_id, seller_sku,
           condition_code, description, handling, attestation_recorded_at, attestation_account_id,
           status, off_sale_type_not_allowed, off_sale_product_retired, off_sale_product_not_listed,
           off_sale_product_paused, off_sale_tag_suspended, off_sale_description_claim_text, listed,
           submitted_at, first_published_at, version, created_at)
         VALUES ($1,$2,$3,$4,$5,'SKU-LIVE','new','{"en":"x"}','SEALED_ORIGINAL',$6,$7,'published',
           false,$8,false,false,false,false,$9,$6,$6,1,$6)`,
        [
          uuid7(),
          target.marketId,
          target.tenantId,
          uuid7(),
          productId,
          T0.toString(),
          uuid7(),
          !listed,
          listed,
        ],
      );
    };
    await offer(market, live.productId, true);
    await offer(market, unlisted.productId, false);
    await offer(other, foreign.productId, true);
    const ids = (target: typeof market, slugOf: string, limit = 10) =>
      run(target, () => brands.liveProductIds(target, slugOf, limit), true);

    expect(await ids(market, slug)).toEqual([live.productId]);
    expect(await ids(other, slug)).toEqual([foreign.productId]);
    expect(await ids(market, draftSlug)).toEqual([]);
    expect(await ids(market, 'no-such-brand')).toEqual([]);

    // The showcase reads (showcases phase 1): brand tiles and the brand of each live product.
    const idOf = async (slugOf: string) =>
      (
        await owner.query<{ id: Id<'Brand'> }>('SELECT id FROM catalog.brands WHERE slug = $1', [
          slugOf,
        ])
      ).rows[0]!.id;
    const brandId = await idOf(slug);
    const draftId = await idOf(draftSlug);
    const lonely = await idOf(await brand('active', 'No Live Products'));
    const tiles = await run(
      market,
      () => brands.liveBrandsByIds(market, [brandId, draftId, lonely]),
      true,
    );
    expect(tiles.map((tile) => [tile.id, tile.slug, tile.name])).toEqual([
      [brandId, slug, 'Live Brand'],
    ]);
    const unbranded = await product(market, SPEC);
    await offer(market, unbranded.productId, true);
    const brandOf = await run(
      market,
      () =>
        brands.brandIdsOfLiveProducts(market, [
          live.productId,
          unlisted.productId,
          foreign.productId,
          unbranded.productId,
        ]),
      true,
    );
    expect([...brandOf]).toEqual([[live.productId, brandId]]);
    expect([
      ...(await run(other, () => brands.brandIdsOfLiveProducts(other, [foreign.productId]), true)),
    ]).toEqual([[foreign.productId, brandId]]);
  });

  it('leaves out a variant that is proposed or retired in the registry', async () => {
    const a = await product(market, {
      texts: { en: { name: 'Mixed' } },
      variants: [
        { state: 'published', labels: { en: 'A' } },
        { state: 'proposed', labels: { en: 'B' } },
        { state: 'retired', labels: { en: 'C' } },
        { state: 'published', labels: {} },
      ],
    });

    const answer = await read(a.productId);

    // Each variant carries its number, its code `{productCode}-{nn}` and its axes (V2).
    expect(answer?.variants.every((v) => /-\d{2,}$/.test(v.variantCode) && v.variantNo >= 1)).toBe(
      true,
    );
    expect(answer?.variants.map((v) => v.variantNo)).toEqual(
      [...(answer?.variants.map((v) => v.variantNo) ?? [])].sort((x, y) => x - y),
    );
    expect(answer?.variants).toEqual([
      expect.objectContaining({ variantId: a.variantIds[0], position: 0, label: 'A' }),
      expect.objectContaining({ variantId: a.variantIds[3], position: 3, label: null }),
    ]);
  });

  it('falls back to the default language, never to another one (ADR-0057 decision 4)', async () => {
    const a = await product(market, {
      texts: {
        ja: { name: 'Fallback name', shortDescription: 'Fallback short' },
        zz: { name: 'Other name', shortDescription: 'Other short', description: 'Other long' },
      },
      variants: [{ state: 'published', labels: { zz: 'Z' } }],
    });
    const b = await product(market, {
      texts: { zz: { name: 'Only name' } },
      variants: [{ state: 'published', labels: {} }],
    });

    const viaDefault = await read(a.productId);

    // The texts come as one set, from the default language; a label only in another language is
    // not shown (the old pick took the first key in sorted order).
    expect(viaDefault).toMatchObject({
      name: 'Fallback name',
      shortDescription: 'Fallback short',
      description: null,
    });
    expect(viaDefault?.variants[0]?.label).toBeNull();
    // No text in the asked or the default language: nothing to show, never another language.
    expect(await read(b.productId)).toBeNull();
  });

  it('answers null for a product with no published revision, however much draft content it has', async () => {
    const a = await product(market, null, {
      texts: { en: { name: 'DRAFT ONLY' } },
      variants: [{ state: 'published', labels: { en: 'x' } }],
    });

    expect(await read(a.productId)).toBeNull();
  });

  it('answers null for an unpublished product, an unknown id and a product of another Market (canary)', async () => {
    const spec: Spec = {
      texts: { en: { name: 'CANARY' } },
      variants: [{ state: 'published', labels: { en: 'CANARY' } }],
    };
    const foreign = await product(other, spec);
    const gone = await product(market, spec);
    await owner.query(
      `UPDATE catalog.products SET status = 'unpublished' WHERE market_id = $1 AND id = $2`,
      [market.marketId, gone.productId],
    );

    expect(await read(foreign.productId)).toBeNull();
    expect(await read(gone.productId)).toBeNull();
    expect(await read(uuid7() as Id<'Product'>)).toBeNull();
  });
});
