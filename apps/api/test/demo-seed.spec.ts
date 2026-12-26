import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type { AttributeRepository } from '../src/modules/catalog/application/ports/attribute.repository';
import type { CategoryTreeReader } from '../src/modules/catalog/application/ports/category-tree.reader';
import { FreezeRevision } from '../src/modules/catalog/application/revisions/freeze-revision.service';
import { fixedTaxRules } from './support/category-tax';
import { AttributeDefinition } from '../src/modules/catalog/domain/attribute-definition';
import { buildAttributeSchema } from '../src/modules/catalog/domain/attribute-schema-builder';
import { countryListOptions, ORIGIN_ATTRIBUTE } from '../src/modules/catalog/domain/iso-countries';
import { Product } from '../src/modules/catalog/domain/product';
import { configurableProductType } from '../src/modules/catalog/domain/product-types/configurable';
import { simpleProductType } from '../src/modules/catalog/domain/product-types/simple';
import { ConfigCatalogMarketPolicy } from '../src/modules/catalog/infrastructure/config-catalog-market-policy';
import { loadFileCatalogSeeds } from '../src/modules/catalog/infrastructure/seed/file-catalog-seed';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { fixedFamilyResolver } from './support/family-resolver';
import { TEST_MARKET_CONFIG_DIRS } from './support/test-config';

// scripts/demo-seed (the local demo's sample marketplace): the production guard, which must
// refuse everything but a local development setup, the sample data's own invariants, and the
// catalog's submit check on every sample product.

const REPO_ROOT = path.resolve(__dirname, '../../..');

/** Runs a module snippet in the repository root; answers its exit status and output. */
function run(code: string, env: Record<string, string | undefined> = {}) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: REPO_ROOT,
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

const guard = (urls: Record<string, string>, env: Record<string, string | undefined> = {}) =>
  run(
    `import { assertLocalDevelopment } from './scripts/demo-seed/guard.mjs';
     assertLocalDevelopment({ urls: ${JSON.stringify(urls)} });
     console.log('allowed');`,
    env,
  );

const LOCAL = {
  API: 'http://localhost:3000',
  MAIL: 'http://localhost:8025',
  DB: 'postgresql://mondapac_migrator:x@localhost:5432/mondapac',
};

describe('the demo seed production guard', () => {
  it('allows a local setup with no NODE_ENV, development or test', () => {
    expect(guard(LOCAL).out).toContain('allowed');
    expect(guard(LOCAL, { NODE_ENV: 'development' }).out).toContain('allowed');
    expect(guard(LOCAL, { NODE_ENV: 'test' }).out).toContain('allowed');
    expect(
      guard({ ...LOCAL, API: 'http://admin.localhost:3002', MAIL: 'http://127.0.0.1:8025' }).out,
    ).toContain('allowed');
  });

  it('refuses NODE_ENV=production and any other environment name', () => {
    for (const NODE_ENV of ['production', 'staging', 'Production']) {
      const answer = guard(LOCAL, { NODE_ENV });
      expect(answer.status).not.toBe(0);
      expect(answer.out).toContain('refuses to run');
    }
  });

  it('refuses a database, API or mail catcher that is not on this machine', () => {
    for (const name of ['API', 'MAIL', 'DB'] as const) {
      const answer = guard({
        ...LOCAL,
        [name]: 'https://demo.example.com/x',
      });
      expect(answer.status).not.toBe(0);
      expect(answer.out).toContain('not at this machine');
    }
    // A host that merely starts with "localhost" is not local.
    expect(guard({ ...LOCAL, API: 'http://localhost.evil.example:3000' }).status).not.toBe(0);
    expect(guard({ ...LOCAL, DB: 'not a url' }).status).not.toBe(0);
    // A host smuggled in through a query parameter or userinfo is not local either.
    expect(
      guard({ ...LOCAL, DB: 'postgresql://u@localhost/db?host=prod.example.com' }).status,
    ).not.toBe(0);
    expect(guard({ ...LOCAL, API: 'http://localhost@evil.example:3000' }).status).not.toBe(0);
    expect(guard({ ...LOCAL, API: 'http://127.0.0.1.evil.example:3000' }).status).not.toBe(0);
  });
});

describe('the demo seed sample data', () => {
  it('uses valid ABNs, one per seller, and prices and stock for every variant', () => {
    const answer = run(`
      import { SELLERS, OFFERS, PRODUCTS } from './scripts/demo-seed/data.mjs';
      const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
      const valid = (abn) => {
        const d = abn.split('').map(Number); d[0] -= 1;
        return abn.length === 11 && d.reduce((s, x, i) => s + x * weights[i], 0) % 89 === 0;
      };
      const problems = [];
      if (new Set(SELLERS.map((s) => s.abn)).size !== SELLERS.length) problems.push('abn repeated');
      for (const s of SELLERS) if (!valid(s.abn)) problems.push('bad abn ' + s.key);
      for (const [seller, offers] of Object.entries(OFFERS)) {
        const skus = new Set();
        for (const o of offers) {
          const p = PRODUCTS.find((x) => x.key === o.product);
          const n = p?.variants?.length ?? 1;
          if (!p || o.prices.length !== n || o.stock.length !== n) problems.push(seller + ' ' + o.sku);
          if (skus.has(o.sku)) problems.push('sku repeated ' + o.sku);
          skus.add(o.sku);
        }
      }
      console.log(problems.length === 0 ? 'ok' : problems.join('; '));
    `);
    expect(answer.out.trim()).toBe('ok');
  });
});

// The seed itself runs only on a developer's machine, so nothing in CI noticed when the catalog's
// rules moved on (country list, chosen variant attributes, a retired attribute) and every product
// was refused with `revision.not-ready`. Here each product's working copy, exactly as the seed
// sends it, goes through the submit check of the API with the Market's own checked-in catalog.
describe('the demo seed products against the catalog of the Market', () => {
  const MARKET = 'AU'; // the Market the sample data is written for (scripts/demo-seed/data.mjs)
  const market = testMarketContext(MARKET, 'default');
  const now = Temporal.Instant.from('2026-12-25T00:00:00Z');
  const variant = (n: number) => `v${n}` as Id<'Variant'>;
  const productId = 'p1' as Id<'Product'>;

  interface Sample {
    readonly key: string;
    readonly variants: number | null;
    readonly content: Record<string, unknown>;
  }

  /** The working copies the seed would save; a category is named by its slug here. */
  function samples(): readonly Sample[] {
    const answer = run(`
      import { PRODUCTS } from './scripts/demo-seed/data.mjs';
      import { productContent } from './scripts/demo-seed/product-content.mjs';
      console.log(JSON.stringify(PRODUCTS.map((p) => ({
        key: p.key,
        variants: p.variants?.length ?? null,
        content: productContent(p, p.category, (p.variants ?? [p]).map((_, i) => 'v' + (i + 1))),
      }))));
    `);
    return JSON.parse(answer.out) as Sample[];
  }

  const seeds = loadFileCatalogSeeds();
  const seed = seeds.attributes[MARKET]!;
  const policy = new ConfigCatalogMarketPolicy(
    new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, [MARKET as MarketId])),
  );

  /**
   * The seeded definitions as the worker leaves them: the country of origin is free text until
   * the worker's core group upgrade (at its start, then hourly) turns it into the country list.
   */
  function definitions(origin: 'text' | 'country list') {
    return seed.definitions.map((definition, index) => {
      const created = AttributeDefinition.create({
        ...definition,
        id: `d${index}` as Id<'AttributeDefinition'>,
        revisionId: `r${index}` as Id<'AttributeDefinitionRevision'>,
        marketId: MARKET as MarketId,
        createdByKind: 'seed',
        now,
      });
      if (!created.ok) throw new Error(`${definition.code}: ${created.error.code}`);
      if (definition.code === ORIGIN_ATTRIBUTE && origin === 'country list') {
        const converted = created.value.convertTextToSelect({
          revisionId: 'converted' as Id<'AttributeDefinitionRevision'>,
          options: countryListOptions(policy.locales(market).supported),
          now,
        });
        if (!converted.ok) throw new Error(converted.error.code);
        return converted.value.state;
      }
      return created.value.state;
    });
  }

  async function issuesOf(sample: Sample, origin: 'text' | 'country list') {
    const active = definitions(origin);
    // The seeded tree links no category to a feature set, so every product gets the default one.
    const familyCode = policy.defaultFamily(market);
    const family = seed.families.find((item) => item.code === familyCode)!;
    const built = buildAttributeSchema(
      { ...family, revisionId: 'f1' as Id<'AttributeFamilyRevision'> },
      active,
    );
    if (!built.ok) throw new Error(`unknown attributes: ${built.missingCodes.join(', ')}`);
    const categories = seeds.categories[MARKET]!.map((category) => ({
      id: category.slug,
      parentId: category.parentSlug,
      status: 'active',
    }));
    const freeze = new FreezeRevision({
      taxRules: fixedTaxRules(),
      revisions: { find: () => Promise.resolve(null) },
      familyResolver: fixedFamilyResolver(familyCode),
      attributes: {
        loadSchema: () => Promise.resolve(built.schema),
        activeDefinitionCodes: (_market: unknown, codes: readonly string[]) =>
          Promise.resolve(new Set(codes.filter((code) => active.some((d) => d.code === code)))),
      } as unknown as AttributeRepository,
      categories: { nodes: () => Promise.resolve(categories) } as unknown as CategoryTreeReader,
      policy,
      handlerFor: (type) => (type === 'simple' ? simpleProductType : configurableProductType),
    });
    const created = Product.create({
      id: productId,
      marketId: MARKET as MarketId,
      scope: 'PLATFORM',
      sellerId: null,
      handler: sample.variants === null ? simpleProductType : configurableProductType,
      familyCode,
      productCode: 'P00000001',
      variantId: sample.variants === null ? variant(1) : null,
      now,
    });
    if (!created.ok) throw new Error(created.error.code);
    for (let n = 1; n <= (sample.variants ?? 0); n += 1) {
      created.value.addVariant(variant(n), policy.maxVariantsPerProduct(market), now, 'admin');
    }
    const result = await freeze.freeze(market, created.value, {
      productId,
      content: sample.content,
      contentSchemaVersion: 1,
      baseRevisionId: null,
      lastSavedAt: now,
      lastSavedByAccountId: 'a1' as Id<'Account'>,
    });
    return result.ok ? [] : [result.error];
  }

  it.each(['text', 'country list'] as const)(
    'are all ready to publish while the country of origin is a %s',
    async (origin) => {
      const products = samples();
      expect(products.length).toBeGreaterThan(0);
      const refused: Record<string, unknown> = {};
      for (const sample of products) {
        const issues = await issuesOf(sample, origin);
        if (issues.length > 0) refused[sample.key] = issues;
      }
      expect(refused).toEqual({});
    },
  );
});
