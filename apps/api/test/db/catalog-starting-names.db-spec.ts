import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { namedEntryKey } from '../../src/modules/catalog/application/ports/starting-names';
import {
  AttributeDefinition,
  DEFAULT_DISPLAY_SETTINGS,
} from '../../src/modules/catalog/domain/attribute-definition';
import { PrismaAttributeDefinitionStore } from '../../src/modules/catalog/infrastructure/prisma-attribute-definition.store';
import { PrismaCategoryEditStore } from '../../src/modules/catalog/infrastructure/prisma-category-edit.store';
import { PrismaNamesOnceGiven } from '../../src/modules/catalog/infrastructure/prisma-names-once-given';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// The names of the starting languages on PostgreSQL, for both Market fixtures, as the application role:
// the release writes them as a revision of the kind `seed` with no account, and a name that a revision
// once held counts as given for good, so what an admin took away never comes back.

const T0 = Temporal.Now.instant();
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('catalog starting names in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const admin = uuid7() as Id<'Account'>;
  let db: Persistence;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    await owner.end();
    await db.close();
  });

  const run = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
    const result = await db.unitOfWork.run<T, never>(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const once = (languages: readonly string[], target = market) =>
    run(() => new PrismaNamesOnceGiven(db.service).read(target, languages), target);

  it('writes a category’s names with no account, and remembers a name an admin took away', async () => {
    const store = new PrismaCategoryEditStore(db.service);
    const id = uuid7() as Id<'Category'>;
    const english = { locale: 'en', name: `Fish ${id}`, shortDescription: null, keywords: [] };
    const persian = { locale: 'fa', name: `ماهی ${id}`, shortDescription: null, keywords: [] };
    await run(() =>
      store.insert(market, {
        id,
        revisionId: uuid7() as Id<'CategoryRevision'>,
        parentId: null,
        slug: `sn-${id.slice(-12)}`,
        texts: [english],
        seo: { title: null, description: null, noindex: false },
        showInMenu: true,
        authorAccountId: admin,
        now: T0,
      }),
    );
    const change = async (texts: (typeof english)[], authorAccountId: Id<'Account'> | null) => {
      const all = await run(() => store.loadAll(market, 10_000));
      const category = all.find((one) => one.id === id)!;
      await run(() =>
        store.apply(market, {
          category,
          revisionId: uuid7() as Id<'CategoryRevision'>,
          kind: 'details-changed',
          texts,
          patch: {},
          authorAccountId,
          now: T0,
        }),
      );
    };
    const entry = namedEntryKey({ kind: 'category', id, language: 'fa' });
    expect((await once(['fa'])).has(entry)).toBe(false);
    await change([english, persian], null);
    await change([english], admin);
    expect((await once(['fa'])).has(entry)).toBe(true);
    expect((await once(['ar'])).has(namedEntryKey({ kind: 'category', id, language: 'ar' }))).toBe(
      false,
    );
    expect((await once(['fa'], other)).has(entry)).toBe(false);

    const { rows } = await owner.query(
      `SELECT revision_no, author_kind, author_account_id
         FROM catalog.platform_category_revisions WHERE category_id = $1 ORDER BY revision_no`,
      [id],
    );
    expect(rows).toEqual([
      { revision_no: 1, author_kind: 'admin', author_account_id: admin },
      { revision_no: 2, author_kind: 'seed', author_account_id: null },
      { revision_no: 3, author_kind: 'admin', author_account_id: admin },
    ]);
  });

  it('writes an attribute’s names and labels with no account, and finds both again', async () => {
    const store = new PrismaAttributeDefinitionStore(db.service);
    const locale = code === 'AU' ? 'en' : 'ja';
    const id = uuid7() as Id<'AttributeDefinition'>;
    const built = AttributeDefinition.createDraft({
      id,
      revisionId: uuid7() as Id<'AttributeDefinitionRevision'>,
      marketId: market.marketId,
      code: `sn${id.replaceAll('-', '').slice(-10)}`,
      dataType: 'select',
      localizable: false,
      material: false,
      isVariantOption: false,
      bounds: {},
      names: { [locale]: 'Pack size' },
      options: [{ code: 'g500', labels: { [locale]: '500 g' }, active: true, position: 0 }],
      display: DEFAULT_DISPLAY_SETTINGS,
      now: T0,
    });
    if (!built.ok) throw new Error(built.error.code);
    await run(() => store.addDraft(market, built.value, admin));
    const { state } = built.value;
    const next = built.value.revise({
      revisionId: uuid7() as Id<'AttributeDefinitionRevision'>,
      names: { ...state.names, fa: 'اندازهٔ بسته' },
      material: false,
      isVariantOption: false,
      bounds: {},
      options: state.options.map((option) => ({
        ...option,
        labels: { ...option.labels, zh: '500 克' },
      })),
      display: state.display,
      now: T0,
    });
    if (!next.ok) throw new Error(next.error.code);
    await run(() => store.saveSystemRevision(market, next.value));

    const given = await once(['fa', 'zh']);
    const attribute = (language: string) => namedEntryKey({ kind: 'attribute', id, language });
    const value = (language: string) =>
      namedEntryKey({ kind: 'value', id, value: 'g500', language });
    expect([attribute('fa'), attribute('zh')].map((key) => given.has(key))).toEqual([true, false]);
    expect([value('fa'), value('zh')].map((key) => given.has(key))).toEqual([false, true]);
    const { rows } = await owner.query(
      `SELECT revision_no, author_kind, author_account_id
         FROM catalog.attribute_definition_revisions WHERE definition_id = $1 ORDER BY revision_no`,
      [id],
    );
    expect(rows).toEqual([
      { revision_no: 1, author_kind: 'admin', author_account_id: admin },
      { revision_no: 2, author_kind: 'seed', author_account_id: null },
    ]);
  });
});
