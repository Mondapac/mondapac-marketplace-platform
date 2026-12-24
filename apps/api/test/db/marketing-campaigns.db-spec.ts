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
import { ConfirmOccasionDates } from '../../src/modules/marketing/application/use-cases/confirm-occasion-dates.use-case';
import { CountCampaigns } from '../../src/modules/marketing/application/use-cases/count-campaigns.use-case';
import { CreateCampaign } from '../../src/modules/marketing/application/use-cases/create-campaign.use-case';
import { DeleteCampaign } from '../../src/modules/marketing/application/use-cases/delete-campaign.use-case';
import { EditCampaign } from '../../src/modules/marketing/application/use-cases/edit-campaign.use-case';
import { ExportCampaigns } from '../../src/modules/marketing/application/use-cases/export-campaigns.use-case';
import { ListCampaigns } from '../../src/modules/marketing/application/use-cases/list-campaigns.use-case';
import { ScheduleCampaign } from '../../src/modules/marketing/application/use-cases/schedule-campaign.use-case';
import { SetCampaignPromotions } from '../../src/modules/marketing/application/use-cases/set-campaign-promotions.use-case';
import { UnscheduleCampaign } from '../../src/modules/marketing/application/use-cases/unschedule-campaign.use-case';
import { ViewCampaign } from '../../src/modules/marketing/application/use-cases/view-campaign.use-case';
import { ViewMarketingCalendar } from '../../src/modules/marketing/application/use-cases/view-marketing-calendar.use-case';
import { MARKETING_AUDIT_ACTIONS } from '../../src/modules/marketing/domain/audit';
import type { CampaignRecord } from '../../src/modules/marketing/domain/campaign';
import { ConfigMarketingPolicy } from '../../src/modules/marketing/infrastructure/config-marketing-policy';
import { PrismaCampaignRepository } from '../../src/modules/marketing/infrastructure/prisma-campaign.repository';
import { PrismaOccasionDatesRepository } from '../../src/modules/marketing/infrastructure/prisma-occasion-dates.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { ExceljsSheetWriter } from '../../src/platform/list-export/exceljs-sheet-writer';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { FakeStepUp } from '../support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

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
  let stepUp: FakeStepUp;
  let audited: AuditEntry[];

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  beforeEach(() => {
    offers = new FakeOffers();
    stepUp = new FakeStepUp(() => clock.now());
    audited = [];
    deps = {
      unitOfWork: db.unitOfWork,
      campaigns: new PrismaCampaignRepository(db.service),
      occasionDates: new PrismaOccasionDatesRepository(db.service),
      offers,
      policy: new ConfigMarketingPolicy(markets),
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
    const campaign = await created();
    const link = (to: CampaignRecord, promotionIds: readonly unknown[]) =>
      make(SetCampaignPromotions).execute(admin, { ...target(to), promotionIds });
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
          platformSpentMinor: 2000n,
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
