import { encodeAuditFields, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { MarketingDependencies } from '../../src/modules/marketing/application/marketing-dependencies';
import type {
  CampaignOffers,
  CampaignOfferView,
} from '../../src/modules/marketing/application/ports/campaign-offers';
import type {
  CampaignContent,
  CampaignContentView,
  ContentUnread,
} from '../../src/modules/marketing/application/ports/campaign-content';
import type { OfferSpend } from '../../src/modules/marketing/application/ports/offer-spend';
import { CheckCampaignBudgets } from '../../src/modules/marketing/application/use-cases/check-campaign-budgets.use-case';
import { ConfirmOccasionDates } from '../../src/modules/marketing/application/use-cases/confirm-occasion-dates.use-case';
import { CountCampaigns } from '../../src/modules/marketing/application/use-cases/count-campaigns.use-case';
import { CreateCampaign } from '../../src/modules/marketing/application/use-cases/create-campaign.use-case';
import { DeleteCampaign } from '../../src/modules/marketing/application/use-cases/delete-campaign.use-case';
import { EditCampaign } from '../../src/modules/marketing/application/use-cases/edit-campaign.use-case';
import { EndCampaign } from '../../src/modules/marketing/application/use-cases/end-campaign.use-case';
import { ExportCampaigns } from '../../src/modules/marketing/application/use-cases/export-campaigns.use-case';
import { ListCampaigns } from '../../src/modules/marketing/application/use-cases/list-campaigns.use-case';
import { ScheduleCampaign } from '../../src/modules/marketing/application/use-cases/schedule-campaign.use-case';
import { SetCampaignContent } from '../../src/modules/marketing/application/use-cases/set-campaign-content.use-case';
import { SetCampaignPromotions } from '../../src/modules/marketing/application/use-cases/set-campaign-promotions.use-case';
import { UnscheduleCampaign } from '../../src/modules/marketing/application/use-cases/unschedule-campaign.use-case';
import { ViewCampaign } from '../../src/modules/marketing/application/use-cases/view-campaign.use-case';
import { ViewContentTimesSystem } from '../../src/modules/marketing/application/use-cases/view-content-times-system.use-case';
import { ViewContentTimes } from '../../src/modules/marketing/application/use-cases/view-content-times.use-case';
import { ViewPopupCampaigns } from '../../src/modules/marketing/application/use-cases/view-popup-campaigns.use-case';
import { ViewShowcaseCampaigns } from '../../src/modules/marketing/application/use-cases/view-showcase-campaigns.use-case';
import { ViewSlideCampaigns } from '../../src/modules/marketing/application/use-cases/view-slide-campaigns.use-case';
import { ViewMarketingCalendar } from '../../src/modules/marketing/application/use-cases/view-marketing-calendar.use-case';
import { MARKETING_AUDIT_ACTIONS } from '../../src/modules/marketing/domain/audit';
import type { CampaignRecord } from '../../src/modules/marketing/domain/campaign';
import {
  contentKey,
  type ContentKind,
  type ContentRef,
} from '../../src/modules/marketing/domain/content';
import { MARKETING_EVENTS } from '../../src/modules/marketing/domain/events';
import { ConfigMarketingPolicy } from '../../src/modules/marketing/infrastructure/config-marketing-policy';
import { PrismaCampaignRepository } from '../../src/modules/marketing/infrastructure/prisma-campaign.repository';
import { PrismaOccasionRepository } from '../../src/modules/marketing/infrastructure/prisma-occasion.repository';
import { PrismaOccasionDatesRepository } from '../../src/modules/marketing/infrastructure/prisma-occasion-dates.repository';
import { StorefrontCampaignTimes } from '../../src/modules/marketing/presentation/storefront-campaign-times';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { ExceljsSheetWriter } from '../../src/platform/list-export/exceljs-sheet-writer';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { FakeStepUp } from '../support/promotions-fakes';
import { RecordingModuleOutbox } from '../support/recording-module-outbox';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';
import { FakeTaxTopics } from '../support/fake-tax-topics';

// Marketing campaigns as the application role in both Market fixtures: the tables' own guards and
// every use case on the real stores. Promotions are a fake port: its own spec covers the facade.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const NOW = Temporal.Instant.from('2026-12-24T00:00:00Z');

/** The promotions the caller may read; `refuse` answers a refusal instead. */
class FakeOffers implements CampaignOffers {
  readonly known = new Map<Id<'Promotion'>, CampaignOfferView>();
  refuse: 'denied' | 'off' | 'unavailable' | null = null;
  readonly contexts: CallContext[] = [];
  describe(context: CallContext, ids: readonly Id<'Promotion'>[]) {
    this.contexts.push(context);
    if (this.refuse !== null) return Promise.resolve({ ok: false as const, error: this.refuse });
    const found = ids.flatMap((id) => {
      const offer = this.known.get(id);
      return offer === undefined ? [] : [[id, offer] as const];
    });
    return Promise.resolve(ok(new Map(found)));
  }
}

/** Site content the caller may read; `refuse` answers a refusal for one kind instead. */
class FakeContent implements CampaignContent {
  readonly known = new Map<string, CampaignContentView>();
  readonly refuse = new Map<ContentKind, ContentUnread>();
  readonly contexts: CallContext[] = [];
  describe(context: CallContext, kind: ContentKind, refs: readonly ContentRef[]) {
    this.contexts.push(context);
    const refused = this.refuse.get(kind);
    if (refused !== undefined) return Promise.resolve({ ok: false as const, error: refused });
    const found = refs.flatMap((ref) => {
      const view = this.known.get(contentKey(ref));
      return view === undefined ? [] : [[contentKey(ref), view] as const];
    });
    return Promise.resolve(ok(new Map(found)));
  }
}

/** Promotions as the budget check meets them. */
class FakeSpend implements OfferSpend {
  readonly paid = new Map<Id<'Promotion'>, bigint>();
  readonly stops: (readonly Id<'Promotion'>[])[] = [];
  refuse: 'off' | 'unavailable' | null = null;
  /** Runs between the reading of promotions and the writing of the campaign. */
  meanwhile: () => Promise<unknown> = () => Promise.resolve();
  async platformSpentOf(_context: CallContext, ids: readonly Id<'Promotion'>[]) {
    if (this.refuse !== null) return { ok: false as const, error: this.refuse };
    await this.meanwhile();
    return ok(new Map(ids.flatMap((id) => (this.paid.has(id) ? [[id, this.paid.get(id)!]] : []))));
  }
  stop(_context: CallContext, _campaign: Id<'Campaign'>, ids: readonly Id<'Promotion'>[]) {
    this.stops.push(ids);
    return Promise.resolve(ok(ids.length));
  }
}

describe.each(TEST_MARKETS)('marketing campaigns in market %s (database)', (code) => {
  const market = marketOf(code);
  const config = markets.get(market.marketId);
  const threshold = BigInt(config.marketing!.budgetStepUpMinor);
  const [first, second] = config.marketing!.occasions;
  const clock = new FixedClock(NOW);
  const ids = new UuidV7IdGenerator({ now: () => Temporal.Now.instant() });
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const adminOf = (marketCode: string) => {
    const context = marketOf(marketCode);
    const actor = testAuthenticatedActor(context, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    });
    return testCallContext(context, actor, 'marketing-db-1');
  };
  const admin = adminOf(code);
  const run = Date.now().toString(36);

  let db: Persistence;
  let sql: Client;
  let deps: MarketingDependencies;
  let offers: FakeOffers;
  let content: FakeContent;
  let zones: Set<string>;
  let stepUp: FakeStepUp;
  let audited: AuditEntry[];

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  beforeEach(() => {
    offers = new FakeOffers();
    content = new FakeContent();
    zones = new Set(['zone-a', 'zone-b', 'zone-c']);
    stepUp = new FakeStepUp(() => clock.now());
    audited = [];
    deps = {
      unitOfWork: db.unitOfWork,
      campaigns: new PrismaCampaignRepository(db.service),
      occasions: new PrismaOccasionRepository(db.service),
      occasionDates: new PrismaOccasionDatesRepository(db.service),
      offers,
      content,
      zones: { codesOf: () => Promise.resolve(zones) },
      policy: new ConfigMarketingPolicy(markets, new FakeTaxTopics()),
      stepUp,
      audit: {
        record: (_context, entry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      sheetWriter: new ExceljsSheetWriter(),
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const make = <U>(type: new (g: typeof gate, d: MarketingDependencies) => U): U =>
    new type(gate, deps);
  const terms = (change: object = {}) => ({
    name: `Campaign ${run}`,
    goal: 'REPEAT_ORDERS',
    kind: 'PLATFORM',
    startsAt: '2027-02-07T14:00:00Z',
    endsAt: '2027-03-10T14:00:00Z',
    budgetMinor: '100000',
    ...change,
  });
  const created = async (change: object = {}): Promise<CampaignRecord> => {
    const result = await make(CreateCampaign).execute(admin, { terms: terms(change) });
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const target = (campaign: CampaignRecord) => ({
    campaignId: campaign.id,
    expectedVersion: campaign.version,
  });
  const planned = async (change: object = {}): Promise<CampaignRecord> => {
    const result = await make(ScheduleCampaign).execute(admin, target(await created(change)));
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const offer = (change: Partial<CampaignOfferView> = {}): Id<'Promotion'> => {
    const id = ids.next<'Promotion'>();
    offers.known.set(id, {
      id,
      name: 'Free delivery',
      type: 'FREE_SHIPPING',
      code: null,
      funding: 'PLATFORM',
      platformOwned: true,
      platformKept: false,
      status: 'SCHEDULED',
      startsAt: Temporal.Instant.from('2027-02-01T00:00:00Z'),
      endsAt: null,
      testMode: false,
      joinedSellers: 0,
      currency: config.defaultCurrency,
      budgetMinor: 50000n,
      spentMinor: 1200n,
      platformSpentMinor: 1000n,
      ...change,
    });
    return id;
  };
  const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
    result.ok ? 'ok' : result.error!.code;

  // ---- the tables' own guards ---------------------------------------------------------------

  it('refuses the shapes the domain never makes, and any change of what a campaign is', async () => {
    const attempt = (change: Record<string, unknown>) => {
      const row: Record<string, unknown> = {
        id: ids.next(),
        market_id: market.marketId,
        tenant_id: market.tenantId,
        name: `Raw ${run}`,
        goal: 'NEW_BUYERS',
        kind: 'PLATFORM',
        occasion_key: null,
        occasion_year: null,
        starts_at: '2027-02-07T14:00:00Z',
        ends_at: '2027-03-10T14:00:00Z',
        budget_minor: null,
        currency: config.defaultCurrency,
        zones: [],
        status: 'DRAFT',
        version: 1,
        created_by_account_id: ids.next(),
        created_at: NOW.toString(),
        updated_at: NOW.toString(),
        ...change,
      };
      const keys = Object.keys(row);
      const places = keys.map((_, index) => `$${index + 1}`).join(', ');
      return stateOf(
        sql.query(
          `INSERT INTO marketing.campaigns (${keys.join(', ')}) VALUES (${places})`,
          Object.values(row),
        ),
      );
    };
    expect(await attempt({})).toBe('allowed');
    for (const change of [
      { ends_at: '2027-02-07T14:00:00Z' },
      { budget_minor: 0 },
      { name: '' },
      { goal: 'FAME' },
      { kind: 'LOCAL' },
      { zones: ['north'] },
      { occasion_key: 'diwali' },
      { status: 'RUNNING' },
      { version: 0 },
    ]) {
      expect([change, await attempt(change)]).toEqual([change, CHECK]);
    }
    for (const column of ['currency', 'market_id', 'created_by_account_id']) {
      const update = sql.query(`UPDATE marketing.campaigns SET ${column} = ${column}`);
      expect([column, await stateOf(update)]).toEqual([column, NO_PRIVILEGE]);
    }
    expect(await stateOf(sql.query('DELETE FROM marketing.occasion_dates'))).toBe(NO_PRIVILEGE);
  });
  const stateOf = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );

  // ---- the life of a campaign ---------------------------------------------------------------

  it('is created as a draft in the currency of the Market and read back as stored', async () => {
    const campaign = await created({
      kind: 'LOCAL',
      zones: ['zone-b', 'zone-a'],
      occasion: { key: first!.key, year: 2027 },
      budgetMinor: null,
    });
    expect(campaign).toMatchObject({
      status: 'DRAFT',
      version: 1,
      currency: config.defaultCurrency,
      budgetMinor: null,
    });
    const read = await make(ViewCampaign).execute(admin, { campaignId: campaign.id });
    expect(read).toMatchObject({
      ok: true,
      value: {
        campaign,
        state: 'DRAFT',
        occasion: { key: first!.key },
        parts: { state: 'read', items: [], notReady: 0 },
      },
    });
    expect(audited.map((entry) => entry.action)).toEqual(['marketing.campaign.created']);
  });

  it('is planned without a code up to the threshold, and with a fresh one above it or without a limit', async () => {
    expect((await planned({ budgetMinor: threshold.toString() })).status).toBe('PLANNED');
    for (const budgetMinor of [(threshold + 1n).toString(), null]) {
      const draft = await created({ budgetMinor });
      expect(await make(ScheduleCampaign).execute(admin, target(draft))).toEqual({
        ok: false,
        error: {
          code: 'second-factor.required',
          actionKey: 'marketing.campaign-budget.approve',
        },
      });
      stepUp.fresh = true;
      const result = await make(ScheduleCampaign).execute(admin, target(draft));
      expect(result).toMatchObject({ ok: true, value: { status: 'PLANNED', version: 2 } });
      expect(audited.at(-1)).toMatchObject({
        action: 'marketing.campaign.scheduled',
        after: { stepUpSessionId: expect.any(String) as string },
      });
    }
  });

  it('spends a code for a larger budget of a planned campaign only when it passes the threshold', async () => {
    const campaign = await planned({ budgetMinor: '1000' });
    const edit = (from: CampaignRecord, budgetMinor: string | null) =>
      make(EditCampaign).execute(admin, { ...target(from), terms: terms({ budgetMinor }) });
    const within = await edit(campaign, threshold.toString());
    if (!within.ok) throw new Error(within.error.code);
    expect(codeOf(await edit(within.value, null))).toBe('second-factor.required');
    stepUp.fresh = true;
    const above = await edit(within.value, (threshold * 2n).toString());
    if (!above.ok) throw new Error(above.error.code);
    expect(stepUp.spent).toEqual(['marketing.campaign-budget.approve']);
    // Less money at stake needs no code.
    expect(codeOf(await edit(above.value, (threshold + 1n).toString()))).toBe('ok');
  });

  it('follows its dates: what is locked while running, and nothing after the end', async () => {
    const campaign = await planned();
    const edit = (change: object) =>
      make(EditCampaign).execute(admin, { ...target(campaign), terms: terms(change) });
    try {
      clock.set(Temporal.Instant.from('2027-02-20T00:00:00Z'));
      expect(await edit({ startsAt: '2027-02-21T00:00:00Z' })).toMatchObject({
        error: { fields: [{ path: 'startsAt', code: 'locked' }] },
      });
      expect(codeOf(await make(UnscheduleCampaign).execute(admin, target(campaign)))).toBe(
        'marketing.invalid-state',
      );
      clock.set(Temporal.Instant.from('2027-03-10T14:00:00Z'));
      expect(codeOf(await edit({}))).toBe('marketing.invalid-state');
      const links = { ...target(campaign), promotionIds: [] };
      expect(codeOf(await make(SetCampaignPromotions).execute(admin, links))).toBe(
        'marketing.invalid-state',
      );
      // A draft whose end has passed cannot be planned.
      expect(await make(ScheduleCampaign).execute(admin, target(await created()))).toMatchObject({
        error: { fields: [{ path: 'endsAt', code: 'in-past' }] },
      });
    } finally {
      clock.set(NOW);
    }
  });

  it('goes back to a draft before it starts, and only a draft is deleted, with its links', async () => {
    const promotion = offer();
    const draft = await created();
    const linked = await make(SetCampaignPromotions).execute(admin, {
      ...target(draft),
      promotionIds: [promotion],
    });
    if (!linked.ok) throw new Error(linked.error.code);
    const plan = await make(ScheduleCampaign).execute(admin, target(linked.value));
    if (!plan.ok) throw new Error(plan.error.code);
    expect(codeOf(await make(DeleteCampaign).execute(admin, target(plan.value)))).toBe(
      'marketing.invalid-state',
    );
    const back = await make(UnscheduleCampaign).execute(admin, target(plan.value));
    if (!back.ok) throw new Error(back.error.code);
    expect(back.value.status).toBe('DRAFT');
    expect(codeOf(await make(DeleteCampaign).execute(admin, target(back.value)))).toBe('ok');
    expect(codeOf(await make(ViewCampaign).execute(admin, { campaignId: draft.id }))).toBe(
      'marketing.not-found',
    );
    // The promotion is free for another campaign.
    const again = { ...target(await created()), promotionIds: [promotion] };
    expect(codeOf(await make(SetCampaignPromotions).execute(admin, again))).toBe('ok');
  });

  it('lets one of two changes of the same version through', async () => {
    const campaign = await created();
    const change = (name: string) =>
      make(EditCampaign).execute(admin, { ...target(campaign), terms: terms({ name }) });
    const both = await Promise.all([change('One'), change('Two')]);
    expect(both.map(codeOf).sort()).toEqual(['marketing.changed', 'ok']);
    expect(codeOf(await change('Three'))).toBe('marketing.changed');
  });

  it('is not found from the other Market, and refused to anyone but an admin as themselves', async () => {
    const campaign = await created();
    const abroad = adminOf(otherMarketOf(code));
    for (const useCase of [
      make(ScheduleCampaign),
      make(UnscheduleCampaign),
      make(DeleteCampaign),
    ]) {
      expect(codeOf(await useCase.execute(abroad, target(campaign)))).toBe('marketing.not-found');
    }
    expect(codeOf(await make(ViewCampaign).execute(abroad, { campaignId: campaign.id }))).toBe(
      'marketing.not-found',
    );
    const seller = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: ids.next<'Seller'>(),
      }),
      'marketing-db-2',
    );
    const system = testCallContext(market, 'system', 'marketing-db-3');
    for (const caller of [seller, system]) {
      expect(codeOf(await make(CreateCampaign).execute(caller, { terms: terms() }))).toBe(
        'access.denied',
      );
    }
  });

  // ---- its offers ---------------------------------------------------------------------------

  it('links platform promotions as a set, each to one campaign, and says what is not ready', async () => {
    const [ready, paused, sellers] = [
      offer(),
      offer({ status: 'PAUSED', testMode: true }),
      offer({ platformOwned: false, funding: 'SELLER' }),
    ];
    const referral = offer({ type: 'REFERRAL' });
    const campaign = await created();
    const link = (to: CampaignRecord, promotionIds: readonly unknown[]) =>
      make(SetCampaignPromotions).execute(admin, { ...target(to), promotionIds });
    for (const own of [referral, offer({ type: 'BATCH_CODE', platformKept: true })]) {
      expect(await link(campaign, [own])).toMatchObject({
        error: { fields: [{ path: 'promotionIds.0', code: 'not-allowed' }] },
      });
    }
    expect(await link(campaign, [ready, sellers, ids.next()])).toMatchObject({
      error: {
        fields: [
          { path: 'promotionIds.1', code: 'not-platform' },
          { path: 'promotionIds.2', code: 'not-found' },
        ],
      },
    });
    const linked = await link(campaign, [ready, paused, ready]);
    if (!linked.ok) throw new Error(linked.error.code);
    expect(await link(linked.value, [ready, paused])).toEqual(linked);
    const view = await make(ViewCampaign).execute(admin, { campaignId: campaign.id });
    expect(view).toMatchObject({
      ok: true,
      value: {
        parts: {
          state: 'read',
          notReady: 1,
          // Linked together, so their order is not defined.
          items: expect.arrayContaining([
            expect.objectContaining({ promotionId: ready, issues: [] }),
            expect.objectContaining({ promotionId: paused, issues: ['paused', 'test-mode'] }),
          ]) as unknown,
        },
      },
    });
    // The offers are read as the caller, never as the system.
    expect(offers.contexts.every((context) => context === admin)).toBe(true);
    const other = await created();
    expect(codeOf(await link(other, [offer(), ready]))).toBe('marketing.promotion-taken');
    const untouched = await make(ViewCampaign).execute(admin, { campaignId: other.id });
    expect(untouched).toMatchObject({ value: { campaign: { version: 1 }, parts: { items: [] } } });
    // Taking one out frees it; removing needs no read of promotions.
    offers.refuse = 'denied';
    expect(codeOf(await link(linked.value, [paused]))).toBe('ok');
    offers.refuse = null;
    expect(codeOf(await link(other, [ready]))).toBe('ok');
  });

  it('shows itself without its offers when they cannot be read, and links nothing then', async () => {
    const promotion = offer();
    const campaign = await created();
    const input = { ...target(campaign), promotionIds: [promotion] };
    for (const [refuse, expected] of [
      ['denied', 'access.denied'],
      ['off', 'marketing.promotions-off'],
      ['unavailable', 'marketing.promotions-unavailable'],
    ] as const) {
      offers.refuse = refuse;
      expect(codeOf(await make(SetCampaignPromotions).execute(admin, input))).toBe(expected);
      const view = await make(ViewCampaign).execute(admin, { campaignId: campaign.id });
      expect(view).toMatchObject({ ok: true, value: { parts: { state: refuse, count: 0 } } });
    }
  });

  // ---- its site content ----------------------------------------------------------------------

  const piece = (
    kind: ContentKind,
    change: Partial<CampaignContentView> = {},
  ): CampaignContentView => {
    const view: CampaignContentView = {
      kind,
      id: ids.next<'CampaignContent'>(),
      slideId: kind === 'SLIDE' ? ids.next<'CampaignContent'>() : null,
      name: `${kind} ${run}`,
      detail: null,
      status: 'live',
      startsAt: null,
      endsAt: null,
      placed: true,
      areas: kind === 'POPUP' ? [] : null,
      ...change,
    };
    content.known.set(contentKey(view), view);
    return view;
  };
  const refOf = ({ kind, id, slideId }: ContentRef) =>
    slideId === null ? { kind, id } : { kind, id, slideId };
  const setContent = (to: CampaignRecord, refs: readonly unknown[]) =>
    make(SetCampaignContent).execute(admin, { ...target(to), content: refs });
  const contentOf = async (campaign: CampaignRecord) => {
    const view = await make(ViewCampaign).execute(admin, { campaignId: campaign.id });
    if (!view.ok) throw new Error(view.error.code);
    return view.value.content;
  };

  it('links pages, popups, slides and showcases as a set, and says what is not ready', async () => {
    const page = piece('PAGE', { detail: '/l/ramadan' });
    const popup = piece('POPUP', { status: 'pending' });
    const slide = piece('SLIDE');
    const sameSlider = piece('SLIDE', { id: slide.id });
    const showcase = piece('SHOWCASE', { placed: false });
    const campaign = await created();
    const all = [page, popup, slide, sameSlider, showcase].map(refOf);
    const linked = await setContent(campaign, [...all, refOf(page)]);
    if (!linked.ok) throw new Error(linked.error.code);
    expect(linked.value.version).toBe(2);
    // The same set again changes nothing.
    expect(await setContent(linked.value, all)).toEqual(linked);
    const shown = await contentOf(campaign);
    expect(shown.notReady).toBe(2);
    expect(shown.items).toHaveLength(5);
    expect(
      Object.fromEntries(
        shown.items.map((item) => [contentKey(item), [item.content, item.issues]]),
      ),
    ).toEqual({
      [contentKey(page)]: [page, []],
      [contentKey(popup)]: [popup, ['waiting-approval']],
      [contentKey(slide)]: [slide, []],
      [contentKey(sameSlider)]: [sameSlider, []],
      [contentKey(showcase)]: [showcase, ['not-on-page']],
    });
    expect(audited.at(-1)).toMatchObject({ action: 'marketing.campaign.content-changed' });
    // The content is read as the caller, never as the system.
    expect(content.contexts.every((context) => context === admin)).toBe(true);

    // The same piece may be in another campaign too.
    expect(codeOf(await setContent(await created(), all))).toBe('ok');
    // One slide is taken out, the other of its slider stays; removing needs no read of storefront.
    content.refuse.set('SLIDE', 'denied');
    const fewer = await setContent(linked.value, [page, sameSlider].map(refOf));
    if (!fewer.ok) throw new Error(fewer.error.code);
    content.refuse.clear();
    expect((await contentOf(campaign)).items.map(contentKey).sort()).toEqual(
      [page, sameSlider].map(contentKey).sort(),
    );
    // Gone from the site, still in the campaign until someone takes it out.
    content.known.delete(contentKey(page));
    expect((await contentOf(campaign)).items).toContainEqual(
      expect.objectContaining({ kind: 'PAGE', content: null, issues: ['missing'] }),
    );
    // A draft is deleted with its links.
    expect(codeOf(await make(DeleteCampaign).execute(admin, target(fewer.value)))).toBe('ok');
  });

  it('links nothing it cannot read, that is archived or that has a wrong shape', async () => {
    const page = piece('PAGE');
    const campaign = await created();
    const unknown = { kind: 'POPUP', id: ids.next() };
    const archived = piece('SHOWCASE', { status: 'archived' });
    expect(await setContent(campaign, [refOf(page), unknown, refOf(archived)])).toMatchObject({
      error: {
        fields: [
          { path: 'content.1', code: 'not-found' },
          { path: 'content.2', code: 'archived' },
        ],
      },
    });
    for (const wrong of [
      { kind: 'BANNER', id: page.id },
      { kind: 'PAGE', id: 'x' },
      { kind: 'PAGE', id: page.id, slideId: page.id },
      { kind: 'SLIDE', id: page.id },
    ]) {
      expect(await setContent(campaign, [wrong])).toMatchObject({
        error: { fields: [{ path: 'content.0', code: 'value' }] },
      });
    }
    // One slide id in two sliders cannot be stored twice: refused at its field, not a database error.
    const slide = { kind: 'SLIDE', id: ids.next(), slideId: ids.next() };
    expect(await setContent(campaign, [slide, slide, { ...slide, id: ids.next() }])).toMatchObject({
      error: { fields: [{ path: 'content.2', code: 'duplicate' }] },
    });
    expect(await setContent(campaign, Array(51).fill(refOf(page)))).toMatchObject({
      error: { fields: [{ path: 'content', code: 'too-many' }] },
    });
    content.refuse.set('PAGE', 'denied');
    expect(codeOf(await setContent(campaign, [refOf(page)]))).toBe('access.denied');
    content.refuse.set('PAGE', 'unavailable');
    expect(codeOf(await setContent(campaign, [refOf(page)]))).toBe('marketing.content-unavailable');
    expect(await contentOf(campaign)).toEqual({
      items: [],
      notReady: 0,
      byCampaignDates: false,
    });
  });

  it('hides only the kinds the caller may not read, and changes nothing after the end', async () => {
    const [page, popup] = [piece('PAGE'), piece('POPUP')];
    const linked = await setContent(await planned(), [page, popup].map(refOf));
    if (!linked.ok) throw new Error(linked.error.code);
    content.refuse.set('POPUP', 'denied');
    const shown = await contentOf(linked.value);
    expect(shown.notReady).toBe(0);
    expect(shown.items.map(({ kind, state, content: view }) => [kind, state, view])).toEqual([
      ['PAGE', 'read', page],
      ['POPUP', 'denied', null],
    ]);
    try {
      clock.set(Temporal.Instant.from('2027-03-10T14:00:00Z'));
      // An ended campaign takes nothing new, but gives its content back.
      const more = [page, popup, piece('PAGE')].map(refOf);
      expect(codeOf(await setContent(linked.value, more))).toBe('marketing.invalid-state');
      expect(codeOf(await setContent(linked.value, []))).toBe('ok');
      expect((await contentOf(linked.value)).items).toEqual([]);
    } finally {
      clock.set(NOW);
    }
  });

  /** Turns `marketing.campaignDisplay` on for the use cases made after it. */
  const showByCampaignDates = () => {
    const policy = new ConfigMarketingPolicy(markets, new FakeTaxTopics());
    deps = {
      ...deps,
      policy: {
        settings: (of) => {
          const settings = policy.settings(of);
          return settings === null ? null : { ...settings, campaignDisplay: true };
        },
      },
    };
  };

  it('answers the times of the planned campaigns of a piece, and only where they decide', async () => {
    const [popup, slide, page] = [piece('POPUP'), piece('SLIDE'), piece('PAGE')];
    const twin = { ...slide, id: ids.next<'CampaignContent'>() };
    const first = await planned();
    const later = { startsAt: '2027-04-01T14:00:00Z', endsAt: '2027-04-08T14:00:00Z' };
    const second = await planned(later);
    for (const [campaign, pieces] of [
      [first, [popup, slide]],
      [second, [popup]],
      // A draft decides nothing.
      [await created(), [popup, page]],
    ] as const) {
      expect(codeOf(await setContent(campaign, pieces.map(refOf)))).toBe('ok');
    }
    const asked = { refs: [popup, slide, twin, page] };
    const buyer = testCallContext(market, 'anonymous', 'marketing-db-buyer');
    const times = async (context: CallContext = buyer) => {
      const read = await make(ViewContentTimes).execute(context, asked);
      if (!read.ok) return codeOf(read);
      return Object.fromEntries(
        [...read.value].map(([key, list]) => [key, list.map(({ start }) => String(start)).sort()]),
      );
    };
    expect(await times()).toEqual({});
    showByCampaignDates();
    expect(await times()).toEqual({
      [contentKey(popup)]: [String(first.startsAt), String(second.startsAt)],
      [contentKey(slide)]: [String(first.startsAt)],
    });
    expect((await contentOf(first)).byCampaignDates).toBe(true);
    // What storefront asks, for a buyer and for the system actor.
    const source = new StorefrontCampaignTimes(
      make(ViewContentTimes),
      make(ViewContentTimesSystem),
    );
    for (const context of [buyer, testCallContext(market, 'system', 'marketing-db-system')]) {
      const answer = await source.timesOf(context, asked.refs);
      expect([...answer.keys()].sort()).toEqual([popup, slide].map(contentKey).sort());
    }
    // Another Market never sees them.
    expect(
      await times(
        testCallContext(marketOf(otherMarketOf(code)), 'anonymous', 'marketing-db-other'),
      ),
    ).toEqual({});
    expect(codeOf(await make(ViewContentTimesSystem).execute(buyer, asked))).toBe('access.denied');
  });

  it('tells the editors which campaigns decide, and what is hidden now', async () => {
    const [popup, slide, page, free] = [
      piece('POPUP'),
      piece('SLIDE'),
      piece('PAGE'),
      piece('SHOWCASE'),
    ];
    const first = await planned({ name: 'Ramadan' });
    const second = await planned({
      name: 'Eid',
      startsAt: '2027-04-01T14:00:00Z',
      endsAt: '2027-04-08T14:00:00Z',
    });
    for (const [campaign, pieces] of [
      [second, [popup]],
      [first, [popup, slide, page]],
      // A draft decides nothing.
      [await created(), [popup, free]],
    ] as const) {
      expect(codeOf(await setContent(campaign, pieces.map(refOf)))).toBe('ok');
    }
    const ask = async (
      type: typeof ViewPopupCampaigns | typeof ViewSlideCampaigns | typeof ViewShowcaseCampaigns,
      asked: unknown,
      context = admin,
    ) => {
      const read = await make<InstanceType<typeof type>>(type).execute(context, { ids: asked });
      if (!read.ok) return codeOf(read);
      const { byCampaignDates, items } = read.value;
      return byCampaignDates
        ? items.map(({ id, hidden, campaigns }) => [
            id,
            hidden,
            campaigns.map(({ name, state }) => `${name} ${state}`),
          ])
        : 'off';
    };
    expect(await ask(ViewPopupCampaigns, [popup.id])).toBe('off');
    expect((await contentOf(first)).items.map(({ hidden }) => hidden)).toEqual([
      false,
      false,
      false,
    ]);
    showByCampaignDates();
    const hiddenOf = async () =>
      Object.fromEntries((await contentOf(first)).items.map(({ kind, hidden }) => [kind, hidden]));
    try {
      const before = [popup.id, true, ['Ramadan SCHEDULED', 'Eid SCHEDULED']];
      expect(await ask(ViewPopupCampaigns, [popup.id, popup.id, slide.slideId])).toEqual([before]);
      // A slide by its own id; what only a draft holds is not touched.
      expect(await ask(ViewSlideCampaigns, [slide.slideId, slide.id])).toEqual([
        [slide.slideId, true, ['Ramadan SCHEDULED']],
      ]);
      expect(await ask(ViewShowcaseCampaigns, [free.id])).toEqual([]);
      expect(await hiddenOf()).toEqual({ PAGE: false, POPUP: true, SLIDE: true });

      clock.set(Temporal.Instant.from('2027-02-07T14:00:00Z'));
      expect(await ask(ViewPopupCampaigns, [popup.id])).toEqual([
        [popup.id, false, ['Ramadan RUNNING', 'Eid SCHEDULED']],
      ]);
      expect(await hiddenOf()).toEqual({ PAGE: false, POPUP: false, SLIDE: false });

      // Over, but a popup that another campaign runs still shows.
      clock.set(Temporal.Instant.from('2027-04-02T14:00:00Z'));
      expect(await ask(ViewPopupCampaigns, [popup.id])).toEqual([
        [popup.id, false, ['Ramadan ENDED', 'Eid RUNNING']],
      ]);
      expect(await hiddenOf()).toEqual({ PAGE: false, POPUP: false, SLIDE: true });
    } finally {
      clock.set(NOW);
    }
    expect(await ask(ViewPopupCampaigns, [popup.id], adminOf(otherMarketOf(code)))).toEqual([]);
    for (const wrong of [null, [], ['x'], Array(101).fill(popup.id)]) {
      expect(await ask(ViewPopupCampaigns, wrong)).toBe('validation.failed');
    }
    const buyer = testCallContext(market, 'anonymous', 'marketing-db-buyer');
    expect(await ask(ViewPopupCampaigns, [popup.id], buyer)).toMatch(/^access\./);
  });

  it('refuses the rows of site content the domain never makes, and any change of a link', async () => {
    const campaign = await created();
    const attempt = (kind: string, sliderId: string | null) =>
      stateOf(
        sql.query(
          `INSERT INTO marketing.campaign_contents (market_id, tenant_id, campaign_id, kind,
             content_id, slider_id, added_at, added_by_account_id)
           VALUES ($1, $2, $3, $4, $5, $6, now(), $5)`,
          [market.marketId, market.tenantId, campaign.id, kind, ids.next(), sliderId],
        ),
      );
    expect(await attempt('SLIDE', ids.next())).toBe('allowed');
    for (const [kind, sliderId] of [
      ['BANNER', null],
      ['SLIDE', null],
      ['PAGE', ids.next()],
    ] as const) {
      expect([kind, await attempt(kind, sliderId)]).toEqual([kind, CHECK]);
    }
    const update = sql.query('UPDATE marketing.campaign_contents SET kind = kind');
    expect(await stateOf(update)).toBe(NO_PRIVILEGE);
  });

  // ---- the zones of a local campaign ---------------------------------------------------------

  it('takes only delivery zones the Market has, and asks again when it is planned', async () => {
    const local = (list: string[]) => terms({ kind: 'LOCAL', zones: list });
    expect(await make(CreateCampaign).execute(admin, { terms: local(['nowhere', 'zone-a']) }))
      // Zones are kept in order of their code.
      .toMatchObject({ error: { fields: [{ path: 'zones.0', code: 'not-found' }] } });
    const campaign = await created({ kind: 'LOCAL', zones: ['zone-a'] });
    const edit = (from: CampaignRecord, list: string[]) =>
      make(EditCampaign).execute(admin, { ...target(from), terms: local(list) });
    // The zone was archived since: other edits still work, planning does not.
    zones.delete('zone-a');
    expect(await edit(campaign, ['zone-a', 'zone-d'])).toMatchObject({
      error: { fields: [{ path: 'zones.1', code: 'not-found' }] },
    });
    const edited = await edit(campaign, ['zone-a', 'zone-b']);
    if (!edited.ok) throw new Error(edited.error.code);
    expect(await make(ScheduleCampaign).execute(admin, target(edited.value))).toMatchObject({
      error: { fields: [{ path: 'zones.0', code: 'not-found' }] },
    });
    const kept = await edit(edited.value, ['zone-b']);
    if (!kept.ok) throw new Error(kept.error.code);
    expect(codeOf(await make(ScheduleCampaign).execute(admin, target(kept.value)))).toBe('ok');
  });

  // ---- the budget while it runs --------------------------------------------------------------

  describe('the budget check', () => {
    const START = Temporal.Instant.from('2027-02-07T14:00:00Z');
    let spend: FakeSpend;
    let outbox: RecordingModuleOutbox;
    beforeEach(() => {
      spend = new FakeSpend();
      outbox = new RecordingModuleOutbox(MARKETING_EVENTS);
    });
    afterEach(() => clock.set(NOW));
    const system = testCallContext(market, 'system', 'marketing-budget-1');
    const check = async (at: Temporal.Instant = START) => {
      clock.set(at);
      const { unitOfWork, campaigns } = deps;
      const use = new CheckCampaignBudgets(gate, {
        unitOfWork,
        campaigns,
        spend,
        outbox,
        ids,
        clock,
      });
      const result = await use.execute(system, undefined);
      if (!result.ok) throw new Error('the check was refused');
      return result.value;
    };
    const withOffers = async (budgetMinor: string | null, promotionIds: Id<'Promotion'>[]) => {
      const campaign = await created({ budgetMinor });
      const linked = await make(SetCampaignPromotions).execute(admin, {
        ...target(campaign),
        promotionIds,
      });
      if (!linked.ok) throw new Error(linked.error.code);
      const plan = await make(ScheduleCampaign).execute(admin, target(linked.value));
      if (!plan.ok) throw new Error(plan.error.code);
      return plan.value;
    };
    const stored = async (campaign: CampaignRecord) => {
      const view = await make(ViewCampaign).execute(admin, { campaignId: campaign.id });
      if (!view.ok) throw new Error(view.error.code);
      return view.value;
    };
    const alertsOf = (campaign: CampaignRecord) =>
      outbox.events
        .filter((event) => event.payload['campaignId'] === campaign.id)
        .map((event) => event.payload['alert']);

    it('counts what the platform pays from the start, warns once at 80% and stops at the budget', async () => {
      const [one, two] = [offer(), offer()];
      const campaign = await withOffers('1000', [one, two]);
      // Spent before the campaign, so not the campaign's.
      spend.paid.set(one, 5000n).set(two, 0n);
      await check(START.subtract({ minutes: 5 }));
      expect((await stored(campaign)).campaign.spend.checkedAt).toBeNull();
      await check();
      expect((await stored(campaign)).campaign.spend).toEqual({
        minor: 0n,
        level: 'OK',
        checkedAt: START,
      });
      spend.paid.set(one, 5700n).set(two, 100n);
      await check();
      await check();
      const near = await stored(campaign);
      // The check leaves the version alone, so an open form is not refused.
      expect(near.campaign).toMatchObject({
        version: campaign.version,
        spend: { minor: 800n, level: 'NEAR' },
      });
      expect(near.parts).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({ promotionId: one, countedMinor: 700n }),
          expect.objectContaining({ promotionId: two, countedMinor: 100n }),
        ]) as unknown,
      });
      expect(alertsOf(campaign)).toEqual(['near-limit']);
      expect(spend.stops).toEqual([]);

      spend.paid.set(two, 300n);
      await check();
      // Started again by an admin without a higher budget: paused again, told once.
      await check();
      expect(alertsOf(campaign)).toEqual(['near-limit', 'used-up']);
      expect(spend.stops.map((stop) => [...stop].sort())).toEqual([
        [one, two].sort(),
        [one, two].sort(),
      ]);
      expect((await stored(campaign)).campaign.spend).toMatchObject({
        minor: 1000n,
        level: 'USED_UP',
      });

      // A higher budget lets it run, and is warned about again.
      const now = await stored(campaign);
      const raised = await make(EditCampaign).execute(admin, {
        ...target(now.campaign),
        terms: terms({ budgetMinor: '1100' }),
      });
      expect(codeOf(raised)).toBe('ok');
      spend.stops.length = 0;
      await check();
      expect(spend.stops).toEqual([]);
      expect((await stored(campaign)).campaign.spend.level).toBe('NEAR');
    });

    it('keeps what a removed offer had spent, and counts a refund down', async () => {
      const [stays, leaves] = [offer(), offer()];
      const campaign = await withOffers('100000', [stays, leaves]);
      spend.paid.set(stays, 0n).set(leaves, 0n);
      await check();
      spend.paid.set(stays, 400n).set(leaves, 250n);
      await check();
      const removed = await make(SetCampaignPromotions).execute(admin, {
        ...target(campaign),
        promotionIds: [stays],
      });
      expect(codeOf(removed)).toBe('ok');
      spend.paid.set(leaves, 9000n).set(stays, 300n);
      await check();
      expect((await stored(campaign)).campaign.spend.minor).toBe(550n);
    });

    it('follows a campaign with no limit without stopping it, and an ended one down for a day', async () => {
      const promotion = offer();
      const campaign = await withOffers('1000', [promotion]);
      stepUp.fresh = true;
      const open = await withOffers(null, [offer()]);
      spend.paid.set(promotion, 0n);
      await check();
      spend.paid.set(promotion, 700n);
      await check();
      const day = Temporal.Instant.from('2027-02-10T00:00:00Z');
      clock.set(day);
      const ended = await make(EndCampaign).execute(admin, target(campaign));
      expect(ended).toMatchObject({ ok: true, value: { endsAt: day } });
      expect(codeOf(await make(EndCampaign).execute(admin, target(campaign)))).toBe(
        'marketing.changed',
      );
      spend.paid.set(promotion, 5000n);
      await check(day.add({ hours: 23 }));
      // What the promotion spends after the end is its own: not counted, not told, not stopped.
      expect((await stored(campaign)).campaign.spend).toMatchObject({ minor: 700n, level: 'OK' });
      expect(alertsOf(campaign)).toEqual([]);
      expect(spend.stops).toEqual([]);
      // A refund still counts, until a day after the end.
      spend.paid.set(promotion, 600n);
      await check(day.add({ hours: 23 }));
      expect((await stored(campaign)).campaign.spend.minor).toBe(600n);
      spend.paid.set(promotion, 100n);
      await check(day.add({ hours: 25 }));
      expect((await stored(campaign)).campaign.spend.minor).toBe(600n);
      expect((await stored(open)).campaign.spend).toMatchObject({ level: 'OK' });
      expect(alertsOf(open)).toEqual([]);
    });

    it('writes nothing over a change made meanwhile, nor while promotions cannot be read', async () => {
      const promotion = offer();
      const campaign = await withOffers('1000', [promotion]);
      spend.paid.set(promotion, 0n);
      await check();
      spend.paid.set(promotion, 900n);
      for (const refuse of ['off', 'unavailable'] as const) {
        spend.refuse = refuse;
        await check();
      }
      spend.refuse = null;
      expect((await stored(campaign)).campaign.spend.minor).toBe(0n);
      let edits = 0;
      spend.meanwhile = async () => {
        if (edits++ > 0) return;
        const edit = { ...target(campaign), terms: terms({ budgetMinor: '5000' }) };
        expect(codeOf(await make(EditCampaign).execute(admin, edit))).toBe('ok');
      };
      // The first campaign read triggers the edit; only this one's version moved.
      await check();
      expect(alertsOf(campaign)).toEqual([]);
      await check();
      expect((await stored(campaign)).campaign.spend).toMatchObject({ minor: 900n, level: 'OK' });
      expect(alertsOf(campaign)).toEqual([]);
    });

    it('stops nothing when the budget was raised since it was read, and names what failed', async () => {
      const promotion = offer();
      const campaign = await withOffers('1000', [promotion]);
      spend.paid.set(promotion, 0n);
      await check();
      spend.paid.set(promotion, 1200n);
      let edits = 0;
      spend.meanwhile = async () => {
        if (edits++ > 0) return;
        const edit = { ...target(campaign), terms: terms({ budgetMinor: '5000' }) };
        expect(codeOf(await make(EditCampaign).execute(admin, edit))).toBe('ok');
      };
      await check();
      await check();
      expect(spend.stops).toEqual([]);
      expect((await stored(campaign)).campaign.spend).toMatchObject({ minor: 1200n, level: 'OK' });
      spend.meanwhile = () => {
        throw new Error('stopped', { cause: new RangeError('secret') });
      };
      const { failed } = await check();
      expect(failed).toContainEqual({ campaignId: campaign.id, error: 'RangeError' });
    });

    it('is the system actor alone, and only a running campaign can be ended', async () => {
      const { unitOfWork, campaigns } = deps;
      const use = new CheckCampaignBudgets(
        createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) }),
        {
          unitOfWork,
          campaigns,
          spend,
          outbox,
          ids,
          clock,
        },
      );
      expect(await use.execute(admin, undefined)).toMatchObject({ ok: false });
      for (const campaign of [await created(), await planned()]) {
        expect(codeOf(await make(EndCampaign).execute(admin, target(campaign)))).toBe(
          'marketing.invalid-state',
        );
      }
    });
  });

  it('keeps the occasion it has when its template leaves Market config', async () => {
    const occasion = { key: first!.key, year: 2027 };
    const campaign = await created({ occasion });
    const bare = {
      ...deps,
      policy: {
        settings: (context: Parameters<typeof deps.policy.settings>[0]) => ({
          ...deps.policy.settings(context)!,
          startingOccasions: [],
        }),
      },
    };
    const edit = (change: object) =>
      new EditCampaign(gate, bare).execute(admin, { ...target(campaign), terms: terms(change) });
    expect(codeOf(await edit({ occasion: { key: second!.key, year: 2027 } }))).toBe(
      'validation.failed',
    );
    expect(await edit({ occasion })).toMatchObject({ ok: true, value: { occasion } });
  });

  // ---- the list -----------------------------------------------------------------------------

  it('lists, counts and exports the campaigns of the Market by tab, search, filter and sort', async () => {
    const tag = `List${run}`;
    const draft = await created({ name: `${tag} a draft`, budgetMinor: null });
    const soon = await planned({ name: `${tag} b soon`, goal: 'NEW_BUYERS', budgetMinor: '500' });
    const now = await planned({
      name: `=${tag} c now`,
      startsAt: '2026-12-01T00:00:00Z',
      budgetMinor: '700',
    });
    const list = async (query: object) => {
      const result = await make(ListCampaigns).execute(admin, { query: { q: tag, ...query } });
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.value;
    };
    const idsOf = async (query: object) => (await list(query)).items.map((row) => row.campaign.id);
    expect(await idsOf({})).toHaveLength(3);
    expect(await idsOf({ view: 'draft' })).toEqual([draft.id]);
    expect(await idsOf({ view: 'scheduled' })).toEqual([soon.id]);
    expect(await idsOf({ view: 'running' })).toEqual([now.id]);
    expect(await idsOf({ view: 'ended' })).toEqual([]);
    expect(await idsOf({ goal: 'NEW_BUYERS,NEW_SELLERS' })).toEqual([soon.id]);
    expect(await idsOf({ sort: 'budget', direction: 'asc' })).toEqual([soon.id, now.id, draft.id]);
    expect(await idsOf({ sort: 'budget' })).toEqual([draft.id, now.id, soon.id]);
    expect(await list({ sort: 'name', pageSize: '2', paging: 'pages' })).toMatchObject({
      total: 3,
      hasNext: true,
    });
    expect(await list({ pageSize: '2', page: '2', paging: 'prev-next' })).toMatchObject({
      total: null,
      hasNext: false,
    });
    expect(await make(CountCampaigns).execute(admin, { query: { q: tag } })).toEqual({
      ok: true,
      value: { all: 3, draft: 1, scheduled: 1, running: 1, ended: 0 },
    });
    expect(await make(ListCampaigns).execute(admin, { query: { view: 'x', nope: '1' } })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'nope', code: 'unknown-field' }] },
    });

    const file = await make(ExportCampaigns).execute(admin, {
      query: { format: 'csv', ids: now.id, columns: 'status,budget' },
    });
    if (!file.ok) throw new Error(file.error.code);
    let text = '';
    for await (const chunk of file.value.chunks) text += String(chunk);
    expect(text).toContain('Campaign ID,Name,Status,Budget,Currency');
    // A name that starts like a formula is guarded.
    expect(text).toContain(`,'=${tag} c now,Running,`);
    const abroad = { query: { format: 'csv', ids: now.id } };
    expect(codeOf(await make(ExportCampaigns).execute(adminOf(otherMarketOf(code)), abroad))).toBe(
      'marketing.not-found',
    );
  });

  // ---- the calendar -------------------------------------------------------------------------

  it('shows campaigns by the days of the Market, and an occasion without dates until confirmed', async () => {
    // One year per run, so that dates confirmed by an earlier run do not matter.
    const year = 2030 + (Date.now() % 60);
    const start = Temporal.PlainDate.from({ year, month: 5, day: 10 }).toZonedDateTime(
      config.timezone,
    );
    const campaign = await created({
      startsAt: start.toInstant().toString(),
      endsAt: start.add({ days: 1 }).toInstant().toString(),
    });
    const page = async (from: string, to: string) => {
      const result = await make(ViewMarketingCalendar).execute(admin, { from, to });
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.value;
    };
    const shows = async (day: string) =>
      (await page(day, day)).campaigns.some((one) => one.campaign.id === campaign.id);
    // It runs on 10 May of the Market's own zone, all day and only that day.
    expect(await shows(`${year}-05-09`)).toBe(false);
    expect(await shows(`${year}-05-10`)).toBe(true);
    expect(await shows(`${year}-05-11`)).toBe(false);

    const occasionOf = async () =>
      (await page(`${year}-05-01`, `${year}-05-31`)).occasions.find(
        (one) => one.occasion.key === second!.key && one.year === year,
      );
    expect((await occasionOf())?.dates).toBeNull();
    const confirm = (startsOn: string, endsOn: string, key = second!.key) =>
      make(ConfirmOccasionDates).execute(admin, { key, year, startsOn, endsOn });
    expect(codeOf(await confirm(`${year}-05-20`, `${year}-05-22`, 'unknown'))).toBe(
      'marketing.not-found',
    );
    expect(await confirm(`${year + 1}-05-20`, `${year}-05-22`)).toMatchObject({
      error: {
        fields: [
          { path: 'startsOn', code: 'other-year' },
          { path: 'endsOn', code: 'before-start' },
        ],
      },
    });
    const confirmed = await confirm(`${year}-05-20`, `${year}-05-22`);
    if (!confirmed.ok) throw new Error(confirmed.error.code);
    expect((await occasionOf())?.dates?.startsOn.toString()).toBe(`${year}-05-20`);
    // Correcting keeps the row; confirming the same dates again writes and audits nothing.
    const corrected = await confirm(`${year}-05-21`, `${year}-05-22`);
    expect(corrected).toMatchObject({ value: { id: confirmed.value.id } });
    const before = audited.length;
    expect(codeOf(await confirm(`${year}-05-21`, `${year}-05-22`))).toBe('ok');
    expect(audited).toHaveLength(before);
    expect(await make(ViewMarketingCalendar).execute(admin, { from: 'x' })).toMatchObject({
      error: { fields: [{ path: 'from' }, { path: 'to' }] },
    });
    const long = { from: '2027-01-01', to: '2028-03-01' };
    expect(await make(ViewMarketingCalendar).execute(admin, long)).toMatchObject({
      error: { fields: [{ path: 'to', code: 'range' }] },
    });
  });

  afterEach(() => {
    // Every row a use case recorded encodes under its own definition.
    for (const entry of audited) {
      const definition = MARKETING_AUDIT_ACTIONS.find((one) => one.action === entry.action);
      expect(definition).toBeDefined();
      for (const [side, fields] of [
        [entry.before, definition!.before],
        [entry.after, definition!.after],
      ] as const) {
        if (fields !== undefined && fields !== null) {
          expect(
            encodeAuditFields(fields, side, { isKnownPermissionKey: () => false }),
          ).toMatchObject({ ok: true });
        }
      }
    }
  });
});
