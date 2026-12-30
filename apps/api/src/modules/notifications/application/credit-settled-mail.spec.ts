import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import type { MailMessage } from '../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SettledCreditView, TakenBackCreditView } from '../../wallet';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import {
  SendCreditSettledMail,
  type CreditSettledMailDependencies,
} from './use-cases/send-credit-settled-mail.use-case';
import { SendCreditTakenBackMail } from './use-cases/send-credit-taken-back-mail.use-case';

// The mail about a settled store credit, on both Market fixtures: the amounts and nothing else, once
// for each delivery, retried when it cannot be sent.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <K extends string>(n: number): Id<K> => {
  const parsed = parseId<K>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const CUSTOMER = id<'Account'>(0xc1);
const SETTLEMENT = id<'WalletCreditSettlement'>(0x5e);

describe.each([['AU'], ['ZZ']] as const)('the credit settled mail in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { defaultCurrency: currency } = markets.get(market.marketId);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'credit-settled-mail-1');
  const delivery: EventDelivery = {
    eventId: id<'event'>(0xe1),
    subscriber: 'notifications.credit-settled-mail',
    attempt: 1,
  };
  let sent: MailMessage[];
  let settled: SettledCreditView | null;
  let address: string | null;
  let deps: CreditSettledMailDependencies;
  let unitOfWork: FakeUnitOfWork;
  let down: boolean;
  const run = () =>
    new SendCreditSettledMail(gate, deps).execute(system, { delivery, settlementId: SETTLEMENT });

  beforeEach(() => {
    sent = [];
    down = false;
    address = 'sara@example.test';
    settled = {
      customerAccountId: CUSTOMER,
      promo: money(500n, currency),
      refund: money(1200n, currency),
      refundOutcome: 'paid-back',
    };
    unitOfWork = new FakeUnitOfWork();
    deps = {
      unitOfWork,
      settlements: { settled: () => Promise.resolve(ok(settled)) },
      identity: {
        contactEmailOf: () => Promise.resolve(ok(address)),
        customerLanguageOf: () => Promise.resolve(ok(null)),
      } as unknown as CreditSettledMailDependencies['identity'],
      languages: {} as CreditSettledMailDependencies['languages'],
      transport: {
        send: (message) => {
          if (down) return Promise.reject(new Error('smtp down'));
          sent.push(message);
          return Promise.resolve();
        },
      },
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      policy: new ConfigNotificationsPolicy(markets),
    };
  });

  it('tells the customer each part and what is left', async () => {
    expect(await run()).toEqual(ok({ code: 'credit-settled-mail.sent' }));
    expect(sent).toHaveLength(1);
    const { to, subject, text, family } = sent[0]!;
    expect({ to, subject, family }).toEqual({
      to: 'sara@example.test',
      subject: 'Your store credit was settled',
      family: 'account',
    });
    expect(text).toMatch(/Promotional credit given up: \S*5/);
    expect(text).toMatch(/Paid back to you: \S*1/);
    expect(text).toMatch(/Your store credit now: \S*0/);
    expect(text).not.toContain('refunds given up');
  });

  it('leaves out what there was none of, and says when the credit from refunds was given up', async () => {
    settled = { ...settled!, promo: null, refundOutcome: 'given-up' };
    await run();
    expect(sent[0]!.text).toMatch(/Credit from refunds given up: \S*1/);
    expect(sent[0]!.text).not.toMatch(/Promotional|Paid back/);
  });

  it('sends nothing without a settlement or an address, and does not ask again', async () => {
    address = null;
    expect(await run()).toEqual(ok({ code: 'credit-settled-mail.skipped' }));
    expect(await run()).toEqual(ok({ code: 'credit-settled-mail.already-handled' }));
    settled = null;
    unitOfWork.handled.clear();
    expect(await run()).toEqual(ok({ code: 'credit-settled-mail.skipped' }));
    expect(sent).toEqual([]);
  });

  it('throws and marks nothing when a read or the sending fails, so it is tried again', async () => {
    down = true;
    await expect(run()).rejects.toThrow('smtp down');
    expect(unitOfWork.handled.size).toBe(0);
    deps = {
      ...deps,
      settlements: {
        settled: () => Promise.resolve(err({ code: 'access.unavailable' }) as never),
      },
    };
    await expect(run()).rejects.toThrow(/could not be read/);
  });

  describe('when an admin took credit back', () => {
    let takenBack: TakenBackCreditView | null;
    const tell = () =>
      new SendCreditTakenBackMail(gate, {
        ...deps,
        settlements: { takenBack: () => Promise.resolve(ok(takenBack)) },
      }).execute(system, { delivery, takeBackId: SETTLEMENT });

    beforeEach(() => {
      takenBack = {
        customerAccountId: CUSTOMER,
        amount: money(500n, currency),
        available: money(1200n, currency),
        grantJournalId: null,
        journalId: id(0xf1),
      };
    });

    it('tells the customer what was taken and what is left, once', async () => {
      expect(await tell()).toEqual(ok({ code: 'credit-taken-back-mail.sent' }));
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        to: 'sara@example.test',
        subject: 'We took back store credit from your account',
        family: 'account',
      });
      expect(sent[0]!.text).toMatch(/Taken back: \S*5/);
      expect(sent[0]!.text).toMatch(/Your store credit now: \S*1/);
      expect(sent[0]!.text).toContain('a person will look at it again');
    });

    it('sends nothing without an address or a take-back, and tries again when the sending fails', async () => {
      down = true;
      await expect(tell()).rejects.toThrow('smtp down');
      address = null;
      expect(await tell()).toEqual(ok({ code: 'credit-taken-back-mail.skipped' }));
      expect(await tell()).toEqual(ok({ code: 'credit-taken-back-mail.already-handled' }));
      takenBack = null;
      unitOfWork.handled.clear();
      expect(await tell()).toEqual(ok({ code: 'credit-taken-back-mail.skipped' }));
      expect(sent).toEqual([]);
    });
  });
});
