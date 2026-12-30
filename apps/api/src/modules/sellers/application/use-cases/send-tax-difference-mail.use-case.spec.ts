import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { InMemoryBuyingGate } from '../../../../../test/support/sellers-buying-gate-fakes';
import { TransactionalUnitOfWork } from '../../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { MailMessage } from '../../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { ConfigSellerMailPolicy } from '../../infrastructure/ai-access-notice-adapters';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import { SendTaxDifferenceMail } from './send-tax-difference-mail.use-case';

// The mail to the owner when the business register gives another GST answer (ADR-0073 decisions 3.3 and
// 3.8), on both Market fixtures: it says what is true now, nothing once the difference is settled, and
// no address in a log line.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-12-27T01:00:00Z');
const OWNER = 'owner.canary@example.test';

let logs: jest.SpyInstance[];
beforeEach(() => {
  logs = (['log', 'warn', 'error'] as const).map((level) =>
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
  );
});
afterEach(() => jest.restoreAllMocks());

describe.each(['AU', 'ZZ'])('the mail about a GST difference in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = (): CallContext => testCallContext(market, 'system');

  function setUp(
    options: {
      days?: number | null;
      settled?: boolean;
      enforced?: boolean;
      closes?: boolean;
      address?: string | null;
    } = {},
  ) {
    const clock = new FixedClock(NOW);
    const ids = new SequenceIdGenerator(clock);
    const sellerId = ids.next<'Seller'>();
    const gate = new InMemoryBuyingGate({ enforced: options.enforced ?? false });
    gate.closesForDifference = options.closes ?? false;
    const days = options.days === undefined ? 14 : options.days;
    gate.set(market, sellerId, {
      registered: true,
      standing: {
        settled: options.settled === false ? null : { at: NOW, by: 'register' },
        difference: days === null ? null : { since: NOW, deadline: NOW.add({ hours: 24 * days }) },
      },
    });
    const sent: MailMessage[] = [];
    const mail = { failing: false };
    const useCase = new SendTaxDifferenceMail(createUseCaseGate(markets, null), {
      ...gate.ports(),
      unitOfWork: new TransactionalUnitOfWork([]),
      revisions: {
        findApproved: () => Promise.resolve({ operatingTimezone: 'Australia/Perth' }),
      } as unknown as BusinessFileRevisionRepository,
      contacts: {
        emailOf: () => Promise.resolve(options.address === undefined ? OWNER : options.address),
      },
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      transport: {
        send: (message) => {
          if (mail.failing) return Promise.reject(new Error('mail is down'));
          sent.push(message);
          return Promise.resolve();
        },
      },
      mailPolicy: new ConfigSellerMailPolicy(markets),
      clock,
    });
    const delivery = {
      eventId: ids.next<'event'>(),
      subscriber: 'sellers.tax-difference-mail',
      attempt: 1,
    };
    return { useCase, sent, mail, gate, input: { delivery, sellerId } };
  }
  const STILL_OPEN = 'Buyers can still buy from your store.';
  const MAY_CLOSE = "If it is not settled by that date, buyers can't buy";
  const CLOSED = "Buyers can't buy from your store now";
  const ALL = [STILL_OPEN, MAY_CLOSE, CLOSED];

  it('names the day in the zone of the seller, and neither answer', async () => {
    const t = setUp();
    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'tax-difference-mail.sent' }),
    );
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toMatchObject({
      to: OWNER,
      mail: 'sellers.tax-difference',
      family: 'account',
      marketId: code,
      subject: 'Please check your GST status',
    });
    expect(t.sent[0]!.text).toMatch(
      /Please settle it by Sunday,? (10 January|January 10) \(\S+\)\./u,
    );
    expect(t.sent[0]!.text).toContain(STILL_OPEN);
    expect(t.sent[0]!.text).not.toMatch(/registered/iu);
    expect(JSON.stringify(logs.flatMap((spy) => spy.mock.calls as unknown[]))).not.toContain(OWNER);
  });

  it.each([
    ['the gate is off', { closes: true }, STILL_OPEN],
    ['a difference only warns', { enforced: true }, STILL_OPEN],
    ['a difference closes', { enforced: true, closes: true }, MAY_CLOSE],
    ['the seller was never settled', { enforced: true, settled: false }, CLOSED],
    ['the day is over and the store closed', { enforced: true, closes: true, days: 0 }, CLOSED],
  ])('says what happens to buying while %s', async (_name, options, words) => {
    const t = setUp(options);
    await t.useCase.execute(system(), t.input);
    expect(ALL.filter((said) => t.sent[0]!.text.includes(said))).toEqual([words]);
  });

  it('names no day that is over', async () => {
    const t = setUp({ days: 0 });
    await t.useCase.execute(system(), t.input);
    expect(t.sent[0]!.text).not.toContain('settle it by');
  });

  it.each([
    ['a difference that was settled meanwhile', { days: null }, 'difference.settled'],
    ['an owner without a usable address', { address: null }, 'recipient.none'],
  ] as const)('sends nothing for %s', async (_name, options, reason) => {
    const t = setUp(options);
    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'tax-difference-mail.skipped', reason }),
    );
    expect(t.sent).toEqual([]);
  });

  it('fails the delivery when the mail could not be sent, so a retry sends it', async () => {
    const t = setUp();
    t.mail.failing = true;
    await expect(t.useCase.execute(system(), t.input)).rejects.toThrow('mail is down');
    t.mail.failing = false;
    await t.useCase.execute(system(), t.input);
    expect(t.sent).toHaveLength(1);
  });

  it('tries again later while the rule of the buying gate cannot be read', async () => {
    const t = setUp();
    t.gate.fresh = false;
    await expect(t.useCase.execute(system(), t.input)).rejects.toThrow('cannot be read');
    expect(t.sent).toHaveLength(0);
    t.gate.fresh = true;
    await t.useCase.execute(system(), t.input);
    expect(t.sent).toHaveLength(1);
  });

  it('is for the system actor only', async () => {
    const t = setUp();
    expect((await t.useCase.execute(testCallContext(market, 'anonymous'), t.input)).ok).toBe(false);
    expect(t.sent).toEqual([]);
  });
});
