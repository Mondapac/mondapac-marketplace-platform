import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { editedMail } from '../../../../test/support/edited-mail-texts';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { MailSendError, type MailMessage } from '../../../platform/mail/mail-transport';
import {
  NO_EDITED_TEXTS,
  type EditedMailTexts,
} from '../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import type {
  ApprovedSeller,
  SellerFirstDaysRepository,
} from './ports/seller-first-days.repository';
import type { SellerFirstDaysDependencies } from './seller-first-days-flow';
import { RecordApprovedSeller } from './use-cases/record-approved-seller.use-case';
import { SendFirstProductLiveMail } from './use-cases/send-first-product-live-mail.use-case';
import { SendNoProductReminders } from './use-cases/send-no-product-reminders.use-case';
import { SendPayoutAccountChangedMail } from './use-cases/send-payout-account-changed-mail.use-case';
import { SendPayoutAccountReminderMail } from './use-cases/send-payout-account-reminder-mail.use-case';

// The mails of a seller's first days (seller sign-up PR 3.4) in memory on both Market fixtures: one
// mail when the first product goes on sale, however many follow or arrive together, and one
// reminder a week after the approval to a seller without a product.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0x51);
const OTHER = id<'Seller'>(0x52);
const APPROVED = Temporal.Instant.from('2026-12-28T01:00:00Z');

interface Row {
  readonly marketId: string;
  readonly sellerId: Id<'Seller'>;
  readonly approvedAt: Temporal.Instant;
  liveEvent: string | null;
  reminded: boolean;
}

class MemoryFirstDays implements SellerFirstDaysRepository {
  readonly rows: Row[] = [];
  /** Runs between the open check and the take, as a second worker would. */
  beforeTake: () => void = () => undefined;
  #find(market: MarketContext, sellerId: Id<'Seller'>) {
    return this.rows.find((row) => row.marketId === market.marketId && row.sellerId === sellerId);
  }
  record(market: MarketContext, seller: ApprovedSeller) {
    if (this.#find(market, seller.sellerId) !== undefined) return Promise.resolve(false);
    this.rows.push({ ...seller, marketId: market.marketId, liveEvent: null, reminded: false });
    return Promise.resolve(true);
  }
  firstLiveOpenFor(market: MarketContext, sellerId: Id<'Seller'>, eventId: string) {
    const row = this.#find(market, sellerId);
    return Promise.resolve(
      row !== undefined && (row.liveEvent === null || row.liveEvent === eventId),
    );
  }
  takeFirstLive(market: MarketContext, sellerId: Id<'Seller'>, eventId: string) {
    this.beforeTake();
    const row = this.#find(market, sellerId);
    if (row === undefined || (row.liveEvent !== null && row.liveEvent !== eventId)) {
      return Promise.resolve(false);
    }
    row.liveEvent = eventId;
    return Promise.resolve(true);
  }
  dueReminders(
    market: MarketContext,
    query: Parameters<SellerFirstDaysRepository['dueReminders']>[1],
  ) {
    const { after } = query;
    return Promise.resolve(
      this.rows
        .filter(
          (row) =>
            row.marketId === market.marketId &&
            !row.reminded &&
            row.liveEvent === null &&
            Temporal.Instant.compare(row.approvedAt, query.approvedFrom) >= 0 &&
            Temporal.Instant.compare(row.approvedAt, query.approvedTo) < 0 &&
            (after === null || row.sellerId > after.sellerId),
        )
        .sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1))
        .slice(0, query.limit),
    );
  }
  takeReminder(market: MarketContext, sellerId: Id<'Seller'>) {
    const row = this.#find(market, sellerId);
    if (row === undefined || row.reminded || row.liveEvent !== null) return Promise.resolve(false);
    row.reminded = true;
    return Promise.resolve(true);
  }
  purgeApprovedBefore(market: MarketContext, cutoff: Temporal.Instant) {
    const old = this.rows.filter(
      (row) =>
        row.marketId === market.marketId && Temporal.Instant.compare(row.approvedAt, cutoff) < 0,
    );
    for (const row of old) this.rows.splice(this.rows.indexOf(row), 1);
    return Promise.resolve(old.length);
  }
}

describe.each([['AU'], ['ZZ']] as const)('the first days of a seller in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const base = new ConfigNotificationsPolicy(markets);
  const signIn = 'https://seller.example.test/sign-in';

  let firstDays: MemoryFirstDays;
  let sent: MailMessage[];
  let failSend: boolean;
  let selling: Set<string>;
  let approvedSellers: Set<string>;
  let sellersDown: boolean;
  let withProducts: Set<string>;
  let owners: Map<string, string>;
  let panelUrl: string | null;
  let names: Map<string, string>;
  let clock: FixedClock;
  let edited: EditedMailTexts;
  let deps: SellerFirstDaysDependencies;

  const delivery = (subscriber: string, n: number, attempt = 1): EventDelivery => ({
    eventId: id<'event'>(0xe000 + n),
    subscriber,
    attempt,
  });
  const approve = (sellerId = SELLER, approvedAt = APPROVED, n = 900) =>
    new RecordApprovedSeller(gate, deps).execute(system, {
      delivery: delivery('notifications.record-approved-seller', n),
      sellerId,
      approvedAt,
    });
  const publish = (n: number, sellerId = SELLER, context: CallContext = system) =>
    new SendFirstProductLiveMail(gate, deps).execute(context, {
      delivery: delivery('notifications.first-product-live-mail', n),
      offerId: id<'Offer'>(n),
      sellerId,
    });
  const remindAccount = (n: number, context: CallContext = system) =>
    new SendPayoutAccountReminderMail(gate, deps).execute(context, {
      delivery: delivery('notifications.payout-account-reminder-mail', n),
      sellerId: SELLER,
    });
  const tellChanged = (n: number, sellerId: string = SELLER, context: CallContext = system) =>
    new SendPayoutAccountChangedMail(gate, deps).execute(context, {
      delivery: delivery('notifications.payout-account-changed-mail', n),
      sellerId,
    });
  const remindAfter = (hours: number) => {
    clock.set(APPROVED.add({ hours }));
    return new SendNoProductReminders(gate, deps).execute(system, {});
  };
  const WEEK = 7 * 24;

  beforeEach(() => {
    firstDays = new MemoryFirstDays();
    sent = [];
    failSend = false;
    selling = new Set([SELLER, OTHER]);
    approvedSellers = new Set([SELLER, OTHER]);
    sellersDown = false;
    withProducts = new Set();
    owners = new Map([
      [SELLER, 'owner@example.test'],
      [OTHER, 'other@example.test'],
    ]);
    panelUrl = signIn;
    edited = NO_EDITED_TEXTS;
    names = new Map([[id<'Offer'>(1), 'Medjool dates, 1 kg']]);
    clock = new FixedClock(APPROVED);
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      firstDays,
      catalog: {
        offerNames: () => Promise.resolve(ok(names)),
        sellersWithProducts: () => Promise.resolve(ok(withProducts)),
      },
      sellers: {
        sellingEligibility: (_context: CallContext, ids: readonly string[]) =>
          Promise.resolve(
            sellersDown
              ? err({ code: 'sellers.unavailable' })
              : ok(
                  new Map(
                    ids.map((seller) => [
                      seller,
                      { eligible: selling.has(seller), approved: approvedSellers.has(seller) },
                    ]),
                  ),
                ),
          ),
      },
      identity: {
        contactEmailOf: (_context: CallContext, target: { sellerId: string }) =>
          Promise.resolve(ok(owners.get(target.sellerId) ?? null)),
      },
      mailTexts: {
        inForce: (asked: MarketContext) =>
          Promise.resolve(asked.marketId === code ? edited : NO_EDITED_TEXTS),
      },
      transport: {
        send: (mail: MailMessage) => {
          if (failSend) return Promise.reject(new MailSendError('mail.transport-unreachable'));
          sent.push(mail);
          return Promise.resolve();
        },
      },
      policy: Object.assign(Object.create(base) as ConfigNotificationsPolicy, {
        sellerSignInPage: () => panelUrl,
      }),
      clock,
    } as unknown as SellerFirstDaysDependencies;
  });

  it('tells the owner once that the first product is live', async () => {
    expect(await approve()).toEqual(ok('recorded'));
    expect(await publish(1)).toEqual(ok({ code: 'first-product-live-mail.sent' }));
    expect(await publish(2)).toEqual(
      ok({ code: 'first-product-live-mail.skipped', reason: 'not-first' }),
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'owner@example.test',
      family: 'account',
      marketId: code,
      subject: 'Your first product is live on Mondapac',
    });
    expect(sent[0]!.text).toContain('Product: Medjool dates, 1 kg');
    expect(sent[0]!.text).toContain(signIn);
  });

  it('tells the owner that the payout account is not finished, once per request', async () => {
    // Closed for buying is still owed money: only the approval counts.
    selling = new Set();
    expect(await remindAccount(1)).toEqual(ok({ code: 'payout-account-reminder-mail.sent' }));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'owner@example.test', family: 'account', marketId: code });
    expect(sent[0]!.text).toContain(signIn);
    expect(sent[0]!.text).not.toMatch(/stripe|[$¥]/i);
    failSend = true;
    await expect(remindAccount(2)).rejects.toThrow();
    failSend = false;
    expect(await remindAccount(2)).toEqual(ok({ code: 'payout-account-reminder-mail.sent' }));
  });

  it('sends no payout account mail when nobody should get one', async () => {
    const skipped = (reason: string) =>
      ok({ code: 'payout-account-reminder-mail.skipped', reason });
    approvedSellers.delete(SELLER);
    expect(await remindAccount(1)).toEqual(skipped('seller.not-active'));
    approvedSellers.add(SELLER);
    owners.delete(SELLER);
    expect(await remindAccount(2)).toEqual(skipped('recipient.none'));
    panelUrl = null;
    expect(await remindAccount(3)).toEqual(skipped('link.unconfigured'));
    panelUrl = signIn;
    sellersDown = true;
    await expect(remindAccount(4)).rejects.toThrow('sellers.unavailable');
    expect(sent).toHaveLength(0);
  });

  it('sends one mail when two products go live at the same moment', async () => {
    await approve();
    firstDays.beforeTake = () => {
      firstDays.rows[0]!.liveEvent ??= id(0xe002);
    };
    expect(await publish(1)).toEqual(
      ok({ code: 'first-product-live-mail.skipped', reason: 'not-first' }),
    );
    expect(sent).toHaveLength(0);
  });

  it('sends again when the delivery of the same event is retried after a failed send', async () => {
    await approve();
    failSend = true;
    await expect(publish(1)).rejects.toThrow();
    failSend = false;
    expect(await publish(2)).toMatchObject({ value: { reason: 'not-first' } });
    expect(await publish(1)).toEqual(ok({ code: 'first-product-live-mail.sent' }));
    expect(sent).toHaveLength(1);
  });

  it('sends the words an admin put in force', async () => {
    await approve();
    edited = editedMail('notifications.seller-first-product-live', { button: 'Go to your panel' });
    await publish(1);
    edited = editedMail('notifications.seller-no-product-yet', { button: 'Add a product' });
    await approve(OTHER, APPROVED, 901);
    await remindAfter(WEEK + 1);
    expect(sent.map(({ document }) => document!.actions[0]!.label)).toEqual([
      'Go to your panel',
      'Add a product',
    ]);
  });

  it('leaves the product line out when it has no name', async () => {
    await approve();
    names.clear();
    await publish(1);
    expect(sent[0]!.text).not.toContain('Product:');
  });

  it('sends nothing, and keeps the mail for later, to a seller who may not sell', async () => {
    await approve();
    selling.delete(SELLER);
    expect(await publish(1)).toMatchObject({ value: { reason: 'seller.not-selling' } });
    selling.add(SELLER);
    expect(await publish(2)).toEqual(ok({ code: 'first-product-live-mail.sent' }));
  });

  it('retries when sellers cannot answer, and never takes that for a no', async () => {
    await approve();
    sellersDown = true;
    await expect(publish(1)).rejects.toThrow('sellers.unavailable');
    expect(firstDays.rows[0]!.liveEvent).toBeNull();
  });

  it('sends nothing without a record, an address or a panel page', async () => {
    expect(await publish(1)).toMatchObject({ value: { reason: 'not-first' } });
    await approve();
    owners.clear();
    expect(await publish(2)).toMatchObject({ value: { reason: 'recipient.none' } });
    panelUrl = null;
    expect(await publish(3)).toMatchObject({ value: { reason: 'link.unconfigured' } });
    expect(sent).toHaveLength(0);
  });

  it('reminds a seller without a product once, a week after the approval', async () => {
    await approve();
    expect(await remindAfter(WEEK - 1)).toMatchObject({ value: { outcomes: { sent: 0 } } });
    expect(await remindAfter(WEEK + 1)).toMatchObject({ value: { outcomes: { sent: 1 } } });
    expect(await remindAfter(WEEK + 2)).toMatchObject({ value: { outcomes: { sent: 0 } } });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'owner@example.test', family: 'account' });
    expect(sent[0]!.text).toContain(signIn);
  });

  it('never reminds a seller who has a product, even when it is deleted later', async () => {
    await approve();
    withProducts.add(SELLER);
    expect(await remindAfter(WEEK + 1)).toMatchObject({
      value: { outcomes: { 'has-product': 1 } },
    });
    withProducts.clear();
    await remindAfter(WEEK + 2);
    expect(sent).toHaveLength(0);
  });

  it('waits for a suspended seller, and gives up after two weeks', async () => {
    await approve();
    selling.delete(SELLER);
    expect(await remindAfter(WEEK + 1)).toMatchObject({
      value: { outcomes: { 'not-selling': 1 } },
    });
    selling.add(SELLER);
    expect(await remindAfter(2 * WEEK + 1)).toMatchObject({ value: { outcomes: { sent: 0 } } });
    expect(sent).toHaveLength(0);
  });

  it('ends the run at the first failed send and repeats no reminder', async () => {
    await approve();
    await approve(OTHER, APPROVED, 901);
    failSend = true;
    expect(await remindAfter(WEEK + 1)).toEqual(
      err({ code: 'notifications.no-product-reminders-failed' }),
    );
    failSend = false;
    expect(await remindAfter(WEEK + 2)).toMatchObject({ value: { outcomes: { sent: 1 } } });
    expect(sent.map((mail) => mail.to)).toEqual(['other@example.test']);
  });

  it('forgets a seller a year after the approval', async () => {
    await approve();
    expect(await remindAfter(366 * 24)).toMatchObject({ value: { purged: 1 } });
    expect(firstDays.rows).toEqual([]);
  });

  it('serves the system actor only', async () => {
    const person = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: id<'Account'>(0xa1),
        sessionId: id<'Session'>(0xa2),
        sellerId: null,
      }),
    );
    expect(await publish(1, SELLER, person)).toEqual(err({ code: 'access.denied' }));
    expect(await new SendNoProductReminders(gate, deps).execute(person, {})).toEqual(
      err({ code: 'access.denied' }),
    );
  });

  describe('the mail about a changed payout account', () => {
    it('goes to the sign-in address of identity, with the panel as its one link', async () => {
      expect(await tellChanged(1)).toEqual(ok({ code: 'payout-account-changed-mail.sent' }));
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        to: 'owner@example.test',
        subject: 'Your payout account on Mondapac was changed',
      });
      const text = JSON.stringify(sent[0]);
      expect(new Set(text.match(/https?:\/\/[^\s"\\]+/gu))).toEqual(new Set([signIn]));
    });

    it('goes to a seller who may not sell any more, and asks sellers nothing', async () => {
      approvedSellers = new Set();
      selling = new Set();
      sellersDown = true;
      expect(await tellChanged(2)).toEqual(ok({ code: 'payout-account-changed-mail.sent' }));
      expect(sent).toHaveLength(1);
    });

    it('is tried again when it cannot be sent or the Market has no sign-in page', async () => {
      failSend = true;
      await expect(tellChanged(3)).rejects.toThrow();
      failSend = false;
      panelUrl = null;
      await expect(tellChanged(3)).rejects.toThrow('no sign-in page is set');
      expect(sent).toHaveLength(0);
    });

    it('ends without a mail for a seller without an owner, and refuses every other actor', async () => {
      owners = new Map();
      expect(await tellChanged(4)).toEqual(
        ok({ code: 'payout-account-changed-mail.no-recipient' }),
      );
      const anonymous = testCallContext(market, 'anonymous', 'changed-mail-0001');
      expect((await tellChanged(5, SELLER, anonymous)).ok).toBe(false);
      expect(sent).toHaveLength(0);
    });
  });
});
