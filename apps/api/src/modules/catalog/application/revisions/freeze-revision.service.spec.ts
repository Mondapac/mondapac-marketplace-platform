import { Temporal } from '@mondapac/shared-kernel';
import type { AttributeSchema, Id, MarketContext, MarketId } from '@mondapac/shared-kernel';
import { Product } from '../../domain/product';
import { configurableProductType } from '../../domain/product-types/configurable';
import { simpleProductType } from '../../domain/product-types/simple';
import type { WorkingCopy } from '../../domain/working-copy';
import type { AttributeRepository } from '../ports/attribute.repository';
import type { AttributeValueSuggestionStore } from '../ports/attribute-value-suggestion.store';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { ProductRevisionRepository } from '../ports/product-revision.repository';
import type { TopicBrief, TopicReader } from '../ports/topic.reader';
import { FreezeRevision } from './freeze-revision.service';
import { fixedFamilyResolver } from '../../../../../test/support/family-resolver';
import { fixedTaxRules } from '../../../../../test/support/category-tax';

const T0 = Temporal.Instant.from('2026-10-08T00:00:00Z');
const v = (n: number): Id<'Variant'> => `v${n}` as Id<'Variant'>;

// Two fixture Markets with a different default locale, tax list and variant limit.
// AU allows category depth 4, ZZ depth 3 (Market config `catalog.maxCategoryDepth`).
const MARKETS = [
  { code: 'AU', locale: 'en-AU', locales: ['en-AU'], tax: ['GST', 'GST_FREE'], max: 100, depth: 4 },
  {
    code: 'ZZ',
    locale: 'zz-ZZ',
    locales: ['yy-ZZ', 'zz-ZZ'],
    tax: ['STD', 'ZERO'],
    max: 3,
    depth: 3,
  },
] as const;

const ALL_LOCALES = ['en-AU', 'yy-ZZ', 'zz-ZZ'] as const;

const schemaOf = (): AttributeSchema => ({
  schemaRef: {
    familyCode: 'default',
    familyRevisionId: 'fam-rev-1' as Id,
    definitionRevisionIds: ['def-rev-1' as Id, 'def-rev-2' as Id],
  },
  fields: [
    {
      code: 'origin',
      dataType: 'text',
      localizable: false,
      required: true,
      isVariantOption: false,
      material: false,
      claimChecked: true,
      bounds: { maxLength: 20 },
    },
    {
      code: 'tagline',
      dataType: 'text',
      localizable: true,
      required: true,
      isVariantOption: false,
      material: false,
      claimChecked: true,
      bounds: { maxLength: 40 },
    },
    {
      code: 'size',
      dataType: 'select',
      localizable: false,
      required: false,
      isVariantOption: true,
      material: false,
      claimChecked: true,
      bounds: {
        options: [
          { code: 'l', labels: Object.fromEntries(ALL_LOCALES.map((l) => [l, `Large ${l}`])) },
          // Small has a label in the first locale only (V2: that locale alone gets a label).
          { code: 's', labels: { [ALL_LOCALES[0]]: `Small ${ALL_LOCALES[0]}` } },
        ],
      },
    },
  ],
});

describe.each(MARKETS)(
  'FreezeRevision in market $code',
  ({ code, locale, locales, tax, max, depth }) => {
    const market = { marketId: code as MarketId, tenantId: 'default' } as unknown as MarketContext;
    let schema: AttributeSchema | null;
    let service: FreezeRevision;

    beforeEach(() => {
      schema = schemaOf();
      const attributes = {
        loadSchema: () => Promise.resolve(schema),
        activeDefinitionCodes: (_m: MarketContext, codes: readonly string[]) =>
          Promise.resolve(new Set(codes.filter((c) => c !== 'stray'))),
      } as unknown as AttributeRepository;
      const policy: CatalogMarketPolicy = {
        taxCategoryCodes: () => tax,
        taxCategories: () => tax.map((code) => ({ code, labelKey: `catalog.tax.${code}` })),
        locales: () => ({ default: locale, supported: locales }),
        sensitiveChanges: () => {
          throw new Error('not used');
        },
        maxVariantsPerProduct: () => max,
        maxProductsBeforeApproval: () => 0,
        maxVariantAttributes: () => 2,
        units: () => [],
        maxCategoryDepth: () => depth,
        maxCategoryChangeTags: () => 50_000,
        maxCategoryImportRows: () => 2000,
        maxCategoryImportBytes: () => 5 * 1024 * 1024,
        productTypes: () => ['simple', 'configurable'],
        defaultFamily: () => 'default',
        conditions: () => ['new'],
        sellFromCatalogue: () => Promise.resolve(true),
        sellerCanCreateProduct: () => Promise.resolve(true),
        approvalRequired: () => Promise.resolve(true),
      };
      service = new FreezeRevision({
        taxRules: fixedTaxRules(),
        revisions: { find: () => Promise.resolve(null) },
        familyResolver: fixedFamilyResolver(),
        attributes,
        policy,
        handlerFor: (type) =>
          type === 'simple'
            ? simpleProductType
            : type === 'configurable'
              ? configurableProductType
              : undefined,
      });
    });

    function product(kind: 'simple' | 'configurable', variants = 2): Product {
      const created = Product.create({
        id: 'p1' as Id<'Product'>,
        marketId: code as MarketId,
        scope: 'SELLER',
        sellerId: 's1' as Id<'Seller'>,
        handler: kind === 'simple' ? simpleProductType : configurableProductType,
        familyCode: 'default',
        productCode: 'P00000001',
        variantId: kind === 'simple' ? v(1) : null,
        now: T0,
      });
      if (!created.ok) throw new Error(created.error.code);
      for (let n = 1; kind === 'configurable' && n <= variants; n += 1) {
        created.value.addVariant(v(n), 100, T0, 'seller');
      }
      return created.value;
    }

    const copyOf = (content: Record<string, unknown>): WorkingCopy => ({
      productId: 'p1' as Id<'Product'>,
      content,
      contentSchemaVersion: 1,
      baseRevisionId: null,
      lastSavedAt: T0,
      lastSavedByAccountId: 'a1' as Id<'Account'>,
    });

    const ready = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
      texts: { [locale]: { name: 'Dates' } },
      categoryIds: ['c1'],
      taxCategoryCode: tax[0],
      storageTemperature: 'chilled',
      attributeValues: { origin: 'AU', tagline: { [locale]: 'Sweet' } },
      imageIds: [],
      ...extra,
    });

    describe('food rules (diet and allergen plan, DA1 part 4)', () => {
      const field = (
        fieldCode: string,
        dataType: 'multi-select' | 'select' | 'boolean' | 'decimal',
        options: readonly string[] = [],
      ): AttributeSchema['fields'][number] => ({
        code: fieldCode,
        dataType,
        localizable: false,
        required: false,
        isVariantOption: false,
        material: false,
        claimChecked: true,
        bounds:
          dataType === 'decimal'
            ? { min: 0, max: 4000 }
            : { options: options.map((option) => ({ code: option })) },
      });
      // The Market's allergen list differs between the fixtures, as it does between Markets.
      const allergens =
        code === 'AU' ? ['milk', 'egg', 'wheat', 'gluten'] : ['milk', 'egg', 'celery'];
      const foodSchema = (): AttributeSchema => ({
        ...schemaOf(),
        fields: [
          ...schemaOf().fields,
          field('food-diet', 'multi-select', [
            'vegetarian',
            'no-animal-ingredients',
            'gluten-free',
          ]),
          field('food-contains', 'multi-select', allergens),
          field('food-may-contain', 'multi-select', allergens),
          field('food-allergen-statement-complete', 'boolean'),
          field('food-nutrition-basis', 'select', ['per-100g', 'per-100ml']),
          field('food-carbohydrate', 'decimal'),
          field('food-sugars', 'decimal'),
        ],
      });
      const issuesWith = async (food: Record<string, unknown>) => {
        const result = await service.freeze(
          market,
          product('simple'),
          copyOf(
            ready({
              attributeValues: { origin: 'AU', tagline: { [locale]: 'Sweet' }, ...food },
            }),
          ),
        );
        return result.ok
          ? []
          : result.error.code === 'revision.not-ready'
            ? result.error.issues
            : [{ path: '', code: result.error.code }];
      };

      it('freezes consistent food facts and an empty Food facts group', async () => {
        schema = foodSchema();
        expect(await issuesWith({})).toEqual([]);
        expect(
          await issuesWith({
            'food-diet': ['vegetarian'],
            'food-contains': ['milk'],
            'food-may-contain': ['egg'],
            'food-allergen-statement-complete': true,
            'food-nutrition-basis': 'per-100g',
            'food-carbohydrate': '12.5',
            'food-sugars': '4',
          }),
        ).toEqual([]);
      });

      it('refuses an allergen in both lists, a diet the allergens contradict and a panel without basis', async () => {
        schema = foodSchema();
        expect(
          await issuesWith({
            'food-diet': ['no-animal-ingredients'],
            'food-contains': ['milk', 'egg'],
            'food-may-contain': ['milk'],
            'food-sugars': '20',
            'food-carbohydrate': '10',
          }),
        ).toEqual([
          { path: 'food-may-contain', code: 'food-facts.contains-and-may-contain' },
          { path: 'food-diet', code: 'food-facts.diet-conflict' },
          { path: 'food-nutrition-basis', code: 'food-facts.basis-required' },
          { path: 'food-sugars', code: 'food-facts.sugars-over-carbohydrate' },
        ]);
      });

      it('applies no food rule to a feature set without Food facts', async () => {
        schema = schemaOf();
        const issues = await issuesWith({
          'food-contains': ['milk'],
          'food-may-contain': ['milk'],
        });
        expect(issues.some((issue) => issue.code.startsWith('food-facts.'))).toBe(false);
      });
    });

    describe('category rules (categories C5a)', () => {
      const node = (id: string, parentId: string | null, status = 'active') => ({
        id: id as Id<'Category'>,
        parentId: parentId as Id<'Category'> | null,
        status,
        mergedIntoId: null,
        slug: id,
        position: 0,
        names: [],
      });
      const tree = [
        node('d', null),
        node('g', 'd'),
        node('c1', 'g'),
        node('s1', 'c1'),
        node('c2', 'g'),
        node('c3', 'g'),
        node('ch', 'g', 'hidden'),
        node('ca', 'g', 'archived'),
        node('e', null),
        node('f', 'e'),
        node('k1', 'f'),
      ];
      const withTree = (nodes: readonly unknown[], taxRules = fixedTaxRules()): FreezeRevision =>
        new FreezeRevision({
          ...(service as unknown as { deps: ConstructorParameters<typeof FreezeRevision>[0] }).deps,
          categories: { nodes: () => Promise.resolve(nodes as never) },
          taxRules,
        });
      const issuesOf = async (categoryIds: string[]) => {
        const result = await withTree(tree).freeze(
          market,
          product('simple'),
          copyOf(ready({ categoryIds })),
        );
        return result.ok
          ? []
          : result.error.code === 'revision.not-ready'
            ? result.error.issues
            : [];
      };

      describe('the tax category against the main category (ADR-0073 decision 8)', () => {
        const other = tax.at(-1)!;
        // The tax fixtures of this file: AU has two tax categories, the synthetic Market three.
        const frozen = (
          rule: string | null | undefined,
          extra: Record<string, unknown> = {},
          of = product('simple'),
          published: Record<string, unknown> | null = null,
        ) => {
          const freeze = withTree(tree, fixedTaxRules(rule === undefined ? {} : { c1: rule }));
          const deps = (freeze as unknown as { deps: Record<string, unknown> }).deps;
          deps['revisions'] = {
            find: () => Promise.resolve(published === null ? null : { content: published }),
          };
          return freeze.freeze(market, of, copyOf(ready(extra)));
        };

        it("keeps the category's value as seen, and no reason for a product that follows it", async () => {
          const result = await frozen(tax[0], { taxReason: 'It is not needed at all.' });
          expect(result.ok && result.value.taxDefault).toEqual({ taxCategoryCode: tax[0] });
          expect(result.ok && result.value.content).not.toHaveProperty('taxReason');
        });
        it('asks for a reason when the author chose another tax category', async () => {
          expect(await frozen(other)).toEqual({
            ok: false,
            error: {
              code: 'revision.not-ready',
              issues: [{ path: 'taxReason', code: 'required' }],
            },
          });
          expect(await frozen(other, { taxReason: 'short' })).toMatchObject({
            error: { issues: [{ path: 'taxReason', code: 'invalid' }] },
          });
          const result = await frozen(other, { taxReason: '  Sold as\n a treat.  ' });
          expect(result.ok && result.value.taxDefault).toEqual({ taxCategoryCode: other });
          expect(result.ok && result.value.content.taxReason).toBe('Sold as a treat.');
        });
        it('asks for none in a category without a value, and records that the author had to choose', async () => {
          for (const rule of [null, undefined]) {
            const result = await frozen(rule);
            expect(result.ok && result.value.taxDefault).toEqual({ taxCategoryCode: null });
          }
        });
        it('does not ask again for a published product with the same tax and main category', async () => {
          const live = Product.restore({
            ...product('simple').state,
            publishedRevisionId: 'r0' as Id<'ProductRevision'>,
          });
          const before = { categoryIds: ['c1'], taxCategoryCode: tax[0], variants: [] };
          expect((await frozen(other, {}, live, before)).ok).toBe(true);
          expect((await frozen(other, {}, live, { ...before, categoryIds: ['c2'] })).ok).toBe(
            false,
          );
          expect((await frozen(other, {}, live, { ...before, taxCategoryCode: other })).ok).toBe(
            false,
          );
        });
      });

      it('accepts a level 3 category, and a level 4 one only where the Market depth is 4', async () => {
        expect(await issuesOf(['c1'])).toEqual([]);
        expect(await issuesOf(['c1', 's1'])).toEqual(
          depth === 4 ? [] : [{ path: 'categoryIds.1', code: 'category.level-not-allowed' }],
        );
      });
      it('accepts a hidden category and refuses an archived one with category.not-available', async () => {
        expect(await issuesOf(['ch'])).toEqual([]);
        expect(await issuesOf(['ca'])).toEqual([
          { path: 'categoryIds.0', code: 'category.not-available' },
        ]);
      });
      it('refuses a department or a group with category.level-not-allowed', async () => {
        expect(await issuesOf(['g'])).toEqual([
          { path: 'categoryIds.0', code: 'category.level-not-allowed' },
        ]);
        expect(await issuesOf(['d'])).toEqual([
          { path: 'categoryIds.0', code: 'category.level-not-allowed' },
        ]);
      });
      it('refuses a seller product category 2 or 3 under another department (category.not-same-branch)', async () => {
        expect(await issuesOf(['c1', 'c2', 'k1'])).toEqual([
          { path: 'categoryIds.2', code: 'category.not-same-branch' },
        ]);
        expect(await issuesOf(['k1', 'c1'])).toEqual([
          { path: 'categoryIds.1', code: 'category.not-same-branch' },
        ]);
        expect(await issuesOf(['c1', 'c2', 'c3'])).toEqual([]);
      });
      it('leaves a platform product free of the same-branch rule', async () => {
        const created = Product.create({
          id: 'p1' as Id<'Product'>,
          marketId: code as MarketId,
          scope: 'PLATFORM',
          sellerId: null,
          handler: simpleProductType,
          familyCode: 'default',
          productCode: 'P00000001',
          variantId: v(1),
          now: T0,
        });
        if (!created.ok) throw new Error(created.error.code);
        const result = await withTree(tree).freeze(
          market,
          created.value,
          copyOf(ready({ categoryIds: ['c1', 'k1'] })),
        );
        expect(result.ok).toBe(true);
      });
      it('refuses four categories and an unknown category', async () => {
        expect(await issuesOf(['c1', 's1', 'c2', 'c3'])).toContainEqual({
          path: 'categoryIds',
          code: 'too-many',
        });
        expect(await issuesOf(['nope'])).toEqual([{ path: 'categoryIds.0', code: 'unknown' }]);
      });
    });

    describe('seller activity scope (owner decision 2026-10-31)', () => {
      const scoped = (
        categoryIds: string[],
        allowed: readonly string[],
        target = product('simple'),
      ) =>
        service.freeze(market, target, copyOf(ready({ categoryIds })), {
          allowedCategoryIds: new Set(allowed),
        });
      const issuesOf = (result: Awaited<ReturnType<typeof scoped>>) =>
        result.ok ? [] : result.error.code === 'revision.not-ready' ? result.error.issues : [];

      it('refuses a seller product category outside the activities (category.not-in-activity)', async () => {
        expect(issuesOf(await scoped(['c1', 'c2', 'c3'], ['c1', 'c3']))).toEqual([
          { path: 'categoryIds.1', code: 'category.not-in-activity' },
        ]);
        expect(issuesOf(await scoped(['c1'], []))).toEqual([
          { path: 'categoryIds.0', code: 'category.not-in-activity' },
        ]);
        expect((await scoped(['c1', 'c2'], ['c1', 'c2'])).ok).toBe(true);
      });
      it('checks nothing without a scope, and never a platform product', async () => {
        expect((await service.freeze(market, product('simple'), copyOf(ready()))).ok).toBe(true);
        const created = Product.create({
          id: 'p1' as Id<'Product'>,
          marketId: code as MarketId,
          scope: 'PLATFORM',
          sellerId: null,
          handler: simpleProductType,
          familyCode: 'default',
          productCode: 'P00000001',
          variantId: v(1),
          now: T0,
        });
        if (!created.ok) throw new Error(created.error.code);
        expect((await scoped(['c1'], [], created.value)).ok).toBe(true);
      });
    });

    it('freezes a ready Simple draft with the server schema ref and a content hash', async () => {
      const result = await service.freeze(market, product('simple'), copyOf(ready()));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.content.schemaRef).toEqual({
        familyRevisionId: 'fam-rev-1',
        definitionRevisionIds: ['def-rev-1', 'def-rev-2'],
      });
      expect(result.value.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    });

    describe('topics (product tags T2)', () => {
      const T = (n: number) => `0197a1b2-0000-7000-8000-${String(n).padStart(12, '0')}`;
      const OTHER = code === 'AU' ? 'ZZ' : 'AU';
      // Topics per Market: T(1) active, T(2) archived, T(9) active in the OTHER Market only.
      const briefs: Record<string, TopicBrief[]> = {
        [code]: [
          {
            id: T(1) as Id<'Topic'>,
            slug: 'ramadan',
            status: 'active',
            names: { [locale]: 'Ramadan' },
          },
          { id: T(2) as Id<'Topic'>, slug: 'old', status: 'archived', names: { [locale]: 'Old' } },
          { id: T(3) as Id<'Topic'>, slug: 'bbq', status: 'active', names: { [locale]: 'BBQ' } },
        ],
        [OTHER]: [
          {
            id: T(9) as Id<'Topic'>,
            slug: 'other',
            status: 'active',
            names: { [locale]: 'Other' },
          },
        ],
      };
      const asked: string[][] = [];
      const reader: Pick<TopicReader, 'briefsOf'> = {
        briefsOf: (m, ids) => {
          asked.push([...ids]);
          return Promise.resolve((briefs[m.marketId] ?? []).filter((b) => ids.includes(b.id)));
        },
      };
      const withTopics = (
        publishedTopics: string[] | null = null,
      ): {
        service: FreezeRevision;
        subject: Product;
      } => {
        const deps = (service as unknown as { deps: Record<string, unknown> }).deps;
        const draft = product('simple');
        const subject =
          publishedTopics === null
            ? draft
            : new Proxy(draft, {
                get: (target, prop) =>
                  prop === 'state'
                    ? { ...target.state, publishedRevisionId: 'rev-1' as Id<'ProductRevision'> }
                    : (Reflect.get(target, prop, target) as unknown),
              });
        const revisions = {
          find: () => Promise.resolve({ content: { variants: [], topicIds: publishedTopics } }),
        } as unknown as ProductRevisionRepository;
        return {
          service: new FreezeRevision({ ...deps, topics: reader, revisions } as never),
          subject,
        };
      };
      const issuesOf = (result: Awaited<ReturnType<FreezeRevision['freeze']>>): string[] =>
        !result.ok && result.error.code === 'revision.not-ready'
          ? result.error.issues.map((issue) => `${issue.path}:${issue.code}`)
          : [];

      beforeEach(() => {
        asked.length = 0;
      });

      it('freezes active topics of the Market in the order entered, and looks nothing up without any', async () => {
        const { service: s, subject } = withTopics();
        const result = await s.freeze(market, subject, copyOf(ready({ topicIds: [T(3), T(1)] })));
        expect(result.ok && result.value.content.topicIds).toEqual([T(3), T(1)]);
        const none = await s.freeze(market, subject, copyOf(ready()));
        expect(none.ok && none.value.content.topicIds).toEqual([]);
        expect(asked).toHaveLength(1);
      });

      it('refuses an unknown topic and a topic of another Market the same way (unknown)', async () => {
        const { service: s, subject } = withTopics();
        const result = await s.freeze(
          market,
          subject,
          copyOf(ready({ topicIds: [T(1), T(9), T(77)] })),
        );
        expect(issuesOf(result)).toEqual(['topicIds.1:unknown', 'topicIds.2:unknown']);
      });

      it('refuses a newly added archived topic, and keeps one the published revision carries', async () => {
        const fresh = withTopics([T(1)]);
        expect(
          issuesOf(
            await fresh.service.freeze(
              market,
              fresh.subject,
              copyOf(ready({ topicIds: [T(1), T(2)] })),
            ),
          ),
        ).toEqual(['topicIds.1:archived']);
        const kept = withTopics([T(1), T(2)]);
        const result = await kept.service.freeze(
          market,
          kept.subject,
          copyOf(ready({ topicIds: [T(2), T(1)] })),
        );
        expect(result.ok && result.value.content.topicIds).toEqual([T(2), T(1)]);
        // Never published: an archived topic cannot be added at all.
        const never = withTopics();
        expect(
          issuesOf(
            await never.service.freeze(market, never.subject, copyOf(ready({ topicIds: [T(2)] }))),
          ),
        ).toEqual(['topicIds.0:archived']);
      });

      it('reports the shape problems of the domain without a lookup', async () => {
        const { service: s, subject } = withTopics();
        const result = await s.freeze(market, subject, copyOf(ready({ topicIds: [T(1), T(1)] })));
        expect(issuesOf(result)).toEqual(['topicIds.1:duplicate']);
        expect(asked).toHaveLength(0);
      });

      it('fails closed when no topic reader is wired', async () => {
        const result = await service.freeze(
          market,
          product('simple'),
          copyOf(ready({ topicIds: [T(1)] })),
        );
        expect(issuesOf(result)).toEqual(['topicIds.0:unavailable']);
      });

      it('gives the content a hash that covers the topics', async () => {
        const { service: s, subject } = withTopics();
        const a = await s.freeze(market, subject, copyOf(ready({ topicIds: [T(1)] })));
        const b = await s.freeze(market, subject, copyOf(ready({ topicIds: [T(3)] })));
        const none = await s.freeze(market, subject, copyOf(ready()));
        expect(a.ok && b.ok && none.ok).toBe(true);
        if (a.ok && b.ok && none.ok) {
          expect(
            new Set([a.value.contentHash, b.value.contentHash, none.value.contentHash]).size,
          ).toBe(3);
        }
      });
    });

    describe('the feature set follows the primary category (CAT-10, decision ت۱۰)', () => {
      const codesOf = (result: Awaited<ReturnType<FreezeRevision['freeze']>>): string[] =>
        !result.ok && result.error.code === 'revision.not-ready'
          ? result.error.issues.map((issue) => issue.code)
          : [];
      const only = (...fields: string[]): AttributeSchema => {
        const base = schemaOf();
        return { ...base, fields: base.fields.filter((field) => fields.includes(field.code)) };
      };

      function following(
        resolve: () => Promise<{ ok: true; familyCode: string } | { ok: false; code: string }>,
        loaded: string[] = [],
      ): FreezeRevision {
        const deps = (service as unknown as { deps: Record<string, unknown> }).deps;
        return new FreezeRevision({
          taxRules: fixedTaxRules(),
          revisions: { find: () => Promise.resolve(null) },
          ...deps,
          familyResolver: { resolve } as never,
          attributes: {
            activeDefinitionCodes: (_m: MarketContext, codes: readonly string[]) =>
              Promise.resolve(new Set(codes.filter((c) => c !== 'stray'))),
            loadSchema: (_m: MarketContext, familyCode: string) => {
              loaded.push(familyCode);
              return Promise.resolve(familyCode === 'frozen' ? only('origin') : schemaOf());
            },
          } as unknown as AttributeRepository,
        } as never);
      }

      it('freezes under the resolved family, resolved from the first category listed', async () => {
        const asked: unknown[] = [];
        const loaded: string[] = [];
        const follow = following(() => Promise.resolve({ ok: true, familyCode: 'frozen' }), loaded);
        (
          follow as unknown as { deps: { familyResolver: { resolve: unknown } } }
        ).deps.familyResolver = {
          resolve: (_m: unknown, categoryId: unknown) => {
            asked.push(categoryId);
            return Promise.resolve({ ok: true, familyCode: 'frozen' });
          },
        };
        const result = await follow.freeze(
          market,
          product('simple'),
          copyOf(ready({ categoryIds: ['c9', 'c1'] })),
        );
        expect(asked).toEqual(['c9']);
        expect(loaded).toEqual(['frozen']);
        expect(result.ok && result.value.familyCode).toBe('frozen');
      });

      it('leaves out values the new feature set has no field for, and keeps the shared ones', async () => {
        const follow = following(() => Promise.resolve({ ok: true, familyCode: 'frozen' }));
        const result = await follow.freeze(market, product('simple'), copyOf(ready()));
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.content.attributeValues).toEqual({ origin: 'AU' });
      });

      it('still refuses an unknown value when the family did not change', async () => {
        const result = await service.freeze(
          market,
          product('simple'),
          copyOf(
            ready({ attributeValues: { origin: 'AU', tagline: { [locale]: 'x' }, stray: 'y' } }),
          ),
        );
        expect(codesOf(result)).toContain('attribute.unknown');
      });

      it('asks for a required field the new family adds', async () => {
        const follow = following(() => Promise.resolve({ ok: true, familyCode: 'frozen' }));
        const result = await follow.freeze(
          market,
          product('simple'),
          copyOf(ready({ attributeValues: { tagline: { [locale]: 'Sweet' } } })),
        );
        expect(codesOf(result)).toContain('attribute.required');
      });

      it('names an option the new feature set does not hold, and leaves the working copy as it was', async () => {
        const follow = following(() => Promise.resolve({ ok: true, familyCode: 'frozen' }));
        const copy = copyOf(
          ready({
            variantAxes: ['size'],
            variants: [{ variantId: v(1), optionValues: { size: 'l' } }],
          }),
        );
        const before = JSON.stringify(copy.content);
        const result = await follow.freeze(market, product('configurable'), copy);
        expect(codesOf(result)).toContain('variants.option-not-in-family');
        expect(codesOf(result)).not.toContain('variants.axes-unknown');
        // A move back finds every value the seller had entered.
        expect(JSON.stringify(copy.content)).toBe(before);
      });

      it('does not refuse the values of another feature set when the product moves back to its own', async () => {
        // After a reject the column is back on the old set while the working copy still holds the
        // new set's values: they are left out, never met as unknown (CAT-10).
        const deps = (service as unknown as { deps: Record<string, unknown> }).deps;
        const back = new FreezeRevision({
          taxRules: fixedTaxRules(),
          revisions: { find: () => Promise.resolve(null) },
          ...deps,
          familyResolver: { resolve: () => Promise.resolve({ ok: true, familyCode: 'default' }) },
          attributes: {
            activeDefinitionCodes: (_m: MarketContext, codes: readonly string[]) =>
              Promise.resolve(new Set(codes.filter((c) => c !== 'stray'))),
            loadSchema: () => Promise.resolve(only('origin')),
          } as unknown as AttributeRepository,
        } as never);
        const result = await back.freeze(market, product('simple'), copyOf(ready()));
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.content.attributeValues).toEqual({ origin: 'AU' });
        const stray = await back.freeze(
          market,
          product('simple'),
          copyOf(ready({ attributeValues: { origin: 'AU', stray: 'y' } })),
        );
        expect(codesOf(stray)).toContain('attribute.unknown');
      });

      it('a dropped material attribute is no relaxation: the revision just does not carry it', async () => {
        const deps = (service as unknown as { deps: Record<string, unknown> }).deps;
        const moved = new FreezeRevision({
          taxRules: fixedTaxRules(),
          revisions: { find: () => Promise.resolve(null) },
          ...deps,
          familyResolver: { resolve: () => Promise.resolve({ ok: true, familyCode: 'frozen' }) },
          attributes: {
            activeDefinitionCodes: (_m: MarketContext, codes: readonly string[]) =>
              Promise.resolve(new Set(codes)),
            loadSchema: () => Promise.resolve(only('origin')),
          } as unknown as AttributeRepository,
        } as never);
        const result = await moved.freeze(
          market,
          product('simple'),
          copyOf(ready({ attributeValues: { origin: 'AU', cert: 'x' } })),
        );
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.content.attributeValues).toEqual({ origin: 'AU' });
        expect(result.value.familyCode).toBe('frozen');
      });

      it('fails closed when the family cannot be resolved, and gives a product without a category the default', async () => {
        const failed = following(() => Promise.resolve({ ok: false, code: 'family.unavailable' }));
        expect(await failed.freeze(market, product('simple'), copyOf(ready()))).toEqual({
          ok: false,
          error: { code: 'revision.schema-unavailable' },
        });
        const asked: unknown[] = [];
        const none = following(() => Promise.resolve({ ok: true, familyCode: 'default' }));
        (
          none as unknown as { deps: { familyResolver: { resolve: unknown } } }
        ).deps.familyResolver = {
          resolve: (_m: unknown, categoryId: unknown) => {
            asked.push(categoryId);
            return Promise.resolve({ ok: true, familyCode: 'default' });
          },
        };
        await none.freeze(market, product('simple'), copyOf(ready({ categoryIds: [] })));
        expect(asked).toEqual([null]);
      });
    });

    it('ignores a schema ref the draft claims', async () => {
      const result = await service.freeze(
        market,
        product('simple'),
        copyOf(ready({ schemaRef: { familyRevisionId: 'forged', definitionRevisionIds: [] } })),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.content.schemaRef.familyRevisionId).toBe('fam-rev-1');
    });

    it('gives the same hash for the same content and another for a changed one', async () => {
      const a = await service.freeze(market, product('simple'), copyOf(ready()));
      const b = await service.freeze(market, product('simple'), copyOf(ready()));
      const c = await service.freeze(
        market,
        product('simple'),
        copyOf(ready({ taxCategoryCode: tax[1] })),
      );
      expect(a.ok && b.ok && c.ok).toBe(true);
      if (!(a.ok && b.ok && c.ok)) return;
      expect(a.value.contentHash).toBe(b.value.contentHash);
      expect(a.value.contentHash).not.toBe(c.value.contentHash);
    });

    it('returns the issues of every check together', async () => {
      const result = await service.freeze(
        market,
        product('simple'),
        copyOf(ready({ attributeValues: {}, categoryIds: [], taxCategoryCode: 'NOPE' })),
      );
      expect(result.ok).toBe(false);
      if (result.ok || result.error.code !== 'revision.not-ready') return;
      const found = result.error.issues.map((issue) => `${issue.path}:${issue.code}`);
      expect(found).toEqual(
        expect.arrayContaining([
          'categoryIds:required',
          'taxCategoryCode:unknown',
          'origin:attribute.required',
        ]),
      );
    });

    it('refuses a text in a locale the Market does not list', async () => {
      const result = await service.freeze(
        market,
        product('simple'),
        copyOf(ready({ texts: { [locale]: { name: 'Dates' }, xx: { name: 'x' } } })),
      );
      if (result.ok || result.error.code !== 'revision.not-ready')
        throw new Error('expected issues');
      expect(result.error.issues).toContainEqual({ path: 'texts', code: 'unknown' });
    });

    it('requires a localizable attribute in the Market default locale, whatever its list position', async () => {
      const onlyOther = locales.find((l) => l !== locale) ?? 'xx';
      const result = await service.freeze(
        market,
        product('simple'),
        copyOf(ready({ attributeValues: { origin: 'AU', tagline: { [onlyOther]: 'Sweet' } } })),
      );
      if (locales.length > 1) {
        // A non-default locale alone is not enough: the default is required.
        if (result.ok || result.error.code !== 'revision.not-ready')
          throw new Error('expected issues');
        expect(result.error.issues.map((i) => i.code)).toContain('attribute.required');
      }
      const filled = await service.freeze(
        market,
        product('simple'),
        copyOf(ready({ attributeValues: { origin: 'AU', tagline: { [locale]: 'Sweet' } } })),
      );
      expect(filled.ok).toBe(true);
    });

    it('checks the option combinations of a Configurable draft', async () => {
      const good = await service.freeze(
        market,
        product('configurable'),
        copyOf(
          ready({
            variants: [
              { variantId: v(1), optionValues: { size: 'l' } },
              { variantId: v(2), optionValues: { size: 's' } },
            ],
          }),
        ),
      );
      expect(good.ok).toBe(true);

      const bad = await service.freeze(
        market,
        product('configurable'),
        copyOf(
          ready({
            variants: [
              { variantId: v(1), optionValues: { size: 'xl' } },
              { variantId: v(2), optionValues: { size: 's' } },
            ],
          }),
        ),
      );
      expect(bad).toMatchObject({ ok: false, error: { code: 'revision.not-ready' } });
      if (bad.ok || bad.error.code !== 'revision.not-ready') return;
      expect(bad.error.issues.map((issue) => issue.code)).toContain('variants.option-unknown');
    });

    describe('variant axes (V3)', () => {
      const variants = [
        { variantId: v(1), optionValues: { size: 'l' } },
        { variantId: v(2), optionValues: { size: 's' } },
      ];
      const codesOf = (result: Awaited<ReturnType<FreezeRevision['freeze']>>): string[] =>
        !result.ok && result.error.code === 'revision.not-ready'
          ? result.error.issues.map((issue) => issue.code)
          : [];

      it('freezes a draft that names the axis it varies on', async () => {
        const result = await service.freeze(
          market,
          product('configurable'),
          copyOf(ready({ variantAxes: ['size'], variants })),
        );
        expect(result.ok).toBe(true);
      });

      it.each([
        [[], 'variants.axes-none'],
        [['weight'], 'variants.axes-unknown'],
        [['size', 'size'], 'variants.axes-duplicate'],
      ])('refuses variantAxes %j with %s', async (variantAxes, issue) => {
        const result = await service.freeze(
          market,
          product('configurable'),
          copyOf(ready({ variantAxes, variants })),
        );
        expect(codesOf(result)).toContain(issue);
      });

      it('refuses axes that differ from the published revision', async () => {
        const draft = product('configurable');
        const published = new Proxy(draft, {
          get: (target, prop) =>
            prop === 'state'
              ? { ...target.state, publishedRevisionId: 'rev-1' as Id<'ProductRevision'> }
              : (Reflect.get(target, prop, target) as unknown),
        });
        const revisions = {
          find: () =>
            Promise.resolve({ content: { variants: [{ optionValues: { colour: 'red' } }] } }),
        } as unknown as ProductRevisionRepository;
        const locked = new FreezeRevision({
          taxRules: fixedTaxRules(),
          familyResolver: fixedFamilyResolver(),
          attributes: {
            loadSchema: () => Promise.resolve(schema),
          } as unknown as AttributeRepository,
          policy: (service as unknown as { deps: { policy: CatalogMarketPolicy } }).deps.policy,
          handlerFor: () => configurableProductType,
          revisions,
        });
        const changed = await locked.freeze(
          market,
          published,
          copyOf(ready({ variantAxes: ['size'], variants })),
        );
        expect(codesOf(changed)).toContain('variants.axes-locked');
      });
    });

    describe('add a second axis (variants V9b)', () => {
      const colour: AttributeSchema['fields'][number] = {
        code: 'colour',
        dataType: 'select' as const,
        localizable: false,
        required: false,
        isVariantOption: true,
        material: false,
        claimChecked: true,
        bounds: {
          options: ['r', 'b'].map((option) => ({
            code: option,
            labels: Object.fromEntries(ALL_LOCALES.map((l) => [l, `${option.toUpperCase()} ${l}`])),
          })),
        },
      };
      const codesOf = (result: Awaited<ReturnType<FreezeRevision['freeze']>>): string[] =>
        !result.ok && result.error.code === 'revision.not-ready'
          ? result.error.issues.map((issue) => issue.code)
          : [];

      function lockedTo(axes: readonly string[]): { service: FreezeRevision; product: Product } {
        if (schema === null) throw new Error('no schema');
        schema = { ...schema, fields: [...schema.fields, colour] };
        const draft = product('configurable');
        const published = new Proxy(draft, {
          get: (target, prop) =>
            prop === 'state'
              ? { ...target.state, publishedRevisionId: 'rev-1' as Id<'ProductRevision'> }
              : (Reflect.get(target, prop, target) as unknown),
        });
        const revisions = {
          find: () =>
            Promise.resolve({
              content: {
                variants: [{ optionValues: Object.fromEntries(axes.map((axis) => [axis, 'x'])) }],
              },
            }),
        } as unknown as ProductRevisionRepository;
        return {
          product: published,
          service: new FreezeRevision({
            taxRules: fixedTaxRules(),
            familyResolver: fixedFamilyResolver(),
            attributes: {
              loadSchema: () => Promise.resolve(schema),
            } as unknown as AttributeRepository,
            policy: (service as unknown as { deps: { policy: CatalogMarketPolicy } }).deps.policy,
            handlerFor: () => configurableProductType,
            revisions,
          }),
        };
      }

      const both = [
        { variantId: v(1), optionValues: { size: 'l', colour: 'r' } },
        { variantId: v(2), optionValues: { size: 's', colour: 'r' } },
      ];

      it('freezes the locked axis plus a new one, keeps the ids and rebuilds keys and labels of every variant', async () => {
        const { service: locked, product: published } = lockedTo(['size']);
        const result = await locked.freeze(
          market,
          published,
          copyOf(
            ready({
              variantAxes: ['size', 'colour'],
              variants: [{ ...both[0], labels: { [locale]: 'Seller typed' } }, both[1]],
            }),
          ),
        );
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const [large, small] = result.value.content.variants;
        expect([large?.variantId, small?.variantId]).toEqual([v(1), v(2)]);
        expect(large?.optionKey).toBe('colour=r;size=l');
        expect(small?.optionKey).toBe('colour=r;size=s');
        expect(large?.labels).toEqual(
          Object.fromEntries(locales.map((l) => [l, `Large ${l} · R ${l}`])),
        );
        expect(small?.labels).toEqual(
          locales.includes('en-AU' as never) ? { 'en-AU': 'Small en-AU · R en-AU' } : {},
        );
      });

      it('refuses a live variant without an option of the new axis', async () => {
        const { service: locked, product: published } = lockedTo(['size']);
        const result = await locked.freeze(
          market,
          published,
          copyOf(
            ready({
              variantAxes: ['size', 'colour'],
              variants: [both[0], { variantId: v(2), optionValues: { size: 's' } }],
            }),
          ),
        );
        expect(codesOf(result)).toContain('variants.option-missing');
      });

      it('refuses the same combination twice', async () => {
        const { service: locked, product: published } = lockedTo(['size']);
        const result = await locked.freeze(
          market,
          published,
          copyOf(
            ready({
              variantAxes: ['size', 'colour'],
              variants: [both[0], { variantId: v(2), optionValues: { size: 'l', colour: 'r' } }],
            }),
          ),
        );
        expect(codesOf(result)).toContain('duplicate');
      });

      it('keeps a product on two axes locked', async () => {
        const { service: locked, product: published } = lockedTo(['size', 'colour']);
        const result = await locked.freeze(
          market,
          published,
          copyOf(ready({ variantAxes: ['size'], variants: [both[0], both[1]] })),
        );
        expect(codesOf(result)).toContain('variants.axes-locked');
      });
    });

    it('builds the variant labels from the option labels and drops a locale with a missing one (V2)', async () => {
      const frozen = await service.freeze(
        market,
        product('configurable'),
        copyOf(
          ready({
            variants: [
              {
                variantId: v(1),
                optionValues: { size: 'l' },
                labels: { [locale]: 'Seller typed' },
              },
              { variantId: v(2), optionValues: { size: 's' } },
            ],
          }),
        ),
      );
      expect(frozen.ok).toBe(true);
      if (!frozen.ok) return;
      const [large, small] = frozen.value.content.variants;
      expect(large?.labels).toEqual(Object.fromEntries(locales.map((l) => [l, `Large ${l}`])));
      // 'Small' exists in en-AU only: AU gets it, ZZ (yy-ZZ, zz-ZZ) has no label for that variant.
      expect(small?.labels).toEqual(
        locales.includes('en-AU' as never) ? { 'en-AU': 'Small en-AU' } : {},
      );
    });

    it('applies the Market variant limit', async () => {
      const entries = [1, 2, 3, 4].map((n) => ({
        variantId: v(n),
        optionValues: { size: n % 2 ? 'l' : 's' },
      }));
      const result = await service.freeze(
        market,
        product('configurable', 4),
        copyOf(ready({ variants: entries })),
      );
      if (result.ok || result.error.code !== 'revision.not-ready')
        throw new Error('expected issues');
      const found = result.error.issues.map((issue) => issue.code);
      // ZZ allows 3 variants: four is too many. AU allows 100: only the repeated option sets fail.
      expect(found.includes('too-many')).toBe(max === 3);
      expect(found.includes('duplicate')).toBe(max !== 3);
    });

    it('refuses a working copy of another product and a handler of another variant model (L3, L4)', async () => {
      await expect(
        service.freeze(market, product('simple'), {
          ...copyOf(ready()),
          productId: 'other' as Id<'Product'>,
        }),
      ).rejects.toThrow(/do not belong together/);
      const mismatched = new FreezeRevision({
        taxRules: fixedTaxRules(),
        revisions: { find: () => Promise.resolve(null) },
        familyResolver: fixedFamilyResolver(),
        attributes: {
          loadSchema: () => Promise.resolve(schemaOf()),
        } as unknown as AttributeRepository,
        policy: {} as CatalogMarketPolicy,
        handlerFor: () => configurableProductType,
      });
      expect(await mismatched.freeze(market, product('simple'), copyOf(ready()))).toEqual({
        ok: false,
        error: { code: 'revision.type-unknown' },
      });
    });

    it('does not echo a key the seller typed (L-1)', async () => {
      const result = await service.freeze(
        market,
        product('simple'),
        copyOf(ready({ texts: { [locale]: { name: 'Dates' }, ['x'.repeat(300)]: { name: 'x' } } })),
      );
      if (result.ok || result.error.code !== 'revision.not-ready')
        throw new Error('expected issues');
      expect(JSON.stringify(result.error.issues)).not.toContain('xxxx');
    });

    it('fails closed when the schema or the type handler is missing', async () => {
      schema = null;
      expect(await service.freeze(market, product('simple'), copyOf(ready()))).toEqual({
        ok: false,
        error: { code: 'revision.schema-unavailable' },
      });
      const unknown = new FreezeRevision({
        taxRules: fixedTaxRules(),
        revisions: { find: () => Promise.resolve(null) },
        familyResolver: fixedFamilyResolver(),
        attributes: {
          loadSchema: () => Promise.resolve(schemaOf()),
        } as unknown as AttributeRepository,
        policy: {} as CatalogMarketPolicy,
        handlerFor: () => undefined,
      });
      expect(await unknown.freeze(market, product('simple'), copyOf(ready()))).toEqual({
        ok: false,
        error: { code: 'revision.type-unknown' },
      });
    });
    it('reports a required field whose value suggestion is open as pending, not as missing', async () => {
      const withSuggestions = new FreezeRevision({
        taxRules: fixedTaxRules(),
        revisions: { find: () => Promise.resolve(null) },
        familyResolver: fixedFamilyResolver(),
        attributes: { loadSchema: () => Promise.resolve(schema) } as unknown as AttributeRepository,
        policy: {
          taxCategoryCodes: () => tax,
          taxCategories: () => tax.map((code) => ({ code, labelKey: `catalog.tax.${code}` })),
          locales: () => ({ default: locale, supported: locales }),
          maxVariantsPerProduct: () => max,
          maxVariantAttributes: () => 2,
        } as unknown as CatalogMarketPolicy,
        handlerFor: (type) => (type === 'simple' ? simpleProductType : undefined),
        suggestions: {
          openAttributeCodesOfProduct: () => Promise.resolve(new Set(['origin'])),
        } as unknown as AttributeValueSuggestionStore,
      });
      const content = ready({ attributeValues: { tagline: { [locale]: 'Sweet' } } });
      const result = await withSuggestions.freeze(market, product('simple'), copyOf(content));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toMatchObject({ code: 'revision.not-ready' });
      const issues = result.error.code === 'revision.not-ready' ? result.error.issues : [];
      expect(issues.map((i) => `${i.path}:${i.code}`)).toEqual([
        'origin:attribute.suggestion-pending',
      ]);
      // Without the suggestion the same draft says the field is missing.
      const plain = await service.freeze(market, product('simple'), copyOf(content));
      expect(
        plain.ok === false && plain.error.code === 'revision.not-ready' && plain.error.issues,
      ).toEqual([{ path: 'origin', code: 'attribute.required' }]);
    });
  },
);
