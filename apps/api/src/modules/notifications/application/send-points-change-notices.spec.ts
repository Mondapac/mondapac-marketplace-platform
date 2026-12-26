import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { NO_EDITED_TEXTS } from '../../../platform/mail/texts/mail-texts-in-force';
import type { MailMessage } from '../../../platform/mail/mail-transport';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { IdentityFacade } from '../../identity';
import type { LanguagesFacade } from '../../languages';
import type { ProgramNotice } from '../../loyalty';
import { MAX_AHEAD_DAYS } from '../../loyalty/domain/program-draft';
import type { NoticeRecord } from '../domain/points-change-notice';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import type {
  PointsChangeNoticeKey,
  PointsChangeNoticeRepository,
} from './ports/points-change-notice.repository';
import {
  SendPointsChangeNotices,
  type PointsChangeNoticeDependencies,
} from './use-cases/send-points-change-notices.use-case';

// The mail about a change of the points program on both Market fixtures, with loyalty, identity and
// the table in memory: who is told, once, again after a fault, and never about a cancelled change.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const FAILED = err({ code: 'notifications.points-change-notices-failed' });
type Account = Id<'Account'>;
const buyer = (n: number): Account => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Account;
};
const [ALICE, BOB] = [buyer(1), buyer(2)];

class MemoryNotices implements PointsChangeNoticeRepository {
  readonly rows = new Map<string, NoticeRecord & { readonly createdAt: Temporal.Instant }>();
  readonly #key = (key: PointsChangeNoticeKey) => `${key.version}|${key.accountId}`;

  recordsOf(_market: unknown, version: number, accountIds: readonly Account[]) {
    return Promise.resolve(
      new Map(
        accountIds.flatMap((accountId) => {
          const row = this.rows.get(this.#key({ version, accountId }));
          return row === undefined ? [] : [[accountId, row] as const];
        }),
      ),
    );
  }
  take(
    _market: unknown,
    key: PointsChangeNoticeKey,
    attempts: number,
    at: { now: Temporal.Instant; nextTryAt: Temporal.Instant },
  ) {
    const row = this.rows.get(this.#key(key));
    if ((row?.attempts ?? 0) !== attempts) return Promise.resolve(false);
    this.rows.set(this.#key(key), {
      attempts: attempts + 1,
      nextTryAt: at.nextTryAt,
      sentAt: null,
      createdAt: row?.createdAt ?? at.now,
    });
    return Promise.resolve(true);
  }
  markSent(_market: unknown, key: PointsChangeNoticeKey, sentAt: Temporal.Instant) {
    this.rows.set(this.#key(key), { ...this.rows.get(this.#key(key))!, sentAt });
    return Promise.resolve();
  }
  purgeCreatedBefore(_market: unknown, cutoff: Temporal.Instant, limit: number) {
    const old = [...this.rows]
      .filter(([, { createdAt }]) => Temporal.Instant.compare(createdAt, cutoff) < 0)
      .slice(0, limit);
    for (const [key] of old) this.rows.delete(key);
    return Promise.resolve(old.length);
  }
}

describe.each(['AU', 'ZZ'])('the points change mails in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const config = markets.get(market.marketId);
  const system = testCallContext(market, 'system');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let clock: FixedClock;
  let notices: MemoryNotices;
  let notice: ProgramNotice | null;
  let holders: Account[];
  let noAddress: Set<Account>;
  let refuses: (to: string) => boolean;
  let sent: MailMessage[];
  let onSend: () => void;
  let deps: PointsChangeNoticeDependencies;

  const run = (over: Partial<PointsChangeNoticeDependencies> = {}) =>
    new SendPointsChangeNotices(gate, { ...deps, ...over }).execute(system, {});
  const later = (hours: number) => clock.set(clock.now().add({ hours }));
  const outcome = (sentNow: number, noAddressNow = 0, failed = 0, more: object = {}) => ({
    ok: true,
    value: { ...more, outcomes: { sent: sentNow, 'no-address': noAddressNow, failed } },
  });

  beforeEach(() => {
    clock = new FixedClock(T0);
    notices = new MemoryNotices();
    notice = {
      version: 3,
      startsAt: T0.add({ hours: 60 * 24 }),
      timeZone: config.timezone,
      currency: config.defaultCurrency,
      pointsName: 'Mondapoint',
      changes: [{ kind: 'LIFE', before: 12, after: 9 }],
      planNames: new Map(),
    };
    holders = [ALICE, BOB];
    noAddress = new Set();
    refuses = () => false;
    sent = [];
    onSend = () => undefined;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      loyalty: {
        pendingNotice: () => Promise.resolve(ok(notice)),
        isPending: (_context, version) => Promise.resolve(ok(notice?.version === version)),
        buyersWithPoints: (_context, { after, limit }) =>
          Promise.resolve(
            ok(holders.filter((one) => after === null || one > after).slice(0, limit)),
          ),
      },
      notices,
      identity: {
        contactEmailOf: (_context: unknown, target: { accountId: Account }) =>
          Promise.resolve(
            ok(noAddress.has(target.accountId) ? null : `${target.accountId}@example.test`),
          ),
        customerLanguageOf: () => Promise.resolve(ok(null)),
      } as unknown as IdentityFacade,
      languages: {} as LanguagesFacade,
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      transport: {
        send: (mail) => {
          onSend();
          if (refuses(mail.to)) return Promise.reject(new Error(`refused ${mail.to}`));
          sent.push(mail);
          return Promise.resolve();
        },
      },
      policy: new ConfigNotificationsPolicy(markets),
      clock,
    };
  });

  it('tells every buyer with points once, with the link of the Market', async () => {
    expect(await run()).toMatchObject(outcome(2, 0, 0, { version: 3, purged: 0 }));
    expect(sent.map(({ to }) => to)).toEqual([ALICE, BOB].map((one) => `${one}@example.test`));
    expect(sent[0]).toMatchObject({
      family: 'account',
      marketId: market.marketId,
      subject: 'Your Mondapoint points will change',
      from: { address: config.identity.mail.fromAddress },
    });
    expect(sent[0]!.text).toContain(`\n${config.notifications!.pointsPage}\n`);
    // A buyer who gets points while the change waits is told in a later run.
    holders.push(buyer(3));
    later(1);
    expect(await run()).toMatchObject(outcome(1));
    expect(sent).toHaveLength(3);
  });

  it('sends nothing while no change waits, and tells nobody more once it is cancelled', async () => {
    onSend = () => (notice = null);
    expect(await run()).toMatchObject(outcome(1));
    expect(await run()).toMatchObject(outcome(0, 0, 0, { version: null }));
    expect(sent).toHaveLength(1);
  });

  it('tries one bad address again, later each time and then weekly', async () => {
    refuses = (to) => to.startsWith(ALICE);
    expect(await run()).toMatchObject(outcome(1, 0, 1));
    expect(await run()).toMatchObject(outcome(0));
    for (const wait of [1, 2, 4, 8, 16, 24, 24, 168, 168]) {
      clock.set(clock.now().add({ minutes: wait * 60 - 1 }));
      expect(await run()).toMatchObject(outcome(0));
      clock.set(clock.now().add({ minutes: 1 }));
      expect(await run()).toMatchObject(outcome(0, 0, 1));
    }
    refuses = () => false;
    later(168);
    expect(await run()).toMatchObject(outcome(1));
    expect(sent).toHaveLength(2);
  });

  it('counts a buyer without an address, and asks again later', async () => {
    noAddress.add(ALICE);
    expect(await run()).toMatchObject(outcome(1, 1));
    noAddress.clear();
    later(1);
    expect(await run()).toMatchObject(outcome(1));
  });

  it('ends and reports the run after five refusals in a row, without an address in the log', async () => {
    const warned = jest.spyOn(process.stdout, 'write').mockReturnValue(true);
    try {
      holders = Array.from({ length: 9 }, (_, n) => buyer(n + 1));
      refuses = () => true;
      expect(await run()).toEqual(FAILED);
      expect(notices.rows.size).toBe(5);
      expect(JSON.stringify(warned.mock.calls)).not.toContain('example.test');
    } finally {
      warned.mockRestore();
    }
    // The next run goes on with the others at once.
    refuses = () => false;
    expect(await run()).toMatchObject(outcome(4));
  });

  it('reports a run when loyalty does not answer or the Market has no page to link to', async () => {
    const down = () => Promise.resolve(err({ code: 'loyalty.unavailable' }));
    expect(await run({ loyalty: { ...deps.loyalty, pendingNotice: down } })).toEqual(FAILED);
    const policy = Object.assign(new ConfigNotificationsPolicy(markets), {
      pointsPage: () => null,
    });
    expect(await run({ policy })).toEqual(FAILED);
    expect(sent).toEqual([]);
  });

  it('stops after its time and goes on in the next run, past the first page', async () => {
    holders = Array.from({ length: 502 }, (_, n) => buyer(n + 1));
    let count = 0;
    onSend = () => {
      count += 1;
      if (count === 3) clock.set(clock.now().add({ seconds: 241 }));
    };
    expect(await run()).toMatchObject(outcome(3));
    expect(await run()).toMatchObject(outcome(499));
    expect(new Set(sent.map(({ to }) => to)).size).toBe(502);
  });

  it('tells nobody twice about a change that is planned as far ahead as can be', async () => {
    await run();
    clock.set(T0.add({ hours: MAX_AHEAD_DAYS * 24 }));
    expect(await run()).toMatchObject(outcome(0, 0, 0, { version: 3, purged: 0 }));
    expect(sent).toHaveLength(2);
  });

  it('deletes the rows in the end, also when no change waits', async () => {
    await run();
    notice = null;
    later(500 * 24);
    expect(await run()).toMatchObject({ value: { purged: 0 } });
    later(1);
    expect(await run()).toMatchObject({ value: { version: null, purged: 2 } });
  });

  it('is for the system only', async () => {
    const customer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: '01990000-0000-7000-8000-00000000a001' as Id<'Account'>,
        sessionId: '01990000-0000-7000-8000-00000000a002' as Id<'Session'>,
        sellerId: null,
      }),
    );
    expect(await new SendPointsChangeNotices(gate, deps).execute(customer, {})).toEqual(
      err({ code: 'access.denied' }),
    );
  });
});
