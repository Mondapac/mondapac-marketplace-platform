import { money, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingOutbox } from '../../../../test/support/catalog-tag-fakes';
import { MemoryPageTranslations } from '../../../../test/support/memory-page-translations';
import { MemoryPopups } from '../../../../test/support/memory-popup-repository';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { STOREFRONT_POPUP_EDIT, STOREFRONT_POPUP_READ } from '../contracts/permissions';
import { STOREFRONT_AUDIT_ACTIONS } from '../domain/audit';
import { IntlPopupTerms } from '../infrastructure/intl-popup-terms';
import {
  POPUP_PREVIEW_TOKEN_PREFIX,
  RandomPagePreviewTokens,
} from '../infrastructure/random-page-preview-tokens';
import type { PopupPreviewDependencies } from './popup-preview-flow';
import type { PopupOfferFacts, PopupRewardFacts } from './ports/popup-offers';
import type { PopupPreviewRecord, PopupPreviewRepository } from './ports/popup-preview.repository';
import { MemorySlideImageStore } from './slide-images/memory-slide-image-store';
import { CreateStorefrontPopup } from './use-cases/create-popup.use-case';
import { PurgeExpiredStorefrontPopupPreviews } from './use-cases/purge-expired-popup-previews.use-case';
import { RedeemStorefrontPopupPreview } from './use-cases/redeem-popup-preview.use-case';
import { StartStorefrontPopupFormPreview } from './use-cases/start-popup-form-preview.use-case';
import { SyncPopupTexts } from './use-cases/sync-popup-texts.use-case';
import { StartStorefrontPopupVersionPreview } from './use-cases/start-popup-version-preview.use-case';

// The popup preview (popup upgrade PR 2.3) in memory on both Market fixtures: who may make a link
// for a saved version and for the unsaved form, that the form passes a save's checks and saves
// nothing, that a link is spent once, expires after 10 minutes, dies with the admin's session or
// permission and never crosses a Market, and that the popup shows whatever its window, with the
// offer's own text and how that offer stands.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-22T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const READER = id<'Account'>(0x5e);
const EDITOR = id<'Account'>(0xed);
const NOBODY = id<'Account'>(0x0b);
const SESSION = id<'Session'>(0x61);
const CATEGORY = id<'Category'>(0xca).toString();
const PICTURE = '01990000-0000-7000-8000-0000000000aa';
const KEYS = new Map<string, string[]>([
  [READER, [STOREFRONT_POPUP_READ.key]],
  [EDITOR, [STOREFRONT_POPUP_READ.key, STOREFRONT_POPUP_EDIT.key]],
]);
const ACTIONS = new Set<string>(STOREFRONT_AUDIT_ACTIONS.map((a) => a.action));
const INVALID = { ok: false, error: { code: 'storefront.preview-invalid' } };
const DENIED = { ok: false, error: { code: 'access.denied' } };

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown action ${entry.action}`);
    this.entries.push(entry);
    return Promise.resolve();
  }
}

interface Row extends PopupPreviewRecord {
  readonly marketId: string;
  readonly hash: string;
  spent: boolean;
}

/** The links in memory, kept apart per Market like the table. */
class InMemoryPreviews implements PopupPreviewRepository {
  rows: Row[] = [];
  add(market: MarketContext, record: PopupPreviewRecord, tokenHash: Uint8Array) {
    const hash = Buffer.from(tokenHash).toString('hex');
    this.rows.push({ ...record, marketId: market.marketId, hash, spent: false });
    return Promise.resolve();
  }
  redeem(market: MarketContext, tokenHash: Uint8Array, at: Temporal.Instant) {
    const hash = Buffer.from(tokenHash).toString('hex');
    const row = this.rows.find(
      (r) =>
        r.marketId === market.marketId &&
        r.hash === hash &&
        !r.spent &&
        Temporal.Instant.compare(r.expiresAt, at) > 0,
    );
    if (row === undefined) return Promise.resolve(null);
    row.spent = true;
    return Promise.resolve(row);
  }
  purgeExpired(market: MarketContext, at: Temporal.Instant) {
    const before = this.rows.length;
    this.rows = this.rows.filter(
      (r) => r.marketId !== market.marketId || Temporal.Instant.compare(r.expiresAt, at) > 0,
    );
    return Promise.resolve(before - this.rows.length);
  }
}

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('popup preview in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const otherMarket = testMarketContext(otherCode, 'default');
  const currency = markets.get(market.marketId).defaultCurrency;
  const clock = new FixedClock(T0);
  const gate = createUseCaseGate(markets, {
    check: (context: CallContext, declaration: AccessDeclaration) => {
      const actor = context.actor;
      const held = (actor.kind === 'authenticated' ? KEYS.get(actor.accountId) : undefined) ?? [];
      const rule = declaration.rule;
      const allowed = rule.kind !== 'permissions' || rule.allOf.every((key) => held.includes(key));
      return Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  });
  const adminIn = (target: MarketContext, accountId: Id<'Account'>) =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population: 'admin',
        accountId,
        sessionId: SESSION,
        sellerId: null,
      }),
      `pu-${accountId.slice(-4)}-${target.marketId.toLowerCase()}-abcd`,
    );
  const reader = adminIn(market, READER);
  const editor = adminIn(market, EDITOR);
  const site = testCallContext(market, 'anonymous');

  let popups: MemoryPopups;
  let previews: InMemoryPreviews;
  let audit: RecordingAudit;
  let slideImages: MemorySlideImageStore;
  let offer: PopupOfferFacts | 'missing' | 'unavailable' | 'throws';
  let holds: { version: boolean; form: boolean };
  let origin: string | null;
  let deps: PopupPreviewDependencies;
  let translations: MemoryPageTranslations;

  const facts = (over: Partial<PopupRewardFacts> = {}): PopupRewardFacts => ({
    reward: { kind: 'fixed', amount: money(1000n, currency) },
    cap: null,
    minSpend: money(3500n, currency),
    endsAt: null,
    audience: 'first-order',
    returningMinDays: null,
    oncePerCustomer: true,
    limitedAreas: false,
    limitedItems: false,
    timeZone: 'Australia/Brisbane',
    live: true,
    ...over,
  });

  beforeEach(() => {
    clock.set(T0);
    popups = new MemoryPopups();
    translations = new MemoryPageTranslations();
    previews = new InMemoryPreviews();
    audit = new RecordingAudit();
    slideImages = new MemorySlideImageStore();
    offer = facts();
    holds = { version: true, form: true };
    origin = 'https://shop.example';
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      popups,
      previews,
      previewTokens: new RandomPagePreviewTokens(POPUP_PREVIEW_TOKEN_PREFIX),
      previewSite: { originOf: () => origin },
      versionStaff: { stillHolds: () => Promise.resolve(holds.version) },
      formStaff: { stillHolds: () => Promise.resolve(holds.form) },
      offers: {
        describe: () => {
          if (offer === 'throws') return Promise.reject(new Error('down'));
          return Promise.resolve(
            typeof offer === 'string' ? { status: offer } : { status: 'found', offer },
          );
        },
      },
      terms: new IntlPopupTerms(markets),
      blockedWords: { termsFor: () => [] },
      outbox: new RecordingOutbox(),
      pageTranslations: translations,
      slideImages,
      audit,
      ids: new SequenceIdGenerator(clock),
      clock,
    } as unknown as PopupPreviewDependencies;
  });

  const draft = (content: object = {}, over: object = {}) => ({
    internalName: 'First order welcome',
    format: 'modal',
    content: {
      headline: 'Welcome to Mondapac',
      body: 'Fresh groceries from local sellers.',
      ctaLabel: 'Shop now',
      ctaPath: '/offers',
      ...content,
    },
    targeting: { pages: [{ scope: 'home' }] },
    timing: { trigger: 'scroll' },
    // Not started yet: a preview ignores the window.
    startsAt: T0.add({ hours: 240 }).toString(),
    endsAt: T0.add({ hours: 480 }).toString(),
    ...over,
  });
  const form = (context: CallContext, input: object) =>
    new StartStorefrontPopupFormPreview(gate, deps).execute(context, input);
  const version = (context: CallContext, input: object) =>
    new StartStorefrontPopupVersionPreview(gate, deps).execute(context, input);
  const redeem = (token: unknown, context = site) =>
    new RedeemStorefrontPopupPreview(gate, deps).execute(context, { token });
  const tokenOf = (result: Awaited<ReturnType<typeof form>>): string => {
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
    return new URL(result.value.url).searchParams.get('token')!;
  };
  const saved = async () => {
    const result = await new CreateStorefrontPopup(gate, deps).execute(editor, draft());
    if (!result.ok) throw new Error('not saved');
    audit.entries.length = 0;
    return { popupId: result.value.id, versionId: result.value.draft!.id };
  };

  it('shows the unsaved form without making a popup or a version', async () => {
    const started = await form(editor, { draft: draft({ headline: 'Not saved yet' }) });
    expect(started).toMatchObject({ ok: true, value: { offer: 'none' } });
    const token = tokenOf(started);
    expect(token).toMatch(/^mpu1_[A-Za-z0-9_-]{43}$/u);
    if (started.ok) {
      expect(started.value.url).toBe(`https://shop.example/popup-preview?token=${token}`);
      expect(started.value.expiresAt.toString()).toBe(T0.add({ minutes: 10 }).toString());
    }
    expect(popups.popups.size).toBe(0);
    expect(popups.versionRows.size).toBe(0);

    const read = await redeem(token);
    expect(read).toMatchObject({
      ok: true,
      value: {
        offer: 'none',
        popup: {
          headline: 'Not saved yet',
          href: '/offers',
          format: 'modal',
          versionNo: 0,
          trigger: 'delay',
          delaySeconds: 0,
          offerText: null,
          terms: null,
        },
      },
    });
  });

  it('audits the link without its token, address or any text', async () => {
    const token = tokenOf(await form(editor, { draft: draft({ headline: 'Secret plan' }) }));
    expect(audit.entries).toHaveLength(1);
    const entry = audit.entries[0]!;
    expect(entry).toMatchObject({
      action: 'storefront.popup.preview',
      after: { source: 'form', format: 'modal', lifetimeSeconds: 600 },
    });
    const text = JSON.stringify([
      entry,
      previews.rows.map((row) => ({ ...row, source: undefined })),
    ]);
    expect(text).not.toContain(token);
    expect(text).not.toContain('Secret plan');
  });

  it('lets a reader preview a saved version, and never the unsaved form', async () => {
    const ids = await saved();
    const started = await version(reader, ids);
    const read = await redeem(tokenOf(started));
    expect(read).toMatchObject({
      ok: true,
      value: { popup: { headline: 'Welcome to Mondapac', versionNo: 1 } },
    });
    // The link's own id, never the popup's: the site's memory and counts cannot meet it.
    expect(read.ok && read.value.popup.id).not.toBe(ids.popupId);
    expect(await form(reader, { draft: draft() })).toEqual(DENIED);
    expect(await version(adminIn(market, NOBODY), ids)).toEqual(DENIED);
    expect(await form(site, { draft: draft() })).toEqual({
      ok: false,
      error: { code: 'access.unauthenticated' },
    });
  });

  it('checks the form as a save does, pictures included', async () => {
    const bad = await form(editor, {
      draft: draft({ headline: '<b>x</b>', ctaPath: 'https://evil.example' }),
    });
    expect(bad).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    const fields = bad.ok || !('fields' in bad.error) ? [] : bad.error.fields.map((f) => f.path);
    expect(fields).toEqual(expect.arrayContaining(['content.headline', 'content.ctaPath']));
    expect(
      await form(editor, {
        draft: draft({ image: { ref: `library:${PICTURE}`, alt: 'Dates', decorative: false } }),
      }),
    ).toMatchObject({ ok: false, error: { fields: [{ path: 'content.image.ref' }] } });
    expect(previews.rows).toHaveLength(0);
  });

  it('spends a link once', async () => {
    const token = tokenOf(await form(editor, { draft: draft() }));
    expect((await redeem(token)).ok).toBe(true);
    expect(await redeem(token)).toEqual(INVALID);
  });

  it('refuses a malformed, other-kind, expired or other Market token alike', async () => {
    const token = tokenOf(await form(editor, { draft: draft() }));
    for (const bad of [undefined, 7, '', 'mpu1_x', token.replace('mpu1_', 'mpp1_'), `${token}a`]) {
      expect(await redeem(bad)).toEqual(INVALID);
    }
    expect(await redeem(token, testCallContext(otherMarket, 'anonymous'))).toEqual(INVALID);
    clock.set(T0.add({ minutes: 10 }));
    expect(await redeem(token)).toEqual(INVALID);
  });

  it("dies with the admin's session or the permission of its own start", async () => {
    const ids = await saved();
    holds = { version: true, form: false };
    expect(await redeem(tokenOf(await form(editor, { draft: draft() })))).toEqual(INVALID);
    expect((await redeem(tokenOf(await version(editor, ids)))).ok).toBe(true);
    holds = { version: false, form: true };
    const token = tokenOf(await version(editor, ids));
    expect(await redeem(token)).toEqual(INVALID);
    // Spent all the same.
    holds = { version: true, form: true };
    expect(await redeem(token)).toEqual(INVALID);
  });

  it("never finds another Market's popup or a version of another popup", async () => {
    const ids = await saved();
    const other = await saved();
    const NOT_FOUND = { ok: false, error: { code: 'storefront.popup-not-found' } };
    expect(await version(adminIn(otherMarket, READER), ids)).toEqual(NOT_FOUND);
    expect(await version(reader, { ...ids, versionId: other.versionId })).toEqual(NOT_FOUND);
    expect(await version(reader, { popupId: ids.popupId })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'versionId' }] },
    });
  });

  it("shows the offer's own words and says when buyers cannot have it", async () => {
    const withOffer = { draft: draft({ offer: { kind: 'first-order' } }) };
    const shown = async () => {
      const started = await form(editor, withOffer);
      const read = await redeem(tokenOf(started));
      if (!started.ok || !read.ok) throw new Error('refused');
      expect(read.value.offer).toBe(started.value.offer);
      return read.value;
    };
    const live = await shown();
    expect(live.offer).toBe('live');
    expect(live.popup.offerText).toMatch(/1,?0.* off/u);
    expect(live.popup.terms).not.toBeNull();

    offer = facts({ live: false });
    const hidden = await shown();
    expect(hidden.offer).toBe('hidden');
    expect(hidden.popup.offerText).toBe(live.popup.offerText);
    offer = facts({ endsAt: T0 });
    expect((await shown()).offer).toBe('hidden');

    for (const state of ['missing', 'unavailable'] as const) {
      offer = state;
      expect(await shown()).toMatchObject({
        offer: state,
        popup: { offerText: null, terms: null },
      });
    }
    offer = 'throws';
    expect((await shown()).offer).toBe('unavailable');
  });

  it('shows a sign-up form with the discount it was saved with, and says whether it runs', async () => {
    const wanted = draft(
      {},
      {
        content: { layout: 'sign-up', headline: 'Join', offer: { kind: 'first-order' } },
        targeting: { audience: 'guests', pages: [{ scope: 'home' }] },
        timing: { trigger: 'page-number' },
      },
    );
    const first = facts();
    const saved = (standing: object) =>
      (deps = {
        ...deps,
        siteOffers: {
          describeMany: () => Promise.resolve(new Map([['first-order', standing]])),
        },
      } as never);
    saved({ status: 'found', offer: { line: { ...first, kind: 'reward' } } });
    offer = first;
    const shown = async () => {
      const read = await redeem(tokenOf(await form(editor, { draft: wanted })));
      if (!read.ok) throw new Error('refused');
      return read.value;
    };
    const live = await shown();
    expect(live.offer).toBe('live');
    expect(live.popup.offerText).not.toBeNull();
    offer = { ...first, live: false };
    expect(await shown()).toMatchObject({
      offer: 'hidden',
      popup: { offerText: live.popup.offerText },
    });
    saved({ status: 'unavailable' });
    expect(await form(editor, { draft: wanted })).toMatchObject({
      ok: false,
      error: { fields: [{ path: 'content.offer', code: 'unverifiable' }] },
    });
  });

  it('carries the page behind the popup in the address, checked', async () => {
    const at = async (page: unknown) => {
      const result = await form(editor, { draft: draft(), page });
      if (!result.ok) return result.error;
      const query = new URL(result.value.url).searchParams;
      query.delete('token');
      return query.toString();
    };
    expect(await at({ kind: 'home' })).toBe('');
    expect(await at({ kind: 'product' })).toBe('page=product');
    expect(await at({ kind: 'category', id: CATEGORY })).toBe(`page=category&id=${CATEGORY}`);
    for (const bad of [null, 'home', {}, { kind: 'cart' }, { kind: 'home', id: CATEGORY }]) {
      expect(await at(bad)).toMatchObject({ code: 'validation.failed' });
    }
    expect(await at({ kind: 'product', id: '../x' })).toMatchObject({
      fields: [{ path: 'page.id', code: 'format' }],
    });
  });

  it('says so when the Market has no buyer site', async () => {
    origin = null;
    expect(await form(editor, { draft: draft() })).toEqual({
      ok: false,
      error: { code: 'storefront.preview-unavailable' },
    });
  });

  it("the job deletes this Market's expired links only", async () => {
    await form(editor, { draft: draft() });
    await form(adminIn(otherMarket, EDITOR), { draft: draft() });
    clock.set(T0.add({ minutes: 5 }));
    const fresh = tokenOf(await form(editor, { draft: draft() }));
    clock.set(T0.add({ minutes: 10 }));
    const purged = await new PurgeExpiredStorefrontPopupPreviews(gate, deps).execute(
      testCallContext(market, 'system'),
      {},
    );
    expect(purged).toEqual({ ok: true, value: { popupPreviews: 1 } });
    expect(previews.rows).toHaveLength(2);
    expect((await redeem(fresh)).ok).toBe(true);
  });

  describe('in the language of a buyer (popup upgrade 4.3)', () => {
    /** Follows a link as the site does: the token, the language and the popup of its address. */
    const follow = async (started: Awaited<ReturnType<typeof form>>) => {
      const token = tokenOf(started);
      const query = started.ok ? new URL(started.value.url).searchParams : new URLSearchParams();
      const read = await new RedeemStorefrontPopupPreview(gate, deps).execute(site, {
        token,
        ...(query.has('language') ? { language: query.get('language') } : {}),
        ...(query.has('popup') ? { popupId: query.get('popup') } : {}),
      });
      if (!read.ok) throw new Error('refused');
      return read.value.popup;
    };
    const translated = async () => {
      const ids = await saved();
      await new SyncPopupTexts(gate, deps).execute(testCallContext(market, 'system'), {
        popupId: ids.popupId,
      });
      return ids;
    };
    const review = (popupId: string, part: string) =>
      translations.review('fa', `page.p-${popupId}.${part}`, `fa ${part}`);

    it('names the languages, and says how much of the popup is translated', async () => {
      const ids = await translated();
      const asked = async (language?: string) => {
        const started = await version(reader, { ...ids, language });
        if (!started.ok) throw new Error('refused');
        return [started.value.languages, started.value.translation];
      };
      expect(await asked()).toEqual([['fa'], null]);
      expect(await asked('fa')).toEqual([['fa'], 'none']);
      review(ids.popupId, 'headline');
      expect(await asked('fa')).toEqual([['fa'], 'some']);
      review(ids.popupId, 'body');
      review(ids.popupId, 'button');
      expect(await asked('fa')).toEqual([['fa'], 'all']);
      // A language buyers cannot choose is the English, and so is a store that is silent.
      expect(await asked('ar')).toEqual([['fa'], null]);
      translations.down = true;
      expect(await asked('fa')).toEqual([[], null]);
    });

    it('shows a saved version as those buyers would read it, and English without a language', async () => {
      const ids = await translated();
      review(ids.popupId, 'headline');
      const started = await version(reader, { ...ids, language: 'fa' });
      if (!started.ok) throw new Error('refused');
      const query = new URL(started.value.url).searchParams;
      expect([query.get('language'), query.get('popup')]).toEqual(['fa', null]);
      expect(await follow(started)).toMatchObject({
        headline: 'fa headline',
        ctaLabel: 'Shop now',
      });
      expect((await follow(await version(reader, ids))).headline).toBe('Welcome to Mondapac');
    });

    it('shows a word changed in the unsaved form in English: its translation is of the old one', async () => {
      const ids = await translated();
      review(ids.popupId, 'headline');
      review(ids.popupId, 'button');
      const started = await form(editor, {
        draft: draft({ headline: 'Changed' }),
        popupId: ids.popupId,
        language: 'fa',
      });
      expect(started).toMatchObject({ ok: true, value: { translation: 'some' } });
      expect(await follow(started)).toMatchObject({ headline: 'Changed', ctaLabel: 'fa button' });
      // A new popup has no translation at all.
      const fresh = await form(editor, { draft: draft(), language: 'fa' });
      expect(fresh).toMatchObject({ ok: true, value: { translation: 'none' } });
      expect((await follow(fresh)).headline).toBe('Welcome to Mondapac');
    });

    it('shows the description of a picture-only popup in it', async () => {
      const popup = { width: 1200, height: 900 };
      await slideImages.insert(market, { id: PICTURE, hasMobile: false, popup } as never);
      const picture = {
        desktop: { ref: PICTURE },
        phone: null,
        description: 'Summer fruit week',
        linkPath: null,
      };
      const content = { layout: 'picture', picture };
      const made = await new CreateStorefrontPopup(gate, deps).execute(editor, {
        ...draft(),
        content,
      });
      if (!made.ok) throw new Error('not saved');
      const ids = { popupId: made.value.id, versionId: made.value.draft!.id };
      await new SyncPopupTexts(gate, deps).execute(testCallContext(market, 'system'), {
        popupId: ids.popupId,
      });
      review(ids.popupId, 'description');
      const started = await version(reader, { ...ids, language: 'fa' });
      expect(started).toMatchObject({ ok: true, value: { translation: 'all' } });
      expect((await follow(started)).picture?.description).toBe('fa description');
      // Changed in the unsaved form: its translation is of the old one.
      const changed = await form(editor, {
        draft: draft(
          {},
          { content: { layout: 'picture', picture: { ...picture, description: 'New' } } },
        ),
        popupId: ids.popupId,
        language: 'fa',
      });
      expect((await follow(changed)).picture?.description).toBe('New');
    });

    it('shows the pictures of a sign-up form drawn for it, and the text look without', async () => {
      const other = PICTURE.replace(/.$/u, 'f');
      for (const each of [PICTURE, other]) {
        await slideImages.insert(market, { id: each, hasMobile: true } as never);
      }
      const pictures = { desktop: { ref: PICTURE }, phone: null, description: 'Weekly shop' };
      const fa = { ...pictures, desktop: { ref: other } };
      const signUp = (byLanguage: object) =>
        draft(
          {},
          {
            content: {
              layout: 'sign-up',
              headline: 'Join',
              look: 'designed',
              art: { ...pictures, byLanguage },
            },
            targeting: { audience: 'guests', pages: [{ scope: 'home' }] },
            timing: { trigger: 'page-number' },
          },
        );
      const shown = async (byLanguage: object, language?: string) =>
        (
          await follow(
            await form(editor, {
              draft: signUp(byLanguage),
              ...(language === undefined ? {} : { language }),
            }),
          )
        ).signUp;
      expect(await shown({ fa })).toMatchObject({ art: { desktop: { key: PICTURE } } });
      expect(await shown({ fa }, 'fa')).toMatchObject({ art: { desktop: { key: other } } });
      expect(await shown({}, 'fa')).toMatchObject({ look: 'text' });
    });

    it('refuses a language or a popup that is not one, and never spends less for it', async () => {
      for (const [over, path] of [
        [{ language: 'fa-IR' }, 'language'],
        [{ popupId: 'x' }, 'popupId'],
      ] as const) {
        expect(await form(editor, { draft: draft(), ...over })).toMatchObject({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path }] },
        });
      }
      const token = tokenOf(await form(editor, { draft: draft() }));
      const read = await new RedeemStorefrontPopupPreview(gate, deps).execute(site, {
        token,
        language: '../x',
        popupId: 7,
      });
      expect(read).toMatchObject({
        ok: true,
        value: { popup: { headline: 'Welcome to Mondapac' } },
      });
    });
  });
});
