import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { Temporal } from '@mondapac/shared-kernel';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { MailMessage, MailTransport } from '../../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AiAccessSettingRepository } from '../ports/ai-access-setting.repository';
import { SendAiAccessNotice } from './send-ai-access-notice.use-case';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const START = Temporal.Instant.from('2026-12-07T01:00:00Z');

function setUp(options: { enabled: boolean | null; address: string | null; handled?: boolean }) {
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const sent: MailMessage[] = [];
  const transport: MailTransport = {
    send: (message) => {
      sent.push(message);
      return Promise.resolve();
    },
  };
  const unitOfWork: UnitOfWork = {
    run: ((_market: unknown, work: () => Promise<unknown>) => work()) as UnitOfWork['run'],
    runOnce: ((_market: unknown, _delivery: unknown, work: () => Promise<unknown>) =>
      options.handled === false
        ? Promise.resolve(ok({ handled: false }))
        : work().then(() => ok({ handled: true }))) as unknown as UnitOfWork['runOnce'],
  };
  const aiAccessSetting = {
    read: () =>
      Promise.resolve(
        options.enabled === null ? null : { enabled: options.enabled, changedAt: null },
      ),
  } as unknown as AiAccessSettingRepository;
  const authorisation: AuthorisationCheck = {
    check: () => Promise.resolve({ allowed: true }),
  };
  const useCase = new SendAiAccessNotice(createUseCaseGate(markets, authorisation), {
    unitOfWork,
    aiAccessSetting,
    contacts: { emailOf: () => Promise.resolve(options.address) },
    mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
    transport,
    mailPolicy: {
      sender: () => ({ address: 'no-reply@example.test', name: 'Mondapac' }),
      signInPage: () => null,
      dateTime: () => '',
      day: () => '',
    },
  });
  return { useCase, sent, ids };
}

const delivery = { eventId: 'e1', attempt: 1 } as unknown as EventDelivery;

beforeAll(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});
afterAll(() => jest.restoreAllMocks());

describe.each([['AU'], ['ZZ']])('seller AI switch-on mail in %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const system = (): CallContext => testCallContext(market, 'system');

  it('sends one account-family mail to the owner when the switch is on', async () => {
    const t = setUp({ enabled: true, address: 'owner@example.test' });
    const sellerId = t.ids.next<'Seller'>();
    const result = await t.useCase.execute(system(), { delivery, sellerId });
    expect(result).toEqual(ok({ code: 'ai-access-notice.sent' }));
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toMatchObject({
      to: 'owner@example.test',
      family: 'account',
      marketId: code,
    });
    expect(t.sent[0]!.text).toContain('Write with AI');
    expect(t.sent[0]!.text).not.toContain('owner@example.test');
  });

  it('sends nothing when the switch was turned off again', async () => {
    const t = setUp({ enabled: false, address: 'owner@example.test' });
    const sellerId = t.ids.next<'Seller'>();
    const result = await t.useCase.execute(system(), { delivery, sellerId });
    expect(result).toEqual(ok({ code: 'ai-access-notice.skipped', reason: 'switch.off-again' }));
    expect(t.sent).toHaveLength(0);
  });

  it('skips a seller with no usable address', async () => {
    const t = setUp({ enabled: true, address: null });
    const sellerId = t.ids.next<'Seller'>();
    const result = await t.useCase.execute(system(), { delivery, sellerId });
    expect(result).toEqual(ok({ code: 'ai-access-notice.skipped', reason: 'recipient.none' }));
    expect(t.sent).toHaveLength(0);
  });

  it('is marked already handled on a repeated delivery', async () => {
    const t = setUp({ enabled: true, address: 'owner@example.test', handled: false });
    const sellerId = t.ids.next<'Seller'>();
    const result = await t.useCase.execute(system(), { delivery, sellerId });
    expect(result).toEqual(ok({ code: 'ai-access-notice.already-handled' }));
  });

  it('refuses a caller that is not the system actor', async () => {
    const t = setUp({ enabled: true, address: 'owner@example.test' });
    const sellerId = t.ids.next<'Seller'>();
    const result = await t.useCase.execute(testCallContext(market, 'anonymous'), {
      delivery,
      sellerId: sellerId,
    });
    expect(result.ok).toBe(false);
    expect(t.sent).toHaveLength(0);
  });
});
