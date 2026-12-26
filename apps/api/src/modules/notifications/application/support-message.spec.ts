import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { editedMail } from '../../../../test/support/edited-mail-texts';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { MailSendError, type MailMessage } from '../../../platform/mail/mail-transport';
import {
  NO_EDITED_TEXTS,
  type EditedMailTexts,
} from '../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { parseSupportMessage } from '../domain/support-message';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import type { SupportMessageDependencies } from './support-message-flow';
import type { SupportContactRecord } from './ports/support-contact.repository';
import { SendSupportMessage } from './use-cases/send-support-message.use-case';

// The storefront contact form (footer pages phase 2): fields are checked and cleaned, and the
// message is mailed to the support address in force, on both Market fixtures.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const VALID = {
  name: 'Sara Ahmadi',
  email: 'sara@example.com',
  orderReference: 'MP-10482',
  topic: 'order-problem',
  message: 'One jar arrived broken.\nPhoto to follow.',
};

describe('parseSupportMessage', () => {
  it('accepts a full message and cleans one-line values', () => {
    const parsed = parseSupportMessage({ ...VALID, name: '  Sara\r\nBcc: x@y.z  ' });
    expect(parsed).toEqual({
      ok: true,
      value: { ...VALID, name: 'Sara Bcc: x@y.z' },
    });
  });

  it('keeps line breaks in the message but drops other control characters', () => {
    const parsed = parseSupportMessage({ ...VALID, message: 'Line one\r\nLine\u0007 two' });
    expect(parsed.ok && parsed.value.message).toBe('Line one\nLine two');
  });

  it('takes no order number as null', () => {
    for (const orderReference of [undefined, null, '', '   ']) {
      const parsed = parseSupportMessage({ ...VALID, orderReference });
      expect(parsed.ok && parsed.value.orderReference).toBeNull();
    }
  });

  it('names every bad field', () => {
    expect(
      parseSupportMessage({
        name: '',
        email: 'not-an-address',
        orderReference: 'MP 1<script>',
        topic: 'refunds',
        message: 'short',
      }),
    ).toEqual({
      ok: false,
      problems: [
        { path: 'name', code: 'required' },
        { path: 'email', code: 'format' },
        { path: 'orderReference', code: 'format' },
        { path: 'topic', code: 'enum' },
        { path: 'message', code: 'length' },
      ],
    });
    expect(parseSupportMessage(null)).toEqual({
      ok: false,
      problems: [
        { path: 'name', code: 'required' },
        { path: 'email', code: 'required' },
        { path: 'topic', code: 'required' },
        { path: 'message', code: 'required' },
      ],
    });
    expect(parseSupportMessage({ ...VALID, message: 'x'.repeat(3001) })).toEqual({
      ok: false,
      problems: [{ path: 'message', code: 'length' }],
    });
    expect(parseSupportMessage({ ...VALID, name: 42 })).toEqual({
      ok: false,
      problems: [{ path: 'name', code: 'type' }],
    });
  });
});

describe.each([['AU'], ['ZZ']] as const)('send support message in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const anonymous = testCallContext(market, 'anonymous', 'notif-anon-contact');
  const policy = new ConfigNotificationsPolicy(markets);

  let sent: MailMessage[];
  let latest: SupportContactRecord | null;
  let failWith: MailSendError | null;
  let edited: EditedMailTexts;
  const deps = (): SupportMessageDependencies =>
    ({
      unitOfWork: new FakeUnitOfWork(),
      contacts: { latest: () => Promise.resolve(latest), append: () => Promise.resolve(true) },
      policy,
      clock: new FixedClock(Temporal.Instant.from('2026-12-08T05:00:00Z')),
      mailTexts: {
        inForce: (asked: MarketContext) =>
          Promise.resolve(asked.marketId === code ? edited : NO_EDITED_TEXTS),
      },
      transport: {
        send: (mail: MailMessage) => {
          if (failWith !== null) return Promise.reject(failWith);
          sent.push(mail);
          return Promise.resolve();
        },
      },
    }) as unknown as SupportMessageDependencies;
  const send = (input: unknown) => new SendSupportMessage(gate, deps()).execute(anonymous, input);

  beforeEach(() => {
    sent = [];
    latest = null;
    failWith = null;
    edited = NO_EDITED_TEXTS;
  });

  it('mails the message to the address an admin set, as an account mail of this Market', async () => {
    latest = { email: 'team@example.com', version: 2 } as unknown as SupportContactRecord;
    expect(await send(VALID)).toEqual(ok({ sent: true }));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'team@example.com',
      family: 'account',
      marketId: code,
      subject: 'Contact form: Order problem, order MP-10482',
      from: policy.mailSender(market),
    });
  });

  it('sends the words an admin put in force', async () => {
    latest = { email: 'team@example.com', version: 2 } as unknown as SupportContactRecord;
    edited = editedMail('notifications.support-message', { heading: 'A shopper wrote to us' });
    await send(VALID);
    expect(sent[0]!.document!.heading).toBe('A shopper wrote to us');
    expect(sent[0]!.text).toContain('One jar arrived broken.');
  });

  it('uses the Market default when no admin set one, and refuses when there is none', async () => {
    const fallback = policy.defaultSupportEmail(market);
    const result = await send(VALID);
    if (fallback === null) {
      expect(result).toEqual({ ok: false, error: { code: 'notifications.support-unavailable' } });
      expect(sent).toHaveLength(0);
    } else {
      expect(result.ok).toBe(true);
      expect(sent[0]!.to).toBe(fallback);
    }
  });

  it('sends nothing for a bad form', async () => {
    latest = { email: 'team@example.com', version: 1 } as unknown as SupportContactRecord;
    const result = await send({ ...VALID, email: 'nope' });
    expect(result).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'email', code: 'format' }] },
    });
    expect(sent).toHaveLength(0);
  });

  it('lets a mail failure through, so the route answers 503 and the shopper can retry', async () => {
    latest = { email: 'team@example.com', version: 1 } as unknown as SupportContactRecord;
    failWith = new MailSendError('mail.transport-unreachable');
    await expect(send(VALID)).rejects.toBeInstanceOf(MailSendError);
  });
});
