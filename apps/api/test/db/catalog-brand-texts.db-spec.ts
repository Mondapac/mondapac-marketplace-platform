import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { BrandPageSave } from '../../src/modules/catalog/application/use-cases/brand-page-save.use-case';
import type { BrandPageFilter } from '../../src/modules/catalog/application/ports/brand.reader';
import { Brand } from '../../src/modules/catalog/domain/brand';
import { PrismaBrandImageStore } from '../../src/modules/catalog/infrastructure/prisma-brand-image.store';
import { PrismaBrandReader } from '../../src/modules/catalog/infrastructure/prisma-brand.reader';
import { PrismaBrandRepository } from '../../src/modules/catalog/infrastructure/prisma-brand.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { ContentFilter } from '../../src/platform/content-filter/content-filter';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { brandLocales } from '../support/catalog-brand-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { sqlState } from './sql-state';
import { testDatabaseUrl } from './test-database';

// Brand texts, search texts and the focus point (brands upgrade PR 3.1) on PostgreSQL as the
// application role, for both Market fixtures: the page save is all or nothing, one of two saves of
// the same version wins, the list finds the brands that lack a language, and the CHECKs and grants
// hold. Brands are shared by every Market, so each case uses names nobody else uses.

const T0 = Temporal.Instant.from('2026-12-24T01:00:00Z');
const CHECK = '23514';
const DENIED = '42501';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
let sequence = 0;
const uuid7 = <K extends string>(): Id<K> =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10))) as Id<K>;
const tag = (): string =>
  randomUUID()
    .replaceAll('-', '')
    .slice(0, 12)
    .replace(/[0-9]/g, (digit) => 'abcdefghij'[Number(digit)]!);

describe.each(TEST_MARKETS)('brand texts in market %s (database integration)', (code) => {
  const market = marketOf(code);
  const context: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: uuid7<'Account'>(),
      sessionId: uuid7<'Session'>(),
      sellerId: null,
    }),
  );
  let persistence: Persistence;
  let repository: PrismaBrandRepository;
  let reader: PrismaBrandReader;
  let savePage: BrandPageSave;
  let failAudit = false;
  let sql: Client;

  beforeAll(async () => {
    persistence = createPersistence();
    repository = new PrismaBrandRepository(persistence.service, { next: uuid7 });
    reader = new PrismaBrandReader(persistence.service);
    savePage = new BrandPageSave(
      createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) }),
      {
        unitOfWork: persistence.unitOfWork,
        brands: repository,
        brandImages: new PrismaBrandImageStore(persistence.service),
        contentFilter: new ContentFilter(markets),
        policy: brandLocales(),
        clock: new FixedClock(T0),
        audit: {
          record: () => (failAudit ? Promise.reject(new Error('audit down')) : Promise.resolve()),
        },
      },
    );
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterEach(() => {
    failAudit = false;
  });
  afterAll(async () => {
    await sql.end();
    await persistence.close();
  });

  const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
    const result = await persistence.unitOfWork.run(market, async () => ({
      ok: true as const,
      value: await work(),
    }));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  async function addBrand(name: string, summary: string | null, summaryLocale = 'en') {
    const created = Brand.create({
      id: uuid7<'Brand'>(),
      content: {
        name,
        summary,
        originCountry: null,
        logoImageId: null,
        logoAlt: null,
        headerImageId: null,
      },
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      origin: { kind: 'admin', accountId: uuid7<'Account'>() },
      summaryLocale,
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    expect(await inUnit(() => repository.add(market, created.value))).toBeNull();
    return created.value.state.id;
  }
  const detailOf = async (id: Id<'Brand'>) => (await inUnit(() => reader.detail(market, id)))!;

  it('stores every part of a page save and reads it back', async () => {
    const id = await addBrand(`Texts ${tag()}`, 'Fine tea.');
    const fresh = await detailOf(id);
    expect(fresh.brand).toMatchObject({
      summaryLocale: 'en',
      summaryChangedAt: T0,
      seo: { title: null, description: null, noindex: false },
      headerFocus: { x: 50, y: 50 },
    });
    expect(fresh.texts).toEqual([]);
    const alias = `Other ${tag()}`;
    const saved = await savePage.execute(context, {
      brandId: id,
      version: 1,
      texts: [
        { locale: 'fa', summary: 'چای\u200cهای خوب' },
        { locale: 'ar', summary: 'شاي' },
      ],
      seo: { title: 'Tea', description: 'All about tea', noindex: true },
      headerFocus: { x: 0, y: 100 },
      aliases: [alias],
    });
    expect(saved).toMatchObject({ ok: true, value: { translations: { done: 2, total: 2 } } });
    const after = await detailOf(id);
    expect(after).toMatchObject({
      brand: {
        version: 2,
        seo: { title: 'Tea', description: 'All about tea', noindex: true },
        headerFocus: { x: 0, y: 100 },
      },
      aliases: [alias],
      texts: [
        { locale: 'ar', summary: 'شاي' },
        { locale: 'fa', summary: 'چای\u200cهای خوب' },
      ],
    });
    // The public read has them too (PR 3.3), as locale and text only.
    expect(await inUnit(() => reader.publicBySlug(market, after.brand.slug))).toMatchObject({
      brand: { id, summaryLocale: 'en', headerFocus: { x: 0, y: 100 } },
      texts: [
        { locale: 'ar', summary: 'شاي' },
        { locale: 'fa', summary: 'چای\u200cهای خوب' },
      ],
    });
    // A changed and a removed translation; the other rows of the brand are untouched.
    expect(
      await savePage.execute(context, {
        brandId: id,
        version: 2,
        texts: [
          { locale: 'fa', summary: 'چای تازه' },
          { locale: 'ar', summary: null },
        ],
      }),
    ).toMatchObject({ ok: true });
    expect((await detailOf(id)).texts).toMatchObject([{ locale: 'fa', summary: 'چای تازه' }]);
    const marks = await inUnit(() => reader.textMarks(market, [id, uuid7<'Brand'>()]));
    expect([...marks.keys()]).toEqual([id]);
    expect(marks.get(id)).toEqual([
      { locale: 'fa', sourceFingerprint: expect.any(String) as string },
    ]);
  });

  it('keeps nothing of a save that fails at its last step', async () => {
    const id = await addBrand(`Atomic ${tag()}`, 'Fine tea.');
    failAudit = true;
    await expect(
      savePage.execute(context, {
        brandId: id,
        version: 1,
        texts: [{ locale: 'fa', summary: 'چای' }],
        headerFocus: { x: 1, y: 1 },
        aliases: [`Lost ${tag()}`],
      }),
    ).rejects.toThrow('audit down');
    expect(await detailOf(id)).toMatchObject({
      brand: { version: 1, headerFocus: { x: 50, y: 50 } },
      aliases: [],
      texts: [],
    });
  });

  it('keeps nothing when another save takes a spelling in between', async () => {
    const id = await addBrand(`Taken ${tag()}`, 'Fine tea.');
    const add = jest.spyOn(repository, 'addAliases').mockResolvedValueOnce([]);
    const result = await savePage.execute(context, {
      brandId: id,
      version: 1,
      texts: [{ locale: 'fa', summary: 'چای' }],
      headerFocus: { x: 1, y: 1 },
      aliases: [`Lost ${tag()}`],
    });
    expect(add).toHaveBeenCalledTimes(1);
    add.mockRestore();
    expect(result).toEqual({ ok: false, error: { code: 'conflict.retry' } });
    expect(await detailOf(id)).toMatchObject({
      brand: { version: 1, headerFocus: { x: 50, y: 50 } },
      aliases: [],
      texts: [],
    });
  });

  it('lets one of two saves of the same version win', async () => {
    const id = await addBrand(`Race ${tag()}`, 'Fine tea.');
    const results = await Promise.all(
      ['یک', 'دو'].map((summary) =>
        savePage.execute(context, {
          brandId: id,
          version: 1,
          texts: [{ locale: 'fa', summary }],
        }),
      ),
    );
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toEqual({
      ok: false,
      error: { code: 'conflict.stale' },
    });
    const after = await detailOf(id);
    expect(after.brand.version).toBe(2);
    expect(after.texts).toHaveLength(1);
  });

  it('finds the brands without a short description in a language, the source one included', async () => {
    const word = tag();
    const translated = await addBrand(`${word} translated`, 'Tea');
    const plain = await addBrand(`${word} plain`, 'Tea');
    const empty = await addBrand(`${word} empty`, null);
    const persian = await addBrand(`${word} persian`, 'چای', 'fa');
    expect(
      await savePage.execute(context, {
        brandId: translated,
        version: 1,
        texts: [{ locale: 'fa', summary: 'چای' }],
      }),
    ).toMatchObject({ ok: true });
    const missing = async (missingLocale: string | null) => {
      const filter: BrandPageFilter = {
        status: null,
        search: word,
        originCountry: null,
        createdFrom: null,
        createdTo: null,
        onlyWithoutLogo: false,
        onlyWithoutProducts: false,
        onlyProposedBySellers: false,
        missingLocale,
      };
      return inUnit(async () => {
        const rows = await reader.page(market, {
          ...filter,
          sort: 'name',
          direction: 'asc',
          offset: 0,
          limit: 10,
        });
        expect(await reader.count(market, filter)).toBe(rows.length);
        return rows.map((row) => row.id);
      });
    };
    expect(await missing('fa')).toEqual([empty, plain]);
    expect(await missing('en')).toEqual([empty, persian]);
    expect(await missing('ar')).toEqual([empty, persian, plain, translated]);
    expect(await missing(null)).toHaveLength(4);
  });

  it('refuses what the rules never write, and an update of the source language', async () => {
    const id = await addBrand(`Checks ${tag()}`, 'Tea');
    const account = uuid7<'Account'>();
    const insert = (locale: string, summary: string, fingerprint: string) =>
      sqlState(
        sql,
        `INSERT INTO catalog.brand_texts (brand_id, locale, summary, source_fingerprint, updated_at, updated_by)
         VALUES ($1, $2, $3, $4, now(), $5)`,
        [id, locale, summary, fingerprint, account],
      );
    const print = 'a'.repeat(64);
    for (const [locale, summary, fingerprint] of [
      ['FA', 'x', print],
      ['fa', ' x', print],
      ['fa', '', print],
      ['fa', 'x'.repeat(1001), print],
      ['fa', 'x', 'nope'],
    ] as const) {
      expect(await insert(locale, summary, fingerprint)).toBe(CHECK);
    }
    for (const change of [
      'header_focus_x = 101',
      'header_focus_y = -1',
      "seo_title = ''",
      `seo_title = '${'x'.repeat(61)}'`,
      `seo_description = '${'x'.repeat(161)}'`,
    ]) {
      expect(await sqlState(sql, `UPDATE catalog.brands SET ${change} WHERE id = $1`, [id])).toBe(
        CHECK,
      );
    }
    expect(
      await sqlState(sql, `UPDATE catalog.brands SET summary_locale = 'fa' WHERE id = $1`, [id]),
    ).toBe(DENIED);
    expect(await insert('fa', 'x', print)).toBeNull();
    expect(
      await sqlState(sql, `UPDATE catalog.brand_texts SET locale = 'ar' WHERE brand_id = $1`, [id]),
    ).toBe(DENIED);
  });
});
