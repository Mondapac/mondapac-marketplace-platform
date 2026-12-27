import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  marketingRules,
  MemoryMarketingMailSlots,
  NEVER_QUIET,
} from '../../../../test/support/marketing-mail-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { MailSendError, type MailMessage } from '../../../platform/mail/mail-transport';
import { NO_EDITED_TEXTS } from '../../../platform/mail/texts/mail-texts-in-force';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ContactEmailTarget, IdentityFacade } from '../../identity';
import type { LanguagesFacade } from '../../languages';
import type { EmailKind, LegalFacade } from '../../legal';
import type { OrderingFacade } from '../../ordering';
import type { ReviewsFacade, SellerOrderReviewState } from '../../reviews';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import { HmacUnsubscribeTokens } from '../infrastructure/hmac-unsubscribe-tokens';
import type { QuietHours } from '../domain/marketing-mail-limits';
import type { ReviewRequestSettings } from './ports/notifications-policy';
import type {
  ReviewRequest,
  ReviewRequestRepository,
  ReviewRequestStage,
} from './ports/review-request.repository';
import { RecordReviewRequest } from './use-cases/record-review-request.use-case';
import {
  SendReviewRequests,
  type ReviewRequestDependencies,
} from './use-cases/send-review-requests.use-case';

// The "How was your order?" email (reviews v2 phase 5) in memory on both Market fixtures: a
// delivered seller order is kept when ordering reports it; its buyer, with marketing consent,
// gets one mail about 2 days after delivery and a reminder about 7 days after, each once; nothing
// once the buyer reviewed or rated the order, when reviews are closed, without consent, in `off`
// mode, and in `test` mode only for test accounts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ALICE = id<'Account'>(0xa1);
const BOB = id<'Account'>(0xb2);
const ORDER = id<'Order'>(0x0d);
const sellerOrder = (n: number) => id<'SellerOrder'>(0x5000 + n);
const DELIVERED = Temporal.Instant.from('2026-11-20T08:00:00Z');
const hoursAfter = (hours: number) =>
  DELIVERED.add({ milliseconds: Math.round(hours * 3_600_000) });

class FakeLegal implements LegalFacade {
  readonly granted = new Set<string>();
  marketingEmailConsentOf(context: CallContext, accountId: Id<'Account'>, kind: EmailKind) {
    return Promise.resolve(
      ok({
        granted:
          kind === 'review-requests' && this.granted.has(`${context.market.marketId}|${accountId}`),
      }),
    );
  }
  marketingEmailAudience() {
    return Promise.resolve(ok({ accountIds: [], nextAfter: null }));
  }
  newMarketingEmailAgreements() {
    return Promise.resolve(err({ code: 'access.denied' } as const));
  }
  marketingPushConsentOf() {
    return Promise.resolve(ok({ granted: false }));
  }
  marketingPushAudience() {
    return Promise.resolve(ok({ accountIds: [], nextAfter: null }));
  }
  ownPushConsent() {
    return Promise.resolve(ok({ granted: false }));
  }
  setOwnPushConsent() {
    return Promise.resolve(ok({ granted: false }));
  }
  withdrawMarketingEmailByLink() {
    return Promise.resolve(ok({ withdrawn: false }));
  }
}

class MemoryRequests implements ReviewRequestRepository {
  readonly rows = new Map<
    string,
    ReviewRequest & { first: Temporal.Instant | null; second: Temporal.Instant | null }
  >();
  record(market: MarketContext, request: ReviewRequest) {
    const k = `${market.marketId}|${request.sellerOrderId}`;
    if (this.rows.has(k)) return Promise.resolve(false);
    this.rows.set(k, { ...request, first: null, second: null });
    return Promise.resolve(true);
  }
  due(market: MarketContext, query: Parameters<ReviewRequestRepository['due']>[1]) {
    const order = (a: ReviewRequest, b: ReviewRequest) =>
      Temporal.Instant.compare(a.deliveredAt, b.deliveredAt) ||
      (a.sellerOrderId < b.sellerOrderId ? -1 : a.sellerOrderId > b.sellerOrderId ? 1 : 0);
    const after = query.after;
    return Promise.resolve(
      [...this.rows]
        .filter(([k]) => k.startsWith(`${market.marketId}|`))
        .map(([, row]) => row)
        .filter(
          (row) =>
            (query.stage === 1 ? row.first : row.second) === null &&
            Temporal.Instant.compare(row.deliveredAt, query.deliveredFrom) >= 0 &&
            Temporal.Instant.compare(row.deliveredAt, query.deliveredTo) < 0 &&
            (query.accountIds === undefined || query.accountIds.includes(row.accountId)) &&
            (after === null || order(row, after) > 0),
        )
        .sort(order)
        .slice(0, query.limit)
        .map(({ sellerOrderId, accountId, deliveredAt }) => ({
          sellerOrderId,
          accountId,
          deliveredAt,
        })),
    );
  }
  take(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    stage: ReviewRequestStage,
    at: Temporal.Instant,
  ) {
    const row = this.rows.get(`${market.marketId}|${sellerOrderId}`);
    if (row === undefined) return Promise.resolve(false);
    if (stage === 1 ? row.first !== null : row.second !== null) return Promise.resolve(false);
    if (stage === 1) row.first = at;
    else row.second = at;
    return Promise.resolve(true);
  }
  purgeDeliveredBefore(_market: MarketContext, cutoff: Temporal.Instant, limit: number) {
    let count = 0;
    for (const [k, row] of this.rows) {
      if (count < limit && Temporal.Instant.compare(row.deliveredAt, cutoff) < 0) {
        this.rows.delete(k);
        count += 1;
      }
    }
    return Promise.resolve(count);
  }
}

describe.each([['AU'], ['ZZ']] as const)('review request mail in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const base = new ConfigNotificationsPolicy(markets);
  const reviewsPage = markets.get(market.marketId).notifications!.reviewRequests!.reviewsPage;

  let settings: ReviewRequestSettings | null;
  let legal: FakeLegal;
  let requests: MemoryRequests;
  let states: Map<string, SellerOrderReviewState>;
  let reviewsDown: boolean;
  let sent: MailMessage[];
  let failSend: boolean;
  let identified: boolean;
  let afterSend: () => void;
  let clock: FixedClock;
  let quiet: QuietHours | null;
  let send: SendReviewRequests;
  let record: RecordReviewRequest;
  let facts: Map<
    string,
    { accountId: Id<'Account'>; deliveredAt: Temporal.Instant } | 'unavailable'
  >;
  let asked: CallContext[];

  const runAt = async (hours: number) => {
    clock.set(hoursAfter(hours));
    return send.execute(system, {});
  };
  const delivered = (n: number, accountId: Id<'Account'> = ALICE, at = DELIVERED) => {
    facts.set(sellerOrder(n), { accountId, deliveredAt: at });
    return record.execute(system, { orderId: ORDER, sellerOrderId: sellerOrder(n) });
  };

  beforeEach(() => {
    settings = { mode: 'live', reviewsPage, testAccountIds: [] };
    legal = new FakeLegal();
    legal.granted.add(`${code}|${ALICE}`);
    legal.granted.add(`${code}|${BOB}`);
    requests = new MemoryRequests();
    states = new Map();
    reviewsDown = false;
    sent = [];
    failSend = false;
    identified = true;
    afterSend = () => undefined;
    clock = new FixedClock(DELIVERED);
    quiet = NEVER_QUIET;
    facts = new Map();
    asked = [];
    const policy = Object.assign(Object.create(base) as ConfigNotificationsPolicy, {
      reviewRequests: () => settings,
    });
    const reviews = {
      sellerOrderReviewState: (
        context: CallContext,
        request: { readonly sellerOrderId: Id<'SellerOrder'> },
      ) => {
        asked.push(context);
        if (reviewsDown) return Promise.resolve(err({ code: 'reviews.unavailable' } as const));
        return Promise.resolve(ok(states.get(request.sellerOrderId) ?? 'open'));
      },
    } as unknown as ReviewsFacade;
    const deps: ReviewRequestDependencies = {
      unitOfWork: new FakeUnitOfWork(),
      contacts: {
        latest: () =>
          Promise.resolve({ version: 1, email: 'help@market.example', changedAt: null! }),
        append: () => Promise.resolve(true),
      },
      legal,
      identity: {
        contactEmailOf: (_context: CallContext, target: ContactEmailTarget) =>
          Promise.resolve(
            ok(target.kind === 'customer' ? `${target.accountId}@customer.example` : null),
          ),
      } as unknown as IdentityFacade,
      languages: {
        translationCatalogue: () => Promise.resolve(null),
      } as unknown as LanguagesFacade,
      mailTexts: { inForce: () => Promise.resolve(NO_EDITED_TEXTS) },
      transport: {
        send: (message: MailMessage) => {
          if (failSend) return Promise.reject(new MailSendError('mail.transport-refused'));
          sent.push(message);
          afterSend();
          return Promise.resolve();
        },
      },
      policy,
      rules: marketingRules(() => quiet),
      tokens: new HmacUnsubscribeTokens(new Uint8Array(32).fill(3)),
      reviews,
      requests,
      clock,
      slots: new MemoryMarketingMailSlots(),
      sender: { isIdentified: () => Promise.resolve(identified) },
    };
    send = new SendReviewRequests(gate, deps);
    const ordering = {
      deliveredSellerOrderFacts: (
        _context: CallContext,
        request: { readonly orderId: string; readonly sellerOrderId: string },
      ) => {
        const known = facts.get(request.sellerOrderId);
        if (known === undefined) {
          return Promise.resolve(err({ code: 'ordering.order-not-found' } as const));
        }
        if (known === 'unavailable') {
          return Promise.resolve(err({ code: 'ordering.facts-unavailable' } as const));
        }
        return Promise.resolve(
          ok({
            orderId: request.orderId as Id<'Order'>,
            sellerOrderId: request.sellerOrderId as Id<'SellerOrder'>,
            sellerId: id<'Seller'>(0x5e1),
            customerAccountId: known.accountId,
            currency: 'AUD',
            goods: 1000n,
            refundedGoods: 0n,
            succeededRefundedGoods: 0n,
            paidGoods: 1100n,
            paidGoodsRefunds: [],
            exclusiveSeller: false,
            placedAt: known.deliveredAt.subtract({ hours: 24 }),
            deliveredAt: known.deliveredAt,
          }),
        );
      },
    } as unknown as OrderingFacade;
    record = new RecordReviewRequest(gate, {
      unitOfWork: new FakeUnitOfWork(),
      ordering,
      requests,
      policy,
      clock,
    });
  });

  it('keeps a delivered seller order once, with the buyer and the delivery instant', async () => {
    expect(await delivered(1)).toEqual(ok('recorded'));
    expect(await delivered(1)).toEqual(ok('already-recorded'));
    expect([...requests.rows.values()]).toEqual([
      {
        sellerOrderId: sellerOrder(1),
        accountId: ALICE,
        deliveredAt: DELIVERED,
        first: null,
        second: null,
      },
    ]);
  });

  it('keeps nothing while the mail is off or unset, or for a seller order without facts', async () => {
    settings = { mode: 'off', reviewsPage, testAccountIds: [ALICE] };
    expect(await delivered(1)).toEqual(ok('skipped'));
    settings = null;
    expect(await delivered(2)).toEqual(ok('skipped'));
    settings = { mode: 'live', reviewsPage, testAccountIds: [] };
    facts.set(sellerOrder(3), 'unavailable');
    expect(await record.execute(system, { orderId: ORDER, sellerOrderId: sellerOrder(3) })).toEqual(
      ok('skipped'),
    );
    expect(await record.execute(system, { orderId: ORDER, sellerOrderId: sellerOrder(4) })).toEqual(
      ok('skipped'),
    );
    expect(requests.rows.size).toBe(0);
  });

  it('keeps only the test accounts in test mode', async () => {
    settings = { mode: 'test', reviewsPage, testAccountIds: [BOB] };
    expect(await delivered(1, ALICE)).toEqual(ok('skipped'));
    expect(await delivered(2, BOB)).toEqual(ok('recorded'));
  });

  it('sends nothing before 2 days, the first mail at about 2 days, once', async () => {
    await delivered(1);
    expect((await runAt(47.9)).ok).toBe(true);
    expect(sent).toEqual([]);

    const first = await runAt(48.5);
    expect(first).toMatchObject({ ok: true, value: { mode: 'live', outcomes: { sent: 1 } } });
    expect(sent).toHaveLength(1);
    const [mail] = sent;
    expect(mail).toMatchObject({
      to: `${ALICE}@customer.example`,
      subject: 'How was your order?',
      family: 'marketing',
      marketingTopic: 'order',
    });
    // The link opens the reviews page on this seller order's form (phase 5b), nothing more.
    const link = new URL(reviewsPage);
    link.searchParams.set('order', sellerOrder(1));
    expect(mail!.text).toContain(link.toString());
    expect(mail!.text).toContain('Unsubscribe at any time:');
    expect(mail!.listUnsubscribe).toContain('token=');
    expect(mail!.text).not.toMatch(/\{\w+\}/);
    // The reviews were asked as the system actor, unchanged.
    expect(asked.every((context) => context === system)).toBe(true);

    await runAt(60);
    await runAt(119);
    expect(sent).toHaveLength(1);
  });

  it('sends the reminder at about 7 days, once, and nothing after 10 days', async () => {
    await delivered(1);
    await runAt(49);
    const second = await runAt(168.5);
    expect(second).toMatchObject({ ok: true, value: { outcomes: { sent: 1 } } });
    expect(sent.map((mail) => mail.subject)).toEqual([
      'How was your order?',
      'A quick review of your order?',
    ]);
    expect(sent[1]!.text).toContain('This is our last reminder about this order.');
    await runAt(200);
    expect(sent).toHaveLength(2);

    await delivered(2, BOB);
    await runAt(241);
    expect(sent).toHaveLength(2);
  });

  it('does not send a late first mail: a stage missed in its window is not sent', async () => {
    await delivered(1);
    await runAt(121);
    expect(sent).toEqual([]);
  });

  it('sends nothing once the buyer reviewed or rated the order, or when reviews are closed', async () => {
    await delivered(1);
    await delivered(2, BOB);
    states.set(sellerOrder(1), 'reviewed');
    states.set(sellerOrder(2), 'closed');
    const run = await runAt(49);
    expect(run).toMatchObject({
      ok: true,
      value: { outcomes: { sent: 0, reviewed: 1, closed: 1 } },
    });
    expect(sent).toEqual([]);
    // Taken all the same: the stage is not asked again.
    states.clear();
    await runAt(50);
    expect(sent).toEqual([]);
  });

  it('sends nothing without consent; an unsubscribe stops the reminder', async () => {
    await delivered(1);
    await delivered(2, BOB);
    legal.granted.delete(`${code}|${BOB}`);
    const run = await runAt(49);
    expect(run).toMatchObject({ ok: true, value: { outcomes: { sent: 1, 'no-consent': 1 } } });
    legal.granted.delete(`${code}|${ALICE}`);
    await runAt(169);
    expect(sent).toHaveLength(1);
  });

  it('sends nothing in off mode, and only to test accounts in test mode', async () => {
    await delivered(1, ALICE);
    await delivered(2, BOB);
    settings = { mode: 'off', reviewsPage, testAccountIds: [ALICE] };
    expect(await runAt(49)).toMatchObject({ ok: true, value: { mode: 'off' } });
    expect(sent).toEqual([]);
    settings = { mode: 'test', reviewsPage, testAccountIds: [] };
    await runAt(49);
    expect(sent).toEqual([]);
    settings = { mode: 'test', reviewsPage, testAccountIds: [BOB] };
    await runAt(49);
    expect(sent.map((mail) => mail.to)).toEqual([`${BOB}@customer.example`]);
  });

  it('takes no stage in quiet hours, so the mail goes when they end', async () => {
    await delivered(1);
    quiet = null;
    expect(await runAt(49)).toMatchObject({
      ok: true,
      value: { held: 'quiet-hours', outcomes: { sent: 0 } },
    });
    expect(asked).toEqual([]);
    quiet = NEVER_QUIET;
    expect(await runAt(62)).toMatchObject({
      ok: true,
      value: { held: null, outcomes: { sent: 1 } },
    });
  });

  it('stops where quiet hours begin or the sender goes missing during a run', async () => {
    for (const n of [1, 2, 3]) {
      legal.granted.add(`${code}|${id(0xc0 + n)}`);
      await delivered(n, id(0xc0 + n));
    }
    afterSend = () => {
      quiet = null;
    };
    expect(await runAt(49)).toMatchObject({
      ok: true,
      value: { held: 'quiet-hours', outcomes: { sent: 1 } },
    });
    quiet = NEVER_QUIET;
    afterSend = () => {
      identified = false;
    };
    expect(await runAt(50)).toMatchObject({
      ok: true,
      value: { held: 'sender-unconfigured', outcomes: { sent: 1 } },
    });
    identified = true;
    await runAt(51);
    expect(sent).toHaveLength(3);
  });

  it('ends the run at the first failure, and a failed send is not repeated', async () => {
    await delivered(1);
    reviewsDown = true;
    expect(await runAt(49)).toEqual(err({ code: 'notifications.review-requests-failed' }));
    // Reviews were down before the take: the stage is still due.
    reviewsDown = false;
    failSend = true;
    expect(await runAt(50)).toEqual(err({ code: 'notifications.review-requests-failed' }));
    failSend = false;
    await runAt(51);
    expect(sent).toEqual([]);
  });

  it('deletes requests 30 days after their delivery, in every mode', async () => {
    await delivered(1);
    settings = { mode: 'off', reviewsPage, testAccountIds: [] };
    expect(await runAt(24 * 30 - 1)).toMatchObject({ ok: true, value: { purged: 0 } });
    expect(await runAt(24 * 30 + 1)).toMatchObject({ ok: true, value: { purged: 1 } });
    expect(requests.rows.size).toBe(0);
  });

  it('runs for the system actor only', async () => {
    const customer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: ALICE,
        sessionId: id<'Session'>(0xa2),
        sellerId: null,
      }),
    );
    expect(await send.execute(customer, {})).toMatchObject({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(
      await record.execute(customer, { orderId: ORDER, sellerOrderId: sellerOrder(1) }),
    ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
  });
});
