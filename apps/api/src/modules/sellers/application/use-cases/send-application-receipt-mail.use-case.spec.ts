import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TransactionalUnitOfWork } from '../../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailMessage } from '../../../../platform/mail/mail-transport';
import { mailTextsOf } from '../../../../platform/mail/texts/mail-registry';
import {
  NO_EDITED_TEXTS,
  type EditedMailTexts,
} from '../../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { RevisionAuthorKind, RevisionKind } from '../../domain/revision-kinds';
import { ConfigSellerMailPolicy } from '../../infrastructure/ai-access-notice-adapters';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import { SendApplicationReceiptMail } from './send-application-receipt-mail.use-case';

// The receipt of a submitted application (seller sign-up journey, PR 0.1), on both Market
// fixtures: one mail to the owner while the revision is pending, nothing otherwise, retried when
// it could not be sent, and no address in a log line. Delivery is at least once: the mail goes out
// before the inbox mark, so a repeat after a crash sends it again.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const START = Temporal.Instant.from('2026-12-25T01:00:00Z');
const OWNER = 'owner.canary@example.test';

function setUp(
  options: {
    status?: string | null;
    address?: string | null;
    kind?: RevisionKind;
    authorKind?: RevisionAuthorKind;
    resubmission?: boolean;
    edited?: EditedMailTexts;
    dueAt?: string;
  } = {},
) {
  const ids = new SequenceIdGenerator(new FixedClock(START));
  const sellerId = ids.next<'Seller'>();
  const revisionId = ids.next<'BusinessFileRevision'>();
  const status = options.status === undefined ? 'pending' : options.status;
  const sent: MailMessage[] = [];
  const mail = { failing: false };
  const unitOfWork = new TransactionalUnitOfWork([]);
  const useCase = new SendApplicationReceiptMail(createUseCaseGate(markets, null), {
    unitOfWork,
    revisions: {
      findById: (_market: MarketContext, seller: string, revision: string) =>
        Promise.resolve(
          status !== null && seller === sellerId && revision === revisionId
            ? {
                status,
                createdAt: START,
                operatingTimezone: 'Asia/Tokyo',
                reviewDueAt:
                  options.dueAt === undefined ? null : Temporal.Instant.from(options.dueAt),
              }
            : null,
        ),
    } as unknown as BusinessFileRevisionRepository,
    contacts: {
      emailOf: () => Promise.resolve(options.address === undefined ? OWNER : options.address),
    },
    mailTexts: {
      inForce: () =>
        unitOfWork.open
          ? Promise.reject(new Error('the texts are read inside a unit of work'))
          : Promise.resolve(options.edited ?? NO_EDITED_TEXTS),
    },
    transport: {
      send: (message) => {
        if (mail.failing) return Promise.reject(new Error('mail is down'));
        sent.push(message);
        return Promise.resolve();
      },
    },
    mailPolicy: new ConfigSellerMailPolicy(markets),
    clock: new FixedClock(START),
  });
  const delivery: EventDelivery = {
    eventId: ids.next<'event'>(),
    subscriber: 'sellers.application-receipt-mail',
    attempt: 1,
  };
  const input = {
    delivery,
    sellerId,
    revisionId,
    kind: options.kind ?? ('onboarding' as const),
    authorKind: options.authorKind ?? ('seller' as const),
    resubmission: options.resubmission ?? false,
  };
  return { useCase, sent, mail, input };
}

let logs: jest.SpyInstance[];
beforeEach(() => {
  logs = (['log', 'warn', 'error'] as const).map((level) =>
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
  );
});
afterEach(() => jest.restoreAllMocks());

describe.each(['AU', 'ZZ'])('the receipt of a submitted application in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = (): CallContext => testCallContext(market, 'system');
  const signIn = markets.get(market.marketId).identity.links.targets.seller!['sign-in'];

  it('tells the owner the application arrived, with the way to it, and no answer time without one', async () => {
    const t = setUp();

    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'application-receipt-mail.sent' }),
    );

    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toMatchObject({
      to: OWNER,
      family: 'account',
      marketId: code,
      subject: 'We have your Mondapac seller application',
    });
    expect(t.sent[0]!.text).toContain(
      `View your application (you will be asked to sign in):\n${signIn}\n`,
    );
    // 01:00 UTC, told in the seller's own zone and not the Market's.
    expect(t.sent[0]!.text).toMatch(/on (25 December|December 25,) 2026 at 10:00/);
    expect(t.sent[0]!.text).not.toMatch(/\b(hours?|days?|answer by)\b/i);
    expect(JSON.stringify(logs.flatMap((spy) => spy.mock.calls as unknown[]))).not.toContain(OWNER);
  });

  it("says by which day it is answered, in the seller's own zone, which it names", async () => {
    // Half past midnight on the 30th in Tokyo, still the 29th in Brisbane and in UTC.
    const t = setUp({ dueAt: '2026-12-29T15:30:00Z' });

    await t.useCase.execute(system(), t.input);

    expect(t.sent[0]!.text).toMatch(
      /We'll answer by Wednesday,? (30 December|December 30) \((GMT\+9|JST)\)\./,
    );
  });

  it('promises nothing once the time has passed', async () => {
    const t = setUp({ dueAt: START.subtract({ hours: 24 }).toString() });

    await t.useCase.execute(system(), t.input);

    expect(t.sent[0]!.text).not.toContain('answer by');
  });

  it('tells a seller who submitted again that the new submission arrived', async () => {
    const t = setUp({ resubmission: true });

    await t.useCase.execute(system(), t.input);

    expect(t.sent[0]).toMatchObject({
      subject: 'We have your Mondapac seller application again',
    });
    expect(t.sent[0]!.text).toContain('We have your application again');
  });

  it('sends the words an admin put in force for that state of the mail', async () => {
    const edited: EditedMailTexts = {
      of: (id, stateId) => {
        const own = mailTextsOf(id, stateId);
        if (id !== 'sellers.application-receipt' || own === null) return null;
        const parts = own.parts.map((part) =>
          part.id === 'opening' ? { ...part, text: `Our own words, ${String(stateId)}.` } : part,
        );
        return { ...own, parts };
      },
    };
    for (const [resubmission, words] of [
      [false, 'Our own words, first.'],
      [true, 'Our own words, again.'],
    ] as const) {
      const t = setUp({ resubmission, edited });
      await t.useCase.execute(system(), t.input);
      expect(t.sent[0]!.text).toContain(words);
    }
  });

  it.each([
    ['an identity change', { kind: 'identity-change' }, 'kind.not-onboarding'],
    ['a submission Mondapac made', { authorKind: 'admin' }, 'author.not-seller'],
    ['a withdrawn submission', { status: 'withdrawn' }, 'revision.not-pending'],
    ['a decided submission', { status: 'approved' }, 'revision.not-pending'],
    ['a missing revision', { status: null }, 'revision.not-pending'],
    ['an owner without a usable address', { address: null }, 'recipient.none'],
  ] as const)('sends nothing for %s', async (_name, options, reason) => {
    const t = setUp(options);

    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'application-receipt-mail.skipped', reason }),
    );
    expect(t.sent).toEqual([]);
  });

  it('fails the delivery when the mail could not be sent, so a retry sends it', async () => {
    const t = setUp();
    t.mail.failing = true;
    await expect(t.useCase.execute(system(), t.input)).rejects.toThrow('mail is down');

    t.mail.failing = false;
    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'application-receipt-mail.sent' }),
    );
    expect(t.sent).toHaveLength(1);
  });

  it('sends again on a repeated delivery (at least once) and reports it as already handled', async () => {
    const t = setUp();
    await t.useCase.execute(system(), t.input);

    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'application-receipt-mail.already-handled' }),
    );
    expect(t.sent).toHaveLength(2);
  });

  it('is for the system actor only', async () => {
    const t = setUp();
    expect((await t.useCase.execute(testCallContext(market, 'anonymous'), t.input)).ok).toBe(false);
    expect(t.sent).toEqual([]);
  });
});
