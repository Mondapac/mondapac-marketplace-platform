import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import {
  matchClaimTerms,
  prepareVocabulary,
} from '../../../certification/domain/claim-text-matcher';
import { AttributeDefinition, DEFAULT_DISPLAY_SETTINGS } from '../../domain/attribute-definition';
import { checkFeatureSetContent } from '../../domain/attribute-family';
import { PlatformCategory } from '../../domain/platform-category';
import { assertAttributeSeed } from './checked-in-attribute-seed';
import { assertCategorySeed } from './checked-in-category-seed';
import { CatalogSeedFileError, loadFileCatalogSeeds } from './file-catalog-seed';

const REPO_ROOT = path.resolve(__dirname, '../../../../../../..');

function directoryWith(files: Record<string, unknown>): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'catalog-seed-'));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(
      path.join(directory, name),
      typeof content === 'string' ? content : JSON.stringify(content),
    );
  }
  return directory;
}

const valid = { market: 'AU', categories: [], attributes: { definitions: [], families: [] } };

describe('the per-Market catalog seed files', () => {
  it('loads the checked-in AU file and it satisfies the seed rules', () => {
    const seeds = loadFileCatalogSeeds();
    expect(() => assertCategorySeed(seeds.categories['AU']!)).not.toThrow();
    expect(() => assertAttributeSeed(seeds.attributes['AU']!)).not.toThrow();
    expect(seeds.categories['AU']!.length).toBeGreaterThan(0);
    // The variant option the demo products use is a select option.
    expect(
      seeds.attributes['AU']!.definitions.find((definition) => definition.isVariantOption)?.options
        .length,
    ).toBeGreaterThan(0);
  });

  it('holds the approved AU tree: products fit on level 3 or 4, and every text is one the editor accepts', () => {
    const tree = loadFileCatalogSeeds().categories['AU']!;
    const parents = new Map(tree.map((entry) => [entry.slug, entry.parentSlug]));
    const level = (slug: string): number => {
      const parent = parents.get(slug)!;
      return parent === null ? 1 : level(parent) + 1;
    };
    const perLevel = [1, 2, 3, 4].map((n) => tree.filter((e) => level(e.slug) === n).length);
    expect(perLevel).toEqual([10, 46, 146, 4]);
    expect(tree).toHaveLength(206);
    // A branch that ends above level 3 could never hold a product.
    const withChildren = new Set(parents.values());
    expect(tree.filter((e) => !withChildren.has(e.slug) && level(e.slug) < 3)).toEqual([]);
    const siblings = tree.map((e) => `${e.parentSlug}/${e.names[0]!.name.toLowerCase()}`);
    expect(new Set(siblings).size).toBe(siblings.length);
    for (const entry of tree) {
      const created = PlatformCategory.create({
        id: 'c' as Id<'Category'>,
        revisionId: 'r' as Id<'CategoryRevision'>,
        marketId: 'AU' as MarketId,
        parentId: null,
        verticalRootCode: entry.verticalRootCode,
        slug: entry.slug,
        names: entry.names,
        createdByKind: 'seed',
        now: Temporal.Instant.from('2026-12-22T00:00:00Z'),
      });
      expect(created.ok ? 'ok' : `${entry.slug}: ${created.error.code}`).toBe('ok');
    }
  });

  it('carries no claim term of the seeded vocabulary in any AU category, attribute or feature set text', () => {
    const vocabulary = prepareVocabulary(
      (
        JSON.parse(
          readFileSync(path.join(REPO_ROOT, 'config/certification-seed/AU.json'), 'utf8'),
        ) as { types: { code: string; locales: Record<string, { claimTerms: string[] }> }[] }
      ).types.map((type) => ({
        typeCode: type.code as never,
        terms: Object.values(type.locales).flatMap((locale) => locale.claimTerms),
      })),
    );
    const texts = loadFileCatalogSeeds()
      .categories['AU']!.flatMap((entry) => [
        entry.slug,
        ...entry.names.flatMap((n) => [n.name, n.shortDescription ?? '', ...(n.keywords ?? [])]),
      ])
      .concat(
        loadFileCatalogSeeds().attributes['AU']!.definitions.flatMap((definition) => [
          ...Object.values(definition.names),
          ...definition.options.flatMap((option) => Object.values(option.labels)),
        ]),
        loadFileCatalogSeeds().attributes['AU']!.families.flatMap((family) => [
          ...Object.values(family.names ?? {}),
          ...family.groups.flatMap((group) => Object.values(group.names ?? {})),
        ]),
      )
      .filter((text) => text !== '');
    expect(texts.length).toBeGreaterThan(900);
    const hits: string[] = [];
    // The matcher takes at most 100 texts a call.
    for (let start = 0; start < texts.length; start += 100) {
      const batch = texts.slice(start, start + 100);
      matchClaimTerms(batch, vocabulary).forEach((matches, i) => {
        if (matches.length > 0) hits.push(batch[i]!);
      });
    }
    expect(hits).toEqual([]);
  });

  it('holds AU feature sets the admin editor would accept, within the Market variant limit', () => {
    const { definitions, families } = loadFileCatalogSeeds().attributes['AU']!;
    const byCode = new Map(definitions.map((definition) => [definition.code, definition]));
    const { maxVariantAttributes } = (
      JSON.parse(readFileSync(path.join(REPO_ROOT, 'config/markets/AU.json'), 'utf8')) as {
        catalog: { maxVariantAttributes: number };
      }
    ).catalog;
    expect(families.map((family) => family.code)).toEqual([
      'default',
      'food-general',
      'meat',
      'seafood',
      'eggs',
      'dairy',
      'produce',
      'bakery',
      'household',
    ]);
    for (const family of families) {
      expect([
        family.code,
        checkFeatureSetContent({ names: family.names!, groups: family.groups }, 'en'),
      ]).toEqual([family.code, null]);
      const entries = family.groups.flatMap((group) => group.attributes);
      for (const entry of entries)
        expect([entry.code, entry.isVariantOption]).toEqual([
          entry.code,
          byCode.get(entry.code)!.isVariantOption,
        ]);
      expect(entries.filter((entry) => entry.isVariantOption).length).toBeLessThanOrEqual(
        maxVariantAttributes,
      );
    }
    for (const definition of definitions) {
      const created = AttributeDefinition.create({
        ...definition,
        display: { ...DEFAULT_DISPLAY_SETTINGS, canBeFilter: definition.canBeFilter ?? false },
        id: 'd' as Id<'AttributeDefinition'>,
        revisionId: 'r' as Id<'AttributeDefinitionRevision'>,
        marketId: 'AU' as MarketId,
        createdByKind: 'seed',
        now: Temporal.Instant.from('2026-12-22T00:00:00Z'),
      });
      expect(created.ok ? 'ok' : `${definition.code}: ${created.error.code}`).toBe('ok');
    }
  });

  it('is empty when the directory is missing', () => {
    expect(loadFileCatalogSeeds('/nonexistent/catalog-seed')).toEqual({
      categories: {},
      cultures: {},
      attributes: {},
    });
  });

  it('stops on a file that is not JSON, has an unknown key or is named for another Market', () => {
    expect(() => loadFileCatalogSeeds(directoryWith({ 'AU.json': '{ not json' }))).toThrow(
      CatalogSeedFileError,
    );
    expect(() =>
      loadFileCatalogSeeds(directoryWith({ 'AU.json': { ...valid, surprise: true } })),
    ).toThrow(CatalogSeedFileError);
    expect(() => loadFileCatalogSeeds(directoryWith({ 'NZ.json': valid }))).toThrow(
      CatalogSeedFileError,
    );
  });
});
