import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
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
import type {
  ActivityChangeRequestRecord,
  ActivityChangeRequestStatus,
} from '../../domain/seller-activity-change-request';
import type { SellerActivityChangeRequestRepository } from '../ports/seller-activity-change-request.repository';
import type { SellerBusinessActivityRepository } from '../ports/seller-business-activity.repository';
import { SendActivityRequestResultMail } from './send-activity-request-result-mail.use-case';

// The seller's mail when an admin decides their business activity change request (business
// activities v2 phase 3), on both Market fixtures: approved and turned down with the activities
// the store has now and the reason; nothing for a withdrawn, open or missing request or without an
// address; once per delivery; the system actor only; names unavailable is retried.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const START = Temporal.Instant.from('2026-12-19T01:00:00Z');

function setUp(options: {
  status: ActivityChangeRequestStatus | null;
  address?: string | null;
  handled?: boolean;
  labelsFail?: boolean;
}) {
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const sellerId = ids.next<'Seller'>();
  const requestId = ids.next<'SellerActivityChangeRequest'>();
  const grocery = ids.next<'BusinessActivity'>();
  const butcher = ids.next<'BusinessActivity'>();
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
  const record =
    options.status === null
      ? null
      : ({
          id: requestId,
          sellerId,
          status: options.status,
          version: 2,
          before: { mainActivityId: butcher, extraActivityIds: [] },
          requested: { mainActivityId: grocery, extraActivityIds: [butcher] },
          note: '',
          decisionReason: options.status === 'turned-down' ? 'Licence first, please.' : null,
        } as unknown as ActivityChangeRequestRecord);
  const activityChangeRequests = {
    findById: () => Promise.resolve(record),
  } as unknown as SellerActivityChangeRequestRepository;
  const now =
    options.status === 'approved'
      ? { mainActivityId: grocery, extraActivityIds: [butcher] }
      : { mainActivityId: butcher, extraActivityIds: [] };
  const businessActivities = {
    find: () => Promise.resolve(new Map([[sellerId, now]])),
  } as unknown as SellerBusinessActivityRepository;
  const names = new Map<Id<'BusinessActivity'>, string>([
    [grocery, 'Grocery'],
    [butcher, 'Butcher'],
  ]);
  const authorisation: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
  const useCase = new SendActivityRequestResultMail(createUseCaseGate(markets, authorisation), {
    unitOfWork,
    activityChangeRequests,
    businessActivities,
    activityLabels: {
      labelsOf: (_context, wanted) =>
        Promise.resolve(
          options.labelsFail === true
            ? {
                ok: false as const,
                error: { code: 'business-activity-directory.unavailable' as const },
              }
            : ok(
                new Map(
                  wanted.map((id) => [id, { code: 'x', name: names.get(id) ?? 'x', active: true }]),
                ),
              ),
        ),
    },
    contacts: {
      emailOf: () =>
        Promise.resolve(options.address === undefined ? 'owner@example.test' : options.address),
    },
    mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
    transport,
    mailPolicy: {
      sender: () => ({ address: 'no-reply@example.test', name: 'Mondapac' }),
      signInPage: () => null,
      dateTime: () => '',
      day: () => '',
    },
  });
  return { useCase, sent, input: { delivery, requestId, sellerId } };
}

const delivery = { eventId: 'e1', attempt: 1 } as unknown as EventDelivery;

beforeAll(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});
afterAll(() => jest.restoreAllMocks());

describe.each([['AU'], ['ZZ']])('seller activity request result mail in %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const system = (): CallContext => testCallContext(market, 'system');

  it('tells the owner an approval with the activities the store has now', async () => {
    const t = setUp({ status: 'approved' });
    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'activity-request-mail.sent' }),
    );
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toMatchObject({
      to: 'owner@example.test',
      family: 'account',
      marketId: code,
      subject: 'Your business activity change was approved',
    });
    expect(t.sent[0]!.text).toContain('Main activity: Grocery');
    expect(t.sent[0]!.text).toContain('Other activities: Butcher');
  });

  it('tells a turn-down with the reason and what the store keeps', async () => {
    const t = setUp({ status: 'turned-down' });
    await t.useCase.execute(system(), t.input);
    expect(t.sent[0]!.subject).toBe('Your business activity change was not approved');
    expect(t.sent[0]!.text).toContain('Main activity: Butcher');
    expect(t.sent[0]!.text).toContain('Other activities: none');
    expect(t.sent[0]!.text).toContain('Reason: Licence first, please.');
  });

  it.each([
    ['withdrawn', 'request.not-decided'],
    ['open', 'request.not-decided'],
    [null, 'request.gone'],
  ] as const)('sends nothing for a %s request', async (status, reason) => {
    const t = setUp({ status });
    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'activity-request-mail.skipped', reason }),
    );
    expect(t.sent).toHaveLength(0);
  });

  it('skips a seller with no usable address', async () => {
    const t = setUp({ status: 'approved', address: null });
    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'activity-request-mail.skipped', reason: 'recipient.none' }),
    );
  });

  it('throws, so the delivery is retried, when the names cannot be read', async () => {
    const t = setUp({ status: 'approved', labelsFail: true });
    await expect(t.useCase.execute(system(), t.input)).rejects.toThrow(/names are unavailable/);
    expect(t.sent).toHaveLength(0);
  });

  it('is marked already handled on a repeated delivery', async () => {
    const t = setUp({ status: 'approved', handled: false });
    expect(await t.useCase.execute(system(), t.input)).toEqual(
      ok({ code: 'activity-request-mail.already-handled' }),
    );
  });

  it('refuses a caller that is not the system actor', async () => {
    const t = setUp({ status: 'approved' });
    expect((await t.useCase.execute(testCallContext(market, 'anonymous'), t.input)).ok).toBe(false);
    expect(t.sent).toHaveLength(0);
  });
});
