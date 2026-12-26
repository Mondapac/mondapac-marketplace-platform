import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { PreviewSessionRecord } from '../../src/modules/languages/application/ports/preview-session.repository';
import { PrismaPreviewSessionRepository } from '../../src/modules/languages/infrastructure/prisma-preview-session.repository';
import { RandomPreviewSecrets } from '../../src/modules/languages/infrastructure/random-preview-secrets';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The staff preview store as the application role, in both Market fixtures (ADR-0057 decision 10,
// build phase 8): only the SHA-256 of the link token and of the cookie is kept; a link is redeemed
// once, also by two concurrent redeems; an expired, ended or other Market's preview is never found;
// the CHECKs refuse a lifetime over one hour and a cookie without a redeem; the API cannot delete.

const T0 = Temporal.Instant.from('2026-12-06T08:00:00Z');
const CHECK = '23514';
const DENIED = '42501';

describe.each(TEST_MARKETS)('staff preview store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const secrets = new RandomPreviewSecrets();
  let db: Persistence;
  let sql: Client;
  let repo: PrismaPreviewSessionRepository;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    repo = new PrismaPreviewSessionRepository(db.service);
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

  async function started(at = T0, surface: PreviewSessionRecord['surface'] = 'site') {
    const link = secrets.mint('link');
    const record: PreviewSessionRecord = {
      id: ids.next<'LanguagePreview'>(),
      language: 'fa',
      surface,
      adminAccountId: ids.next<'Account'>(),
      adminSessionId: ids.next<'Session'>(),
      createdAt: at,
      expiresAt: at.add({ hours: 1 }),
      redeemedAt: null,
      endedAt: null,
    };
    await inUnit(market, () => repo.add(market, record, link.hash));
    return { link, record };
  }

  it('keeps hashes only and redeems a link once, also under two concurrent redeems', async () => {
    const { link, record } = await started();
    const stored = await sql.query<{ token_hash: Buffer; cookie_hash: Buffer | null }>(
      'SELECT token_hash, cookie_hash FROM languages.preview_sessions WHERE id = $1',
      [record.id],
    );
    expect(Buffer.from(stored.rows[0]!.token_hash).equals(Buffer.from(link.hash))).toBe(true);
    expect(Buffer.from(stored.rows[0]!.token_hash).toString()).not.toContain(link.secret);

    const first = secrets.mint('cookie');
    const second = secrets.mint('cookie');
    const at = T0.add({ minutes: 1 });
    const answers = await Promise.all([
      inUnit(market, () => repo.redeem(market, 'site', link.hash, first.hash, at)),
      inUnit(market, () => repo.redeem(market, 'site', link.hash, second.hash, at)),
    ]);
    const won = answers.map(value).filter((answer) => answer !== null);
    expect(won).toHaveLength(1);
    expect(
      value(await inUnit(market, () => repo.redeem(market, 'site', link.hash, first.hash, at))),
    ).toBeNull();
  });

  it('finds a live preview by its cookie in its own Market only, and not after Exit', async () => {
    const { link } = await started();
    const cookie = secrets.mint('cookie');
    const at = T0.add({ minutes: 2 });
    value(await inUnit(market, () => repo.redeem(market, 'site', link.hash, cookie.hash, at)));
    expect(
      value(await inUnit(market, () => repo.findLive(market, 'site', cookie.hash, at))),
    ).toMatchObject({
      language: 'fa',
    });
    expect(
      value(await inUnit(other, () => repo.findLive(other, 'site', cookie.hash, at))),
    ).toBeNull();
    expect(value(await inUnit(other, () => repo.end(other, 'site', cookie.hash, at)))).toBe(false);
    expect(value(await inUnit(market, () => repo.end(market, 'site', cookie.hash, at)))).toBe(true);
    expect(value(await inUnit(market, () => repo.end(market, 'site', cookie.hash, at)))).toBe(
      false,
    );
    expect(
      value(await inUnit(market, () => repo.findLive(market, 'site', cookie.hash, at))),
    ).toBeNull();
  });

  it.each([
    ['seller-panel', 'admin-panel'],
    ['admin-panel', 'seller-panel'],
  ] as const)(
    'keeps a preview of the %s to it, and refuses an unknown surface (CHECK)',
    async (panel, other) => {
      const { link, record } = await started(T0, panel);
      const cookie = secrets.mint('cookie');
      const at = T0.add({ minutes: 3 });
      const on = (surface: PreviewSessionRecord['surface']) => ({
        redeem: () =>
          inUnit(market, () => repo.redeem(market, surface, link.hash, cookie.hash, at)),
        find: () => inUnit(market, () => repo.findLive(market, surface, cookie.hash, at)),
        end: () => inUnit(market, () => repo.end(market, surface, cookie.hash, at)),
      });
      expect(value(await on('site').redeem())).toBeNull();
      expect(value(await on(other).redeem())).toBeNull();
      expect(value(await on(panel).redeem())).toMatchObject({ surface: panel });
      expect(value(await on(other).find())).toBeNull();
      expect(value(await on(other).end())).toBe(false);
      expect(value(await on('site').find())).toBeNull();
      expect(value(await on('site').end())).toBe(false);
      expect(value(await on(panel).find())).toMatchObject({ id: record.id });
      expect(value(await on(panel).end())).toBe(true);
      await expect(
        sql.query("UPDATE languages.preview_sessions SET surface = 'site' WHERE id = $1", [
          record.id,
        ]),
      ).rejects.toMatchObject({ code: DENIED });
      await expect(
        sql.query(
          `INSERT INTO languages.preview_sessions (id, market_id, tenant_id, language, surface,
           admin_account_id, admin_session_id, token_hash, created_at, expires_at)
         VALUES ($1, $2, 'default', 'fa', 'shop', $3, $4, $5, $6, $7)`,
          [
            ids.next(),
            market.marketId,
            ids.next(),
            ids.next(),
            secrets.mint('link').hash,
            T0.toString(),
            at.toString(),
          ],
        ),
      ).rejects.toMatchObject({ code: CHECK });
    },
  );

  it('never redeems or finds a preview after its hour', async () => {
    const { link } = await started();
    const cookie = secrets.mint('cookie');
    const late = T0.add({ hours: 1 });
    expect(
      value(await inUnit(market, () => repo.redeem(market, 'site', link.hash, cookie.hash, late))),
    ).toBeNull();
    const fresh = await started();
    value(
      await inUnit(market, () => repo.redeem(market, 'site', fresh.link.hash, cookie.hash, T0)),
    );
    expect(
      value(await inUnit(market, () => repo.findLive(market, 'site', cookie.hash, late))),
    ).toBeNull();
  });

  it('refuses a lifetime over one hour, a cookie without a redeem, and a short hash (CHECKs)', async () => {
    const insert = (expires: string, cookie: Buffer | null, redeemed: string | null, token = 32) =>
      sql.query(
        `INSERT INTO languages.preview_sessions (id, market_id, tenant_id, language, admin_account_id,
           admin_session_id, token_hash, cookie_hash, created_at, expires_at, redeemed_at)
         VALUES ($1, $2, 'default', 'fa', $3, $4, $5, $6, $7, $8, $9)`,
        [
          ids.next(),
          market.marketId,
          ids.next(),
          ids.next(),
          Buffer.alloc(token, 1 + Math.floor(Math.random() * 200)),
          cookie,
          T0.toString(),
          expires,
          redeemed,
        ],
      );
    await expect(insert(T0.add({ minutes: 61 }).toString(), null, null)).rejects.toMatchObject({
      code: CHECK,
    });
    await expect(
      insert(T0.add({ minutes: 30 }).toString(), Buffer.alloc(32, 9), null),
    ).rejects.toMatchObject({ code: CHECK });
    await expect(insert(T0.add({ minutes: 30 }).toString(), null, null, 16)).rejects.toMatchObject({
      code: CHECK,
    });
  });

  it('cannot delete a preview or change who started it', async () => {
    const { record } = await started();
    await expect(
      sql.query('DELETE FROM languages.preview_sessions WHERE id = $1', [record.id]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query("UPDATE languages.preview_sessions SET language = 'ar' WHERE id = $1", [record.id]),
    ).rejects.toMatchObject({ code: DENIED });
  });
});
