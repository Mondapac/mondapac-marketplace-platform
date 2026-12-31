import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeAdminNames } from '../../../../test/support/commission-payouts-dispute-fakes';
import { ScriptedProbe } from '../../../../test/support/commission-payouts-list-fakes';
import {
  FakeConnectGateway,
  FakeDisputeReader,
  FakeIdentityFacade,
  FakeIntentReader,
  FakeOrderingFacade,
  FakeTransferGateway,
  MemoryAccountStore,
  MemoryReportStore,
  MemoryDisputeStore,
  MemoryFeeStore,
  MemoryInbox,
  MemoryStripeEventList,
  MemoryTransferPermitStore,
  MemoryTransferStore,
  RecordingPaymentsAudit,
  RecordingPaymentsOutbox,
  StaticPaymentsPolicy,
  TEST_WEBHOOK_SECRET,
  testKeyring,
} from '../../../../test/support/payments-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { RecordingSecurityEvents } from '../../../../test/support/recording-security-events';
import { ExceljsSheetWriter, type ExportFile } from '../../../platform/list-export';
import {
  PAYMENTS_STRIPE_EVENT_RERUN,
  PAYMENTS_STRIPE_EVENT_REVIEW,
} from '../contracts/permissions';
import {
  fixedSigningSecrets,
  StripeWebhookSignature,
} from '../infrastructure/stripe-webhook-signature';
import {
  exportStripeEvents,
  listStripeEvents,
  rerunStripeEvent,
  rerunSubject,
  reviewStripeEvent,
  viewStripeEvent,
  type AdminStripeEventDependencies,
} from './admin-stripe-event-flow';
import { applyStripeEvents } from './apply-flow';
import type { PaymentsDependencies } from './payments-dependencies';
import { MAX_ATTEMPTS, type EventOutcome, type KeptEventType } from './ports/stripe-event-inbox';
import type { PaymentIntentSnapshot } from './ports/stripe-intent-reader';

// The admin page Stripe events (accounting 1.5) on both Market fixtures, over the same rows the
// worker applies: the list, one event, running a failed one again and what the worker then does.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const NOW = Temporal.Instant.from('2026-12-20T00:30:00Z');
const ADMIN = id<'Account'>(0xad);
const ORDER = id<'Order'>(0xa1);
const HELD = 'payment_intent.amount_capturable_updated';

const must = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
};

describe.each([
  ['AU', 'aud', 'ZZ'],
  ['ZZ', 'jpy', 'AU'],
] as const)('the page Stripe events in market %s', (code, currency, otherCode) => {
  const market = testMarketContext(code, 'default');
  const actorOf = (population: 'admin' | 'seller', at = market): CallContext =>
    testCallContext(
      at,
      testAuthenticatedActor(at, {
        population,
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      `pay-${population}-stripe-events`,
    );
  const admin = actorOf('admin');
  const system = testCallContext(market, 'system', 'pay-system-stripe-events');

  let clock: FixedClock;
  let unit: FakeUnitOfWork;
  let inbox: MemoryInbox;
  let events: MemoryStripeEventList;
  let reader: FakeIntentReader;
  let ordering: FakeOrderingFacade;
  let securityEvents: RecordingSecurityEvents;
  let admins: FakeAdminNames;
  let mayRerun: ScriptedProbe;
  let mayReview: ScriptedProbe;
  let entries: AuditEntry[];
  let spent: { readonly key: string; readonly subject: string | undefined }[];
  let proof: { ok: true } | { ok: false; code: string };
  let deps: AdminStripeEventDependencies;
  let worker: PaymentsDependencies;

  const intent = (over: Partial<PaymentIntentSnapshot> = {}): PaymentIntentSnapshot => ({
    id: 'pi_1',
    livemode: false,
    status: 'requires_capture',
    currency,
    amountCapturable: 3000n,
    amountReceived: 0n,
    metadataOrderId: ORDER,
    metadataMarketId: code,
    metadataPaymentFlow: 'card-intent',
    paymentMethodType: 'card',
    cardBrand: 'visa',
    cardFingerprint: 'fp_test',
    cardIsWallet: false,
    ...over,
  });
  const add = (
    eventId: string,
    over: {
      readonly type?: KeptEventType;
      readonly objectId?: string;
      readonly hoursAgo?: number;
      readonly endedHoursAgo?: number;
      readonly outcome?: EventOutcome | null;
      readonly attempts?: number;
      readonly attemptsBase?: number;
      readonly in?: string;
    } = {},
  ) => {
    const { hoursAgo = 2, outcome = 'failed', attempts = MAX_ATTEMPTS } = over;
    const receivedAt = NOW.subtract({ hours: hoursAgo });
    inbox.rows.set(`${over.in ?? code}/${eventId}`, {
      eventId,
      market: over.in ?? code,
      type: over.type ?? HELD,
      objectId: over.objectId ?? 'pi_1',
      receivedAt,
      attempts,
      attemptsBase: over.attemptsBase ?? 0,
      nextAttemptAt: receivedAt,
      processedAt:
        outcome === null
          ? null
          : over.endedHoursAgo === undefined
            ? NOW.subtract({ minutes: 5 })
            : NOW.subtract({ hours: over.endedHoursAgo }),
      outcome,
    });
  };
  const at = (eventId: string) => inbox.get(code, eventId)!;

  beforeEach(() => {
    clock = new FixedClock(NOW);
    unit = new FakeUnitOfWork();
    inbox = new MemoryInbox();
    events = new MemoryStripeEventList(inbox);
    reader = new FakeIntentReader();
    reader.intentAnswer = ok(intent());
    ordering = new FakeOrderingFacade();
    securityEvents = new RecordingSecurityEvents();
    admins = new FakeAdminNames();
    admins.names.set(ADMIN, 'Dana Ali');
    admins.onRead = () => expect(unit.open).toBe(0);
    mayRerun = new ScriptedProbe(true);
    mayReview = new ScriptedProbe(true);
    entries = [];
    spent = [];
    proof = { ok: true };
    deps = {
      unitOfWork: unit,
      liveMode: false,
      events,
      reader: {
        readPaymentIntent: (intentId) => {
          // Stripe is never asked while a transaction is open.
          expect(unit.open).toBe(0);
          return reader.readPaymentIntent(intentId);
        },
      },
      adminNames: admins,
      stepUp: {
        consume: (_context, key, subject) => {
          expect(unit.open).toBe(1);
          spent.push({ key, subject });
          return Promise.resolve(
            proof.ok
              ? ok({ sessionId: id<'Session'>(0x61), verifiedAt: NOW })
              : err({ code: proof.code, actionKey: key } as never),
          );
        },
      },
      audit: {
        record: (_context, entry) => {
          expect(unit.open).toBe(1);
          entries.push(entry);
          return Promise.resolve();
        },
      },
      probes: {
        [PAYMENTS_STRIPE_EVENT_RERUN.key]: mayRerun,
        [PAYMENTS_STRIPE_EVENT_REVIEW.key]: mayReview,
      },
      sheetWriter: new ExceljsSheetWriter(),
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    worker = {
      unitOfWork: unit,
      liveMode: false,
      inbox,
      signature: new StripeWebhookSignature(
        fixedSigningSecrets({ [code]: TEST_WEBHOOK_SECRET }),
        clock,
      ),
      reader,
      disputeReader: new FakeDisputeReader(),
      disputes: new MemoryDisputeStore(),
      fees: new MemoryFeeStore(),
      outbox: new RecordingPaymentsOutbox(),
      ordering,
      accounts: new MemoryAccountStore(),
      reports: new MemoryReportStore(),
      connect: new FakeConnectGateway(),
      transfers: new MemoryTransferStore(),
      permits: new MemoryTransferPermitStore(),
      transferGateway: new FakeTransferGateway(),
      keyring: testKeyring(),
      policy: new StaticPaymentsPolicy(),
      identity: new FakeIdentityFacade(),
      audit: new RecordingPaymentsAudit(),
      securityEvents,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  describe('the list', () => {
    beforeEach(() => {
      add('evt_recent');
      add('evt_old', { hoursAgo: 24 * 8, endedHoursAgo: 24 * 8 - 4 });
      add('evt_stuck', { outcome: null, attempts: 5, hoursAgo: 3 });
      add('evt_fresh', { outcome: null, attempts: 1, hoursAgo: 0 });
      add('evt_refused', {
        outcome: 'rejected',
        attempts: 1,
        type: 'charge.dispute.created',
        objectId: 'dp_1',
      });
      add('evt_again', { outcome: 'confirmed', attempts: 14, attemptsBase: 13, hoursAgo: 4 });
      add('evt_done', { outcome: 'confirmed', attempts: 1 });
      add('evt_elsewhere', { in: otherCode });
    });

    it('opens on what needs a person: failed in the last week, or waiting for over an hour', async () => {
      const page = must(await listStripeEvents(deps, admin, {}));
      expect(page.events.map((row) => row.eventId)).toEqual(['evt_recent', 'evt_stuck']);
      expect(page).toMatchObject({
        counts: { attention: 2, failed: 2, waiting: 2, refused: 1, rerun: 1 },
        total: 2,
        page: 1,
        pageSize: 25,
        nextCursor: null,
      });
      expect(page.events[0]).toMatchObject({
        kind: 'card-payment',
        state: 'failed',
        tries: MAX_ATTEMPTS,
        nextTryAt: null,
        runAgain: false,
        actions: ['open', 'rerun'],
      });
      expect(page.events[1]).toMatchObject({
        state: 'waiting',
        outcome: null,
        finishedAt: null,
        actions: ['open'],
      });
      expect(page.events[1]!.nextTryAt).not.toBeNull();
    });

    it('filters by view, kind, id and day, and counts the tries of the last round only', async () => {
      const idsOf = async (input: object) =>
        must(await listStripeEvents(deps, admin, input)).events.map((row) => row.eventId);
      expect(await idsOf({ view: 'failed', direction: 'asc' })).toEqual(['evt_old', 'evt_recent']);
      expect(await idsOf({ view: 'refused', kind: 'dispute' })).toEqual(['evt_refused']);
      expect(await idsOf({ view: 'refused', kind: 'transfer' })).toEqual([]);
      expect(await idsOf({ view: 'failed', q: 'evt_old' })).toEqual(['evt_old']);
      expect(await idsOf({ view: 'refused', q: 'dp_1' })).toEqual(['evt_refused']);
      expect(await idsOf({ view: 'failed', to: NOW.subtract({ hours: 24 }).toString() })).toEqual([
        'evt_old',
      ]);
      const [again] = must(await listStripeEvents(deps, admin, { view: 'rerun' })).events;
      expect(again).toMatchObject({
        eventId: 'evt_again',
        state: 'done',
        tries: 1,
        runAgain: true,
        actions: ['open'],
      });
    });

    it('pages with a cursor, newest first', async () => {
      const first = must(await listStripeEvents(deps, admin, { view: 'failed', limit: 1 }));
      expect(first).toMatchObject({ total: null, page: null, pageSize: 1 });
      const second = must(
        await listStripeEvents(deps, admin, {
          view: 'failed',
          limit: 1,
          cursor: first.nextCursor!,
        }),
      );
      expect([...first.events, ...second.events].map((row) => row.eventId)).toEqual([
        'evt_recent',
        'evt_old',
      ]);
      expect(second.nextCursor).toBeNull();
    });

    it.each([
      [{ view: 'all' }, 'view'],
      [{ kind: 'refund' }, 'kind'],
      [{ q: "evt_1' OR 1=1" }, 'q'],
      [{ q: ['evt_1'] }, 'q'],
      [{ from: 'yesterday' }, 'from'],
      [{ from: NOW.toString(), to: NOW.toString() }, 'to'],
      [{ sort: 'type' }, 'sort'],
      [{ page: 0 }, 'page'],
      [{ pageSize: 101 }, 'pageSize'],
      [{ cursor: '1.pi_1' }, 'cursor'],
      [{ limit: 10, sort: 'received' }, 'sort'],
    ])('refuses %j', async (input, path) => {
      const answer = await listStripeEvents(deps, admin, input);
      expect(answer).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path }] },
      });
    });

    it('shows an old event that was run again and failed again', async () => {
      add('evt_old_again', {
        hoursAgo: 24 * 30,
        endedHoursAgo: 1,
        attempts: 25,
        attemptsBase: 13,
      });
      const page = must(await listStripeEvents(deps, admin, {}));
      expect(page.events.map((row) => row.eventId)).toContain('evt_old_again');
    });

    it('names Run again only for an admin who holds its key', async () => {
      mayRerun.held = false;
      const page = must(await listStripeEvents(deps, admin, {}));
      expect(page.events.map((row) => row.actions)).toEqual([['open'], ['open']]);
    });

    it('exports what the query matches, or the ticked rows, and never part of them', async () => {
      const text = async (file: ExportFile) => {
        let out = '';
        for await (const chunk of file.chunks) out += Buffer.from(chunk as Uint8Array).toString();
        return out;
      };
      const all = must(
        await exportStripeEvents(deps, admin, { view: 'failed', columns: 'type,object' }),
      );
      expect(all.filename).toBe('stripe-events-2026-12-20.csv');
      const lines = (await text(all)).trim().split('\r\n');
      expect(lines[0]).toContain(
        'Event ID,About,State,Result,Tries,Received (UTC),Already run again,Reviewed (UTC),Type at Stripe,Stripe ID',
      );
      expect(lines[1]).toBe(
        `evt_recent,Card payment,Failed,We gave up after the last try,12,${at('evt_recent').receivedAt.toString()},no,,${HELD},pi_1`,
      );
      expect(lines).toHaveLength(3);
      const ticked = must(await exportStripeEvents(deps, admin, { ids: 'evt_done,evt_old' }));
      expect(
        (await text(ticked))
          .trim()
          .split('\r\n')
          .slice(1)
          .map((line) => line.split(',')[0]),
      ).toEqual(['evt_done', 'evt_old']);
      // One of another Market is not there; an id or key that is no such thing is refused.
      expect(await exportStripeEvents(deps, admin, { ids: 'evt_old,evt_elsewhere' })).toEqual(
        err({ code: 'payments.stripe-event.not-found' }),
      );
      for (const input of [{ ids: 'pi_1' }, { columns: 'outcome' }, { other: 1 }, { view: 'x' }]) {
        expect(await exportStripeEvents(deps, admin, input)).toMatchObject({
          ok: false,
          error: { code: 'validation.failed' },
        });
      }
    });
  });

  describe('running one again', () => {
    const rerun = (eventId: unknown = 'evt_1', context = admin) =>
      rerunStripeEvent(deps, context, { eventId });

    it('puts a failed event back behind a code given for this round, and writes who did it', async () => {
      add('evt_1');
      expect(await rerun()).toEqual(ok({ eventId: 'evt_1', requestedAt: NOW }));
      expect(at('evt_1')).toMatchObject({
        attempts: MAX_ATTEMPTS + 1,
        attemptsBase: MAX_ATTEMPTS + 1,
        nextAttemptAt: NOW,
        processedAt: null,
        outcome: null,
      });
      expect(spent).toEqual([
        { key: 'payments.stripe-event.rerun', subject: rerunSubject('evt_1', MAX_ATTEMPTS) },
      ]);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        action: 'payments.stripe-event.rerun',
        targetId: events.reruns[0]!.id,
        after: { kind: 'card-payment', attemptsBefore: MAX_ATTEMPTS },
      });
      // Nothing of the order or of the money is touched here.
      expect(ordering.confirms).toEqual([]);
      const shown = must(await viewStripeEvent(deps, admin, { eventId: 'evt_1' }));
      expect(shown).toMatchObject({
        state: 'waiting',
        tries: 0,
        runAgain: true,
        actions: ['open'],
        reruns: [{ requestedAt: NOW, requestedBy: ADMIN, requestedByName: 'Dana Ali' }],
      });
    });

    it('runs it once when it is sent twice', async () => {
      add('evt_1');
      must(await rerun());
      expect(await rerun()).toEqual(err({ code: 'payments.stripe-event.not-failed' }));
      expect(events.reruns).toHaveLength(1);
      expect(entries).toHaveLength(1);
    });

    it('changes nothing when somebody was faster between the check and the write', async () => {
      add('evt_1');
      events.beforePutBack = () => {
        inbox.rows.set(`${code}/evt_1`, { ...at('evt_1'), attempts: 13, outcome: null });
      };
      expect(await rerun()).toEqual(err({ code: 'payments.stripe-event.not-failed' }));
      expect(events.reruns).toEqual([]);
      expect(entries).toEqual([]);
    });

    it('asks Stripe first for a card payment, and changes nothing when it does not answer', async () => {
      add('evt_1');
      reader.intentAnswer = err({ code: 'payment.provider-unavailable' });
      expect(await rerun()).toEqual(err({ code: 'payments.stripe-unavailable' }));
      reader.intentAnswer = err({ code: 'payment.provider-rejected' });
      expect(await rerun()).toEqual(err({ code: 'payments.stripe-event.not-ours' }));
      for (const foreign of [
        intent({ livemode: true }),
        intent({ metadataMarketId: otherCode }),
        intent({ metadataOrderId: null }),
        intent({ metadataPaymentFlow: null }),
        intent({ id: 'pi_2' }),
      ]) {
        reader.intentAnswer = ok(foreign);
        expect(await rerun()).toEqual(err({ code: 'payments.stripe-event.not-ours' }));
      }
      expect(at('evt_1')).toMatchObject({ outcome: 'failed', attempts: MAX_ATTEMPTS });
      expect(spent).toEqual([]);
    });

    it('does not ask about a payment for an event of another kind', async () => {
      add('evt_1', { type: 'transfer.reversed', objectId: 'tr_1' });
      must(await rerun());
      expect(reader.intentReads).toEqual([]);
      expect(entries[0]).toMatchObject({ after: { kind: 'transfer' } });
    });

    it.each(['second-factor.required', 'second-factor.enrolment-required'])(
      'names what the code is for on %s, and changes nothing',
      async (refusal) => {
        add('evt_1');
        proof = { ok: false, code: refusal };
        expect(await rerun()).toEqual(
          err({
            code: refusal,
            actionKey: 'payments.stripe-event.rerun',
            subject: rerunSubject('evt_1', MAX_ATTEMPTS),
          }),
        );
        expect(at('evt_1').outcome).toBe('failed');
        expect(entries).toEqual([]);
      },
    );

    it('gives each event and each round a subject of its own, in the shape a code can hold', () => {
      const subjects = [
        rerunSubject('evt_1Ab', 12),
        rerunSubject('evt_1aB', 12),
        rerunSubject('evt_1Ab', 25),
      ];
      expect(new Set(subjects).size).toBe(3);
      for (const subject of subjects) expect(subject).toMatch(/^[0-9a-f]{64}$/);
    });

    it.each([null, 'rejected', 'confirmed', 'ignored'] as const)(
      'refuses an event that is %s: it was not given up',
      async (outcome) => {
        add('evt_1', { outcome });
        expect(await rerun()).toEqual(err({ code: 'payments.stripe-event.not-failed' }));
        expect(spent).toEqual([]);
      },
    );

    it('knows nothing of an event of another Market, or of a malformed id', async () => {
      add('evt_1', { in: otherCode });
      expect(await rerun()).toEqual(err({ code: 'payments.stripe-event.not-found' }));
      expect(await viewStripeEvent(deps, admin, { eventId: 'evt_1' })).toEqual(
        err({ code: 'payments.stripe-event.not-found' }),
      );
      for (const wrong of ['pi_1', 'evt_', "evt_1'", '', null, ['evt_1']]) {
        expect(await rerun(wrong)).toMatchObject({
          ok: false,
          error: { code: 'validation.failed' },
        });
      }
    });

    it('is for platform admins only', async () => {
      add('evt_1');
      const denied = err({ code: 'access.denied' });
      for (const context of [actorOf('seller'), system]) {
        expect(await rerun('evt_1', context)).toEqual(denied);
        expect(await listStripeEvents(deps, context, {})).toEqual(denied);
        expect(await viewStripeEvent(deps, context, { eventId: 'evt_1' })).toEqual(denied);
        expect(await exportStripeEvents(deps, context, {})).toEqual(denied);
      }
      expect(at('evt_1').outcome).toBe('failed');
    });
  });

  describe('a refused card payment', () => {
    const NOTE = 'Refunded in Stripe, the buyer was told';
    const review = (eventId: string, note: unknown = NOTE, caller = admin) =>
      reviewStripeEvent(deps, caller, { eventId, note });
    const waiting = async () => {
      const page = must(await listStripeEvents(deps, admin, {}));
      expect(page.counts.attention).toBe(page.total);
      return page.events.map((row) => row.eventId);
    };

    beforeEach(() => {
      add('evt_card', { outcome: 'rejected', hoursAgo: 24 * 40, endedHoursAgo: 24 * 40 });
      add('evt_old_page', { outcome: 'rejected', type: 'checkout.session.completed' as never });
      add('evt_dispute', { outcome: 'rejected', type: 'charge.dispute.created', objectId: 'dp_1' });
      add('evt_there', { outcome: 'rejected', in: otherCode });
    });

    it('needs attention until an admin has reviewed it, however old it is', async () => {
      expect(await waiting()).toEqual(['evt_old_page', 'evt_card']);
      const [, card] = must(await listStripeEvents(deps, admin, {})).events;
      expect(card).toMatchObject({
        state: 'refused',
        reviewedAt: null,
        actions: ['open', 'review'],
      });
      expect(must(await viewStripeEvent(deps, admin, { eventId: 'evt_card' })).review).toBeNull();

      expect(await review('evt_card', ` ${NOTE}\r\n `)).toEqual(
        ok({ eventId: 'evt_card', reviewedAt: NOW }),
      );
      expect(await waiting()).toEqual(['evt_old_page']);
      expect(must(await viewStripeEvent(deps, admin, { eventId: 'evt_card' }))).toMatchObject({
        state: 'refused',
        reviewedAt: NOW,
        review: { reviewedAt: NOW, reviewedBy: ADMIN, reviewedByName: 'Dana Ali', note: NOTE },
        actions: ['open'],
      });
      // Who and what kind is in the log; the note is not.
      expect(entries).toMatchObject([
        {
          action: 'payments.stripe-event.review',
          targetId: events.reviews[0]!.id,
          after: { kind: 'card-payment' },
        },
      ]);
      expect(JSON.stringify(entries)).not.toContain(NOTE);
      expect(reader.intentReads).toEqual([]);
      expect(at('evt_card').outcome).toBe('rejected');
    });

    it('is reviewed once: the first note stands', async () => {
      must(await review('evt_card'));
      const again = err({ code: 'payments.stripe-event.already-reviewed' });
      expect(await review('evt_card', 'Another')).toEqual(again);
      events.beforeReview = () => {
        events.reviews.push({ ...events.reviews[0]!, eventId: 'evt_old_page' });
      };
      expect(await review('evt_old_page')).toEqual(again);
      expect(entries).toHaveLength(1);
      expect(events.reviews[0]!.note).toBe(NOTE);
    });

    it('is the only kind of event that is reviewed', async () => {
      add('evt_failed');
      add('evt_waits', { outcome: null });
      for (const eventId of ['evt_dispute', 'evt_failed', 'evt_waits']) {
        expect(await review(eventId)).toEqual(
          err({ code: 'payments.stripe-event.not-reviewable' }),
        );
      }
      expect(await review('evt_there')).toEqual(err({ code: 'payments.stripe-event.not-found' }));
      expect(await review('pi_1')).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(events.reviews).toEqual([]);
    });

    it.each([
      [undefined, 'required'],
      [' \n ', 'required'],
      [7, 'type'],
      ['x'.repeat(501), 'too-long'],
      ['pay \u202e me', 'format'],
      ['a\u0000b', 'format'],
      ['Card 4242 4242-4242 4242, refunded', 'card-number'],
      ['4242424242424242', 'card-number'],
      ['4242 4242 4242 4242 12/29', 'card-number'],
      ['4242424242424242 123', 'card-number'],
      ['Order 7 4242424242424242', 'card-number'],
      ['4242.4242.4242.4242', 'card-number'],
      ['4242  4242\n4242 \u2013 4242', 'card-number'],
      ['\u06f4\u06f2\u06f4\u06f2'.repeat(4), 'card-number'],
    ])('refuses the note %j', async (note, code) => {
      expect(await reviewStripeEvent(deps, admin, { eventId: 'evt_card', note })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'note', code }] }),
      );
    });

    it('takes long numbers that are no card number', async () => {
      expect((await review('evt_card', 'Order 4242 4242 4242 4243, called 0412 345 678')).ok).toBe(
        true,
      );
    });

    it('takes a note in Persian, and one of 500 characters', async () => {
      must(await review('evt_card', 'مبلغ برگشت داده شد و به خریدار گفته\u200cایم'));
      must(await review('evt_old_page', '😀'.repeat(500)));
    });

    it('is for platform admins only, and named only to one who holds the key', async () => {
      for (const caller of [actorOf('seller'), system]) {
        expect(await review('evt_card', NOTE, caller)).toEqual(err({ code: 'access.denied' }));
      }
      mayReview.held = false;
      const page = must(await listStripeEvents(deps, admin, {}));
      expect(page.events.map((row) => row.actions)).toEqual([['open'], ['open']]);
    });
  });

  describe('what the worker does then', () => {
    const run = async () => must(await applyStripeEvents(worker, system));
    /** The tries of a round until the event is given up. */
    const giveUp = async () => {
      for (let n = 0; n < MAX_ATTEMPTS; n += 1) {
        clock.set(at('evt_1').nextAttemptAt);
        await run();
      }
    };

    it('applies it like a new event', async () => {
      add('evt_1');
      must(await rerunStripeEvent(deps, admin, { eventId: 'evt_1' }));
      expect(await run()).toMatchObject({ applied: 1, problems: [] });
      expect(at('evt_1').outcome).toBe('confirmed');
      expect(ordering.confirms).toHaveLength(1);
      expect(securityEvents.events).toEqual([]);
    });

    it('gives it a full round of tries, tells the admins, and can be run again once more', async () => {
      add('evt_1');
      must(await rerunStripeEvent(deps, admin, { eventId: 'evt_1' }));
      ordering.confirmAnswer = err({ code: 'ordering.try-again' });
      const first = at('evt_1').attempts;
      await giveUp();
      expect(at('evt_1')).toMatchObject({ outcome: 'failed', attempts: first + MAX_ATTEMPTS });
      // The first wait of the round is the first one again, not the longest.
      expect(securityEvents.events).toMatchObject([
        {
          type: 'payments.stripe-event.not-applied',
          payload: { kind: 'card-payment', outcome: 'failed' },
        },
      ]);
      const [row] = must(await listStripeEvents(deps, admin, { view: 'failed' })).events;
      expect(row).toMatchObject({ tries: MAX_ATTEMPTS, actions: ['open', 'rerun'] });

      must(await rerunStripeEvent(deps, admin, { eventId: 'evt_1' }));
      // Another round, another code.
      expect(new Set(spent.map(({ subject }) => subject)).size).toBe(2);
      ordering.confirmAnswer = ok('confirmed');
      await run();
      expect(at('evt_1').outcome).toBe('confirmed');
      expect(must(await viewStripeEvent(deps, admin, { eventId: 'evt_1' })).reruns).toHaveLength(2);
    });

    it('waits a minute after the first try of the new round', async () => {
      add('evt_1');
      must(await rerunStripeEvent(deps, admin, { eventId: 'evt_1' }));
      ordering.confirmAnswer = err({ code: 'ordering.try-again' });
      await run();
      expect(at('evt_1').nextAttemptAt).toEqual(NOW.add({ seconds: 60 }));
    });

    it('takes no outcome from a run of the round before', async () => {
      add('evt_1');
      must(await rerunStripeEvent(deps, admin, { eventId: 'evt_1' }));
      for (const attempts of [MAX_ATTEMPTS - 1, MAX_ATTEMPTS]) {
        expect(await inbox.finish(market, 'evt_1', 'confirmed', NOW, attempts)).toBe(false);
      }
      expect(at('evt_1').outcome).toBeNull();
    });

    it('can be run again after a worker of an older release gave it up at once', async () => {
      add('evt_1');
      must(await rerunStripeEvent(deps, admin, { eventId: 'evt_1' }));
      // That worker knows no rounds: it sees more attempts than its limit and writes `failed`.
      expect(await inbox.finish(market, 'evt_1', 'failed', NOW, at('evt_1').attempts)).toBe(true);
      must(await rerunStripeEvent(deps, admin, { eventId: 'evt_1' }));
      expect(at('evt_1').attempts).toBe(MAX_ATTEMPTS + 2);
      await run();
      expect(at('evt_1').outcome).toBe('confirmed');
    });

    it('tells the admins of a refused card payment, not of another refused event', async () => {
      add('evt_1', { outcome: null, attempts: 0 });
      reader.intentAnswer = err({ code: 'payment.provider-rejected' });
      await run();
      expect(at('evt_1').outcome).toBe('rejected');
      expect(securityEvents.events).toMatchObject([
        { payload: { kind: 'card-payment', outcome: 'rejected' } },
      ]);
    });
  });
});
