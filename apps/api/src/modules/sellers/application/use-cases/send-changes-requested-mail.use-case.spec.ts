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
import { NO_EDITED_TEXTS } from '../../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { ConfigSellerMailPolicy } from '../../infrastructure/ai-access-notice-adapters';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { SellerFileRepository } from '../ports/seller-file.repository';
import { SendChangesRequestedMail } from './send-changes-requested-mail.use-case';

// The mail to the owner when a reviewer asks for changes (ADR-0071 decision 1.7), on both Market
// fixtures: that changes are needed, never which or why; nothing once the request is not what the
// seller has to do; retried when it could not be sent, and no address in a log line.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const START = Temporal.Instant.from('2026-12-25T01:00:00Z');
const OWNER = 'owner.canary@example.test';

function setUp(
  options: {
    open?: 'this' | 'another' | 'none' | 'no-file';
    pending?: boolean;
    address?: string | null;
  } = {},
) {
  const ids = new SequenceIdGenerator(new FixedClock(START));
  const sellerId = ids.next<'Seller'>();
  const revisionId = ids.next<'BusinessFileRevision'>();
  const another = ids.next<'BusinessFileRevision'>();
  const open = options.open ?? 'this';
  const pointer = open === 'this' ? revisionId : open === 'another' ? another : null;
  const sent: MailMessage[] = [];
  const mail = { failing: false };
  const useCase = new SendChangesRequestedMail(createUseCaseGate(markets, null), {
    unitOfWork: new TransactionalUnitOfWork([]),
    files: {
      findById: (_market: MarketContext, seller: string) =>
        Promise.resolve(
          open !== 'no-file' && seller === sellerId
            ? { state: { changesRevisionId: pointer } }
            : null,
        ),
    } as unknown as SellerFileRepository,
    revisions: {
      findPending: () => Promise.resolve(options.pending === true ? { id: another } : null),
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
  });
  const delivery: EventDelivery = {
    eventId: ids.next<'event'>(),
    subscriber: 'sellers.changes-requested-mail',
    attempt: 1,
  };
  return { useCase, sent, mail, input: { delivery, sellerId, revisionId } };
}

let logs: jest.SpyInstance[];
beforeEach(() => {
  logs = (['log', 'warn', 'error'] as const).map((level) =>
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
  );
});
afterEach(() => jest.restoreAllMocks());

describe.each(['AU', 'ZZ'])('the mail that asks for changes in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = (): CallContext => testCallContext(market, 'system');
  const signIn = markets.get(market.marketId).identity.links.targets.seller!['sign-in'];

  it('tells the owner that changes are needed, with the way to them', async () => {
    const t = setUp();

    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'changes-requested-mail.sent' }),
    );

    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toMatchObject({
      to: OWNER,
      mail: 'sellers.changes-requested',
      family: 'account',
      marketId: code,
      subject: 'Your Mondapac seller application needs changes',
    });
    expect(t.sent[0]!.text).toContain(
      `See what to change (you will be asked to sign in):\n${signIn}\n`,
    );
    expect(JSON.stringify(logs.flatMap((spy) => spy.mock.calls as unknown[]))).not.toContain(OWNER);
  });

  it.each([
    ['a request that a decision ended', { open: 'none' }, 'request.not-open'],
    ['a request that a newer one replaced', { open: 'another' }, 'request.not-open'],
    ['a seller who already submitted again', { pending: true }, 'request.not-open'],
    ['a missing file', { open: 'no-file' }, 'request.not-open'],
    ['an owner without a usable address', { address: null }, 'recipient.none'],
  ] as const)('sends nothing for %s', async (_name, options, reason) => {
    const t = setUp(options);

    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'changes-requested-mail.skipped', reason }),
    );
    expect(t.sent).toEqual([]);
  });

  it('fails the delivery when the mail could not be sent, so a retry sends it', async () => {
    const t = setUp();
    t.mail.failing = true;
    await expect(t.useCase.execute(system(), t.input)).rejects.toThrow('mail is down');

    t.mail.failing = false;
    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'changes-requested-mail.sent' }),
    );
    expect(t.sent).toHaveLength(1);
  });

  it('is for the system actor only', async () => {
    const t = setUp();
    expect((await t.useCase.execute(testCallContext(market, 'anonymous'), t.input)).ok).toBe(false);
    expect(t.sent).toEqual([]);
  });
});
