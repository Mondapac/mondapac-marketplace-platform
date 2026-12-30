import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  definitionRecord,
  MemoryAttributeAdminReader,
} from '../../../../../test/support/catalog-attribute-admin-fakes';
import {
  MemoryAttributeDefinitionStore,
  MemoryAttributeRelaxationStore,
} from '../../../../../test/support/catalog-attribute-editor-fakes';
import { MemoryCategoryEditStore } from '../../../../../test/support/catalog-category-editor-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { AttributeDefinition } from '../../domain/attribute-definition';
import type { CategoryText, EditableCategory } from '../../domain/category-edit';
import type { CheckClaimText, CheckedText } from '../claim-text/check-claim-text.service';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { StartingNames } from '../ports/starting-names';
import { AddStartingNames } from './add-starting-names.use-case';

// The names of the starting languages in memory, for both Market fixtures. The SQL and the real
// files are proved in test/db/catalog-starting-names.db-spec.ts and file-starting-names.spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-12-30T00:00:00Z');
const RICE = '01990000-0000-7000-8000-00000000c001' as Id<'Category'>;
const TEA = '01990000-0000-7000-8000-00000000c002' as Id<'Category'>;
const SIZE = '01990000-0000-7000-8000-00000000a001' as Id<'AttributeDefinition'>;

describe.each(TEST_MARKETS)('AddStartingNames in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const base = code === 'AU' ? 'en' : 'ja';
  const system = () => testCallContext(market, 'system', 'add-starting-names-0001');

  const named = (language: string): StartingNames => ({
    language,
    categories: new Map([
      [
        'rice',
        {
          english: 'Rice',
          text: `rice ${language}`,
          description: { english: 'Long grain', text: `long ${language}` },
        },
      ],
      ['tea', { english: 'Tea', text: `tea ${language}`, description: null }],
    ]),
    attributes: new Map([['size', { english: 'Size', text: `size ${language}` }]]),
    values: new Map([
      [
        'size',
        new Map([
          ['small', { english: 'Small', text: `small ${language}` }],
          ['large', { english: null, text: `large ${language}` }],
        ]),
      ],
    ]),
    review: new Set(['category:rice', 'value:size/small', 'attribute:unknown']),
  });

  function build(
    options: {
      readonly supported?: readonly string[];
      readonly claimWord?: string;
      readonly unavailable?: boolean;
      readonly onceGiven?: readonly string[];
      /** Refs with an open System request. */
      readonly underReview?: readonly string[];
      /** Languages whose certificates lack a word. */
      readonly withoutWords?: readonly string[];
      readonly rice?: readonly CategoryText[];
      readonly sizeName?: string;
    } = {},
  ) {
    const store = new MemoryCategoryEditStore();
    const category = (
      id: Id<'Category'>,
      slug: string,
      texts: readonly CategoryText[],
    ): EditableCategory => ({
      id,
      parentId: null,
      slug,
      status: 'active',
      hiddenById: null,
      position: 0,
      version: 1,
      revisionNo: 1,
      createdByKind: 'seed',
      showInMenu: true,
      imageId: null,
      seo: { title: null, description: null, noindex: false },
      texts,
    });
    const text = (locale: string, name: string, shortDescription: string | null = null) => ({
      locale,
      name,
      shortDescription,
      keywords: [],
    });
    store.put(category(RICE, 'rice', options.rice ?? [text(base, 'Rice', 'Long grain')]));
    store.put(category(TEA, 'tea', [text(base, 'Tea')]));

    const attributeStore = new MemoryAttributeDefinitionStore();
    const size = AttributeDefinition.create({
      id: SIZE,
      revisionId: '01990000-0000-7000-8000-00000000a0ff' as Id<'AttributeDefinitionRevision'>,
      marketId: market.marketId,
      code: 'size',
      dataType: 'select',
      localizable: false,
      material: true,
      isVariantOption: true,
      bounds: {},
      names: { [base]: options.sizeName ?? 'Size' },
      options: ['Small', 'Large'].map((label, position) => ({
        code: label.toLowerCase(),
        labels: { [base]: label },
        active: true,
        position,
      })),
      createdByKind: 'seed',
      now: NOW,
    });
    if (!size.ok) throw new Error(size.error.code);
    attributeStore.rows.set(SIZE, size.value);
    const reader = new MemoryAttributeAdminReader();
    const { state } = size.value;
    // The reader follows the store, as both read one database.
    reader.definitions = () => {
      const now = attributeStore.rows.get(SIZE)!.state;
      const record = definitionRecord(SIZE, 'size', { dataType: 'select' });
      return Promise.resolve([
        {
          ...record,
          version: now.version,
          revision: { ...record.revision, names: now.names, options: now.options },
        },
      ]);
    };

    const checked: CheckedText[] = [];
    const check = {
      executeAsSystem: (_c: unknown, texts: readonly CheckedText[]) => {
        checked.push(...texts);
        return Promise.resolve({
          ok: true as const,
          value: texts.map(({ field, ref, locale, text: words }) => ({
            field,
            ref,
            locale,
            code: options.unavailable
              ? ('claim-text.check-unavailable' as const)
              : options.claimWord !== undefined && words.includes(options.claimWord)
                ? ('claim-text.found' as const)
                : ('clean' as const),
          })),
        });
      },
    } as unknown as CheckClaimText;
    const audits: { action: string; actor: string }[] = [];
    const events: unknown[] = [];
    const flagged: [string, readonly string[]][] = [];
    const relaxations = new MemoryAttributeRelaxationStore();
    let sequence = 0;
    const useCase = new AddStartingNames(createUseCaseGate(markets, null), {
      unitOfWork: {
        run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
      } as unknown as UnitOfWork,
      startingNames: { forMarket: () => [named('fa'), named('zh')] },
      certificateWords: {
        ready: (_context: unknown, language: string) =>
          Promise.resolve(options.withoutWords?.includes(language) !== true),
      },
      namesOnceGiven: { read: () => Promise.resolve(new Set(options.onceGiven ?? [])) },
      nameFlags: {
        flag: (_context, language, refs) => {
          flagged.push([language, refs]);
          return Promise.resolve();
        },
      },
      store,
      attributeStore,
      attributeAdminReader: reader,
      relaxations,
      openReviews: { openSubjects: () => Promise.resolve(new Set(options.underReview ?? [])) },
      check,
      policy: {
        locales: () => ({ default: base, supported: options.supported ?? [base, 'fa', 'zh'] }),
      } as unknown as CatalogMarketPolicy,
      audit: {
        record: (context: { actor: { kind: string } }, entry: { action: string }) => {
          audits.push({ action: entry.action, actor: context.actor.kind });
          return Promise.resolve();
        },
      },
      outbox: {
        append: (_c: unknown, more: readonly unknown[]) => {
          events.push(...more);
          return Promise.resolve();
        },
      },
      clock: new FixedClock(NOW),
      ids: {
        next: <T extends string>() =>
          `01990000-0000-7000-8000-${String(++sequence).padStart(12, '0')}` as Id<T>,
      },
    });
    const textsOf = (id: string) =>
      Object.fromEntries(store.rows.get(id)!.texts.map((t) => [t.locale, t]));
    const attribute = () => attributeStore.rows.get(SIZE)!.state;
    return {
      useCase,
      store,
      attributeStore,
      relaxations,
      checked,
      audits,
      events,
      flagged,
      textsOf,
      attribute,
      state,
    };
  }
  const run = async (built: ReturnType<typeof build>) => {
    const result = await built.useCase.execute(system(), {});
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };

  it('is for the system only', async () => {
    const built = build();
    const result = await built.useCase.execute(
      testCallContext(market, 'anonymous', 'add-starting-names-0002'),
      {},
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'access.denied' } });
    expect(built.store.revisions).toEqual([]);
  });

  it('writes every language of an entry in one revision, by the seed, and once', async () => {
    const built = build();
    expect(await run(built)).toEqual({ categories: 2, attributes: 1, refused: 0, waiting: 0 });
    expect(built.textsOf(RICE)).toMatchObject({
      [base]: { name: 'Rice', shortDescription: 'Long grain' },
      fa: { name: 'rice fa', shortDescription: 'long fa', keywords: [] },
      zh: { name: 'rice zh', shortDescription: 'long zh' },
    });
    expect(built.textsOf(TEA)['fa']).toMatchObject({ name: 'tea fa', shortDescription: null });
    expect(built.store.revisions.map(({ author, kind }) => [author, kind])).toEqual([
      ['seed', 'details-changed'],
      ['seed', 'details-changed'],
    ]);
    expect(built.attribute().names).toEqual({ [base]: 'Size', fa: 'size fa', zh: 'size zh' });
    expect(built.attribute().options.map(({ labels }) => labels)).toEqual([
      { [base]: 'Small', fa: 'small fa', zh: 'small zh' },
      { [base]: 'Large', fa: 'large fa', zh: 'large zh' },
    ]);
    // Nothing but the words changed.
    expect({
      ...built.attribute(),
      names: 0,
      options: 0,
      version: 0,
      revisionId: 0,
      revisionNo: 0,
      revisedAt: 0,
    }).toEqual({
      ...built.state,
      names: 0,
      options: 0,
      version: 0,
      revisionId: 0,
      revisionNo: 0,
      revisedAt: 0,
    });
    expect(built.attributeStore.authors.map(({ author }) => author)).toEqual(['seed']);
    expect(built.audits).toEqual([
      { action: 'catalog.platform-category.starting-names-added', actor: 'system' },
      { action: 'catalog.platform-category.starting-names-added', actor: 'system' },
      { action: 'catalog.attribute-definition.starting-names-added', actor: 'system' },
    ]);
    expect(built.events).toHaveLength(2);

    const asked = built.checked.length;
    expect(await run(built)).toEqual({ categories: 0, attributes: 0, refused: 0, waiting: 0 });
    expect(built.checked).toHaveLength(asked);
    expect(built.store.revisions).toHaveLength(2);
  });

  it('marks what the review list names, only what it has just written, and once', async () => {
    const built = build();
    await run(built);
    const listed = ['category:rice', 'value:size/small'];
    expect(built.flagged).toEqual([
      ['fa', listed],
      ['zh', listed],
    ]);
    await run(built);
    expect(built.flagged).toHaveLength(2);
    const held = build({ underReview: [RICE] });
    await run(held);
    expect(held.flagged).toEqual([
      ['fa', ['value:size/small']],
      ['zh', ['value:size/small']],
    ]);
  });

  it('waits with a language whose certificates have no words yet, and writes the others', async () => {
    const built = build({ withoutWords: ['fa'] });
    const first = await run(built);
    expect(first).toMatchObject({ categories: 2, attributes: 1, refused: 0 });
    expect(first.waiting).toBeGreaterThan(0);
    expect(built.attribute().names).toEqual({ [base]: 'Size', zh: 'size zh' });
    expect(built.checked.every(({ locale }) => locale === 'zh')).toBe(true);
    const none = build({ withoutWords: ['fa', 'zh'] });
    expect(await none.useCase.execute(system(), {})).toMatchObject({
      ok: false,
      error: { code: 'seed.claim-text-unavailable' },
    });
    expect(none.store.revisions).toEqual([]);
  });

  it('writes only the languages the Market has', async () => {
    const built = build({ supported: [base, 'zh'] });
    await run(built);
    expect(Object.keys(built.textsOf(RICE)).sort()).toEqual([base, 'zh'].sort());
    expect(await run(build({ supported: [base] }))).toMatchObject({ categories: 0, attributes: 0 });
  });

  it('keeps what a person wrote, and leaves an entry whose English a person changed', async () => {
    const own = { locale: 'fa', name: 'own words', shortDescription: null, keywords: ['own'] };
    const built = build({
      rice: [{ locale: base, name: 'Rice', shortDescription: 'Changed', keywords: [] }, own],
      sizeName: 'Pack size',
    });
    await run(built);
    expect(built.textsOf(RICE)['fa']).toEqual(own);
    // The description was written for another English one.
    expect(built.textsOf(RICE)['zh']).toMatchObject({ name: 'rice zh', shortDescription: null });
    expect(built.attribute().names).toEqual({ [base]: 'Pack size' });
    expect(built.attribute().options[0]!.labels).toHaveProperty('fa', 'small fa');
  });

  it('does not give back a name that a person took away', async () => {
    const built = build({
      onceGiven: [`category:${RICE}:fa`, `attribute:${SIZE}:zh`, `value:${SIZE}:small:fa`],
    });
    await run(built);
    expect(built.textsOf(RICE)).not.toHaveProperty('fa');
    expect(built.textsOf(RICE)).toHaveProperty('zh');
    expect(built.attribute().names).toEqual({ [base]: 'Size', fa: 'size fa' });
    expect(built.attribute().options[0]!.labels).toEqual({ [base]: 'Small', zh: 'small zh' });
  });

  it('writes nothing while the claim-text check cannot answer', async () => {
    const built = build({ unavailable: true });
    const result = await built.useCase.execute(system(), {});
    expect(result).toMatchObject({ ok: false, error: { code: 'seed.claim-text-unavailable' } });
    expect(built.store.revisions).toEqual([]);
    expect(built.attributeStore.authors).toEqual([]);
  });

  it.each(['rice fa', 'long fa'])(
    'leaves out a name with a certificate word (%s)',
    async (word) => {
      const built = build({ claimWord: word });
      expect(await run(built)).toMatchObject({ categories: 2, refused: 1 });
      expect(built.textsOf(RICE)).not.toHaveProperty('fa');
      expect(built.textsOf(RICE)).toHaveProperty('zh');
    },
  );

  it('leaves an attribute alone while a second admin decides about it', async () => {
    const built = build();
    built.relaxations.openOf = () => Promise.resolve({} as never);
    expect(await run(built)).toMatchObject({ categories: 2, attributes: 0, waiting: 1 });
    expect(built.attribute().names).toEqual({ [base]: 'Size' });
  });

  it('leaves what a second admin still reviews alone, so that a rejected edit can be put back', async () => {
    const underReview: string[] = [];
    const built = build({ underReview });
    underReview.push(built.attribute().id);
    expect(await run(built)).toMatchObject({ categories: 2, attributes: 0, waiting: 1 });
    expect(built.attribute().names).toEqual({ [base]: 'Size' });
    underReview.length = 0;
    expect(await run(built)).toMatchObject({ attributes: 1, waiting: 0 });
  });

  it('leaves what an admin saved meanwhile to the next run', async () => {
    const built = build();
    built.attributeStore.raceNext = true;
    expect(await run(built)).toMatchObject({ attributes: 0, waiting: 1 });
    expect(await run(built)).toMatchObject({ attributes: 1, waiting: 0 });
  });

  it('does not give two siblings one name', async () => {
    const built = build();
    const rice = built.store.rows.get(RICE)!;
    built.store.put({
      ...rice,
      texts: [
        ...rice.texts,
        { locale: 'fa', name: 'tea fa', shortDescription: null, keywords: [] },
      ],
    });
    expect(await run(built)).toMatchObject({ categories: 2, waiting: 1 });
    expect(built.textsOf(TEA)).not.toHaveProperty('fa');
    expect(built.textsOf(TEA)).toHaveProperty('zh');
  });
});
