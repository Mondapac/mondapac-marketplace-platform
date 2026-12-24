import { randomBytes } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { PagePreviewRecord } from '../../src/modules/storefront/application/ports/page-preview.repository';
import { EMPTY_SLIDER } from '../../src/modules/storefront/domain/sliders';
import { PrismaPagePreviewRepository } from '../../src/modules/storefront/infrastructure/prisma-page-preview.repository';
import { PrismaPageRepository } from '../../src/modules/storefront/infrastructure/prisma-page.repository';
import { PrismaSliderStore } from '../../src/modules/storefront/infrastructure/prisma-slider.store';
import { RandomPagePreviewTokens } from '../../src/modules/storefront/infrastructure/random-page-preview-tokens';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The page preview links as the application role, in both Market fixtures (page editor PR 1.1):
// only the SHA-256 of the token is kept; a link is spent once, also by two concurrent reads; an
// expired or other Market's link is never spent; the CHECKs refuse a lifetime over 15 minutes and a
// short hash; a link names a version of its own page, and a slider with its version or no slider; the API cannot delete or re-aim a link.

const T0 = Temporal.Instant.from('2026-12-22T08:00:00Z');
const CHECK = '23514';
const FOREIGN_KEY = '23503';
const DENIED = '42501';

describe.each(TEST_MARKETS)('page preview links in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const tokens = new RandomPagePreviewTokens();
  let db: Persistence;
  let sql: Client;
  let repo: PrismaPagePreviewRepository;
  let pageId: Id<'StorefrontPage'>;
  let versionId: Id<'StorefrontPageVersion'>;
  let otherPageId: Id<'StorefrontPage'>;

  const inUnit = <T>(target: MarketContext, work: () => Promise<T>) =>
    db.unitOfWork.run(target, async () => ok(await work()));
  const value = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  async function newPage(): Promise<[Id<'StorefrontPage'>, Id<'StorefrontPageVersion'>]> {
    const pages = new PrismaPageRepository(db.service);
    const by = ids.next<'Account'>();
    const id = ids.next<'StorefrontPage'>();
    const draft = ids.next<'StorefrontPageVersion'>();
    await inUnit(market, async () => {
      await pages.insertPage(
        market,
        {
          id,
          kind: 'dynamic',
          systemKey: null,
          slug: `preview-${code.toLowerCase()}-${randomBytes(6).toString('hex')}`,
          templateKey: 'campaign-landing',
          title: 'Preview',
          seo: {},
          linked: null,
          startsAt: null,
          endsAt: null,
          archivedAt: null,
          archivedRedirect: null,
          createdAt: T0,
          updatedAt: T0,
        },
        by,
      );
      await pages.insertDraft(
        market,
        { id: draft, pageId: id, versionNo: 1, placements: {} },
        { at: T0, by },
      );
    });
    return [id, draft];
  }

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    repo = new PrismaPagePreviewRepository(db.service);
    [pageId, versionId] = await newPage();
    [otherPageId] = await newPage();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  async function made(at = T0, slider: PagePreviewRecord['slider'] = null) {
    const minted = tokens.mint();
    const record: PagePreviewRecord = {
      id: ids.next<'StorefrontPagePreview'>(),
      pageId,
      versionId,
      slider,
      adminAccountId: ids.next<'Account'>(),
      adminSessionId: ids.next<'Session'>(),
      createdAt: at,
      expiresAt: at.add({ minutes: 15 }),
      redeemedAt: null,
    };
    await inUnit(market, () => repo.add(market, record, minted.hash));
    return { minted, record };
  }

  it('keeps the hash only and spends a link once, also under two concurrent reads', async () => {
    const { minted, record } = await made();
    const stored = await sql.query<{ token_hash: Buffer }>(
      'SELECT token_hash FROM storefront.page_previews WHERE id = $1',
      [record.id],
    );
    expect(Buffer.from(stored.rows[0]!.token_hash).equals(Buffer.from(minted.hash))).toBe(true);
    expect(Buffer.from(stored.rows[0]!.token_hash).toString()).not.toContain(minted.token);

    const at = T0.add({ minutes: 1 });
    const answers = await Promise.all([
      inUnit(market, () => repo.redeem(market, minted.hash, at)),
      inUnit(market, () => repo.redeem(market, minted.hash, at)),
    ]);
    const won = answers.map(value).filter((answer) => answer !== null);
    expect(won).toHaveLength(1);
    expect(won[0]).toMatchObject({ pageId, versionId, adminSessionId: record.adminSessionId });
    expect(value(await inUnit(market, () => repo.redeem(market, minted.hash, at)))).toBeNull();
  });

  it('never spends a link after 15 minutes or from another Market', async () => {
    const { minted } = await made();
    expect(
      value(await inUnit(market, () => repo.redeem(market, minted.hash, T0.add({ minutes: 15 })))),
    ).toBeNull();
    const fresh = await made();
    expect(value(await inUnit(other, () => repo.redeem(other, fresh.minted.hash, T0)))).toBeNull();
    expect(
      value(await inUnit(market, () => repo.redeem(market, fresh.minted.hash, T0))),
    ).not.toBeNull();
  });

  const insert = (
    over: {
      expires?: string;
      hash?: number;
      page?: string;
      version?: string;
      slider?: readonly [string | null, number | null];
    } = {},
  ) =>
    sql.query(
      `INSERT INTO storefront.page_previews (id, market_id, tenant_id, page_id, version_id,
         admin_account_id, admin_session_id, token_hash, created_at, expires_at,
         slider_id, slider_version)
       VALUES ($1, $2, 'default', $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ids.next(),
        market.marketId,
        over.page ?? pageId,
        over.version ?? versionId,
        ids.next(),
        ids.next(),
        randomBytes(over.hash ?? 32),
        T0.toString(),
        over.expires ?? T0.add({ minutes: 10 }).toString(),
        ...(over.slider ?? [null, null]),
      ],
    );

  it('refuses a lifetime over 15 minutes, a short hash and a version of another page', async () => {
    await expect(insert({ expires: T0.add({ minutes: 16 }).toString() })).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(insert({ hash: 16 })).rejects.toMatchObject({ code: CHECK });
    await expect(insert({ page: otherPageId })).rejects.toMatchObject({ code: FOREIGN_KEY });
    await expect(insert()).resolves.toBeDefined();
  });

  it('keeps the slider and its version together, and only a version that exists', async () => {
    const id = ids.next<'StorefrontSlider'>();
    const changedBy = ids.next<'Account'>();
    const created = await inUnit(market, () =>
      new PrismaSliderStore(db.service).create(
        market,
        { id, name: 'Home top' },
        {
          version: 1,
          kind: 'draft',
          document: EMPTY_SLIDER,
          restoredFrom: null,
          changedAt: T0,
          changedBy,
        },
      ),
    );
    expect(value(created)).toBe('created');
    const { minted } = await made(T0, { id, version: 1 });
    expect(value(await inUnit(market, () => repo.redeem(market, minted.hash, T0)))).toMatchObject({
      pageId,
      slider: { id, version: 1 },
    });
    const plain = await made();
    expect(
      value(await inUnit(market, () => repo.redeem(market, plain.minted.hash, T0)))?.slider,
    ).toBeNull();
    await expect(insert({ slider: [id, null] })).rejects.toMatchObject({ code: CHECK });
    await expect(insert({ slider: [null, 1] })).rejects.toMatchObject({ code: CHECK });
    await expect(insert({ slider: [id, 2] })).rejects.toMatchObject({ code: FOREIGN_KEY });
  });

  it('cannot delete a link or change what it shows or who made it', async () => {
    const { record } = await made();
    await expect(
      sql.query('DELETE FROM storefront.page_previews WHERE id = $1', [record.id]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query('UPDATE storefront.page_previews SET page_id = $2 WHERE id = $1', [
        record.id,
        otherPageId,
      ]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(
        "UPDATE storefront.page_previews SET expires_at = expires_at + INTERVAL '1 minute' WHERE id = $1",
        [record.id],
      ),
    ).rejects.toMatchObject({ code: DENIED });
  });
});
