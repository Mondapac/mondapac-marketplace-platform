import { err, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { SellerReferralDependencies } from '../../src/modules/marketing/application/seller-referral-dependencies';
import { CheckSellerReferrals } from '../../src/modules/marketing/application/use-cases/check-seller-referrals.use-case';
import { DecideSellerReferral } from '../../src/modules/marketing/application/use-cases/decide-seller-referral.use-case';
import { DrawOwnReferralLink } from '../../src/modules/marketing/application/use-cases/draw-own-referral-link.use-case';
import { JoinByReferralCode } from '../../src/modules/marketing/application/use-cases/join-by-referral-code.use-case';
import { OpenReferralCode } from '../../src/modules/marketing/application/use-cases/open-referral-code.use-case';
import { PublishReferralTerms } from '../../src/modules/marketing/application/use-cases/publish-referral-terms.use-case';
import { ViewOwnReferralProgress } from '../../src/modules/marketing/application/use-cases/view-own-referral-progress.use-case';
import { ViewOwnReferrals } from '../../src/modules/marketing/application/use-cases/view-own-referrals.use-case';
import { ViewReferralTerms } from '../../src/modules/marketing/application/use-cases/view-referral-terms.use-case';
import { ViewSellerReferral } from '../../src/modules/marketing/application/use-cases/view-seller-referral.use-case';
import type { ReferralMatch } from '../../src/modules/marketing/domain/seller-referral';
import { ConfigMarketingPolicy } from '../../src/modules/marketing/infrastructure/config-marketing-policy';
import { PrismaSellerReferralRepository } from '../../src/modules/marketing/infrastructure/prisma-seller-referral.repository';
import { PrismaSourceRepository } from '../../src/modules/marketing/infrastructure/prisma-source.repository';
import { RandomReferralCodes } from '../../src/modules/marketing/infrastructure/random-referral-codes';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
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

// Marketing plan PR 3.5 as the application role in both Market fixtures: the use cases of the shop
// referral on the real tables. What the other modules answer (the shops, their sales and their bank
// accounts) is a stand-in; their own readers have their own specs. Rows are never deleted, so every
// test makes its own shops.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const own = new ConfigMarketingPolicy(markets);
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const T0 = Temporal.Instant.from('2026-12-25T00:00:00Z');
const NOTHING = { rate: null, amount: null };
const TERMS = {
  open: true,
  goalMinor: '1000',
  goalDays: 30,
  yearlyLimit: 2,
  referrer: { rate: null, amount: { amountMinor: '5000', months: 12 } },
  shop: { rate: { rateBps: 100, months: 3, capMinor: '900' }, amount: null },
  shopRateStart: 'GOAL',
};

describe.each(TEST_MARKETS)('shop referrals in market %s (database)', (code) => {
  const market = marketOf(code);
  const mk = market.marketId;
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator({ now: () => Temporal.Now.instant() });
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'shop-referrals-system');
  const as = (
    population: 'admin' | 'seller',
    sellerId: Id<'Seller'> | null = null,
    target: MarketContext = market,
  ): CallContext =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population,
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId,
      }),
      'shop-referrals-0001',
    );
  const admin = as('admin');

  /** What the other modules know about a shop. */
  interface Shop {
    approvedAt: Temporal.Instant | null;
    selling: boolean;
    sold: bigint;
    waiting: boolean;
  }
  let db: Persistence;
  let sql: Client;
  let deps: SellerReferralDependencies;
  let stepUp: FakeStepUp;
  const shops = new Map<string, Shop>();
  let business: ReferralMatch | 'unavailable';
  let bank: ReferralMatch | 'unavailable';
  let owner: ReferralMatch | 'unavailable';
  /** When a shop last took another bank account, and which shops wait after a change. */
  const accountChanges = new Map<string, Temporal.Instant>();
  const coolingOff = new Set<string>();
  let salesDown: boolean;
  let enabled: boolean;
  let audited: { context: CallContext; entry: AuditEntry }[];

  const shop = (over: Partial<Shop> = {}) => {
    const sellerId = ids.next<'Seller'>();
    shops.set(sellerId, { approvedAt: T0, selling: true, sold: 0n, waiting: false, ...over });
    return sellerId;
  };
  const newShop = () => shop({ approvedAt: null, selling: false });
  const facts = (sellerId: Id<'Seller'>) => shops.get(sellerId)!;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    stepUp = new FakeStepUp(() => clock.now());
    deps = {
      unitOfWork: db.unitOfWork,
      referrals: new PrismaSellerReferralRepository(db.service),
      sources: new PrismaSourceRepository(db.service),
      codes: new RandomReferralCodes(),
      shops: {
        storeOf: (_context, sellerId) =>
          Promise.resolve(facts(sellerId).selling ? { slug: 'al-noor', name: 'Al Noor' } : null),
        approvedAt: (_context, sellerId) => Promise.resolve(facts(sellerId).approvedAt),
        selling: (_context, sellerIds) =>
          Promise.resolve(new Set(sellerIds.filter((id) => facts(id).selling))),
        sameBusiness: () => Promise.resolve(business),
        sameOwner: () => Promise.resolve(owner),
      },
      sales: {
        releasedIn: (_context, { sellerId }) => {
          const { sold: soldMinor, waiting } = facts(sellerId);
          return Promise.resolve(salesDown ? 'unavailable' : { soldMinor, waiting });
        },
      },
      bankAccounts: {
        same: () => Promise.resolve(bank),
        change: (_context, sellerId, since) => {
          const at = accountChanges.get(sellerId);
          return Promise.resolve({
            changed: at !== undefined && at.epochMilliseconds > since.epochMilliseconds,
            waiting: coolingOff.has(sellerId),
          });
        },
      },
      // The Market's own settings with the switch on; AU's own is off until the owner turns it on.
      policy: {
        settings: (m) => {
          const found = own.settings(m);
          return found === null ? null : { ...found, sellerReferral: enabled };
        },
      },
      stepUp,
      audit: {
        record: (context: CallContext, entry: AuditEntry) => {
          audited.push({ context, entry });
          return Promise.resolve();
        },
      },
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });
  beforeEach(async () => {
    clock.set(T0);
    business = 'different';
    bank = 'different';
    owner = 'different';
    accountChanges.clear();
    coolingOff.clear();
    salesDown = false;
    enabled = true;
    audited = [];
    await publish();
    audited = [];
  });

  const valueOf = <T>(result: Result<T, unknown>): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const terms = async () =>
    valueOf(await new ViewReferralTerms(gate, deps).execute(admin, undefined));
  const version = async () => (await terms()).versions[0]?.version ?? 0;
  const publishAt = (expectedVersion: number, over: object = {}) => {
    stepUp.fresh = true;
    return new PublishReferralTerms(gate, deps).execute(admin, {
      expectedVersion,
      terms: { ...TERMS, ...over },
    });
  };
  const publish = async (over: object = {}) => valueOf(await publishAt(await version(), over));
  const draw = (sellerId: Id<'Seller'>) =>
    new DrawOwnReferralLink(gate, deps).execute(as('seller', sellerId), undefined);
  const codeOf = async (sellerId: Id<'Seller'>) => valueOf(await draw(sellerId)).link!.code;
  const mine = async (sellerId: Id<'Seller'>) =>
    valueOf(await new ViewOwnReferrals(gate, deps).execute(as('seller', sellerId), undefined));
  /** The same list while the switch is off, which hides it from the shop. */
  const mineEvenOff = async (sellerId: Id<'Seller'>) => {
    const before = enabled;
    enabled = true;
    const { referrals } = await mine(sellerId);
    enabled = before;
    return referrals;
  };
  const progress = async (sellerId: Id<'Seller'>) =>
    valueOf(
      await new ViewOwnReferralProgress(gate, deps).execute(as('seller', sellerId), undefined),
    );
  const open = (raw: string) =>
    new OpenReferralCode(gate, deps).execute(
      testCallContext(market, 'anonymous', 'shop-referrals-anon'),
      { code: raw },
    );
  const join = async (sellerId: Id<'Seller'>, raw: string, termsVersion?: number) =>
    new JoinByReferralCode(gate, deps).execute(as('seller', sellerId), {
      code: raw,
      termsVersion: termsVersion ?? (await version()),
    });
  const check = async () =>
    valueOf(await new CheckSellerReferrals(gate, deps).execute(system, undefined));
  interface Row {
    readonly id: Id<'SellerReferral'>;
    readonly status: string;
    readonly hold_reasons: string[];
    readonly identity_holds: string[];
    readonly reject_reason: string | null;
    readonly referrer_reward_year: number | null;
    readonly referrer_reward_slot: number | null;
    readonly counted_minor: string;
    readonly version: number;
  }
  const rowOf = async (sellerId: Id<'Seller'>) =>
    (
      await sql.query<Row>(
        'SELECT * FROM marketing.seller_referrals WHERE market_id = $1 AND seller_id = $2',
        [mk, sellerId],
      )
    ).rows[0]!;
  const sourceOf = async (sellerId: Id<'Seller'>) =>
    (
      await sql.query<{ source_id: string }>(
        'SELECT source_id FROM marketing.seller_sources WHERE market_id = $1 AND seller_id = $2',
        [mk, sellerId],
      )
    ).rows.map((row) => row.source_id);
  const decide = async (sellerId: Id<'Seller'>, input: object) => {
    stepUp.fresh = true;
    const { id: referralId, version: expectedVersion } = await rowOf(sellerId);
    return new DecideSellerReferral(gate, deps).execute(admin, {
      referralId,
      expectedVersion,
      ...input,
    });
  };
  /** A new shop that joined and was approved, and sold this much. */
  const running = async (referrer: Id<'Seller'>, sold: bigint) => {
    const sellerId = newShop();
    valueOf(await join(sellerId, (await mine(referrer)).link?.code ?? (await codeOf(referrer))));
    shops.set(sellerId, { approvedAt: clock.now(), selling: true, sold, waiting: false });
    return sellerId;
  };
  const refusal = (failure: string) => err({ code: failure });

  it('publishes terms as versions, once each, with a fresh two-step code', async () => {
    const before = await version();
    const both = await Promise.all([publishAt(before), publishAt(before, { goalMinor: '2000' })]);
    // The step-up code is spent by one of them, the version by the same one.
    expect(both.filter((one) => one.ok)).toHaveLength(1);
    const read = await terms();
    expect(read.versions[0]).toMatchObject({ version: before + 1, open: true, yearlyLimit: 2 });
    expect(read.versions.map((one) => one.version)).toEqual(
      read.versions.map((_, index) => before + 1 - index),
    );
    expect(await publishAt(before)).toEqual(refusal('marketing.changed'));
    stepUp.fresh = false;
    expect(
      await new PublishReferralTerms(gate, deps).execute(admin, {
        expectedVersion: before + 1,
        terms: TERMS,
      }),
    ).toMatchObject({
      error: {
        code: 'second-factor.required',
        actionKey: 'marketing.seller-referral-terms.publish',
      },
    });
    expect(await publishAt(before + 1, { goalDays: 1 })).toMatchObject({
      error: { code: 'validation.failed', fields: [{ path: 'goalDays', code: 'range' }] },
    });
    expect(await version()).toBe(before + 1);
    expect(audited.map(({ entry }) => entry.action)).toEqual([
      'marketing.seller-referral-terms.published',
    ]);
  });

  it('gives a shop one live code; a new one ends the old, also when two are drawn at once', async () => {
    const referrer = shop();
    expect(await mine(referrer)).toMatchObject({ link: null, referrals: [], total: 0 });
    const first = await codeOf(referrer);
    expect(valueOf(await open(first.toLowerCase()))).toMatchObject({
      store: { slug: 'al-noor', name: 'Al Noor' },
      terms: { version: await version() },
    });
    const drawn = await Promise.all([draw(referrer), draw(referrer), draw(referrer)]);
    expect(drawn.some((one) => one.ok)).toBe(true);
    const live = (await mine(referrer)).link!.code;
    expect(live).not.toBe(first);
    const { rows } = await sql.query(
      'SELECT code FROM marketing.seller_referral_links WHERE market_id = $1 AND seller_id = $2 AND revoked_at IS NULL',
      [mk, referrer],
    );
    expect(rows).toEqual([{ code: live }]);
    expect(await open(first)).toEqual(refusal('marketing.referral-code-not-found'));
    expect(JSON.stringify(audited.map(({ entry }) => entry))).not.toContain(live);
  });

  it('answers the same for an unknown code, a shop that does not sell and a closed program', async () => {
    const referrer = shop();
    const raw = await codeOf(referrer);
    const no = refusal('marketing.referral-code-not-found');
    expect(await open('000000000000')).toEqual(no);
    facts(referrer).selling = false;
    expect(await open(raw)).toEqual(no);
    expect(await join(newShop(), raw)).toEqual(no);
    facts(referrer).selling = true;
    const other = marketOf(otherMarketOf(code));
    const elsewhere = testCallContext(other, 'anonymous', 'shop-referrals-anon');
    expect((await new OpenReferralCode(gate, deps).execute(elsewhere, { code: raw })).ok).toBe(
      false,
    );
    const joined = await running(referrer, 0n);
    await publish({ open: false });
    expect(await open(raw)).toEqual(no);
    expect(await join(newShop(), raw)).toEqual(no);
    expect(await draw(referrer)).toEqual(refusal('marketing.referrals-closed'));
    // Who is in goes on.
    expect(await mine(referrer)).toMatchObject({ terms: null, link: null, total: 1 });
    facts(joined).sold = 1000n;
    await check();
    enabled = false;
    await check();
    expect((await rowOf(joined)).status).toBe('REACHED');
    expect(await open(raw)).toEqual(refusal('marketing.unavailable'));
  });

  it('joins a new shop once: the first shop named is its one source', async () => {
    const [first, second] = [shop(), shop()];
    const [a, b] = [await codeOf(first), await codeOf(second)];
    const sellerId = newShop();
    expect(await join(sellerId, a, (await version()) - 1)).toEqual(refusal('marketing.changed'));
    expect(valueOf(await join(sellerId, a))).toMatchObject({
      progress: 'waiting',
      goalEndsAt: null,
    });
    expect((await join(sellerId, a)).ok).toBe(true);
    expect(await join(sellerId, b)).toEqual(refusal('marketing.referral-not-eligible'));
    expect(await sourceOf(sellerId)).toEqual([first]);
    expect((await mine(first)).referrals).toEqual([
      { number: 1, progress: 'waiting', joinedAt: null, goalEndsAt: null, rewarded: false },
    ]);
    expect((await mine(second)).total).toBe(0);
    expect(audited.filter(({ entry }) => entry.action.endsWith('.joined'))).toHaveLength(1);

    const not = refusal('marketing.referral-not-eligible');
    expect(await join(first, a)).toEqual(not);
    expect(await join(shop(), a)).toEqual(not);
    // Another source came first, from another door.
    const claimed = newShop();
    await sql.query(
      "INSERT INTO marketing.seller_sources VALUES ($1, 'default', $2, 'SELLER', $3, now())",
      [mk, claimed, second],
    );
    expect(await join(claimed, a)).toEqual(not);
    expect(await rowOf(claimed)).toBeUndefined();
    expect((await join(claimed, b)).ok).toBe(true);
  });

  it('joins once when two codes, or the same one twice, are sent at the same moment', async () => {
    const [first, second] = [shop(), shop()];
    const codes = [await codeOf(first), await codeOf(second)];
    for (let round = 0; round < 5; round += 1) {
      const sellerId = newShop();
      const answers = await Promise.all(
        [codes[0]!, codes[1]!, codes[0]!, codes[1]!].map((one) => join(sellerId, one)),
      );
      const [source] = await sourceOf(sellerId);
      const won = source === first ? 0 : 1;
      expect(answers.map((one) => one.ok)).toEqual([0, 1, 0, 1].map((n) => n === won));
    }
  });

  it('starts at the approval, counts, and ends with the time, but waits for refund windows', async () => {
    const referrer = shop();
    const sellerId = newShop();
    valueOf(await join(sellerId, await codeOf(referrer)));
    await check();
    expect(await rowOf(sellerId)).toMatchObject({ status: 'JOINED', version: 1 });
    facts(sellerId).approvedAt = T0.add({ hours: 24 });
    clock.set(T0.add({ hours: 48 }));
    await check();
    expect(await progress(sellerId)).toMatchObject({ progress: 'on-the-way', countedMinor: 0n });
    const ends = (await progress(sellerId))!.goalEndsAt!;
    expect(ends.toString()).toBe(T0.add({ hours: 31 * 24 }).toString());

    facts(sellerId).sold = 999n;
    await check();
    expect(await rowOf(sellerId)).toMatchObject({
      counted_minor: '999',
      status: 'RUNNING',
      version: 2,
    });
    // The inviting shop sees the way, not the sales.
    expect((await mine(referrer)).referrals[0]).toEqual({
      number: 1,
      progress: 'on-the-way',
      joinedAt: T0,
      goalEndsAt: ends,
      rewarded: false,
    });
    // The time is over, but a delivery made in time may still reach the ledger.
    clock.set(ends.add({ hours: 6 * 24 }));
    await check();
    expect((await rowOf(sellerId)).status).toBe('RUNNING');
    clock.set(ends.add({ hours: 8 * 24 }));
    facts(sellerId).waiting = true;
    await check();
    expect((await rowOf(sellerId)).status).toBe('RUNNING');
    facts(sellerId).waiting = false;
    salesDown = true;
    await check();
    expect((await rowOf(sellerId)).status).toBe('RUNNING');
    salesDown = false;
    await check();
    expect(await rowOf(sellerId)).toMatchObject({ status: 'EXPIRED', referrer_reward_slot: null });
    expect((await mine(referrer)).referrals[0]).toMatchObject({
      progress: 'ended',
      rewarded: false,
    });
  });

  it('gives up on a sign-up nobody approved for a year', async () => {
    const sellerId = newShop();
    valueOf(await join(sellerId, await codeOf(shop())));
    clock.set(T0.add({ hours: 366 * 24 }));
    await check();
    expect(await rowOf(sellerId)).toMatchObject({ status: 'EXPIRED', reject_reason: null });
  });

  it('refuses one business or bank account, holds what is unknown, and decides nothing blind', async () => {
    const referrer = shop();
    const outcome = async (setup: () => void) => {
      const sellerId = await running(referrer, 1000n);
      await check();
      setup();
      await check();
      const row = await rowOf(sellerId);
      business = 'different';
      bank = 'different';
      facts(referrer).selling = true;
      return [row.status, row.reject_reason, row.hold_reasons];
    };
    // `running` starts at the first check, so the second one compares.
    expect(await outcome(() => (business = 'same'))).toEqual(['REJECTED', 'SAME_BUSINESS', []]);
    expect(await outcome(() => (bank = 'same'))).toEqual(['REJECTED', 'SAME_BANK_ACCOUNT', []]);
    expect(await outcome(() => (bank = 'unknown'))).toEqual([
      'HELD',
      null,
      ['BANK_ACCOUNT_UNKNOWN'],
    ]);
    expect(await outcome(() => (facts(referrer).selling = false))).toEqual([
      'HELD',
      null,
      ['REFERRER_NOT_SELLING'],
    ]);
    expect(await outcome(() => (bank = 'unavailable'))).toEqual(['RUNNING', null, []]);
    expect((await mine(referrer)).referrals.map((one) => one.progress)).toEqual([
      'on-the-way',
      // Reached or held: the inviting shop cannot tell.
      'on-the-way',
      'on-the-way',
      'ended',
      'ended',
    ]);
    await check();
    expect((await mine(referrer)).referrals[0]!.progress).toBe('on-the-way');
  });

  it('compares a held one again every time, and approves only over a fresh comparison', async () => {
    const referrer = shop();
    bank = 'unknown';
    const [turned, fell, stale] = [
      await running(referrer, 1000n),
      await running(referrer, 1000n),
      await running(referrer, 1000n),
    ];
    await check();
    await check();
    const { version: heldAt } = await rowOf(stale);
    // The inviting shop cannot tell that an admin looks at them.
    expect((await mine(referrer)).referrals[0]).toMatchObject({
      progress: 'on-the-way',
      joinedAt: T0,
    });
    expect((await rowOf(fell)).status).toBe('HELD');
    facts(fell).sold = 10n;
    await check();
    expect(await rowOf(fell)).toMatchObject({
      status: 'RUNNING',
      hold_reasons: [],
      counted_minor: '10',
    });
    // Nothing changed for the others: no new version, so an admin's decision still fits.
    expect(await rowOf(stale)).toMatchObject({ status: 'HELD', version: heldAt });
    clock.set(T0.add({ hours: 25 }));
    bank = 'unavailable';
    await check();
    expect(await decide(stale, { decision: 'approve' })).toEqual(refusal('marketing.unavailable'));
    bank = 'unknown';
    await check();
    expect((await decide(stale, { decision: 'approve' })).ok).toBe(true);
    // The new shop now shows the bank account of the one that invited it.
    bank = 'same';
    await check();
    expect(await rowOf(turned)).toMatchObject({
      status: 'REJECTED',
      reject_reason: 'SAME_BANK_ACCOUNT',
      hold_reasons: [],
    });
  });

  it('rewards the inviting shop up to its yearly limit; the new shop always', async () => {
    const referrer = shop();
    const joined = [];
    for (let n = 0; n < 3; n += 1) joined.push(await running(referrer, 1000n));
    await check();
    await check();
    const rows = await Promise.all(joined.map(rowOf));
    expect(rows.map((row) => row.status)).toEqual(['REACHED', 'REACHED', 'REACHED']);
    expect(rows.map((row) => row.referrer_reward_slot).sort()).toEqual([1, 2, null]);
    // The next calendar year of the Market starts again at one.
    clock.set(Temporal.Instant.from('2027-02-01T00:00:00Z'));
    const later = await running(referrer, 1000n);
    await check();
    await check();
    expect(await rowOf(later)).toMatchObject({
      referrer_reward_year: 2027,
      referrer_reward_slot: 1,
    });
  });

  it('never gives one place of the year twice when checks run at the same moment', async () => {
    const referrer = shop();
    const joined = [];
    for (let n = 0; n < 4; n += 1) joined.push(await running(referrer, 1000n));
    await check();
    await Promise.all([check(), check(), check()]);
    await check();
    const rows = await Promise.all(joined.map(rowOf));
    expect(rows.every((row) => row.status === 'REACHED' && row.version === 3)).toBe(true);
    expect(
      rows
        .map((row) => row.referrer_reward_slot)
        .filter((slot) => slot !== null)
        .sort(),
    ).toEqual([1, 2]);
    const decided = audited.filter(({ entry }) => entry.action.endsWith('.decided'));
    // Every move that was written has its audit row; a run that lost its place wrote nothing.
    expect(decided.length).toBeGreaterThanOrEqual(4);
  });

  it('lets an admin approve a held one or close an open one, over the version they saw', async () => {
    const referrer = shop();
    bank = 'unknown';
    const [held, refused] = [await running(referrer, 1000n), await running(referrer, 1000n)];
    await check();
    expect(await decide(held, { decision: 'approve' })).toEqual(refusal('marketing.invalid-state'));
    await check();
    expect(await decide(held, { decision: 'approve', expectedVersion: 1 })).toEqual(
      refusal('marketing.changed'),
    );
    expect(await decide(held, { decision: 'reject' })).toMatchObject({
      error: { fields: [{ path: 'reason' }] },
    });
    expect(await decide(held, { decision: 'approve', reason: 'FRAUD' })).toMatchObject({
      error: { fields: [{ path: 'reason' }] },
    });
    const approved = valueOf(await decide(held, { decision: 'approve' }));
    expect(approved.referral).toMatchObject({
      status: 'REACHED',
      holdReasons: ['BANK_ACCOUNT_UNKNOWN'],
      referrerReward: { year: 2026, slot: 1 },
    });
    expect(approved.referral.decidedByAccountId).not.toBeNull();
    valueOf(await decide(refused, { decision: 'reject', reason: 'SAME_OWNER' }));
    expect(await rowOf(refused)).toMatchObject({
      status: 'REJECTED',
      reject_reason: 'SAME_OWNER',
      referrer_reward_slot: null,
    });
    expect(await decide(refused, { decision: 'reject', reason: 'FRAUD' })).toEqual(
      refusal('marketing.invalid-state'),
    );
    expect(await decide(held, { decision: 'approve' })).toEqual(refusal('marketing.invalid-state'));
    const view = new ViewSellerReferral(gate, deps);
    const { id: referralId } = await rowOf(held);
    expect(valueOf(await view.execute(admin, { referralId })).terms.version).toBe(await version());
    const elsewhere = as('admin', null, marketOf(otherMarketOf(code)));
    for (const [context, input] of [
      [elsewhere, { referralId }],
      [admin, { referralId: ids.next() }],
      [admin, { referralId: 'x' }],
    ] as const) {
      expect(await view.execute(context, input)).toEqual(refusal('marketing.not-found'));
    }
  });

  it('leaves a doubt about who is behind the shops to an admin, whatever a later check finds', async () => {
    const referrer = shop();
    const cases: [string, () => void][] = [
      ['BANK_ACCOUNT_UNKNOWN', () => (bank = 'unknown')],
      ['BUSINESS_UNKNOWN', () => (business = 'unknown')],
      ['OWNER_MAYBE_SAME', () => (owner = 'same')],
      ['OWNER_UNKNOWN', () => (owner = 'unknown')],
    ];
    for (const [reason, setup] of cases) {
      const sellerId = await running(referrer, 1000n);
      await check();
      setup();
      await check();
      [bank, business, owner] = ['different', 'different', 'different'];
      await check();
      expect(await rowOf(sellerId)).toMatchObject({
        status: 'HELD',
        hold_reasons: [reason],
        identity_holds: [reason],
      });
      // Below the goal and back again: the doubt is still there.
      facts(sellerId).sold = 10n;
      await check();
      expect(await rowOf(sellerId)).toMatchObject({
        status: 'RUNNING',
        hold_reasons: [],
        identity_holds: [reason],
      });
      facts(sellerId).sold = 1000n;
      await check();
      expect(await rowOf(sellerId)).toMatchObject({ status: 'HELD', hold_reasons: [reason] });
      // The database itself refuses the way round the admin.
      await expect(
        sql.query(
          "UPDATE marketing.seller_referrals SET status = 'REACHED', decided_at = now() WHERE seller_id = $1",
          [sellerId],
        ),
      ).rejects.toMatchObject({ code: CHECK });
      valueOf(await decide(sellerId, { decision: 'approve' }));
      expect(await rowOf(sellerId)).toMatchObject({ status: 'REACHED', identity_holds: [] });
    }
    // One the version before held, without the column: the next check keeps its doubt.
    const old = await running(referrer, 1000n);
    await check();
    bank = 'unknown';
    await check();
    await sql.query(
      "UPDATE marketing.seller_referrals SET identity_holds = '{}' WHERE seller_id = $1",
      [old],
    );
    await check();
    bank = 'different';
    await check();
    expect(await rowOf(old)).toMatchObject({
      status: 'HELD',
      identity_holds: ['BANK_ACCOUNT_UNKNOWN'],
    });
    owner = 'unavailable';
    const blind = await running(referrer, 1000n);
    await check();
    await check();
    expect((await rowOf(blind)).status).toBe('RUNNING');
  });

  it('holds a pair when either shop took another bank account after joining, or waits after one', async () => {
    const referrer = shop();
    accountChanges.set(referrer, T0.subtract({ hours: 1 }));
    const [clean, changed] = [await running(referrer, 1000n), await running(referrer, 1000n)];
    accountChanges.set(changed, T0.add({ hours: 1 }));
    await check();
    await check();
    expect((await rowOf(clean)).status).toBe('REACHED');
    expect(await rowOf(changed)).toMatchObject({ identity_holds: ['BANK_ACCOUNT_CHANGED'] });
    coolingOff.add(referrer);
    const waits = await running(referrer, 1000n);
    await check();
    await check();
    expect(await rowOf(waits)).toMatchObject({
      status: 'HELD',
      hold_reasons: ['BANK_ACCOUNT_CHANGED'],
    });
  });

  it('asks for a fresh two-step code to approve, not to close', async () => {
    const referrer = shop();
    owner = 'same';
    const [held, closed] = [await running(referrer, 1000n), await running(referrer, 1000n)];
    await check();
    await check();
    const { id: referralId, version: expectedVersion } = await rowOf(held);
    const approve = () =>
      new DecideSellerReferral(gate, deps).execute(admin, {
        referralId,
        expectedVersion,
        decision: 'approve',
      });
    stepUp.fresh = false;
    expect(await approve()).toMatchObject({
      error: { code: 'second-factor.required', actionKey: 'marketing.seller-referral.approve' },
    });
    expect((await rowOf(held)).status).toBe('HELD');
    stepUp.fresh = true;
    valueOf(await approve());
    const { entry } = audited.at(-1)!;
    expect(entry.after).toMatchObject({ status: 'reached' });
    expect((entry.after as { stepUpSessionId: string | null }).stepUpSessionId).not.toBeNull();
    // The code was spent; closing needs none.
    const row = await rowOf(closed);
    stepUp.fresh = false;
    valueOf(
      await new DecideSellerReferral(gate, deps).execute(admin, {
        referralId: row.id,
        expectedVersion: row.version,
        decision: 'reject',
        reason: 'SAME_OWNER',
      }),
    );
  });

  it('closes a reached one until its reward is given, frees its place, also with the switch off', async () => {
    const referrer = shop();
    const joined = [await running(referrer, 1000n), await running(referrer, 1000n)];
    await check();
    await check();
    const first = joined.find((_, n) => n === 0)!;
    const slot = (await rowOf(first)).referrer_reward_slot;
    enabled = false;
    const { id: referralId } = await rowOf(first);
    const seen = (await mineEvenOff(referrer)).map((one) => [one.progress, one.rewarded]);
    expect(seen).toEqual([
      ['on-the-way', false],
      ['on-the-way', false],
    ]);
    expect((await new ViewSellerReferral(gate, deps).execute(admin, { referralId })).ok).toBe(true);
    expect(await decide(first, { decision: 'approve' })).toEqual(refusal('marketing.unavailable'));
    valueOf(await decide(first, { decision: 'reject', reason: 'FRAUD' }));
    expect(await rowOf(first)).toMatchObject({ status: 'REJECTED', referrer_reward_slot: null });
    enabled = true;
    const later = await running(referrer, 1000n);
    await check();
    await check();
    // The limit is two: the place that came free is the one it takes.
    expect((await rowOf(later)).referrer_reward_slot).toBe(slot);
  });

  it('is closed to other populations and to a login-as session', async () => {
    const sellerId = shop();
    const loginAs = {
      ...as('seller', sellerId),
      actor: { ...as('seller', sellerId).actor, actingAs: { adminAccountId: ids.next() } },
    } as unknown as CallContext;
    for (const context of [admin, loginAs]) {
      const answers = [
        await new DrawOwnReferralLink(gate, deps).execute(context, undefined),
        await new ViewOwnReferrals(gate, deps).execute(context, undefined),
        await new ViewOwnReferralProgress(gate, deps).execute(context, undefined),
        await new JoinByReferralCode(gate, deps).execute(context, {
          code: '000000000000',
          termsVersion: 1,
        }),
      ];
      expect(answers.map((one) => one.ok)).toEqual([false, false, false, false]);
    }
    const seller = as('seller', sellerId);
    expect((await new ViewReferralTerms(gate, deps).execute(seller, undefined)).ok).toBe(false);
    expect(
      (await new PublishReferralTerms(gate, deps).execute(seller, { expectedVersion: 0 })).ok,
    ).toBe(false);
  });

  it('guards the tables: shapes, states, and nothing rewritten or deleted', async () => {
    const refused = (text: string, values: unknown[] = []) =>
      sql.query(text, values).then(
        () => 'ok',
        (error: { code?: string }) => error.code,
      );
    const sellerId = await running(shop(), 0n);
    await check();
    const set = (columns: string) =>
      refused(`UPDATE marketing.seller_referrals SET ${columns} WHERE seller_id = $1`, [sellerId]);
    expect(await set("status = 'REACHED'")).toBe(CHECK);
    expect(await set("status = 'REJECTED', decided_at = now()")).toBe(CHECK);
    expect(await set("status = 'EXPIRED'")).toBe(CHECK);
    expect(await set('referrer_reward_year = 2026, referrer_reward_slot = 1')).toBe(CHECK);
    expect(await set("hold_reasons = ARRAY['BUSINESS_UNKNOWN']")).toBe(CHECK);
    expect(await set('counted_minor = -1')).toBe(CHECK);
    expect(await set('approved_at = NULL, goal_ends_at = NULL')).toBe(CHECK);
    for (const column of ['referring_seller_id', 'terms_version', 'link_id', 'joined_at']) {
      expect(await set(`${column} = ${column}`)).toBe(NO_PRIVILEGE);
    }
    expect(await refused('UPDATE marketing.seller_referral_terms SET open = false')).toBe(
      NO_PRIVILEGE,
    );
    expect(await refused("UPDATE marketing.seller_referral_links SET code = 'X'")).toBe(
      NO_PRIVILEGE,
    );
    for (const table of ['seller_referrals', 'seller_referral_links', 'seller_referral_terms']) {
      expect(await refused(`DELETE FROM marketing.${table}`)).toBe(NO_PRIVILEGE);
    }
  });

  it('keeps no reward as a possible term', async () => {
    const published = await publish({ referrer: NOTHING, shop: NOTHING });
    expect((await terms()).versions[0]).toMatchObject({
      version: published.version,
      referrer: NOTHING,
      shop: NOTHING,
    });
  });
});

it('is off for Australia and on in the synthetic Market', () => {
  const settings = (code: string) => own.settings(marketOf(code));
  expect(settings('AU')?.sellerReferral).toBe(false);
  expect(settings('ZZ')).toMatchObject({
    sellerReferral: true,
    commissionRateBps: expect.any(Number) as unknown,
  });
});
