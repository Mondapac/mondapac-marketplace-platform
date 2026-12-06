import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { LegalSignOffRecord } from '../../src/modules/languages/application/ports/sign-off.repository';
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
// decision 7, build phase 10): the newest lawyer sign-off of each page counts, one native sign-off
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

  const legal = (
    languageId: Id<'MarketLanguage'>,
    page: LegalSignOffRecord['page'],
    at: Temporal.Instant,
    fingerprint = 'abcdef012345',
  ): LegalSignOffRecord => {
    const id = ids.next<'LegalSignOff'>();
    return {
      id,
      languageId,
      language: 'fa',
      page,
      lawyerName: 'Sara Ahmadi',
      signedOn: Temporal.PlainDate.from('2026-12-01'),
      englishFingerprint: fingerprint,
      translationFingerprint: '0123456789ab',
      fileKey: `languages/legal-sign-offs/${market.marketId}/${id}`,
      fileSha256: Buffer.alloc(32, 7),
      fileSize: 1024,
      createdAt: at,
      createdBy: ids.next<'Account'>(),
    };
  };

  it('keeps every lawyer sign-off and answers the newest per page, in its own Market only', async () => {
    const languageId = ids.next<'MarketLanguage'>();
    const first = legal(languageId, 'terms', T0, '111111111111');
    const second = legal(languageId, 'terms', T0.add({ minutes: 5 }), '222222222222');
    const privacy = legal(languageId, 'privacy', T0);
    for (const record of [first, second, privacy]) {
      value(await inUnit(market, () => repo.addLegal(market, record)));
    }
    const newest = value(await inUnit(market, () => repo.newestLegal(market, languageId)));
    expect(newest.map((row) => [row.page, row.englishFingerprint]).sort()).toEqual([
      ['privacy', 'abcdef012345'],
      ['terms', '222222222222'],
    ]);
    const found = value(await inUnit(market, () => repo.findLegal(market, first.id)));
    expect(found).toMatchObject({
      page: 'terms',
      lawyerName: 'Sara Ahmadi',
      fileSize: 1024,
    });
    expect(found?.signedOn.toString()).toBe('2026-12-01');
    expect(found?.fileSha256.equals(Buffer.alloc(32, 7))).toBe(true);
    expect(value(await inUnit(other, () => repo.newestLegal(other, languageId)))).toEqual([]);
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
    const record = legal(ids.next<'MarketLanguage'>(), 'cookies', T0);
    value(await inUnit(market, () => repo.addLegal(market, record)));
    await expect(
      sql.query(`UPDATE languages.legal_sign_offs SET lawyer_name = 'X' WHERE id = $1`, [
        record.id,
      ]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(`DELETE FROM languages.legal_sign_offs WHERE id = $1`, [record.id]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(sql.query(`DELETE FROM languages.native_reviews`)).rejects.toMatchObject({
      code: DENIED,
    });
    for (const bad of [
      { ...legal(record.languageId, 'cookies', T0), page: 'about' },
      { ...legal(record.languageId, 'cookies', T0), lawyerName: ' padded ' },
      { ...legal(record.languageId, 'cookies', T0), englishFingerprint: 'NOT-A-PRINT!' },
      { ...legal(record.languageId, 'cookies', T0), fileSize: 6 * 1024 * 1024 },
      { ...legal(record.languageId, 'cookies', T0), fileSha256: Buffer.alloc(31) },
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
        owner.query(`UPDATE languages.legal_sign_offs SET lawyer_name = 'X' WHERE id = $1`, [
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
