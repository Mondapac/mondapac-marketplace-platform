import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { err, ok, parseId, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AccessDeclaration } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import {
  STOREFRONT_SLIDE_EDIT,
  STOREFRONT_SLIDE_PAUSE,
  STOREFRONT_SLIDE_PUBLISH,
  STOREFRONT_SLIDE_READ,
} from '../../contracts/permissions';
import { STOREFRONT_AUDIT_ACTIONS } from '../../domain/audit';
import type { SiteOffer, SiteOfferAnswer } from '../../domain/slider-offers';
import { EMPTY_SLIDER, SLIDER_LIMITS } from '../../domain/sliders';
import type { PageRepository } from '../ports/page.repository';
import type { SlideImageStore } from '../ports/slide-image.store';
import type { SliderDependencies } from '../storefront-dependencies';
import { ArchiveStorefrontSlider } from '../use-cases/archive-slider.use-case';
import { CreateStorefrontSlider } from '../use-cases/create-slider.use-case';
import { ListStorefrontSliders } from '../use-cases/list-sliders.use-case';
import { ListStorefrontSliderPage } from '../use-cases/list-slider-page.use-case';
import { CountStorefrontSliders } from '../use-cases/count-sliders.use-case';
import { ExportStorefrontSliders } from '../use-cases/export-sliders.use-case';
import { ViewStorefrontSliderSchedule } from '../use-cases/view-slider-schedule.use-case';
import { ExceljsSheetWriter } from '../../../../platform/list-export';
import { PauseStorefrontSlider } from '../use-cases/pause-slider.use-case';
import { PublishStorefrontSlider } from '../use-cases/publish-slider.use-case';
import { RenameStorefrontSlider } from '../use-cases/rename-slider.use-case';
import { RestoreStorefrontSliderVersion } from '../use-cases/restore-slider-version.use-case';
import { ResumeStorefrontSlider } from '../use-cases/resume-slider.use-case';
import { SaveStorefrontSliderDraft } from '../use-cases/save-slider-draft.use-case';
import { SubmitStorefrontSlider } from '../use-cases/submit-slider.use-case';
import { TurnStorefrontSlideOff } from '../use-cases/turn-slide-off.use-case';
import { TurnStorefrontSlideOn } from '../use-cases/turn-slide-on.use-case';
import { ViewStorefrontSlider } from '../use-cases/view-slider.use-case';
import { CheckStorefrontSliderHealth } from '../use-cases/check-slider-health.use-case';
import { SyncStorefrontSliderTexts } from '../use-cases/sync-slider-texts.use-case';
import type { SliderPlacementRow } from '../ports/slider.store';
import { sliderAlertStreamId } from './slider-events';
import { MemorySliderStore } from './memory-slider-store';
import type { SliderAdminView, SliderListView } from './slider-views';
import { fakePlanPages } from '../fake-plan-pages';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-23T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const READER = id<'Account'>(0x0e);
const EDITOR = id<'Account'>(0xed);
const PAUSER = id<'Account'>(0xba);
const ADMIN = id<'Account'>(0xad);
const LAMB = id<'Product'>(0xb1);
const STORE = id<'Seller'>(0x5e);
const BRAND = id<'Brand'>(0xb7);
const IMAGE = id<'SlideImage'>(0x51);
/** A library picture with its tall size, as a phone picture is uploaded. */
const TALL = id<'SlideImage'>(0x52);
const ONE = id<'StorefrontSlide'>(1);
const TWO = id<'StorefrontSlide'>(2);
const ACTIONS = new Set<string>(STOREFRONT_AUDIT_ACTIONS.map((a) => a.action));
const { key: READ } = STOREFRONT_SLIDE_READ;
const KEYS: Record<string, readonly string[]> = {
  [READER]: [READ],
  [EDITOR]: [READ, STOREFRONT_SLIDE_EDIT.key],
  [PAUSER]: [READ, STOREFRONT_SLIDE_PAUSE.key],
  [ADMIN]: [
    READ,
    STOREFRONT_SLIDE_EDIT.key,
    STOREFRONT_SLIDE_PAUSE.key,
    STOREFRONT_SLIDE_PUBLISH.key,
  ],
};

const slide = (slideId: string, over: Record<string, unknown> = {}) => ({
  id: slideId,
  style: 'beside',
  textSide: 'start',
  background: 'plain',
  picture: null,
  label: null,
  headline: 'Eid table',
  text: null,
  buttonLabel: null,
  target: null,
  when: { kind: 'always' },
  show: { device: 'all', categories: [], sellers: [] },
  sponsored: false,
  ...over,
});
const slider = (...slides: unknown[]) => ({ ...EMPTY_SLIDER, slides });
const toProduct = { target: { kind: 'product', id: LAMB } };
const PROMOTION = id<'Promotion'>(0x9a);
const OFFER_KEY = `promotion:${PROMOTION}`;
const followsOffer = {
  when: { kind: 'offer', offer: { kind: 'promotion', id: PROMOTION }, showLine: true },
};
const offer = (over: Partial<SiteOffer> = {}): SiteOfferAnswer => ({
  status: 'found',
  offer: {
    standing: 'open',
    heldBy: null,
    startsAt: null,
    endsAt: null,
    timeZone: 'UTC',
    line: null,
    label: 'Boxing Day fruit',
    ...over,
  },
});

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('storefront sliders in market %s (other market %s)', (code, otherCode) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(otherCode, 'default');
  const gate = createUseCaseGate(markets, {
    check: (context: CallContext, declaration: AccessDeclaration) => {
      const actor = context.actor;
      const held = actor.kind === 'authenticated' ? (KEYS[actor.accountId] ?? []) : [];
      const rule = declaration.rule;
      const allowed = rule.kind !== 'permissions' || rule.allOf.every((key) => held.includes(key));
      return Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  });
  const actorIn = (target: MarketContext, accountId: Id<'Account'>) =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population: 'admin',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      `sliders-${accountId.slice(-4)}-abcd`,
    );
  const reader = actorIn(market, READER);
  const editor = actorIn(market, EDITOR);
  const pauser = actorIn(market, PAUSER);
  const admin = actorIn(market, ADMIN);
  const stranger = actorIn(other, ADMIN);

  let store: MemorySliderStore;
  let audit: AuditEntry[];
  let units: FakeUnitOfWork;
  let clock: FixedClock;
  let products: Set<string> | null;
  let sellers: Map<string, string> | null;
  let brands: Map<string, string> | null;
  /** The certification terms of the matcher; null: it does not answer. */
  let claims: RegExp | null;
  let deps: SliderDependencies;
  let events: { type: string; aggregateId: string; aggregateVersion: number; payload: unknown }[];
  /** What the languages module was given, by prefix; null makes it refuse. */
  let synced: Map<string, readonly { key: string; english: string }[]> | null;
  /** Runs while the owners of the targets are asked: another admin's change. */
  let meanwhile: (() => Promise<unknown>) | null;
  /** What the owners of the offers answer, by offer key (PR 1.5); a key left out is unavailable. */
  let offers: Map<string, SiteOfferAnswer>;

  const outside = async <T>(answer: T): Promise<T> => {
    expect(units.open).toBe(0);
    const step = meanwhile;
    meanwhile = null;
    await step?.();
    return answer;
  };

  beforeEach(() => {
    store = new MemorySliderStore();
    audit = [];
    units = new FakeUnitOfWork();
    clock = new FixedClock(T0);
    products = new Set([LAMB]);
    sellers = new Map([[STORE, 'green-valley']]);
    brands = new Map([[BRAND, 'al-noor']]);
    claims = /qorvane/iu;
    meanwhile = null;
    events = [];
    synced = new Map();
    offers = new Map();
    let next = 0;
    deps = {
      unitOfWork: units,
      sliders: store,
      menuTargets: {
        categories: () => outside([]),
        publishedProducts: () => outside(products),
        sellers: () => outside(null),
        brands: () => outside(null),
      },
      links: { categories: () => outside([]), sellerSlugs: () => outside(sellers) },
      brands: { liveBrands: () => outside(brands) },
      siteTargets: {
        languages: () => outside(['en']),
        categories: () => outside([]),
        products: () => outside(new Map()),
        sellerOfSlug: (_context, slug) => outside({ id: slug === 'green-valley' ? STORE : null }),
        brandOfSlug: () => outside(null),
      },
      claimTerms: {
        find: (_context, texts) => {
          expect(texts.length).toBeLessThanOrEqual(100);
          return outside(
            claims === null
              ? err({ code: 'claim-text.check-unavailable' as const })
              : ok(texts.map((text) => claims!.test(text))),
          );
        },
      },
      pages: {
        publishedSystemKeys: () => Promise.resolve([]),
      } as unknown as PageRepository,
      slideImages: {
        existing: (_m: MarketContext, ids: readonly string[]) =>
          Promise.resolve(
            new Map(
              ids
                .filter((entry) => entry === IMAGE || entry === TALL)
                .map((e) => [e, { hasMobile: e === TALL }]),
            ),
          ),
      } as unknown as SlideImageStore,
      blockedWords: { termsFor: () => ['pork'] },
      actors: {
        labelsOf: (_context, ids) =>
          Promise.resolve(
            new Map(ids.map((entry) => [entry, { kind: 'member', displayName: 'Sara' }])),
          ),
      },
      audit: {
        record: (_c: CallContext, entry: AuditEntry) => {
          if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown ${entry.action}`);
          audit.push(entry);
          return Promise.resolve();
        },
      },
      ids: { next: () => uuidV7(Date.now() + next++, new Uint8Array(10)) as never },
      siteOffers: { describeMany: () => outside(offers) },
      clock,
      outbox: {
        append: (_c, records) => {
          expect(units.open).toBe(1);
          events.push(...(records as unknown as typeof events));
          return Promise.resolve();
        },
      },
      pageTranslations: {
        reviewedKeys: () => Promise.resolve(null),
        sync: (_c, prefix, texts) => {
          if (synced === null) return Promise.resolve({ ok: false, code: 'refused' });
          synced.set(prefix, texts);
          return Promise.resolve({ ok: true });
        },
        texts: () => Promise.resolve(null),
        textsOf: () => Promise.resolve(null),
      },
    };
  });

  type Answer = { ok: true; value: unknown } | { ok: false; error: { code: string } };
  type Runnable = new (
    g: typeof gate,
    d: SliderDependencies,
  ) => { execute(c: CallContext, i: never): Promise<unknown> };
  const run = (type: Runnable, context: CallContext, input?: unknown) =>
    new type(gate, deps).execute(context, input as never) as Promise<Answer>;
  const value = async <T = SliderAdminView>(promise: Promise<Answer>): Promise<T> => {
    const result = await promise;
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
    return result.value as T;
  };
  const refusal = async (promise: Promise<Answer>) => {
    const result = await promise;
    if (result.ok) throw new Error('expected a refusal');
    return result.error as { code: string; fields?: { path: string; code: string }[] };
  };
  const codeOf = async (promise: Promise<Answer>) => (await refusal(promise)).code;
  const create = (start: unknown = { kind: 'empty' }, context = editor, name = 'Home hero') =>
    run(CreateStorefrontSlider, context, { name, start });
  const change = (type: Runnable, sliderId: string, body: unknown, context = admin) =>
    run(type, context, { id: sliderId, body });
  const view = (sliderId: string, context = reader) =>
    run(ViewStorefrontSlider, context, { id: sliderId });
  const save = (sliderId: string, expectedVersion: number, document: unknown, context = editor) =>
    change(SaveStorefrontSliderDraft, sliderId, { expectedVersion, document }, context);
  const publish = (sliderId: string, expectedVersion: number, context = admin) =>
    change(PublishStorefrontSlider, sliderId, { expectedVersion }, context);
  const pause = (sliderId: string, context = pauser) =>
    run(PauseStorefrontSlider, context, { id: sliderId });
  const resume = (sliderId: string, context = admin) =>
    run(ResumeStorefrontSlider, context, { id: sliderId });
  const turnOff = (sliderId: string, slideId: unknown, context = pauser) =>
    run(TurnStorefrontSlideOff, context, { id: sliderId, slideId });
  const turnOn = (sliderId: string, slideId: unknown, context = admin) =>
    run(TurnStorefrontSlideOn, context, { id: sliderId, slideId });
  const list = (context = reader) => value<SliderListView>(run(ListStorefrontSliders, context));
  const live = async (...slides: unknown[]) => {
    const { id: sliderId } = await value(create());
    await value(save(sliderId, 1, slider(...slides)));
    await value(publish(sliderId, 2));
    audit = [];
    return sliderId;
  };
  const steps = () => audit.map((entry) => entry.action.split('.').at(-1));

  it('creates, saves, submits, publishes and restores; every step is audited', async () => {
    const created = await value(create());
    expect(created).toMatchObject({ version: 1, status: 'draft', published: null });
    const first = slider(slide(ONE, toProduct));
    expect(await value(save(created.id, 1, first))).toMatchObject({ version: 2, submitted: null });
    const sent = await value(
      change(SubmitStorefrontSlider, created.id, { expectedVersion: 2 }, editor),
    );
    expect(sent.submitted).toEqual({ at: T0, by: { displayName: 'Sara' } });
    expect((await list()).items[0]).toMatchObject({ submitted: true, status: 'draft' });
    const shown = await value(publish(created.id, 2));
    expect(shown).toMatchObject({ version: 3, status: 'published', submitted: null });
    expect(shown.published?.document).toEqual(first);
    expect(shown.slides).toEqual({ [ONE]: { on: true, link: 'live', site: 'live' } });

    const second = slider(slide(TWO), slide(ONE, toProduct));
    const changed = await value(save(created.id, 3, second));
    expect(changed).toMatchObject({ status: 'changed', hasDraftChanges: true });
    expect(changed.slides[TWO]).toEqual({ on: true, link: null, site: null });
    expect((await list()).items).toMatchObject([
      { name: 'Home hero', status: 'changed', view: 'hero', slides: { total: 2, live: 1 } },
    ]);
    await value(publish(created.id, 4));
    const restored = await value(
      change(
        RestoreStorefrontSliderVersion,
        created.id,
        { expectedVersion: 5, version: 3 },
        editor,
      ),
    );
    expect(restored.draft.document).toEqual(first);
    // Buyers still see version 5 until the restored draft is published.
    expect(restored.published?.version).toBe(5);
    const again = await value(publish(created.id, 6));
    expect(again.versions.map((v) => [v.version, v.restoredFrom, v.changes.added])).toEqual([
      [7, 3, 0],
      [5, null, 1],
      [3, null, 1],
    ]);
    expect(steps()).toEqual([
      'created',
      'draft-saved',
      'submitted',
      'published',
      'draft-saved',
      'published',
      'restored',
      'published',
    ]);
    // Neither a text nor a name is audited, and no account id leaves the server.
    expect(JSON.stringify(audit)).not.toMatch(/Home hero|Eid table/u);
    expect(JSON.stringify(again)).not.toContain(ADMIN);
  });

  it('refuses a stale version and appends nothing', async () => {
    const { id: sliderId } = await value(create());
    await value(save(sliderId, 1, slider(slide(ONE))));
    for (const late of [
      save(sliderId, 1, slider()),
      publish(sliderId, 1),
      change(SubmitStorefrontSlider, sliderId, { expectedVersion: 1 }),
      change(RestoreStorefrontSliderVersion, sliderId, { expectedVersion: 1, version: 1 }),
      change(ArchiveStorefrontSlider, sliderId, { expectedVersion: 1 }),
    ]) {
      expect(await codeOf(late)).toBe('storefront.conflict');
    }
    expect(store.rows.get(sliderId)?.versions).toHaveLength(2);
  });

  it('changes nothing for the same document, and a save takes the submit back', async () => {
    const { id: sliderId } = await value(create());
    await value(save(sliderId, 1, slider(slide(ONE))));
    await value(change(SubmitStorefrontSlider, sliderId, { expectedVersion: 2 }));
    audit = [];
    const same = await value(save(sliderId, 2, slider(slide(ONE))));
    expect(same.version).toBe(2);
    expect(same.submitted).not.toBeNull();
    expect(audit).toEqual([]);
    const next = await value(save(sliderId, 2, slider(slide(ONE), slide(TWO))));
    expect(next.submitted).toBeNull();
  });

  it('refuses a picture that is not of this Market, by path', async () => {
    const { id: sliderId } = await value(create());
    const focus = { x: 50, y: 50 };
    const picture = { ref: IMAGE, alt: null, focus, phone: null, languages: [] };
    const unknown = { language: 'fa', ref: id(0x99), alt: null };
    const document = slider(
      slide(ONE, { picture }),
      slide(TWO, {
        picture: { ref: 'ready-made', alt: null, focus, phone: null, languages: [unknown] },
      }),
    );
    expect(await refusal(save(sliderId, 1, document))).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'document.slides[1].picture.languages[0].ref', code: 'not-found' }],
    });
  });

  it('takes a phone picture only from the library and with its tall size (2.2)', async () => {
    const { id: sliderId } = await value(create());
    const withPhone = (ref: string) =>
      slider(
        slide(ONE, {
          picture: {
            ref: IMAGE,
            alt: null,
            focus: { x: 50, y: 50 },
            phone: { ref, focus: { x: 50, y: 30 } },
            languages: [],
          },
        }),
      );
    const fieldsOf = async (ref: string) =>
      (await refusal(save(sliderId, 1, withPhone(ref)))).fields;
    expect(await fieldsOf(id(0x98))).toEqual([
      { path: 'document.slides[0].picture.phone.ref', code: 'not-found' },
    ]);
    // A wide-only upload has no picture for a phone.
    expect(await fieldsOf(IMAGE)).toEqual([
      { path: 'document.slides[0].picture.phone.ref', code: 'format' },
    ]);
    const saved = await value(save(sliderId, 1, withPhone(TALL)));
    expect(saved.version).toBe(2);
  });

  it('links to a plan page only while a program on it is live', async () => {
    const plan = fakePlanPages();
    plan.state.onAsk = () => expect(units.open).toBe(0);
    deps = plan.into(deps);
    const toClub = slide(ONE, { target: { kind: 'info-page', key: 'club' } });
    const { id: sliderId } = await value(create());
    await value(save(sliderId, 1, slider(toClub, slide(TWO))));
    expect((await refusal(publish(sliderId, 2))).fields).toEqual([
      { path: 'slides[0].target', code: 'page-not-live' },
    ]);
    plan.state.live = true;
    await value(publish(sliderId, 2));
    plan.state.live = false;
    expect((await value(view(sliderId))).slides[ONE]?.link).toBe('page-not-live');
    expect((await list()).items[0]?.slides).toEqual({ total: 2, live: 1 });
    await value(turnOff(sliderId, ONE));
    expect(await codeOf(turnOn(sliderId, ONE))).toBe('storefront.slider-slide-link');
    plan.state.live = true;
    expect((await value(turnOn(sliderId, ONE))).slides[ONE]?.link).toBe('live');
  });

  it('warns about a blocked word by path only', async () => {
    const { id: sliderId } = await value(create());
    const saved = await value(save(sliderId, 1, slider(slide(ONE, { headline: 'Pork ribs' }))));
    expect(saved.blockedFields).toEqual(['slides[0].headline']);
  });

  it('refuses a publish that lacks something, with a dead link or with too many slides', async () => {
    const { id: sliderId } = await value(create());
    expect(await refusal(publish(sliderId, 1))).toMatchObject({
      code: 'storefront.slider-incomplete',
      fields: [{ path: 'slides', code: 'incomplete' }],
    });
    products = new Set();
    sellers = new Map();
    brands = new Map();
    await value(
      save(
        sliderId,
        1,
        slider(
          slide(ONE, toProduct),
          slide(TWO, { target: { kind: 'seller', id: STORE } }),
          slide(id(3), { target: { kind: 'brand', id: BRAND } }),
          // An ended slide is not shown, so its link does not matter.
          slide(id(4), {
            ...toProduct,
            when: { kind: 'dates', startsAt: null, endsAt: '2026-12-01T00:00:00Z' },
          }),
        ),
      ),
    );
    expect(await refusal(publish(sliderId, 2))).toEqual({
      code: 'storefront.slider-incomplete',
      fields: [
        { path: 'slides[0].target', code: 'product-not-live' },
        { path: 'slides[1].target', code: 'seller-not-live' },
        { path: 'slides[2].target', code: 'brand-not-live' },
      ],
    });
    const nine = Array.from({ length: 9 }, (_, n) => slide(id(n + 1)));
    await value(save(sliderId, 2, slider(...nine)));
    expect((await refusal(publish(sliderId, 3))).fields).toEqual([
      { path: 'slides', code: 'too-many-live' },
    ]);
    expect((await value(view(sliderId))).published).toBeNull();
  });

  it('refuses a text that names a certification, on every way to the site', async () => {
    const { id: sliderId } = await value(create());
    const picture = (alt: string | null) => ({
      ref: IMAGE,
      alt: null,
      focus: { x: 50, y: 50 },
      phone: null,
      languages: [{ language: 'fa', ref: IMAGE, alt }],
    });
    await value(
      save(
        sliderId,
        1,
        slider(
          slide(ONE, { label: 'Qorvane certified' }),
          slide(TWO, { picture: picture('qorvane') }),
        ),
      ),
    );
    expect(await refusal(publish(sliderId, 2))).toEqual({
      code: 'storefront.slider-incomplete',
      fields: [
        { path: 'slides[0].label', code: 'claims-certification' },
        { path: 'slides[1].picture.languages[0].alt', code: 'claims-certification' },
      ],
    });
    // Without an answer nothing is published (fail closed).
    await value(save(sliderId, 2, slider(slide(ONE), slide(TWO))));
    claims = null;
    expect(await codeOf(publish(sliderId, 3))).toBe('access.unavailable');
    claims = /qorvane/iu;
    await value(publish(sliderId, 3));

    // The terms changed after the publish: what is hidden is not shown again.
    await value(turnOff(sliderId, ONE));
    await value(pause(sliderId));
    claims = /eid/iu;
    for (const back of [() => resume(sliderId), () => turnOn(sliderId, ONE)]) {
      expect(await refusal(back())).toMatchObject({
        code: 'storefront.slider-incomplete',
        fields: [{ path: 'slides[0].headline', code: 'claims-certification' }, {}],
      });
    }
    claims = null;
    expect(await codeOf(resume(sliderId))).toBe('access.unavailable');
    expect((await value(view(sliderId))).status).toBe('paused');
  });

  it('checks the texts of a full slider in parts', async () => {
    const { id: sliderId } = await value(create());
    const texts = { label: 'L', text: 'T', buttonLabel: 'B', ...toProduct };
    const ended = { kind: 'dates', startsAt: null, endsAt: '2026-12-01T00:00:00Z' };
    const slides = Array.from({ length: SLIDER_LIMITS.slides }, (_, n) =>
      slide(id(n + 1), { ...texts, when: ended, ...(n === 29 ? { text: 'qorvane' } : {}) }),
    );
    await value(save(sliderId, 1, slider(...slides)));
    expect((await refusal(publish(sliderId, 2))).fields).toEqual([
      { path: 'slides[29].text', code: 'claims-certification' },
    ]);
  });

  it('refuses a Peek or Cards publish whose See all link does not open (PR 2.1)', async () => {
    const { id: sliderId } = await value(create());
    const row = (seeAll: unknown) => ({
      ...slider(slide(ONE), slide(TWO), slide(id(3))),
      view: 'cards',
      display: { ...EMPTY_SLIDER.display, autoplay: 'off', title: 'Lamb', seeAll },
    });
    products = new Set();
    await value(save(sliderId, 1, row(toProduct.target)));
    expect((await value(view(sliderId))).seeAllLink).toBe('product-not-live');
    expect(await refusal(publish(sliderId, 2))).toEqual({
      code: 'storefront.slider-incomplete',
      fields: [{ path: 'display.seeAll', code: 'product-not-live' }],
    });
    products = null;
    expect(await codeOf(publish(sliderId, 2))).toBe('access.unavailable');
    products = new Set([LAMB]);
    expect((await value(publish(sliderId, 2))).seeAllLink).toBe('live');
  });

  it('never guesses a link: an owner that does not answer stops the publish', async () => {
    const { id: sliderId } = await value(create());
    await value(save(sliderId, 1, slider(slide(ONE, toProduct))));
    products = null;
    expect(await codeOf(publish(sliderId, 2))).toBe('access.unavailable');
    expect((await value(view(sliderId))).slides[ONE]).toMatchObject({ link: 'unknown' });
  });

  it('refuses a publish when another admin saved while the links were asked', async () => {
    const { id: sliderId } = await value(create());
    await value(save(sliderId, 1, slider(slide(ONE, toProduct))));
    meanwhile = () => value(save(sliderId, 2, slider(slide(TWO))));
    expect(await codeOf(publish(sliderId, 2))).toBe('storefront.conflict');
  });

  it('has nothing to publish or submit after a publish', async () => {
    const sliderId = await live(slide(ONE));
    expect(await codeOf(publish(sliderId, 3))).toBe('storefront.nothing-to-publish');
    expect(await codeOf(change(SubmitStorefrontSlider, sliderId, { expectedVersion: 3 }))).toBe(
      'storefront.nothing-to-publish',
    );
  });

  it('hides a slide by itself when its product goes away', async () => {
    const sliderId = await live(slide(ONE, toProduct), slide(TWO));
    products = new Set();
    expect((await value(view(sliderId))).slides[ONE]).toEqual({
      on: true,
      link: 'product-not-live',
      site: 'link-problem',
    });
    expect((await list()).items[0]?.slides).toEqual({ total: 2, live: 1 });
  });

  it('pauses and resumes at once, without a version; the same again changes nothing', async () => {
    const sliderId = await live(slide(ONE));
    const paused = await value(pause(sliderId));
    expect(paused).toMatchObject({ status: 'paused', pausedAt: T0, version: 3 });
    expect((await list()).items[0]?.slides.live).toBe(0);
    await value(pause(sliderId));
    // A publish keeps it paused.
    await value(save(sliderId, 3, slider(slide(TWO))));
    expect((await value(publish(sliderId, 4))).status).toBe('paused');
    expect((await value(resume(sliderId))).status).toBe('published');
    expect(steps()).toEqual(['paused', 'draft-saved', 'published', 'resumed']);
    const { id: draft } = await value(create());
    expect(await codeOf(pause(draft))).toBe('storefront.slider-not-published');
  });

  it('turns a slide off and on at once; publishes and restores keep the switch', async () => {
    const sliderId = await live(slide(ONE), slide(TWO));
    const off = await value(turnOff(sliderId, ONE));
    expect(off.slides[ONE]).toMatchObject({ on: false, site: 'off' });
    expect(off.version).toBe(3);
    await value(turnOff(sliderId, ONE));
    await value(save(sliderId, 3, slider(slide(ONE, { headline: 'New' }), slide(TWO))));
    expect((await value(publish(sliderId, 4))).slides[ONE]).toMatchObject({ site: 'off' });
    await value(
      change(RestoreStorefrontSliderVersion, sliderId, { expectedVersion: 5, version: 3 }),
    );
    expect((await value(publish(sliderId, 6))).slides[ONE]).toMatchObject({ site: 'off' });
    expect((await value(turnOn(sliderId, ONE))).slides[ONE]).toMatchObject({ site: 'live' });
    expect(steps().filter((step) => step === 'slide-switched')).toHaveLength(2);
    // A slide that left the published version loses its switch.
    await value(turnOff(sliderId, ONE));
    await value(save(sliderId, 7, slider(slide(TWO))));
    await value(publish(sliderId, 8));
    expect(store.rows.get(sliderId)?.off.size).toBe(0);
  });

  it('turns a slide on only while its link is live and there is room', async () => {
    const sliderId = await live(slide(ONE, toProduct));
    await value(turnOff(sliderId, ONE));
    products = new Set();
    expect(await codeOf(turnOn(sliderId, ONE))).toBe('storefront.slider-slide-link');
    products = null;
    expect(await codeOf(turnOn(sliderId, ONE))).toBe('access.unavailable');
    products = new Set([LAMB]);
    const rest = Array.from({ length: SLIDER_LIMITS.live }, (_, n) => slide(id(n + 2)));
    await value(save(sliderId, 3, slider(slide(ONE, toProduct), ...rest)));
    await value(publish(sliderId, 4));
    expect(await codeOf(turnOn(sliderId, ONE))).toBe('storefront.slider-too-many-live');
    // Another publish while the link is asked: the admin looks again.
    meanwhile = async () => {
      await value(save(sliderId, 5, slider(slide(ONE, toProduct))));
      await value(publish(sliderId, 6));
    };
    expect(await codeOf(turnOn(sliderId, ONE))).toBe('storefront.conflict');
    expect((await value(turnOn(sliderId, ONE))).slides[ONE]?.on).toBe(true);
  });

  it('publishes an offer slide only while its offer can still run (PR 1.5)', async () => {
    const { id: sliderId } = await value(create());
    await value(save(sliderId, 1, slider(slide(ONE, followsOffer), slide(TWO))));
    // No answer: never a guess.
    expect(await codeOf(publish(sliderId, 2))).toBe('access.unavailable');
    offers.set(OFFER_KEY, { status: 'missing' });
    expect((await refusal(publish(sliderId, 2))).fields).toEqual([
      { path: 'slides[0].when.offer', code: 'offer-missing' },
    ]);
    offers.set(OFFER_KEY, offer({ endsAt: T0 }));
    expect((await refusal(publish(sliderId, 2))).fields).toEqual([
      { path: 'slides[0].when.offer', code: 'offer-ended' },
    ]);
    // Held (the GST ruling) is allowed: the slide waits, and the panel says why.
    const currency = code === 'AU' ? 'AUD' : 'ZZD';
    const price = { amount: 1250n, currency };
    offers.set(
      OFFER_KEY,
      offer({
        standing: 'held',
        heldBy: 'tax-ruling',
        line: { kind: 'price', price, was: null, from: true, taxInclusive: true },
      }),
    );
    const shown = await value(publish(sliderId, 2));
    // The panel's answer is JSON: amounts travel as decimal strings, never as bigints.
    const wire = JSON.parse(JSON.stringify(shown)) as {
      offers: Record<string, { line: { price: unknown } }>;
    };
    expect(wire.offers[OFFER_KEY]?.line.price).toEqual({
      amount: '1250',
      currency,
    });
    expect(shown.slides[ONE]?.site).toBe('offer-held');
    expect(shown.slides[TWO]?.site).toBe('live');
    expect(shown.offers[OFFER_KEY]).toMatchObject({
      status: 'found',
      state: 'held',
      heldBy: 'tax-ruling',
      label: 'Boxing Day fruit',
    });
    offers.set(OFFER_KEY, offer({ startsAt: T0.add({ hours: 2 }) }));
    expect((await value(view(sliderId))).slides[ONE]?.site).toBe('scheduled');
    expect((await list()).items[0]?.slides.live).toBe(1);
  });

  it('publishes past an ended offer only when its slide is off, and turns it on only while it runs', async () => {
    offers.set(OFFER_KEY, offer());
    const sliderId = await live(slide(ONE, followsOffer), slide(TWO));
    await value(turnOff(sliderId, ONE));
    offers.set(OFFER_KEY, offer({ standing: 'ended' }));
    await value(
      save(sliderId, 3, slider(slide(ONE, followsOffer), slide(TWO, { headline: 'New' }))),
    );
    expect((await value(publish(sliderId, 4))).slides[ONE]?.site).toBe('off');
    expect(await codeOf(turnOn(sliderId, ONE))).toBe('storefront.slider-slide-offer');
    offers.delete(OFFER_KEY);
    expect(await codeOf(turnOn(sliderId, ONE))).toBe('access.unavailable');
    offers.set(OFFER_KEY, offer({ standing: 'waiting' }));
    expect((await value(turnOn(sliderId, ONE))).slides[ONE]?.site).toBe('offer-waiting');
  });

  it('switches only a slide that is published', async () => {
    const sliderId = await live(slide(ONE));
    await value(save(sliderId, 3, slider(slide(ONE), slide(TWO))));
    for (const slideId of [TWO, 'x', undefined, { a: 1 }]) {
      expect(await codeOf(turnOff(sliderId, slideId))).toBe('storefront.slider-slide-not-found');
      expect(await codeOf(turnOn(sliderId, slideId))).toBe('storefront.slider-slide-not-found');
    }
  });

  it('archives only a slider that buyers do not see', async () => {
    const sliderId = await live(slide(ONE));
    const archive = () => change(ArchiveStorefrontSlider, sliderId, { expectedVersion: 3 }, editor);
    expect(await codeOf(archive())).toBe('storefront.slider-live');
    await value(pause(sliderId));
    await value(archive());
    expect(await codeOf(view(sliderId))).toBe('storefront.slider-not-found');
    expect((await list()).items).toEqual([]);
    expect(audit.at(-1)).toMatchObject({ before: { version: 3, published: true } });
  });

  it('copies a working copy with new slide ids', async () => {
    const sliderId = await live(slide(ONE), slide(TWO));
    const copy = await value(create({ kind: 'copy', sliderId }, editor, 'Copy'));
    expect(copy).toMatchObject({ name: 'Copy', version: 1, status: 'draft' });
    const ids = copy.draft.document.slides.map((entry) => entry.id);
    expect(new Set([...ids, ONE, TWO]).size).toBe(4);
    expect(copy.draft.document.slides[0]?.headline).toBe('Eid table');
  });

  it('converts a row of tiles into a Cards draft that looks the same', async () => {
    const tiles = {
      view: 'row',
      items: [
        {
          title: 'Lamb',
          image: { ref: IMAGE, alt: 'Lamb chops' },
          tone: 'tint',
          href: `/p/lamb-${LAMB}`,
        },
        { title: 'Green Valley', tone: 'brand', href: '/s/green-valley' },
        {
          title: 'Elsewhere',
          image: { ref: 'pattern-dots', alt: 'Dots' },
          tone: 'tint',
          href: 'https://example.com/a',
        },
        { title: 'Gone store', tone: 'tint', href: '/s/closed-store' },
      ],
    };
    const made = await value(create({ kind: 'tiles', tiles }, editor, 'Home: Tiles'));
    expect(made).toMatchObject({ name: 'Home: Tiles', version: 1, status: 'draft' });
    const document = made.draft.document;
    expect(document).toMatchObject({
      view: 'cards',
      fallbackSlideId: null,
      display: {
        cardsPerView: 6,
        cardShape: 'portrait',
        autoplay: 'off',
        title: null,
        seeAll: null,
      },
    });
    expect(
      document.slides.map(({ headline, background, picture, target, style, buttonLabel }) => ({
        headline,
        background,
        picture,
        target,
        style,
        buttonLabel,
      })),
    ).toEqual([
      {
        headline: 'Lamb',
        background: 'soft',
        picture: { ref: IMAGE, alt: null, focus: { x: 50, y: 50 }, phone: null, languages: [] },
        target: { kind: 'product', id: LAMB },
        style: 'beside',
        buttonLabel: null,
      },
      {
        headline: 'Green Valley',
        background: 'brand',
        picture: null,
        target: { kind: 'seller', id: STORE },
        style: 'beside',
        buttonLabel: null,
      },
      // An outside link and a store that is gone leave the card without a link.
      {
        headline: 'Elsewhere',
        background: 'soft',
        picture: {
          ref: 'pattern-dots',
          alt: null,
          focus: { x: 50, y: 50 },
          phone: null,
          languages: [],
        },
        target: null,
        style: 'beside',
        buttonLabel: null,
      },
      {
        headline: 'Gone store',
        background: 'soft',
        picture: null,
        target: null,
        style: 'beside',
        buttonLabel: null,
      },
    ]);
    expect(new Set(document.slides.map((entry) => entry.id)).size).toBe(4);
    expect(audit.at(-1)).toMatchObject({
      action: 'storefront.slider.created',
      after: { start: 'tiles', slideCount: 4 },
    });
    // The draft saves and publishes like any other slider.
    expect(made.missing).toEqual([]);
  });

  it('takes the body the page editor sends (one fixture for both sides)', async () => {
    const body = JSON.parse(
      readFileSync(
        join(process.cwd(), '../../test/fixtures/tiles-slider-create-body.json'),
        'utf8',
      ),
    ) as { name: string; start: unknown };
    const made = await value(create(body.start, editor, body.name));
    expect(made.draft.document.slides.map((entry) => entry.target)).toEqual([
      { kind: 'seller', id: STORE },
      null,
    ]);
  });

  it('checks the tiles of a conversion by the page module rules', async () => {
    const tile = (over: Record<string, unknown> = {}) => ({
      title: 'Lamb',
      tone: 'tint',
      href: '/deals',
      ...over,
    });
    expect(
      (await refusal(create({ kind: 'tiles', tiles: { view: 'row', items: [tile()] } }))).fields,
    ).toEqual([{ path: 'start.tiles.items', code: 'count' }]);
    expect((await refusal(create({ kind: 'tiles' }))).fields).toEqual([
      { path: 'start.tiles', code: 'required' },
    ]);
    expect(
      (await refusal(create({ kind: 'empty', tiles: { view: 'row', items: [tile(), tile()] } })))
        .fields,
    ).toEqual([{ path: 'start.tiles', code: 'unknown-field' }]);
    // A picture that is not of this Market's library is refused where the tile names it.
    const stranger = id<'SlideImage'>(0x5f);
    expect(
      (
        await refusal(
          create({
            kind: 'tiles',
            tiles: {
              view: 'row',
              items: [tile(), tile({ image: { ref: stranger, alt: 'Lamb' } })],
            },
          }),
        )
      ).fields,
    ).toEqual([{ path: 'start.tiles.items[1].image.ref', code: 'not-found' }]);
    expect(store.rows.size).toBe(0);
  });

  it('checks the inputs of a create, a rename and a restore', async () => {
    expect((await refusal(create({ kind: 'copy' }))).fields).toEqual([
      { path: 'start.sliderId', code: 'required' },
    ]);
    expect((await refusal(create({ kind: 'empty', sliderId: ONE }))).fields).toEqual([
      { path: 'start.sliderId', code: 'unknown-field' },
    ]);
    expect(await codeOf(create({ kind: 'copy', sliderId: ONE }))).toBe(
      'storefront.slider-not-found',
    );
    const sliderId = await live(slide(ONE));
    const rename = (name: unknown) => change(RenameStorefrontSlider, sliderId, { name }, editor);
    expect(await codeOf(rename(''))).toBe('validation.failed');
    expect(await value(rename('Summer'))).toMatchObject({ name: 'Summer', version: 3 });
    await value(rename('Summer'));
    expect(steps()).toEqual(['renamed']);
    // Only a published version can be restored.
    for (const version of [2, 9]) {
      expect(
        await codeOf(
          change(RestoreStorefrontSliderVersion, sliderId, { expectedVersion: 3, version }),
        ),
      ).toBe('storefront.version-not-found');
    }
  });

  it('holds the limits of a Market and of a slider', async () => {
    const { id: sliderId } = await value(create());
    const row = store.rows.get(sliderId)!;
    row.slider = { ...row.slider, version: SLIDER_LIMITS.versions - 1 };
    expect(await codeOf(save(sliderId, SLIDER_LIMITS.versions - 1, slider(slide(ONE))))).toBe(
      'storefront.slider-version-limit',
    );
    for (let n = 1; n < SLIDER_LIMITS.sliders; n += 1) await value(create());
    expect(await codeOf(create())).toBe('storefront.sliders-full');
  });

  it('gives each step to its own key', async () => {
    const sliderId = await live(slide(ONE));
    const body = { expectedVersion: 3 };
    for (const refused of [
      create(undefined, reader),
      save(sliderId, 3, slider(), pauser),
      change(SubmitStorefrontSlider, sliderId, body, reader),
      change(RenameStorefrontSlider, sliderId, { name: 'X' }, pauser),
      change(RestoreStorefrontSliderVersion, sliderId, { ...body, version: 3 }, pauser),
      change(ArchiveStorefrontSlider, sliderId, body, pauser),
      publish(sliderId, 3, editor),
      pause(sliderId, editor),
      resume(sliderId, pauser),
      turnOff(sliderId, ONE, editor),
      turnOn(sliderId, ONE, pauser),
    ]) {
      expect(await codeOf(refused)).toBe('access.denied');
    }
    expect(audit).toEqual([]);
  });

  it('never finds a slider of another Market', async () => {
    const sliderId = await live(slide(ONE));
    for (const refused of [
      view(sliderId, stranger),
      save(sliderId, 3, slider(), stranger),
      publish(sliderId, 3, stranger),
      pause(sliderId, stranger),
      turnOff(sliderId, ONE, stranger),
      turnOn(sliderId, ONE, stranger),
      create({ kind: 'copy', sliderId }, stranger),
    ]) {
      expect(['storefront.slider-not-found', 'storefront.slider-slide-not-found']).toContain(
        await codeOf(refused),
      );
    }
    expect((await list(stranger)).items).toEqual([]);
  });
  // ---- 4.2: translation, warnings and the bell, a slider file ----

  const system = testCallContext(market, 'system', 'sliders-system-0001');
  const sync = (sliderId: unknown) =>
    new SyncStorefrontSliderTexts(gate, deps).execute(system, { sliderId }) as Promise<Answer>;
  const check = () =>
    new CheckStorefrontSliderHealth(gate, deps).execute(system, {}) as Promise<Answer>;
  const prefix = (sliderId: string) => `page.s-${sliderId}.`;
  /** A published page that shows the slider (`enabled: false`: holds it switched off). */
  const showOnPage = (sliderId: string, enabled = true) => {
    const row: SliderPlacementRow = {
      sliderId: sliderId as Id<'StorefrontSlider'>,
      pageVersionId: id<'StorefrontPageVersion'>(0x9a),
      versionState: 'published',
      slotKey: 'top',
      placementId: 'p1',
      sortOrder: 0,
      enabled,
    };
    store.placements.set(`${market.marketId}|${id<'StorefrontPage'>(0x9b)}`, [row]);
  };
  const endingIn = (hours: number) => ({
    when: { kind: 'dates', startsAt: null, endsAt: T0.add({ hours }).toString() },
  });
  const textEvents = () =>
    events
      .filter((event) => event.type === 'storefront.slider-texts-changed.v1')
      .map((event) => [event.aggregateId, event.aggregateVersion]);
  const rung = () =>
    events
      .filter((event) => event.type === 'storefront.slider-alert.v1')
      .map((event) => [event.aggregateId, event.aggregateVersion, event.payload]);

  it('sends the words buyers see to translation when a version is published or archived', async () => {
    const { id: sliderId } = await value(create());
    await value(
      save(
        sliderId,
        1,
        slider(
          slide(ONE, {
            label: 'New',
            text: "Lamb {fresh} isn't far",
            buttonLabel: 'Shop',
            ...toProduct,
          }),
          slide(TWO, {
            style: 'picture-only',
            headline: null,
            picture: {
              ref: IMAGE,
              alt: 'Dates on a plate',
              focus: { x: 50, y: 50 },
              phone: null,
              languages: [],
            },
          }),
        ),
      ),
    );
    expect(textEvents()).toEqual([]);
    await value(publish(sliderId, 2));
    expect(textEvents()).toEqual([[sliderId, 3]]);

    expect(await value(sync(sliderId))).toEqual({
      code: 'storefront.slider-texts-synced',
      texts: 5,
    });
    const keys = (synced?.get(prefix(sliderId)) ?? []).map((text) => [text.key, text.english]);
    expect(keys).toEqual(
      expect.arrayContaining([
        [`${prefix(sliderId)}${ONE}.label`, 'New'],
        [`${prefix(sliderId)}${ONE}.headline`, 'Eid table'],
        [`${prefix(sliderId)}${ONE}.text`, "Lamb '{'fresh'}' isn''t far"],
        [`${prefix(sliderId)}${ONE}.button`, 'Shop'],
        [`${prefix(sliderId)}${TWO}.alt`, 'Dates on a plate'],
      ]),
    );
    expect(keys).toHaveLength(5);

    // A draft change is not sent; the published words stay.
    await value(save(sliderId, 3, slider(slide(ONE, { headline: 'Draft words' }))));
    await value(sync(sliderId));
    expect(keys.some(([, english]) => english === 'Draft words')).toBe(false);
    expect(synced?.get(prefix(sliderId))).toHaveLength(5);

    await value(pause(sliderId));
    const { version } = await value(view(sliderId));
    await value(change(ArchiveStorefrontSlider, sliderId, { expectedVersion: version }, editor));
    expect(textEvents()).toEqual([
      [sliderId, 3],
      [sliderId, version + 1],
    ]);
    expect(await value(sync(sliderId))).toEqual({
      code: 'storefront.slider-texts-synced',
      texts: 0,
    });
    expect(synced?.get(prefix(sliderId))).toEqual([]);
  });

  it('skips a slider never published, and reports a refusal of the languages module', async () => {
    const { id: sliderId } = await value(create());
    expect(await value(sync(sliderId))).toEqual({ code: 'storefront.slider-texts-skipped' });
    expect(await value(sync('not-an-id'))).toEqual({ code: 'storefront.slider-texts-skipped' });
    expect(synced?.size).toBe(0);
    const shown = await live(slide(ONE));
    synced = null;
    expect(await codeOf(sync(shown))).toBe('storefront.slider-translation-refused');
    expect(await codeOf(run(SyncStorefrontSliderTexts as never, admin, { sliderId: shown }))).toBe(
      'access.denied',
    );
  });

  it('warns about a slider with no live slide, a broken link and a slide ending soon', async () => {
    const sliderId = await live(slide(ONE, toProduct), slide(TWO, endingIn(24)));
    // The editor warns before the slider is on a page too.
    expect((await value(view(sliderId))).warnings).toEqual([
      { code: 'ending-soon', slideId: TWO, endsAt: T0.add({ hours: 24 }).toString() },
    ]);
    showOnPage(sliderId);
    products = new Set();
    expect((await value(view(sliderId))).warnings).toEqual([
      { code: 'link-broken', slideId: ONE },
      { code: 'ending-soon', slideId: TWO, endsAt: T0.add({ hours: 24 }).toString() },
    ]);
    expect((await list()).items[0]).toMatchObject({ warnings: 2 });

    // Switched off, a broken slide is no longer a warning; no live slide is.
    await value(turnOff(sliderId, ONE));
    await value(turnOff(sliderId, TWO));
    expect((await value(view(sliderId))).warnings).toEqual([{ code: 'no-live-slide' }]);

    // "No live slide" counts only on a page that shows the slider; paused, nothing counts.
    showOnPage(sliderId, false);
    expect((await value(view(sliderId))).warnings).toEqual([]);
    showOnPage(sliderId);
    await value(pause(sliderId));
    expect((await value(view(sliderId))).warnings).toEqual([]);
    expect((await list()).items[0]).toMatchObject({ warnings: 0 });
  });

  it('rings the bell once for each new warning of a slider shown on a page', async () => {
    const sliderId = await live(slide(ONE, toProduct), slide(TWO, endingIn(24)));
    const stream = sliderAlertStreamId(market, sliderId);
    expect(await value(check())).toEqual({ checked: 1, alerts: 0 });
    showOnPage(sliderId);
    expect(await value(check())).toEqual({ checked: 1, alerts: 1 });
    expect(await value(check())).toEqual({ checked: 1, alerts: 0 });
    expect(rung()).toEqual([[stream, 1, { sliderId, alert: 'ending-soon' }]]);

    // Owners that do not answer: the slider waits for the next hour.
    products = null;
    expect(await value(check())).toEqual({ checked: 1, alerts: 0 });
    products = new Set();
    expect(await value(check())).toEqual({ checked: 1, alerts: 1 });
    expect(rung().at(-1)).toEqual([stream, 2, { sliderId, alert: 'link-broken' }]);

    // Fixed, then broken again: it rings again.
    products = new Set([LAMB]);
    await value(check());
    products = new Set();
    expect(await value(check())).toEqual({ checked: 1, alerts: 1 });
    expect(rung().map(([, version]) => version)).toEqual([1, 2, 3]);
    expect(await codeOf(run(CheckStorefrontSliderHealth as never, admin, {}))).toBe(
      'access.denied',
    );
  });

  it('warns and rings once for a slide without a phone picture, by what the library holds', async () => {
    const withPicture = (ref: string) => ({
      picture: { ref, alt: null, focus: { x: 50, y: 50 }, phone: null, languages: [] },
    });
    // The second slide's upload has its own tall size, which phones show.
    const sliderId = await live(slide(ONE, withPicture(IMAGE)), slide(TWO, withPicture(TALL)));
    expect((await value(view(sliderId))).warnings).toEqual([
      { code: 'no-phone-picture', slideId: ONE },
    ]);
    expect((await list()).items[0]).toMatchObject({ warnings: 1 });
    showOnPage(sliderId);
    expect(await value(check())).toEqual({ checked: 1, alerts: 1 });
    expect(await value(check())).toEqual({ checked: 1, alerts: 0 });
    expect(rung().map(([, , payload]) => payload)).toEqual([
      { sliderId, alert: 'no-phone-picture' },
    ]);
  });

  it('waits for the owner of an offer before it rings for a slider that follows one', async () => {
    offers.set(OFFER_KEY, offer({ endsAt: T0.add({ hours: 24 }) }));
    const sliderId = await live(slide(ONE, followsOffer));
    showOnPage(sliderId);
    // Live with its offer; the offer's own end is the slide's, never "ending soon" by dates.
    expect((await value(view(sliderId))).warnings).toEqual([]);
    offers.delete(OFFER_KEY);
    expect(await value(check())).toEqual({ checked: 1, alerts: 0 });
    expect(store.health.size).toBe(0);
    offers.set(OFFER_KEY, offer({ standing: 'ended' }));
    expect(await value(check())).toEqual({ checked: 1, alerts: 1 });
    expect(rung().at(-1)?.[2]).toEqual({ sliderId, alert: 'no-live-slide' });
  });

  it('starts a slider from a slider file with new ids and without unknown pictures', async () => {
    const foreign = id<'SlideImage'>(0x5f);
    const document = slider(
      slide(ONE, toProduct),
      slide(TWO, {
        style: 'picture-only',
        headline: null,
        picture: {
          ref: foreign,
          alt: 'Their picture',
          focus: { x: 50, y: 50 },
          phone: null,
          languages: [],
        },
      }),
      slide(id<'StorefrontSlide'>(3), {
        picture: {
          ref: IMAGE,
          alt: 'Ours',
          focus: { x: 50, y: 50 },
          phone: { ref: foreign, focus: { x: 50, y: 50 } },
          languages: [],
        },
      }),
    );
    const made = await value(create({ kind: 'file', document }, editor, 'From AU'));
    expect(made).toMatchObject({ name: 'From AU', version: 1, status: 'draft' });
    const slides = made.draft.document.slides;
    expect(slides.map((entry) => entry.id)).not.toContain(ONE);
    expect(slides[0]).toMatchObject({ headline: 'Eid table', target: toProduct.target });
    expect(slides[1]?.picture).toBeNull();
    // A phone picture this Market does not have is dropped; the main picture stays.
    expect(slides[2]?.picture).toMatchObject({ ref: IMAGE, phone: null });
    expect(audit.at(-1)).toMatchObject({ after: { start: 'file' } });

    expect((await refusal(create({ kind: 'file' }))).fields).toEqual([
      { path: 'start.document', code: 'required' },
    ]);
    expect(await codeOf(create({ kind: 'file', document: { slides: 'x' } }))).toBe(
      'validation.failed',
    );
  });

  describe('the super list and the Schedule (PR 3.1)', () => {
    type Page = {
      items: { id: string; name: string; status: string; onPage: boolean; nextChange: unknown }[];
      total: number | null;
    };
    const page = (query: Record<string, unknown> = {}, context = reader) =>
      run(ListStorefrontSliderPage, context, { query });
    const weekly = {
      when: {
        kind: 'weekly',
        days: [1, 2, 3, 4, 5, 6, 7],
        from: '18:00',
        to: '22:00',
        startsAt: null,
        endsAt: null,
      },
    };
    const library = async () => {
      deps = { ...deps, zones: { zoneOf: () => 'Australia/Brisbane' } };
      const evening = await live(slide(ONE, { headline: 'Iftar boxes', ...weekly }));
      await value(run(RenameStorefrontSlider, admin, { id: evening, body: { name: 'Evening' } }));
      const always = await live(slide(TWO, { headline: 'Dates and honey' }));
      await value(run(RenameStorefrontSlider, admin, { id: always, body: { name: 'Always' } }));
      const { id: draft } = await value(create({ kind: 'empty' }, editor, 'Draft one'));
      const stopped = await live(slide(id<'StorefrontSlide'>(3), { headline: 'Old' }));
      await value(run(RenameStorefrontSlider, admin, { id: stopped, body: { name: 'Stopped' } }));
      await value(pause(stopped));
      return { evening, always, draft, stopped };
    };

    it('lists, searches the words of the slides, counts the views and sorts', async () => {
      const ids = await library();
      const all = await value<Page>(page({ sort: 'name', paging: 'pages' }));
      expect(all.items.map((row) => row.name)).toEqual([
        'Always',
        'Draft one',
        'Evening',
        'Stopped',
      ]);
      expect(all.total).toBe(4);
      // Brisbane 10:00: the weekly slide waits for 18:00, its start is the next change.
      expect(all.items.find((row) => row.id === ids.evening)?.nextChange).toMatchObject({
        starts: 1,
        ends: 0,
      });
      // Rows with no change in 30 days come last in both directions.
      for (const direction of ['asc', 'desc']) {
        const next = await value<Page>(page({ sort: 'next', direction }));
        expect(next.items[0]?.id).toBe(ids.evening);
      }
      // The counts and the library never work out the next change.
      const whole = await value<{ items: { nextChange: unknown }[] }>(
        run(ListStorefrontSliders, reader),
      );
      expect(whole.items.every((row) => row.nextChange === null)).toBe(true);
      const found = await value<Page>(page({ q: 'iftar' }));
      expect(found.items.map((row) => row.id)).toEqual([ids.evening]);
      expect((await value<Page>(page({ view: 'paused' }))).items.map((row) => row.id)).toEqual([
        ids.stopped,
      ]);
      expect((await value<Page>(page({ used: 'used' }))).items).toEqual([]);
      expect(await value(run(CountStorefrontSliders, reader, { query: {} }))).toEqual({
        all: 4,
        live: 2,
        'needs-attention': expect.any(Number) as number,
        draft: 1,
        paused: 1,
      });
      expect((await refusal(page({ view: 'gone', other: 'x' }))).fields).toEqual([
        { path: 'other', code: 'unknown-field' },
      ]);
      expect((await refusal(page({ view: 'gone' }))).fields).toEqual([
        { path: 'view', code: 'value' },
      ]);
      // Another Market sees none of these sliders.
      expect((await value<Page>(page({}, stranger))).items).toEqual([]);
    });

    it('exports what the view matches or the chosen rows', async () => {
      const ids = await library();
      const exportDeps = { ...deps, sheetWriter: new ExceljsSheetWriter() };
      const file = await (new ExportStorefrontSliders(gate, exportDeps).execute(reader, {
        query: { format: 'csv', columns: 'slides,page', view: 'live', sort: 'name' },
      }) as Promise<Answer>);
      if (!file.ok) throw new Error(JSON.stringify(file.error));
      const exported = file.value as { filename: string; chunks: AsyncIterable<string> };
      let text = '';
      for await (const chunk of exported.chunks) text += chunk;
      const lines = text.trim().split(/\r?\n/u);
      expect(lines[0]).toContain(
        'Slider ID,Name,View,Status,Needs attention,Slides,Slides live now,On a page',
      );
      expect(lines.slice(1).map((line) => line.split(',')[1])).toEqual(['Always', 'Evening']);
      expect(exported.filename).toMatch(/^sliders-\d{4}-\d{2}-\d{2}\.csv$/u);

      const chosen = await (new ExportStorefrontSliders(gate, exportDeps).execute(reader, {
        query: { format: 'csv', ids: ids.draft },
      }) as Promise<Answer>);
      if (!chosen.ok) throw new Error(JSON.stringify(chosen.error));
      let picked = '';
      for await (const chunk of (chosen.value as { chunks: AsyncIterable<string> }).chunks) {
        picked += chunk;
      }
      expect(picked.trim().split(/\r?\n/u)).toHaveLength(2);
    });

    it('draws 30 days of the published sliders in the Market zone', async () => {
      const ids = await library();
      const schedule = await value<{
        from: Temporal.Instant;
        timeZone: string;
        sliders: { id: string; paused: boolean; slides: { spans: unknown[] }[] }[];
      }>(run(ViewStorefrontSliderSchedule, reader, {}));
      expect(schedule.timeZone).toBe('Australia/Brisbane');
      // The day starts at midnight in Brisbane (UTC+10).
      expect(schedule.from.toString()).toBe('2026-12-22T14:00:00Z');
      expect(schedule.sliders.map((row) => row.id).sort()).toEqual(
        [ids.always, ids.evening, ids.stopped].sort(),
      );
      const evening = schedule.sliders.find((row) => row.id === ids.evening)!;
      expect(evening.slides[0]!.spans).toHaveLength(30);
      expect(schedule.sliders.find((row) => row.id === ids.stopped)?.paused).toBe(true);
      expect(
        await codeOf(run(ViewStorefrontSliderSchedule, actorIn(market, id<'Account'>(0x01)), {})),
      ).toBe('access.denied');
    });
  });
});
