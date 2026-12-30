import { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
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
import { MemoryTargets } from '../../../../test/support/memory-slide-targets';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs, marketIntlLocale } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  STOREFRONT_POPUP_APPROVE,
  STOREFRONT_POPUP_EDIT,
  STOREFRONT_POPUP_PAUSE,
  STOREFRONT_POPUP_READ,
} from '../contracts/permissions';
import { STOREFRONT_AUDIT_ACTIONS } from '../domain/audit';
import { popupRef } from './campaign-display';
import { MemoryCampaignDisplay } from './memory-campaign-display';
import type { PopupDetailView } from './popup-flow';
import type { PopupListPage } from './popup-list-flow';
import type { PublishedPopupAnswer } from './public-popup-flow';
import { MemorySlideImageStore } from './slide-images/memory-slide-image-store';
import { IntlPopupTerms } from '../infrastructure/intl-popup-terms';
import type { PopupOfferFacts, PopupRewardFacts } from './ports/popup-offers';
import type { SiteOffer, SiteOfferAnswer } from '../domain/slider-offers';
import { slideOfferKey, type SlideOfferRef } from '../domain/sliders';
import type { SiteOfferList } from './ports/site-offers';
import { parseNewPopup, NO_END, type PopupOfferRef } from '../domain/popups';
import type { PublishedPopupDependencies } from './storefront-dependencies';
import { MemoryPopupSettingsStore } from './popup-settings/memory-popup-settings-store';
import { ApproveStorefrontPopup } from './use-cases/approve-popup.use-case';
import { ArchiveStorefrontPopup } from './use-cases/archive-popup.use-case';
import { CreateStorefrontPopup } from './use-cases/create-popup.use-case';
import { DuplicateStorefrontPopup } from './use-cases/duplicate-popup.use-case';
import { CountStorefrontPopups } from './use-cases/count-popups.use-case';
import { ExportStorefrontPopups } from './use-cases/export-popups.use-case';
import {
  ListStorefrontPopupOffers,
  type PopupOfferChoices,
} from './use-cases/list-popup-offers.use-case';
import { ListStorefrontPopups } from './use-cases/list-popups.use-case';
import { PauseStorefrontPopup } from './use-cases/pause-popup.use-case';
import { RestoreStorefrontPopupVersion } from './use-cases/restore-popup-version.use-case';
import { ResumeStorefrontPopup } from './use-cases/resume-popup.use-case';
import { SubmitStorefrontPopup } from './use-cases/submit-popup.use-case';
import { SyncPopupTexts } from './use-cases/sync-popup-texts.use-case';
import { UpdateStorefrontPopupDraft } from './use-cases/update-popup-draft.use-case';
import { ViewPublishedStorefrontPopup } from './use-cases/view-published-popup.use-case';
import {
  ViewStorefrontPopupCalendar,
  type PopupCalendar,
} from './use-cases/view-popup-calendar.use-case';
import { ViewStorefrontPopup } from './use-cases/view-popup.use-case';
import {
  ViewStorefrontPopupOverlaps,
  type PopupOverlaps,
} from './use-cases/view-popup-overlaps.use-case';
import { InMemoryShowcases } from './testing/in-memory-showcases';

// The popup use cases in memory on both Market fixtures, behind a gate that grants each actor only
// its own keys: a reader sees popups; an editor also creates, changes, archives and submits; a
// pauser stops a live popup; two platform admins approve and resume, never their own draft. Every
// popup belongs to one Market, and one Market never finds another's.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-03T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const READER = id<'Account'>(0x5e);
const EDITOR = id<'Account'>(0xed);
const PAUSER = id<'Account'>(0xfa);
const ADMIN = id<'Account'>(0xad);
const ADMIN2 = id<'Account'>(0xae);
const CATEGORY = id<'Category'>(0xca).toString();
const MEAT = id<'Category'>(0xcb).toString();
const SELLER = id<'Seller'>(0x51).toString();
const ACTIONS = new Set<string>(STOREFRONT_AUDIT_ACTIONS.map((a) => a.action));
const APPROVER_KEYS = [
  STOREFRONT_POPUP_READ.key,
  STOREFRONT_POPUP_EDIT.key,
  STOREFRONT_POPUP_PAUSE.key,
  STOREFRONT_POPUP_APPROVE.key,
];
const KEYS = new Map<string, string[]>([
  [READER, [STOREFRONT_POPUP_READ.key]],
  [EDITOR, [STOREFRONT_POPUP_READ.key, STOREFRONT_POPUP_EDIT.key]],
  [PAUSER, [STOREFRONT_POPUP_READ.key, STOREFRONT_POPUP_PAUSE.key]],
  [ADMIN, APPROVER_KEYS],
  [ADMIN2, APPROVER_KEYS],
]);

/**
 * The offers their owners would answer, by `first-order` or the promotion's or product's id: what a
 * buyer reads (`describe`) and what the panel and the approval read (`describeMany`, `list`).
 */
class MemoryOffers {
  readonly offers = new Map<string, PopupOfferFacts>();
  down = false;
  asked = 0;
  describe(_context: CallContext, ref: PopupOfferRef) {
    this.asked += 1;
    if (this.down) return Promise.resolve({ status: 'unavailable' } as const);
    const found = this.offers.get(idOf(ref));
    return Promise.resolve(
      found === undefined
        ? ({ status: 'missing' } as const)
        : ({ status: 'found', offer: found } as const),
    );
  }
  /** Standing facts that `offers` does not say, by the same key. */
  readonly standings = new Map<string, Partial<SiteOffer>>();
  listed: SiteOfferList = { status: 'found', offers: [], more: false };
  searched: (string | null)[] = [];
  site(key: string): SiteOfferAnswer {
    if (this.down) return { status: 'unavailable' };
    const facts = this.offers.get(key);
    const standing = this.standings.get(key);
    if (facts === undefined && standing === undefined) return { status: 'missing' };
    return {
      status: 'found',
      offer: {
        standing: 'open',
        heldBy: null,
        startsAt: null,
        endsAt: facts?.endsAt ?? null,
        timeZone: 'Australia/Brisbane',
        label: `Offer ${key.slice(-4)}`,
        line:
          facts === undefined || facts.kind === 'price'
            ? null
            : { ...facts, kind: 'reward' as const },
        ...standing,
      },
    };
  }
  describeMany(_context: CallContext, refs: readonly SlideOfferRef[]) {
    return Promise.resolve(new Map(refs.map((ref) => [slideOfferKey(ref), this.site(idOf(ref))])));
  }
  list(_context: CallContext, ask: { readonly text: string | null }) {
    this.searched.push(ask.text);
    return Promise.resolve(this.listed);
  }
}
const idOf = (ref: PopupOfferRef): string =>
  ref.kind === 'first-order' ? ref.kind : ref.kind === 'promotion' ? ref.id : ref.productId;

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown action ${entry.action}`);
    this.entries.push(entry);
    return Promise.resolve();
  }
}

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('storefront popups in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const otherMarket = testMarketContext(otherCode, 'default');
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
  const actorIn = (
    target: MarketContext,
    accountId: Id<'Account'>,
    population: 'admin' | 'seller' = 'admin',
  ) =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population,
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      `po-${accountId.slice(-4)}-${target.marketId.toLowerCase()}-abcd`,
    );
  const reader = actorIn(market, READER);
  const editor = actorIn(market, EDITOR);
  const pauser = actorIn(market, PAUSER);
  const admin = actorIn(market, ADMIN);
  const admin2 = actorIn(market, ADMIN2);
  const otherEditor = actorIn(otherMarket, EDITOR);
  const otherAdmin = actorIn(otherMarket, ADMIN);
  const buyer = testCallContext(market, 'anonymous');
  const otherBuyer = testCallContext(otherMarket, 'anonymous');
  const seller = actorIn(market, EDITOR, 'seller');

  /** A delivery area as the panel saved it before areas were named by code (popup upgrade 4.2). */
  const OLD_AREA = id<'ServiceArea'>(0xa1).toString();
  const NORTH = 'north';
  /** Listed, and not open for delivery. */
  const CLOSED = 'far-coast';
  const AREAS = new ServiceAreaDirectory(
    new Map([
      [
        market.marketId,
        [NORTH, CLOSED].map((areaCode) => ({
          code: areaCode,
          names: { en: areaCode },
          region: null,
          sellerOnboardingEnabled: true,
          deliveryEnabled: areaCode === NORTH,
          intervals: [],
          exact: new Set<string>(),
        })),
      ],
    ]),
  );

  let popups: MemoryPopups;
  let targets: MemoryTargets;
  let offers: MemoryOffers;
  let pageIds: Map<string, { archivedAt: Temporal.Instant | null }>;
  let slideImages: MemorySlideImageStore;
  let audit: RecordingAudit;
  let popupSettings: MemoryPopupSettingsStore;
  let deps: PublishedPopupDependencies;
  let blockedTerms: readonly string[];
  let areasDown: boolean;
  /** The Markets that have sign-up forms turned on. */
  let formsOn: Set<string>;
  let outbox: RecordingOutbox;
  let translations: MemoryPageTranslations;
  /** What the owners of a popup's targets and numbers answer; null: they do not. */
  let tree: { id: string; parentId: string | null; slug: string; name: string }[] | null;
  let products: Map<string, { name: string }> | null;
  let counted: Map<string, { shown: number; used: number }> | null;
  let stores: Map<string, { name: string; slug: string | null }> | null;
  let statsAsked: [readonly string[], string][];
  beforeEach(() => {
    areasDown = false;
    const units = new FakeUnitOfWork();
    formsOn = new Set([code]);
    tree = [
      { id: MEAT, parentId: null, slug: 'meat', name: 'Meat' },
      { id: CATEGORY, parentId: MEAT, slug: 'lamb', name: 'Lamb' },
    ];
    products = new Map();
    stores = new Map([[SELLER, { name: 'Al-Noor', slug: 'al-noor' }]]);
    counted = new Map();
    statsAsked = [];
    blockedTerms = [];
    clock.set(T0);
    popups = new MemoryPopups();
    outbox = new RecordingOutbox();
    translations = new MemoryPageTranslations();
    // English alone, as at launch: nothing to translate, nobody to warn.
    translations.published = [];
    popupSettings = new MemoryPopupSettingsStore();
    audit = new RecordingAudit();
    targets = new MemoryTargets();
    offers = new MemoryOffers();
    pageIds = new Map();
    slideImages = new MemorySlideImageStore();
    for (const m of [market, otherMarket]) targets.add(m.marketId, 'category', CATEGORY);
    deps = {
      unitOfWork: units,
      popups,
      popupSettings,
      showcases: new InMemoryShowcases(),
      sliders: undefined as never,
      siteTargets: {
        categories: () => Promise.resolve(tree),
        products: (_context: CallContext, ids: readonly string[]) =>
          Promise.resolve(
            products === null ? null : new Map([...products].filter(([key]) => ids.includes(key))),
          ),
      } as never,
      menuTargets: {
        sellers: () => Promise.resolve(stores),
      } as never,
      popupStats: {
        countsOf: (_context: CallContext, ids: readonly string[], from, to) => {
          statsAsked.push([ids, `${from.toString()}/${to.toString()}`]);
          return Promise.resolve(counted);
        },
      },
      brands: undefined as never,
      claimTerms: undefined as never,
      stepUp: undefined as never,
      outbox,
      pageTranslations: translations,
      pages: {
        findPage: (m: MarketContext, pageId: string) =>
          Promise.resolve(m.marketId === market.marketId ? (pageIds.get(pageId) ?? null) : null),
        pagesByIds: (_m: MarketContext, wanted: readonly string[]) =>
          Promise.resolve(
            wanted.flatMap((each) => {
              const page = pageIds.get(each);
              return page === undefined ? [] : [{ id: each, title: 'Eid 2027', ...page }];
            }),
          ),
      } as never,
      targets,
      areas: {
        directoryOf: () =>
          areasDown ? Promise.reject(new Error('the store is down')) : Promise.resolve(AREAS),
      },
      offers,
      terms: new IntlPopupTerms(markets),
      blockedWords: { termsFor: () => blockedTerms },
      guestSignUpForms: {
        // The real answer is read in a unit of its own, and units do not nest.
        openIn: ({ market: { marketId } }) => {
          if (units.open > 0) throw new Error('asked inside a unit of work');
          return Promise.resolve(formsOn.has(marketId));
        },
      },
      slides: undefined as never,
      links: {
        categories: () =>
          Promise.resolve([{ id: CATEGORY, parentId: null, slug: 'fresh', name: 'Fresh' }]),
      } as never,
      slideImages,
      imageProcessor: undefined as never,
      objectStore: undefined as never,
      audit,
      ids: new SequenceIdGenerator(clock),
      siteOffers: offers,
      clock,
    };
  });

  type Answer =
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly error: unknown };
  type Runnable = new (
    g: typeof gate,
    d: PublishedPopupDependencies,
  ) => { execute(c: CallContext, i: never): Promise<Answer> };
  const run = (type: Runnable, context: CallContext, input: unknown): Promise<Answer> =>
    new type(gate, deps).execute(context, input as never);
  const value = async <T>(promise: Promise<Answer>): Promise<T> => {
    const result = await promise;
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
    return result.value as T;
  };
  const errorOf = async (promise: Promise<Answer>) => {
    const result = await promise;
    return result.ok ? 'allowed' : result.error;
  };
  const DENIED = { code: 'access.denied' };
  const NOT_FOUND = { code: 'storefront.popup-not-found' };

  const body = (overrides: object = {}) => ({
    internalName: `Delivery area ${code}`,
    format: 'modal',
    content: {
      eyebrow: 'New',
      headline: 'Now delivering to Logan',
      body: 'Local sellers deliver Monday to Saturday.',
      ctaLabel: 'See what delivers',
      ctaPath: '/offers',
    },
    targeting: { pages: [{ scope: 'home' }, { scope: 'category', scopeId: CATEGORY }] },
    timing: { trigger: 'delay', delaySeconds: 5 },
    startsAt: T0.toString(),
    endsAt: T0.add({ hours: 24 * 30 }).toString(),
    ...overrides,
  });
  /** A draft change names the offer (null: none), as the editor always does. */
  const change = (overrides: Record<string, unknown> = {}) => {
    const full = body(overrides);
    return { ...full, content: { offer: null, ...(full.content as object) } };
  };
  const made = (context: CallContext = editor, extra = {}) =>
    value<PopupDetailView>(run(CreateStorefrontPopup, context, body(extra)));
  const submitted = async (context: CallContext = editor, extra = {}) => {
    const popup = await made(context, extra);
    return value<PopupDetailView>(run(SubmitStorefrontPopup, context, { popup: popup.id }));
  };
  const live = async (
    extra = {},
    submitter: CallContext = editor,
    approver: CallContext = admin,
  ) => {
    const popup = await submitted(submitter, extra);
    return value<PopupDetailView>(
      run(ApproveStorefrontPopup, approver, {
        popup: popup.id,
        body: { versionNo: popup.draft!.versionNo },
      }),
    );
  };
  /**
   * A popup made live with `targeting` written onto its live version afterwards: one approved
   * before the lock of popup upgrade 1.4, aimed where the buyer site shows nothing yet.
   */
  const planted = async (targeting: object, extra = {}) => {
    const popup = await live(extra);
    const row = popups.versionRows.get(popup.live!.id)!;
    popups.versionRows.set(row.id, {
      ...row,
      targeting: { audience: 'everyone', devices: 'all', areas: [], ...targeting },
    });
    return popup;
  };
  const ask = (context: CallContext = buyer, query: object = {}) =>
    value<PublishedPopupAnswer>(
      run(ViewPublishedStorefrontPopup, context, { page: 'home', device: 'desktop', ...query }),
    );

  it('keeps where a top bar stands, from the draft to the buyer', async () => {
    const bar = (alignment?: string) => ({
      format: 'top-bar',
      content: { ...body().content, ...(alignment === undefined ? {} : { alignment }) },
    });
    const popup = await live(bar('start'));
    expect(popup.live?.content?.alignment).toBe('start');
    expect((await ask()).popup).toMatchObject({ format: 'top-bar', alignment: 'start' });
    // A change that does not name it is refused; it never slips back to the middle.
    const put = (content: Record<string, unknown>) =>
      run(UpdateStorefrontPopupDraft, editor, { popup: popup.id, body: change(content) });
    expect(await errorOf(put(bar()))).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'content.alignment', code: 'required' }],
    });
    expect((await value<PopupDetailView>(put(bar('center')))).draft?.content?.alignment).toBe(
      'center',
    );
  });

  describe('a sign-up form (guest sign-up PR 1.1)', () => {
    const signUp = (overrides: object = {}) => ({
      internalName: 'Guest sign-up',
      content: {
        layout: 'sign-up',
        headline: 'Make your next shop easier',
        benefits: ['One'],
        look: 'text',
        art: null,
      },
      targeting: { audience: 'guests', holdoutPercent: 40, pages: [{ scope: 'home' }] },
      timing: { trigger: 'page-number', pageNumber: 3, delaySeconds: 5, restDays: 14 },
      endsAt: undefined,
      noEnd: true,
      ...overrides,
    });
    const put = (popup: PopupDetailView, input: Record<string, unknown>) =>
      run(UpdateStorefrontPopupDraft, editor, { popup: popup.id, body: change(input) });
    const approvedForm = async (extra: object = {}) => {
      const popup = await submitted(editor, signUp(extra));
      return value<PopupDetailView>(
        run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 1 } }),
      );
    };

    it('is saved without an end, copied without one and restored the same', async () => {
      const popup = await made(editor, signUp());
      expect(popup.endsAt).toEqual(NO_END);
      expect(popup.draft).toMatchObject({
        content: { layout: 'sign-up', benefits: ['One'] },
        targeting: { audience: 'guests', holdoutPercent: 40 },
        timing: { trigger: 'page-number', pageNumber: 3, delaySeconds: 5, restDays: 14 },
      });
      const copy = await value<PopupDetailView>(
        run(DuplicateStorefrontPopup, editor, { popup: popup.id }),
      );
      expect(copy.endsAt).toEqual(NO_END);
      expect(copy.draft?.content?.benefits).toEqual(['One']);
      const content = { ...signUp().content, benefits: ['Two'] };
      const changed = await value<PopupDetailView>(put(popup, signUp({ content })));
      expect(changed.draft?.content?.benefits).toEqual(['Two']);
      const back = await value<PopupDetailView>(
        run(RestoreStorefrontPopupVersion, editor, { popup: popup.id, body: { versionNo: 1 } }),
      );
      expect(back.draft).toMatchObject({ content: { benefits: ['One'] }, endsAt: NO_END });
    });

    it('is never served, resumed or changed in kind while a part of its row is damaged', async () => {
      const popup = await approvedForm();
      const row = popups.versionRows.get(popup.live!.id)!;
      const targeting = { audience: 'guests', pages: [{ scope: 'home' }] };
      const everyone = { pages: [{ scope: 'home' }] };
      const timing = { trigger: 'page-number', delaySeconds: 5, restDays: 14 };
      const before = popups.popups.get(popup.id)!;
      const damaged = [
        { targeting },
        { targeting: everyone },
        { timing },
        { timing: { trigger: 'delay' } },
        { content: { headline: 'Card', ctaLabel: 'Go', ctaPath: '/offers' } },
        { content: { ...signUp().content, look: 'newer' } },
      ];
      popups.popups.set(popup.id, { ...popups.popups.get(popup.id)!, state: 'paused' });
      for (const part of damaged) {
        popups.versionRows.set(row.id, { ...row, ...part });
        expect(await errorOf(run(ResumeStorefrontPopup, admin, { popup: popup.id }))).toEqual({
          code: 'storefront.popup-version-unreadable',
        });
      }
      // The last one is of a newer release: still a sign-up form, so a card may not replace it.
      expect(await errorOf(put(popup, {}))).toMatchObject({
        fields: [{ path: 'content.layout', code: 'fixed' }],
      });
      popups.popups.set(popup.id, before);
      for (const part of damaged) {
        popups.versionRows.set(row.id, { ...row, ...part });
        expect((await ask()).popups).toEqual([]);
      }
    });

    it('has no end in the calendar where two forms meet', async () => {
      await approvedForm({ priority: 85 });
      await approvedForm({ priority: 65 });
      const query = { from: T0.toString(), to: T0.add({ hours: 7 * 24 }).toString() };
      const calendar = await value<PopupCalendar>(
        run(ViewStorefrontPopupCalendar, reader, { query }),
      );
      expect(calendar.overlaps.map(({ endsAt }) => endsAt)).toEqual([NO_END]);
    });

    it('never turns into another popup, nor another popup into one', async () => {
      const fixed = {
        code: 'validation.failed',
        fields: [{ path: 'content.layout', code: 'fixed' }],
      };
      expect(await errorOf(put(await made(editor, signUp()), {}))).toEqual(fixed);
      expect(await errorOf(put(await made(), signUp()))).toEqual(fixed);
    });

    it('is approved, paused and resumed like any popup, by a second person', async () => {
      const own = await submitted(admin, signUp());
      expect(
        await errorOf(
          run(ApproveStorefrontPopup, admin, { popup: own.id, body: { versionNo: 1 } }),
        ),
      ).toEqual({ code: 'storefront.popup-own-draft' });
      const popup = await approvedForm();
      expect(popup).toMatchObject({ status: 'live', attention: [] });
      await value(run(PauseStorefrontPopup, pauser, { popup: popup.id }));
      expect((await askLater()).popups).toEqual([]);
      await value(run(ResumeStorefrontPopup, admin, { popup: popup.id }));
      expect((await askLater()).popups.map(({ id: each }) => each)).toEqual([popup.id]);
    });

    it.each([
      ['turned off in this Market', () => (formsOn = new Set([otherCode]))],
      ['without a switch at all', () => (deps = { ...deps, guestSignUpForms: undefined })],
    ])('is neither approved, resumed nor shown while the forms are %s', async (_name, turnOff) => {
      const running = await approvedForm();
      const waiting = await submitted(editor, signUp());
      const promo = await live();
      expect(running.signUpForms).toBe(true);
      const off = {
        code: 'storefront.popup-target-not-served',
        fields: [{ path: 'content.layout', code: 'switched-off' }],
      };
      turnOff();
      expect(
        await errorOf(
          run(ApproveStorefrontPopup, admin, { popup: waiting.id, body: { versionNo: 1 } }),
        ),
      ).toEqual(off);
      // One approved before is hidden, says so, and can still be paused; every other popup goes on.
      expect((await askLater()).popups.map(({ id: each }) => each)).toEqual([promo.id]);
      expect(await value(run(ViewStorefrontPopup, reader, { popup: running.id }))).toMatchObject({
        signUpForms: false,
        attention: ['sign-up-off'],
      });
      expect(
        await value(run(ListStorefrontPopups, reader, { query: { kind: 'sign-up' } })),
      ).toMatchObject({ items: [{ attention: ['sign-up-off'] }, { attention: [] }] });
      await value(run(PauseStorefrontPopup, pauser, { popup: running.id }));
      expect(await errorOf(run(ResumeStorefrontPopup, admin, { popup: running.id }))).toEqual(off);
      // Writing and sending one goes on, so it can be ready before the switch.
      await submitted(editor, signUp());
    });

    describe('with pictures (guest sign-up PR 1.4)', () => {
      const [TALL, WIDE, TALL_FA, WHOLE] = [0x71, 0x72, 0x73, 0x74].map((n) => id<'SlideImage'>(n));
      const fa = { desktop: { ref: TALL_FA! }, phone: null, description: 'خرید هفتگی' };
      const art = {
        desktop: { ref: TALL! },
        phone: { ref: WIDE! },
        description: 'The weekly shop',
        byLanguage: { fa },
      };
      const withArt = (extra: object = {}, look = 'designed') =>
        signUp({ content: { ...signUp().content, look, art: { ...art, ...extra } } });
      beforeEach(async () => {
        const size = { width: 1200, height: 900 };
        for (const image of [
          { id: TALL, hasMobile: true },
          { id: WIDE, hasMobile: false },
          { id: TALL_FA, hasMobile: true },
          { id: WHOLE, hasMobile: false, popup: size },
        ]) {
          await slideImages.insert(market, image as never);
        }
        translations.published = ['fa', 'ar'];
      });
      const readIn = async (language?: string) =>
        (await askLater(buyer, language === undefined ? {} : { language })).popups[0]?.signUp;

      it('answers the pictures of the language asked for, and the text look without them', async () => {
        await approvedForm(withArt());
        const main = await readIn();
        expect(main).toMatchObject({
          look: 'designed',
          art: { desktop: { key: TALL }, phone: { key: WIDE }, description: 'The weekly shop' },
        });
        expect(main?.art?.desktop.url).toContain('mobile');
        expect(main?.art?.phone?.url).toContain('desktop');
        const persian = await readIn('fa');
        expect(persian).toMatchObject({ look: 'designed', art: { desktop: { key: TALL_FA } } });
        expect(persian?.art).not.toHaveProperty('phone');
        // Nobody drew one for Arabic, and the words on the English one are not its.
        const arabic = await readIn('ar');
        expect(arabic).toMatchObject({ look: 'text' });
        expect(arabic).not.toHaveProperty('art');
        // A language buyers cannot choose reads the English page, so the English picture.
        translations.published = ['ar'];
        expect(await readIn('fa')).toMatchObject({ art: { desktop: { key: TALL } } });
      });

      it('shows a decorative picture in every language', async () => {
        await approvedForm(withArt({ description: null, byLanguage: {} }, 'picture-text'));
        expect(await readIn('ar')).toMatchObject({
          look: 'picture-text',
          art: { desktop: { key: TALL }, description: null },
        });
      });

      it('falls back to the text look when the picture is gone', async () => {
        await approvedForm(withArt());
        slideImages.images.delete(`${market.marketId}:${WIDE}`);
        const answer = await readIn();
        expect(answer?.look).toBe('designed');
        expect(answer?.art).not.toHaveProperty('phone');
        slideImages.images.delete(`${market.marketId}:${TALL}`);
        expect(await readIn()).toMatchObject({ look: 'text' });
      });

      it.each([
        ['a wide one beside the form', { desktop: { ref: WIDE } }, 'desktop', 'shape'],
        ['a tall one above it', { phone: { ref: TALL } }, 'phone', 'shape'],
        ['a popup picture above it', { phone: { ref: WHOLE } }, 'phone', 'shape'],
        ['a ready-made one', { desktop: { ref: 'fruits' } }, 'desktop', 'shape'],
        ['one of another Market', { desktop: { ref: id(0x99) } }, 'desktop', 'not-found'],
        [
          'a wide one of a language',
          { byLanguage: { fa: { ...fa, desktop: { ref: WIDE } } } },
          'byLanguage.fa.desktop',
          'shape',
        ],
      ])('refuses %s', async (_what, extra, field, problem) => {
        const input = { ...body(withArt(extra)) };
        expect(await errorOf(run(CreateStorefrontPopup, editor, input))).toEqual({
          code: 'validation.failed',
          fields: [{ path: `content.art.${field}.ref`, code: problem }],
        });
      });

      it('names a blocked word of a description in any language, and refuses another offer', async () => {
        blockedTerms = ['weekly'];
        const popup = await made(
          editor,
          withArt({ byLanguage: { fa: { ...fa, description: 'weekly' } } }),
        );
        expect(popup.blockedFields).toEqual([
          'content.art.description',
          'content.art.byLanguage.fa.description',
        ]);
        const offer = { kind: 'promotion', id: id(0x99) };
        const input = body(withArt());
        expect(
          await errorOf(
            run(CreateStorefrontPopup, editor, { ...input, content: { ...input.content, offer } }),
          ),
        ).toMatchObject({ fields: [{ path: 'content.offer', code: 'not-allowed-here' }] });
      });
    });

    describe('with the first-order discount (guest sign-up PR 3.1)', () => {
      const PICTURE = id<'SlideImage'>(0x71);
      const reward = (extra: Partial<PopupRewardFacts> = {}): PopupOfferFacts => ({
        reward: { kind: 'fixed', amount: money(1000n, 'AUD') },
        cap: null,
        minSpend: money(3500n, 'AUD'),
        endsAt: null,
        audience: 'first-order',
        returningMinDays: null,
        oncePerCustomer: true,
        limitedAreas: false,
        limitedItems: false,
        timeZone: 'Australia/Brisbane',
        live: true,
        ...extra,
      });
      const kept = {
        reward: { kind: 'fixed', amount: { amount: '1000', currency: 'AUD' } },
        cap: null,
        minSpend: { amount: '3500', currency: 'AUD' },
      };
      const art = {
        desktop: { ref: PICTURE },
        phone: null,
        description: '$10 off your first order',
        byLanguage: {},
      };
      const offer = { kind: 'first-order' };
      const text = signUp({ endsWithOffer: false, content: { ...signUp().content, offer } });
      const picture = signUp({
        endsWithOffer: false,
        content: { ...signUp().content, offer, look: 'designed', art },
      });
      const holdBy = (heldBy: SiteOffer['heldBy']) => {
        offers.offers.set('first-order', reward({ live: false }));
        offers.standings.set('first-order', { standing: 'held', heldBy });
      };
      const approve = (popup: PopupDetailView) =>
        run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 1 } });
      const refusal = (code: string) => ({
        code: 'storefront.popup-target-invalid',
        fields: [{ path: 'content.offer', code }],
      });
      const seen = async (popupId: string, query: object = {}) => {
        const answer = await askLater(buyer, query);
        const found = answer.popups.find((each) => each.id === popupId);
        return {
          offerText: found?.offerText,
          terms: found?.terms,
          look: found?.signUp?.look,
          hasArt: found?.signUp?.art !== undefined,
        };
      };
      const PLAIN = { offerText: null, terms: null, look: 'text', hasArt: false };
      const TERMS = expect.stringMatching(/^First order only/u) as unknown;
      beforeEach(async () => {
        offers.offers.set('first-order', reward());
        await slideImages.insert(market, { id: PICTURE, hasMobile: true } as never);
      });

      it('writes the discount into the form at every save, never from the client', async () => {
        const popup = await made(editor, text);
        expect(popup.draft?.content).toMatchObject({ offer, offerFacts: kept });
        offers.offers.set('first-order', reward({ minSpend: null }));
        const again = await value<PopupDetailView>(put(popup, text));
        expect(again.draft?.content?.offerFacts).toEqual({ ...kept, minSpend: null });
        const plain = await value<PopupDetailView>(put(popup, signUp()));
        expect(plain.draft?.content).toMatchObject({ offer: null, offerFacts: null });
        const sent = { ...signUp().content, offer, offerFacts: kept };
        expect(await errorOf(put(popup, signUp({ endsWithOffer: false, content: sent })))).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'content.offerFacts', code: 'unknown-field' }],
        });
      });

      it('is not saved with a discount that cannot be read, or that has another condition', async () => {
        const create = () => errorOf(run(CreateStorefrontPopup, editor, body(text)));
        const refused = (code: string) => ({
          code: 'validation.failed',
          fields: [{ path: 'content.offer', code }],
        });
        offers.offers.set('first-order', reward({ limitedAreas: true }));
        expect(await create()).toEqual(refused('not-found'));
        offers.offers.delete('first-order');
        expect(await create()).toEqual(refused('not-found'));
        offers.down = true;
        expect(await create()).toEqual(refused('unverifiable'));
      });

      it('is not saved with an uncapped percentage, nor where the discount takes it over the size', async () => {
        const create = (input: object) => errorOf(run(CreateStorefrontPopup, editor, body(input)));
        offers.offers.set('first-order', reward({ reward: { kind: 'percent', bps: 1000 } }));
        expect(await create(text)).toMatchObject({
          fields: [{ path: 'content.offer', code: 'no-cap' }],
        });
        offers.offers.set('first-order', reward());
        const languages = (length: number) => ({
          ...picture,
          content: {
            ...picture.content,
            art: {
              ...art,
              byLanguage: Object.fromEntries(
                [...'abcdefgh'].map((each) => [
                  `x${each}`,
                  { desktop: { ref: PICTURE }, phone: null, description: '😀'.repeat(length) },
                ]),
              ),
            },
          },
        });
        // The longest that fits without what the server adds.
        let length = 250;
        while (length > 0 && !parseNewPopup(body(languages(length))).ok) length -= 1;
        expect(length).toBeLessThan(250);
        expect(await create(languages(length))).toMatchObject({
          fields: [{ path: 'content.art', code: 'too-large' }],
        });
      });

      it('keeps the discount of its source in a copy, and says that it was changed', async () => {
        const popup = await made(editor, text);
        expect(popup.signUpOfferChanged).toBe(false);
        offers.offers.set('first-order', reward({ minSpend: null }));
        const copy = await value<PopupDetailView>(
          run(DuplicateStorefrontPopup, editor, { popup: popup.id }),
        );
        expect(copy).toMatchObject({
          signUpOfferChanged: true,
          draft: { content: { offerFacts: kept } },
        });
        await value(run(SubmitStorefrontPopup, editor, { popup: copy.id }));
        expect(await errorOf(approve(copy))).toEqual(refusal('changed'));
        const saved = await value<PopupDetailView>(put(copy, text));
        expect(saved.signUpOfferChanged).toBe(false);
      });

      it('is not approved when this draft was not there yet while its offer was read', async () => {
        const popup = await submitted(editor, text);
        // The reads before the unit find no popup; the unit itself finds the draft it was given.
        const before = jest
          .spyOn(popups, 'findPopup')
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(null);
        expect(await errorOf(approve(popup))).toEqual(refusal('unverifiable'));
        before.mockRestore();
        await value(approve(popup));
      });

      it('shows the discount and its picture while both are the approved ones', async () => {
        const popup = await value<PopupDetailView>(approve(await submitted(editor, picture)));
        expect(popup.attention).toEqual([]);
        expect(await seen(popup.id)).toEqual({
          offerText: '$10 off',
          terms: TERMS,
          look: 'designed',
          hasArt: true,
        });
        translations.published = ['fa'];
        // Nobody drew one for Persian: the discount is still said, in words.
        expect(await seen(popup.id, { language: 'fa' })).toEqual({
          offerText: '$10 off',
          terms: TERMS,
          look: 'text',
          hasArt: false,
        });
        expect((await askLater()).maxAgeSeconds).toBeLessThanOrEqual(30);
      });

      it.each(['tax-ruling', 'first-order-off', 'promotions-off', 'budget-too-small'] as const)(
        'is prepared but not approved while the discount is held by %s, and says why',
        async (heldBy) => {
          holdBy(heldBy);
          const popup = await submitted(editor, picture);
          expect(popup.draft?.content?.offerFacts).toEqual(kept);
          expect(await errorOf(approve(popup))).toEqual(refusal(heldBy));
          expect((await askLater()).popups).toEqual([]);
        },
      );

      it('shows the text look alone while the tax ruling is open, and comes back with it', async () => {
        const popup = await value<PopupDetailView>(approve(await submitted(editor, picture)));
        const attention = async () =>
          (await value<PopupDetailView>(run(ViewStorefrontPopup, reader, { popup: popup.id })))
            .attention;
        holdBy('tax-ruling');
        expect(await seen(popup.id)).toEqual(PLAIN);
        expect(await attention()).toEqual(['sign-up-without-offer']);
        expect((await askLater()).maxAgeSeconds).toBeLessThanOrEqual(30);
        offers.standings.clear();
        offers.offers.set('first-order', reward());
        expect(await seen(popup.id)).toMatchObject({ offerText: '$10 off', look: 'designed' });
        expect(await attention()).toEqual([]);
      });

      it.each([
        ['the amount', { reward: { kind: 'fixed', amount: money(1500n, 'AUD') } }],
        ['the minimum spend', { minSpend: money(4000n, 'AUD') }],
        ['a cap', { cap: money(500n, 'AUD') }],
      ] as const)('takes the discount away when %s is another one', async (_what, extra) => {
        const popup = await value<PopupDetailView>(approve(await submitted(editor, picture)));
        const waiting = await submitted(editor, picture);
        offers.offers.set('first-order', reward(extra));
        expect(await seen(popup.id)).toEqual(PLAIN);
        expect(await errorOf(approve(waiting))).toEqual(refusal('changed'));
        // Saved again it has the new discount, and can be approved.
        await value(put(waiting, picture));
        await value(run(SubmitStorefrontPopup, editor, { popup: waiting.id }));
        await value(
          run(ApproveStorefrontPopup, admin, { popup: waiting.id, body: { versionNo: 2 } }),
        );
      });

      it('is approved while only the budget of the month is used up, and waits for the next', async () => {
        holdBy('budget-used-up');
        const popup = await value<PopupDetailView>(approve(await submitted(editor, text)));
        expect(await seen(popup.id)).toEqual(PLAIN);
        const listed = await value(run(ListStorefrontPopups, reader, { query: {} }));
        expect(listed).toMatchObject({ items: [{ attention: ['sign-up-without-offer'] }] });
      });

      it('still shows the form, uncached, while the discount cannot be read', async () => {
        const popup = await value<PopupDetailView>(approve(await submitted(editor, picture)));
        offers.down = true;
        expect(await seen(popup.id)).toEqual(PLAIN);
        expect((await askLater()).maxAgeSeconds).toBe(0);
      });
    });

    it('is not approved while a part of its draft is damaged', async () => {
      const popup = await submitted(editor, signUp());
      const row = popups.versionRows.get(popup.draft!.id)!;
      const approve = () =>
        errorOf(run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 1 } }));
      for (const [part, path] of [
        [{ targeting: { audience: 'guests', pages: [{ scope: 'home' }] } }, 'targeting'],
        [{ targeting: { pages: [{ scope: 'home' }] } }, 'content.layout'],
        [{ timing: { trigger: 'page-number', delaySeconds: 5, restDays: 14 } }, 'timing'],
        [{ timing: { trigger: 'delay' } }, 'content.layout'],
        [{ content: { ...signUp().content, look: 'newer' } }, 'content'],
      ] as const) {
        popups.versionRows.set(row.id, { ...row, ...part });
        expect(await approve()).toMatchObject({
          code: 'validation.failed',
          fields: [{ path, code: 'invalid' }],
        });
      }
    });

    it('comes to the buyer beside the three promotions, in its place, and never as `popup`', async () => {
      const promos = [];
      for (const priority of [90, 80, 70, 60]) promos.push(await live({ priority }));
      const form = await approvedForm({ priority: 85 });
      await approvedForm({ priority: 65 });
      const answer = await ask();
      expect(answer.popups.map(({ id: each }) => each)).toEqual([
        promos[0]!.id,
        form.id,
        promos[1]!.id,
        promos[2]!.id,
      ]);
      expect(answer.popup?.id).toBe(promos[0]!.id);
      expect(answer.popups[0]).not.toHaveProperty('signUp');
      expect(answer.popups[1]).toMatchObject({
        layout: 'sign-up',
        headline: 'Make your next shop easier',
        ctaLabel: null,
        href: null,
        trigger: 'page-number',
        delaySeconds: 5,
        signUp: { look: 'text', benefits: ['One'], pageNumber: 3, holdoutPercent: 40 },
      });
      // Alone it is in the list, and an older site still reads "no popup".
      for (const { id: each } of promos) {
        await value(run(PauseStorefrontPopup, pauser, { popup: each }));
      }
      clock.set(T0.add({ minutes: 5 }));
      expect(await ask()).toMatchObject({ popups: [{ id: form.id }], popup: null });
      expect((await ask()).nextChangeAt).toBeNull();
    });

    it('is a kind of its own in the list, its counts and its export, and ends on no day', async () => {
      await made(editor, { internalName: 'Window' });
      await made(editor, signUp());
      const names = async (query: object) =>
        (await value<PopupListPage>(run(ListStorefrontPopups, reader, { query }))).items.map(
          ({ internalName }) => internalName,
        );
      expect(await names({ kind: 'sign-up' })).toEqual(['Guest sign-up']);
      expect(await names({ kind: 'modal' })).toEqual(['Window']);
      expect(await names({ endsFrom: T0.toString() })).toEqual(['Window']);
      expect(await names({ sort: 'ends', direction: 'desc' })).toEqual(['Guest sign-up', 'Window']);
      expect(
        await value(run(CountStorefrontPopups, reader, { query: { kind: 'sign-up' } })),
      ).toMatchObject({ all: 1, draft: 1 });
      const file = await new ExportStorefrontPopups(gate, {
        ...deps,
        sheetWriter: undefined as never,
      }).execute(reader, { query: { kind: 'sign-up' } });
      if (!file.ok) throw new Error('no file');
      let out = '';
      for await (const chunk of file.value.chunks) out += String(chunk);
      expect(out).toMatch(/Guest sign-up,Sign-up form,Draft,[^,]+,No end date/u);
    });
  });

  describe('the public read under failure and repetition', () => {
    it('answers no popup, uncached, when the read fails', async () => {
      await live();
      jest.spyOn(popups, 'servedAfter').mockRejectedValueOnce(new Error('down'));
      expect(await ask(buyer)).toMatchObject({
        popup: null,
        maxAgeSeconds: 0,
      });
    });

    it('answers a repeated query from a short cache, and reads again after it', async () => {
      await live();
      const spy = jest.spyOn(popups, 'servedAfter');
      const first = await ask(buyer);
      await ask(buyer);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(first.popup).not.toBeNull();
      clock.set(T0.add({ seconds: 11 }));
      await ask(buyer);
      expect(spy).toHaveBeenCalledTimes(2);
    });
  });

  // The public read keeps an answer for a few seconds, so a read after a change waits it out.
  const askLater = (context: CallContext = buyer, query: object = {}) => {
    clock.set(clock.now().add({ seconds: 11 }));
    return ask(context, query);
  };

  describe('the campaigns a popup belongs to (marketing plan PR 4.2)', () => {
    const at = (hours: number) => T0.add({ hours });
    let campaigns: MemoryCampaignDisplay;
    beforeEach(() => {
      campaigns = new MemoryCampaignDisplay();
      deps = { ...deps, campaignDisplay: campaigns };
    });

    it('shows it only while one of them runs, and says when that changes', async () => {
      const popup = await live();
      campaigns.hold(popupRef(popup.id), { start: at(1), end: at(2) });
      expect(await ask()).toMatchObject({ popups: [], nextChangeAt: at(1) });
      clock.set(at(1));
      const running = await ask();
      expect(running.popup?.id).toBe(popup.id);
      expect(String(running.nextChangeAt)).toBe(String(at(2)));
      clock.set(at(2).subtract({ seconds: 20 }));
      expect((await ask()).maxAgeSeconds).toBe(20);
      clock.set(at(2));
      expect(await ask()).toMatchObject({ popup: null, popups: [] });
    });

    it('gives its place to the next popup, and leaves one without a campaign alone', async () => {
      const first = await live({ priority: 90 });
      const second = await live({ priority: 10 });
      campaigns.hold(popupRef(first.id), { start: at(-5), end: at(-1) });
      expect((await ask()).popups.map(({ id }) => id)).toEqual([second.id]);
    });

    it('never shows one outside its own dates because a campaign runs', async () => {
      const popup = await live({ startsAt: at(3).toString() });
      campaigns.hold(popupRef(popup.id), { start: at(-1), end: at(9) });
      expect(await ask()).toMatchObject({ popups: [], nextChangeAt: at(3) });
    });

    it('answers no popup, uncached, while the campaigns cannot be read', async () => {
      await live();
      campaigns.down = true;
      expect(await ask()).toMatchObject({ popups: [], maxAgeSeconds: 0 });
      campaigns.down = false;
      expect((await ask()).popups).toHaveLength(1);
    });
  });

  describe('the offer a popup advertises', () => {
    const PROMOTION = '01930000-0000-7000-8000-000000000001';
    const facts = (extra: Partial<PopupRewardFacts> = {}): PopupOfferFacts => ({
      reward: { kind: 'fixed', amount: money(1000n, 'AUD') },
      cap: null,
      minSpend: money(3500n, 'AUD'),
      endsAt: T0.add({ hours: 24 * 10 }),
      audience: 'first-order',
      returningMinDays: null,
      oncePerCustomer: true,
      limitedAreas: false,
      limitedItems: false,
      timeZone: 'Australia/Brisbane',
      live: true,
      ...extra,
    });
    const withOffer = (ref: unknown = { kind: 'promotion', id: PROMOTION }) => ({
      content: { ...body().content, offer: ref },
    });
    const approvalOf = async (extra = {}) => {
      const popup = await submitted(editor, extra);
      return run(ApproveStorefrontPopup, admin, {
        popup: (popup as { id: string }).id,
        body: { versionNo: 1 },
      });
    };

    it('writes the terms and the big number from the offer, and ends with it', async () => {
      offers.offers.set(PROMOTION, facts());
      await value(approvalOf(withOffer()));
      const answer = await ask();
      expect(answer.popup).toMatchObject({
        offerText: '$10 off',
        terms: `First order only · Min. spend $35 · Ends ${new Intl.DateTimeFormat(
          marketIntlLocale(markets.get(market.marketId)),
          { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Australia/Brisbane' },
        ).format(new Date(T0.add({ hours: 24 * 10 }).epochMilliseconds - 1))}.`,
      });
      // The offer ends before the popup window does, so the answer says when it changes.
      expect(answer.nextChangeAt?.toString()).toBe(T0.add({ hours: 24 * 10 }).toString());
      expect(answer.maxAgeSeconds).toBeLessThanOrEqual(30);
    });

    it('hides the popup while the offer is not live, ended, gone or cannot be read', async () => {
      offers.offers.set(PROMOTION, facts());
      await value(approvalOf(withOffer()));
      expect((await ask()).popup).not.toBeNull();
      offers.offers.set(PROMOTION, facts({ live: false }));
      expect((await askLater()).popup).toBeNull();
      offers.offers.set(PROMOTION, facts({ endsAt: T0.add({ seconds: 1 }) }));
      expect((await askLater()).popup).toBeNull();
      offers.offers.delete(PROMOTION);
      expect((await askLater()).popup).toBeNull();
      offers.down = true;
      const down = await askLater();
      expect(down).toMatchObject({ popup: null, maxAgeSeconds: 0 });
    });

    it('skips a popup whose offer is not live and serves the next ones in rank order', async () => {
      offers.offers.set(PROMOTION, facts());
      const offered = await value<PopupDetailView>(
        approvalOf({ ...withOffer(), internalName: 'Offer', priority: 90 }),
      );
      const plain = await live({ internalName: 'Plain', priority: 10 });
      const both = await ask();
      expect(both.popups.map((p) => [p.id, p.offerText])).toEqual([
        [offered.id, '$10 off'],
        [plain.id, null],
      ]);
      expect(both.maxAgeSeconds).toBeLessThanOrEqual(30);
      offers.offers.set(PROMOTION, facts({ live: false }));
      const later = await askLater();
      expect(later.popups.map((p) => p.id)).toEqual([plain.id]);
      expect(later.maxAgeSeconds).toBe(60);
      offers.down = true;
      // An unreadable offer hides only its own popup, and the answer is not cached.
      expect(await askLater()).toMatchObject({ popups: [{ id: plain.id }], maxAgeSeconds: 0 });
    });

    it('refuses approval when the offer is missing, ended or cannot be checked', async () => {
      const refusal = (code: string) => ({
        code: 'storefront.popup-target-invalid',
        fields: [{ path: 'content.offer', code }],
      });
      expect(await errorOf(approvalOf(withOffer()))).toEqual(refusal('not-found'));
      offers.offers.set(PROMOTION, facts({ endsAt: T0.subtract({ hours: 1 }) }));
      expect(await errorOf(approvalOf(withOffer()))).toEqual(refusal('ended'));
      offers.down = true;
      expect(await errorOf(approvalOf(withOffer()))).toEqual(refusal('unverifiable'));
    });

    it('keeps the linked offer on a save that names it, and refuses a save that leaves it out', async () => {
      const popup = await made(editor, withOffer());
      const ref = { kind: 'promotion', id: PROMOTION };
      expect(popup.draft?.content).toMatchObject({ offer: ref });
      // An older client that never read the offer cannot unlink it by leaving the key out.
      const withoutKey: Record<string, unknown> = { ...withOffer().content };
      delete withoutKey.offer;
      expect(
        await errorOf(
          run(UpdateStorefrontPopupDraft, editor, {
            popup: popup.id,
            body: body({ content: withoutKey }),
          }),
        ),
      ).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'content.offer', code: 'required' }],
      });
      const kept = await value<PopupDetailView>(
        run(UpdateStorefrontPopupDraft, editor, {
          popup: popup.id,
          body: body({ ...withOffer(), internalName: 'Renamed', endsWithOffer: false }),
        }),
      );
      expect(kept.draft?.content).toMatchObject({ offer: ref });
      // null says "no offer" on purpose.
      const cleared = await value<PopupDetailView>(
        run(UpdateStorefrontPopupDraft, editor, { popup: popup.id, body: change() }),
      );
      expect(cleared.draft?.content?.offer ?? null).toBeNull();
    });

    describe('and ends with (popup upgrade 3.4)', () => {
      const ending = (extra: object = {}) => ({ ...withOffer(), endsWithOffer: true, ...extra });
      const at = (days: number) => T0.add({ hours: 24 * days });
      const view = (id: string) =>
        value<PopupDetailView>(run(ViewStorefrontPopup, reader, { popup: id }));

      it('takes its end from the offer at approval, at most 90 days after the start', async () => {
        offers.offers.set(PROMOTION, facts({ endsAt: at(12) }));
        const popup = await value<PopupDetailView>(approvalOf(ending()));
        expect(popup).toMatchObject({ status: 'live', live: { endsWithOffer: true } });
        expect([popup.endsAt, popup.live!.endsAt].map(String)).toEqual([
          String(at(12)),
          String(at(12)),
        ]);
        expect(audit.entries.at(-1)?.after).toMatchObject({ endsWithOffer: true });
        for (const endsAt of [at(200), null]) {
          offers.offers.set(PROMOTION, facts({ endsAt }));
          expect(String((await value<PopupDetailView>(approvalOf(ending()))).endsAt)).toBe(
            String(at(90)),
          );
        }
      });

      it('reads the end again at approval: an offer extended since the draft is not over', async () => {
        offers.offers.set(PROMOTION, facts({ endsAt: at(5) }));
        const popup = await made(editor, ending({ endsAt: at(5).toString() }));
        clock.set(at(6));
        offers.offers.set(PROMOTION, facts({ endsAt: at(9) }));
        await value(run(SubmitStorefrontPopup, editor, { popup: popup.id }));
        const approved = await value<PopupDetailView>(
          run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 1 } }),
        );
        expect(String(approved.endsAt)).toBe(String(at(9)));
      });

      it('stays on in a copy and in a restored version (popup upgrade 3.5)', async () => {
        offers.offers.set(PROMOTION, facts({ endsAt: at(12) }));
        const popup = await value<PopupDetailView>(approvalOf(ending()));
        const copy = await value<PopupDetailView>(
          run(DuplicateStorefrontPopup, editor, { popup: popup.id }),
        );
        expect(copy.draft?.endsWithOffer).toBe(true);
        await value(run(UpdateStorefrontPopupDraft, editor, { popup: popup.id, body: change() }));
        const restored = await value<PopupDetailView>(
          run(RestoreStorefrontPopupVersion, editor, {
            popup: popup.id,
            body: { versionNo: popup.live!.versionNo },
          }),
        );
        expect(restored.draft).toMatchObject({
          endsWithOffer: true,
          content: { offer: { kind: 'promotion', id: PROMOTION } },
        });
      });

      it('refuses the approval when the offer cannot say its end or ends before the start', async () => {
        offers.offers.set(PROMOTION, facts());
        offers.down = true;
        expect(await errorOf(approvalOf(ending()))).toMatchObject({
          code: 'storefront.popup-target-invalid',
          fields: [{ path: 'content.offer', code: 'unverifiable' }],
        });
        offers.down = false;
        const later = ending({ startsAt: at(15).toString() });
        expect(await errorOf(approvalOf(later))).toMatchObject({
          code: 'validation.failed',
          fields: [{ path: 'endsAt' }],
        });
      });

      it('goes with an offer that ends sooner, and says when it was extended', async () => {
        offers.offers.set(PROMOTION, facts({ endsAt: at(12) }));
        const popup = await value<PopupDetailView>(approvalOf(ending()));
        const attention = async () => {
          const page = await value<PopupListPage>(run(ListStorefrontPopups, reader, {}));
          const detail = await view(popup.id);
          expect(page.items[0]?.attention).toEqual(detail.attention);
          return detail.attention;
        };
        offers.offers.set(PROMOTION, facts({ endsAt: at(3) }));
        expect(await attention()).toEqual([]);
        expect(String((await ask()).nextChangeAt)).toBe(String(at(3)));
        offers.offers.set(PROMOTION, facts({ endsAt: at(20) }));
        expect(await attention()).toEqual(['offer-extended']);
        // Nothing moves by itself: a new draft and its approval do.
        expect(String((await view(popup.id)).endsAt)).toBe(String(at(12)));
        // On hold as well: the reason that hides it first (popup upgrade 3.6).
        offers.standings.set(PROMOTION, { standing: 'held', heldBy: 'paused' });
        expect(await attention()).toEqual(['offer-not-running', 'offer-extended']);
        offers.standings.delete(PROMOTION);
        // An extended offer hides nothing, so it does not explain why nobody saw the popup.
        clock.set(at(9));
        const [row] = (await value<PopupListPage>(run(ListStorefrontPopups, reader, {}))).items;
        expect(row?.attention).toEqual(['not-seen', 'offer-extended']);
        clock.set(T0);
        await value(
          run(UpdateStorefrontPopupDraft, editor, { popup: popup.id, body: body(ending()) }),
        );
        await value(run(SubmitStorefrontPopup, editor, { popup: popup.id }));
        const extended = await value<PopupDetailView>(
          run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 2 } }),
        );
        expect(String(extended.endsAt)).toBe(String(at(20)));
        expect(await attention()).toEqual([]);
        offers.down = true;
        expect(await attention()).toEqual([]);
      });

      it('leaves alone a popup with an end of its own', async () => {
        offers.offers.set(PROMOTION, facts({ endsAt: at(60) }));
        const popup = await value<PopupDetailView>(approvalOf(withOffer()));
        expect(String(popup.endsAt)).toBe(String(at(30)));
        expect((await view(popup.id)).attention).toEqual([]);
      });
    });

    it('takes the first-order discount by kind, and refuses a malformed reference', async () => {
      offers.offers.set('first-order', facts());
      await value(approvalOf(withOffer({ kind: 'first-order' })));
      expect((await ask()).popup?.terms).toContain('First order only');
      for (const bad of [{ kind: 'promotion', id: 'nope' }, { kind: 'cashback' }, 'x']) {
        expect(
          await errorOf(run(CreateStorefrontPopup, editor, body(withOffer(bad)))),
        ).toMatchObject({
          code: 'validation.failed',
        });
      }
    });
  });

  describe('the offers the editor picks from (popup upgrade 2.2)', () => {
    const PROMOTION = '01930000-0000-7000-8000-000000000001';
    const PRODUCT = '01930000-0000-7000-8000-0000000000c1';
    const reward: PopupRewardFacts = {
      reward: { kind: 'percent', bps: 1000 },
      cap: null,
      minSpend: null,
      endsAt: null,
      audience: 'everyone',
      returningMinDays: null,
      oncePerCustomer: false,
      limitedAreas: false,
      limitedItems: false,
      timeZone: 'Australia/Brisbane',
      live: true,
    };
    const linked = (offer: PopupOfferRef) => ({ content: { ...body().content, offer } });
    const choices = (query: object = {}, context: CallContext = editor) =>
      value<PopupOfferChoices>(run(ListStorefrontPopupOffers, context, { query }));

    it('needs the popup edit key and no other, and refuses a query it does not know', async () => {
      expect(await errorOf(run(ListStorefrontPopupOffers, reader, {}))).toEqual(DENIED);
      expect(await errorOf(run(ListStorefrontPopupOffers, buyer, {}))).toEqual({
        code: 'access.unauthenticated',
      });
      expect(await errorOf(run(ListStorefrontPopupOffers, seller, {}))).toEqual(DENIED);
      for (const query of [{ x: '1' }, { offer: 'promotion:nope' }, { q: ['a', 'b'] }]) {
        expect(await errorOf(run(ListStorefrontPopupOffers, editor, { query }))).toMatchObject({
          code: 'validation.failed',
        });
      }
    });

    it('lists the offers with the words buyers read and why one is not shown', async () => {
      offers.offers.set('first-order', { ...reward, audience: 'first-order' });
      offers.standings.set('first-order', { standing: 'held', heldBy: 'tax-ruling' });
      offers.offers.set(PROMOTION, reward);
      const site = offers.site(PROMOTION);
      if (site.status !== 'found') throw new Error('not found');
      offers.listed = {
        status: 'found',
        offers: [{ ref: { kind: 'promotion', id: PROMOTION }, offer: site.offer }],
        more: true,
      };
      const answer = await choices({ q: ' spring ', offer: `promotion:${PROMOTION}` });
      expect(offers.searched).toEqual(['spring']);
      expect(answer).toMatchObject({
        promotions: 'on',
        more: true,
        firstOrder: {
          state: 'held',
          heldBy: 'tax-ruling',
          offerText: '10% off',
          terms: 'First order only.',
        },
        platform: [
          { ref: { kind: 'promotion', id: PROMOTION }, state: 'live', label: 'Offer 0001' },
        ],
        chosen: { status: 'found', state: 'live', offerText: '10% off' },
      });
    });

    it('tells promotions switched off from promotions that did not answer', async () => {
      offers.listed = { status: 'off' };
      expect(await choices()).toMatchObject({ promotions: 'off', platform: [], chosen: null });
      offers.listed = { status: 'unavailable' };
      expect(await choices()).toMatchObject({ promotions: 'unavailable', platform: [] });
      jest.spyOn(offers, 'list').mockRejectedValueOnce(new Error('down'));
      expect(await choices()).toMatchObject({ promotions: 'unavailable' });
    });

    it('describes the linked offer in the detail, for a reader too, and after a command', async () => {
      offers.offers.set(PROMOTION, reward);
      const popup = await made(editor, linked({ kind: 'promotion', id: PROMOTION }));
      const key = `promotion:${PROMOTION}`;
      expect(popup.offers[key]).toMatchObject({ state: 'live', offerText: '10% off' });
      offers.standings.set(PROMOTION, { standing: 'held', heldBy: 'test-mode' });
      const seen = await value<PopupDetailView>(
        run(ViewStorefrontPopup, reader, { popup: popup.id }),
      );
      expect(seen.offers[key]).toMatchObject({ state: 'held', heldBy: 'test-mode' });
      // A silent owner never fails a save that was done.
      offers.down = true;
      const saved = await value<PopupDetailView>(
        run(UpdateStorefrontPopupDraft, editor, {
          popup: popup.id,
          body: body({ ...linked({ kind: 'promotion', id: PROMOTION }), endsWithOffer: false }),
        }),
      );
      expect(saved.draft?.versionNo).toBe(2);
      expect(saved.offers[key]).toMatchObject({ status: 'unavailable', state: 'unknown' });
    });

    it('approves an offer that is held or starts later, and refuses one that is over', async () => {
      const approve = async () => {
        const popup = await submitted(editor, linked({ kind: 'promotion', id: PROMOTION }));
        return errorOf(
          run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 1 } }),
        );
      };
      offers.offers.set(PROMOTION, reward);
      offers.standings.set(PROMOTION, { standing: 'held', heldBy: 'paused' });
      expect(await approve()).toBe('allowed');
      offers.standings.set(PROMOTION, { startsAt: T0.add({ hours: 24 }) });
      expect(await approve()).toBe('allowed');
      // Rejected or its budget spent: over, though its dates are not.
      offers.standings.set(PROMOTION, { standing: 'ended' });
      expect(await approve()).toEqual({
        code: 'storefront.popup-target-invalid',
        fields: [{ path: 'content.offer', code: 'ended' }],
      });
    });

    it('flags a live popup its offer hides, and never one whose offer cannot be read', async () => {
      offers.offers.set(PROMOTION, reward);
      const popup = await live(linked({ kind: 'promotion', id: PROMOTION }));
      await live({ internalName: 'Fine' });
      const flags = async () => {
        const page = await value<PopupListPage>(run(ListStorefrontPopups, reader, {}));
        const counts = await value<Record<string, number>>(run(CountStorefrontPopups, reader, {}));
        const detail = await value<PopupDetailView>(
          run(ViewStorefrontPopup, reader, { popup: popup.id }),
        );
        expect(page.items.find((row) => row.id === popup.id)?.attention).toEqual(detail.attention);
        expect(counts['attention']).toBe(detail.attention.length);
        return detail.attention;
      };
      expect(await flags()).toEqual([]);
      offers.down = true;
      expect(await flags()).toEqual([]);
      offers.down = false;
      for (const standing of ['held', 'waiting'] as const) {
        offers.standings.set(PROMOTION, { standing });
        expect(await flags()).toEqual(['offer-not-running']);
      }
      offers.standings.set(PROMOTION, { startsAt: T0.add({ hours: 1 }) });
      expect(await flags()).toEqual(['offer-not-running']);
      offers.standings.set(PROMOTION, { endsAt: T0 });
      expect(await flags()).toEqual(['offer-ended']);
      offers.standings.clear();
      offers.offers.delete(PROMOTION);
      expect(await flags()).toEqual(['offer-missing']);
      clock.set(T0.add({ hours: 24 * 31 }));
      expect(await flags()).toEqual([]);
    });

    it('takes a product on special, and shows its price with its name while it lasts', async () => {
      const special = { kind: 'product-special', productId: PRODUCT } as const;
      offers.offers.set(PRODUCT, {
        kind: 'price',
        productName: 'Lamb shoulder',
        price: money(1250n, 'AUD'),
        was: money(1500n, 'AUD'),
        from: true,
        taxInclusive: true,
        endsAt: null,
        timeZone: 'Australia/Brisbane',
        live: true,
      });
      // A product buyers do not see is refused like a page that is gone, and never on a guess.
      const refusal = (code: string) => ({
        code: 'storefront.popup-target-invalid',
        fields: [{ path: 'content.offer', code }],
      });
      const approving = async () => {
        const popup = await submitted(editor, linked(special));
        return errorOf(
          run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 1 } }),
        );
      };
      expect(await approving()).toEqual(refusal('not-found'));
      targets.unavailable = true;
      const unverified = (await approving()) as ReturnType<typeof refusal>;
      expect(unverified.fields).toContainEqual({ path: 'content.offer', code: 'unverifiable' });
      targets.unavailable = false;
      targets.add(market.marketId, 'product', PRODUCT);
      await live(linked(special));
      expect((await ask()).popup).toMatchObject({
        offerText: 'From $12.50',
        terms: 'Lamb shoulder · Was $15.',
      });
      offers.offers.delete(PRODUCT);
      expect((await askLater()).popup).toBeNull();
      for (const bad of [{ kind: 'product-special' }, { ...special, id: PRODUCT }]) {
        expect(
          await errorOf(run(CreateStorefrontPopup, editor, body(linked(bad as never)))),
        ).toMatchObject({ code: 'validation.failed' });
      }
    });
  });

  describe('access', () => {
    it('warns of a blocked word in the draft, names the field, and saves all the same', async () => {
      blockedTerms = ['badword'];
      const clean = await made();
      expect(clean.blockedFields).toEqual([]);
      const dirty = await made(editor, {
        content: {
          headline: 'A b.a.d.w.o.r.d headline',
          body: 'Fine text.',
          ctaLabel: 'See badword',
          ctaPath: '/offers',
        },
      });
      expect(dirty.draft?.content?.headline).toBe('A b.a.d.w.o.r.d headline');
      expect(dirty.blockedFields).toEqual(['content.headline', 'content.ctaLabel']);
      // The view carries the same warning, and a list that is switched off warns of nothing.
      const viewed = await value<PopupDetailView>(
        run(ViewStorefrontPopup, reader, { popup: dirty.id }),
      );
      expect(viewed.blockedFields).toEqual(['content.headline', 'content.ctaLabel']);
      blockedTerms = [];
      expect(
        (await value<PopupDetailView>(run(ViewStorefrontPopup, reader, { popup: dirty.id })))
          .blockedFields,
      ).toEqual([]);
    });

    it('lets a reader read and nothing more', async () => {
      const popup = await made();
      expect((await value<PopupListPage>(run(ListStorefrontPopups, reader, {}))).items.length).toBe(
        1,
      );
      expect(
        (await value<PopupDetailView>(run(ViewStorefrontPopup, reader, { popup: popup.id }))).id,
      ).toBe(popup.id);
      expect(await errorOf(run(CreateStorefrontPopup, reader, body()))).toEqual(DENIED);
      expect(
        await errorOf(run(UpdateStorefrontPopupDraft, reader, { popup: popup.id, body: change() })),
      ).toEqual(DENIED);
      expect(await errorOf(run(SubmitStorefrontPopup, reader, { popup: popup.id }))).toEqual(
        DENIED,
      );
      expect(await errorOf(run(ArchiveStorefrontPopup, reader, { popup: popup.id }))).toEqual(
        DENIED,
      );
    });

    it('keeps approving and resuming to the approve key, and pausing to the pause key', async () => {
      const popup = await submitted();
      const approval = { popup: popup.id, body: { versionNo: 1 } };
      expect(await errorOf(run(ApproveStorefrontPopup, editor, approval))).toEqual(DENIED);
      expect(await errorOf(run(ApproveStorefrontPopup, pauser, approval))).toEqual(DENIED);
      await value(run(ApproveStorefrontPopup, admin, approval));
      expect(await errorOf(run(PauseStorefrontPopup, editor, { popup: popup.id }))).toEqual(DENIED);
      await value(run(PauseStorefrontPopup, pauser, { popup: popup.id }));
      expect(await errorOf(run(ResumeStorefrontPopup, pauser, { popup: popup.id }))).toEqual(
        DENIED,
      );
      expect(await errorOf(run(ResumeStorefrontPopup, editor, { popup: popup.id }))).toEqual(
        DENIED,
      );
    });

    it('refuses a seller session and an anonymous caller on the admin use cases', async () => {
      expect(await errorOf(run(CreateStorefrontPopup, seller, body()))).toEqual(DENIED);
      const refused = (await errorOf(run(ListStorefrontPopups, buyer, {}))) as { code: string };
      expect(refused.code).toMatch(/^access\./u);
    });
  });

  describe('drafts and versions', () => {
    it('creates a draft that buyers do not see', async () => {
      const popup = await made();
      expect(popup.status).toBe('draft');
      expect(popup.draft?.versionNo).toBe(1);
      expect(popup.live).toBeNull();
      expect((await ask()).popup).toBeNull();
    });

    it('keeps every save as a new version and withdraws a submission', async () => {
      const first = await submitted();
      expect(first.pending).toBe(true);
      const changed = await value<PopupDetailView>(
        run(UpdateStorefrontPopupDraft, editor, {
          popup: first.id,
          body: change({ internalName: 'Renamed' }),
        }),
      );
      expect(changed.draft?.versionNo).toBe(2);
      expect(changed.internalName).toBe('Renamed');
      expect(changed.pending).toBe(false);
      expect(changed.versions.map((v) => v.versionNo)).toEqual([2, 1]);
    });

    it('does not change the format of a popup', async () => {
      const popup = await made();
      const result = await errorOf(
        run(UpdateStorefrontPopupDraft, editor, {
          popup: popup.id,
          body: change({ format: 'top-bar' }),
        }),
      );
      expect(result).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'format', code: 'enum' }],
      });
    });

    it('refuses a library image that is not in this Market', async () => {
      const missing = id<'SlideImage'>(0x77).toString();
      const result = await errorOf(
        run(
          CreateStorefrontPopup,
          editor,
          body({
            content: {
              headline: 'Hi',
              ctaLabel: 'Go',
              ctaPath: '/',
              image: { ref: missing, alt: 'A van' },
            },
          }),
        ),
      );
      expect(result).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'content.image.ref', code: 'not-found' }],
      });
    });

    describe('the phone picture', () => {
      const words = { headline: 'Hi', ctaLabel: 'Go', ctaPath: '/', offer: null };
      const main = { ref: 'fruits', alt: 'Fruit' };

      it('is checked like the main one and kept with it', async () => {
        const missing = id<'SlideImage'>(0x78).toString();
        expect(
          await errorOf(
            run(
              CreateStorefrontPopup,
              editor,
              body({ content: { ...words, image: { ...main, phone: { ref: missing } } } }),
            ),
          ),
        ).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'content.image.phone.ref', code: 'not-found' }],
        });
        const popup = await made();
        const saved = await value<PopupDetailView>(
          run(UpdateStorefrontPopupDraft, editor, {
            popup: popup.id,
            body: change({ content: { ...words, image: { ...main, phone: { ref: 'apple' } } } }),
          }),
        );
        expect(saved.draft?.content?.image).toEqual({
          ...main,
          decorative: false,
          phone: { ref: 'apple' },
        });
      });

      it('must be named by a change, so a form that never read it cannot take it away', async () => {
        const popup = await made();
        const save = (image: unknown) =>
          run(UpdateStorefrontPopupDraft, editor, {
            popup: popup.id,
            body: change({ content: { ...words, image } }),
          });
        expect(await errorOf(save(main))).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'content.image.phone', code: 'required' }],
        });
        await value(save({ ...main, phone: null }));
        await value(save(null));
      });
    });

    it('stops at 100 versions', async () => {
      const popup = await made();
      for (let n = 2; n <= 100; n += 1) {
        await value(run(UpdateStorefrontPopupDraft, editor, { popup: popup.id, body: change() }));
      }
      expect(
        await errorOf(run(UpdateStorefrontPopupDraft, editor, { popup: popup.id, body: change() })),
      ).toEqual({
        code: 'storefront.popup-version-limit',
      });
    });
  });

  describe('a copy of a popup (popup upgrade 3.5)', () => {
    const ZONE = 'Australia/Brisbane';
    const duplicate = (context: CallContext, popup: unknown) =>
      run(DuplicateStorefrontPopup, context, { popup });
    beforeEach(() => {
      deps = { ...deps, zones: { zoneOf: () => ZONE } };
    });

    it('copies the draft as a new draft that starts at the Market’s next midnight', async () => {
      const source = await live({ priority: 80, timing: { trigger: 'scroll', maxViews: 1 } });
      await value(
        run(UpdateStorefrontPopupDraft, editor, {
          popup: source.id,
          body: change({ internalName: 'Second draft', priority: 81 }),
        }),
      );
      audit.entries.length = 0;
      const copy = await value<PopupDetailView>(duplicate(editor, source.id));
      expect(copy.id).not.toBe(source.id);
      expect(copy).toMatchObject({
        internalName: 'Second draft (copy)',
        format: 'modal',
        status: 'draft',
        live: null,
        pending: false,
      });
      expect(copy.versions.map((v) => v.versionNo)).toEqual([1]);
      expect(copy.draft).toMatchObject({
        priority: 81,
        content: { headline: 'Now delivering to Logan', ctaPath: '/offers' },
        targeting: { pages: [{ scope: 'home' }, { scope: 'category', scopeId: CATEGORY }] },
      });
      // 3 December, 10:00 in Brisbane: from 4 December 00:00 there, for seven days.
      expect(copy.draft?.startsAt.toString()).toBe('2026-12-03T14:00:00Z');
      expect(copy.draft?.endsAt.toString()).toBe('2026-12-10T14:00:00Z');
      expect(audit.entries).toHaveLength(1);
      expect(audit.entries[0]).toMatchObject({
        action: 'storefront.popup.duplicate',
        after: { format: 'modal', sourcePopupId: source.id, sourceVersionNo: 2 },
      });
      // The source is only read, and buyers see no copy.
      const read = await value<PopupDetailView>(
        run(ViewStorefrontPopup, reader, { popup: source.id }),
      );
      expect(read.versions).toHaveLength(2);
      expect((await ask()).popup?.id).toBe(source.id);
    });

    it('copies the live version when there is no draft, and an archived popup too', async () => {
      const source = await live({ internalName: 'x'.repeat(80) });
      const copy = await value<PopupDetailView>(duplicate(editor, source.id));
      expect(copy.internalName).toBe(`${'x'.repeat(73)} (copy)`);
      await value(run(ArchiveStorefrontPopup, editor, { popup: source.id }));
      expect(
        (await value<PopupDetailView>(duplicate(editor, source.id))).draft?.content,
      ).toMatchObject({ headline: 'Now delivering to Logan' });
    });

    it('keeps the phone picture in a copy and in a restored version, while it exists', async () => {
      const phone = { ref: id<'SlideImage'>(0x8b).toString() };
      await slideImages.insert(market, { id: phone.ref, hasMobile: false } as never);
      const image = { ref: 'fruits', alt: 'Fruit', phone };
      const content = { headline: 'Hi', ctaLabel: 'Go', ctaPath: '/', offer: null };
      const source = await value<PopupDetailView>(
        run(CreateStorefrontPopup, editor, body({ content: { ...content, image } })),
      );
      const kept = { ...image, decorative: false };
      const copy = await value<PopupDetailView>(duplicate(editor, source.id));
      expect(copy.draft?.content?.image).toEqual(kept);
      await value(
        run(UpdateStorefrontPopupDraft, editor, { popup: source.id, body: change({ content }) }),
      );
      const restore = () =>
        run(RestoreStorefrontPopupVersion, editor, { popup: source.id, body: { versionNo: 1 } });
      expect((await value<PopupDetailView>(restore())).draft?.content?.image).toEqual(kept);
      slideImages.images.clear();
      const gone = { code: 'storefront.popup-version-unreadable' };
      expect(await errorOf(restore())).toEqual(gone);
      expect(await errorOf(duplicate(editor, source.id))).toEqual(gone);
    });

    it('refuses a version that cannot be read or whose picture is gone', async () => {
      const source = await made();
      const row = popups.versionRows.get(source.draft!.id)!;
      const code409 = { code: 'storefront.popup-version-unreadable' };
      popups.versionRows.set(row.id, { ...row, content: { nonsense: true } });
      expect(await errorOf(duplicate(editor, source.id))).toEqual(code409);
      const image = { ref: id<'SlideImage'>(0x77).toString(), alt: 'A van' };
      popups.versionRows.set(row.id, { ...row, content: { ...(row.content as object), image } });
      expect(await errorOf(duplicate(editor, source.id))).toEqual(code409);
      expect(popups.versionRows.size).toBe(1);
    });

    it('needs the edit key, and never finds a popup of another Market', async () => {
      const source = await made();
      for (const context of [reader, pauser, seller]) {
        expect(await errorOf(duplicate(context, source.id))).toMatchObject(DENIED);
      }
      expect(await errorOf(duplicate(buyer, source.id))).toEqual({
        code: 'access.unauthenticated',
      });
      expect(await errorOf(duplicate(otherEditor, source.id))).toEqual(NOT_FOUND);
      expect(await errorOf(duplicate(editor, 'not-an-id'))).toEqual(NOT_FOUND);
    });
  });

  describe('a restored version (popup upgrade 3.5)', () => {
    const restore = (context: CallContext, popup: unknown, versionNo?: unknown) =>
      run(RestoreStorefrontPopupVersion, context, { popup, body: { versionNo } });

    it('copies an old version into the draft, dates too, and withdraws a submission', async () => {
      const popup = await live({ internalName: 'First', priority: 70 });
      const endsAt = T0.add({ hours: 24 * 60 }).toString();
      await value(
        run(UpdateStorefrontPopupDraft, admin, {
          popup: popup.id,
          body: change({ internalName: 'Second', endsAt }),
        }),
      );
      await value(run(SubmitStorefrontPopup, admin, { popup: popup.id }));
      audit.entries.length = 0;
      const restored = await value<PopupDetailView>(restore(editor, popup.id, 1));
      expect(restored.draft).toMatchObject({ versionNo: 3, internalName: 'First', priority: 70 });
      expect(restored.draft?.endsAt.toString()).toBe(popup.live!.endsAt.toString());
      expect(restored).toMatchObject({ pending: false, submittedBy: null, status: 'live' });
      expect(restored.live?.versionNo).toBe(1);
      expect(restored.versions.map((v) => [v.versionNo, v.approvedAt !== null])).toEqual([
        [3, false],
        [2, false],
        [1, true],
      ]);
      expect(audit.entries).toHaveLength(1);
      expect(audit.entries[0]).toMatchObject({
        action: 'storefront.popup.restore',
        after: { versionNo: 3, fromVersionNo: 1 },
      });
    });

    it('restores a version whose dates have passed, which then cannot be sent', async () => {
      const popup = await made();
      clock.set(T0.add({ hours: 24 * 31 }));
      expect((await value<PopupDetailView>(restore(editor, popup.id, 1))).draft?.versionNo).toBe(2);
      expect(await errorOf(run(SubmitStorefrontPopup, editor, { popup: popup.id }))).toEqual({
        code: 'storefront.popup-ended',
      });
    });

    it('refuses a number that is none, a version it does not have and one it cannot read', async () => {
      const popup = await made();
      const invalid = (code: string) => ({
        code: 'validation.failed',
        fields: [{ path: 'versionNo', code }],
      });
      expect(await errorOf(restore(editor, popup.id))).toEqual(invalid('required'));
      for (const bad of ['1', 0, 1.5, null]) {
        expect(await errorOf(restore(editor, popup.id, bad))).toEqual(invalid('format'));
      }
      expect(await errorOf(restore(editor, popup.id, 2))).toEqual({
        code: 'storefront.popup-version-not-found',
      });
      const row = popups.versionRows.get(popup.draft!.id)!;
      popups.versionRows.set(row.id, { ...row, timing: { trigger: 'never' } });
      expect(await errorOf(restore(editor, popup.id, 1))).toEqual({
        code: 'storefront.popup-version-unreadable',
      });
    });

    it('stops at the version limit, and at an archived popup', async () => {
      const popup = await made();
      for (let n = 2; n <= 100; n += 1) await value(restore(editor, popup.id, 1));
      expect(await errorOf(restore(editor, popup.id, 1))).toEqual({
        code: 'storefront.popup-version-limit',
      });
      await value(run(ArchiveStorefrontPopup, editor, { popup: popup.id }));
      expect(await errorOf(restore(editor, popup.id, 1))).toEqual({
        code: 'storefront.popup-archived',
      });
    });

    it('needs the edit key, and never finds a popup of another Market', async () => {
      const popup = await made();
      for (const context of [reader, pauser, seller]) {
        expect(await errorOf(restore(context, popup.id, 1))).toMatchObject(DENIED);
      }
      expect(await errorOf(restore(buyer, popup.id, 1))).toEqual({
        code: 'access.unauthenticated',
      });
      expect(await errorOf(restore(otherEditor, popup.id, 1))).toEqual(NOT_FOUND);
    });
  });

  describe('who saved, who sent and who may approve (popup upgrade 3.5)', () => {
    const view = (context: CallContext, popup: unknown) =>
      value<PopupDetailView>(run(ViewStorefrontPopup, context, { popup }));

    it('says own draft to who wrote or sent it, exactly as approval refuses them', async () => {
      const popup = await live();
      await value(run(UpdateStorefrontPopupDraft, admin, { popup: popup.id, body: change() }));
      expect((await view(admin, popup.id)).ownDraft).toBe(false); // Nothing waits yet.
      await value(run(SubmitStorefrontPopup, editor, { popup: popup.id }));
      expect((await view(admin, popup.id)).ownDraft).toBe(true);
      expect((await view(editor, popup.id)).ownDraft).toBe(true);
      expect((await view(admin2, popup.id)).ownDraft).toBe(false);
    });

    it('names the admins, and stays readable when identity does not answer', async () => {
      const popup = await submitted();
      const labelsOf = jest.fn<Promise<unknown>, [CallContext, readonly string[]]>(() =>
        Promise.resolve(new Map([[EDITOR, { kind: 'member', displayName: 'Sara K.' }]])),
      );
      deps = { ...deps, actors: { labelsOf } as never };
      const named = await view(reader, popup.id);
      expect(named.submittedBy?.displayName).toBe('Sara K.');
      expect(named.versions[0]?.createdBy.displayName).toBe('Sara K.');
      expect(labelsOf.mock.calls.map((call) => call[1])).toEqual([[EDITOR]]);
      labelsOf.mockRejectedValue(new Error('down'));
      const unnamed = await view(reader, popup.id);
      expect(unnamed.submittedBy).toEqual({ accountId: EDITOR, displayName: null });
      expect(unnamed.versions[0]?.createdBy.displayName).toBeNull();
    });
  });

  describe('approval by a second person', () => {
    it('refuses the admin who saved the draft, and the admin who sent it', async () => {
      const popup = await submitted(admin);
      const approval = { popup: popup.id, body: { versionNo: 1 } };
      expect(await errorOf(run(ApproveStorefrontPopup, admin, approval))).toEqual({
        code: 'storefront.popup-own-draft',
      });
      // A draft saved by the editor but sent by an admin: the sender cannot approve it either.
      const second = await made(editor);
      await value(run(SubmitStorefrontPopup, admin, { popup: second.id }));
      expect(
        await errorOf(
          run(ApproveStorefrontPopup, admin, { popup: second.id, body: { versionNo: 1 } }),
        ),
      ).toEqual({ code: 'storefront.popup-own-draft' });
      await value(run(ApproveStorefrontPopup, admin2, approval));
    });

    it('refuses an admin who saved an earlier version since the last approval', async () => {
      const popup = await live();
      await value(run(UpdateStorefrontPopupDraft, admin, { popup: popup.id, body: change() }));
      await value(run(UpdateStorefrontPopupDraft, admin2, { popup: popup.id, body: change() }));
      await value(run(SubmitStorefrontPopup, admin2, { popup: popup.id }));
      expect(
        await errorOf(
          run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 3 } }),
        ),
      ).toEqual({ code: 'storefront.popup-own-draft' });
    });

    it('needs a submitted draft the admin reviewed', async () => {
      const popup = await made();
      expect(
        await errorOf(
          run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 1 } }),
        ),
      ).toEqual({
        code: 'storefront.popup-not-submitted',
      });
      await value(run(SubmitStorefrontPopup, editor, { popup: popup.id }));
      expect(
        await errorOf(
          run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 2 } }),
        ),
      ).toEqual({
        code: 'storefront.popup-draft-changed',
      });
      expect(
        await errorOf(run(ApproveStorefrontPopup, admin, { popup: popup.id, body: {} })),
      ).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'versionNo', code: 'required' }],
      });
    });

    it('refuses a draft whose page scope is not live in this Market', async () => {
      const gone = id<'Category'>(0xdd).toString();
      const popup = await submitted(editor, {
        targeting: {
          pages: [
            { scope: 'category', scopeId: gone },
            { scope: 'product', scopeId: id<'Product'>(0xde).toString() },
          ],
        },
      });
      expect(
        await errorOf(
          run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 1 } }),
        ),
      ).toEqual({
        code: 'storefront.popup-target-invalid',
        fields: [
          { path: 'targeting.pages[0].scopeId', code: 'not-found' },
          { path: 'targeting.pages[1].scopeId', code: 'not-found' },
        ],
      });
      targets.unavailable = true;
      const second = await submitted(editor, {
        targeting: { pages: [{ scope: 'category', scopeId: CATEGORY }] },
      });
      expect(
        await errorOf(
          run(ApproveStorefrontPopup, admin, { popup: second.id, body: { versionNo: 1 } }),
        ),
      ).toEqual({
        code: 'storefront.popup-target-invalid',
        fields: [{ path: 'targeting.pages[0].scopeId', code: 'unverifiable' }],
      });
    });

    it('approves a popup aimed at delivery areas of this Market, also one not open yet', async () => {
      const approve = (popup: PopupDetailView) =>
        run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 1 } });
      const aimed = (...areas: string[]) =>
        submitted(editor, { targeting: { areas, pages: [{ scope: 'home' }] } });
      const approved = await value<PopupDetailView>(approve(await aimed(NORTH, CLOSED)));
      expect(approved).toMatchObject({ status: 'live', attention: [] });
      expect(approved.live?.targeting?.areas).toEqual([NORTH, CLOSED]);
      const unknown = await aimed(NORTH, 'elsewhere');
      expect(await errorOf(approve(unknown))).toEqual({
        code: 'storefront.popup-target-invalid',
        fields: [{ path: 'targeting.areas[1]', code: 'not-found' }],
      });
      areasDown = true;
      expect(await errorOf(approve(await aimed(NORTH)))).toEqual({
        code: 'storefront.popup-target-invalid',
        fields: [{ path: 'targeting.areas[0]', code: 'unverifiable' }],
      });
      // Without areas the popup does not depend on them.
      expect((await value<PopupDetailView>(approve(await aimed()))).status).toBe('live');
    });

    it('refuses a draft whose area is a UUID from before areas had codes', async () => {
      const popup = await submitted(editor, {
        targeting: { areas: [OLD_AREA], pages: [{ scope: 'home' }] },
      });
      expect(
        await errorOf(
          run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 1 } }),
        ),
      ).toEqual({
        code: 'storefront.popup-target-not-served',
        fields: [{ path: 'targeting.areas[0]', code: 'not-served' }],
      });
      const after = await value<PopupDetailView>(
        run(ViewStorefrontPopup, reader, { popup: popup.id }),
      );
      expect(after.live).toBeNull();
      expect(after.pending).toBe(true);
      expect(audit.entries.map((e) => e.action)).not.toContain('storefront.popup.publish');
    });

    it('approves a popup aimed at a seller store and a landing page, and shows it on those only', async () => {
      const landing = id<'StorefrontPage'>(0x1a).toString();
      const popup = await submitted(editor, {
        targeting: {
          pages: [
            { scope: 'seller', scopeId: SELLER },
            { scope: 'landing', scopeId: landing },
          ],
        },
      });
      const approve = () =>
        run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 1 } });
      expect(await errorOf(approve())).toEqual({
        code: 'storefront.popup-target-invalid',
        fields: [
          { path: 'targeting.pages[0].scopeId', code: 'not-found' },
          { path: 'targeting.pages[1].scopeId', code: 'not-found' },
        ],
      });
      targets.add(market.marketId, 'seller', SELLER);
      pageIds.set(landing, { archivedAt: null });
      const approved = await value<PopupDetailView>(approve());
      expect(approved).toMatchObject({ status: 'live', attention: [] });
      const on = async (query: object) => (await ask(buyer, query)).popup?.id;
      expect(await on({ page: 'seller', id: SELLER })).toBe(popup.id);
      expect(await on({ page: 'landing', id: landing })).toBe(popup.id);
      expect(await on({ page: 'seller', id: landing })).toBeUndefined();
      expect(await on({ page: 'landing', id: SELLER })).toBeUndefined();
      expect(await on({})).toBeUndefined();
    });

    it('refuses to send or approve a popup whose window is over', async () => {
      const popup = await submitted();
      clock.set(T0.add({ hours: 24 * 31 }));
      expect(
        await errorOf(
          run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 1 } }),
        ),
      ).toEqual({
        code: 'storefront.popup-ended',
      });
      expect(await errorOf(run(SubmitStorefrontPopup, editor, { popup: popup.id }))).toEqual({
        code: 'storefront.popup-ended',
      });
    });

    it('makes the draft live, stamps who approved it and audits it', async () => {
      const popup = await live();
      expect(popup.status).toBe('live');
      expect(popup.live?.approvedAt).not.toBeNull();
      expect(popup.draft).toBeNull();
      expect(audit.entries.map((e) => e.action)).toEqual([
        'storefront.popup.create',
        'storefront.popup.submit',
        'storefront.popup.publish',
      ]);
    });

    it('serves the old version until the new draft is approved', async () => {
      const popup = await live();
      const edited = await value<PopupDetailView>(
        run(UpdateStorefrontPopupDraft, editor, {
          popup: popup.id,
          body: change({
            content: { headline: 'Second headline', ctaLabel: 'Go', ctaPath: '/offers' },
          }),
        }),
      );
      expect((await ask()).popup?.headline).toBe('Now delivering to Logan');
      await value(run(SubmitStorefrontPopup, editor, { popup: edited.id }));
      await value(run(ApproveStorefrontPopup, admin, { popup: edited.id, body: { versionNo: 2 } }));
      expect((await askLater()).popup?.headline).toBe('Second headline');
    });
  });

  describe('pause, resume and archive', () => {
    it('stops at once, and resumes only on the approve key', async () => {
      const popup = await live();
      const paused = await value<PopupDetailView>(
        run(PauseStorefrontPopup, pauser, { popup: popup.id }),
      );
      expect(paused.status).toBe('paused');
      expect((await askLater()).popup).toBeNull();
      expect(await errorOf(run(PauseStorefrontPopup, pauser, { popup: popup.id }))).toEqual({
        code: 'storefront.popup-not-live',
      });
      const resumed = await value<PopupDetailView>(
        run(ResumeStorefrontPopup, admin, { popup: popup.id }),
      );
      expect(resumed.status).toBe('live');
      expect((await askLater()).popup?.id).toBe(popup.id);
      expect(await errorOf(run(ResumeStorefrontPopup, admin, { popup: popup.id }))).toEqual({
        code: 'storefront.popup-not-paused',
      });
    });

    it('refuses to resume a popup approved before the lock that aims where the site shows nothing', async () => {
      const popup = await planted({
        areas: [OLD_AREA],
        pages: [{ scope: 'home' }],
      });
      await value(run(PauseStorefrontPopup, pauser, { popup: popup.id }));
      expect(await errorOf(run(ResumeStorefrontPopup, admin, { popup: popup.id }))).toEqual({
        code: 'storefront.popup-target-not-served',
        fields: [{ path: 'targeting.areas[0]', code: 'not-served' }],
      });
      // Pausing it is still allowed, and changes nothing else.
      expect(
        (await value<PopupDetailView>(run(ViewStorefrontPopup, reader, { popup: popup.id })))
          .status,
      ).toBe('paused');
    });

    it('resumes a popup aimed at a seller store, which the site shows now', async () => {
      const popup = await planted({ pages: [{ scope: 'seller', scopeId: SELLER }] });
      await value(run(PauseStorefrontPopup, pauser, { popup: popup.id }));
      const resumed = await value<PopupDetailView>(
        run(ResumeStorefrontPopup, admin, { popup: popup.id }),
      );
      expect(resumed).toMatchObject({ status: 'live', attention: [] });
    });

    it('archives for good', async () => {
      const popup = await live();
      const archived = await value<PopupDetailView>(
        run(ArchiveStorefrontPopup, editor, { popup: popup.id }),
      );
      expect(archived.status).toBe('archived');
      expect((await askLater()).popup).toBeNull();
      expect(
        await errorOf(run(UpdateStorefrontPopupDraft, editor, { popup: popup.id, body: change() })),
      ).toEqual({
        code: 'storefront.popup-archived',
      });
      expect(await errorOf(run(ResumeStorefrontPopup, admin, { popup: popup.id }))).toEqual({
        code: 'storefront.popup-archived',
      });
    });

    it('locks the row before each change', async () => {
      const popup = await made();
      popups.locks.length = 0;
      await value(run(UpdateStorefrontPopupDraft, editor, { popup: popup.id, body: change() }));
      await value(run(SubmitStorefrontPopup, editor, { popup: popup.id }));
      await value(run(ApproveStorefrontPopup, admin, { popup: popup.id, body: { versionNo: 2 } }));
      await value(run(PauseStorefrontPopup, pauser, { popup: popup.id }));
      expect(popups.locks.length).toBe(4);
    });
  });

  describe('the list', () => {
    it('shows the status that follows the clock, and filters by it', async () => {
      await live({ startsAt: T0.add({ hours: 5 }).toString() });
      await made();
      const all = await value<PopupListPage>(run(ListStorefrontPopups, reader, {}));
      expect(all.items.map((p) => p.status).sort()).toEqual(['draft', 'scheduled']);
      expect(
        (
          await value<PopupListPage>(
            run(ListStorefrontPopups, reader, { query: { view: 'scheduled' } }),
          )
        ).items.length,
      ).toBe(1);
      clock.set(T0.add({ hours: 6 }));
      expect(
        (await value<PopupListPage>(run(ListStorefrontPopups, reader, { query: { view: 'live' } })))
          .items.length,
      ).toBe(1);
      expect(
        await errorOf(run(ListStorefrontPopups, reader, { query: { view: 'bogus' } })),
      ).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'view', code: 'value' }],
      });
    });
  });

  describe('popups that need attention', () => {
    it('flags a live popup approved before the lock, in its row, its detail, a view and a count', async () => {
      const flagged = await planted({
        areas: [OLD_AREA],
        pages: [{ scope: 'home' }],
      });
      await live({ internalName: 'Fine' });
      const detail = await value<PopupDetailView>(
        run(ViewStorefrontPopup, reader, { popup: flagged.id }),
      );
      expect(detail.attention).toEqual(['target-not-served']);
      const all = await value<PopupListPage>(run(ListStorefrontPopups, reader, {}));
      expect(all.items.map((p) => [p.internalName === 'Fine', p.attention])).toEqual(
        expect.arrayContaining([
          [true, []],
          [false, ['target-not-served']],
        ]),
      );
      const view = await value<PopupListPage>(
        run(ListStorefrontPopups, reader, { query: { view: 'attention' } }),
      );
      expect(view.items.map((p) => p.id)).toEqual([flagged.id]);
      const counts = await value<Record<string, number>>(
        run(CountStorefrontPopups, reader, { query: {} }),
      );
      expect(counts).toMatchObject({ all: 2, live: 2, attention: 1 });
    });

    it('stops flagging once the window is over or the popup is archived', async () => {
      const flagged = await planted({
        areas: [OLD_AREA],
        pages: [{ scope: 'home' }],
      });
      expect(
        (await value<PopupDetailView>(run(ViewStorefrontPopup, reader, { popup: flagged.id })))
          .attention,
      ).toEqual(['target-not-served']);
      clock.set(T0.add({ hours: 24 * 31 }));
      expect(
        (await value<PopupDetailView>(run(ViewStorefrontPopup, reader, { popup: flagged.id })))
          .attention,
      ).toEqual([]);
      clock.set(T0);
      await value(run(ArchiveStorefrontPopup, editor, { popup: flagged.id }));
      expect(
        (await value<PopupDetailView>(run(ViewStorefrontPopup, reader, { popup: flagged.id })))
          .attention,
      ).toEqual([]);
    });

    it('does not flag a draft aimed at an old area: only approval is refused', async () => {
      const popup = await made(editor, {
        targeting: {
          areas: [OLD_AREA],
          pages: [{ scope: 'home' }],
        },
      });
      expect(
        (await value<PopupDetailView>(run(ViewStorefrontPopup, reader, { popup: popup.id })))
          .attention,
      ).toEqual([]);
    });
  });

  describe('the list as a super list', () => {
    const list = (query: object, context: CallContext = reader) =>
      value<PopupListPage>(run(ListStorefrontPopups, context, { query }));

    it('searches, filters by format, sorts and pages in the list contract', async () => {
      await made(editor, { internalName: 'Beta welcome', priority: 10 });
      await made(editor, { internalName: 'alpha welcome', priority: 90 });
      await made(editor, { internalName: 'Gamma bar', format: 'top-bar', priority: 50 });
      expect((await list({ q: 'WELCOME' })).items.length).toBe(2);
      expect((await list({ kind: 'top-bar' })).items.map((p) => p.internalName)).toEqual([
        'Gamma bar',
      ]);
      expect(
        (await list({ sort: 'name', direction: 'asc' })).items.map((p) => p.internalName),
      ).toEqual(['alpha welcome', 'Beta welcome', 'Gamma bar']);
      expect(
        (await list({ sort: 'priority', direction: 'desc' })).items.map((p) => p.priority),
      ).toEqual([90, 50, 10]);
      const second = await list({ page: 2, pageSize: 2, sort: 'name', direction: 'asc' });
      expect(second).toMatchObject({
        page: 2,
        pageSize: 2,
        total: 3,
        hasNext: false,
        paging: 'pages',
      });
      expect(second.items.map((p) => p.internalName)).toEqual(['Gamma bar']);
      const prevNext = await list({
        pageSize: 2,
        paging: 'prev-next',
        sort: 'name',
        direction: 'asc',
      });
      expect(prevNext).toMatchObject({ total: null, hasNext: true });
      expect(prevNext.items.length).toBe(2);
    });

    it('filters by the end of the window', async () => {
      await made(editor, { internalName: 'Short', endsAt: T0.add({ hours: 48 }).toString() });
      await made(editor, { internalName: 'Long' });
      const found = await list({ endsFrom: T0.add({ hours: 72 }).toString() });
      expect(found.items.map((p) => p.internalName)).toEqual(['Long']);
    });

    it('refuses an unknown key, a repeated key and a bad value, naming the field', async () => {
      expect(await errorOf(run(ListStorefrontPopups, reader, { query: { bogus: '1' } }))).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'bogus', code: 'unknown-field' }],
      });
      expect(
        await errorOf(run(ListStorefrontPopups, reader, { query: { q: ['a', 'b'] } })),
      ).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'q', code: 'type' }],
      });
      expect(await errorOf(run(ListStorefrontPopups, reader, { query: { sort: 'nope' } }))).toEqual(
        {
          code: 'validation.failed',
          fields: [{ path: 'sort', code: 'value' }],
        },
      );
    });

    it('counts each view under the same search and filters', async () => {
      await live({ internalName: 'Live one' });
      await made(editor, { internalName: 'Draft one' });
      await submitted(editor, { internalName: 'Pending one' });
      const counts = await value<Record<string, number>>(run(CountStorefrontPopups, reader, {}));
      expect(counts).toMatchObject({ all: 3, live: 1, draft: 1, pending: 1, paused: 0 });
      const some = await value<Record<string, number>>(
        run(CountStorefrontPopups, reader, { query: { q: 'pending' } }),
      );
      expect(some).toMatchObject({ all: 1, pending: 1, live: 0 });
    });

    it('exports what the list shows, or the chosen ids, and guards a formula name', async () => {
      const a = await made(editor, { internalName: '=HYPERLINK("x")' });
      await made(editor, { internalName: 'Other' });
      const exporter = new ExportStorefrontPopups(gate, {
        ...deps,
        sheetWriter: undefined as never,
      });
      const text = async (query: object): Promise<string> => {
        const answer = await exporter.execute(reader, { query });
        if (!answer.ok) throw new Error(`refused: ${JSON.stringify(answer.error)}`);
        let out = '';
        for await (const chunk of answer.value.chunks) {
          out += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
        }
        return out;
      };
      const all = await text({ columns: 'priority,draft' });
      expect(all.split('\n').filter((line) => line !== '').length).toBe(3);
      expect(all).toContain(
        'Popup ID,Name,Format,Status,Starts (UTC),Ends (UTC),Priority,Has draft',
      );
      expect(all).toContain("'=HYPERLINK");
      expect((await text({ ids: a.id })).includes('Other')).toBe(false);
      const missing = await exporter.execute(reader, {
        query: { ids: '01990000-0000-7000-8000-0000000000aa' },
      });
      expect(missing).toMatchObject({ ok: false, error: NOT_FOUND });
      expect(await exporter.execute(buyer, { query: {} })).toMatchObject({ ok: false });
    });
  });

  describe('what a row says beside the status (popup upgrade 3.6)', () => {
    const rowOf = async (popup: { readonly id: string }) => {
      const page = await value<PopupListPage>(run(ListStorefrontPopups, reader, {}));
      return page.items.find((row) => row.id === popup.id)!;
    };
    const flagsOf = async (popup: { readonly id: string }) => {
      const { attention } = await rowOf(popup);
      const counts = await value<Record<string, number>>(run(CountStorefrontPopups, reader, {}));
      expect(counts['attention']).toBe(attention.length > 0 ? 1 : 0);
      return attention;
    };
    const DAY = 24;

    it('names where it is shown, a category after its parents, also for a draft', async () => {
      const popup = await made(editor, {
        targeting: {
          devices: 'mobile',
          pages: [
            { scope: 'home' },
            { scope: 'category', scopeId: CATEGORY, includeSubcategories: true },
            { scope: 'seller', scopeId: SELLER },
          ],
        },
      });
      const row = await rowOf(popup);
      expect(row.devices).toBe('mobile');
      expect(row.where).toEqual([
        { scope: 'home', scopeId: null, includeSubcategories: false, names: [], state: 'ok' },
        {
          scope: 'category',
          scopeId: CATEGORY,
          includeSubcategories: true,
          names: ['Meat', 'Lamb'],
          state: 'ok',
        },
        {
          scope: 'seller',
          scopeId: SELLER,
          includeSubcategories: false,
          names: ['Al-Noor'],
          state: 'ok',
        },
      ]);
      expect(row.views).toEqual({ shown: 0, used: 0 });
      expect(statsAsked).toEqual([]);
    });

    it('flags a target that is gone, never one whose owner does not answer', async () => {
      const popup = await live();
      expect(await flagsOf(popup)).toEqual([]);
      tree = null;
      expect(await flagsOf(popup)).toEqual([]);
      expect((await rowOf(popup)).where?.[1]?.state).toBe('unknown');
      tree = [];
      expect(await flagsOf(popup)).toEqual(['target-gone']);
      expect((await rowOf(popup)).where?.[1]?.state).toBe('gone');
    });

    it('flags a store that closed and an archived landing page, in the tab count too', async () => {
      const landing = id<'StorefrontPage'>(0x1a).toString();
      targets.add(market.marketId, 'seller', SELLER);
      pageIds.set(landing, { archivedAt: null });
      const popup = await live({
        targeting: {
          pages: [
            { scope: 'seller', scopeId: SELLER },
            { scope: 'landing', scopeId: landing },
          ],
        },
      });
      const states = async () => (await rowOf(popup)).where?.map(({ state }) => state);
      expect(await flagsOf(popup)).toEqual([]);
      stores = null;
      expect(await flagsOf(popup)).toEqual([]);
      expect(await states()).toEqual(['unknown', 'ok']);
      stores = new Map([[SELLER, { name: 'Al-Noor', slug: null }]]);
      expect(await flagsOf(popup)).toEqual(['target-gone']);
      expect(await states()).toEqual(['gone', 'ok']);
      stores = new Map([[SELLER, { name: 'Al-Noor', slug: 'al-noor' }]]);
      pageIds.set(landing, { archivedAt: T0 });
      expect(await flagsOf(popup)).toEqual(['target-gone']);
      expect(await states()).toEqual(['ok', 'gone']);
    });

    it('reads the views of the last 7 days once for all rows, and sorts by them', async () => {
      const quiet = await live({ internalName: 'Quiet' });
      const busy = await live({ internalName: 'Busy' });
      await made();
      counted = new Map([[busy.id, { shown: 40, used: 3 }]]);
      const page = await value<PopupListPage>(
        run(ListStorefrontPopups, reader, { query: { sort: 'views' } }),
      );
      expect(page.items[0]).toMatchObject({ id: busy.id, views: { shown: 40, used: 3 } });
      expect(statsAsked.length).toBe(1);
      expect([...statsAsked[0]![0]].sort()).toEqual([quiet.id, busy.id].sort());
      expect(statsAsked[0]![1]).toBe('2026-11-27/2026-12-03');
    });

    it('flags a popup live for 7 days that nobody was shown, only when that is known', async () => {
      const popup = await live();
      clock.set(T0.add({ hours: 7 * DAY - 1 }));
      expect(await flagsOf(popup)).toEqual([]);
      clock.set(T0.add({ hours: 7 * DAY }));
      expect(await flagsOf(popup)).toEqual(['not-seen']);
      counted = null;
      expect(await flagsOf(popup)).toEqual([]);
      expect((await rowOf(popup)).views).toBeNull();
      counted = new Map([[popup.id, { shown: 1, used: 0 }]]);
      expect(await flagsOf(popup)).toEqual([]);
      // A reason that hides it explains why it was not seen: said once.
      counted = new Map();
      tree = [];
      expect(await flagsOf(popup)).toEqual(['target-gone']);
    });

    it('flags a live popup with less than 3 days left', async () => {
      const popup = await live({ endsAt: T0.add({ hours: 4 * DAY }).toString() });
      clock.set(T0.add({ hours: DAY }));
      expect(await flagsOf(popup)).toEqual([]);
      clock.set(T0.add({ hours: DAY + 1 }));
      expect(await flagsOf(popup)).toEqual(['ends-soon']);
      clock.set(T0.add({ hours: 4 * DAY }));
      expect(await flagsOf(popup)).toEqual([]);
    });

    it('exports the new columns, Unknown where an owner did not answer', async () => {
      await live();
      const exporter = new ExportStorefrontPopups(gate, {
        ...deps,
        sheetWriter: undefined as never,
      });
      const text = async () => {
        const answer = await exporter.execute(reader, {
          query: { columns: 'where,offer,views,rate,attention' },
        });
        if (!answer.ok) throw new Error('refused');
        let out = '';
        for await (const chunk of answer.value.chunks) {
          out += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
        }
        return out;
      };
      expect(await text()).toContain('Home; Category: Meat > Lamb,,0,,');
      tree = null;
      counted = null;
      expect(await text()).toContain('Home; Category: Unknown,,Unknown,Unknown,');
    });
  });

  describe('the calendar (popup upgrade 3.6)', () => {
    const hours = (n: number) => T0.add({ hours: n }).toString();
    const calendar = (from = 0, to = 14 * 24) =>
      value<PopupCalendar>(
        run(ViewStorefrontPopupCalendar, reader, { query: { from: hours(from), to: hours(to) } }),
      );
    const only = (...pages: object[]) => ({ targeting: { pages } });

    it('shows the popups of the span and who comes first where two meet', async () => {
      const first = await live({
        internalName: 'New year',
        priority: 80,
        startsAt: hours(48),
        endsAt: hours(96),
        ...only({ scope: 'all' }),
      });
      const second = await live({ internalName: 'Welcome', ...only({ scope: 'home' }) });
      await made(editor, {
        internalName: 'Later',
        startsAt: hours(15 * 24),
        endsAt: hours(16 * 24),
      });
      const archived = await made(editor, { internalName: 'Archived' });
      await value(run(ArchiveStorefrontPopup, editor, { popup: archived.id }));
      const answer = await calendar();
      expect(answer.popups.map((row) => row.internalName)).toEqual(['Welcome', 'New year']);
      expect(answer).toMatchObject({ moreOverlaps: false, complete: true });
      expect(answer.overlaps).toMatchObject([
        {
          first: { id: first.id, internalName: 'New year' },
          second: { id: second.id, internalName: 'Welcome' },
          pages: [{ scope: 'home', state: 'ok' }],
        },
      ]);
      expect(answer.overlaps[0]!.startsAt.toString()).toBe(hours(48));
      expect(answer.overlaps[0]!.endsAt.toString()).toBe(hours(96));
    });

    it('leaves a paused popup out of the overlaps and says when the tree is missing', async () => {
      const wide = { scope: 'category', scopeId: MEAT, includeSubcategories: true };
      const popup = await planted({ pages: [wide] }, { internalName: 'All meat' });
      await live({ internalName: 'Lamb', ...only({ scope: 'category', scopeId: CATEGORY }) });
      expect((await calendar()).overlaps[0]?.pages).toMatchObject([{ names: ['Meat', 'Lamb'] }]);
      tree = null;
      expect(await calendar()).toMatchObject({ overlaps: [], complete: false });
      tree = [{ id: MEAT, parentId: null, slug: 'meat', name: 'Meat' }];
      await value(run(PauseStorefrontPopup, pauser, { popup: popup.id }));
      const paused = await calendar();
      expect(paused.popups.length).toBe(2);
      expect(paused.overlaps).toEqual([]);
    });

    it('caps the overlaps and says there are more', async () => {
      for (let n = 0; n < 8; n += 1) await made(editor, only({ scope: 'home' }));
      const answer = await calendar();
      expect(answer.overlaps.length).toBe(20);
      expect(answer.moreOverlaps).toBe(true);
    });

    it('refuses a bad span and a caller without the key', async () => {
      const refusal = async (query: object) =>
        errorOf(run(ViewStorefrontPopupCalendar, reader, { query }));
      const failed = (path: string, code: string) => ({
        code: 'validation.failed',
        fields: [{ path, code }],
      });
      expect(await refusal({ from: hours(0) })).toEqual(failed('to', 'required'));
      expect(await refusal({ from: 'soon', to: hours(1) })).toEqual(failed('from', 'format'));
      expect(await refusal({ from: hours(1), to: hours(1) })).toEqual(failed('to', 'before-start'));
      expect(await refusal({ from: hours(0), to: hours(32 * 24) })).toEqual(
        failed('to', 'too-long'),
      );
      expect(await refusal({ from: hours(0), to: hours(1), q: 'x' })).toEqual(
        failed('query', 'unknown-field'),
      );
      expect(await errorOf(run(ViewStorefrontPopupCalendar, seller, { query: {} }))).toEqual(
        DENIED,
      );
    });
  });

  describe('the popups that compete with one (popup upgrade 3.4)', () => {
    const PARENT = id<'Category'>(0xcb).toString();
    const overlaps = (popup: string, context: CallContext = reader) =>
      value<PopupOverlaps>(run(ViewStorefrontPopupOverlaps, context, { popup }));
    let tree: () => Promise<unknown>;
    beforeEach(() => {
      tree = () =>
        Promise.resolve([
          { id: PARENT, parentId: null, name: 'Meat' },
          { id: CATEGORY, parentId: PARENT, name: 'Lamb' },
        ]);
      targets.add(market.marketId, 'category', PARENT);
      deps = { ...deps, siteTargets: { categories: () => tree() } as never };
    });
    const on = (...pages: object[]) => ({ targeting: { pages } });
    const lamb = { scope: 'category', scopeId: CATEGORY };
    const meat = { scope: 'category', scopeId: PARENT, includeSubcategories: true };

    it('lists the live and scheduled ones in the order buyers get them, with the way past each', async () => {
      const top = await live({ internalName: 'Top', priority: 100, ...on({ scope: 'all' }) });
      const later = await live({
        internalName: 'Later',
        priority: 40,
        startsAt: T0.add({ hours: 48 }).toString(),
        ...on(meat),
      });
      await live({ internalName: 'Product pages', ...on({ scope: 'product' }) });
      await live({
        internalName: 'Phones',
        ...on({ scope: 'all' }),
        targeting: { devices: 'mobile', pages: [{ scope: 'all' }] },
      });
      await submitted(editor, { internalName: 'Not approved' });
      const paused = await live({ internalName: 'Paused' });
      await value(run(PauseStorefrontPopup, pauser, { popup: paused.id }));
      const popup = await made(editor, {
        targeting: { devices: 'desktop', pages: [{ scope: 'home' }, lamb] },
      });

      const answer = await overlaps(popup.id);
      expect(answer).toMatchObject({ versionNo: 1, priority: 50, complete: true });
      expect(answer.items.map((item) => [item.id, item.status, item.devices])).toEqual([
        [top.id, 'live', 'desktop'],
        [later.id, 'scheduled', 'desktop'],
      ]);
      expect(answer.items[0]!.pages.map((page) => [page.scope, page.name])).toEqual([
        ['home', null],
        ['category', 'Lamb'],
      ]);
      expect(answer.items[1]).toMatchObject({ pages: [{ scopeId: CATEGORY, name: 'Lamb' }] });
      expect(String(answer.items[1]!.startsAt)).toBe(String(T0.add({ hours: 48 })));
      // The top one is at 100: only a tie would pass it, and the id decides that one.
      expect([null, 100]).toContain(answer.items[0]!.before);
      expect(answer.items[1]).toMatchObject({ before: 41, after: 40 });
    });

    it('compares the draft, else the live version, and leaves out what is over', async () => {
      const other = await live({
        internalName: 'Short',
        endsAt: T0.add({ hours: 24 }).toString(),
      });
      const popup = await live({ internalName: 'Self' });
      expect((await overlaps(popup.id)).items.map((item) => item.id)).toEqual([other.id]);
      await value(
        run(UpdateStorefrontPopupDraft, editor, {
          popup: popup.id,
          body: change({ priority: 7, ...on({ scope: 'product' }) }),
        }),
      );
      expect(await overlaps(popup.id)).toMatchObject({ versionNo: 2, priority: 7, items: [] });
      expect((await overlaps(other.id)).items.map((item) => item.id)).toEqual([popup.id]);
      clock.set(T0.add({ hours: 25 }));
      expect((await overlaps(other.id)).items).toEqual([]);
    });

    it('says when categories did not answer, and still lists what it can tell', async () => {
      tree = () => Promise.reject(new Error('down'));
      await live({ internalName: 'Parent', ...on(meat) });
      const same = await live({ internalName: 'Same', ...on(lamb) });
      const popup = await made(editor, on(lamb));
      const answer = await overlaps(popup.id);
      expect(answer.complete).toBe(false);
      expect(answer.items.map((item) => [item.id, item.pages[0]?.name])).toEqual([[same.id, null]]);
    });

    it('says when it could not read every approved popup', async () => {
      const popup = await made();
      expect((await overlaps(popup.id)).complete).toBe(true);
      const other = await live();
      const row = popups.popups.get(other.id)!;
      popups.servedAfter = (_market, _after, limit) =>
        Promise.resolve(Array.from({ length: limit }, () => row));
      expect((await overlaps(popup.id)).complete).toBe(false);
    });

    it('needs the popup read key, and finds no popup of another Market', async () => {
      const popup = await made();
      const asked = (context: CallContext, popupId: unknown = popup.id) =>
        errorOf(run(ViewStorefrontPopupOverlaps, context, { popup: popupId }));
      expect(await asked(reader)).toBe('allowed');
      expect(await asked(seller)).toEqual(DENIED);
      expect(await asked(buyer)).toEqual({ code: 'access.unauthenticated' });
      expect(await asked(otherEditor)).toEqual(NOT_FOUND);
      expect(await asked(reader, 'nope')).toEqual(NOT_FOUND);
      const foreign = await value<PopupDetailView>(run(CreateStorefrontPopup, otherEditor, body()));
      expect((await overlaps(popup.id)).items).toEqual([]);
      expect(await asked(reader, foreign.id)).toEqual(NOT_FOUND);
    });
  });

  describe('one Market never finds another', () => {
    it('hides popups, refuses changes and never serves them across the Market line', async () => {
      const popup = await live();
      expect(await errorOf(run(ViewStorefrontPopup, otherEditor, { popup: popup.id }))).toEqual(
        NOT_FOUND,
      );
      expect(
        await errorOf(
          run(UpdateStorefrontPopupDraft, otherEditor, { popup: popup.id, body: change() }),
        ),
      ).toEqual(NOT_FOUND);
      expect(await errorOf(run(SubmitStorefrontPopup, otherEditor, { popup: popup.id }))).toEqual(
        NOT_FOUND,
      );
      expect(await errorOf(run(PauseStorefrontPopup, otherAdmin, { popup: popup.id }))).toEqual(
        NOT_FOUND,
      );
      expect(await errorOf(run(ArchiveStorefrontPopup, otherEditor, { popup: popup.id }))).toEqual(
        NOT_FOUND,
      );
      expect(
        (await value<PopupListPage>(run(ListStorefrontPopups, otherEditor, {}))).items.length,
      ).toBe(0);
      expect((await ask(otherBuyer)).popup).toBeNull();
      expect((await ask()).popup?.id).toBe(popup.id);
    });
  });

  describe('what a buyer reads', () => {
    it('answers the popup of the page, with the timing rules and a site path', async () => {
      const popup = await live();
      const answer = await ask();
      expect(answer.popup).toMatchObject({
        id: popup.id,
        versionNo: 1,
        format: 'modal',
        headline: 'Now delivering to Logan',
        href: '/offers',
        trigger: 'delay',
        delaySeconds: 5,
        restDays: 7,
        maxViews: 3,
        image: null,
      });
    });

    it('answers nothing for another page, device or delivery area', async () => {
      await live({
        targeting: { devices: 'desktop', areas: [NORTH], pages: [{ scope: 'home' }] },
      });
      expect((await ask(buyer, { area: NORTH })).popup).not.toBeNull();
      expect((await ask(buyer, { area: CLOSED })).popup).toBeNull();
      expect((await ask(buyer)).popup).toBeNull();
      expect((await ask(buyer, { area: NORTH, device: 'mobile' })).popup).toBeNull();
      expect((await ask(buyer, { area: NORTH, page: 'category', id: CATEGORY })).popup).toBeNull();
    });

    it('asks for the area only when it would change the answer', async () => {
      const everyone = await live({ priority: 10 });
      expect((await ask()).byArea).toBe(false);
      const local = await live({
        priority: 90,
        targeting: { devices: 'desktop', areas: [NORTH], pages: [{ scope: 'home' }] },
      });
      const unknown = await askLater();
      expect(unknown).toMatchObject({ byArea: true, popup: { id: everyone.id } });
      const here = await ask(buyer, { area: NORTH });
      expect(here.byArea).toBe(false);
      expect(here.popups.map((p) => p.id)).toEqual([local.id, everyone.id]);
      // Another device or page: the popup could not show there in any area.
      expect((await ask(buyer, { device: 'mobile' })).byArea).toBe(false);
      expect((await ask(buyer, { page: 'category', id: CATEGORY })).byArea).toBe(false);
    });

    it('answers the popup of a category page, with its subcategories through the tree', async () => {
      await live({
        targeting: {
          pages: [{ scope: 'category', scopeId: CATEGORY, includeSubcategories: true }],
        },
      });
      expect((await ask(buyer, { page: 'category', id: CATEGORY })).popup).not.toBeNull();
      expect(
        (await ask(buyer, { page: 'category', id: id<'Category'>(0xcc).toString() })).popup,
      ).toBeNull();
    });

    it('does not cache an answer it could not complete', async () => {
      await live({
        targeting: {
          pages: [{ scope: 'category', scopeId: CATEGORY, includeSubcategories: true }],
        },
      });
      (deps.links as { categories: unknown }).categories = () => Promise.resolve(null);
      const answer = await ask(buyer, { page: 'category', id: CATEGORY });
      expect(answer.popup).toBeNull();
      expect(answer.maxAgeSeconds).toBe(0);
    });

    const settings = (over: object, m = market) =>
      popupSettings.append(m, {
        version: (popupSettings.versions.get(m.marketId)?.length ?? 0) + 1,
        settings: { enabled: true, restDays: 2, holdWithCart: false, ...over },
        changedAt: T0,
      });

    it('gives nobody a popup while popups are off in the Market, without reading them', async () => {
      await live();
      expect(await ask()).toMatchObject({ globalRestDays: 2, holdWithCart: false });
      const before = await ask(buyer, { device: 'mobile' });
      expect(before.popups).toHaveLength(1);
      await settings({ enabled: false });
      clock.set(T0.add({ seconds: 11 }));
      const read = jest.spyOn(popups, 'servedAfter');
      expect(await ask()).toMatchObject({ popups: [], popup: null, maxAgeSeconds: 60 });
      expect(read).not.toHaveBeenCalled();
      await settings({ enabled: true });
      clock.set(T0.add({ seconds: 22 }));
      expect((await ask()).popups).toHaveLength(1);
    });

    it('says the rest and the cart rule of its own Market only', async () => {
      await settings({ restDays: 0, holdWithCart: true });
      expect(await ask()).toMatchObject({ globalRestDays: 0, holdWithCart: true });
      expect(await ask(otherBuyer)).toMatchObject({ globalRestDays: 2, holdWithCart: false });
    });

    it('takes the time an answer was kept here off its cache time', async () => {
      await live();
      expect((await ask()).maxAgeSeconds).toBe(60);
      clock.set(T0.add({ milliseconds: 8500 }));
      expect((await ask()).maxAgeSeconds).toBe(51);
    });

    it('shows no popup when the settings cannot be read', async () => {
      await live();
      jest.spyOn(popupSettings, 'latest').mockRejectedValueOnce(new Error('down'));
      expect(await ask()).toMatchObject({ popups: [], maxAgeSeconds: 0 });
    });

    it('answers up to three popups, best first, with the first also as `popup`', async () => {
      const low = await live({ internalName: 'Low', priority: 10 });
      const high = await live({ internalName: 'High', priority: 80 });
      const middle = await live({ internalName: 'Middle', priority: 50 });
      await live({ internalName: 'Lowest', priority: 1 });
      const answer = await ask();
      expect(answer.popups.map((p) => p.id)).toEqual([high.id, middle.id, low.id]);
      expect(answer.popup?.id).toBe(high.id);
    });

    it('answers an empty list and no popup when nothing meets the page', async () => {
      expect(await ask()).toMatchObject({ popups: [], popup: null });
    });

    it('serves nothing before the start and after the end, and says when it changes', async () => {
      await live({ startsAt: T0.add({ hours: 2 }).toString() });
      const before = await ask();
      expect(before.popup).toBeNull();
      expect(before.nextChangeAt?.toString()).toBe(T0.add({ hours: 2 }).toString());
      expect(before.maxAgeSeconds).toBe(60);
      clock.set(T0.add({ hours: 2 }).add({ seconds: 30 }));
      expect((await ask()).popup).not.toBeNull();
      clock.set(T0.add({ hours: 24 * 30 }).subtract({ seconds: 20 }));
      const last = await ask();
      expect(last.popup).not.toBeNull();
      expect(last.maxAgeSeconds).toBe(20);
      clock.set(T0.add({ hours: 24 * 31 }));
      expect((await ask()).popup).toBeNull();
    });

    it('serves a popup with text that holds markup only as the stored plain text', async () => {
      // The checks refuse markup on the way in; a stored row that no longer passes is not served.
      const popup = await live();
      const row = [...popups.versionRows.values()].find((v) => v.popupId === popup.id)!;
      popups.versionRows.set(row.id, {
        ...row,
        content: { ...(row.content as object), headline: '<img src=x onerror=alert(1)>' },
      });
      expect((await ask()).popup).toBeNull();
    });

    it('refuses a question about a page that never has a popup', async () => {
      expect(
        await errorOf(run(ViewPublishedStorefrontPopup, buyer, { page: 'cart', device: 'mobile' })),
      ).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'page', code: 'enum' }],
      });
    });

    it('uses the library image of its own Market, with a mobile size when it has one', async () => {
      const imageId = id<'SlideImage'>(0x88).toString();
      await slideImages.insert(market, {
        id: imageId,
        hasMobile: true,
      } as never);
      await live({
        content: {
          headline: 'Hi',
          ctaLabel: 'Go',
          ctaPath: '/',
          image: { ref: imageId, alt: 'A van' },
        },
      });
      const image = (await ask()).popup?.image;
      expect(image?.alt).toBe('A van');
      expect(image?.desktopUrl).toContain(imageId);
      expect(image?.mobileUrl).toContain(imageId);
      expect(image).not.toHaveProperty('phone');
    });

    describe('a picture-only popup', () => {
      const whole = id<'SlideImage'>(0x90).toString();
      const tall = id<'SlideImage'>(0x91).toString();
      const size = { width: 1200, height: 900 };
      const only = (picture: object = {}, extra: object = {}) => ({
        content: {
          layout: 'picture',
          picture: {
            desktop: { ref: whole },
            phone: { ref: tall },
            description: 'Summer fruit week',
            linkPath: '/c/fruit',
            ...picture,
          },
          ...extra,
        },
      });
      beforeEach(async () => {
        await slideImages.insert(market, { id: whole, hasMobile: false, popup: size } as never);
        await slideImages.insert(market, { id: tall, hasMobile: true } as never);
      });

      it('answers the whole picture, the phone one, the words and the link', async () => {
        await live(only());
        const path = `/storefront/slide-images/${market.marketId}`;
        expect((await ask()).popup).toMatchObject({
          layout: 'picture',
          headline: null,
          ctaLabel: null,
          href: '/c/fruit',
          image: null,
          picture: {
            key: whole,
            popupUrl: `${path}/${whole}/popup`,
            popupSmallUrl: `${path}/${whole}/popup-small`,
            ...size,
            phone: {
              key: tall,
              mobileUrl: `${path}/${tall}/mobile`,
              mobileSmallUrl: `${path}/${tall}/mobile-small`,
            },
            description: 'Summer fruit week',
          },
        });
      });

      it('answers no link and no phone picture when it has none', async () => {
        await live(only({ phone: null, linkPath: null }));
        const { popup } = await ask();
        expect(popup?.href).toBeNull();
        expect(popup?.picture).not.toHaveProperty('phone');
      });

      it('is not served without its picture', async () => {
        await live(only());
        slideImages.images.clear();
        expect(await ask()).toMatchObject({ popups: [], popup: null });
      });

      it.each([
        [{ desktop: { ref: tall } }, 'content.picture.desktop.ref', 'shape'],
        [{ desktop: { ref: 'fruits' } }, 'content.picture.desktop.ref', 'shape'],
        [{ phone: { ref: whole } }, 'content.picture.phone.ref', 'shape'],
        [
          { desktop: { ref: id<'SlideImage'>(0x92).toString() } },
          'content.picture.desktop.ref',
          'not-found',
        ],
      ])('refuses %j', async (picture, path, code) => {
        expect(await errorOf(run(CreateStorefrontPopup, editor, body(only(picture))))).toEqual({
          code: 'validation.failed',
          fields: [{ path, code }],
        });
      });
    });

    it.each([[true], [false]])(
      'answers the phone picture beside the main one only while the library has it (%s)',
      async (kept) => {
        const phoneId = id<'SlideImage'>(0x89).toString();
        await slideImages.insert(market, { id: phoneId, hasMobile: false } as never);
        await live({
          content: {
            headline: 'Hi',
            ctaLabel: 'Go',
            ctaPath: '/',
            image: { ref: 'fruits', alt: 'Fruit', phone: { ref: phoneId } },
          },
        });
        if (!kept) slideImages.images.clear();
        const path = `/storefront/slide-images/${market.marketId}/${phoneId}`;
        const phone = {
          key: phoneId,
          desktopUrl: `${path}/desktop`,
          desktopSmallUrl: `${path}/desktop-small`,
        };
        expect((await ask()).popup?.image).toEqual({
          key: 'fruits',
          alt: 'Fruit',
          decorative: false,
          ...(kept ? { phone } : {}),
        });
      },
    );
  });

  describe('the words in the language of the buyer (popup upgrade 4.3)', () => {
    const system = () => testCallContext(market, 'system', `po-tx-${code.toLowerCase()}-abcd`);
    const sync = (popup: string, context = system()) =>
      run(SyncPopupTexts, context, { popupId: popup });
    const events = (popup: string) =>
      outbox.appended
        .filter((event) => event.type === 'storefront.popup-texts-changed.v1')
        .filter((event) => event.aggregateId === popup)
        .map((event) => event.aggregateVersion);
    const save = (popup: string, content: object) =>
      value<PopupDetailView>(
        run(UpdateStorefrontPopupDraft, editor, {
          popup,
          body: change({ content: { ...body().content, ...content } }),
        }),
      );
    const approve = async (popup: string) => {
      const sent = await value<PopupDetailView>(run(SubmitStorefrontPopup, editor, { popup }));
      return value<PopupDetailView>(
        run(ApproveStorefrontPopup, admin, { popup, body: { versionNo: sent.draft!.versionNo } }),
      );
    };
    const PARTS = ['eyebrow', 'headline', 'body', 'button'] as const;
    const reviewAll = (popup: string, language = 'fa') => {
      for (const part of PARTS) {
        translations.review(language, `page.p-${popup}.${part}`, `${language} ${part}`);
      }
    };
    const read = (language?: string) =>
      value<PublishedPopupAnswer>(
        run(ViewPublishedStorefrontPopup, buyer, {
          page: 'home',
          device: 'desktop',
          ...(language === undefined ? {} : { language }),
        }),
      );
    const attentionOf = async (popup: string) => {
      const detail = await value<PopupDetailView>(run(ViewStorefrontPopup, reader, { popup }));
      const list = await value<PopupListPage>(run(ListStorefrontPopups, reader, {}));
      const row = list.items.find((item) => item.id === popup);
      expect(row?.attention).toEqual(detail.attention);
      return detail.attention;
    };
    beforeEach(() => {
      translations.published = ['fa'];
    });

    it('notes each change translators must hear of, once per number, and no other', async () => {
      const popup = await made();
      await save(popup.id, { headline: 'Second try' });
      expect(events(popup.id)).toEqual([2, 4]);
      await approve(popup.id);
      expect(events(popup.id)).toEqual([2, 4, 5]);
      // The draft of a live popup waits for its approval; a pause changes no word.
      await save(popup.id, { headline: 'Third try' });
      await value(run(PauseStorefrontPopup, pauser, { popup: popup.id }));
      expect(events(popup.id)).toEqual([2, 4, 5]);
      await approve(popup.id);
      await value(run(ArchiveStorefrontPopup, editor, { popup: popup.id }));
      expect(events(popup.id)).toEqual([2, 4, 5, 7, 8]);
      const copy = await value<PopupDetailView>(
        run(DuplicateStorefrontPopup, editor, { popup: popup.id }),
      );
      expect(events(copy.id)).toEqual([2]);
    });

    it('gives translators the draft until the first approval, then the live words, then none', async () => {
      const popup = await made();
      const headline = () => translations.english()[`page.p-${popup.id}.headline`];
      expect(await value(sync(popup.id))).toEqual({
        code: 'storefront.popup-texts-synced',
        texts: 4,
      });
      expect(headline()).toBe('Now delivering to Logan');
      await approve(popup.id);
      await save(popup.id, { headline: 'Not approved yet' });
      await value(sync(popup.id));
      expect(headline()).toBe('Now delivering to Logan');
      await value(run(ArchiveStorefrontPopup, editor, { popup: popup.id }));
      await value(sync(popup.id));
      expect(translations.english()).toEqual({});
    });

    it('is a job of the system alone, skips what it cannot find and retries a refusal', async () => {
      const popup = await made();
      expect(await errorOf(sync(popup.id, admin))).toEqual(DENIED);
      for (const unknown of ['nope', id(0x999)]) {
        expect(await value(sync(unknown))).toEqual({ code: 'storefront.popup-texts-skipped' });
      }
      translations.down = true;
      expect(await errorOf(sync(popup.id))).toEqual({
        code: 'storefront.popup-translation-refused',
      });
    });

    it('answers a buyer the Reviewed words and English for the others, each language apart', async () => {
      const popup = await live();
      await value(sync(popup.id));
      translations.review('fa', `page.p-${popup.id}.headline`, 'اکنون در لوگان');
      expect((await read('fa')).popup).toMatchObject({
        headline: 'اکنون در لوگان',
        ctaLabel: 'See what delivers',
        href: '/offers',
      });
      // Read within the seconds the answers are kept: one language never answers another.
      expect((await read()).popup?.headline).toBe('Now delivering to Logan');
      expect((await read('ar')).popup?.headline).toBe('Now delivering to Logan');
      expect((await read('fa')).popup?.headline).toBe('اکنون در لوگان');
      translations.down = true;
      clock.set(clock.now().add({ seconds: 11 }));
      expect((await read('fa')).popup?.headline).toBe('Now delivering to Logan');
      expect(
        await errorOf(
          run(ViewPublishedStorefrontPopup, buyer, {
            page: 'home',
            device: 'desktop',
            language: 'fa-IR',
          }),
        ),
      ).toMatchObject({ code: 'validation.failed', fields: [{ path: 'language' }] });
    });

    it('carries the facts of the offer, for a site that words them in its own language', async () => {
      const PROMOTION = '01930000-0000-7000-8000-000000000001';
      offers.offers.set(PROMOTION, {
        reward: { kind: 'fixed', amount: money(1000n, 'AUD') },
        cap: null,
        minSpend: money(3500n, 'AUD'),
        endsAt: T0.add({ hours: 240 }),
        audience: 'first-order',
        returningMinDays: null,
        oncePerCustomer: true,
        limitedAreas: false,
        limitedItems: false,
        timeZone: 'Australia/Brisbane',
        live: true,
      });
      await live({
        content: { ...body().content, offer: { kind: 'promotion', id: PROMOTION } },
      });
      const { popup } = await read('fa');
      expect(popup).toMatchObject({ offerText: '$10 off' });
      // The public shape: no name of the promotion and nothing beyond what the terms say.
      expect(popup?.offer).toEqual({
        kind: 'reward',
        reward: { kind: 'fixed', amount: { amount: '1000', currency: 'AUD' } },
        cap: null,
        minSpend: { amount: '3500', currency: 'AUD' },
        audience: 'first-order',
        returningMinDays: null,
        oncePerCustomer: true,
        limitedAreas: false,
        limitedItems: false,
        productName: null,
        endsAt: T0.add({ hours: 240 }).toString(),
        timeZone: 'Australia/Brisbane',
      });
    });

    it('carries the price facts of a special, with the price before and the tax', async () => {
      const PRODUCT = id<'Product'>(0x9c).toString();
      targets.add(market.marketId, 'product', PRODUCT);
      offers.offers.set(PRODUCT, {
        kind: 'price',
        productName: 'Lamb shoulder',
        price: money(1250n, 'AUD'),
        was: money(1500n, 'AUD'),
        from: true,
        taxInclusive: false,
        endsAt: null,
        timeZone: 'Australia/Brisbane',
        live: true,
      });
      await live({
        content: { ...body().content, offer: { kind: 'product-special', productId: PRODUCT } },
      });
      expect((await read('fa')).popup?.offer).toEqual({
        kind: 'price',
        price: { amount: '1250', currency: 'AUD' },
        was: { amount: '1500', currency: 'AUD' },
        from: true,
        taxInclusive: false,
        productName: 'Lamb shoulder',
        endsAt: null,
        timeZone: 'Australia/Brisbane',
      });
    });

    it('translates the description and "Not now" of a picture-only popup, to the buyer', async () => {
      const whole = id<'SlideImage'>(0x92).toString();
      const size = { width: 1200, height: 900 };
      await slideImages.insert(market, { id: whole, hasMobile: false, popup: size } as never);
      const popup = await live({
        content: {
          layout: 'picture',
          picture: {
            desktop: { ref: whole },
            phone: null,
            description: 'Summer fruit week',
            linkPath: '/offers',
          },
          dismissLabel: 'Not now',
        },
      });
      await value(sync(popup.id));
      const key = (part: string) => `page.p-${popup.id}.${part}`;
      expect(translations.english()).toEqual({
        [key('description')]: 'Summer fruit week',
        [key('dismiss')]: 'Not now',
      });
      expect(await attentionOf(popup.id)).toEqual(['no-translation']);
      translations.review('fa', key('description'), 'هفتهٔ میوهٔ تابستان');
      expect((await read('fa')).popup).toMatchObject({
        picture: { key: whole, description: 'هفتهٔ میوهٔ تابستان' },
        dismissLabel: 'Not now',
      });
      expect((await read()).popup?.picture?.description).toBe('Summer fruit week');
      // One of the two words is still English.
      expect(await attentionOf(popup.id)).toEqual(['no-translation']);
      translations.review('fa', key('dismiss'), 'اکنون نه');
      expect(await attentionOf(popup.id)).toEqual([]);
    });

    it('translates the description of a card picture, to the buyer', async () => {
      const popup = await live({
        content: {
          ...body().content,
          image: { ref: 'fruits', alt: 'A bowl of fruit', decorative: false, phone: null },
        },
      });
      await value(sync(popup.id));
      reviewAll(popup.id);
      expect(await attentionOf(popup.id)).toEqual(['no-translation']);
      translations.review('fa', `page.p-${popup.id}.alt`, 'ظرف میوه');
      expect(await attentionOf(popup.id)).toEqual([]);
      expect((await read('fa')).popup?.image).toMatchObject({ alt: 'ظرف میوه' });
    });

    it('warns while a live word is not translated in a Published language, and only then', async () => {
      const popup = await live();
      await value(sync(popup.id));
      expect(await attentionOf(popup.id)).toEqual(['no-translation']);
      reviewAll(popup.id);
      expect(await attentionOf(popup.id)).toEqual([]);
      // One more language on the site: its buyers read English until it is translated too.
      translations.published = ['fa', 'ar'];
      expect(await attentionOf(popup.id)).toEqual(['no-translation']);
      reviewAll(popup.id, 'ar');
      expect(await attentionOf(popup.id)).toEqual([]);
      // A new live headline has no translation yet.
      await save(popup.id, { headline: 'New headline' });
      expect(await attentionOf(popup.id)).toEqual([]);
      await approve(popup.id);
      await value(sync(popup.id));
      expect(await attentionOf(popup.id)).toEqual(['no-translation']);
    });

    it('says nothing for a draft, English alone, a silent store or a popup that is over', async () => {
      const draft = await made();
      expect(await attentionOf(draft.id)).toEqual([]);
      const popup = await live();
      translations.published = [];
      expect(await attentionOf(popup.id)).toEqual([]);
      translations.published = ['fa'];
      translations.down = true;
      expect(await attentionOf(popup.id)).toEqual([]);
      translations.down = false;
      expect(await attentionOf(popup.id)).toEqual(['no-translation']);
      clock.set(T0.add({ hours: 24 * 31 }));
      expect(await attentionOf(popup.id)).toEqual([]);
    });

    it('asks about every live popup of the list in one question', async () => {
      await live();
      await live({ internalName: 'Another' });
      translations.asked.length = 0;
      await value(run(ListStorefrontPopups, reader, {}));
      expect(translations.asked.map((keys) => keys.length)).toEqual([8]);
    });
  });
});
