import type { FollowMailText } from './use-cases/follow-mail-text.use-case';
import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { MemoryMailTexts } from '../../../../test/support/mail-text-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { expectSystemOnly } from '../../../../test/support/system-only-denial';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import {
  isDeliveredWithoutInbox,
  type EventDelivery,
} from '../../../platform/events/event-delivery';
import type { SubscriberContext } from '../../../platform/events/event-subscriptions';
import type { MailMessage } from '../../../platform/mail/mail-transport';
import { MAILS } from '../../../platform/mail/texts/mail-registry';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { IdentityFacade } from '../../identity';
import { ADMIN_MAIL_TEXT_CHANGED } from '../domain/in-app-notice';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import {
  MAIL_TEXT_SUBSCRIBERS,
  mailTextSubscriptions,
} from '../presentation/subscribers/mail-text.subscriptions';
import { mailTextChangedMail } from './admin-mails';
import type { RecordAdminReviewNotice } from './use-cases/record-admin-review-notice.use-case';
import {
  SendMailTextNotice,
  type MailTextNoticeDependencies,
} from './use-cases/send-mail-text-notice.use-case';

// The mail and the panel notice when the text of an email changed (email texts plan PR 1.1), on both Market
// fixtures: one mail per publisher, at most once per delivery, without a word of the text; one notice for
// the return of every email, not one per email.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SHIPPED = 'notifications.order-shipped';
const TEXT = id<'MailText'>(0x31);

describe.each(['AU', 'ZZ'] as const)('the notice of a changed email text in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'mail-text-notice-0001');
  let sent: MailMessage[];
  let failFor: string | null;
  let alert: Awaited<ReturnType<IdentityFacade['mailTextAlert']>>;
  let asked: string[];
  let unitOfWork: FakeUnitOfWork;
  let texts: MemoryMailTexts;
  let deps: MailTextNoticeDependencies;

  const delivery = (n = 1): EventDelivery => ({
    eventId: id<'event'>(0xe0 + n),
    subscriber: MAIL_TEXT_SUBSCRIBERS.changedMail,
    attempt: 1,
  });
  const run = (returned: number | null = null, n = 1, context = system, revision = 1) =>
    new SendMailTextNotice(gate, deps).execute(context, {
      delivery: delivery(n),
      textId: TEXT,
      revision,
      returned,
    });

  beforeEach(async () => {
    sent = [];
    failFor = null;
    asked = [];
    alert = ok({ recipients: ['a@admin.test', 'b@admin.test'], changedByName: 'Ada' });
    unitOfWork = new FakeUnitOfWork();
    texts = new MemoryMailTexts();
    const draft = { text: { heading: 'Secret words' }, baseFingerprint: 'a'.repeat(64) };
    const write = { at: T0, by: id<'Account'>(0xad) };
    await texts.create(market, { id: TEXT, mailId: SHIPPED, stateId: null, draft }, write);
    await texts.addRevision(
      market,
      TEXT,
      { revision: 1, action: 'published', text: draft, changeKind: 'small-fix', note: 'Why' },
      write,
    );
    deps = {
      unitOfWork,
      texts,
      identity: {
        mailTextAlert: (_context, changedBy) => {
          asked.push(changedBy);
          return Promise.resolve(alert);
        },
      },
      transport: {
        send: (message) => {
          if (message.to === failFor) return Promise.reject(new Error('smtp down'));
          sent.push(message);
          return Promise.resolve();
        },
      },
      policy: new ConfigNotificationsPolicy(markets),
    };
  });
  afterEach(() => jest.restoreAllMocks());

  it('mails every publisher once: which email, who and when, never the words', async () => {
    const counts = { recipients: 2, sent: 2, failed: 0, notAttempted: 0 };
    expect(await run()).toEqual(ok({ code: 'mail-text-notice.sent', ...counts }));
    expect(asked).toEqual([id(0xad)]);
    expect(sent.map(({ to }) => to)).toEqual(['a@admin.test', 'b@admin.test']);
    const [{ text, mail, family, marketId, document }] = sent as [MailMessage];
    expect({ mail, family, marketId }).toEqual({
      mail: 'notifications.mail-text-changed',
      family: 'security',
      marketId: code,
    });
    expect(document!.blocks).toContainEqual(
      expect.objectContaining({ kind: 'notice', tone: 'info' }),
    );
    expect(text).toContain(`Email: ${MAILS[SHIPPED].name}`);
    expect(text).toContain('Changed by: Ada');
    expect(text).not.toMatch(/Secret words|Why|https?:|[{}]/);
    sent = [];
    expect(await run()).toEqual(ok({ code: 'mail-text-notice.already-handled' }));
    expect(sent).toEqual([]);
  });

  it('says how many emails went back at once', async () => {
    await run(7);
    expect(sent[0]!.text).toContain('Email: All that were edited (7)');
  });

  it('is retried when something cannot be read, and marks nothing', async () => {
    await expect(run(null, 1, system, 9)).rejects.toThrow(/change could not be read/);
    alert = err({ code: 'access.unavailable' });
    await expect(run()).rejects.toThrow(/recipients could not be read/);
    expect([unitOfWork.handled.size, sent.length]).toEqual([0, 0]);
  });

  it('goes on after a failed send, and warns when nobody can get it, without an address', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    failFor = 'a@admin.test';
    expect(await run()).toMatchObject({ value: { sent: 1, failed: 1 } });
    alert = ok({ recipients: [], changedByName: null });
    expect(await run(null, 2)).toMatchObject({ value: { recipients: 0 } });
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('mail-text-notice.no-recipients');
    expect(logged).not.toMatch(/@|Ada/);
  });

  it('is for the system actor only', async () => {
    await expectSystemOnly(code, (context) => run(null, 1, context));
    expect(asked).toEqual([]);
  });
});

it('names an admin on one line, without anything that looks like a link', () => {
  const notice = {
    action: 'reset' as const,
    emails: 'Order shipped',
    at: T0,
    timezone: 'Australia/Brisbane',
    marketId: 'AU',
  };
  const named = (changedByName: string | null) =>
    mailTextChangedMail({ ...notice, changedByName }).text;
  expect(named('Ada\nSee https://evil.com')).toContain('Changed by: Ada See https evil com\n');
  expect(named(null)).toContain('Changed by: An admin\n');
  expect(named('***')).toContain('Changed by: An admin\n');
  expect(named('Zoë O’Neil')).toContain('When: 2027-01-10 12:00 (Australia/Brisbane)');
});

describe('the subscribers of a changed email text', () => {
  const mails: unknown[] = [];
  const notices: unknown[] = [];
  let refuses = false;
  const useCase = (inputs: unknown[]) => ({
    execute: (_context: unknown, input: unknown) => {
      inputs.push(input);
      return Promise.resolve(refuses ? err({ code: 'access.denied' }) : ok({}));
    },
  });
  const all = mailTextSubscriptions(
    useCase(mails) as unknown as SendMailTextNotice,
    useCase(notices) as unknown as RecordAdminReviewNotice,
    { execute: () => Promise.reject(new Error('not of this spec')) } as unknown as FollowMailText,
  );
  const handle = async (name: string, payload: object) => {
    const delivery = { eventId: id(1), subscriber: name, attempt: 1 } as EventDelivery;
    const event = { aggregateId: TEXT, payload };
    const found = all.find((item) => item.name === name)!;
    await found.handle(event as never, delivery, {} as SubscriberContext);
    return isDeliveredWithoutInbox(delivery);
  };
  const { changedMail, changedNotice, returnedMail, returnedNotice } = MAIL_TEXT_SUBSCRIBERS;
  beforeEach(() => {
    mails.length = 0;
    notices.length = 0;
    refuses = false;
  });

  it('tells one change by mail and in the panel', async () => {
    const payload = { revision: 4, action: 'reset', changeKind: 'small-fix' };
    expect(await handle(changedMail, payload)).toBe(false);
    expect(await handle(changedNotice, payload)).toBe(false);
    expect(mails).toMatchObject([{ textId: TEXT, revision: 4, returned: null }]);
    expect(notices).toMatchObject([
      { item: { kind: ADMIN_MAIL_TEXT_CHANGED, textId: TEXT, action: 'reset' } },
    ]);
  });

  it('tells the return of every email once', async () => {
    const one = { revision: 4, action: 'all-reset', changeKind: 'meaning-changed' };
    expect(await handle(changedMail, one)).toBe(true);
    expect(await handle(changedNotice, one)).toBe(true);
    expect([mails, notices]).toEqual([[], []]);
    const every = { mails: 3, text: TEXT, revision: 4 };
    await handle(returnedMail, every);
    await handle(returnedNotice, every);
    expect(mails).toMatchObject([{ textId: TEXT, revision: 4, returned: 3 }]);
    expect(notices).toMatchObject([{ item: { textId: TEXT, action: 'all-reset' } }]);
  });

  it('fails the delivery when a use case refuses', async () => {
    refuses = true;
    const payload = { revision: 4, action: 'reset', changeKind: 'small-fix' };
    await expect(handle(changedMail, payload)).rejects.toThrow('refused');
    await expect(handle(changedNotice, payload)).rejects.toThrow('refused');
  });
});
