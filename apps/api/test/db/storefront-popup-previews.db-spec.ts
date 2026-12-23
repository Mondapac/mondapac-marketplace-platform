import { randomBytes } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type {
  PopupPreviewRecord,
  PopupPreviewSource,
} from '../../src/modules/storefront/application/ports/popup-preview.repository';
import { PrismaPopupPreviewRepository } from '../../src/modules/storefront/infrastructure/prisma-popup-preview.repository';
import { PrismaPopupRepository } from '../../src/modules/storefront/infrastructure/prisma-popup.repository';
import {
  POPUP_PREVIEW_TOKEN_PREFIX,
  RandomPagePreviewTokens,
} from '../../src/modules/storefront/infrastructure/random-page-preview-tokens';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The popup preview links as the application role, in both Market fixtures (popup upgrade PR 2.3):
// only the SHA-256 of the token is kept; a link is spent once, also by two concurrent reads, and
// its unsaved content leaves the row then; an expired or other Market's link is never spent; the
// CHECKs refuse a mixed source, a lifetime over 10 minutes, a short hash and a large content; the
// clean-up deletes expired links of its own Market only; nothing else of a link can change.

const T0 = Temporal.Instant.from('2026-12-22T08:00:00Z');
const CHECK = '23514';
const FOREIGN_KEY = '23503';
const DENIED = '42501';
const CONTENT = { headline: 'Not saved yet', ctaLabel: 'Shop now', ctaPath: '/offers' };

describe.each(TEST_MARKETS)('popup preview links in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  const tokens = new RandomPagePreviewTokens(POPUP_PREVIEW_TOKEN_PREFIX);
  const form: PopupPreviewSource = { kind: 'form', format: 'modal', content: CONTENT };
  let db: Persistence;
  let sql: Client;
  let repo: PrismaPopupPreviewRepository;
  let saved: Extract<PopupPreviewSource, { kind: 'version' }>;
  let otherPopup: Id<'StorefrontPopup'>;

  const inUnit = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  async function newPopup(): Promise<Extract<PopupPreviewSource, { kind: 'version' }>> {
    const popups = new PrismaPopupRepository(db.service);
    const by = ids.next<'Account'>();
    const popupId = ids.next<'StorefrontPopup'>();
    const versionId = ids.next<'StorefrontPopupVersion'>();
    const facts = {
      format: 'modal' as const,
      internalName: 'Preview',
      priority: 50,
      startsAt: T0,
      endsAt: T0.add({ hours: 48 }),
      createdAt: T0,
    };
    await inUnit(market, async () => {
      await popups.insertPopup(
        market,
        {
          ...facts,
          id: popupId,
          state: 'draft',
          liveVersionId: null,
          draftVersionId: null,
          submittedVersionId: null,
          submittedBy: null,
          updatedAt: T0,
        },
        by,
      );
      await popups.insertVersion(market, {
        ...facts,
        id: versionId,
        popupId,
        versionNo: 1,
        endsWithOffer: false,
        content: CONTENT,
        targeting: { audience: 'everyone', devices: 'all', areas: [], pages: [{ scope: 'home' }] },
        timing: { trigger: 'delay', delaySeconds: 8, restDays: 7, maxViews: 3 },
        createdBy: by,
      });
    });
    return { kind: 'version', popupId, versionId };
  }

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    repo = new PrismaPopupPreviewRepository(db.service);
    saved = await newPopup();
    otherPopup = (await newPopup()).popupId;
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  async function made(source: PopupPreviewSource, target = market) {
    const minted = tokens.mint();
    const record: PopupPreviewRecord = {
      id: ids.next<'StorefrontPopupPreview'>(),
      source,
      adminAccountId: ids.next<'Account'>(),
      adminSessionId: ids.next<'Session'>(),
      createdAt: T0,
      expiresAt: T0.add({ minutes: 10 }),
    };
    await inUnit(target, () => repo.add(target, record, minted.hash));
    return { minted, record };
  }
  const rowOf = async (id: string) =>
    (
      await sql.query<{ token_hash: Buffer; content: unknown; redeemed_at: Date | null }>(
        'SELECT token_hash, content, redeemed_at FROM storefront.popup_previews WHERE id = $1',
        [id],
      )
    ).rows[0];

  it('spends a link once under two concurrent reads, and clears the unsaved content', async () => {
    const { minted, record } = await made(form);
    const before = await rowOf(record.id);
    expect(Buffer.from(before!.token_hash).equals(Buffer.from(minted.hash))).toBe(true);
    expect(before!.content).toEqual(CONTENT);

    const at = T0.add({ minutes: 1 });
    const answers = await Promise.all([
      inUnit(market, () => repo.redeem(market, minted.hash, at)),
      inUnit(market, () => repo.redeem(market, minted.hash, at)),
    ]);
    const won = answers.filter((answer) => answer !== null);
    expect(won).toHaveLength(1);
    expect(won[0]).toMatchObject({ source: form, adminSessionId: record.adminSessionId });
    expect(await rowOf(record.id)).toMatchObject({ content: null });
    expect(await inUnit(market, () => repo.redeem(market, minted.hash, at))).toBeNull();
  });

  it('keeps which saved version a link shows, and no content', async () => {
    const { minted, record } = await made(saved);
    expect((await rowOf(record.id))!.content).toBeNull();
    expect(await inUnit(market, () => repo.redeem(market, minted.hash, T0))).toMatchObject({
      source: saved,
    });
  });

  it('never spends a link after 10 minutes or from another Market', async () => {
    const { minted } = await made(form);
    const late = T0.add({ minutes: 10 });
    expect(await inUnit(market, () => repo.redeem(market, minted.hash, late))).toBeNull();
    expect(await inUnit(other, () => repo.redeem(other, minted.hash, T0))).toBeNull();
    expect(await inUnit(market, () => repo.redeem(market, minted.hash, T0))).not.toBeNull();
  });

  it('deletes the expired links of its own Market only', async () => {
    const here = await made(form);
    const there = await made(form, other);
    expect(await inUnit(market, () => repo.purgeExpired(market, T0.add({ minutes: 9 })))).toBe(0);
    expect(
      await inUnit(market, () => repo.purgeExpired(market, T0.add({ minutes: 10 }))),
    ).toBeGreaterThan(0);
    expect(await rowOf(here.record.id)).toBeUndefined();
    expect(await rowOf(there.record.id)).toBeDefined();
  });

  const insert = (over: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = {
      id: ids.next(),
      market_id: market.marketId,
      tenant_id: 'default',
      format: 'modal',
      content: JSON.stringify(CONTENT),
      admin_account_id: ids.next(),
      admin_session_id: ids.next(),
      token_hash: randomBytes(32),
      created_at: T0.toString(),
      expires_at: T0.add({ minutes: 10 }).toString(),
      ...over,
    };
    const names = Object.keys(row);
    return sql
      .query(
        `INSERT INTO storefront.popup_previews (${names.join(', ')})
         VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(row),
      )
      .then(
        () => 'allowed',
        (error: { code?: string }) => error.code,
      );
  };

  it('refuses a mixed source, a long life, a short hash, a large content and a foreign version', async () => {
    const version = { popup_id: saved.popupId, version_id: saved.versionId };
    const noForm = { format: null, content: null };
    expect(await insert()).toBe('allowed');
    expect(await insert({ ...version, ...noForm })).toBe('allowed');
    expect(await insert(version)).toBe(CHECK);
    expect(await insert(noForm)).toBe(CHECK);
    expect(await insert({ popup_id: saved.popupId, ...noForm })).toBe(CHECK);
    expect(await insert({ content: null })).toBe(CHECK);
    expect(await insert({ redeemed_at: T0.toString() })).toBe(CHECK);
    expect(await insert({ format: 'banner' })).toBe(CHECK);
    expect(await insert({ content: '[]' })).toBe(CHECK);
    expect(await insert({ content: JSON.stringify({ headline: 'x'.repeat(9000) }) })).toBe(CHECK);
    expect(await insert({ expires_at: T0.add({ minutes: 11 }).toString() })).toBe(CHECK);
    expect(await insert({ token_hash: randomBytes(16) })).toBe(CHECK);
    expect(await insert({ ...version, ...noForm, popup_id: otherPopup })).toBe(FOREIGN_KEY);
  });

  it('cannot change what a link shows, who made it or how long it lasts', async () => {
    const { record } = await made(saved);
    for (const change of [
      `popup_id = '${otherPopup}'`,
      `admin_account_id = '${ids.next()}'`,
      "expires_at = expires_at + INTERVAL '1 minute'",
    ]) {
      await expect(
        sql.query(`UPDATE storefront.popup_previews SET ${change} WHERE id = $1`, [record.id]),
      ).rejects.toMatchObject({ code: DENIED });
    }
  });
});
