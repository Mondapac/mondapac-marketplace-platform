import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { RecordingOutbox } from '../../src/modules/customers/application/testing/in-memory-account-deletion';
import type { InvitationDependencies } from '../../src/modules/customers/application/seller-invitations-flow';
import { JoinStoreByInvitation } from '../../src/modules/customers/application/use-cases/join-store-by-invitation.use-case';
import { ListInvitedCustomers } from '../../src/modules/customers/application/use-cases/list-invited-customers.use-case';
import type { ReadDeliveryAddress } from '../../src/modules/customers/application/use-cases/read-delivery-address.use-case';
import { ReadOwnExclusiveSeller } from '../../src/modules/customers/application/use-cases/read-own-exclusive-seller.use-case';
import { AccountSourceRegistry, type AccountSource } from '../../src/modules/customers';
import {
  decideAttribution,
  type SellerAttribution,
} from '../../src/modules/customers/domain/seller-invitations';
import { ConfigInvitationRules } from '../../src/modules/customers/infrastructure/config-invitation-rules';
import { PrismaCustomerReadModelRepository } from '../../src/modules/customers/infrastructure/prisma-customer-read-models.repository';
import {
  PrismaInviteLinkRepository,
  PrismaSellerAttributionRepository,
} from '../../src/modules/customers/infrastructure/prisma-seller-invitations.repository';
import { CustomersCheckoutFacadeImplementation } from '../../src/modules/customers/presentation/customers-checkout.facade';
import type { SourceDependencies } from '../../src/modules/marketing/application/source-flow';
import { ClaimOwnAccountSource } from '../../src/modules/marketing/application/use-cases/claim-own-account-source.use-case';
import { ClaimOwnSellerSource } from '../../src/modules/marketing/application/use-cases/claim-own-seller-source.use-case';
import { MoveAccountSources } from '../../src/modules/marketing/application/use-cases/move-account-sources.use-case';
import { ReadAccountSource } from '../../src/modules/marketing/application/use-cases/read-account-source.use-case';
import { ReadOwnAccountSource } from '../../src/modules/marketing/application/use-cases/read-own-account-source.use-case';
import { ReadSellerSource } from '../../src/modules/marketing/application/use-cases/read-seller-source.use-case';
import { FacadeEarlierSources } from '../../src/modules/marketing/infrastructure/facade-earlier-sources';
import { PrismaSourceRepository } from '../../src/modules/marketing/infrastructure/prisma-source.repository';
import type { PromotionsDependencies } from '../../src/modules/promotions/application/promotions-dependencies';
import { ApplyReferralCode } from '../../src/modules/promotions/application/use-cases/apply-referral-code.use-case';
import { ListReferredCustomers } from '../../src/modules/promotions/application/use-cases/list-referred-customers.use-case';
import { QualifyReferralOnDelivery } from '../../src/modules/promotions/application/use-cases/qualify-referral-on-delivery.use-case';
import { ReadOwnReferral } from '../../src/modules/promotions/application/use-cases/read-own-referral.use-case';
import { SetPromotionsStatus } from '../../src/modules/promotions/application/use-cases/set-promotions-status.use-case';
import { ViewMyReferral } from '../../src/modules/promotions/application/use-cases/view-my-referral.use-case';
import type { ReferralRecord } from '../../src/modules/promotions/domain/credit';
import { ConfigPromotionsPolicy } from '../../src/modules/promotions/infrastructure/config-promotions-policy';
import { CryptoBatchCodeCrypto } from '../../src/modules/promotions/infrastructure/crypto-batch-code-crypto';
import { PrismaCreditRepository } from '../../src/modules/promotions/infrastructure/prisma-credit.repository';
import { PrismaFreeShippingModeRepository } from '../../src/modules/promotions/infrastructure/prisma-settings.repository';
import { PrismaMarketSettingRepository } from '../../src/modules/promotions/infrastructure/prisma-market-setting.repository';
import { PrismaPromotionRepository } from '../../src/modules/promotions/infrastructure/prisma-promotion.repository';
import { PrismaReferralRepository } from '../../src/modules/promotions/infrastructure/prisma-referral.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import type { EventDelivery } from '../../src/platform/events/event-delivery';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import type { UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { olderReferralPromotion } from '../support/older-referral';
import { everyTaxTopicOpen, FakeStepUp, phase3Fakes } from '../support/promotions-fakes';
import {
  TEST_CODE_PEPPER,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { promotionsRedemptionsTestDatabaseUrl } from './test-database';
import { FakeTaxTopics } from '../support/fake-tax-topics';

// Marketing plan PR 3.2 (ADR-0065) as the application role in both Market fixtures: one source per
// buyer account and per shop. The real doors (a friend's code in promotions, a shop's invite in
// customers) claim it through the registry, also at the same moment; the older rows of both modules
// are copied; and a referral is paid only to the one source. Rows are never deleted, so every test
// makes its own accounts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const T0 = Temporal.Instant.from('2026-12-25T00:00:00Z');

describe.each(TEST_MARKETS)('account sources in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const mk = market.marketId;
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator({ now: () => Temporal.Now.instant() });
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const own = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
  const currency = own.settings(market)!.currency;
  const system = testCallContext(market, 'system', 'account-sources-system');
  const as = (
    population: 'admin' | 'seller' | 'customer',
    accountId: Id<'Account'>,
    sellerId: Id<'Seller'> | null = null,
    target: MarketContext = market,
  ): CallContext =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population,
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId,
      }),
      'account-sources-0001',
    );

  let db: Persistence;
  let sql: Client;
  let sources: SourceDependencies;
  let promotions: PromotionsDependencies;
  let customers: InvitationDependencies;
  let facts: ReturnType<typeof phase3Fakes>;
  let directory: PrismaCustomerReadModelRepository;
  let links: PrismaInviteLinkRepository;
  let attributions: PrismaSellerAttributionRepository;
  let referrals: PrismaReferralRepository;
  let program: Id<'Promotion'>;
  let tokens = 0;
  /** What happens between a door's claim and its own row. */
  let afterClaim: () => Promise<void> = () => Promise.resolve();

  const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(market, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const valueOf = <T>(result: Result<T, unknown>): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const claim = (who: Id<'Account'>, source: AccountSource, target = market) =>
    new ClaimOwnAccountSource(gate, sources).execute(as('customer', who, null, target), source);
  const sourceOf = async (accountId: Id<'Account'>) =>
    valueOf(await new ReadAccountSource(gate, sources).execute(system, { accountId }));
  const move = async () =>
    valueOf(await new MoveAccountSources(gate, sources).execute(system, undefined));
  const friend = (accountId: Id<'Account'>): AccountSource => ({ kind: 'FRIEND', accountId });
  const shop = (sellerId: Id<'Seller'>): AccountSource => ({ kind: 'SELLER', sellerId });

  const newCustomer = async () => {
    const accountId = ids.next<'Account'>();
    await inUnit(() =>
      directory.upsertDirectory(
        market,
        {
          accountId,
          email: `${accountId}@example.test`,
          displayName: 'Sam',
          status: 'active',
          emailVerified: true,
          signedUpAt: T0.subtract({ hours: 1 }),
        },
        T0,
      ),
    );
    facts.orderHistory.lastOrder.set(accountId, null);
    return accountId;
  };
  const newLink = async (sellerId = ids.next<'Seller'>()) => {
    const link = {
      id: ids.next<'SellerInviteLink'>(),
      sellerId,
      token: `S${code === 'AU' ? 'A' : 'Z'}${(tokens += 1).toString().padStart(24, '0')}`,
      createdByAccountId: ids.next<'Account'>(),
      createdAt: T0,
      revokedAt: null,
    };
    await inUnit(() => links.replace(market, link, T0));
    return link;
  };
  const codeOf = async (referrer: Id<'Account'>) => {
    // Only a buyer who has ordered may invite.
    facts.orderHistory.lastOrder.set(referrer, T0);
    const view = await new ViewMyReferral(gate, promotions).execute(as('customer', referrer), {});
    return valueOf(view).code!;
  };
  const apply = (who: Id<'Account'>, text: string) =>
    new ApplyReferralCode(gate, promotions).execute(as('customer', who), { code: text });
  const join = (who: Id<'Account'>, token: string) =>
    new JoinStoreByInvitation(gate, customers).execute(as('customer', who), { token });

  // Rows as the version before this one wrote them: straight into the owner's table.
  const oldReferral = async (
    refereeAccountId: Id<'Account'>,
    referrerAccountId: Id<'Account'>,
    createdAt: Temporal.Instant,
  ) => {
    const record: ReferralRecord = {
      id: ids.next<'Referral'>(),
      promotionId: program,
      referrerAccountId,
      refereeAccountId,
      status: 'PENDING',
      termsId: null,
      decidedBy: null,
      costMinor: null,
      releaseRequest: null,
      lastCheck: null,
      rejectReason: null,
      holdReasons: null,
      heldAt: null,
      dueAt: null,
      createdAt,
      expiresAt: T0.add({ hours: 24 * 30 }),
      decidedAt: null,
      qualifyingOrderId: null,
      qualifyingSellerOrderId: null,
    };
    await inUnit(() => referrals.insert(market, record));
  };
  const oldAttribution = async (
    accountId: Id<'Account'>,
    attributedAt: Temporal.Instant,
    over: Partial<SellerAttribution> = {},
  ) => {
    const link = await newLink();
    await inUnit(() =>
      attributions.insert(market, {
        accountId,
        sellerId: link.sellerId,
        linkId: link.id,
        attributedAt,
        status: 'active',
        rejectReason: null,
        flags: [],
        decidedByAccountId: null,
        decidedAt: null,
        version: 1,
        ...over,
      }),
    );
    return link.sellerId;
  };
  const deliverFirstOrder = async (who: Id<'Account'>) => {
    const order = {
      orderId: ids.next<'Order'>(),
      sellerOrderId: ids.next<'SellerOrder'>(),
      sellerId: ids.next<'Seller'>(),
      customerAccountId: who,
      goodsPaid: money(5000n, currency),
      exclusiveSeller: false,
      placedAt: T0.add({ hours: 1 }),
      deliveredAt: T0.add({ hours: 2 }),
      testOrder: false,
    };
    facts.orderFacts.add(order);
    const delivery: EventDelivery = {
      eventId: ids.next<'event'>(),
      subscriber: 'promotions.qualify-referral-on-delivery',
      attempt: 1,
    };
    return new QualifyReferralOnDelivery(gate, promotions).execute(system, {
      delivery,
      orderId: order.orderId,
      sellerOrderId: order.sellerOrderId,
    });
  };
  const referralRow = async (who: Id<'Account'>) =>
    (
      await sql.query(
        'SELECT status, reject_reason FROM promotions.referrals WHERE market_id = $1 AND referee_account_id = $2',
        [mk, who],
      )
    ).rows as { status: string; reject_reason: string | null }[];

  beforeAll(async () => {
    // Not the shared copy: promotions-phase3.db-spec.ts ends every referral program there.
    db = createPersistence({ databaseUrl: promotionsRedemptionsTestDatabaseUrl() });
    sql = new Client({ connectionString: promotionsRedemptionsTestDatabaseUrl() });
    await sql.connect();
    facts = phase3Fakes();
    directory = new PrismaCustomerReadModelRepository(db.service);
    links = new PrismaInviteLinkRepository(db.service);
    attributions = new PrismaSellerAttributionRepository(db.service);
    referrals = new PrismaReferralRepository(db.service);
    const registry = new AccountSourceRegistry();
    const unitOfWork: UnitOfWork = {
      run: (...args) => db.unitOfWork.run(...args),
      // The inbox has its own spec; every delivery here is a new one.
      runOnce: async (m, _delivery, work, options) => {
        const done = await db.unitOfWork.run(m, work, options);
        return done.ok ? ok({ handled: true as const, value: done.value }) : done;
      },
    };
    promotions = {
      ...facts,
      unitOfWork,
      accountSources: registry,
      promotions: new PrismaPromotionRepository(db.service),
      settings: new PrismaMarketSettingRepository(db.service),
      freeShipping: new PrismaFreeShippingModeRepository(db.service),
      credits: new PrismaCreditRepository(db.service),
      referrals,
      // The Market's own policy with the tax ruling taken as confirmed, so a reward is real.
      policy: {
        openTopics: everyTaxTopicOpen,
        settings: (m: MarketContext) => own.settings(m),
      },
      codeCrypto: new CryptoBatchCodeCrypto(TEST_CODE_PEPPER),
      stepUp: new FakeStepUp(() => clock.now()),
      audit: { record: () => Promise.resolve() },
      ids,
      clock,
    } as unknown as PromotionsDependencies;
    customers = {
      unitOfWork,
      inviteLinks: links,
      attributions,
      readModels: directory,
      outbox: new RecordingOutbox(),
      accountSources: registry,
      invitationRules: new ConfigInvitationRules(markets),
      invitationPeers: {
        identity: { ownAccountTiedToSeller: () => Promise.resolve(ok(false)) },
        engagement: { followStore: () => Promise.resolve(ok({ following: true })) },
        sellers: {
          publishedStoreSlugs: (_context: CallContext, sellerIds: readonly Id<'Seller'>[]) =>
            Promise.resolve(ok(new Map(sellerIds.map((id) => [id, 'shop'] as const)))),
        },
      },
      ids,
      clock,
    } as unknown as InvitationDependencies;
    const invited = new ListInvitedCustomers(gate, customers);
    const ownReferral = new ReadOwnReferral(gate, promotions);
    const referred = new ListReferredCustomers(gate, promotions);
    sources = {
      unitOfWork: db.unitOfWork,
      sources: new PrismaSourceRepository(db.service),
      earlier: new FacadeEarlierSources(
        new CustomersCheckoutFacadeImplementation(
          undefined as unknown as ReadDeliveryAddress,
          new ReadOwnExclusiveSeller(gate, customers),
        ),
        { invitedAfter: (context, page) => invited.execute(context, page) },
        {
          ownReferral: (context) => ownReferral.execute(context, {}),
          referredAfter: (context, page) => referred.execute(context, page),
        },
      ),
      clock,
    };
    registry.register({
      ownSource: (context) => new ReadOwnAccountSource(gate, sources).execute(context, {}),
      claimOwn: async (context, source) => {
        const claimed = await new ClaimOwnAccountSource(gate, sources).execute(context, source);
        await afterClaim();
        return claimed;
      },
      sourceOf: (context, accountId) =>
        new ReadAccountSource(gate, sources).execute(context, { accountId }),
    });

    const admin = as('admin', ids.next<'Account'>());
    valueOf(await new SetPromotionsStatus(gate, promotions).execute(admin, { status: 'active' }));
    // Another spec file may leave a live program behind: the first live one by id is used, so the
    // tests read the one a new referral gets.
    const older = olderReferralPromotion(
      {
        type: 'REFERRAL',
        name: 'Account sources',
        funding: 'PLATFORM',
        startsAt: '2026-10-01T00:00:00Z',
        budgetMinor: '100000',
        testMode: false,
        reward: { kind: 'FIXED', amountMinor: '1000' },
        refereeRewardMinor: '800',
        maxUsesPerCustomer: 2,
      },
      {
        id: ids.next<'Promotion'>(),
        currency: promotions.policy.settings(market)!.currency,
        createdByAccountId: ids.next<'Account'>(),
        createdAt: T0,
      },
    );
    await db.unitOfWork.run(market, async () =>
      ok(await promotions.promotions.insert(market, older)),
    );
    program = (
      await inUnit(() => promotions.promotions.listLiveOfTypes(market, T0, ['REFERRAL']))
    )[0]!.id;
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  it('guards the tables: scope, kinds, nobody their own source, never deleted', async () => {
    const [a, b] = [ids.next(), ids.next()];
    const put = (
      table: string,
      subject: string,
      kind: string,
      source: string,
      marketId: string = mk,
    ) =>
      sql
        .query(
          `INSERT INTO marketing.${table} VALUES ($1, 'default', $2, $3, $4, now()) ON CONFLICT DO NOTHING`,
          [marketId, subject, kind, source],
        )
        .then(
          () => 'ok',
          (error: { code?: string }) => error.code,
        );
    expect(await put('account_sources', a, 'FRIEND', a)).toBe(CHECK);
    expect(await put('account_sources', a, 'AGENT', b)).toBe(CHECK);
    expect(await put('account_sources', a, 'FRIEND', b, 'au')).toBe(CHECK);
    expect(await put('seller_sources', a, 'FRIEND', b)).toBe(CHECK);
    expect(await put('seller_sources', a, 'SELLER', a)).toBe(CHECK);
    const refused = (text: string) =>
      sql.query(text).then(
        () => 'ok',
        (error: { code?: string }) => error.code,
      );
    expect(await refused('DELETE FROM marketing.account_sources')).toBe(NO_PRIVILEGE);
    expect(await refused('DELETE FROM marketing.seller_sources')).toBe(NO_PRIVILEGE);
    expect(await refused("UPDATE marketing.account_sources SET kind = 'SELLER'")).toBe(
      NO_PRIVILEGE,
    );
    expect(await refused("UPDATE marketing.seller_sources SET kind = 'SELLER'")).toBe(NO_PRIVILEGE);
  });

  it('keeps the first claim, repeats it, and keeps the Markets apart', async () => {
    const who = ids.next<'Account'>();
    const [first, second] = [friend(ids.next<'Account'>()), shop(ids.next<'Seller'>())];
    expect(await claim(who, first)).toEqual(ok('held'));
    expect(await claim(who, first)).toEqual(ok('held'));
    expect(await claim(who, second)).toEqual(ok('taken'));
    expect(await sourceOf(who)).toEqual(first);
    expect(await claim(who, second, other)).toEqual(ok('held'));
    expect(await sourceOf(who)).toEqual(first);
  });

  it('gives one of many claims at the same moment', async () => {
    const who = ids.next<'Account'>();
    const claims = Array.from({ length: 6 }, (_, n) =>
      n % 2 === 0 ? friend(ids.next<'Account'>()) : shop(ids.next<'Seller'>()),
    );
    const outcomes = (await Promise.all(claims.map((c) => claim(who, c)))).map(valueOf);
    expect(outcomes.filter((outcome) => outcome === 'held')).toHaveLength(1);
    expect(await sourceOf(who)).toEqual(claims[outcomes.indexOf('held')]);
  });

  it('two links at once: one brings the buyer, and the first order pays that one only', async () => {
    for (let round = 0; round < 8; round += 1) {
      const referrer = await newCustomer();
      const buyer = await newCustomer();
      const referralCode = await codeOf(referrer);
      const link = await newLink();
      const [applied, joined] = await Promise.all([
        apply(buyer, referralCode),
        join(buyer, link.token),
      ]);
      expect([applied.ok, joined.ok].filter(Boolean)).toHaveLength(1);
      const winner = applied.ok ? friend(referrer) : shop(link.sellerId);
      expect(await sourceOf(buyer)).toEqual(winner);
      expect(applied.ok ? joined : applied).toMatchObject({
        ok: false,
        error: {
          code: applied.ok
            ? 'customers.invitation-not-eligible'
            : 'promotions.referral-not-eligible',
        },
      });
      const attribution = await inUnit(() => attributions.findOf(market, buyer));
      expect(attribution === null).toBe(applied.ok);
      expect(await referralRow(buyer)).toHaveLength(applied.ok ? 1 : 0);

      const before = facts.walletCredit.grants.length;
      expect(valueOf(await deliverFirstOrder(buyer))).toEqual({
        outcome: applied.ok ? 'issued' : 'nothing',
      });
      expect(facts.walletCredit.grants.length - before).toBe(applied.ok ? 2 : 0);
    }
  });

  it('refuses the second door in either order, and lets a repeat finish a half-made claim', async () => {
    const referrer = await newCustomer();
    const referralCode = await codeOf(referrer);
    const link = await newLink();

    const byShop = await newCustomer();
    expect((await join(byShop, link.token)).ok).toBe(true);
    expect(await apply(byShop, referralCode)).toEqual({
      ok: false,
      error: { code: 'promotions.referral-not-eligible' },
    });
    const byFriend = await newCustomer();
    expect((await apply(byFriend, referralCode)).ok).toBe(true);
    expect(await join(byFriend, link.token)).toEqual({
      ok: false,
      error: { code: 'customers.invitation-not-eligible' },
    });

    // The process stopped after the claim: the same code works again, another one does not, and
    // the answer to a wrong code says nothing about which codes exist.
    const halfway = await newCustomer();
    expect(await claim(halfway, friend(referrer))).toEqual(ok('held'));
    const stranger = await codeOf(await newCustomer());
    for (const wrong of [stranger, [...stranger].reverse().join('')]) {
      expect(await apply(halfway, wrong)).toEqual({
        ok: false,
        error: { code: 'promotions.referral-not-eligible' },
      });
    }
    expect((await apply(halfway, referralCode)).ok).toBe(true);
    const halfwayShop = await newCustomer();
    expect(await claim(halfwayShop, shop(link.sellerId))).toEqual(ok('held'));
    expect((await join(halfwayShop, link.token)).ok).toBe(true);
  });

  it('sees a row nobody copied yet: the older source holds', async () => {
    const referrer = await newCustomer();
    const referralCode = await codeOf(referrer);
    const link = await newLink();

    const invited = await newCustomer();
    const sellerId = await oldAttribution(invited, T0.subtract({ hours: 3 }));
    expect((await apply(invited, referralCode)).ok).toBe(false);
    expect(await sourceOf(invited)).toBeNull();
    expect(await claim(invited, friend(referrer))).toEqual(ok('taken'));
    expect(await sourceOf(invited)).toEqual(shop(sellerId));

    const referred = await newCustomer();
    await oldReferral(referred, referrer, T0.subtract({ hours: 3 }));
    expect((await join(referred, link.token)).ok).toBe(false);
    expect(await sourceOf(referred)).toEqual(friend(referrer));
  });

  it('copies the older rows: the earlier of two wins, a rejected one is left, a repeat adds none', async () => {
    const referrer = await newCustomer();
    const early = T0.subtract({ hours: 5 });
    const late = T0.subtract({ hours: 4 });
    const [onlyFriend, onlyShop, friendFirst, shopFirst, rejected, claimed] = await Promise.all(
      Array.from({ length: 6 }, newCustomer),
    );
    await oldReferral(onlyFriend!, referrer, early);
    const shopA = await oldAttribution(onlyShop!, early);
    await oldReferral(friendFirst!, referrer, early);
    await oldAttribution(friendFirst!, late);
    await oldReferral(shopFirst!, referrer, late);
    const shopB = await oldAttribution(shopFirst!, early);
    await oldAttribution(rejected!, early, {
      status: 'rejected',
      rejectReason: 'admin',
      decidedByAccountId: ids.next<'Account'>(),
      decidedAt: late,
      version: 2,
    });
    // Written by a node of the version before, after a new node had claimed the account.
    const winner = friend(ids.next<'Account'>());
    expect(await claim(claimed!, winner)).toEqual(ok('held'));
    await oldAttribution(claimed!, T0.add({ hours: 1 }));

    const report = await move();
    expect(report.added).toBeGreaterThanOrEqual(4);
    expect(report.read).toBeGreaterThanOrEqual(report.added);
    expect(await sourceOf(onlyFriend!)).toEqual(friend(referrer));
    expect(await sourceOf(onlyShop!)).toEqual(shop(shopA));
    expect(await sourceOf(friendFirst!)).toEqual(friend(referrer));
    expect(await sourceOf(shopFirst!)).toEqual(shop(shopB));
    expect(await sourceOf(rejected!)).toBeNull();
    expect(await sourceOf(claimed!)).toEqual(winner);
    expect(await move()).toMatchObject({ added: 0 });
  });

  it('never changes a source when an admin restores an older attribution', async () => {
    const buyer = await newCustomer();
    const early = T0.subtract({ hours: 5 });
    await oldAttribution(buyer, early, {
      status: 'rejected',
      rejectReason: 'admin',
      decidedByAccountId: ids.next<'Account'>(),
      decidedAt: early,
      version: 2,
    });
    const referrer = await newCustomer();
    expect((await apply(buyer, await codeOf(referrer))).ok).toBe(true);
    const stored = await inUnit(() => attributions.findOf(market, buyer));
    const decided = decideAttribution(stored!, 'restore', ids.next<'Account'>(), T0);
    if (!decided.ok || decided.value === 'unchanged') throw new Error('not restored');
    const restored = decided.value;
    expect(await inUnit(() => attributions.update(market, restored, 2))).toBe(true);
    await move();
    expect(await sourceOf(buyer)).toEqual(friend(referrer));
    expect(valueOf(await deliverFirstOrder(buyer))).toEqual({ outcome: 'issued' });
  });

  it('refuses both doors when the first order is placed between their check and their row', async () => {
    const referralCode = await codeOf(await newCustomer());
    const link = await newLink();
    const [byFriend, byShop] = [await newCustomer(), await newCustomer()];
    afterClaim = async () => {
      facts.orderHistory.lastOrder.set(byFriend, T0);
      await inUnit(() =>
        directory.upsertStats(
          market,
          {
            accountId: byShop,
            firstOrderAt: T0,
            lastOrderAt: T0,
            orderCount: 1,
            spentMinor: 5000n,
            currency,
            refundCount: 0,
            refundedMinor: 0n,
          },
          T0,
        ),
      );
    };
    const outcomes = await Promise.all([apply(byFriend, referralCode), join(byShop, link.token)]);
    afterClaim = () => Promise.resolve();
    expect(outcomes.map((o) => (o.ok ? 'ok' : o.error.code))).toEqual([
      'promotions.referral-not-eligible',
      'customers.invitation-not-eligible',
    ]);
    expect(await referralRow(byFriend)).toEqual([]);
    expect(await inUnit(() => attributions.findOf(market, byShop))).toBeNull();
  });

  it('pays no referrer who did not bring the buyer, copied or not', async () => {
    const referrer = await newCustomer();
    const before = facts.walletCredit.grants.length;
    const copied = await newCustomer();
    await oldReferral(copied, referrer, T0.subtract({ hours: 2 }));
    await oldAttribution(copied, T0.subtract({ hours: 3 }));
    await move();
    expect(valueOf(await deliverFirstOrder(copied))).toEqual({ outcome: 'rejected' });
    expect(await referralRow(copied)).toEqual([
      { status: 'REJECTED', reject_reason: 'OTHER_SOURCE' },
    ]);

    const notCopied = await newCustomer();
    await oldReferral(notCopied, referrer, T0.subtract({ hours: 2 }));
    facts.exclusiveCustomers.sellers.set(notCopied, ids.next<'Seller'>());
    expect(valueOf(await deliverFirstOrder(notCopied))).toEqual({ outcome: 'rejected' });
    expect(facts.walletCredit.grants).toHaveLength(before);
  });

  it('gives a shop one source, claimed by the shop itself', async () => {
    const [seller, first, second] = [
      ids.next<'Seller'>(),
      ids.next<'Seller'>(),
      ids.next<'Seller'>(),
    ];
    const bring = (referringSellerId: Id<'Seller'>, context = as('seller', ids.next(), seller)) =>
      new ClaimOwnSellerSource(gate, sources).execute(context, { referringSellerId });
    const outcomes = (await Promise.all([bring(first), bring(second)])).map(valueOf);
    expect([...outcomes].sort()).toEqual(['held', 'taken']);
    const winner = outcomes[0] === 'held' ? first : second;
    expect(await bring(winner)).toEqual(ok('held'));
    expect(await new ReadSellerSource(gate, sources).execute(system, { sellerId: seller })).toEqual(
      ok(winner),
    );
    expect(await bring(seller)).toMatchObject({ error: { code: 'validation.failed' } });
    expect(await bring(first, as('customer', ids.next()))).toMatchObject({
      error: { code: 'access.denied' },
    });
  });
});
