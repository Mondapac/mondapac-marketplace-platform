import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Money, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { isPlatformAdminActor, type AuthorisationCheck } from '../../../platform/authz';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { IdentityFacade } from '../../identity';
import { DisputeNoteAdded, DisputeOwnerChanged, DisputeSellerReminded } from '../domain/audit';
import type { DisputeCase } from '../domain/dispute';
import {
  awaitsSeller,
  DISPUTE_TOTAL_PERIODS,
  disputeTotals,
  nextReminderAt,
  parseDisputeText,
  periodStart,
  type DisputeNoteKind,
  type DisputeOwner,
  type DisputeTotalPeriod,
} from '../domain/dispute-case-work';
import { SellerOrderDisputeReminded } from '../domain/events';
import type { AdminNames } from './ports/admin-names';
import type { CommissionPolicy } from './ports/commission-policy';
import type {
  DisputeCaseSources,
  DisputedOrderFacts,
  DisputedOrderPart,
} from './ports/dispute-case-sources';
import type {
  DisputeCaseWorkRepository,
  StoredDisputeNote,
} from './ports/dispute-case-work.repository';
import type { DisputeTextCipher } from './ports/dispute-text-cipher';
import type { DisputeRepository, SellerOrderRef } from './ports/dispute.repository';
import type { PayoutHoldRepository } from './ports/payout-hold.repository';

// The work on a dispute case (accounting PR 3.1): its owner, the admins' notes, what a seller
// answered, the reminders to sellers, the evidence checklist and the totals above the list. The
// evidence pack itself is in dispute-evidence-flow.ts.
//
// The facts about the order come from ordering, shipping and notifications, each asked under the
// admin's own context outside a unit of work. A source that refuses or fails makes its part "not
// loaded"; it never fails the page and never reads as "there is none".

const logger = new Logger('DisputeCase');

export interface DisputeCaseDependencies extends DisputeCaseSources {
  readonly unitOfWork: UnitOfWork;
  readonly disputes: Pick<DisputeRepository, 'find' | 'lockCase' | 'sellerOrdersOfOrder'>;
  readonly holds: Pick<PayoutHoldRepository, 'listBySource'>;
  readonly work: DisputeCaseWorkRepository;
  readonly cipher: DisputeTextCipher;
  readonly identity: Pick<IdentityFacade, 'disputeCaseAdmins'>;
  readonly adminNames: AdminNames;
  readonly authorisation: AuthorisationCheck;
  readonly policy: Pick<CommissionPolicy, 'settings'>;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export type DisputeCaseFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** Unknown, or another Market's, dispute: byte-identical. */
  | { readonly code: 'commission-payouts.dispute-not-found' }
  | { readonly code: 'commission-payouts.seller-order-not-found' }
  | { readonly code: 'commission-payouts.version-conflict' }
  /** The chosen admin may not look after a dispute (any more). */
  | { readonly code: 'commission-payouts.dispute.owner-not-allowed' }
  /** A closed case takes no seller's answer: the bank has decided. */
  | { readonly code: 'commission-payouts.dispute.closed' }
  | { readonly code: 'commission-payouts.dispute.reminder-not-needed' }
  | { readonly code: 'commission-payouts.dispute.reminded-recently' }
  /** The buyer's account was erased: nothing can be written about them any more. */
  | { readonly code: 'commission-payouts.customer-erased' }
  | { readonly code: 'commission-payouts.unavailable' };

/** The newest notes a page shows. */
export const DISPUTE_NOTES_SHOWN = 100;

const invalid = (path: string, code: string): Result<never, DisputeCaseFailure> =>
  err({ code: 'validation.failed', fields: [{ path, code }] });

export const idOf = <K extends string>(value: unknown): Id<K> | null => {
  const parsed = typeof value === 'string' ? parseId<K>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

/** The admin acting as themselves; an acting-as (Login as Seller) session is nobody here. */
export const adminOf = (context: CallContext): Id<'Account'> | null =>
  context.actor.kind === 'authenticated' && isPlatformAdminActor(context.actor)
    ? context.actor.accountId
    : null;

/** A source's answer, or null when it refused or failed: its part is then "not loaded". */
export async function sourceOf<T>(
  context: CallContext,
  source: 'ordering' | 'shipping' | 'notifications' | 'identity',
  read: () => Promise<Result<T, { readonly code: string }>>,
): Promise<{ readonly value: T } | null> {
  try {
    const answer = await read();
    return answer.ok ? { value: answer.value } : null;
  } catch (error) {
    sourceFailed(context, source, error);
    return null;
  }
}

/** The kind of the fault only: an error text could hold what the source holds. */
function sourceFailed(context: CallContext, source: string, error: unknown): void {
  logger.error({
    msg: 'commission-payouts.dispute-case.source-failed',
    source,
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/** Who bought the order, whose key seals what is written. Without `ordering.order.view`: refused. */
async function buyerOf(
  deps: DisputeCaseDependencies,
  context: CallContext,
  orderId: Id<'Order'>,
): Promise<Result<Id<'Account'>, DisputeCaseFailure>> {
  try {
    const facts = await deps.ordering.orderFacts(context, orderId);
    if (facts.ok) return ok(facts.value.accountId);
    if (facts.error.code === 'access.denied') return err({ code: 'access.denied' });
  } catch (error) {
    sourceFailed(context, 'ordering', error);
  }
  return err({ code: 'commission-payouts.unavailable' });
}

function findCase(
  deps: DisputeCaseDependencies,
  context: CallContext,
  disputeId: Id<'Dispute'>,
): Promise<Result<DisputeCase, DisputeCaseFailure>> {
  return deps.unitOfWork.run<DisputeCase, DisputeCaseFailure>(
    context.market,
    async () => {
      const found = await deps.disputes.find(context.market, disputeId);
      return found === null
        ? err({ code: 'commission-payouts.dispute-not-found' } as const)
        : ok(found);
    },
    { readOnly: true },
  );
}

// ---------------------------------------------------------------------------------------------
// The page: owner, notes, checklist

export interface DisputeOwnerView {
  /** Null while nobody looks after the case. */
  readonly accountId: Id<'Account'> | null;
  /** Null when the name cannot be read. */
  readonly name: string | null;
  readonly isYou: boolean;
  /** Sent back with a change. */
  readonly version: number;
}

export interface DisputeNoteView {
  readonly noteId: Id<'DisputeNote'>;
  /** Null when the buyer was erased, so the text cannot be opened any more. */
  readonly body: string | null;
  readonly authorName: string | null;
  readonly byYou: boolean;
  readonly createdAt: Temporal.Instant;
}

export type EvidenceState = 'ready' | 'missing' | 'not-needed' | 'no-record' | 'not-loaded';

export interface DeliveryEvidenceView {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly reference: string;
  readonly storeName: string | null;
  /** `not-needed` for a part that was cancelled before it went out. */
  readonly state: 'ready' | 'missing' | 'not-needed';
  readonly pickup: boolean;
  readonly shippedAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
  readonly hasTracking: boolean;
  /** Whether a courier's record backs it up; null when it cannot be read. */
  readonly hasCourierRecord: boolean | null;
}

export interface AnswerEvidenceView {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly reference: string | null;
  readonly sellerId: Id<'Seller'>;
  readonly storeName: string | null;
  readonly state: 'ready' | 'missing' | 'not-needed';
  readonly recordedAt: Temporal.Instant | null;
  /** The recorded words; null without an answer, and once the buyer was erased. */
  readonly body: string | null;
  /** When the seller was told about the dispute; null when it never was. */
  readonly askedAt: Temporal.Instant | null;
  readonly remindedAt: Temporal.Instant | null;
  /** When it may be reminded again; null when now, or when no reminder is needed. */
  readonly remindAgainAt: Temporal.Instant | null;
  /** Whether the caller may do it now. */
  readonly canRemind: boolean;
  readonly canRecord: boolean;
}

export interface DisputeCaseWorkView {
  readonly disputeId: Id<'Dispute'>;
  /** Whether the caller may change the owner, write notes and answers and remind sellers. */
  readonly canFollowUp: boolean;
  readonly canOpenEvidence: boolean;
  readonly owner: DisputeOwnerView;
  /** Newest first; null when they cannot be opened now (the order cannot be read). */
  readonly notes: readonly DisputeNoteView[] | null;
  readonly evidence: {
    readonly order: { readonly state: EvidenceState; readonly paidAt: Temporal.Instant | null };
    /** Null when the order cannot be read. */
    readonly delivery: readonly DeliveryEvidenceView[] | null;
    readonly emails: {
      readonly state: EvidenceState;
      readonly count: number;
      readonly lastSentAt: Temporal.Instant | null;
    };
    readonly answers: readonly AnswerEvidenceView[];
  };
}

async function deliveryOf(
  deps: DisputeCaseDependencies,
  context: CallContext,
  part: DisputedOrderPart,
): Promise<DeliveryEvidenceView> {
  const pickup = part.deliveryMethod === 'pickup';
  const courier = pickup
    ? { value: null }
    : await sourceOf(context, 'shipping', () =>
        deps.shipping.adminCarrierDetail(context, part.sellerOrderId),
      );
  return {
    sellerOrderId: part.sellerOrderId,
    reference: part.reference,
    storeName: part.storeName,
    state:
      part.deliveredAt !== null
        ? 'ready'
        : part.cancelledAt !== null && part.shippedAt === null
          ? 'not-needed'
          : 'missing',
    pickup,
    shippedAt: part.shippedAt,
    deliveredAt: part.deliveredAt,
    hasTracking: part.trackingRef !== null,
    hasCourierRecord: courier === null ? null : courier.value !== null,
  };
}

/** What the page of one case needs besides the case itself. */
export async function viewDisputeCaseWork(
  deps: DisputeCaseDependencies,
  context: CallContext,
  input: { readonly disputeId: unknown },
  may: { readonly followUp: boolean; readonly openEvidence: boolean },
): Promise<Result<DisputeCaseWorkView, DisputeCaseFailure>> {
  const me = adminOf(context);
  if (me === null) return err({ code: 'access.denied' });
  const disputeId = idOf<'Dispute'>(input?.disputeId);
  if (disputeId === null) return invalid('disputeId', 'format');
  const { market } = context;
  const loaded = await deps.unitOfWork.run<
    {
      readonly dispute: DisputeCase;
      readonly owner: DisputeOwner;
      readonly notes: readonly StoredDisputeNote[];
      readonly answers: readonly StoredDisputeNote[];
      readonly reminders: ReadonlyMap<string, Temporal.Instant>;
      readonly sellerOrders: readonly SellerOrderRef[];
      readonly holds: Awaited<ReturnType<PayoutHoldRepository['listBySource']>>;
    },
    DisputeCaseFailure
  >(
    market,
    async () => {
      const dispute = await deps.disputes.find(market, disputeId);
      if (dispute === null) return err({ code: 'commission-payouts.dispute-not-found' } as const);
      return ok({
        dispute,
        owner: await deps.work.ownerOf(market, disputeId),
        notes: await deps.work.notesOf(market, disputeId, DISPUTE_NOTES_SHOWN),
        answers: await deps.work.latestAnswers(market, disputeId),
        reminders: await deps.work.lastReminders(market, disputeId),
        sellerOrders: await deps.disputes.sellerOrdersOfOrder(market, dispute.orderId),
        holds: await deps.holds.listBySource(market, 'dispute', disputeId),
      });
    },
    { readOnly: true },
  );
  if (!loaded.ok) return loaded;
  const { dispute, owner, notes, answers, reminders, sellerOrders, holds } = loaded.value;

  const facts = await sourceOf(context, 'ordering', () =>
    deps.ordering.orderFacts(context, dispute.orderId),
  );
  const [mails, names, deliveries] = await Promise.all([
    sourceOf(context, 'notifications', () =>
      deps.orderMails.buyerMailsOf(context, dispute.orderId),
    ),
    deps.adminNames.namesOf(context, [
      ...(owner.accountId === null ? [] : [owner.accountId]),
      ...notes.map((note) => note.authorAccountId),
    ]),
    facts === null
      ? Promise.resolve(null)
      : Promise.all(facts.value.parts.map((part) => deliveryOf(deps, context, part))),
  ]);
  const textOf = async (note: StoredDisputeNote): Promise<string | null> => {
    if (facts === null) return null;
    const opened = await deps.cipher.open(
      market,
      facts.value.accountId,
      note.kind,
      note.bodySealed,
    );
    return opened.ok ? opened.value : null;
  };
  const now = deps.clock.now();
  return ok({
    disputeId,
    canFollowUp: may.followUp,
    canOpenEvidence: may.openEvidence && facts !== null,
    owner: {
      accountId: owner.accountId,
      name: owner.accountId === null ? null : (names.get(owner.accountId) ?? null),
      isYou: owner.accountId === me,
      version: owner.version,
    },
    notes:
      facts === null
        ? null
        : await Promise.all(
            notes.map(async (note) => ({
              noteId: note.id,
              body: await textOf(note),
              authorName: names.get(note.authorAccountId) ?? null,
              byYou: note.authorAccountId === me,
              createdAt: note.createdAt,
            })),
          ),
    evidence: {
      order:
        facts === null
          ? { state: 'not-loaded', paidAt: null }
          : {
              state: facts.value.paidAt === null ? 'missing' : 'ready',
              paidAt: facts.value.paidAt,
            },
      delivery: deliveries,
      emails:
        mails === null || facts === null
          ? { state: 'not-loaded', count: 0, lastSentAt: null }
          : {
              // No row is no proof: mails were not always recorded, nor by a server of an older release.
              state: mails.value.mails.length > 0 ? 'ready' : 'no-record',
              count: mails.value.mails.length,
              lastSentAt: mails.value.mails.at(-1)?.sentAt ?? null,
            },
      answers: await Promise.all(
        sellerOrders.map(async (sellerOrder): Promise<AnswerEvidenceView> => {
          const { sellerOrderId, sellerId } = sellerOrder;
          const part = partOf(facts?.value ?? null, sellerOrderId);
          const answer = answers.find((note) => note.sellerOrderId === sellerOrderId) ?? null;
          const own = holds.filter((hold) => hold.sellerOrderId === sellerOrderId);
          const remindedAt = reminders.get(sellerOrderId) ?? null;
          const waits = awaitsSeller(dispute, {
            held: own.some((hold) => hold.releasedAt === null),
            answered: answer !== null,
          });
          const again = waits ? nextReminderAt(remindedAt, now) : null;
          return {
            sellerOrderId,
            reference: part?.reference ?? null,
            sellerId,
            storeName: part?.storeName ?? null,
            state: answer !== null ? 'ready' : dispute.closed ? 'not-needed' : 'missing',
            recordedAt: answer?.createdAt ?? null,
            body: answer === null ? null : await textOf(answer),
            askedAt: own
              .map((hold) => hold.placedAt)
              .reduce<Temporal.Instant | null>(
                (first, at) =>
                  first === null || Temporal.Instant.compare(at, first) < 0 ? at : first,
                null,
              ),
            remindedAt,
            remindAgainAt: again,
            canRemind: may.followUp && waits && again === null,
            canRecord: may.followUp && facts !== null && !dispute.closed,
          };
        }),
      ),
    },
  });
}

const partOf = (
  facts: DisputedOrderFacts | null,
  sellerOrderId: Id<'SellerOrder'>,
): DisputedOrderPart | null =>
  facts?.parts.find((part) => part.sellerOrderId === sellerOrderId) ?? null;

// ---------------------------------------------------------------------------------------------
// The owner

export interface OwnerCandidateView {
  readonly accountId: Id<'Account'>;
  readonly name: string | null;
  readonly isYou: boolean;
}

/** The admins who may look after a dispute, for the owner picker: id and name, never an address. */
export async function listOwnerCandidates(
  deps: DisputeCaseDependencies,
  context: CallContext,
): Promise<Result<readonly OwnerCandidateView[], DisputeCaseFailure>> {
  const me = adminOf(context);
  if (me === null) return err({ code: 'access.denied' });
  const admins = await sourceOf(context, 'identity', () =>
    deps.identity.disputeCaseAdmins(context),
  );
  if (admins === null) return err({ code: 'commission-payouts.unavailable' });
  const names = await deps.adminNames.namesOf(context, admins.value);
  return ok(
    admins.value
      .map((accountId) => ({
        accountId,
        name: names.get(accountId) ?? null,
        isYou: accountId === me,
      }))
      .sort((a, b) => (a.name ?? '￿').localeCompare(b.name ?? '￿')),
  );
}

/** Puts one admin in charge of a case (`me` for the caller), or nobody (null). */
export async function setDisputeOwner(
  deps: DisputeCaseDependencies,
  context: CallContext,
  input: { readonly disputeId: unknown; readonly owner: unknown; readonly version: unknown },
): Promise<Result<{ readonly version: number }, DisputeCaseFailure>> {
  const me = adminOf(context);
  if (me === null) return err({ code: 'access.denied' });
  const disputeId = idOf<'Dispute'>(input?.disputeId);
  if (disputeId === null) return invalid('disputeId', 'format');
  const { version } = input;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) {
    return invalid('version', 'format');
  }
  const next =
    input.owner === null ? null : input.owner === 'me' ? me : idOf<'Account'>(input.owner);
  if (next === null && input.owner !== null) return invalid('owner', 'format');
  if (next !== null) {
    const admins = await sourceOf(context, 'identity', () =>
      deps.identity.disputeCaseAdmins(context),
    );
    if (admins === null) return err({ code: 'commission-payouts.unavailable' });
    if (!admins.value.includes(next)) {
      return err({ code: 'commission-payouts.dispute.owner-not-allowed' });
    }
  }
  const { market } = context;
  return deps.unitOfWork.run<{ readonly version: number }, DisputeCaseFailure>(market, async () => {
    if (!(await deps.disputes.lockCase(market, disputeId))) {
      return err({ code: 'commission-payouts.dispute-not-found' } as const);
    }
    const owner = await deps.work.ownerOf(market, disputeId);
    if (owner.version !== version) {
      return err({ code: 'commission-payouts.version-conflict' } as const);
    }
    if (owner.accountId === next) return ok({ version });
    await deps.work.saveOwner(
      market,
      disputeId,
      { accountId: next, version: version + 1 },
      { by: me, at: deps.clock.now() },
    );
    await deps.audit.record(
      context,
      DisputeOwnerChanged.entry(disputeId, {
        before: { ownerAccountId: owner.accountId },
        after: { ownerAccountId: next },
      }),
    );
    return ok({ version: version + 1 });
  });
}

// ---------------------------------------------------------------------------------------------
// Notes and answers

async function write(
  deps: DisputeCaseDependencies,
  context: CallContext,
  input: { readonly disputeId: unknown; readonly body: unknown },
  kind: DisputeNoteKind,
  sellerOrderId: Id<'SellerOrder'> | null,
): Promise<Result<{ readonly noteId: Id<'DisputeNote'> }, DisputeCaseFailure>> {
  const me = adminOf(context);
  if (me === null) return err({ code: 'access.denied' });
  const disputeId = idOf<'Dispute'>(input?.disputeId);
  if (disputeId === null) return invalid('disputeId', 'format');
  const text = parseDisputeText(input.body);
  if (!text.ok) return invalid('body', text.code);
  const found = await findCase(deps, context, disputeId);
  if (!found.ok) return found;
  const buyer = await buyerOf(deps, context, found.value.orderId);
  if (!buyer.ok) return buyer;
  const { market } = context;
  // Sealed outside the unit that writes, as ordering seals its notes.
  const sealed = await deps.cipher.seal(market, buyer.value, kind, text.text);
  if (!sealed.ok) return err({ code: 'commission-payouts.customer-erased' });
  const noteId = deps.ids.next<'DisputeNote'>();
  return deps.unitOfWork.run<{ readonly noteId: Id<'DisputeNote'> }, DisputeCaseFailure>(
    market,
    async () => {
      if (!(await deps.disputes.lockCase(market, disputeId))) {
        return err({ code: 'commission-payouts.dispute-not-found' } as const);
      }
      if (sellerOrderId !== null) {
        const dispute = await deps.disputes.find(market, disputeId);
        if (dispute === null) return err({ code: 'commission-payouts.dispute-not-found' } as const);
        const parts = await deps.disputes.sellerOrdersOfOrder(market, dispute.orderId);
        if (!parts.some((part) => part.sellerOrderId === sellerOrderId)) {
          return err({ code: 'commission-payouts.seller-order-not-found' } as const);
        }
        if (dispute.closed) return err({ code: 'commission-payouts.dispute.closed' } as const);
      }
      await deps.work.insertNote(market, {
        id: noteId,
        disputeId,
        kind,
        sellerOrderId,
        authorAccountId: me,
        bodySealed: sealed.value,
        createdAt: deps.clock.now(),
      });
      await deps.audit.record(
        context,
        DisputeNoteAdded.entry(disputeId, {
          after: { noteId, kind, sellerOrderId, length: Array.from(text.text).length },
        }),
      );
      return ok({ noteId });
    },
  );
}

/** An internal note: only admins see it, and it never goes into the evidence pack. */
export const addDisputeNote = (
  deps: DisputeCaseDependencies,
  context: CallContext,
  input: { readonly disputeId: unknown; readonly body: unknown },
) => write(deps, context, input, 'note', null);

/**
 * What a seller said about the case, as an admin records it: part of the evidence pack. It cannot be
 * changed; a later one for the same seller order takes its place in the pack.
 */
export async function recordSellerAnswer(
  deps: DisputeCaseDependencies,
  context: CallContext,
  input: { readonly disputeId: unknown; readonly sellerOrderId: unknown; readonly body: unknown },
): Promise<Result<{ readonly noteId: Id<'DisputeNote'> }, DisputeCaseFailure>> {
  const sellerOrderId = idOf<'SellerOrder'>(input?.sellerOrderId);
  if (sellerOrderId === null) return invalid('sellerOrderId', 'format');
  return write(deps, context, input, 'seller-answer', sellerOrderId);
}

// ---------------------------------------------------------------------------------------------
// The reminder

/** Reminds one seller, in its panel, to help with the case: once in 24 hours per seller order. */
export async function remindDisputeSeller(
  deps: DisputeCaseDependencies,
  context: CallContext,
  input: { readonly disputeId: unknown; readonly sellerOrderId: unknown },
): Promise<Result<{ readonly remindedAt: Temporal.Instant }, DisputeCaseFailure>> {
  const me = adminOf(context);
  if (me === null) return err({ code: 'access.denied' });
  const disputeId = idOf<'Dispute'>(input?.disputeId);
  if (disputeId === null) return invalid('disputeId', 'format');
  const sellerOrderId = idOf<'SellerOrder'>(input.sellerOrderId);
  if (sellerOrderId === null) return invalid('sellerOrderId', 'format');
  const { market } = context;
  return deps.unitOfWork.run<{ readonly remindedAt: Temporal.Instant }, DisputeCaseFailure>(
    market,
    async () => {
      // The case's lock first: two admins reminding at once then see each other's reminder.
      if (!(await deps.disputes.lockCase(market, disputeId))) {
        return err({ code: 'commission-payouts.dispute-not-found' } as const);
      }
      const dispute = await deps.disputes.find(market, disputeId);
      if (dispute === null) return err({ code: 'commission-payouts.dispute-not-found' } as const);
      const parts = await deps.disputes.sellerOrdersOfOrder(market, dispute.orderId);
      const part = parts.find((one) => one.sellerOrderId === sellerOrderId);
      if (part === undefined) {
        return err({ code: 'commission-payouts.seller-order-not-found' } as const);
      }
      const holds = await deps.holds.listBySource(market, 'dispute', disputeId);
      const answered = await deps.work.hasAnswer(market, disputeId, sellerOrderId);
      const waits = awaitsSeller(dispute, {
        held: holds.some(
          (hold) => hold.sellerOrderId === sellerOrderId && hold.releasedAt === null,
        ),
        answered,
      });
      if (!waits) return err({ code: 'commission-payouts.dispute.reminder-not-needed' } as const);
      const now = deps.clock.now();
      const last = (await deps.work.lastReminders(market, disputeId)).get(sellerOrderId) ?? null;
      if (nextReminderAt(last, now) !== null) {
        return err({ code: 'commission-payouts.dispute.reminded-recently' } as const);
      }
      const id = deps.ids.next<'DisputeReminder'>();
      await deps.work.insertReminder(market, {
        id,
        disputeId,
        sellerOrderId,
        remindedBy: me,
        remindedAt: now,
      });
      await deps.outbox.append(context, [
        SellerOrderDisputeReminded.record({
          aggregateId: id,
          aggregateVersion: 1,
          occurredAt: now,
          payload: {
            reminderId: id,
            sellerOrderId,
            sellerId: part.sellerId,
            orderId: dispute.orderId,
            disputeId,
          },
        }),
      ]);
      await deps.audit.record(
        context,
        DisputeSellerReminded.entry(disputeId, {
          after: { reminderId: id, sellerOrderId, sellerId: part.sellerId },
        }),
      );
      return ok({ remindedAt: now });
    },
  );
}

// ---------------------------------------------------------------------------------------------
// The totals

export interface DisputeTotalsView {
  readonly period: DisputeTotalPeriod;
  readonly won: number;
  readonly lost: number;
  readonly winRateBps: number | null;
  /** One amount per currency of the lost cases; the Market's currency with 0 when there is none. */
  readonly amountLost: readonly Money[];
}

/** Won, lost, win rate and the money lost of the cases that closed in the period. */
export async function viewDisputeTotals(
  deps: DisputeCaseDependencies,
  context: CallContext,
  input: { readonly period?: unknown },
): Promise<Result<DisputeTotalsView, DisputeCaseFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const period = (input?.period ?? '90d') as DisputeTotalPeriod;
  if (!DISPUTE_TOTAL_PERIODS.includes(period)) return invalid('period', 'value');
  const { market } = context;
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'commission-payouts.unavailable' });
  const { timeZone, currency } = settings;
  const from = periodStart(period, deps.clock.now(), timeZone);
  const groups = await deps.unitOfWork.run<
    Awaited<ReturnType<DisputeCaseWorkRepository['closedSince']>>,
    DisputeCaseFailure
  >(market, async () => ok(await deps.work.closedSince(market, from)), { readOnly: true });
  if (!groups.ok) return groups;
  const totals = disputeTotals(groups.value);
  return ok({
    period,
    ...totals,
    amountLost: totals.amountLost.length > 0 ? totals.amountLost : [{ amount: 0n, currency }],
  });
}

export interface OpenDisputesView {
  readonly count: number;
  /** The money in dispute per currency; zero of the Market's own when nothing is open. */
  readonly amounts: readonly Money[];
}

/** The disputes that have not ended (accounting PR 2.1): their number and the money in them. */
export async function viewOpenDisputes(
  deps: DisputeCaseDependencies,
  context: CallContext,
): Promise<Result<OpenDisputesView, DisputeCaseFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'commission-payouts.unavailable' });
  const groups = await deps.unitOfWork.run<
    Awaited<ReturnType<DisputeCaseWorkRepository['openTotals']>>,
    DisputeCaseFailure
  >(market, async () => ok(await deps.work.openTotals(market)), { readOnly: true });
  if (!groups.ok) return groups;
  const amounts = groups.value.map((group) => group.amount);
  return ok({
    count: groups.value.reduce((sum, group) => sum + group.count, 0),
    amounts: amounts.length > 0 ? amounts : [{ amount: 0n, currency: settings.currency }],
  });
}
