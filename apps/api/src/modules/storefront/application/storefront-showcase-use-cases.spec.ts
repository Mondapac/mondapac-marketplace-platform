import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingOutbox } from '../../../../test/support/catalog-tag-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  STOREFRONT_SHOWCASE_EDIT,
  STOREFRONT_SHOWCASE_PAUSE,
  STOREFRONT_SHOWCASE_PUBLISH,
  STOREFRONT_SHOWCASE_READ,
} from '../contracts/permissions';
import { STOREFRONT_AUDIT_ACTIONS } from '../domain/audit';
import { defaultConfig, storedConfig } from '../domain/showcases';
import { UNREADABLE_RECURRENCE } from '../domain/showcase-recurrence';
import { showcaseRef } from './campaign-display';
import { MemoryCampaignDisplay } from './memory-campaign-display';
import type { ShowcaseDetailView } from './showcase-flow';
import type { ShowcaseCounts, ShowcaseListPage } from './showcase-list-flow';
import type { StorefrontDependencies } from './storefront-dependencies';
import { InMemoryShowcases } from './testing/in-memory-showcases';
import { ArchiveStorefrontShowcase } from './use-cases/archive-showcase.use-case';
import { ChangeStorefrontShowcaseWindow } from './use-cases/change-showcase-window.use-case';
import { CountStorefrontShowcases } from './use-cases/count-showcases.use-case';
import { CreateStorefrontShowcase } from './use-cases/create-showcase.use-case';
import { DuplicateStorefrontShowcase } from './use-cases/duplicate-showcase.use-case';
import { ExportStorefrontShowcases } from './use-cases/export-showcases.use-case';
import { ListStorefrontShowcases } from './use-cases/list-showcases.use-case';
import { PauseStorefrontShowcase } from './use-cases/pause-showcase.use-case';
import { PublishStorefrontShowcase } from './use-cases/publish-showcase.use-case';
import { ResumeStorefrontShowcase } from './use-cases/resume-showcase.use-case';
import { UpdateStorefrontShowcaseDraft } from './use-cases/update-showcase-draft.use-case';
import { ViewStorefrontShowcase } from './use-cases/view-showcase.use-case';
import { LiveShowcasesToCheck } from './use-cases/live-showcases-to-check.use-case';
import { RecordShowcaseHealth } from './use-cases/record-showcase-health.use-case';
import { ViewLiveShowcasesSystem } from './use-cases/view-live-showcases-system.use-case';
import { ViewHandPickedProducts } from './use-cases/view-hand-picked-products.use-case';
import { ViewHandPickedProductsSystem } from './use-cases/view-hand-picked-products-system.use-case';
import type { HandPickedProducts } from '../contracts/storefront.facade';
import { ViewLiveShowcases, type LiveShowcase } from './use-cases/view-live-showcases.use-case';
import { SyncShowcaseTexts } from './use-cases/sync-showcase-texts.use-case';

// The showcase use cases in memory on both Market fixtures, behind a gate that grants each actor
// only its own keys (design v5, section 8): a reader sees the library; an editor creates, changes
// and copies; a pauser stops a live showcase at once; a platform admin publishes the draft they
// reviewed, resumes, changes a published window and archives. One Market never finds another's
// showcase. The page side (placements, the cap, the archive guard) is in storefront-use-cases.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-22T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const READER = id<'Account'>(0x5e);
const EDITOR = id<'Account'>(0xed);
const PAUSER = id<'Account'>(0xfa);
const ADMIN = id<'Account'>(0xad);
const PAGE = id<'StorefrontPage'>(0xd1);
const PAGE_VERSION = id<'StorefrontPageVersion'>(0xd2);
const ACTIONS = new Set<string>(STOREFRONT_AUDIT_ACTIONS.map((a) => a.action));
const KEYS = new Map<string, string[]>([
  [READER, [STOREFRONT_SHOWCASE_READ.key]],
  [EDITOR, [STOREFRONT_SHOWCASE_READ.key, STOREFRONT_SHOWCASE_EDIT.key]],
  [PAUSER, [STOREFRONT_SHOWCASE_READ.key, STOREFRONT_SHOWCASE_PAUSE.key]],
  [
    ADMIN,
    [
      STOREFRONT_SHOWCASE_READ.key,
      STOREFRONT_SHOWCASE_EDIT.key,
      STOREFRONT_SHOWCASE_PAUSE.key,
      STOREFRONT_SHOWCASE_PUBLISH.key,
    ],
  ],
]);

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
] as const)('storefront showcases in market %s (other market %s)', (code, otherCode) => {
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
      `sc-${accountId.slice(-4)}-${target.marketId.toLowerCase()}-abcd`,
    );
  const reader = actorIn(market, READER);
  const editor = actorIn(market, EDITOR);
  const pauser = actorIn(market, PAUSER);
  const admin = actorIn(market, ADMIN);
  const otherAdmin = actorIn(otherMarket, ADMIN);
  const seller = actorIn(market, ADMIN, 'seller');

  let showcases: InMemoryShowcases;
  let audit: RecordingAudit;
  let deps: StorefrontDependencies;
  let blockedTerms: readonly string[];
  /** The fake claim vocabulary of the Market (a synthetic type), or down. */
  let claimTermsDown: boolean;
  let matchNothing: boolean;
  let claimCalls: number;
  let outbox: RecordingOutbox;
  /** The page syncs asked of languages, and its Reviewed texts by language (null: down). */
  let synced: { prefix: string; texts: readonly { key: string; english: string }[] }[];
  let translations: Record<string, Record<string, string>> | null;
  let translationReads: (readonly string[])[];
  beforeEach(() => {
    outbox = new RecordingOutbox();
    synced = [];
    translations = {};
    translationReads = [];
    clock.set(T0);
    blockedTerms = [];
    claimTermsDown = false;
    matchNothing = false;
    claimCalls = 0;
    showcases = new InMemoryShowcases();
    audit = new RecordingAudit();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      showcases,
      sliders: undefined as never,
      siteTargets: undefined as never,
      brands: undefined as never,
      claimTerms: {
        find: (_context: CallContext, texts: readonly string[]) => {
          claimCalls += 1;
          return Promise.resolve(
            claimTermsDown
              ? err({ code: 'claim-text.check-unavailable' as const })
              : ok(texts.map((text) => !matchNothing && /qorvane/iu.test(text))),
          );
        },
      },
      pages: undefined as never,
      slides: undefined as never,
      popups: undefined as never,
      targets: undefined as never,
      areas: undefined as never,
      offers: undefined as never,
      terms: undefined as never,
      links: undefined as never,
      blockedWords: { termsFor: () => blockedTerms },
      slideImages: undefined as never,
      imageProcessor: undefined as never,
      objectStore: undefined as never,
      audit,
      stepUp: undefined as never,
      outbox,
      pageTranslations: {
        reviewedKeys: () => Promise.resolve(null),
        sync: (_context, prefix, texts) => {
          synced.push({ prefix, texts });
          return Promise.resolve({ ok: true });
        },
        texts: () => Promise.reject(new Error('not used by showcases')),
        textsOf: (_context, language, prefixes) => {
          translationReads.push(prefixes);
          if (translations === null) return Promise.resolve(null);
          const all = translations[language];
          if (all === undefined) return Promise.resolve(null);
          return Promise.resolve(
            Object.fromEntries(
              Object.entries(all).filter(([key]) => prefixes.some((p) => key.startsWith(p))),
            ),
          );
        },
      },
      pageSeeds: undefined,
      zones: { zoneOf: (marketId) => markets.get(marketId).timezone },
      ids: new SequenceIdGenerator(clock),
      siteOffers: { describeMany: () => Promise.resolve(new Map()) },
      clock,
    };
  });

  type Answer =
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly error: unknown };
  type Runnable = new (
    g: typeof gate,
    d: StorefrontDependencies,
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
  const NOT_FOUND = { code: 'storefront.showcase-not-found' };

  const made = (content: 'product' | 'brand' | 'category' = 'product', name = 'Home deals') =>
    value<ShowcaseDetailView>(
      run(CreateStorefrontShowcase, editor, { internalName: `${name} ${code}`, content }),
    );
  const config = (overrides: Record<string, unknown> = {}) => ({
    ...storedConfig(defaultConfig('product')),
    ...overrides,
  });
  const saved = (showcase: string, body: Record<string, unknown>, context = editor) =>
    run(UpdateStorefrontShowcaseDraft, context, { showcase, body });
  /** What a publisher names: the draft they reviewed and when it was saved. */
  const review = (showcase: ShowcaseDetailView) => ({
    versionId: showcase.draft!.id,
    updatedAt: showcase.draft!.updatedAt.toString(),
  });
  const published = async (showcase: ShowcaseDetailView, context = admin) =>
    value<ShowcaseDetailView>(
      run(PublishStorefrontShowcase, context, { showcase: showcase.id, body: review(showcase) }),
    );
  const onPublishedPage = (showcase: string) =>
    showcases.replacePagePlacements(market, PAGE, [
      {
        showcaseId: showcase as Id<'StorefrontShowcase'>,
        pageVersionId: PAGE_VERSION,
        versionState: 'published',
        slotKey: 'main',
        placementId: 'p1',
        sortOrder: 0,
        enabled: true,
      },
    ]);

  describe('creating and changing the draft', () => {
    it('creates a showcase with the default draft of its content, audited', async () => {
      const showcase = await made('brand');
      expect(showcase).toMatchObject({
        content: 'brand',
        status: 'draft',
        hasDraft: true,
        live: null,
        startsAt: null,
        endsAt: null,
        usedOn: [],
      });
      expect(showcase.draft!.config).toEqual(defaultConfig('brand'));
      expect(showcase.draft!.versionNo).toBe(1);
      expect(audit.entries.map((e) => e.action)).toEqual(['storefront.showcase.create']);
    });

    it('changes the one draft in place until it is published, then starts the next version', async () => {
      const showcase = await made();
      const first = await value<ShowcaseDetailView>(
        saved(showcase.id, { config: config({ title: 'Summer picks', layout: 'grid' }) }),
      );
      expect(first.draft).toMatchObject({ id: showcase.draft!.id, versionNo: 1 });
      expect(first.draft!.config!.rows).toBe(1);
      const live = await published(first);
      expect(live).toMatchObject({ status: 'live', hasDraft: false, draft: null });
      expect(live.live!.publishedAt).toEqual(T0);
      const next = await value<ShowcaseDetailView>(
        saved(showcase.id, { config: config({ title: 'Autumn picks' }) }),
      );
      expect(next.draft!.versionNo).toBe(2);
      expect(next.live!.config!.title).toBe('Summer picks');
      expect(next.versions.map((v) => v.versionNo)).toEqual([2, 1]);
    });

    it('refuses a draft that breaks the settings schema, naming the fields', async () => {
      const showcase = await made();
      expect(
        await errorOf(
          saved(showcase.id, {
            config: config({ layout: 'ranked-list', source: { kind: 'new-arrivals' } }),
          }),
        ),
      ).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'config.layout', code: 'needs-bestsellers' }],
      });
    });

    it('marks fields with a site blocked word as a warning and saves the draft', async () => {
      blockedTerms = ['freebie'];
      const showcase = await made();
      const changed = await value<ShowcaseDetailView>(
        saved(showcase.id, { config: config({ title: 'Freebie corner' }) }),
      );
      expect(changed.blockedFields).toEqual(['config.title']);
    });

    it('takes the window with the draft only before the first publish', async () => {
      const showcase = await made();
      const window = { startsAt: T0.add({ hours: 1 }).toString(), endsAt: null };
      const withWindow = await value<ShowcaseDetailView>(
        saved(showcase.id, { config: config(), window }),
      );
      expect(withWindow.startsAt).toEqual(T0.add({ hours: 1 }));
      const live = await published(withWindow);
      expect(live.status).toBe('scheduled');
      expect(await errorOf(saved(showcase.id, { config: config(), window }))).toEqual({
        code: 'storefront.showcase-window-published',
      });
    });

    it('copies a showcase as a new draft named "Copy of", on no page and with no window', async () => {
      const showcase = await made();
      await value(saved(showcase.id, { config: config({ title: 'Picks' }), pinned: [id(0x77)] }));
      const copy = await value<ShowcaseDetailView>(
        run(DuplicateStorefrontShowcase, editor, { showcase: showcase.id }),
      );
      expect(copy.id).not.toBe(showcase.id);
      expect(copy.internalName).toBe(`Copy of Home deals ${code}`);
      expect(copy.draft!.config!.title).toBe('Picks');
      expect(copy.draft!.items.pinned).toEqual([id(0x77)]);
      expect(copy.usedOn).toEqual([]);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'storefront.showcase.create',
        after: { copied: true },
      });
    });
  });

  describe('publishing', () => {
    it('publishes only the draft the admin reviewed', async () => {
      const showcase = await made();
      expect(
        await errorOf(
          run(PublishStorefrontShowcase, admin, {
            showcase: showcase.id,
            body: { ...review(showcase), versionId: id(0x999) },
          }),
        ),
      ).toEqual({ code: 'storefront.showcase-draft-changed' });
      const live = await published(showcase);
      expect(
        await errorOf(
          run(PublishStorefrontShowcase, admin, {
            showcase: showcase.id,
            body: { versionId: live.live!.id, updatedAt: T0.toString() },
          }),
        ),
      ).toEqual({ code: 'storefront.showcase-no-draft' });
    });

    it('refuses a draft with a blocking check and names the checks', async () => {
      const showcase = await made();
      const claimed = await value<ShowcaseDetailView>(
        saved(showcase.id, { config: config({ title: 'Up to 40% off' }) }),
      );
      expect(claimed.checks[0]).toEqual({
        code: 'title-claims-percent',
        severity: 'block',
        path: 'config.title',
      });
      expect(
        await errorOf(
          run(PublishStorefrontShowcase, admin, {
            showcase: showcase.id,
            body: review(claimed),
          }),
        ),
      ).toEqual({
        code: 'storefront.showcase-checks-failed',
        checks: [{ code: 'title-claims-percent', severity: 'block', path: 'config.title' }],
      });
    });

    it('publishes a related source only while the showcase stands on the product page alone', async () => {
      // Related products design v2, section 7: the page side refuses the same placement.
      const showcase = await made();
      await onPublishedPage(showcase.id);
      const similar = await value<ShowcaseDetailView>(
        saved(showcase.id, { config: config({ source: { kind: 'similar' } }) }),
      );
      const check = { code: 'needs-product-page', severity: 'block', path: 'config.source.kind' };
      expect(similar.checks).toContainEqual(check);
      expect(
        await errorOf(
          run(PublishStorefrontShowcase, admin, { showcase: showcase.id, body: review(similar) }),
        ),
      ).toEqual({ code: 'storefront.showcase-checks-failed', checks: [check] });
      // Moved to the product page, it publishes.
      showcases.pages.set(PAGE, {
        pageKind: 'system',
        systemKey: 'product',
        slug: null,
        pageTitle: 'Product',
      });
      const onProduct = await value<ShowcaseDetailView>(
        run(ViewStorefrontShowcase, editor, { showcase: showcase.id }),
      );
      expect(onProduct.checks).not.toContainEqual(check);
      const live = await published(onProduct);
      expect(live.live!.config).toMatchObject({
        source: { kind: 'similar' },
        hideWhenSoldOut: false,
      });
    });

    it('refuses a save when the draft was saved by someone else since the editor loaded it', async () => {
      const showcase = await made();
      const loaded = showcase.draft!.updatedAt.toString();
      clock.set(T0.add({ minutes: 1 }));
      // The first editor saves what it loaded: allowed, and the draft's updatedAt moves on.
      const first = await value<ShowcaseDetailView>(
        saved(showcase.id, { config: config({ title: 'First' }), updatedAt: loaded }),
      );
      clock.set(T0.add({ minutes: 2 }));
      // The second editor still holds the old updatedAt: refused, nothing is overwritten.
      expect(
        await errorOf(
          saved(showcase.id, { config: config({ title: 'Second' }), updatedAt: loaded }),
        ),
      ).toEqual({ code: 'storefront.showcase-draft-changed' });
      expect(
        (
          await value<ShowcaseDetailView>(
            run(ViewStorefrontShowcase, editor, { showcase: showcase.id }),
          )
        ).draft!.config!.title,
      ).toBe('First');
      // With the updatedAt it just read, the second editor saves.
      await value(
        saved(showcase.id, {
          config: config({ title: 'Second' }),
          updatedAt: first.draft!.updatedAt.toString(),
        }),
      );
      // A save with no updatedAt keeps the old last-save-wins; a bad one is a field problem.
      await value(saved(showcase.id, { config: config({ title: 'Third' }) }));
      expect(
        await errorOf(saved(showcase.id, { config: config(), updatedAt: 'yesterday' })),
      ).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'updatedAt', code: 'format' }],
      });
    });

    it('checks the live version the editor loaded when there is no draft', async () => {
      const showcase = await made();
      const live = await published(
        await value<ShowcaseDetailView>(saved(showcase.id, { config: config({ title: 'Live' }) })),
      );
      const loaded = live.live!.updatedAt.toString();
      clock.set(T0.add({ minutes: 3 }));
      expect(
        await value(saved(showcase.id, { config: config({ title: 'Next' }), updatedAt: loaded })),
      ).toBeTruthy();
      // The draft exists now; a second editor that loaded the live version is behind it.
      clock.set(T0.add({ minutes: 5 }));
      expect(
        await errorOf(saved(showcase.id, { config: config({ title: 'Late' }), updatedAt: loaded })),
      ).toEqual({ code: 'storefront.showcase-draft-changed' });
    });

    it('refuses a draft saved again after the admin reviewed it', async () => {
      const showcase = await made();
      const seen = review(showcase);
      clock.set(T0.add({ minutes: 1 }));
      await value(saved(showcase.id, { config: config({ title: 'Changed' }) }));
      expect(
        await errorOf(run(PublishStorefrontShowcase, admin, { showcase: showcase.id, body: seen })),
      ).toEqual({ code: 'storefront.showcase-draft-changed' });
      expect(
        await errorOf(
          run(PublishStorefrontShowcase, admin, {
            showcase: showcase.id,
            body: { versionId: seen.versionId },
          }),
        ),
      ).toEqual({ code: 'validation.failed', fields: [{ path: 'updatedAt', code: 'format' }] });
    });

    it("blocks a title that names a certification, by the Market's claim terms", async () => {
      const showcase = await made();
      const claimed = await value<ShowcaseDetailView>(
        saved(showcase.id, { config: config({ subtitle: 'All Qorvane picks' }) }),
      );
      const blocked = {
        code: 'title-claims-certification',
        severity: 'block',
        path: 'config.subtitle',
      };
      expect(claimed.checks[0]).toEqual(blocked);
      expect(
        await errorOf(
          run(PublishStorefrontShowcase, admin, { showcase: showcase.id, body: review(claimed) }),
        ),
      ).toEqual({ code: 'storefront.showcase-checks-failed', checks: [blocked] });
    });

    it('refuses to publish while the claim check is unavailable (fail closed)', async () => {
      const showcase = await made();
      const titled = await value<ShowcaseDetailView>(
        saved(showcase.id, { config: config({ title: 'Summer picks' }) }),
      );
      claimTermsDown = true;
      const unavailable = { code: 'claim-check-unavailable', severity: 'block', path: 'config' };
      expect(
        await errorOf(
          run(PublishStorefrontShowcase, admin, { showcase: showcase.id, body: review(titled) }),
        ),
      ).toEqual({ code: 'storefront.showcase-checks-failed', checks: [unavailable] });
      claimTermsDown = false;
      expect((await published(titled)).status).toBe('live');
    });

    it('checks the live text again before it returns to buyers (resume, a new window)', async () => {
      const showcase = await made();
      const titled = await value<ShowcaseDetailView>(
        saved(showcase.id, { config: config({ title: 'Qorvane week' }) }),
      );
      matchNothing = true; // published while the terms did not yet hold the word
      await published(titled);
      await value(run(PauseStorefrontShowcase, pauser, { showcase: showcase.id }));
      matchNothing = false; // the Market's claim terms now name it
      const blocked = {
        code: 'title-claims-certification',
        severity: 'block',
        path: 'config.title',
      };
      const refused = { code: 'storefront.showcase-checks-failed', checks: [blocked] };
      expect(
        await errorOf(run(ResumeStorefrontShowcase, admin, { showcase: showcase.id })),
      ).toEqual(refused);
      const window = { startsAt: null, endsAt: null };
      expect(
        await errorOf(
          run(ChangeStorefrontShowcaseWindow, admin, { showcase: showcase.id, body: window }),
        ),
      ).toEqual(refused);
      claimTermsDown = true;
      expect(
        await errorOf(run(ResumeStorefrontShowcase, admin, { showcase: showcase.id })),
      ).toEqual({
        code: 'storefront.showcase-checks-failed',
        checks: [{ code: 'claim-check-unavailable', severity: 'block', path: 'config' }],
      });
    });

    it('asks the claim matcher only when the draft has a text', async () => {
      await made();
      expect(claimCalls).toBe(0);
    });

    it('needs the publish key; an editor or a pauser cannot publish', async () => {
      const showcase = await made();
      for (const context of [editor, pauser, reader]) {
        expect(
          await errorOf(
            run(PublishStorefrontShowcase, context, {
              showcase: showcase.id,
              body: review(showcase),
            }),
          ),
        ).toEqual(DENIED);
      }
    });

    it('raises the state counter on each change buyers see, so their cache key changes', async () => {
      const showcase = await made();
      await published(showcase);
      const counter = () => showcases.showcases.get(showcase.id)!.stateCounter;
      expect(counter()).toBe(1);
      await value(run(PauseStorefrontShowcase, pauser, { showcase: showcase.id }));
      expect(counter()).toBe(2);
      await value(run(ResumeStorefrontShowcase, admin, { showcase: showcase.id }));
      expect(counter()).toBe(3);
      await value(saved(showcase.id, { config: config({ title: 'Later' }) }));
      expect(counter()).toBe(3);
    });
  });

  describe('the buyer read of live showcases (search, phase 1 PR 3)', () => {
    const anonymous = () =>
      testCallContext(market, 'anonymous', `sc-anon-${code.toLowerCase()}-abcd`);
    const liveOf = (ids: readonly string[]) =>
      value<readonly LiveShowcase[]>(run(ViewLiveShowcases, anonymous(), { ids }));

    it('answers only live showcases inside their window, in the order asked, all others alike', async () => {
      const first = await published(await made('product', 'First'));
      const second = await published(await made('product', 'Second'));
      const draft = await made('product', 'Draft');
      const paused = await published(await made('product', 'Paused'));
      await value(run(PauseStorefrontShowcase, pauser, { showcase: paused.id }));
      const ending = await published(await made('product', 'Ending'));
      await value(
        run(ChangeStorefrontShowcaseWindow, admin, {
          showcase: ending.id,
          body: { startsAt: null, endsAt: T0.add({ hours: 1 }).toString() },
        }),
      );

      const live = await liveOf([second.id, draft.id, paused.id, 'not-an-id', first.id, ending.id]);
      expect(live.map((showcase) => showcase.id)).toEqual([second.id, first.id, ending.id]);
      expect(live[0]).toMatchObject({
        content: 'product',
        versionId: second.live!.id,
        stateCounter: 1,
        endsAt: null,
        items: { chosen: [], pinned: [], excluded: [] },
      });
      expect(live[2]!.endsAt).toEqual(T0.add({ hours: 1 }));

      clock.set(T0.add({ hours: 2 }));
      expect((await liveOf([ending.id, first.id])).map((showcase) => showcase.id)).toEqual([
        first.id,
      ]);
    });

    it('answers one of a campaign only while the campaign runs, until its end at the latest', async () => {
      const campaigns = new MemoryCampaignDisplay();
      deps = { ...deps, campaignDisplay: campaigns };
      const at = (hours: number) => T0.add({ hours });
      const free = await published(await made('product', 'Free'));
      const held = await published(await made('product', 'Held'));
      const both = async () =>
        (await liveOf([held.id, free.id])).map(({ id, endsAt }) => [id, endsAt && String(endsAt)]);
      campaigns.hold(showcaseRef(held.id), { start: at(1), end: at(3) });
      expect(await both()).toEqual([[free.id, null]]);
      // The health job looks at it before it shows.
      const checked = await value<readonly LiveShowcase[]>(
        run(LiveShowcasesToCheck, testCallContext(market, 'system', 'sc-sys-campaigns'), {}),
      );
      expect(checked.map(({ id }) => id)).toContain(held.id);
      clock.set(at(1));
      expect(await both()).toEqual([
        [held.id, String(at(3))],
        [free.id, null],
      ]);
      campaigns.down = true;
      expect(await both()).toEqual([]);
    });

    describe('a weekly recurrence (phase 5)', () => {
      const zone = () => markets.get(market.marketId).timezone;
      const hhmm = (at: Temporal.Instant) => {
        const local = at.toZonedDateTimeISO(zone());
        return `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`;
      };
      /** A slot on T0's local weekday, from T0's local time for two hours, Market time. */
      const slot = (preset = 'custom') => ({
        preset,
        days: [T0.toZonedDateTimeISO(zone()).dayOfWeek],
        from: hhmm(T0),
        to: hhmm(T0.add({ hours: 2 })),
      });
      const recurring = async (body: Record<string, unknown>) => {
        const showcase = await published(await made());
        return value<ShowcaseDetailView>(
          run(ChangeStorefrontShowcaseWindow, admin, { showcase: showcase.id, body }),
        );
      };

      it("shows only inside its slots in the Market's zone, and ends with the nearer end", async () => {
        const end = T0.add({ hours: 720 });
        const showcase = await recurring({
          startsAt: null,
          endsAt: end.toString(),
          recurrence: slot(),
        });
        // The admin status is the window's: live between slots too.
        expect(showcase).toMatchObject({ status: 'live', recurrence: slot() });
        expect(audit.entries.at(-1)).toMatchObject({
          action: 'storefront.showcase.window-change',
          after: { hasStart: false, hasEnd: true, recurring: true, live: true },
        });
        const now = await liveOf([showcase.id]);
        expect(now.map((live) => live.id)).toEqual([showcase.id]);
        // The buyer cache never outlives the slot.
        expect(now[0]!.endsAt).toEqual(T0.add({ hours: 2 }));
        clock.set(T0.add({ hours: 3 }));
        expect(await liveOf([showcase.id])).toEqual([]);
        clock.set(T0.add({ hours: 24 }));
        expect(await liveOf([showcase.id])).toEqual([]);
        clock.set(T0.add({ hours: 168, minutes: 30 }));
        expect((await liveOf([showcase.id])).map((live) => live.id)).toEqual([showcase.id]);
        // The window's end, when nearer than the slot's, is the one given.
        const short = await value<ShowcaseDetailView>(
          run(ChangeStorefrontShowcaseWindow, admin, {
            showcase: showcase.id,
            body: { startsAt: null, endsAt: T0.add({ hours: 169 }).toString() },
          }),
        );
        expect(short.recurrence).toEqual(slot());
        expect((await liveOf([showcase.id]))[0]!.endsAt).toEqual(T0.add({ hours: 169 }));
      });

      it('needs an end date, and a start date for Ramadan and Eid', async () => {
        const showcase = await published(await made());
        const change = (body: Record<string, unknown>) =>
          errorOf(run(ChangeStorefrontShowcaseWindow, admin, { showcase: showcase.id, body }));
        expect(await change({ startsAt: null, endsAt: null, recurrence: slot() })).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'endsAt', code: 'required-with-recurrence' }],
        });
        const end = T0.add({ hours: 720 }).toString();
        for (const preset of ['ramadan', 'eid']) {
          expect(await change({ startsAt: null, endsAt: end, recurrence: slot(preset) })).toEqual({
            code: 'validation.failed',
            fields: [{ path: 'startsAt', code: 'required-with-preset' }],
          });
        }
        await value(
          run(ChangeStorefrontShowcaseWindow, admin, {
            showcase: showcase.id,
            body: { startsAt: T0.toString(), endsAt: end, recurrence: slot('ramadan') },
          }),
        );
        // A later window change without `recurrence` keeps it, so it cannot drop the end.
        expect(await change({ startsAt: T0.toString(), endsAt: null })).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'endsAt', code: 'required-with-recurrence' }],
        });
        const removed = await value<ShowcaseDetailView>(
          run(ChangeStorefrontShowcaseWindow, admin, {
            showcase: showcase.id,
            body: { startsAt: null, endsAt: null, recurrence: null },
          }),
        );
        expect(removed.recurrence).toBeNull();
        clock.set(T0.add({ hours: 5 }));
        expect((await liveOf([showcase.id])).map((live) => live.id)).toEqual([showcase.id]);
      });

      it('refuses a malformed recurrence', async () => {
        const showcase = await published(await made());
        const end = T0.add({ hours: 720 }).toString();
        const refused = (await errorOf(
          run(ChangeStorefrontShowcaseWindow, admin, {
            showcase: showcase.id,
            body: {
              startsAt: null,
              endsAt: end,
              recurrence: { preset: 'holiday', days: [1, 1, 8], from: '9:00', to: '25:00', x: 1 },
            },
          }),
        )) as { code: string; fields: { path: string }[] };
        expect(refused.code).toBe('validation.failed');
        expect(refused.fields.map((field) => field.path)).toContain('recurrence.x');
      });

      it('hides a showcase whose stored recurrence is unreadable, until the admin sets or removes it', async () => {
        const showcase = await recurring({
          startsAt: null,
          endsAt: T0.add({ hours: 720 }).toString(),
          recurrence: slot(),
        });
        await showcases.updateShowcase(
          market,
          showcase.id,
          { recurrence: UNREADABLE_RECURRENCE },
          { at: T0, by: ADMIN },
        );
        expect(await liveOf([showcase.id])).toEqual([]);
        const change = (body: Record<string, unknown>) =>
          errorOf(run(ChangeStorefrontShowcaseWindow, admin, { showcase: showcase.id, body }));
        // Never written back as it is (the CHECK would refuse it): a clear answer instead.
        expect(await change({ startsAt: null, endsAt: T0.add({ hours: 720 }).toString() })).toEqual(
          {
            code: 'validation.failed',
            fields: [{ path: 'recurrence', code: 'unreadable' }],
          },
        );
        expect(await change({ startsAt: null, endsAt: null, recurrence: null })).toBe('allowed');
        expect((await liveOf([showcase.id])).map((live) => live.id)).toEqual([showcase.id]);
      });

      it('is not shown without the Market zone (fail closed)', async () => {
        const showcase = await recurring({
          startsAt: null,
          endsAt: T0.add({ hours: 720 }).toString(),
          recurrence: slot(),
        });
        deps = { ...deps, zones: undefined };
        expect(await liveOf([showcase.id])).toEqual([]);
      });

      it('comes with a draft before the first publish', async () => {
        const showcase = await made();
        const body = {
          config: config(),
          window: { startsAt: null, endsAt: T0.add({ hours: 720 }).toString(), recurrence: slot() },
        };
        const draft = await value<ShowcaseDetailView>(saved(showcase.id, body));
        expect(draft.recurrence).toEqual(slot());
        expect(
          await errorOf(
            saved(showcase.id, {
              config: config(),
              window: { startsAt: null, endsAt: null, recurrence: slot() },
            }),
          ),
        ).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'window.endsAt', code: 'required-with-recurrence' }],
        });
        const live = await published(draft);
        expect((await liveOf([live.id])).map((one) => one.id)).toEqual([live.id]);
        // A copy starts with no window and no recurrence.
        const copy = await value<ShowcaseDetailView>(
          run(DuplicateStorefrontShowcase, editor, { showcase: live.id }),
        );
        expect(copy).toMatchObject({ endsAt: null, recurrence: null });
      });
    });

    it('never answers another Market, and reads at most 8 ids', async () => {
      const own = await published(await made());
      const other = await value<ShowcaseDetailView>(
        run(CreateStorefrontShowcase, actorIn(otherMarket, EDITOR), {
          internalName: 'Other',
          content: 'product',
        }),
      );
      expect((await liveOf([other.id, own.id])).map((showcase) => showcase.id)).toEqual([own.id]);
      const nine = [...Array(8).keys()].map((n) => id(0x700 + n) as string);
      expect(await liveOf([...nine, own.id])).toEqual([]);
    });

    it('reads in one read-only unit, as the anonymous rule', async () => {
      expect(ViewLiveShowcases.access).toEqual({
        name: 'storefront.view-live-showcases',
        rule: { kind: 'anonymous' },
      });
      const showcase = await published(await made());
      const unitOfWork = deps.unitOfWork as FakeUnitOfWork;
      unitOfWork.units.length = 0;
      await liveOf([showcase.id]);
      expect(unitOfWork.units).toEqual([{ market: code, options: { readOnly: true } }]);
    });
  });

  describe('the products of hand-picked showcases (promotions, marketing plan PR 2.1)', () => {
    const anonymous = () =>
      testCallContext(market, 'anonymous', `sc-anon-${code.toLowerCase()}-abcd`);
    const PICKED = [0x9001, 0x9002, 0x9003, 0x9004].map((n) => id<'Product'>(n));
    const listsOf = async (ids: readonly string[], context = anonymous()) =>
      Object.fromEntries(
        await value<HandPickedProducts>(run(ViewHandPickedProducts, context, { ids })),
      );
    const handPicked = async (name: string, chosen: readonly string[] = PICKED) => {
      const draft = await made('product', name);
      return value<ShowcaseDetailView>(
        saved(draft.id, {
          updatedAt: draft.draft!.updatedAt.toString(),
          config: config({ source: { kind: 'chosen' } }),
          chosen,
        }),
      );
    };

    it('answers the published list, not a newer draft, whatever the window or a pause', async () => {
      const live = await published(await handPicked('Ramadan'));
      await value(
        saved(live.id, {
          config: config({ source: { kind: 'chosen' } }),
          chosen: PICKED.slice(0, 1),
        }),
      );
      const ended = await published(await handPicked('Ended'));
      await value(
        run(ChangeStorefrontShowcaseWindow, admin, {
          showcase: ended.id,
          body: { startsAt: null, endsAt: T0.add({ hours: 1 }).toString() },
        }),
      );
      const paused = await published(await handPicked('Paused'));
      await value(run(PauseStorefrontShowcase, pauser, { showcase: paused.id }));
      clock.set(T0.add({ hours: 2 }));
      expect(await listsOf([live.id, ended.id, paused.id])).toEqual({
        [live.id]: PICKED,
        [ended.id]: PICKED,
        [paused.id]: PICKED,
      });
    });

    it('leaves out a draft, an archived, a self-filling, a brand and an unknown one', async () => {
      const draft = await handPicked('Draft');
      const archived = await published(await handPicked('Archived'));
      await value(run(ArchiveStorefrontShowcase, admin, { showcase: archived.id }));
      const specials = await published(await made('product', 'Specials'));
      expect(await listsOf([draft.id, archived.id, specials.id, 'not-an-id', id(0x77)])).toEqual(
        {},
      );
    });

    it("never answers another Market's, and has its own door for the system actor", async () => {
      const live = await published(await handPicked('Ramadan'));
      const elsewhere = testCallContext(otherMarket, 'anonymous', 'sc-anon-other-abcd');
      expect(await listsOf([live.id], elsewhere)).toEqual({});
      const system = testCallContext(market, 'system', 'sc-system-abcd');
      expect(await errorOf(run(ViewHandPickedProducts, system, { ids: [live.id] }))).toEqual(
        DENIED,
      );
      expect(
        Object.fromEntries(
          await value<HandPickedProducts>(
            run(ViewHandPickedProductsSystem, system, { ids: [live.id] }),
          ),
        ),
      ).toEqual({ [live.id]: PICKED });
    });
  });

  describe('the translation of its own titles (phase 2, design v5 section 5)', () => {
    const system = () => testCallContext(market, 'system', `sc-tx-${code.toLowerCase()}-abcd`);
    const anonymous = () =>
      testCallContext(market, 'anonymous', `sc-anon-${code.toLowerCase()}-abcd`);
    const events = () =>
      outbox.appended
        .filter((event) => event.type === 'storefront.showcase-texts-changed.v1')
        .map((event) => ({ id: event.aggregateId, version: event.aggregateVersion }));
    const syncOf = (showcaseId: string, context = system()) =>
      run(SyncShowcaseTexts, context, { showcaseId });
    const titled = {
      title: 'Weekend deals',
      subtitle: 'Fresh every Saturday',
      fallback: { source: { kind: 'new-arrivals' }, title: 'New arrivals' },
    };
    const liveIn = (ids: readonly string[], language?: string) =>
      value<readonly LiveShowcase[]>(
        run(ViewLiveShowcases, anonymous(), { ids, ...(language ? { language } : {}) }),
      );

    it('notes a change of the words of a never-published draft, a publish and an archive', async () => {
      const showcase = await made();
      // A new showcase has automatic titles: nothing to translate yet.
      expect(events()).toEqual([]);
      const first = await value<ShowcaseDetailView>(saved(showcase.id, { config: config(titled) }));
      expect(events()).toEqual([{ id: showcase.id, version: 2 }]);
      const live = await published(first);
      expect(events()).toEqual([
        { id: showcase.id, version: 2 },
        { id: showcase.id, version: 3 },
      ]);
      // A live showcase's draft words wait for their publish.
      await value(saved(live.id, { config: config({ ...titled, title: 'Weekend specials' }) }));
      expect(events()).toHaveLength(2);
      const copy = await value<ShowcaseDetailView>(
        run(DuplicateStorefrontShowcase, editor, { showcase: live.id }),
      );
      expect(events()[2]).toEqual({ id: copy.id, version: 1 });
    });

    it('syncs the draft until the first publish, then only the live words, and none once archived', async () => {
      const showcase = await made();
      const prefix = `showcase.${showcase.id}.`;
      expect(await value(syncOf(showcase.id))).toEqual({
        code: 'storefront.showcase-texts-synced',
        texts: 0,
      });
      const first = await value<ShowcaseDetailView>(saved(showcase.id, { config: config(titled) }));
      await value(syncOf(showcase.id));
      expect(synced.at(-1)).toEqual({
        prefix,
        texts: [
          { key: `${prefix}title`, english: 'Weekend deals' },
          { key: `${prefix}subtitle`, english: 'Fresh every Saturday' },
          { key: `${prefix}fallback-title`, english: 'New arrivals' },
        ],
      });
      const live = await published(first);
      await value(
        saved(live.id, {
          config: config({ ...titled, title: 'Weekend specials', subtitle: null, fallback: null }),
        }),
      );
      await value(syncOf(showcase.id));
      // The new draft title has not reached translators: the live words stay.
      expect(synced.at(-1)!.texts.map((text) => text.english)).toEqual([
        'Weekend deals',
        'Fresh every Saturday',
        'New arrivals',
      ]);
      await value(run(ArchiveStorefrontShowcase, admin, { showcase: showcase.id }));
      await value(syncOf(showcase.id));
      expect(synced.at(-1)).toEqual({ prefix, texts: [] });
    });

    it('skips an unknown showcase, and is a job of the system alone', async () => {
      expect(await value(syncOf(id(0x999)))).toEqual({
        code: 'storefront.showcase-texts-skipped',
      });
      expect(await value(syncOf('not-an-id'))).toEqual({
        code: 'storefront.showcase-texts-skipped',
      });
      expect(await errorOf(syncOf(id(0x999), admin))).toEqual(DENIED);
      expect(synced).toEqual([]);
    });

    it('serves only Reviewed translations of its set texts, in one read for the page', async () => {
      const own = await published(
        await value<ShowcaseDetailView>(saved((await made()).id, { config: config(titled) })),
      );
      const auto = await published(await made('product', 'Automatic'));
      const at = (key: string) => `showcase.${own.id}.${key}`;
      translations = { fa: { [at('title')]: 'تخفیف‌های آخر هفته' } };
      const [mine, automatic] = await liveIn([own.id, auto.id], 'fa');
      expect(mine!.translated).toEqual({ language: 'fa', title: 'تخفیف‌های آخر هفته' });
      // The settings stay the English: search chooses what to show.
      expect(mine!.config.title).toBe('Weekend deals');
      expect(automatic!.translated).toBeNull();
      // One read, only for the showcases that have their own words.
      expect(translationReads).toEqual([[`showcase.${own.id}.`]]);

      // No language, a malformed one, or languages down: English, no read.
      translationReads = [];
      expect((await liveIn([own.id]))[0]!.translated).toBeNull();
      expect((await liveIn([own.id], 'FA!'))[0]!.translated).toBeNull();
      expect(translationReads).toEqual([]);
      translations = null;
      expect((await liveIn([own.id], 'fa'))[0]!.translated).toBeNull();
    });
  });

  describe('the health of live showcases (search, phase 1 PR 3b)', () => {
    const system = () => testCallContext(market, 'system', `sc-sys-${code.toLowerCase()}-abcd`);
    const anonymous = () =>
      testCallContext(market, 'anonymous', `sc-anon-${code.toLowerCase()}-abcd`);
    const report = (showcase: ShowcaseDetailView, overrides: Record<string, unknown> = {}) => ({
      showcaseId: showcase.id,
      versionId: showcase.live!.id,
      stateCounter: 1,
      shown: 'source',
      reason: null,
      itemCount: 8,
      ...overrides,
    });
    const rows = async (query: Record<string, string> = {}) =>
      (await value<ShowcaseListPage>(run(ListStorefrontShowcases, reader, { query }))).items;

    it('lists every live showcase of the Market for the job, and the system twin reads by id', async () => {
      const first = await published(await made('product', 'First'));
      await made('brand', 'Draft');
      const second = await published(await made('product', 'Second'));
      const other = await value<ShowcaseDetailView>(
        run(CreateStorefrontShowcase, actorIn(otherMarket, EDITOR), {
          internalName: 'Other',
          content: 'product',
        }),
      );

      const all = await value<readonly LiveShowcase[]>(run(LiveShowcasesToCheck, system(), {}));
      expect(all.map((showcase) => showcase.id).sort()).toEqual([first.id, second.id].sort());
      expect(all.map((showcase) => showcase.id)).not.toContain(other.id);
      const byId = await value<readonly LiveShowcase[]>(
        run(ViewLiveShowcasesSystem, system(), { ids: [second.id, first.id] }),
      );
      expect(byId.map((showcase) => showcase.id)).toEqual([second.id, first.id]);

      // Each refuses the other actor kinds: the buyer read is anonymous only, the job's system only.
      expect(await errorOf(run(LiveShowcasesToCheck, anonymous(), {}))).not.toBe('allowed');
      expect(await errorOf(run(LiveShowcasesToCheck, admin, {}))).not.toBe('allowed');
      expect(await errorOf(run(RecordShowcaseHealth, admin, { reports: [] }))).not.toBe('allowed');
      expect(
        await errorOf(run(ViewLiveShowcasesSystem, anonymous(), { ids: [first.id] })),
      ).not.toBe('allowed');
      expect(await errorOf(run(ViewLiveShowcases, system(), { ids: [first.id] }))).not.toBe(
        'allowed',
      );
    });

    it('records the reports, shows them on live rows, and lists hidden, fallback and ending ones as needing attention', async () => {
      const fine = await published(await made('product', 'Fine'));
      const hidden = await published(await made('product', 'Hidden'));
      const fallback = await published(await made('product', 'Fallback'));
      const ending = await published(await made('product', 'Ending'));
      await value(
        run(ChangeStorefrontShowcaseWindow, admin, {
          showcase: ending.id,
          body: { startsAt: null, endsAt: T0.add({ hours: 48 }).toString() },
        }),
      );
      const endingNow = await value<ShowcaseDetailView>(
        run(ViewStorefrontShowcase, reader, { showcase: ending.id }),
      );

      const recorded = await value<{ recorded: number }>(
        run(RecordShowcaseHealth, system(), {
          reports: [
            report(fine),
            report(hidden, { shown: 'hidden', reason: 'too-few', itemCount: 0 }),
            report(fallback, { shown: 'fallback', itemCount: 6 }),
            // Built from an older state: stale, not kept.
            report(endingNow, { stateCounter: 0 }),
          ],
        }),
      );
      expect(recorded).toEqual({ recorded: 3 });

      const byId = new Map((await rows()).map((row) => [row.id, row]));
      expect(byId.get(fine.id)).toMatchObject({
        health: { shown: 'source', reason: null, itemCount: 8, checkedAt: T0 },
        endsSoon: false,
        needsAttention: false,
      });
      expect(byId.get(hidden.id)).toMatchObject({
        health: { shown: 'hidden', reason: 'too-few', itemCount: 0 },
        needsAttention: true,
      });
      expect(byId.get(ending.id)).toMatchObject({
        health: null,
        endsSoon: true,
        needsAttention: true,
      });
      expect((await rows({ view: 'needs-attention' })).map((row) => row.id).sort()).toEqual(
        [hidden.id, fallback.id, ending.id].sort(),
      );
      const counts = await value<ShowcaseCounts>(
        run(CountStorefrontShowcases, reader, { query: {} }),
      );
      expect(counts).toMatchObject({ live: 4, 'needs-attention': 3 });

      // A pause makes the row's health stale at once: it is not shown, and it no longer counts.
      await value(run(PauseStorefrontShowcase, pauser, { showcase: hidden.id }));
      expect((await rows()).find((row) => row.id === hidden.id)).toMatchObject({
        health: null,
        needsAttention: false,
      });

      // The next run replaces the rows: a showcase no longer reported loses its row.
      await value(run(RecordShowcaseHealth, system(), { reports: [report(fine)] }));
      expect((await rows()).find((row) => row.id === fallback.id)?.health).toBeNull();
    });

    it('refuses malformed reports whole, and never records another Market', async () => {
      const showcase = await published(await made());
      for (const bad of [
        report(showcase, { shown: 'hidden', reason: null }),
        report(showcase, { shown: 'source', reason: 'too-few' }),
        report(showcase, { itemCount: 25 }),
        report(showcase, { showcaseId: 'drop table' }),
        report(showcase, { stateCounter: -1 }),
      ]) {
        expect(
          await errorOf(run(RecordShowcaseHealth, system(), { reports: [bad] })),
        ).toMatchObject({ code: 'validation.failed' });
      }
      expect(
        await errorOf(
          run(RecordShowcaseHealth, system(), { reports: [report(showcase), report(showcase)] }),
        ),
      ).toMatchObject({ code: 'validation.failed' });
      const otherSystem = testCallContext(otherMarket, 'system', 'sc-sys-other-abcd');
      expect(
        await value(run(RecordShowcaseHealth, otherSystem, { reports: [report(showcase)] })),
      ).toEqual({ recorded: 0 });
      expect((await rows())[0]?.health).toBeNull();
    });
  });

  describe('pause, resume, window and archive', () => {
    it('pauses at once with the pause key, and resumes with the publish key', async () => {
      const showcase = await made();
      expect(
        await errorOf(run(PauseStorefrontShowcase, pauser, { showcase: showcase.id })),
      ).toEqual({ code: 'storefront.showcase-not-live' });
      await published(showcase);
      expect(
        await errorOf(run(PauseStorefrontShowcase, editor, { showcase: showcase.id })),
      ).toEqual(DENIED);
      const paused = await value<ShowcaseDetailView>(
        run(PauseStorefrontShowcase, pauser, { showcase: showcase.id }),
      );
      expect(paused.status).toBe('paused');
      expect(
        await errorOf(run(ResumeStorefrontShowcase, pauser, { showcase: showcase.id })),
      ).toEqual(DENIED);
      // A publish while paused changes what it shows, not whether it shows.
      const draft = await value<ShowcaseDetailView>(
        saved(showcase.id, { config: config({ title: 'New' }) }),
      );
      expect((await published(draft)).status).toBe('paused');
      const resumed = await value<ShowcaseDetailView>(
        run(ResumeStorefrontShowcase, admin, { showcase: showcase.id }),
      );
      expect(resumed.status).toBe('live');
    });

    it('changes a published window with the publish key; an ended one is not resumed', async () => {
      const showcase = await made();
      await published(showcase);
      const window = { startsAt: null, endsAt: T0.add({ hours: 2 }).toString() };
      expect(
        await errorOf(
          run(ChangeStorefrontShowcaseWindow, editor, { showcase: showcase.id, body: window }),
        ),
      ).toEqual(DENIED);
      const changed = await value<ShowcaseDetailView>(
        run(ChangeStorefrontShowcaseWindow, admin, { showcase: showcase.id, body: window }),
      );
      expect(changed.endsAt).toEqual(T0.add({ hours: 2 }));
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'storefront.showcase.window-change',
        after: { hasStart: false, hasEnd: true, recurring: false, live: true },
      });
      await value(run(PauseStorefrontShowcase, pauser, { showcase: showcase.id }));
      clock.set(T0.add({ hours: 3 }));
      expect(
        await errorOf(run(ResumeStorefrontShowcase, admin, { showcase: showcase.id })),
      ).toEqual({ code: 'storefront.showcase-ended' });
      expect(
        await errorOf(
          run(ChangeStorefrontShowcaseWindow, admin, {
            showcase: showcase.id,
            body: { startsAt: T0.toString(), endsAt: T0.subtract({ hours: 1 }).toString() },
          }),
        ),
      ).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'endsAt', code: 'before-start' }],
      });
    });

    it('refuses to archive a showcase that a published page shows, then archives it', async () => {
      const showcase = await made();
      await published(showcase);
      await onPublishedPage(showcase.id);
      const used = await value<ShowcaseDetailView>(
        run(ViewStorefrontShowcase, reader, { showcase: showcase.id }),
      );
      expect(used.usedOn).toEqual([
        expect.objectContaining({ pageId: PAGE, slot: 'main', position: 1, state: 'published' }),
      ]);
      expect(
        await errorOf(run(ArchiveStorefrontShowcase, admin, { showcase: showcase.id })),
      ).toEqual({ code: 'storefront.showcase-in-use' });
      await showcases.replacePagePlacements(market, PAGE, []);
      const archived = await value<ShowcaseDetailView>(
        run(ArchiveStorefrontShowcase, admin, { showcase: showcase.id }),
      );
      expect(archived).toMatchObject({ status: 'archived', hasDraft: false });
      expect(await errorOf(saved(showcase.id, { config: config() }))).toEqual({
        code: 'storefront.showcase-archived',
      });
      // A copy of an archived showcase is a fresh draft.
      expect(
        (
          await value<ShowcaseDetailView>(
            run(DuplicateStorefrontShowcase, editor, { showcase: showcase.id }),
          )
        ).status,
      ).toBe('draft');
    });
  });

  describe('the library list', () => {
    it('lists, filters and counts the showcases of the Market', async () => {
      const deals = await made('product', 'Deals');
      await made('brand', 'Brands');
      await published(deals);
      const page = await value<ShowcaseListPage>(
        run(ListStorefrontShowcases, reader, { query: { content: 'brand' } }),
      );
      expect(page.items.map((row) => row.content)).toEqual(['brand']);
      const counts = await value<ShowcaseCounts>(
        run(CountStorefrontShowcases, reader, { query: {} }),
      );
      expect(counts).toMatchObject({ all: 2, draft: 1, live: 1, paused: 0, archived: 0 });
      expect(
        await errorOf(run(ListStorefrontShowcases, reader, { query: { html: '1' } })),
      ).toMatchObject({ code: 'validation.failed' });
    });
  });

  describe('the library export', () => {
    it('exports what the list shows, or the chosen ids, and guards a formula name', async () => {
      const first = await value<ShowcaseDetailView>(
        run(CreateStorefrontShowcase, editor, {
          internalName: '=HYPERLINK("x")',
          content: 'product',
        }),
      );
      await made('brand', 'Other');
      const exporter = new ExportStorefrontShowcases(gate, {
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
      const all = await text({ columns: 'layout,draft' });
      expect(all.split('\n').filter((line) => line !== '').length).toBe(3);
      expect(all).toContain(
        'Showcase ID,Name,Content,Status,Starts (UTC),Ends (UTC),Layout,Has draft',
      );
      expect(all).toContain("'=HYPERLINK");
      expect((await text({ ids: first.id })).includes('Other')).toBe(false);
      expect((await text({ content: 'brand' })).includes('HYPERLINK')).toBe(false);
      const missing = await exporter.execute(reader, {
        query: { ids: '01990000-0000-7000-8000-0000000000aa' },
      });
      expect(missing).toMatchObject({ ok: false, error: NOT_FOUND });
      expect(await exporter.execute(reader, { query: { ids: 'not-an-id' } })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await exporter.execute(reader, { query: { format: 'pdf' } })).toMatchObject({
        ok: false,
      });
      expect(await exporter.execute(reader, { query: { html: '1' } })).toMatchObject({
        ok: false,
      });
      expect(await exporter.execute(seller, { query: {} })).toMatchObject({ ok: false });
    });
  });

  describe('Markets and actors', () => {
    it('never finds a showcase of another Market', async () => {
      const showcase = await made();
      expect(
        await errorOf(run(ViewStorefrontShowcase, otherAdmin, { showcase: showcase.id })),
      ).toEqual(NOT_FOUND);
      expect(
        await errorOf(
          run(PublishStorefrontShowcase, otherAdmin, {
            showcase: showcase.id,
            body: review(showcase),
          }),
        ),
      ).toEqual(NOT_FOUND);
      const otherList = await value<ShowcaseListPage>(
        run(ListStorefrontShowcases, otherAdmin, { query: {} }),
      );
      expect(otherList.items).toEqual([]);
    });

    it('is for platform admins only: a seller session holding the keys is refused', async () => {
      expect(
        await errorOf(
          run(CreateStorefrontShowcase, seller, { internalName: 'x', content: 'brand' }),
        ),
      ).toEqual(DENIED);
      expect(await errorOf(run(ListStorefrontShowcases, seller, { query: {} }))).toEqual(DENIED);
    });

    it('answers not found for an id that is not a uuid', async () => {
      expect(await errorOf(run(ViewStorefrontShowcase, reader, { showcase: 'nope' }))).toEqual(
        NOT_FOUND,
      );
    });
  });
});
