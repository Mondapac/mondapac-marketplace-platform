import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import { DisputeEvidenceOpened } from '../domain/audit';
import type { DisputeCase } from '../domain/dispute';
import {
  adminOf,
  idOf,
  sourceOf,
  type DisputeCaseDependencies,
  type DisputeCaseFailure,
} from './dispute-case-flow';
import type {
  BuyerOrderMails,
  DisputedOrderBuyer,
  DisputedOrderReceipt,
} from './ports/dispute-case-sources';
import type { StoredDisputeNote } from './ports/dispute-case-work.repository';

// The evidence pack of ONE dispute (accounting PR 3.1): what an admin submits to the bank, in the
// Stripe Dashboard, to show that the buyer ordered, was told and got the goods. The answer is a
// closed list of fields of that dispute's own order. It never holds an internal note, the owner,
// another order, a phone number, a delivery or store note, a pickup code, card data, a commission,
// what a seller earns or how to reach one.
//
// PERSONAL DATA. The order of the steps is the control: count the opening against the admin's hourly
// limit, read, write the audit row (and the buyer's timeline entry) and only then answer. A step
// that fails shows nothing.

const logger = new Logger('DisputeEvidence');

export type DisputeEvidenceFailure =
  | DisputeCaseFailure
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number };

/** What the pack should hold and does not, so the page can say so beside it. */
export const EVIDENCE_GAPS = [
  /** The admin may not see customers: name, email and address are left out. */
  'buyer-hidden',
  /** The buyer's name, email or address could not be read, or is gone. */
  'buyer',
  'payment',
  'delivery',
  'courier-record',
  'emails',
  'seller-answer',
] as const;
export type EvidenceGap = (typeof EVIDENCE_GAPS)[number];

export interface EvidenceDelivery {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly reference: string;
  readonly storeName: string | null;
  readonly deliveryMethod: string;
  readonly carrier: string | null;
  readonly trackingRef: string | null;
  readonly shippedAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
  /** The courier's own record; null when there is none or it could not be read. */
  readonly courier: {
    readonly fleet: string;
    readonly reference: string;
    readonly proofOfDelivery: boolean;
    readonly bookedAt: Temporal.Instant;
    readonly updatedAt: Temporal.Instant;
  } | null;
}

export interface DisputeEvidenceView {
  readonly preparedAt: Temporal.Instant;
  readonly dispute: {
    readonly disputeId: Id<'Dispute'>;
    readonly providerDisputeId: string;
    readonly reason: string;
    readonly amount: Money;
    readonly openedAt: Temporal.Instant;
    readonly evidenceDueBy: Temporal.Instant | null;
  };
  readonly receipt: DisputedOrderReceipt;
  /** Null when the admin may not see customers, or it could not be read. */
  readonly buyer: Omit<DisputedOrderBuyer, 'accountId'> | null;
  readonly deliveries: readonly EvidenceDelivery[];
  readonly emails: BuyerOrderMails['mails'];
  /** The latest answer of each seller, as MondaPac staff recorded it. */
  readonly sellerAnswers: readonly {
    readonly reference: string;
    readonly storeName: string | null;
    readonly text: string;
    readonly recordedAt: Temporal.Instant;
  }[];
  readonly gaps: readonly EvidenceGap[];
}

/** One refusal of ordering as this module's own. */
const refused = (code: string): Result<never, DisputeEvidenceFailure> =>
  err({ code: code === 'access.denied' ? 'access.denied' : 'commission-payouts.unavailable' });

export async function openDisputeEvidence(
  deps: DisputeCaseDependencies,
  context: CallContext,
  input: { readonly disputeId: unknown },
): Promise<Result<DisputeEvidenceView, DisputeEvidenceFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const disputeId = idOf<'Dispute'>(input?.disputeId);
  if (disputeId === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'disputeId', code: 'format' }] });
  }
  const { market } = context;

  // Before any read, so an unknown dispute counts too.
  const counted = await deps.reveals.countReveal(context);
  if (!counted.ok) {
    return err(
      counted.error.code === 'request.throttled' || counted.error.code === 'access.unavailable'
        ? counted.error
        : { code: 'access.denied' },
    );
  }

  const loaded = await deps.unitOfWork.run<
    { readonly dispute: DisputeCase; readonly answers: readonly StoredDisputeNote[] },
    DisputeEvidenceFailure
  >(
    market,
    async () => {
      const dispute = await deps.disputes.find(market, disputeId);
      if (dispute === null) return err({ code: 'commission-payouts.dispute-not-found' } as const);
      return ok({ dispute, answers: await deps.work.latestAnswers(market, disputeId) });
    },
    { readOnly: true },
  );
  if (!loaded.ok) return loaded;
  const { dispute, answers } = loaded.value;
  const { orderId } = dispute;

  try {
    // The order is the pack: without it there is nothing to show.
    const receipt = await deps.ordering.receipt(context, orderId);
    if (!receipt.ok) return refused(receipt.error.code);
    const facts = await deps.ordering.orderFacts(context, orderId);
    if (!facts.ok) return refused(facts.error.code);
    const buyerAnswer = await deps.ordering.buyer(context, orderId);
    // Without the customer key the pack goes without the buyer; any other refusal shows nothing.
    if (!buyerAnswer.ok && buyerAnswer.error.code !== 'access.denied') {
      return refused(buyerAnswer.error.code);
    }
    const gaps = new Set<EvidenceGap>();
    // Nothing is left of a buyer whose account was erased: a gap like any other, and nothing was
    // shown. The bank still gets the rest of the pack before its deadline.
    const read = buyerAnswer.ok ? buyerAnswer.value : null;
    const erased =
      read !== null && read.displayName === null && read.email === null && read.address === null;
    const buyer = erased ? null : read;
    if (read === null) gaps.add('buyer-hidden');
    else if (
      read.email === null ||
      (read.address === null && receipt.value.parts.some((p) => p.deliveryMethod !== 'pickup'))
    ) {
      gaps.add('buyer');
    }
    if (receipt.value.paidAt === null) gaps.add('payment');

    const deliveries = await Promise.all(
      receipt.value.parts
        // A part cancelled before it went out has nothing to prove.
        .filter((part) => part.cancelledAt === null || part.shippedAt !== null)
        .map(async (part): Promise<EvidenceDelivery> => {
          if (part.deliveredAt === null) gaps.add('delivery');
          const courier =
            part.deliveryMethod === 'pickup'
              ? { value: null }
              : await sourceOf(context, 'shipping', () =>
                  deps.shipping.adminCarrierDetail(context, part.sellerOrderId),
                );
          if (courier === null) gaps.add('courier-record');
          const detail = courier?.value ?? null;
          return {
            sellerOrderId: part.sellerOrderId,
            reference: part.reference,
            storeName: part.storeName,
            deliveryMethod: part.deliveryMethod,
            carrier: part.carrier,
            trackingRef: part.trackingRef,
            shippedAt: part.shippedAt,
            deliveredAt: part.deliveredAt,
            // Never what a fleet costs, nor its tracking link.
            courier:
              detail === null
                ? null
                : {
                    fleet: detail.fleet,
                    reference: detail.carrierReference,
                    proofOfDelivery: detail.proofOfDelivery,
                    bookedAt: detail.bookedAt,
                    updatedAt: detail.updatedAt,
                  },
          };
        }),
    );

    const mails = await sourceOf(context, 'notifications', () =>
      deps.orderMails.buyerMailsOf(context, orderId),
    );
    if (mails === null || mails.value.mails.length === 0) {
      gaps.add('emails');
    }

    const sellerAnswers: DisputeEvidenceView['sellerAnswers'][number][] = [];
    for (const part of receipt.value.parts) {
      const answer = answers.find((one) => one.sellerOrderId === part.sellerOrderId);
      const opened =
        answer === undefined
          ? null
          : await deps.cipher.open(
              market,
              facts.value.accountId,
              'seller-answer',
              answer.bodySealed,
            );
      if (answer === undefined || opened === null || !opened.ok) {
        gaps.add('seller-answer');
        continue;
      }
      sellerAnswers.push({
        reference: part.reference,
        storeName: part.storeName,
        text: opened.value,
        recordedAt: answer.createdAt,
      });
    }

    const audited = await deps.unitOfWork.run<true, DisputeEvidenceFailure>(market, async () => {
      await deps.audit.record(
        context,
        DisputeEvidenceOpened.entry(disputeId, { after: { orderId, withBuyer: buyer !== null } }),
      );
      return ok(true as const);
    });
    if (!audited.ok) return audited;
    // The customer's timeline tells of a full address; a name and email are in the audit row above.
    if (buyer !== null && buyer.address !== null) {
      const noted = await deps.reveals.noteAddressShown(context, buyer.accountId);
      // The buyer left while the pack was read: nothing of them is shown.
      if (!noted.ok) return err({ code: 'commission-payouts.unavailable' });
    }

    return ok({
      preparedAt: deps.clock.now(),
      dispute: {
        disputeId,
        providerDisputeId: dispute.providerDisputeId,
        reason: dispute.reason,
        amount: dispute.amount,
        openedAt: dispute.openedAt,
        evidenceDueBy: dispute.evidenceDueBy,
      },
      receipt: receipt.value,
      buyer:
        buyer === null
          ? null
          : { displayName: buyer.displayName, email: buyer.email, address: buyer.address },
      deliveries,
      emails: mails?.value.mails ?? [],
      sellerAnswers,
      gaps: EVIDENCE_GAPS.filter((gap) => gaps.has(gap)),
    });
  } catch (error) {
    // The kind of the fault only: an error text could hold what the pack holds.
    logger.error({
      msg: 'commission-payouts.dispute-evidence.failed',
      error: error instanceof Error ? error.name : 'unknown',
      disputeId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'commission-payouts.unavailable' });
  }
}
