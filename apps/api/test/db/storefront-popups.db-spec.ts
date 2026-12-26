import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { PopupRecord } from '../../src/modules/storefront/application/ports/popup.repository';
import { jsonbBytes, NO_END } from '../../src/modules/storefront/domain/popups';
import { PrismaPopupRepository } from '../../src/modules/storefront/infrastructure/prisma-popup.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The popup store as the application role, in both Market fixtures: popups and insert-only
// versions, the buyer read of approved popups, the window, format, state, priority and content
// CHECKs, the write-once approval stamp, the grants (a version's content is never updated, nothing
// is deleted), and never a read across Markets.

const T0 = Temporal.Instant.from('2026-12-03T00:00:00Z');
const CHECK = '23514';
const WRITE_ONCE = '23001';
const DENIED = '42501';

describe.each(TEST_MARKETS)('storefront popup store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  const by = ids.next<'Account'>();
  const second = ids.next<'Account'>();
  const stamp = (hours: number, who = by) => ({ at: T0.add({ hours }), by: who });
  let db: Persistence;
  let popups: PrismaPopupRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    popups = new PrismaPopupRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const codeOf = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
  const popupRecord = (overrides: Partial<PopupRecord> = {}): PopupRecord => ({
    id: ids.next<'StorefrontPopup'>(),
    format: 'modal',
    internalName: 'Delivery to Logan',
    state: 'draft',
    startsAt: T0,
    endsAt: T0.add({ hours: 48 }),
    priority: 50,
    liveVersionId: null,
    draftVersionId: null,
    submittedVersionId: null,
    submittedBy: null,
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  });
  const content = {
    headline: 'Now delivering to Logan',
    ctaLabel: 'See what delivers',
    ctaPath: '/offers',
  };
  const version = (popupId: Id<'StorefrontPopup'>, versionNo: number) => ({
    id: ids.next<'StorefrontPopupVersion'>(),
    popupId,
    versionNo,
    format: 'modal' as const,
    internalName: 'Delivery to Logan',
    content,
    targeting: {
      audience: 'everyone',
      devices: 'all',
      areas: [],
      pages: [{ scope: 'home', includeSubcategories: false }],
    },
    timing: { trigger: 'delay', delaySeconds: 8, restDays: 7, maxViews: 3 },
    priority: 50,
    startsAt: T0,
    endsAt: T0.add({ hours: 48 }),
    endsWithOffer: false,
    createdAt: T0.add({ hours: versionNo }),
    createdBy: by,
  });
  const insert = (popup: PopupRecord) => value(market, () => popups.insertPopup(market, popup, by));

  it('stores a popup and reads it back, never across Markets', async () => {
    const popup = popupRecord({ priority: 70 });
    await insert(popup);
    expect(await value(market, () => popups.findPopup(market, popup.id))).toMatchObject({
      id: popup.id,
      format: 'modal',
      state: 'draft',
      priority: 70,
      startsAt: T0,
      submittedBy: null,
    });
    expect(await value(other, () => popups.findPopup(other, popup.id))).toBeNull();
    expect(
      (await value(other, () => popups.listPopups(other, 500))).map((p) => p.id),
    ).not.toContain(popup.id);
    expect((await value(market, () => popups.listPopups(market, 500))).map((p) => p.id)).toContain(
      popup.id,
    );
  });

  it('locks a popup row and answers null for a missing one or another Market', async () => {
    const popup = popupRecord();
    await insert(popup);
    expect(await value(market, () => popups.lockPopup(market, popup.id))).toMatchObject({
      id: popup.id,
    });
    expect(await value(other, () => popups.lockPopup(other, popup.id))).toBeNull();
    expect(
      await value(market, () => popups.lockPopup(market, ids.next<'StorefrontPopup'>())),
    ).toBeNull();
  });

  it('keeps versions insert-only, numbered, and stamps the approval once', async () => {
    const popup = popupRecord();
    await insert(popup);
    const first = version(popup.id, 1);
    await value(market, () => popups.insertVersion(market, first));
    await value(market, () => popups.insertVersion(market, version(popup.id, 2)));
    expect(await value(market, () => popups.lastVersionNo(market, popup.id))).toBe(2);
    expect(await value(other, () => popups.lastVersionNo(other, popup.id))).toBe(0);
    expect(
      await codeOf(value(market, () => popups.insertVersion(market, { ...version(popup.id, 2) }))),
    ).toBe('P2002');
    await value(market, () => popups.markApproved(market, first.id, stamp(5, second)));
    // A second stamp changes nothing (the write is for an unstamped version only).
    await value(market, () => popups.markApproved(market, first.id, stamp(9, by)));
    const read = await value(market, () => popups.findVersion(market, popup.id, first.id));
    expect(read).toMatchObject({ approvedBy: second, versionNo: 1, content, priority: 50 });
    expect(read?.approvedAt?.toString()).toBe(T0.add({ hours: 5 }).toString());
    expect(await value(other, () => popups.findVersion(other, popup.id, first.id))).toBeNull();
    const listed = await value(market, () => popups.versions(market, popup.id, 10));
    expect(listed.map((v) => v.versionNo)).toEqual([2, 1]);
    expect(listed[1]?.endsAt.toString()).toBe(first.endsAt.toString());
    const byNumber = await value(market, () => popups.findVersionNo(market, popup.id, 1));
    expect(byNumber?.id).toBe(first.id);
    expect(await value(market, () => popups.findVersionNo(market, popup.id, 3))).toBeNull();
    expect(await value(other, () => popups.findVersionNo(other, popup.id, 1))).toBeNull();
  });

  it('keeps whether a version ends with its offer, and only beside an offer', async () => {
    const popup = popupRecord();
    await insert(popup);
    const offer = { kind: 'promotion', id: '01930000-0000-7000-8000-000000000001' };
    const linked = {
      ...version(popup.id, 1),
      content: { ...content, offer },
      endsWithOffer: true,
    };
    const plain = version(popup.id, 2);
    await value(market, () => popups.insertVersion(market, linked));
    await value(market, () => popups.insertVersion(market, plain));
    const read = await value(market, () => popups.versionsByIds(market, [linked.id, plain.id]));
    expect(new Map(read.map((v) => [v.id, v.endsWithOffer]))).toEqual(
      new Map([
        [linked.id, true],
        [plain.id, false],
      ]),
    );
    for (const bad of [
      content,
      { ...content, offer: null },
      { ...content, offer: 'x' },
      { ...content, offer: { kind: 'first-order' } },
    ]) {
      const version3 = { ...version(popup.id, 3), content: bad, endsWithOffer: true };
      expect(await codeOf(value(market, () => popups.insertVersion(market, version3)))).not.toBe(
        'allowed',
      );
    }
    // Never changed on a stored version: approval writes the popup's own end.
    expect(
      await codeOf(
        sql.query(`UPDATE storefront.popup_versions SET ends_with_offer = true WHERE id = $1`, [
          linked.id,
        ]),
      ),
    ).toBe(DENIED);
  });

  it('points the popup at its own versions only', async () => {
    const popup = popupRecord();
    const stranger = popupRecord();
    await insert(popup);
    await insert(stranger);
    const foreign = version(stranger.id, 1);
    await value(market, () => popups.insertVersion(market, foreign));
    expect(
      await codeOf(
        value(market, () =>
          popups.updatePopup(market, popup.id, { draftVersionId: foreign.id }, stamp(1)),
        ),
      ),
    ).toBe('P2003');
    const own = version(popup.id, 1);
    await value(market, () => popups.insertVersion(market, own));
    await value(market, () =>
      popups.updatePopup(market, popup.id, { draftVersionId: own.id }, stamp(1)),
    );
    expect((await value(market, () => popups.findPopup(market, popup.id)))?.draftVersionId).toBe(
      own.id,
    );
  });

  it('reads the approved popups whose window is not over, of its own Market', async () => {
    const own = popupRecord({ startsAt: T0.add({ hours: 1000 }), endsAt: T0.add({ hours: 1010 }) });
    const ended = popupRecord({
      startsAt: T0.add({ hours: 1000 }),
      endsAt: T0.add({ hours: 1005 }),
    });
    const paused = popupRecord({
      startsAt: T0.add({ hours: 1000 }),
      endsAt: T0.add({ hours: 1010 }),
    });
    const foreign = popupRecord({
      startsAt: T0.add({ hours: 1000 }),
      endsAt: T0.add({ hours: 1010 }),
    });
    for (const [target, popup, state] of [
      [market, own, 'approved'],
      [market, ended, 'approved'],
      [market, paused, 'paused'],
      [other, foreign, 'approved'],
    ] as const) {
      const live = version(popup.id, 1);
      await value(target, () => popups.insertPopup(target, popup, by));
      await value(target, () => popups.insertVersion(target, live));
      await value(target, () =>
        popups.updatePopup(target, popup.id, { state, liveVersionId: live.id }, stamp(1)),
      );
    }
    const served = await value(market, () =>
      popups.servedAfter(market, T0.add({ hours: 1006 }), 200),
    );
    expect(served.map((p) => p.id)).toContain(own.id);
    expect(served.map((p) => p.id)).not.toContain(ended.id);
    expect(served.map((p) => p.id)).not.toContain(paused.id);
    expect(served.map((p) => p.id)).not.toContain(foreign.id);
  });

  it('saves one version of each layout, and a sign-up form without an end', async () => {
    const card = { ...content };
    const picture = {
      layout: 'picture',
      picture: { desktop: { ref: ids.next() }, description: 'Eid offers, fresh every day' },
    };
    const signUp = {
      layout: 'sign-up',
      headline: 'Make your next shop easier',
      benefits: ['Keep your cart on all your devices'],
    };
    const pictures = { desktop: { ref: ids.next() }, phone: null, description: 'Weekly shop' };
    const withArt = {
      ...signUp,
      look: 'designed',
      art: { ...pictures, byLanguage: { fa: pictures } },
    };
    const withOffer = {
      ...withArt,
      offer: { kind: 'first-order' },
      offerFacts: {
        reward: { kind: 'percent', bps: 1000 },
        cap: { amount: '2000', currency: 'AUD' },
        minSpend: null,
      },
    };
    for (const [layout, endsAt] of [
      [card, T0.add({ hours: 48 })],
      [picture, T0.add({ hours: 48 })],
      [signUp, T0.add({ hours: 48 })],
      [signUp, NO_END],
      [withArt, NO_END],
      [withOffer, NO_END],
    ] as const) {
      const popup = popupRecord({ endsAt });
      const row = { ...version(popup.id, 1), content: layout, endsAt };
      await insert(popup);
      await value(market, () => popups.insertVersion(market, row));
      expect(await value(market, () => popups.findVersion(market, popup.id, row.id))).toMatchObject(
        { content: layout, endsAt },
      );
      await value(market, () =>
        popups.updatePopup(
          market,
          popup.id,
          { state: 'approved', liveVersionId: row.id },
          stamp(1, second),
        ),
      );
    }
    // The buyer read has the one without an end long after the others are over.
    const later = await value(market, () =>
      popups.servedAfter(market, T0.add({ hours: 24 * 400 }), 500),
    );
    expect(later.map(({ endsAt }) => endsAt)).toEqual([NO_END, NO_END, NO_END]);
    // Each form read back whole, with its look and pictures.
  });

  it('refuses a version without an end that is no sign-up form', async () => {
    const popup = popupRecord();
    await insert(popup);
    await expect(
      value(market, () =>
        popups.insertVersion(market, { ...version(popup.id, 1), endsAt: NO_END }),
      ),
    ).rejects.toThrow(/popup_versions_window_check/u);
  });

  describe('the database defends itself', () => {
    const insertPopupRow = (overrides: Record<string, unknown> = {}) => {
      const r = {
        format: 'modal',
        state: 'draft',
        priority: 50,
        starts_at: T0.toString(),
        ends_at: T0.add({ hours: 24 }).toString(),
        live_version_id: null,
        market_id: market.marketId,
        ...overrides,
      };
      return codeOf(
        sql.query(
          `INSERT INTO storefront.popups (id, market_id, tenant_id, format, internal_name, state, starts_at, ends_at, priority, live_version_id, created_at, created_by, updated_at, updated_by)
           VALUES ($1, $2, $3, $4, 'N', $5, $6, $7, $8, $9, now(), $10, now(), $10)`,
          [
            ids.next(),
            r.market_id,
            market.tenantId,
            r.format,
            r.state,
            r.starts_at,
            r.ends_at,
            r.priority,
            r.live_version_id,
            by,
          ],
        ),
      );
    };

    it('refuses a bad format, state, priority, window and a live state without a version', async () => {
      expect(await insertPopupRow()).toBe('allowed');
      expect(await insertPopupRow({ format: 'banner' })).toBe(CHECK);
      expect(await insertPopupRow({ state: 'live' })).toBe(CHECK);
      expect(await insertPopupRow({ state: 'approved' })).toBe(CHECK);
      expect(await insertPopupRow({ priority: 0 })).toBe(CHECK);
      expect(await insertPopupRow({ priority: 101 })).toBe(CHECK);
      expect(await insertPopupRow({ ends_at: T0.toString() })).toBe(CHECK);
      expect(await insertPopupRow({ ends_at: T0.add({ hours: 2160 }).toString() })).toBe('allowed');
      expect(await insertPopupRow({ ends_at: T0.add({ hours: 2161 }).toString() })).toBe(CHECK);
      expect(await insertPopupRow({ ends_at: NO_END.toString() })).toBe('allowed');
      expect(await insertPopupRow({ format: 'top-bar', ends_at: NO_END.toString() })).toBe(CHECK);
      expect(await insertPopupRow({ ends_at: '9999-12-30T00:00:00Z' })).toBe(CHECK);
      expect(await insertPopupRow({ market_id: 'au' })).toBe(CHECK);
    });

    it('refuses content without a headline, label or a site path, and a bad version number', async () => {
      const popup = popupRecord();
      await insert(popup);
      const insertVersionRow = (
        patch: Record<string, unknown>,
        versionNo = 1,
        { format = 'modal', endsAt = T0.add({ hours: 24 }) } = {},
      ) =>
        codeOf(
          sql.query(
            `INSERT INTO storefront.popup_versions (id, market_id, tenant_id, popup_id, version_no, format, internal_name, content, targeting, timing, priority, starts_at, ends_at, created_at, created_by)
             VALUES ($1, $2, $3, $4, $5, $10, 'N', $6, '{}', '{}', 50, $7, $8, now(), $9)`,
            [
              ids.next(),
              market.marketId,
              market.tenantId,
              popup.id,
              versionNo,
              JSON.stringify({ ...content, ...patch }),
              T0.toString(),
              endsAt.toString(),
              by,
              format,
            ],
          ),
        );
      expect(await insertVersionRow({})).toBe('allowed');
      expect(await insertVersionRow({ headline: '' }, 2)).toBe(CHECK);
      expect(await insertVersionRow({ headline: 'x'.repeat(61) }, 2)).toBe(CHECK);
      expect(await insertVersionRow({ ctaLabel: 'x'.repeat(25) }, 2)).toBe(CHECK);
      expect(await insertVersionRow({ ctaPath: 'https://evil.example' }, 2)).toBe(CHECK);
      expect(await insertVersionRow({ ctaPath: '//evil.example' }, 2)).toBe(CHECK);
      expect(await insertVersionRow({ body: 'x'.repeat(161) }, 2)).toBe(CHECK);
      // A layout without its own parts, or one nobody knows.
      const signUp = { layout: 'sign-up', ctaLabel: undefined, ctaPath: undefined };
      expect(await insertVersionRow({ layout: 'picture' }, 2)).toBe(CHECK);
      expect(await insertVersionRow({ layout: 'poster' }, 2)).toBe(CHECK);
      expect(await insertVersionRow({ layout: 'sign-up' }, 2)).toBe(CHECK);
      expect(await insertVersionRow({ ...signUp, headline: undefined }, 2)).toBe(CHECK);
      expect(await insertVersionRow({ ...signUp, benefits: 'a' }, 2)).toBe(CHECK);
      expect(await insertVersionRow({ ...signUp, benefits: ['a', 'b', 'c', 'd'] }, 2)).toBe(CHECK);
      for (const benefits of [[], [1], [null], [{}], [['a']], [''], ['x'.repeat(61)], ['a', 1]]) {
        expect(await insertVersionRow({ ...signUp, benefits }, 2)).toBe(CHECK);
      }
      for (const other of ['eyebrow', 'ctaLabel', 'ctaPath', 'image', 'picture']) {
        expect(await insertVersionRow({ ...signUp, [other]: '/new' }, 2)).toBe(CHECK);
      }
      // The size the domain keeps to (`CONTENT_BYTES_MAX`) is the one PostgreSQL counts.
      const bytes = (description: string) => {
        const pictures = { desktop: { ref: 'a' }, phone: null, description };
        const art = { ...pictures, byLanguage: { fa: pictures, ar: pictures } };
        return { ...signUp, headline: 'H', benefits: ['a', 'b'], look: 'designed', art };
      };
      const counted = await sql.query<{ size: number }>(
        `SELECT octet_length($1::jsonb::text) AS size`,
        [JSON.stringify(bytes('توضیح "x"\n😀'))],
      );
      expect(jsonbBytes(JSON.parse(JSON.stringify(bytes('توضیح "x"\n😀'))))).toBe(
        counted.rows[0]!.size,
      );
      expect(await insertVersionRow(bytes('x'.repeat(8192 / 3)), 2)).toBe(CHECK);
      expect(await insertVersionRow({ ...signUp, benefits: ['x'.repeat(60), 'b'] }, 2)).toBe(
        'allowed',
      );
      // Both are popup windows, and only the form may have no end.
      const poster = {
        layout: 'picture',
        picture: { desktop: { ref: 'media/a.jpg' }, description: 'Ten percent off lamb' },
      };
      for (const layout of [signUp, poster]) {
        expect(await insertVersionRow(layout, 3, { format: 'top-bar' })).toBe(CHECK);
      }
      expect(await insertVersionRow(poster, 3, { endsAt: NO_END })).toBe(CHECK);
      expect(await insertVersionRow({}, 3, { endsAt: NO_END })).toBe(CHECK);
      expect(await insertVersionRow(poster, 3)).toBe('allowed');
      expect(await insertVersionRow(signUp, 4, { endsAt: NO_END })).toBe('allowed');
      expect(await insertVersionRow({}, 0)).toBe(CHECK);
      expect(await insertVersionRow({}, 101)).toBe(CHECK);
    });

    it('freezes an approved version and keeps content out of any update', async () => {
      const popup = popupRecord();
      await insert(popup);
      const v = version(popup.id, 1);
      await value(market, () => popups.insertVersion(market, v));
      await value(market, () => popups.markApproved(market, v.id, stamp(1, second)));
      expect(
        await codeOf(
          sql.query(`UPDATE storefront.popup_versions SET approved_by = $2 WHERE id = $1`, [
            v.id,
            by,
          ]),
        ),
      ).toBe(WRITE_ONCE);
      expect(
        await codeOf(
          sql.query(`UPDATE storefront.popup_versions SET priority = 1 WHERE id = $1`, [v.id]),
        ),
      ).toBe(DENIED);
      expect(
        await codeOf(
          sql.query(`UPDATE storefront.popups SET format = 'top-bar' WHERE id = $1`, [popup.id]),
        ),
      ).toBe(DENIED);
      expect(
        await codeOf(sql.query(`DELETE FROM storefront.popups WHERE id = $1`, [popup.id])),
      ).toBe(DENIED);
      expect(
        await codeOf(sql.query(`DELETE FROM storefront.popup_versions WHERE id = $1`, [v.id])),
      ).toBe(DENIED);
    });

    it('wants a submission with its submitter, and both or neither', async () => {
      const popup = popupRecord();
      await insert(popup);
      const v = version(popup.id, 1);
      await value(market, () => popups.insertVersion(market, v));
      await value(market, () =>
        popups.updatePopup(market, popup.id, { draftVersionId: v.id }, stamp(1)),
      );
      expect(
        await codeOf(
          value(market, () =>
            popups.updatePopup(market, popup.id, { submittedVersionId: v.id }, stamp(1)),
          ),
        ),
      ).toBe('P2039');
      await value(market, () =>
        popups.updatePopup(
          market,
          popup.id,
          { submittedVersionId: v.id, submittedBy: second },
          stamp(1),
        ),
      );
      expect((await value(market, () => popups.findPopup(market, popup.id)))?.submittedBy).toBe(
        second,
      );
    });
  });
});
