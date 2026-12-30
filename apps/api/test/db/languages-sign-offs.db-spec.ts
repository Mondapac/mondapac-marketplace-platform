import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { LegalSignOffRecord } from '../../src/modules/languages/application/ports/sign-off.repository';
import { PrismaFixedTextFlagRepository } from '../../src/modules/languages/infrastructure/prisma-fixed-text-flag.repository';
import { PrismaSignOffRepository } from '../../src/modules/languages/infrastructure/prisma-sign-off.repository';
import { PrismaCatalogFixedLists } from '../../src/modules/catalog/infrastructure/prisma-catalog-fixed-lists';
import { PrismaCertificationFixedLists } from '../../src/modules/certification/infrastructure/prisma-certification-fixed-lists';
import { PrismaCustomerLanguageCount } from '../../src/modules/identity/infrastructure/prisma-customer-language-count';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The publish gate's sign-offs as the application role, in both Market fixtures (ADR-0057
// decision 7, build phase 10): the newest lawyer sign-off of the legal pages counts, one native sign-off
// per language row, both insert-only (the API can neither change nor delete one), the CHECKs refuse
// a bad page, name, fingerprint or file size, and another Market sees nothing. The fixed-list
// counts of catalog and certification run against the same database.

const T0 = Temporal.Instant.from('2026-12-06T12:00:00Z');
const DENIED = '42501';
const RESTRICT = '23001';

describe.each(TEST_MARKETS)('publish gate sign-offs in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let sql: Client;
  let repo: PrismaSignOffRepository;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    repo = new PrismaSignOffRepository(db.service);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const inUnit = <T>(target: MarketContext, work: () => Promise<T>) =>
    db.unitOfWork.run(target, async () => ok(await work()));
  const value = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  const PAGES = {
    terms: `sha256:${'a'.repeat(64)}`,
    privacy: `sha256:${'b'.repeat(64)}`,
    cookies: `sha256:${'1'.repeat(64)}`,
    'seller-terms': `sha256:${'2'.repeat(64)}`,
  };
  const legal = (at: Temporal.Instant, pages: object = PAGES): LegalSignOffRecord => {
    const id = ids.next<'LegalSignOff'>();
    return {
      id,
      lawyerName: 'Sara Ahmadi',
      signedOn: Temporal.PlainDate.from('2026-12-01'),
      pages,
      fileKey: `languages/legal-sign-offs/${market.marketId}/${id}`,
      fileSha256: Buffer.alloc(32, 7),
      fileSize: 1024,
      createdAt: at,
      createdBy: ids.next<'Account'>(),
    };
  };

  it('keeps every lawyer sign-off and answers the newest, in its own Market only', async () => {
    const newest = (target: MarketContext) => inUnit(target, () => repo.newestLegal(target));
    const before = value(await newest(other));
    const first = legal(T0);
    const second = legal(T0.add({ minutes: 5 }), { ...PAGES, terms: `sha256:${'3'.repeat(64)}` });
    for (const record of [second, first]) {
      value(await inUnit(market, () => repo.addLegal(market, record)));
    }
    expect(value(await newest(market))).toEqual(second);
    const found = value(await inUnit(market, () => repo.findLegal(market, first.id)));
    expect(found).toEqual(first);
    expect(value(await newest(other))).toEqual(before);
    expect(value(await inUnit(other, () => repo.findLegal(other, first.id)))).toBeNull();
  });

  it('takes one native sign-off per language row', async () => {
    const languageId = ids.next<'MarketLanguage'>();
    const sign = (reviewer: Id<'Account'>) =>
      inUnit(market, () =>
        repo.addNativeReview(market, {
          id: ids.next<'NativeReview'>(),
          languageId,
          language: 'fa',
          reviewer,
          signedAt: T0,
        }),
      );
    const reviewer = ids.next<'Account'>();
    expect(value(await sign(reviewer))).toBe(true);
    expect(value(await sign(ids.next<'Account'>()))).toBe(false);
    expect(value(await inUnit(market, () => repo.nativeReview(market, languageId)))).toMatchObject({
      reviewer,
      language: 'fa',
    });
    expect(value(await inUnit(other, () => repo.nativeReview(other, languageId)))).toBeNull();
  });

  it('is insert-only for the API and refuses rows the CHECKs do not allow', async () => {
    const record = legal(T0);
    value(await inUnit(market, () => repo.addLegal(market, record)));
    await expect(
      sql.query(`UPDATE languages.site_legal_sign_offs SET lawyer_name = 'X' WHERE id = $1`, [
        record.id,
      ]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(`DELETE FROM languages.site_legal_sign_offs WHERE id = $1`, [record.id]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(sql.query(`DELETE FROM languages.native_reviews`)).rejects.toMatchObject({
      code: DENIED,
    });
    for (const bad of [
      { ...legal(T0), lawyerName: ' padded ' },
      { ...legal(T0), fileSize: 6 * 1024 * 1024 },
      { ...legal(T0), fileSha256: Buffer.alloc(31) },
      ...[
        {},
        { terms: 'sha256:00' },
        { terms: 7 },
        { terms: null },
        { terms: [`sha256:${'a'.repeat(64)}`] },
        [],
      ].map((pages) => legal(T0, pages)),
    ] as LegalSignOffRecord[]) {
      const outcome = await inUnit(market, () => repo.addLegal(market, bad)).then(
        (result) => (result.ok ? 'written' : 'refused'),
        () => 'refused',
      );
      expect(outcome).toBe('refused');
    }
    // Even the owner cannot change a row: the trigger refuses it.
    const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    try {
      await expect(
        owner.query(`UPDATE languages.site_legal_sign_offs SET lawyer_name = 'X' WHERE id = $1`, [
          record.id,
        ]),
      ).rejects.toMatchObject({ code: RESTRICT });
    } finally {
      await owner.end();
    }
  });

  it('counts the fixed lists of catalog and certification for a language', async () => {
    const catalog = new PrismaCatalogFixedLists(db.service, db.unitOfWork);
    const certification = new PrismaCertificationFixedLists(db.service, db.unitOfWork);
    const counts = [
      ...(await catalog.count(market, 'fa')),
      ...(await certification.count(market, 'fa')),
    ];
    expect(counts.map((count) => count.list)).toEqual([
      'categories',
      'attributes',
      'attribute-values',
      'tags',
      'certificates',
    ]);
    for (const count of counts) {
      expect(count.translated).toBeGreaterThanOrEqual(0);
      expect(count.translated).toBeLessThanOrEqual(count.total);
    }
  });

  /** One published entry of every list, in English and Persian; answers the refs that the owners give. */
  const seedLists = async (): Promise<{ readonly refs: string[]; readonly categoryId: string }> => {
    const at = T0.toString();
    const scope = [market.marketId, market.tenantId];
    const [category, categoryRevision, attribute, attributeRevision, tag, type, typeRevision] =
      Array.from({ length: 7 }, () => ids.next<'Account'>() as string);
    const code = `n${category!.slice(-12)}`;
    await sql.query(
      `INSERT INTO catalog.platform_categories (id, market_id, tenant_id, vertical_root_code, slug,
         status, created_by_kind, version, created_at, position)
       VALUES ($1, $2, $3, $4, $4, 'active', 'seed', 1, $5, 9000)`,
      [category, ...scope, code, at],
    );
    await sql.query(
      `INSERT INTO catalog.platform_category_revisions (id, market_id, tenant_id, category_id,
         revision_no, change_kind, author_kind, created_at)
       VALUES ($1, $2, $3, $4, 1, 'created', 'seed', $5)`,
      [categoryRevision, ...scope, category, at],
    );
    await sql.query(
      `INSERT INTO catalog.platform_category_revision_names (market_id, tenant_id, revision_id, locale, name)
       VALUES ($1, $2, $3, 'en', 'Fish'), ($1, $2, $3, 'fa', 'ماهی')`,
      [...scope, categoryRevision],
    );
    await sql.query(
      `UPDATE catalog.platform_categories SET published_revision_id = $2 WHERE id = $1`,
      [category, categoryRevision],
    );
    await sql.query(
      `INSERT INTO catalog.attribute_definitions (id, market_id, tenant_id, code, data_type,
         localizable, status, created_by_kind, version, created_at)
       VALUES ($1, $2, $3, $4, 'select', false, 'active', 'seed', 1, $5)`,
      [attribute, ...scope, code, at],
    );
    await sql.query(
      `INSERT INTO catalog.attribute_definition_revisions (id, market_id, tenant_id, definition_id,
         revision_no, material, is_variant_option, bounds, names, author_kind, created_at)
       VALUES ($1, $2, $3, $4, 1, false, false, '{}', '{"en":"Colour","fa":"رنگ"}', 'seed', $5)`,
      [attributeRevision, ...scope, attribute, at],
    );
    await sql.query(
      `INSERT INTO catalog.attribute_definition_revision_options (market_id, tenant_id, revision_id,
         option_code, labels, active, position)
       VALUES ($1, $2, $3, 'red', '{"en":"Red","fa":"قرمز"}', true, 0),
              ($1, $2, $3, 'old', '{"en":"Old","fa":"قدیمی"}', false, 1)`,
      [...scope, attributeRevision],
    );
    await sql.query(
      `UPDATE catalog.attribute_definitions SET published_revision_id = $2 WHERE id = $1`,
      [attribute, attributeRevision],
    );
    await sql.query(
      `INSERT INTO catalog.topics (id, market_id, tenant_id, slug, topic_group, status, created_by,
         created_at, updated_at, version)
       VALUES ($1, $2, $3, $4, 'use', 'active', $1, $5, $5, 1)`,
      [tag, ...scope, code, at],
    );
    await sql.query(
      `INSERT INTO catalog.topic_terms (market_id, tenant_id, topic_id, locale, kind, term, term_key, position)
       VALUES ($1, $2, $3, 'en', 'name', $4, $4, 0), ($1, $2, $3, 'fa', 'name', $5, $5, 0)`,
      [...scope, tag, `${code} en`, `${code} fa`],
    );
    // The words of a revision are written in its own transaction.
    await sql.query('BEGIN');
    await sql.query(
      `INSERT INTO certification.certification_types (id, market_id, tenant_id, code,
         verification_mode, status, version, created_at)
       VALUES ($1, $2, $3, $4, 'THIRD_PARTY_DOCUMENT', 'active', 1, $5)`,
      [type, ...scope, code, at],
    );
    await sql.query(
      `INSERT INTO certification.certification_type_revisions (id, market_id, tenant_id, type_id,
         revision_no, verification_mode, requires_issuer_registry, requires_document, requires_expiry,
         default_basis, auto_approve_self_declaration, badge_icon_key, author_account_id, created_at)
       VALUES ($1, $2, $3, $4, 1, 'THIRD_PARTY_DOCUMENT', true, true, true, 'SELLER_REQUIRED', false,
         'leaf', $4, $5)`,
      [typeRevision, ...scope, type, at],
    );
    await sql.query(
      `INSERT INTO certification.type_revision_texts (market_id, tenant_id, type_revision_id,
         locale, name, customer_description)
       VALUES ($1, $2, $3, 'en', 'Test', 'Test.'), ($1, $2, $3, 'fa', 'آزمون', 'آزمون.')`,
      [...scope, typeRevision],
    );
    await sql.query(
      `UPDATE certification.certification_types SET published_revision_id = $2 WHERE id = $1`,
      [type, typeRevision],
    );
    await sql.query('COMMIT');
    return {
      refs: [
        `category:${code}`,
        `attribute:${code}`,
        `value:${code}/red`,
        `tag:${code}`,
        `certificate:${code}`,
      ],
      categoryId: category!,
    };
  };

  it('names what it counts, with the word of the default language beside it', async () => {
    const { refs, categoryId } = await seedLists();
    const sources = [
      new PrismaCatalogFixedLists(db.service, db.unitOfWork),
      new PrismaCertificationFixedLists(db.service, db.unitOfWork),
    ];
    for (const language of ['en', 'fa']) {
      const counts = (
        await Promise.all(sources.map((source) => source.count(market, language)))
      ).flat();
      const names = (
        await Promise.all(sources.map((source) => source.names(market, language, 'en')))
      ).flat();
      for (const { list, translated } of counts) {
        expect([list, names.filter((name) => name.list === list).length]).toEqual([
          list,
          translated,
        ]);
      }
      expect(new Set(names.map((name) => name.ref)).size).toBe(names.length);
      expect(new Set(names.map((name) => name.flagKey)).size).toBe(names.length);
      expect(names.map((name) => name.ref)).toEqual(expect.arrayContaining(refs));
      expect(names.find((name) => name.ref === refs[0])).toEqual({
        list: 'categories',
        ref: refs[0],
        flagKey: `category:${categoryId}`,
        name: language === 'en' ? 'Fish' : 'ماهی',
        original: 'Fish',
      });
      if (language === 'en') {
        for (const { name, original } of names) expect(original).toBe(name);
      }
      // Every ref the owners make fits the CHECK of the flags' table.
      const flags = new PrismaFixedTextFlagRepository(db.service);
      value(
        await inUnit(market, async () => {
          const rows = names.map(({ flagKey }) => ({ ref: flagKey, textHash: 'abcdef012345' }));
          await flags.put(market, 'zz', rows, T0);
          await flags.remove(
            market,
            'zz',
            rows.map(({ ref }) => ref),
          );
        }),
      );
    }
  });

  it('keeps one flag per name, in its own Market and language only', async () => {
    const flags = new PrismaFixedTextFlagRepository(db.service);
    const list = async (target: MarketContext, language: string) =>
      value(await inUnit(target, () => flags.list(target, language)));
    const put = (ref: string, textHash: string, language = 'qa') =>
      inUnit(market, () => flags.put(market, language, [{ ref, textHash }], T0));

    value(await put('category:fish', 'aaaaaaaaaaaa'));
    value(await put('value:food-contains/peanut', 'bbbbbbbbbbbb'));
    value(await put('category:fish', 'cccccccccccc'));
    expect(await list(market, 'qa')).toEqual([
      { ref: 'category:fish', textHash: 'cccccccccccc' },
      { ref: 'value:food-contains/peanut', textHash: 'bbbbbbbbbbbb' },
    ]);
    expect(await list(market, 'qb')).toEqual([]);
    expect(await list(other, 'qa')).toEqual([]);

    value(await inUnit(other, () => flags.remove(other, 'qa', ['category:fish'])));
    value(await inUnit(market, () => flags.remove(market, 'qa', ['value:food-contains/peanut'])));
    expect(await list(market, 'qa')).toHaveLength(1);

    for (const [ref, hash] of [
      ['seller:x', 'aaaaaaaaaaaa'],
      ['category:with space', 'aaaaaaaaaaaa'],
      ['category:fish2', 'NOT-A-HASH'],
    ] as const) {
      await expect(put(ref, hash)).rejects.toThrow();
    }
    await expect(
      sql.query(`UPDATE languages.fixed_text_flags SET ref = 'category:x'`),
    ).rejects.toMatchObject({ code: DENIED });
    value(await inUnit(market, () => flags.remove(market, 'qa', ['category:fish'])));
    expect(await list(market, 'qa')).toEqual([]);
  });

  it('counts the active customer accounts that keep a language, in this Market only', async () => {
    const counter = new PrismaCustomerLanguageCount(db.service, db.unitOfWork);
    const before = await counter.count(market, 'fa');
    const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    try {
      const add = async (
        target: string,
        population: string,
        status: string,
        locale: string | null,
      ) => {
        const id = ids.next<'Account'>();
        await owner.query(
          `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
             email_normalized, display_name, status, locale, signed_up_at, version, created_at)
           VALUES ($1, $2, 'default', $3, $4, $4, $5, $6, $7, now(), 1, now())`,
          [
            id,
            target,
            population,
            `${id}@example.com`,
            population === 'customer' ? null : 'Staff',
            status,
            locale,
          ],
        );
      };
      await add(market.marketId, 'customer', 'active', 'fa');
      await add(market.marketId, 'customer', 'active', 'fa');
      await add(market.marketId, 'customer', 'disabled', 'fa');
      await add(market.marketId, 'customer', 'active', 'ar');
      await add(market.marketId, 'customer', 'active', null);
      await add(market.marketId, 'admin', 'active', 'fa');
      await add(other.marketId, 'customer', 'active', 'fa');
    } finally {
      await owner.end();
    }
    expect((await counter.count(market, 'fa')) - before).toBe(2);
  });
});
