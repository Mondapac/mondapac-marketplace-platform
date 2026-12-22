import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import {
  matchClaimTerms,
  prepareVocabulary,
} from '../../../certification/domain/claim-text-matcher';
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

  it('carries no claim term of the seeded vocabulary in any AU category text', () => {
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
