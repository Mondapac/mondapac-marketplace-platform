import { ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { CampaignLinkDependencies } from '../../src/modules/marketing/application/campaign-link-flow';
import type { OrderSourceDependencies } from '../../src/modules/marketing/application/order-source-flow';
import type { CampaignOfferView } from '../../src/modules/marketing/application/ports/campaign-offers';
import type { MarketingPolicy } from '../../src/modules/marketing/application/ports/marketing-policy';
import { AddCampaignPartner } from '../../src/modules/marketing/application/use-cases/add-campaign-partner.use-case';
import { CreateCampaignLink } from '../../src/modules/marketing/application/use-cases/create-campaign-link.use-case';
import { CreateCampaign } from '../../src/modules/marketing/application/use-cases/create-campaign.use-case';
import { DeleteCampaign } from '../../src/modules/marketing/application/use-cases/delete-campaign.use-case';
import { EditCampaignLink } from '../../src/modules/marketing/application/use-cases/edit-campaign-link.use-case';
import { OpenCampaignLink } from '../../src/modules/marketing/application/use-cases/open-campaign-link.use-case';
import { RecordOrderSource } from '../../src/modules/marketing/application/use-cases/record-order-source.use-case';
import { RemoveCampaignLink } from '../../src/modules/marketing/application/use-cases/remove-campaign-link.use-case';
import { RemoveCampaignPartner } from '../../src/modules/marketing/application/use-cases/remove-campaign-partner.use-case';
import { RenameCampaignPartner } from '../../src/modules/marketing/application/use-cases/rename-campaign-partner.use-case';
import { ScheduleCampaign } from '../../src/modules/marketing/application/use-cases/schedule-campaign.use-case';
import { SetCampaignPromotions } from '../../src/modules/marketing/application/use-cases/set-campaign-promotions.use-case';
import { ViewCampaignForReport } from '../../src/modules/marketing/application/use-cases/view-campaign-for-report.use-case';
import { ViewOrderSourcesForReport } from '../../src/modules/marketing/application/use-cases/view-order-sources-for-report.use-case';
import { ViewCampaignLinks } from '../../src/modules/marketing/application/use-cases/view-campaign-links.use-case';
import { ViewLinkCounting } from '../../src/modules/marketing/application/use-cases/view-link-counting.use-case';
import type { AccountSource } from '../../src/modules/marketing/domain/source';
import { MARKETING_AUDIT_ACTIONS } from '../../src/modules/marketing/domain/audit';
import type { CampaignRecord } from '../../src/modules/marketing/domain/campaign';
import type {
  CampaignLinkRecord,
  CampaignPartnerRecord,
} from '../../src/modules/marketing/domain/campaign-link';
import { ConfigMarketingPolicy } from '../../src/modules/marketing/infrastructure/config-marketing-policy';
import { PrismaCampaignLinkRepository } from '../../src/modules/marketing/infrastructure/prisma-campaign-link.repository';
import { PrismaCampaignRepository } from '../../src/modules/marketing/infrastructure/prisma-campaign.repository';
import { PrismaOccasionRepository } from '../../src/modules/marketing/infrastructure/prisma-occasion.repository';
import { PrismaOccasionDatesRepository } from '../../src/modules/marketing/infrastructure/prisma-occasion-dates.repository';
import { PrismaSourceRepository } from '../../src/modules/marketing/infrastructure/prisma-source.repository';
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
import { FakeTaxTopics } from '../support/fake-tax-topics';

// Campaign links, partner codes and where an order came from (marketing plan PR 4.3), as the
// application role in both Market fixtures. Promotions are a fake port.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const START = '2027-02-01T00:00:00Z';
const DURING = Temporal.Instant.from('2027-02-10T00:00:00Z');
const END = '2027-03-01T00:00:00Z';

describe.each(TEST_MARKETS)('campaign links in market %s (database)', (code) => {
  const market = marketOf(code);
  const config = markets.get(market.marketId);
  const clock = new FixedClock(DURING);
  const ids = new UuidV7IdGenerator({ now: () => Temporal.Now.instant() });
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const contextOf = (marketCode: string, population: 'admin' | 'customer'): CallContext => {
    const context = marketOf(marketCode);
    const actor = testAuthenticatedActor(context, {
      population,
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    });
    return testCallContext(context, actor, 'marketing-links-db');
  };
  const admin = contextOf(code, 'admin');
  const customer = contextOf(code, 'customer');
  const run = Date.now().toString(36);
  let serial = 0;
  const slugOf = () => `t-${code.toLowerCase()}-${run}-${(serial += 1)}`;

  let db: Persistence;
  let sql: Client;
  let deps: CampaignLinkDependencies;
  let offers: Map<Id<'Promotion'>, CampaignOfferView>;
  let audited: AuditEntry[];
  /** Whether the Market counts links; the config of the two fixtures differs. */
  let counting: boolean;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  beforeEach(() => {
    clock.set(DURING);
    offers = new Map();
    audited = [];
    counting = true;
    const real = new ConfigMarketingPolicy(markets, new FakeTaxTopics());
    const policy: MarketingPolicy = {
      settings: (context) => {
        const settings = real.settings(context);
        return settings === null ? null : { ...settings, campaignLinks: counting };
      },
    };
    deps = {
      unitOfWork: db.unitOfWork,
      campaigns: new PrismaCampaignRepository(db.service),
      links: new PrismaCampaignLinkRepository(db.service),
      occasions: new PrismaOccasionRepository(db.service),
      occasionDates: new PrismaOccasionDatesRepository(db.service),
      offers: { describe: () => Promise.resolve(ok(offers)) },
      content: { describe: () => Promise.resolve(ok(new Map())) },
      zones: { codesOf: () => Promise.resolve(new Set<string>()) },
      policy,
      stepUp: new FakeStepUp(() => clock.now()),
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

  const make = <U>(type: new (g: typeof gate, d: CampaignLinkDependencies) => U): U =>
    new type(gate, deps);
  const sources = (): OrderSourceDependencies => ({
    ...deps,
    sources: new PrismaSourceRepository(db.service),
  });
  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: object }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
    result.ok ? 'ok' : result.error!.code;
  const draft = async (): Promise<CampaignRecord> =>
    unwrap(
      await make(CreateCampaign).execute(admin, {
        terms: {
          name: `Links ${run}`,
          goal: 'NEW_BUYERS',
          kind: 'PLATFORM',
          startsAt: START,
          endsAt: END,
          budgetMinor: '1000',
        },
      }),
    );
  /** A campaign planned before its start, so it runs at the clock of the tests. */
  const running = async (): Promise<CampaignRecord> => {
    clock.set(Temporal.Instant.from('2027-01-10T00:00:00Z'));
    const { id, version } = await draft();
    const planned = unwrap(
      await make(ScheduleCampaign).execute(admin, { campaignId: id, expectedVersion: version }),
    );
    clock.set(DURING);
    return planned;
  };
  const linkOf = async (campaign: CampaignRecord, slug = slugOf()): Promise<CampaignLinkRecord> =>
    unwrap(
      await make(CreateCampaignLink).execute(admin, {
        campaignId: campaign.id,
        slug,
        label: 'Bio',
        path: '/offers',
      }),
    );
  const promotion = (change: Partial<CampaignOfferView> = {}): Id<'Promotion'> => {
    const id = ids.next<'Promotion'>();
    offers.set(id, {
      id,
      name: 'Cook code',
      type: 'CART_CODE',
      code: 'COOK10',
      funding: 'PLATFORM',
      platformOwned: true,
      platformKept: false,
      status: 'ACTIVE',
      startsAt: Temporal.Instant.from(START),
      endsAt: null,
      testMode: false,
      joinedSellers: 0,
      currency: config.defaultCurrency,
      budgetMinor: 50000n,
      spentMinor: 0n,
      platformSpentMinor: 0n,
      ...change,
    });
    return id;
  };
  const partnerOf = async (
    campaign: CampaignRecord,
  ): Promise<{ partner: CampaignPartnerRecord; promotionId: Id<'Promotion'> }> => {
    const promotionId = promotion();
    unwrap(
      await make(SetCampaignPromotions).execute(admin, {
        campaignId: campaign.id,
        expectedVersion: campaign.version,
        promotionIds: [promotionId],
      }),
    );
    const partner = unwrap(
      await make(AddCampaignPartner).execute(admin, {
        campaignId: campaign.id,
        promotionId,
        name: 'Cook Sara',
      }),
    );
    return { partner, promotionId };
  };
  const open = (slug: string, change: object = {}) =>
    new OpenCampaignLink(gate, sources()).execute(customer, {
      slug,
      count: true,
      globalPrivacyControl: false,
      ...change,
    });
  const opensOf = async (campaign: CampaignRecord) =>
    unwrap(await make(ViewCampaignLinks).execute(admin, { campaignId: campaign.id })).links.map(
      (one) => one.opens,
    );
  const record = (
    change: { promotionIds?: Id<'Promotion'>[]; campaignLink?: string | null },
    context = customer,
    orderId = ids.next<'Order'>(),
  ) =>
    new RecordOrderSource(gate, sources())
      .execute(context, { orderId, promotionIds: [], campaignLink: null, ...change })
      .then((result) => ({ orderId, result }));
  const stored = async (orderId: string) =>
    (
      await sql.query<{
        partner_id: string | null;
        link_id: string | null;
        friend_invite: boolean;
      }>(
        'SELECT partner_id, link_id, friend_invite FROM marketing.order_sources WHERE market_id = $1 AND order_id = $2',
        [code, orderId],
      )
    ).rows;
  const remembered = (slug: string, openedAt = DURING) =>
    `${slug}.${Math.floor(openedAt.epochMilliseconds / 1000)}`;

  it('keeps an address unique in the Market, and another Market may use it too', async () => {
    const campaign = await running();
    const link = await linkOf(campaign);
    expect(link).toMatchObject({ active: true, version: 1, path: '/offers' });
    const again = { campaignId: campaign.id, slug: link.slug, label: 'Two', path: '/' };
    expect(codeOf(await make(CreateCampaignLink).execute(admin, again))).toBe(
      'marketing.link-taken',
    );
    const other = otherMarketOf(code);
    const found = await db.unitOfWork.run(marketOf(other), async () =>
      ok(await deps.links.findBySlug(marketOf(other), link.slug)),
    );
    expect(found).toEqual({ ok: true, value: null });
    expect(
      codeOf(
        await make(CreateCampaignLink).execute(contextOf(other, 'admin'), {
          ...again,
          slug: slugOf(),
        }),
      ),
    ).toBe('marketing.not-found');
  });

  it('adds nothing to a campaign that is over, but its links still open their page', async () => {
    const campaign = await running();
    const link = await linkOf(campaign);
    clock.set(Temporal.Instant.from(END));
    const late = { campaignId: campaign.id, slug: slugOf(), label: 'Late', path: '/' };
    expect(codeOf(await make(CreateCampaignLink).execute(admin, late))).toBe(
      'marketing.invalid-state',
    );
    expect(await open(link.slug)).toEqual(ok({ path: '/offers', counts: false }));
    const edited = await make(EditCampaignLink).execute(admin, {
      linkId: link.id,
      expectedVersion: 1,
      label: 'Bio',
      path: '/c/bread',
      active: true,
    });
    expect(edited).toMatchObject({ ok: true, value: { version: 2, slug: link.slug } });
    expect(await open(link.slug)).toEqual(ok({ path: '/c/bread', counts: false }));
  });

  it('counts an opening only when all agree, and loses none that come together', async () => {
    const campaign = await running();
    const link = await linkOf(campaign);
    expect(await open('no-such-link')).toMatchObject({
      ok: false,
      error: { code: 'marketing.not-found' },
    });
    for (const skipped of [{ count: false }, { count: 'yes' }, { globalPrivacyControl: true }]) {
      expect(await open(link.slug, skipped)).toEqual(ok({ path: '/offers', counts: false }));
    }
    const asks = () => new ViewLinkCounting(gate, sources()).execute(customer, undefined);
    expect(await asks()).toEqual(ok({ counting: true }));
    counting = false;
    expect(await open(link.slug)).toEqual(ok({ path: '/offers', counts: false }));
    expect(await asks()).toEqual(ok({ counting: false }));
    counting = true;
    expect(await opensOf(campaign)).toEqual([0]);
    const results = await Promise.all(Array.from({ length: 5 }, () => open(link.slug)));
    expect(results.map(codeOf)).toEqual(Array(5).fill('ok'));
    clock.set(DURING.add({ hours: 48 }));
    await open(link.slug);
    expect(await opensOf(campaign)).toEqual([6]);
  });

  it('removes a link only while nobody opened it; one that was used is switched off', async () => {
    const campaign = await running();
    const unused = await linkOf(campaign);
    const used = await linkOf(campaign);
    await open(used.slug);
    const remove = (linkId: string, expectedVersion: number) =>
      make(RemoveCampaignLink).execute(admin, { linkId, expectedVersion });
    expect(codeOf(await remove(unused.id, 2))).toBe('marketing.changed');
    expect(codeOf(await remove(unused.id, 1))).toBe('ok');
    expect(codeOf(await remove(unused.id, 1))).toBe('marketing.not-found');
    expect(codeOf(await remove(used.id, 1))).toBe('marketing.in-use');
    const off = { linkId: used.id, expectedVersion: 1, label: 'Bio', path: '/', active: false };
    expect(codeOf(await make(EditCampaignLink).execute(admin, off))).toBe('ok');
    expect(codeOf(await make(EditCampaignLink).execute(admin, off))).toBe('marketing.changed');
    expect(await open(used.slug)).toEqual(ok({ path: '/', counts: false }));
  });

  it('answers in-use when an opening is stored while the link is being removed', async () => {
    const link = await linkOf(await running());
    await sql.query('BEGIN');
    await sql.query(
      'INSERT INTO marketing.campaign_link_days (market_id, tenant_id, link_id, day, opens) VALUES ($1, $2, $3, $4, 1)',
      [market.marketId, market.tenantId, link.id, '2027-02-10'],
    );
    const removal = make(RemoveCampaignLink).execute(admin, {
      linkId: link.id,
      expectedVersion: 1,
    });
    // The delete does not see the opening yet and waits for its lock on the link.
    const waiting = async () => {
      const { rows } = await sql.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM pg_stat_activity WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))',
      );
      return rows[0]!.n > 0;
    };
    while (!(await waiting())) await new Promise((resolve) => setTimeout(resolve, 20));
    await sql.query('COMMIT');
    expect(codeOf(await removal)).toBe('marketing.in-use');
  });

  it('names a partner only for a cart code of this campaign, once', async () => {
    const campaign = await running();
    const { partner, promotionId } = await partnerOf(campaign);
    const add = (id: string) =>
      make(AddCampaignPartner).execute(admin, {
        campaignId: campaign.id,
        promotionId: id,
        name: 'Page B',
      });
    const refusal = (issue: string) => ({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'promotionId', code: issue }] },
    });
    expect(codeOf(await add(promotionId))).toBe('marketing.partner-taken');
    expect(await add(ids.next())).toEqual(refusal('not-found'));
    expect(await add(promotion({ type: 'FREE_SHIPPING', code: null }))).toEqual(
      refusal('not-a-code'),
    );
    expect(await add(promotion())).toEqual(refusal('not-in-campaign'));

    const renamed = await make(RenameCampaignPartner).execute(admin, {
      partnerId: partner.id,
      expectedVersion: 1,
      name: 'Cook Sara B',
    });
    expect(renamed).toMatchObject({ ok: true, value: { name: 'Cook Sara B', version: 2 } });
    // The name may be a person's: no audit entry holds it.
    expect(
      JSON.stringify(audited, (_key, value: unknown) =>
        typeof value === 'bigint' ? value.toString() : value,
      ),
    ).not.toContain('Sara');
    expect(
      audited.every((one) => MARKETING_AUDIT_ACTIONS.some((a) => a.action === one.action)),
    ).toBe(true);
    const view = unwrap(await make(ViewCampaignLinks).execute(admin, { campaignId: campaign.id }));
    expect(view.partners).toMatchObject([
      { partner: { id: partner.id }, inCampaign: true, offer: { code: 'COOK10' } },
    ]);
  });

  it('keeps where an order came from once, with the code and the link it knew', async () => {
    const campaign = await running();
    const link = await linkOf(campaign);
    const { partner, promotionId } = await partnerOf(campaign);
    const both = await record({
      promotionIds: [ids.next<'Promotion'>(), promotionId],
      campaignLink: remembered(link.slug),
    });
    expect(both.result).toEqual(ok({ recorded: true }));
    const row = [{ partner_id: partner.id, link_id: link.id, friend_invite: false }];
    expect(await stored(both.orderId)).toEqual(row);
    // The same order again changes nothing.
    await record({ promotionIds: [promotionId] }, customer, both.orderId);
    expect(await stored(both.orderId)).toEqual(row);

    // The code and the link it knew stay: neither can be removed now.
    expect(
      codeOf(
        await make(RemoveCampaignPartner).execute(admin, {
          partnerId: partner.id,
          expectedVersion: 1,
        }),
      ),
    ).toBe('marketing.in-use');
    expect(
      codeOf(
        await make(RemoveCampaignLink).execute(admin, { linkId: link.id, expectedVersion: 1 }),
      ),
    ).toBe('marketing.in-use');
  });

  it('keeps that a friend brought the buyer with every order of theirs, and never who', async () => {
    const link = await linkOf(await running());
    const broughtBy = async (source: AccountSource) => {
      const context = contextOf(code, 'customer');
      const { accountId } = context.actor as { accountId: Id<'Account'> };
      const repository = new PrismaSourceRepository(db.service);
      await db.unitOfWork.run(market, async () =>
        ok(await repository.insertAccount(market, { accountId, source, claimedAt: DURING })),
      );
      return context;
    };
    const friend = ids.next<'Account'>();
    const invited = await broughtBy({ kind: 'FRIEND', accountId: friend });
    const plain = await record({}, invited);
    expect(plain.result).toEqual(ok({ recorded: true }));
    expect(await stored(plain.orderId)).toEqual([
      { partner_id: null, link_id: null, friend_invite: true },
    ]);
    const linked = await record({ campaignLink: remembered(link.slug) }, invited);
    expect(await stored(linked.orderId)).toEqual([
      { partner_id: null, link_id: link.id, friend_invite: true },
    ]);
    const kept = await sql.query(
      'SELECT to_jsonb(s)::text AS row FROM marketing.order_sources s WHERE order_id = $1',
      [linked.orderId],
    );
    expect(JSON.stringify(kept.rows)).not.toContain(friend);
    // A shop's invite is not a friend's.
    const byShop = await broughtBy({ kind: 'SELLER', sellerId: ids.next<'Seller'>() });
    expect((await record({}, byShop)).result).toEqual(ok({ recorded: false }));
    // The same account in another Market is another buyer.
    const elsewhere = { ...invited, market: marketOf(otherMarketOf(code)) };
    const foreign = await db.unitOfWork.run(elsewhere.market, async () =>
      ok(
        await new PrismaSourceRepository(db.service).findAccount(
          elsewhere.market,
          (invited.actor as { accountId: Id<'Account'> }).accountId,
        ),
      ),
    );
    expect(foreign).toEqual(ok(null));

    const { orders } = unwrap(
      await make(ViewCampaignForReport).execute(admin, { campaignId: link.campaignId }),
    );
    expect(orders).toEqual([
      {
        orderId: linked.orderId,
        source: { kind: 'CAMPAIGN_LINK', id: link.id },
        friendIfFirst: true,
      },
    ]);
  });

  it('tells the report where every order of a period came from, over all campaigns', async () => {
    // The tables keep the orders of earlier runs: these are read by their ids.
    const orderIds = new Set<string>();
    const recordAt = async (at: Temporal.Instant, ...args: Parameters<typeof record>) => {
      clock.set(at);
      const done = await record(...args);
      orderIds.add(done.orderId);
      return done.orderId;
    };
    const first = await running();
    const link = await linkOf(first);
    const second = await running();
    const other = await linkOf(second);
    const { partner, promotionId } = await partnerOf(second);
    const drafted = await partnerOf(await draft());
    const invited = contextOf(code, 'customer');
    await db.unitOfWork.run(market, async () =>
      ok(
        await new PrismaSourceRepository(db.service).insertAccount(market, {
          accountId: (invited.actor as { accountId: Id<'Account'> }).accountId,
          source: { kind: 'FRIEND', accountId: ids.next<'Account'>() },
          claimedAt: DURING,
        }),
      ),
    );
    const opened = (slug: string) => ({ campaignLink: remembered(slug, DURING) });
    const at = Temporal.Instant.from('2027-02-16T00:00:00Z');
    const near = { from: at, to: at.add({ hours: 1 }) };
    const linked = await recordAt(at, opened(link.slug));
    const elsewhere = await recordAt(at, opened(other.slug));
    const coded = await recordAt(at, { promotionIds: [promotionId], ...opened(link.slug) });
    const ownDraft = await recordAt(at, {
      promotionIds: [drafted.promotionId],
      ...opened(link.slug),
    });
    const byFriend = await recordAt(at, {}, invited);
    // The code of a campaign that has not started brings nothing.
    await recordAt(at, { promotionIds: [drafted.promotionId] });
    await recordAt(near.to, opened(link.slug));

    const read = make(ViewOrderSourcesForReport);
    const found = unwrap(await read.execute(admin, near));
    const byLink = { source: { kind: 'CAMPAIGN_LINK', id: link.id }, friendIfFirst: false };
    expect(new Map(found.orders!.map(({ orderId, ...rest }) => [orderId as string, rest]))).toEqual(
      new Map<string, unknown>(
        [...found.orders!]
          .filter(({ orderId }) => !orderIds.has(orderId))
          .map(({ orderId, ...rest }): [string, unknown] => [orderId, rest])
          .concat([
            [linked, byLink],
            [elsewhere, { ...byLink, source: { kind: 'CAMPAIGN_LINK', id: other.id } }],
            [coded, { source: { kind: 'PARTNER_CODE', id: partner.id }, friendIfFirst: false }],
            [ownDraft, byLink],
            [byFriend, { source: null, friendIfFirst: true }],
          ]),
      ),
    );
    expect(found.countsLinks).toBe(true);
    expect(found.links.filter(({ id }) => id === link.id || id === other.id)).toHaveLength(2);
    expect(found.links).toContainEqual({
      id: link.id,
      label: link.label,
      campaignId: first.id,
      campaignName: first.name,
    });
    counting = false;
    expect(unwrap(await read.execute(admin, near)).countsLinks).toBe(false);
    expect(codeOf(await read.execute(customer, near))).toBe('access.denied');
    // At the limit some rows were not read, so nothing is told.
    const limited = await db.unitOfWork.run(market, async () =>
      ok(await deps.links.sourcesIn(market, near, 5)),
    );
    expect(limited).toEqual(ok(null));
    // Another Market has none of these orders.
    const foreign = unwrap(await read.execute(contextOf(otherMarketOf(code), 'admin'), near));
    expect(foreign.orders!.filter(({ orderId }) => orderIds.has(orderId))).toEqual([]);
  });

  it('ignores a link that is too old, unknown, unreadable or not counted by the Market', async () => {
    const link = await linkOf(await running());
    const old = remembered(link.slug, DURING.subtract({ hours: 7 * 24, seconds: 1 }));
    for (const campaignLink of [
      old,
      remembered('no-such-link'),
      link.slug,
      `${link.slug}.99999999999999`,
      `${link.slug}.9999999999`,
      '',
    ]) {
      const { orderId, result } = await record({ campaignLink });
      expect([campaignLink, result]).toEqual([campaignLink, ok({ recorded: false })]);
      expect(await stored(orderId)).toEqual([]);
    }
    counting = false;
    const off = await record({ campaignLink: remembered(link.slug) });
    expect(off.result).toEqual(ok({ recorded: false }));
  });

  it('tells the report the orders of a campaign, each with its one source', async () => {
    const campaign = await running();
    const reported = async (id: string = campaign.id) =>
      make(ViewCampaignForReport).execute(admin, { campaignId: id });
    const link = await linkOf(campaign);
    const { partner, promotionId } = await partnerOf(campaign);
    const campaignLink = remembered(link.slug);
    const linked = await record({ campaignLink });
    const coded = await record({ promotionIds: [promotionId] });
    // The code wins over the link that came before it.
    const both = await record({ promotionIds: [promotionId], campaignLink });
    const elsewhere = await running();
    await record({ campaignLink: remembered((await linkOf(elsewhere)).slug) });
    // The code of another campaign wins too while that one runs, and not while it is a draft.
    const theirs = await partnerOf(elsewhere);
    await record({ promotionIds: [theirs.promotionId], campaignLink });
    const drafted = await partnerOf(await draft());
    const beforeDraft = await record({ promotionIds: [drafted.promotionId], campaignLink });
    // After the end the link still counts for its seven days; a code is the promotion's own then.
    clock.set(Temporal.Instant.from('2027-03-03T00:00:00Z'));
    const openedLast = Temporal.Instant.from('2027-02-28T00:00:00Z');
    const late = await record({ campaignLink: remembered(link.slug, openedLast) });
    await record({ promotionIds: [promotionId] });
    const lateBoth = await record({
      promotionIds: [promotionId],
      campaignLink: remembered(link.slug, openedLast),
    });
    const lateTheirs = await record({
      promotionIds: [theirs.promotionId],
      campaignLink: remembered(link.slug, openedLast),
    });

    const found = unwrap(await reported());
    expect(found).toMatchObject({
      state: 'ENDED',
      currency: config.defaultCurrency,
      countsLinks: true,
      promotionIds: [promotionId],
    });
    const byLink = { source: { kind: 'CAMPAIGN_LINK', id: link.id }, friendIfFirst: false };
    const byCode = { source: { kind: 'PARTNER_CODE', id: partner.id }, friendIfFirst: false };
    const sorted = <Row extends { orderId: string }>(rows: readonly Row[]) =>
      [...rows].sort((a, b) => (a.orderId < b.orderId ? -1 : 1));
    expect(sorted(found.orders!)).toEqual(
      sorted([
        { orderId: linked.orderId, ...byLink },
        { orderId: coded.orderId, ...byCode },
        { orderId: both.orderId, ...byCode },
        { orderId: late.orderId, ...byLink },
        { orderId: lateBoth.orderId, ...byLink },
        { orderId: lateTheirs.orderId, ...byLink },
        { orderId: beforeDraft.orderId, ...byLink },
      ]),
    );

    expect(unwrap(await reported((await draft()).id))).toMatchObject({
      state: 'DRAFT',
      orders: [],
    });
    expect(codeOf(await reported(ids.next()))).toBe('marketing.not-found');
    expect(codeOf(await reported('nope'))).toBe('marketing.not-found');
    const elsewhereMarket = contextOf(otherMarketOf(code), 'admin');
    const foreign = await make(ViewCampaignForReport).execute(elsewhereMarket, {
      campaignId: campaign.id,
    });
    expect(codeOf(foreign)).toBe('marketing.not-found');
    expect(
      codeOf(await make(ViewCampaignForReport).execute(customer, { campaignId: campaign.id })),
    ).toBe('access.denied');
  });

  it('takes the source of an order from its customer only', async () => {
    const acting = {
      ...customer,
      actor: { ...customer.actor, actingAs: { accountId: ids.next<'Account'>() } },
    } as unknown as CallContext;
    for (const context of [admin, acting]) {
      expect(codeOf((await record({}, context)).result)).toBe('access.denied');
    }
  });

  it('keeps a draft an order came from, and deletes another with its links', async () => {
    const used = await draft();
    const { promotionId } = await partnerOf(used);
    await record({ promotionIds: [promotionId] });
    const remove = (campaign: CampaignRecord, expectedVersion: number) =>
      make(DeleteCampaign).execute(admin, { campaignId: campaign.id, expectedVersion });
    expect(codeOf(await remove(used, used.version + 1))).toBe('marketing.in-use');
    const unused = await draft();
    const link = await linkOf(unused);
    expect(codeOf(await remove(unused, unused.version))).toBe('ok');
    expect(codeOf(await open(link.slug))).toBe('marketing.not-found');
  });

  it('refuses in the tables what the domain never makes, and any change of what happened', async () => {
    const campaign = await running();
    const link = await linkOf(campaign);
    const stateOf = (text: string, values: unknown[] = []) =>
      sql.query(text, values).then(
        () => 'allowed',
        (error: { code?: string }) => error.code,
      );
    const path = 'UPDATE marketing.campaign_links SET path = $1 WHERE id = $2';
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', '/a b', '']) {
      expect([bad, await stateOf(path, [bad, link.id])]).toEqual([bad, CHECK]);
    }
    expect(await stateOf(path, ['/', link.id])).toBe('allowed');
    const insert =
      'INSERT INTO marketing.order_sources (market_id, tenant_id, order_id, link_id, link_opened_at, recorded_at) VALUES ($1, $2, $3, $4, $5, $6)';
    const row = [market.marketId, market.tenantId, ids.next()];
    expect(await stateOf(insert, [...row, null, null, END])).toBe(CHECK);
    expect(await stateOf(insert, [...row, link.id, null, END])).toBe(CHECK);
    for (const change of [
      "UPDATE marketing.campaign_links SET slug = 'x'",
      'UPDATE marketing.campaign_partners SET promotion_id = promotion_id',
      'UPDATE marketing.order_sources SET link_id = NULL',
      'DELETE FROM marketing.order_sources',
      'DELETE FROM marketing.campaign_link_days',
    ]) {
      expect([change, await stateOf(change)]).toEqual([change, NO_PRIVILEGE]);
    }
  });
});
