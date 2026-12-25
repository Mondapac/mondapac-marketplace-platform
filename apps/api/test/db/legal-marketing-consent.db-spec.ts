import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { MarketingEmailConsentOf } from '../../src/modules/legal/application/use-cases/marketing-email-consent-of.use-case';
import { SetPushConsent } from '../../src/modules/legal/application/use-cases/set-push-consent.use-case';
import { ReadMarketingPushAudience } from '../../src/modules/legal/application/use-cases/read-marketing-push-audience.use-case';
import { ReadMarketingEmailAudience } from '../../src/modules/legal/application/use-cases/read-marketing-email-audience.use-case';
import { ReadNewMarketingEmailAgreements } from '../../src/modules/legal/application/use-cases/read-new-marketing-email-agreements.use-case';
import { SetEmailPreferences } from '../../src/modules/legal/application/use-cases/set-email-preferences.use-case';
import { WithdrawMarketingEmailByLink } from '../../src/modules/legal/application/use-cases/withdraw-marketing-email-by-link.use-case';
import { PrismaMarketingConsentRepository } from '../../src/modules/legal/infrastructure/prisma-marketing-consent.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { legalOutbox } from './legal-outbox-support';
import { testDatabaseUrl } from './test-database';

// The marketing consent store as the application role, in both Market fixtures: the real use
// cases on the real unit of work record a change once (current row and history), never read
// across Markets or accounts, and keep one row per account under concurrent writes; the CHECKs
// refuse an unknown channel or source. Each change writes `legal.marketing-consent-changed.v1` in
// its own unit (account and channel only); a change that rolls back writes no event.

const T0 = Temporal.Instant.from('2026-10-18T09:00:00Z');
const CHECK = '23514';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('marketing consent store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let db: Persistence;
  let consents: PrismaMarketingConsentRepository;
  let outbox: ReturnType<typeof legalOutbox>;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    consents = new PrismaMarketingConsentRepository(db.service);
    outbox = legalOutbox(db, ids);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const deps = () => ({
    unitOfWork: db.unitOfWork,
    consents,
    policy: { emailKindsEnabled: () => true },
    ids,
    clock,
    outbox,
  });
  const eventsOf = async (accountId: string) =>
    (
      await sql.query<{
        type: string;
        market_id: string;
        aggregate_type: string;
        aggregate_version: number;
        payload: unknown;
      }>(
        `SELECT type, market_id, aggregate_type, aggregate_version, payload FROM legal.outbox
          WHERE payload ->> 'accountId' = $1 ORDER BY occurred_at, event_id`,
        [accountId],
      )
    ).rows;
  const customer = (target: MarketContext, accountId: Id<'Account'>) =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population: 'customer',
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'leg-db-abcd',
    );
  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const historyOf = async (accountId: string) =>
    (
      await sql.query<{ granted: boolean; source: string; market_id: string }>(
        `SELECT granted, source, market_id FROM legal.marketing_consent_changes
          WHERE account_id = $1 ORDER BY occurred_at, id`,
        [accountId],
      )
    ).rows;

  it('records an opt-in and a link withdrawal once each, scoped to the Market and account', async () => {
    const alice = ids.next<'Account'>();
    const set = new SetEmailPreferences(gate, deps());
    const consentOf = new MarketingEmailConsentOf(gate, deps());
    const withdraw = new WithdrawMarketingEmailByLink(gate, deps());
    const system = testCallContext(market, 'system');

    expect(
      await set.execute(customer(market, alice), { marketing: true, source: 'sign-up' }),
    ).toMatchObject({
      ok: true,
      value: { marketing: true },
    });
    await set.execute(customer(market, alice), { marketing: true });
    expect(await consentOf.execute(system, { accountId: alice, kind: 'offers' })).toEqual({
      ok: true,
      value: { granted: true },
    });
    expect(
      await consentOf.execute(testCallContext(other, 'system'), {
        accountId: alice,
        kind: 'offers',
      }),
    ).toEqual({ ok: true, value: { granted: false } });
    expect(
      await value(market, () => consents.find(market, ids.next<'Account'>(), 'email')),
    ).toBeNull();

    // Ids are not ordered inside one millisecond: the history is ordered by its time.
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    const anonymous = testCallContext(market, 'anonymous');
    expect(await withdraw.execute(anonymous, { accountId: alice })).toEqual({
      ok: true,
      value: { withdrawn: true },
    });
    expect(await withdraw.execute(anonymous, { accountId: alice })).toEqual({
      ok: true,
      value: { withdrawn: false },
    });
    expect(await value(market, () => consents.find(market, alice, 'email'))).toMatchObject({
      granted: false,
      source: 'unsubscribe-link',
    });
    expect(await historyOf(alice)).toEqual([
      { granted: true, source: 'sign-up', market_id: code },
      { granted: false, source: 'unsubscribe-link', market_id: code },
    ]);
    // One event per recorded change, never the value or the source.
    const event = {
      type: 'legal.marketing-consent-changed.v1',
      market_id: code,
      aggregate_type: 'marketing-consent-change',
      aggregate_version: 1,
      payload: { accountId: alice, channel: 'email' },
    };
    expect(await eventsOf(alice)).toEqual([event, event]);
  });

  it('keeps one row per account when the same customer saves at the same time', async () => {
    const accountId = ids.next<'Account'>();
    const set = new SetEmailPreferences(gate, deps());
    const results = await Promise.all(
      [true, true, true, true].map((marketing) =>
        set.execute(customer(market, accountId), { marketing }),
      ),
    );
    expect(results.every((result) => result.ok)).toBe(true);
    const rows = await sql.query(
      'SELECT count(*)::int AS n FROM legal.marketing_consents WHERE account_id = $1',
      [accountId],
    );
    expect(rows.rows[0]).toEqual({ n: 1 });
    expect(await historyOf(accountId)).toHaveLength(1);
    // The serialization losers rolled back their event with their change.
    expect(await eventsOf(accountId)).toHaveLength(1);
  });

  it('keeps the kinds with the words agreed to, and drops both on a withdrawal', async () => {
    const accountId = ids.next<'Account'>();
    const set = new SetEmailPreferences(gate, deps());
    const caller = customer(market, accountId);
    const read = () => value(market, () => consents.find(market, accountId, 'email'));
    await set.execute(caller, { kinds: { offers: true, news: true }, wording: 'kinds-1' });
    expect(await read()).toMatchObject({ kinds: ['offers', 'news'], wording: 'kinds-1' });
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    await set.execute(caller, { marketing: false });
    expect(await read()).toMatchObject({ granted: false, kinds: null, wording: null });
    expect(
      await value(market, () =>
        consents.changesOf(market, accountId, null, 'asc', { offset: 0, limit: 5 }),
      ),
    ).toMatchObject([
      { granted: true, kinds: ['offers', 'news'], wording: 'kinds-1' },
      { granted: false, kinds: null, wording: null },
    ]);
  });

  it('pages the customers who agree to a kind now, by id, for the system only', async () => {
    const set = new SetEmailPreferences(gate, deps());
    const audience = new ReadMarketingEmailAudience(gate, deps());
    const people = Array.from({ length: 5 }, () => ids.next<'Account'>()).sort();
    const [both, news, all, withdrawn, never] = people as [
      Id<'Account'>,
      Id<'Account'>,
      Id<'Account'>,
      Id<'Account'>,
      Id<'Account'>,
    ];
    const kinds = (accountId: Id<'Account'>, chosen: object) =>
      set.execute(customer(market, accountId), { kinds: chosen, wording: 'kinds-1' });
    await kinds(both, { offers: true, news: true });
    await kinds(news, { news: true });
    await set.execute(customer(market, all), { marketing: true, source: 'sign-up' });
    await kinds(withdrawn, { offers: true });
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    await set.execute(customer(market, withdrawn), { marketing: false });
    await set.execute(customer(market, never), { marketing: false });
    // Another Market's customer never counts, whatever the id.
    const foreign = ids.next<'Account'>();
    await set.execute(customer(other, foreign), { marketing: true, source: 'sign-up' });

    // An agreement to notifications is another channel: it adds nobody here.
    const phoneOnly = ids.next<'Account'>();
    await new SetPushConsent(gate, deps()).execute(customer(market, phoneOnly), {
      granted: true,
      wording: 'phone-1',
    });
    const phones = await new ReadMarketingPushAudience(gate, deps()).execute(
      testCallContext(market, 'system'),
      { kind: 'news', after: null, limit: 500 },
    );
    expect(phones).toMatchObject({ ok: true, value: { nextAfter: null } });
    const reached = phones.ok ? phones.value.accountIds : [];
    expect(reached).toContain(phoneOnly);
    expect(reached.filter((one) => people.includes(one))).toEqual([]);

    const found = async (kind: 'offers' | 'news', limit: number) => {
      const seen: Id<'Account'>[] = [];
      let after: Id<'Account'> | null = null;
      do {
        const page = await audience.execute(testCallContext(market, 'system'), {
          kind,
          after,
          limit,
        });
        if (!page.ok) throw new Error('refused');
        expect(page.value.accountIds.length).toBeLessThanOrEqual(limit);
        seen.push(...page.value.accountIds);
        after = page.value.nextAfter;
      } while (after !== null);
      expect(seen).toEqual([...new Set(seen)].sort());
      expect(seen).not.toContain(foreign);
      return seen.filter((one) => people.includes(one));
    };
    for (const limit of [2, 500]) {
      expect(await found('offers', limit)).toEqual([both, all]);
      expect(await found('news', limit)).toEqual([both, news, all]);
    }
    const asCustomer = await audience.execute(customer(market, both), {
      kind: 'offers',
      after: null,
      limit: 5,
    });
    expect(asCustomer.ok).toBe(false);
  });

  it('pages the first agreements of a time window, whatever changed inside it', async () => {
    const set = new SetEmailPreferences(gate, deps());
    const lately = new ReadNewMarketingEmailAgreements(gate, deps());
    const people = Array.from({ length: 4 }, () => ids.next<'Account'>()).sort();
    const [first, changed, again, late] = people as [
      Id<'Account'>,
      Id<'Account'>,
      Id<'Account'>,
      Id<'Account'>,
    ];
    const offers = (accountId: Id<'Account'>, news = false) =>
      set.execute(customer(market, accountId), {
        kinds: { offers: true, news },
        wording: 'kinds-1',
      });
    await offers(again);
    clock.advance(Temporal.Duration.from({ hours: 100 }));
    await set.execute(customer(market, again), { marketing: false });
    const from = clock.now();
    await offers(first);
    await offers(changed);
    await offers(again);
    clock.advance(Temporal.Duration.from({ hours: 5 }));
    await offers(changed, true);
    clock.advance(Temporal.Duration.from({ hours: 5 }));
    const to = clock.now();
    await offers(late);
    const seen: Id<'Account'>[] = [];
    let after: Id<'Account'> | null = null;
    do {
      const page = await lately.execute(testCallContext(market, 'system'), {
        kind: 'offers',
        from,
        to,
        after,
        limit: 1,
      });
      if (!page.ok) throw new Error('refused');
      seen.push(...page.value.accountIds);
      after = page.value.nextAfter;
    } while (after !== null);
    expect(seen).toEqual([first, changed]);
  });

  it('keeps both kinds when two pages of one customer save at the same time', async () => {
    const accountId = ids.next<'Account'>();
    const set = new SetEmailPreferences(gate, deps());
    const caller = customer(market, accountId);
    const results = await Promise.all(
      ['offers', 'news'].map((kind) =>
        set.execute(caller, { kinds: { [kind]: true }, wording: 'kinds-1' }),
      ),
    );
    expect(results.every((result) => result.ok)).toBe(true);
    expect(await value(market, () => consents.find(market, accountId, 'email'))).toMatchObject({
      kinds: ['offers', 'news'],
    });
  });

  it('takes the write of an API node older than the kinds, and reads it by its screen', async () => {
    const accountId = ids.next<'Account'>();
    await sql.query(
      `INSERT INTO legal.marketing_consents (id, market_id, tenant_id, account_id, channel, granted, source, changed_at, created_at)
       VALUES ($1, $2, $3, $4, 'email', true, 'sign-up', now(), now())`,
      [ids.next(), market.marketId, market.tenantId, accountId],
    );
    const consentOf = new MarketingEmailConsentOf(gate, deps());
    const system = testCallContext(market, 'system');
    const may = (kind: 'offers' | 'cart-reminders') =>
      consentOf.execute(system, { accountId, kind });
    expect(await may('offers')).toMatchObject({ value: { granted: true } });
    expect(await may('cart-reminders')).toMatchObject({ value: { granted: false } });
  });

  it('refuses unknown kinds or words, and kinds without words, at the database', async () => {
    const insertRow = (kinds: (string | null)[] | null, wording: string | null) =>
      sql
        .query(
          `INSERT INTO legal.marketing_consent_changes (id, market_id, tenant_id, account_id, channel, granted, source, occurred_at, kinds, wording)
           VALUES ($1, $2, $3, $4, 'email', true, 'account', now(), $5, $6)`,
          [ids.next(), market.marketId, market.tenantId, ids.next(), kinds, wording],
        )
        .then(
          () => 'allowed',
          (error: { code?: string }) => error.code,
        );
    expect(await insertRow(['sms'], 'kinds-1')).toBe(CHECK);
    expect(await insertRow(['offers', null], 'kinds-1')).toBe(CHECK);
    expect(await insertRow(['offers'], 'other')).toBe(CHECK);
    expect(await insertRow(['offers'], null)).toBe(CHECK);
    expect(await insertRow([], 'kinds-1')).toBe(CHECK);
    expect(await insertRow([], null)).toBe('allowed');
    expect(await insertRow(['offers'], 'kinds-1')).toBe('allowed');
  });

  it('refuses an unknown channel or source at the database', async () => {
    const insertRow = (channel: string, source: string) =>
      sql
        .query(
          `INSERT INTO legal.marketing_consent_changes (id, market_id, tenant_id, account_id, channel, granted, source, occurred_at)
           VALUES ($1, $2, $3, $4, $5, true, $6, now())`,
          [ids.next(), market.marketId, market.tenantId, ids.next(), channel, source],
        )
        .then(
          () => 'allowed',
          (error: { code?: string }) => error.code,
        );
    expect(await insertRow('sms', 'account')).toBe(CHECK);
    expect(await insertRow('email', 'admin')).toBe(CHECK);
    expect(await insertRow('email', 'account')).toBe('allowed');
    // Agreeing to notifications without the words agreed to.
    expect(await insertRow('push', 'account')).toBe(CHECK);
  });

  it('keeps the words of one channel off the other at the database', async () => {
    const insertRow = (channel: string, wording: string) =>
      sql
        .query(
          `INSERT INTO legal.marketing_consent_changes (id, market_id, tenant_id, account_id, channel, granted, source, occurred_at, kinds, wording)
           VALUES ($1, $2, $3, $4, $5, true, 'account', now(), '{offers}', $6)`,
          [ids.next(), market.marketId, market.tenantId, ids.next(), channel, wording],
        )
        .then(
          () => 'allowed',
          (error: { code?: string }) => error.code,
        );
    expect(await insertRow('push', 'phone-1')).toBe('allowed');
    expect(await insertRow('push', 'kinds-1')).toBe(CHECK);
    expect(await insertRow('email', 'phone-1')).toBe(CHECK);
  });
});
