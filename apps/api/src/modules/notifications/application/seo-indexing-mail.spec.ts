import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { expectSystemOnly } from '../../../../test/support/system-only-denial';
import { editedMail } from '../../../../test/support/edited-mail-texts';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import type { MailMessage } from '../../../platform/mail/mail-transport';
import {
  NO_EDITED_TEXTS,
  type EditedMailTexts,
} from '../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { IdentityFacade } from '../../identity';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import {
  SendSeoIndexingChangedMail,
  type SeoIndexingMailDependencies,
} from './use-cases/send-seo-indexing-changed-mail.use-case';

// The senior admins' mail when the SEO indexing switch changes (SEO settings phase 3), on both
// Market fixtures: one plain mail per recipient with the new value, the Market and the version;
// at most once per delivery; a recipient read that fails is retried, a send that fails is not;
// the system actor only; logs carry no address.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const eventId = (n: number): Id<'event'> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<'event'>;
};
const ADMIN_A = 'senior.a@admin.test';
const ADMIN_B = 'senior.b@admin.test';

describe.each([['AU'], ['ZZ']] as const)('SEO indexing mail in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'seo-indexing-mail-0001');

  let sent: MailMessage[];
  let failFor: Set<string>;
  let edited: EditedMailTexts;
  let recipients: ReturnType<IdentityFacade['seoIndexingAlertRecipients']>;
  let unitOfWork: FakeUnitOfWork;
  let deps: SeoIndexingMailDependencies;

  const delivery = (n = 1): EventDelivery => ({
    eventId: eventId(0xe0 + n),
    subscriber: 'notifications.seo-indexing-changed-mail',
    attempt: 1,
  });
  const run = (indexing: 'on' | 'off', n = 1, context = system) =>
    new SendSeoIndexingChangedMail(gate, deps).execute(context, {
      delivery: delivery(n),
      indexing,
      version: 7,
    });

  beforeEach(() => {
    sent = [];
    failFor = new Set();
    edited = NO_EDITED_TEXTS;
    recipients = Promise.resolve(ok([ADMIN_A, ADMIN_B]));
    unitOfWork = new FakeUnitOfWork();
    deps = {
      unitOfWork,
      identity: { seoIndexingAlertRecipients: () => recipients },
      transport: {
        send: (message) => {
          if (failFor.has(message.to)) return Promise.reject(new Error('smtp down'));
          sent.push(message);
          return Promise.resolve();
        },
      },
      mailTexts: {
        inForce: (asked) =>
          Promise.resolve(asked.marketId === market.marketId ? edited : NO_EDITED_TEXTS),
      },
      policy: new ConfigNotificationsPolicy(markets),
    };
  });
  afterEach(() => jest.restoreAllMocks());

  it('declares rule system under its own name', () => {
    expect(SendSeoIndexingChangedMail.access).toEqual({
      name: 'notifications.send-seo-indexing-changed-mail',
      rule: { kind: 'system' },
    });
  });

  it('mails each senior admin once, with the new value, the Market and the version', async () => {
    expect(await run('on')).toEqual(
      ok({ code: 'seo-indexing-mail.sent', recipients: 2, sent: 2, failed: 0, notAttempted: 0 }),
    );
    expect(sent.map((message) => message.to)).toEqual([ADMIN_A, ADMIN_B]);
    const [first] = sent;
    expect(first!.subject).toBe(`Search engine listing turned on (${code})`);
    expect(first!.family).toBe('account');
    expect(first!.marketId).toBe(code);
    expect(first!.text).toContain(`Market: ${code}`);
    expect(first!.text).toContain('SEO settings version: 7');
    expect(first!.text).toContain('Settings > Storefront > SEO');
    // No link and no address in the body.
    expect(first!.text).not.toMatch(/https?:|@/);
  });

  it('says off when the switch was turned off', async () => {
    await run('off');
    expect(sent[0]!.subject).toBe(`Search engine listing turned off (${code})`);
    expect(sent[0]!.text).toContain('stop listing the buyer site');
  });

  it('sends nothing for a repeated delivery', async () => {
    await run('on', 3);
    sent = [];
    expect(await run('on', 3)).toEqual(ok({ code: 'seo-indexing-mail.already-handled' }));
    expect(sent).toEqual([]);
  });

  it('throws when the recipients cannot be read, and marks nothing (the delivery is retried)', async () => {
    recipients = Promise.resolve(err({ code: 'access.unavailable' }));
    await expect(run('on')).rejects.toThrow(/recipients could not be read/);
    expect(unitOfWork.handled.size).toBe(0);
    expect(sent).toEqual([]);
  });

  it('counts a failed send, goes on with the others and does not retry (at most once)', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    failFor.add(ADMIN_A);
    expect(await run('on')).toEqual(
      ok({ code: 'seo-indexing-mail.sent', recipients: 2, sent: 1, failed: 1, notAttempted: 0 }),
    );
    expect(sent.map((message) => message.to)).toEqual([ADMIN_B]);
    expect(unitOfWork.handled.size).toBe(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('@');
  });

  it('warns when no senior admin can get the mail, and still marks the delivery', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    recipients = Promise.resolve(ok([]));
    expect(await run('on')).toEqual(
      ok({ code: 'seo-indexing-mail.sent', recipients: 0, sent: 0, failed: 0, notAttempted: 0 }),
    );
    expect(JSON.stringify(warn.mock.calls)).toContain(
      'notifications.seo-indexing-mail.no-recipients',
    );
    expect(unitOfWork.handled.size).toBe(1);
  });

  it('is for the system actor only, and reads nothing for another actor', async () => {
    let asked = 0;
    deps = {
      ...deps,
      identity: {
        seoIndexingAlertRecipients: () => {
          asked += 1;
          return recipients;
        },
      },
    };
    await expectSystemOnly(code, (context) =>
      new SendSeoIndexingChangedMail(gate, deps).execute(context, {
        delivery: delivery(),
        indexing: 'on',
        version: 7,
      }),
    );
    expect(asked).toBe(0);
    expect(sent).toEqual([]);
  });

  it('sends the words an admin put in force', async () => {
    edited = editedMail('notifications.seo-indexing-changed', {
      'next-step': 'Look at the history of the page.',
    });
    await run('off');
    expect(sent.map(({ text }) => text.includes('Look at the history of the page.'))).toEqual([
      true,
      true,
    ]);
    expect(sent[0]!.text).toContain('If you did not expect this change');
  });
});
