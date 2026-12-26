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
import type { EndingPoints } from '../../loyalty';
import type { NoticeRecord } from '../domain/points-change-notice';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import type {
  PointsEndReminderKey,
  PointsEndReminderRepository,
} from './ports/points-end-reminder.repository';
import {
  SendPointsEndReminders,
  type PointsEndReminderDependencies,
} from './use-cases/send-points-end-reminders.use-case';

// The reminders before unused points end, on both Market fixtures, with loyalty, identity and the table
// in memory: one 30 and one 7 days before, again after a fault, never to a buyer who bought meanwhile.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const FAILED = err({ code: 'notifications.points-end-reminders-failed' });
type Account = Id<'Account'>;
const buyer = (n: number): Account => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Account;
};
const [ALICE, BOB] = [buyer(1), buyer(2)];

type Row = PointsEndReminderKey & NoticeRecord;
class MemoryReminders implements PointsEndReminderRepository {
  readonly rows = new Map<string, Row>();
  readonly #key = ({ accountId, endsAt, days }: PointsEndReminderKey) =>
    `${accountId}|${endsAt.toString()}|${days}`;

  recordsOf(_market: unknown, accountIds: readonly Account[]) {
    return Promise.resolve(
      [...this.rows.values()].filter(({ accountId }) => accountIds.includes(accountId)),
    );
  }
  take(
    _market: unknown,
    key: PointsEndReminderKey,
    attempts: number,
    { nextTryAt }: { nextTryAt: Temporal.Instant },
  ) {
    const row = this.rows.get(this.#key(key));
    if ((row?.attempts ?? 0) !== attempts) return Promise.resolve(false);
    this.rows.set(this.#key(key), { ...key, attempts: attempts + 1, nextTryAt, sentAt: null });
    return Promise.resolve(true);
  }
  markSent(_market: unknown, key: PointsEndReminderKey, sentAt: Temporal.Instant) {
    this.rows.set(this.#key(key), { ...this.rows.get(this.#key(key))!, sentAt });
    return Promise.resolve();
  }
  purgeEndedBefore(_market: unknown, cutoff: Temporal.Instant, limit: number) {
    const old = [...this.rows]
      .filter(([, { endsAt }]) => Temporal.Instant.compare(endsAt, cutoff) < 0)
      .slice(0, limit);
    for (const [key] of old) this.rows.delete(key);
    return Promise.resolve(old.length);
  }
}

describe.each(['AU', 'ZZ'])('the reminders that points end in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const config = markets.get(market.marketId);
  const system = testCallContext(market, 'system');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const timeZone = config.timezone;
  /** The start of the day that many days from the day of T0, in the Market. */
  const dayStart = (days: number) =>
    T0.toZonedDateTimeISO(timeZone)
      .toPlainDate()
      .add({ days })
      .toZonedDateTime(timeZone)
      .toInstant();
  let clock: FixedClock;
  let reminders: MemoryReminders;
  let ending: Map<Account, EndingPoints>;
  let isOn: boolean;
  let noAddress: Set<Account>;
  let refuses: (to: string) => boolean;
  let sent: MailMessage[];
  let onSend: () => void;
  let deps: PointsEndReminderDependencies;

  const run = (over: Partial<PointsEndReminderDependencies> = {}) =>
    new SendPointsEndReminders(gate, { ...deps, ...over }).execute(system, {});
  /** `daysAhead`: how many days after today is the last one with the points. */
  const ends = (accountId: Account, daysAhead: number) =>
    ending.set(accountId, {
      accountId,
      points: 1240n,
      endsAt: dayStart(daysAhead + 1),
      months: 12,
    });
  const outcome = (sentNow: number, noAddressNow = 0, failed = 0, purged = 0) =>
    ok({ outcomes: { sent: sentNow, 'no-address': noAddressNow, failed }, purged });

  beforeEach(() => {
    clock = new FixedClock(T0);
    reminders = new MemoryReminders();
    ending = new Map();
    isOn = true;
    noAddress = new Set();
    refuses = () => false;
    sent = [];
    onSend = () => undefined;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      loyalty: {
        endingSoon: (_context, { after, limit }) => {
          const page = [...ending.values()]
            .filter(({ accountId }) => after === null || accountId > after)
            .slice(0, limit);
          return Promise.resolve(
            ok(
              isOn
                ? {
                    pointsName: 'Mondapoint',
                    timeZone,
                    buyers: page,
                    next: page.length < limit ? null : page.at(-1)!.accountId,
                  }
                : null,
            ),
          );
        },
        endingOf: (_context, accountId) =>
          Promise.resolve(ok(isOn ? (ending.get(accountId) ?? null) : null)),
      },
      reminders,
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

  it('reminds a buyer once about 30 days before and once in the last week', async () => {
    ends(ALICE, 30);
    expect(await run()).toEqual(outcome(1));
    expect(sent[0]).toMatchObject({
      to: `${ALICE}@example.test`,
      family: 'account',
      marketId: market.marketId,
      from: { address: config.identity.mail.fromAddress },
    });
    expect(sent[0]!.text).toContain(`\n${config.notifications!.pointsPage}\n`);
    clock.set(dayStart(22));
    expect(await run()).toEqual(outcome(0));
    clock.set(dayStart(23));
    expect(await run()).toEqual(outcome(1));
    for (const day of [24, 30, 31]) {
      clock.set(dayStart(day));
      expect(await run()).toEqual(outcome(0));
    }
    expect(sent).toHaveLength(2);
  });

  it('sends only the second to a buyer whom the first never reached', async () => {
    ends(ALICE, 7);
    expect(await run()).toEqual(outcome(1));
    expect(await run()).toEqual(outcome(0));
    expect([...reminders.rows.values()]).toMatchObject([{ days: 7 }]);
  });

  it('is silent while nothing ends, and about points that end later', async () => {
    ends(ALICE, 31);
    expect(await run()).toEqual(outcome(0));
    ends(ALICE, 20);
    isOn = false;
    expect(await run()).toEqual(outcome(0));
    expect(sent).toEqual([]);
  });

  it('does not remind a buyer who bought after the page was read', async () => {
    ends(ALICE, 20);
    ends(BOB, 20);
    onSend = () => ending.delete(BOB);
    expect(await run()).toEqual(outcome(1));
    expect(sent.map(({ to }) => to)).toEqual([`${ALICE}@example.test`]);
  });

  it('announces another end anew', async () => {
    ends(ALICE, 20);
    await run();
    ends(ALICE, 28);
    expect(await run()).toEqual(outcome(1));
  });

  it('tries a bad address again, later each time and then every day', async () => {
    ends(ALICE, 30);
    noAddress.add(ALICE);
    expect(await run()).toEqual(outcome(0, 1));
    noAddress.clear();
    refuses = () => true;
    for (const wait of [1, 2, 4, 8, 16, 24, 24]) {
      clock.set(clock.now().add({ minutes: wait * 60 - 1 }));
      expect(await run()).toEqual(outcome(0));
      clock.set(clock.now().add({ minutes: 1 }));
      expect(await run()).toEqual(outcome(0, 0, 1));
    }
    refuses = () => false;
    clock.set(clock.now().add({ hours: 24 }));
    expect(await run()).toEqual(outcome(1));
  });

  it('ends and reports the run after five refusals in a row, without an address in the log', async () => {
    const warned = jest.spyOn(process.stdout, 'write').mockReturnValue(true);
    try {
      for (let n = 1; n <= 9; n += 1) ends(buyer(n), 20);
      refuses = () => true;
      expect(await run()).toEqual(FAILED);
      expect(reminders.rows.size).toBe(5);
      expect(JSON.stringify(warned.mock.calls)).not.toContain('example.test');
    } finally {
      warned.mockRestore();
    }
    refuses = () => false;
    expect(await run()).toEqual(outcome(4));
  });

  it('reports a run when loyalty does not answer or the Market has no page to link to', async () => {
    ends(ALICE, 20);
    const endingSoon = () => Promise.resolve(err({ code: 'loyalty.unavailable' }));
    expect(await run({ loyalty: { ...deps.loyalty, endingSoon } })).toEqual(FAILED);
    const policy = Object.assign(new ConfigNotificationsPolicy(markets), {
      pointsPage: () => null,
    });
    expect(await run({ policy })).toEqual(FAILED);
    expect(sent).toEqual([]);
  });

  it('stops after its time and goes on in the next run, past the first page', async () => {
    for (let n = 1; n <= 502; n += 1) ends(buyer(n), 20);
    let count = 0;
    onSend = () => {
      count += 1;
      if (count === 3) clock.set(clock.now().add({ seconds: 241 }));
    };
    expect(await run()).toEqual(outcome(3));
    expect(await run()).toEqual(outcome(499));
    expect(new Set(sent.map(({ to }) => to)).size).toBe(502);
  });

  it('deletes the rows 90 days after the end, also when nothing ends', async () => {
    ends(ALICE, 20);
    await run();
    isOn = false;
    clock.set(dayStart(21).add({ hours: 90 * 24 }));
    expect(await run()).toEqual(outcome(0));
    clock.set(clock.now().add({ hours: 1 }));
    expect(await run()).toEqual(outcome(0, 0, 0, 1));
  });

  it('is for the system only', async () => {
    const customer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: ALICE,
        sessionId: '01990000-0000-7000-8000-00000000a002' as Id<'Session'>,
        sellerId: null,
      }),
    );
    expect(await new SendPointsEndReminders(gate, deps).execute(customer, {})).toEqual(
      err({ code: 'access.denied' }),
    );
  });
});
