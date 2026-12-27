import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemoryAutomaticMails } from '../../../../test/support/automatic-mail-fakes';
import {
  marketingRules,
  MemoryMarketingMailSlots,
  NEVER_QUIET,
} from '../../../../test/support/marketing-mail-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import {
  MailSendError,
  type MailMessage,
  type MailSendFailure,
} from '../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { IdentityFacade } from '../../identity';
import type { LanguagesFacade } from '../../languages';
import type { LegalFacade } from '../../legal';
import type { PromotionsMessagesFacade } from '../../promotions';
import {
  AUTOMATIC_MAILS,
  DEFAULT_AUTOMATIC_MAIL_TIMES,
  notBeforeOf,
  type AutomaticMail,
} from '../domain/automatic-mail';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import { HmacUnsubscribeTokens } from '../infrastructure/hmac-unsubscribe-tokens';
import { isHeldOut, type AutomaticMailDependencies } from './automatic-mail-flow';
import type { AutomaticMailSettings } from './ports/notifications-policy';
import { SendAutomaticMails } from './use-cases/send-automatic-mails.use-case';

// The automatic emails on both Market fixtures, with the other modules in memory: who gets which
// one and when, once each; the checks around the send; and what ends a run. The table's own rules
// are in the database test.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const at = (hours: number) => T0.add({ minutes: Math.round(hours * 60) });
const DAY = 24;
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ALICE = id<'Account'>(0xa1);
const BOB = id<'Account'>(0xb2);
type Account = Id<'Account'>;
type Offer = { reward: { kind: 'percent'; bps: number }; cap: null; minSpend: null };

describe('the customers held out', () => {
  it('are the same ones every time, others for each message, and about the share asked for', () => {
    const accounts = Array.from({ length: 4000 }, (_, n) => `account-${n}`);
    const out = accounts.filter((account) => isHeldOut('win-back', account, 500));
    expect(out).toEqual(accounts.filter((account) => isHeldOut('win-back', account, 500)));
    expect(out).not.toEqual(accounts.filter((account) => isHeldOut('welcome', account, 500)));
    expect(out.length).toBeGreaterThan(140);
    expect(out.length).toBeLessThan(260);
    expect(accounts.some((account) => isHeldOut('win-back', account, 0))).toBe(false);
  });
});

describe.each([['AU'], ['ZZ']] as const)('the automatic emails in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const base = new ConfigNotificationsPolicy(markets);
  const currency = code === 'AU' ? 'AUD' : 'JPY';

  let settings: AutomaticMailSettings | null;
  let agreedAt: Map<Account, Temporal.Instant>;
  let consents: Set<Account>;
  /** The last order of a customer; a customer who is not in it is not known. */
  let orders: Map<Account, Temporal.Instant | null>;
  let coupons: Map<Account, Temporal.Instant[]>;
  let offer: unknown;
  let mails: MemoryAutomaticMails;
  let slots: MemoryMarketingMailSlots;
  let sent: MailMessage[];
  let failure: MailSendFailure | null;
  let quiet: { from: string; until: string } | null;
  let identified: boolean;
  let down: boolean;
  let addressDown: boolean;
  /** Runs at each read of the consent, the last thing asked before a mail is taken or sent. */
  let onConsent: () => void;
  let clock: FixedClock;
  let deps: AutomaticMailDependencies;
  let useCase: SendAutomaticMails;

  const within = (when: Temporal.Instant, from: Temporal.Instant, to: Temporal.Instant) =>
    when.epochMilliseconds >= from.epochMilliseconds &&
    when.epochMilliseconds < to.epochMilliseconds;
  const pageOf = (ids: Account[], after: Account | null, limit: number) => {
    const accountIds = ids
      .filter((one) => after === null || one > after)
      .sort()
      .slice(0, limit);
    return { accountIds, nextAfter: accountIds.length < limit ? null : accountIds.at(-1)! };
  };
  const runAt = async (hours: number) => {
    clock.set(at(hours));
    return useCase.execute(system, {});
  };
  const states = () =>
    [...mails.rows.values()].map(({ message, accountId, state }) => [message, accountId, state]);
  const only = (message: AutomaticMail) => {
    mails.on.clear();
    mails.on.add(message);
  };

  beforeEach(() => {
    settings = {
      mode: 'live',
      shopPage: 'https://shop.example/',
      rewardsPage: 'https://shop.example/account/rewards',
      holdOutBps: 0,
      testAccountIds: [],
    };
    agreedAt = new Map();
    consents = new Set([ALICE, BOB]);
    orders = new Map([
      [ALICE, null],
      [BOB, null],
    ]);
    coupons = new Map();
    offer = null;
    mails = new MemoryAutomaticMails();
    for (const message of AUTOMATIC_MAILS) mails.on.add(message);
    slots = new MemoryMarketingMailSlots();
    sent = [];
    failure = null;
    quiet = NEVER_QUIET;
    identified = true;
    down = false;
    addressDown = false;
    onConsent = () => undefined;
    clock = new FixedClock(T0);
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      contacts: {
        latest: () =>
          Promise.resolve({ version: 1, email: 'help@market.example', changedAt: null! }),
        append: () => Promise.resolve(true),
      },
      legal: {
        marketingEmailConsentOf: (_context: CallContext, accountId: Account, kind: string) => {
          const granted = kind === 'offers' && consents.has(accountId);
          onConsent();
          return Promise.resolve(ok({ granted }));
        },
        newMarketingEmailAgreements: (
          _context: CallContext,
          { from, to, after, limit }: Parameters<LegalFacade['newMarketingEmailAgreements']>[1],
        ) =>
          Promise.resolve(
            down
              ? err({ code: 'access.denied' })
              : ok(
                  pageOf(
                    [...agreedAt].flatMap(([one, when]) => (within(when, from, to) ? [one] : [])),
                    after,
                    limit,
                  ),
                ),
          ),
      } as unknown as LegalFacade,
      identity: {
        contactEmailOf: (_context: CallContext, target: { accountId: Account }) =>
          Promise.resolve(
            addressDown
              ? err({ code: 'access.unavailable' })
              : ok(`${target.accountId}@customer.example`),
          ),
        customerLanguageOf: () => Promise.resolve(ok(null)),
      } as unknown as IdentityFacade,
      languages: {
        translationCatalogue: () => Promise.resolve(null),
      } as unknown as LanguagesFacade,
      customers: {
        lastOrderAt: (_context, accountId) =>
          Promise.resolve(
            orders.has(accountId)
              ? ok({ lastOrderAt: orders.get(accountId)! })
              : err({ code: 'customers.customer-unknown' }),
          ),
      },
      audience: {
        customersLastOrderedIn: (_context, { from, to, after, limit }) => {
          const page = pageOf(
            [...orders].flatMap(([one, when]) =>
              when !== null && within(when, from, to) ? [one] : [],
            ),
            after,
            limit,
          );
          return Promise.resolve(
            ok({
              customers: page.accountIds.map((accountId) => ({
                accountId,
                lastOrderAt: orders.get(accountId)!,
              })),
              nextAfter: page.nextAfter,
            }),
          );
        },
      },
      promotions: {
        endingCouponOwners: (_context, { from, to, after, limit }) =>
          Promise.resolve(
            ok(
              pageOf(
                [...coupons].flatMap(([one, ends]) =>
                  ends.some((end) => within(end, from, to)) ? [one] : [],
                ),
                after,
                limit,
              ),
            ),
          ),
        endingCoupons: (_context, { from, to, accountId }) => {
          const ends = (coupons.get(accountId) ?? [])
            .filter((end) => within(end, from, to))
            .sort((a, b) => Temporal.Instant.compare(a, b));
          return Promise.resolve(ok({ count: ends.length, firstEndsAt: ends[0] ?? null }));
        },
        firstOrderOffer: () => Promise.resolve(ok(offer as Offer | null)),
      } satisfies PromotionsMessagesFacade,
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      transport: {
        send: (message: MailMessage) => {
          if (failure !== null) return Promise.reject(new MailSendError(failure));
          sent.push(message);
          return Promise.resolve();
        },
      },
      policy: Object.assign(Object.create(base) as ConfigNotificationsPolicy, {
        automaticMails: () => settings,
      }),
      rules: marketingRules(() => quiet),
      tokens: new HmacUnsubscribeTokens(new Uint8Array(32).fill(3)),
      mails,
      clock,
      slots,
      sender: { isIdentified: () => Promise.resolve(identified) },
    };
    useCase = new SendAutomaticMails(gate, deps);
  });

  describe('the welcome', () => {
    beforeEach(() => agreedAt.set(ALICE, T0));

    it('goes an hour after the first agreement, once, with the footer of every marketing mail', async () => {
      await runAt(0.9);
      expect(sent).toEqual([]);
      expect(await runAt(1.1)).toMatchObject({
        ok: true,
        value: { mode: 'live', held: null, messages: { welcome: { sent: 1 } } },
      });
      expect(sent).toMatchObject([
        { subject: 'Welcome to Mondapac', family: 'marketing', marketingTopic: 'offers' },
      ]);
      expect(sent[0]!.text).toContain('https://shop.example/');
      expect(sent[0]!.text).toContain('Unsubscribe at any time:');
      expect(sent[0]!.listUnsubscribe).toContain('token=');
      for (const hour of [2, 50, 71]) await runAt(hour);
      expect(sent).toHaveLength(1);
      expect(states()).toEqual([['welcome', ALICE, 'sent']]);
    });

    it('names the first-order discount for a customer who would get it', async () => {
      offer = {
        reward: { kind: 'fixed', amount: money(800n, currency) },
        cap: null,
        minSpend: money(3000n, currency),
      };
      await runAt(2);
      expect(sent[0]!.subject).toBe('Welcome to Mondapac: a discount on your first order');
      expect(sent[0]!.text).toMatch(/First order discount: .*8/);
      expect(sent[0]!.text).toMatch(/Minimum spend: .*3,?0/);
      expect(sent[0]!.text).not.toContain('Maximum discount');
    });

    it('is not for a customer who ordered, whose orders are not known, or whose consent went', async () => {
      orders.set(ALICE, at(0.5));
      await runAt(2);
      orders.delete(ALICE);
      await runAt(3);
      orders.set(ALICE, null);
      consents.delete(ALICE);
      await runAt(4);
      expect(sent).toEqual([]);
      // Nothing is used up: it goes once the reason is gone.
      expect(states()).toEqual([]);
      consents.add(ALICE);
      await runAt(5);
      expect(sent).toHaveLength(1);
    });

    it('stays unsent when the customer orders, or an admin switches it off, at the last moment', async () => {
      onConsent = () => orders.set(ALICE, at(1.9));
      await runAt(2);
      expect(sent).toEqual([]);
      orders.set(ALICE, null);
      const take = mails.insert.bind(mails);
      onConsent = () => undefined;
      mails.insert = (...args) => {
        mails.on.clear();
        return take(...args);
      };
      await runAt(3);
      expect(sent).toEqual([]);
      expect(states()).toEqual([]);
    });
  });

  describe('a coupon that ends soon', () => {
    beforeEach(() => only('coupon-ending'));

    it('tells once of the first of them, from three days to half a day before it ends', async () => {
      coupons.set(ALICE, [at(100), at(110)]);
      await runAt(27);
      expect(sent).toEqual([]);
      await runAt(29);
      expect(sent[0]).toMatchObject({ subject: 'A coupon in your account ends soon' });
      expect(sent[0]!.text).toContain('https://shop.example/account/rewards');
      // The second one comes into the three days: not another mail so soon.
      await runAt(40);
      expect(sent).toHaveLength(1);

      coupons.set(BOB, [at(150), at(140)]);
      await runAt(100);
      expect(sent[1]).toMatchObject({ subject: 'Coupons in your account end soon' });
      expect(sent[1]!.text).toContain('Coupons ending soon: 2');

      // Eleven hours are too few to be of help.
      coupons = new Map([[ALICE, [at(200)]]]);
      await runAt(189);
      expect(sent).toHaveLength(2);
    });

    it('is tried again a day after a full week, while the coupon has half a day left', async () => {
      coupons.set(ALICE, [at(60)]);
      const key = MemoryMarketingMailSlots.key(market, ALICE);
      slots.rows.set(key, { previous: at(-150), latest: at(-10), version: 1 });
      await runAt(1);
      expect(states()).toEqual([['coupon-ending', ALICE, 'weekly-limit']]);
      slots.rows.delete(key);
      await runAt(24);
      expect(sent).toEqual([]);
      await runAt(25);
      expect(sent).toHaveLength(1);
      expect(states()).toEqual([['coupon-ending', ALICE, 'sent']]);
    });
  });

  describe('a customer who has been away', () => {
    beforeEach(() => only('win-back'));

    it('hears once, 60 days after the last order, and again only after another one', async () => {
      orders.set(ALICE, T0);
      await runAt(60 * DAY);
      expect(sent).toEqual([]);
      for (const day of [60.1, 61, 64, 66.9]) await runAt(day * DAY);
      expect(sent).toMatchObject([{ subject: 'It has been a while' }]);
      orders.set(ALICE, at(70 * DAY));
      await runAt(131 * DAY);
      expect(sent).toHaveLength(2);
    });

    it('leaves the customers of long ago alone', async () => {
      orders.set(ALICE, T0);
      await runAt(67.1 * DAY);
      expect(sent).toEqual([]);
    });
  });

  describe('after an admin changed the times', () => {
    /** As the use case saves it. */
    const setTimes = async (
      message: AutomaticMail,
      hours: number,
      startHours: number,
      stopHours: number | null = null,
    ) => {
      const before =
        (await mails.times(market)).get(message) ?? DEFAULT_AUTOMATIC_MAIL_TIMES[message];
      const next = { startHours, stopHours };
      await mails.appendTimes(market, message, {
        ...next,
        version: before.version + 1,
        notBefore: notBeforeOf(message, before, next, at(hours)),
        reason: 'a reason of the admin',
      });
    };
    /** Forty customers whose moment has long passed by the new times, and Alice. */
    const crowd = Array.from({ length: 40 }, (_, n) => id<'Account'>(0x2000 + n));

    it('mails no crowd when the win-back comes earlier, but the next ones on time', async () => {
      only('win-back');
      crowd.forEach((one, n) => {
        consents.add(one);
        orders.set(one, at(-(31 + (n % 28)) * DAY));
      });
      orders.set(ALICE, at(-20 * DAY));
      await setTimes('win-back', 0, 30 * DAY);
      for (const day of [0, 1, 3, 6]) await runAt(day * DAY + 1);
      expect(sent).toEqual([]);
      await runAt(10 * DAY + 1);
      expect(sent).toHaveLength(1);
      // Nor when their moment by the old times comes, nor after going back to them.
      for (const day of [15, 25, 29]) await runAt(day * DAY);
      await setTimes('win-back', 29 * DAY, 60 * DAY);
      for (const day of [29.5, 36, 41]) await runAt(day * DAY);
      expect(sent).toHaveLength(1);
    });

    it('sends no second win-back when it comes later, after the first row is gone', async () => {
      only('win-back');
      orders.set(ALICE, T0);
      await runAt(60.1 * DAY);
      expect(sent).toHaveLength(1);
      orders.set(BOB, at(DAY));
      await setTimes('win-back', 60.5 * DAY, 100 * DAY);
      await runAt(62 * DAY);
      await runAt(100.1 * DAY);
      expect(states()).toEqual([]);
      expect(sent).toHaveLength(1);
      await runAt(101.1 * DAY);
      expect(sent).toHaveLength(2);
      expect(states()).toEqual([['win-back', BOB, 'sent']]);
    });

    it('welcomes at the new hour, and nobody who was past it', async () => {
      only('welcome');
      await setTimes('welcome', -100, 48);
      for (const one of crowd) {
        consents.add(one);
        orders.set(one, null);
        agreedAt.set(one, at(-10));
      }
      agreedAt.set(ALICE, at(-1));
      await runAt(0);
      await setTimes('welcome', 0, 2);
      await runAt(0.5);
      expect(sent).toEqual([]);
      await runAt(1.5);
      expect(states()).toEqual([['welcome', ALICE, 'sent']]);
      // Back to the later hour: nobody again, and the next one at that hour.
      agreedAt.set(BOB, at(1));
      await setTimes('welcome', 2, 48);
      await runAt(47.5);
      expect(sent).toHaveLength(1);
      await runAt(49.5);
      expect(sent).toHaveLength(2);
    });

    it('tells of a coupon earlier or later, and mails no crowd for the days between', async () => {
      only('coupon-ending');
      for (const one of crowd) coupons.set(one, [at(100)]);
      crowd.forEach((one) => consents.add(one));
      coupons.set(ALICE, [at(170)]);
      await setTimes('coupon-ending', 0, 168, 24);
      await runAt(1);
      expect(sent).toEqual([]);
      await runAt(3);
      expect(states()).toEqual([['coupon-ending', ALICE, 'sent']]);
      await runAt(40);
      expect(sent).toHaveLength(1);

      coupons = new Map([[BOB, [at(300)]]]);
      await setTimes('coupon-ending', 60, 48, 24);
      await runAt(251);
      expect(sent).toHaveLength(1);
      await runAt(277);
      expect(sent).toHaveLength(1);
      await runAt(253);
      expect(sent).toHaveLength(2);
    });

    it('mails no crowd when a coupon email may go out closer to the end', async () => {
      only('coupon-ending');
      await setTimes('coupon-ending', -100, 72, 48);
      for (const one of crowd) {
        consents.add(one);
        coupons.set(one, [at(40)]);
      }
      coupons.set(ALICE, [at(50)]);
      await runAt(5);
      expect(sent).toEqual([]);
      await setTimes('coupon-ending', 5, 72, 12);
      await runAt(6);
      expect(sent).toEqual([]);
      coupons.set(BOB, [at(60)]);
      await runAt(30);
      expect(states()).toEqual([['coupon-ending', BOB, 'sent']]);
    });

    it('sends nothing when the times cannot be read or are none an admin could set', async () => {
      agreedAt.set(ALICE, T0);
      const read = mails.times.bind(mails);
      mails.times = () => Promise.reject(new Error('down'));
      expect(await runAt(2)).toMatchObject({
        error: { code: 'notifications.automatic-mails-failed' },
      });
      mails.times = read;
      await setTimes('welcome', 0, 0);
      expect(await runAt(3)).toMatchObject({
        error: { code: 'notifications.automatic-mails-failed' },
      });
      expect(sent).toEqual([]);
      expect(states()).toEqual([]);
    });

    it('looks at the times again before the send', async () => {
      only('win-back');
      orders.set(ALICE, T0);
      const take = mails.insert.bind(mails);
      mails.insert = async (...args) => {
        await setTimes('win-back', 60.1 * DAY, 90 * DAY);
        return take(...args);
      };
      await runAt(60.1 * DAY);
      expect(sent).toEqual([]);
      expect(states()).toEqual([]);
    });
  });

  it('holds a share of the customers out, and keeps them out', async () => {
    only('win-back');
    settings = { ...settings!, holdOutBps: 5000 };
    const people = Array.from({ length: 40 }, (_, n) => id<'Account'>(0x1000 + n));
    for (const one of people) {
      orders.set(one, T0);
      consents.add(one);
    }
    const out = people.filter((one) => isHeldOut('win-back', one, 5000));
    const run = await runAt(61 * DAY);
    expect(run).toMatchObject({
      value: { messages: { 'win-back': { sent: 40 - out.length, 'held-out': out.length } } },
    });
    await runAt(66 * DAY);
    expect(sent).toHaveLength(40 - out.length);
  });

  it('sends nothing without the mode, the switch or the settings, and purges all the same', async () => {
    agreedAt.set(ALICE, T0);
    await mails.insert(
      market,
      { message: 'win-back', accountId: BOB, occasion: 'x' },
      'sent',
      at(-31 * DAY),
    );
    const live = settings!;
    settings = { ...live, mode: 'off' };
    expect(await runAt(2)).toMatchObject({ value: { mode: 'off', messages: {}, purged: 1 } });
    settings = null;
    await runAt(3);
    settings = live;
    mails.on.clear();
    expect(await runAt(4)).toMatchObject({ value: { mode: 'live', messages: {} } });
    expect(sent).toEqual([]);
  });

  it('mails only the test accounts in a test, and holds none of them out', async () => {
    agreedAt.set(ALICE, T0).set(BOB, T0);
    settings = { ...settings!, mode: 'test', holdOutBps: 5000 };
    await runAt(2);
    expect(sent).toEqual([]);
    settings = { ...settings, testAccountIds: [BOB] };
    await runAt(3);
    expect(states()).toEqual([['welcome', BOB, 'sent']]);
  });

  it('keeps every moment while all marketing mail is held', async () => {
    agreedAt.set(ALICE, T0);
    quiet = null;
    expect(await runAt(2)).toMatchObject({ value: { held: 'quiet-hours', messages: {} } });
    quiet = NEVER_QUIET;
    identified = false;
    expect(await runAt(3)).toMatchObject({ value: { held: 'sender-unconfigured' } });
    expect(states()).toEqual([]);
    identified = true;
    await runAt(4);
    expect(sent).toHaveLength(1);
  });

  it('never sends twice after no answer, and tries again what surely did not leave', async () => {
    agreedAt.set(ALICE, T0).set(BOB, T0);
    failure = 'mail.transport-unreachable';
    const failed = { ok: false, error: { code: 'notifications.automatic-mails-failed' } };
    expect(await runAt(2)).toMatchObject(failed);
    expect(states()).toEqual([]);
    failure = 'mail.transport-timeout';
    expect(await runAt(3)).toMatchObject(failed);
    expect(states()).toEqual([['welcome', ALICE, 'taken']]);
    failure = null;
    await runAt(4);
    expect(sent.map((mail) => mail.to)).toEqual([`${BOB}@customer.example`]);
  });

  it('keeps the moment when the address cannot be read just before the send', async () => {
    agreedAt.set(ALICE, T0);
    addressDown = true;
    expect((await runAt(2)).ok).toBe(false);
    expect(states()).toEqual([]);
    addressDown = false;
    await runAt(3);
    expect(sent).toHaveLength(1);
  });

  it('goes on where the time of a message ran out, and leaves time for the other ones', async () => {
    const people = [1, 2, 3].map((n) => id<'Account'>(0x3000 + n));
    for (const one of people) {
      agreedAt.set(one, T0);
      orders.set(one, null);
      // Nobody of them agrees now, so no row says that they were looked at.
    }
    coupons.set(ALICE, [at(40)]);
    const looked: Account[] = [];
    const consentOf = deps.legal.marketingEmailConsentOf.bind(deps.legal);
    deps.legal.marketingEmailConsentOf = (context, accountId, kind) => {
      looked.push(accountId);
      if (people.includes(accountId)) clock.advance(Temporal.Duration.from({ seconds: 50 }));
      return consentOf(context, accountId, kind);
    };
    await runAt(2);
    expect(looked.filter((one) => people.includes(one))).toEqual(people.slice(0, 2));
    expect(sent).toHaveLength(1);
    looked.length = 0;
    await runAt(3);
    expect(looked[0]).toBe(people[2]);
    looked.length = 0;
    await runAt(4);
    expect(looked[0]).toBe(people[0]);
  });

  it('goes on after a refused address, and stops after five in a row', async () => {
    for (let n = 0; n < 8; n += 1) {
      const one = id<'Account'>(0x2000 + n);
      agreedAt.set(one, T0);
      consents.add(one);
      orders.set(one, null);
    }
    failure = 'mail.transport-refused';
    expect((await runAt(2)).ok).toBe(false);
    expect(states().map(([, , state]) => state)).toEqual(Array(5).fill('failed'));
    failure = null;
    expect(await runAt(3)).toMatchObject({ value: { messages: { welcome: { sent: 3 } } } });
  });

  it('fails the run when a read fails, and is for the system only', async () => {
    down = true;
    expect((await runAt(2)).ok).toBe(false);
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ALICE,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );
    expect(await useCase.execute(admin, {})).toMatchObject({ error: { code: 'access.denied' } });
  });
});
