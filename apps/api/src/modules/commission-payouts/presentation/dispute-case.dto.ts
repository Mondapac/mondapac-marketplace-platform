import { ApiProperty } from '@nestjs/swagger';
import type { Money, Temporal } from '@mondapac/shared-kernel';
import type { DisputeCaseWorkView } from '../application/use-cases/view-dispute-case-work.use-case';
import type { DisputeEvidenceView } from '../application/use-cases/open-dispute-evidence.use-case';
import type { DisputeTotalsView } from '../application/use-cases/view-dispute-totals.use-case';
import { DISPUTE_TOTAL_PERIODS } from '../domain/dispute-case-work';

// Bodies of the routes for the work on a dispute case and its evidence pack (accounting PR 3.1).
// Every body names its fields one by one, so nothing reaches the panel by being added to a view.

const STATES = ['ready', 'missing', 'not-needed', 'no-record', 'not-loaded'] as const;
const PART_STATES = ['ready', 'missing', 'not-needed'] as const;
const GAPS = [
  'buyer-hidden',
  'buyer',
  'payment',
  'delivery',
  'courier-record',
  'emails',
  'seller-answer',
] as const;

const iso = (at: Temporal.Instant | null): string | null => (at === null ? null : at.toString());

class DisputeCaseMoneyBody {
  @ApiProperty({ description: 'Minor units, as a string.' }) amountMinor!: string;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
}
const money = (value: Money): DisputeCaseMoneyBody => ({
  amountMinor: value.amount.toString(),
  currency: value.currency,
});
const optionalMoney = (value: Money | null) => (value === null ? null : money(value));

// --- the totals ---------------------------------------------------------------------------------

export class DisputeTotalsBody {
  @ApiProperty({ enum: DISPUTE_TOTAL_PERIODS }) period!: string;
  @ApiProperty() won!: number;
  @ApiProperty() lost!: number;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Won out of won and lost, in basis points; null when none was won or lost.',
  })
  winRateBps!: number | null;
  @ApiProperty({
    type: [DisputeCaseMoneyBody],
    description: 'Lost cases whose money the bank kept, per currency, before any recovery.',
  })
  amountLost!: DisputeCaseMoneyBody[];
}

export const disputeTotalsBody = (view: DisputeTotalsView): DisputeTotalsBody => ({
  period: view.period,
  won: view.won,
  lost: view.lost,
  winRateBps: view.winRateBps,
  amountLost: view.amountLost.map(money),
});

// --- the owner ----------------------------------------------------------------------------------

class DisputeOwnerCandidateBody {
  @ApiProperty({ format: 'uuid' }) accountId!: string;
  @ApiProperty({ nullable: true, type: String }) name!: string | null;
  @ApiProperty() isYou!: boolean;
}

export class DisputeOwnerCandidatesBody {
  @ApiProperty({ type: [DisputeOwnerCandidateBody] }) admins!: DisputeOwnerCandidateBody[];
}

export class DisputeOwnerRequest {
  @ApiProperty({
    nullable: true,
    type: String,
    description: "An admin's account id, `me`, or null for nobody.",
  })
  owner!: string | null;
  @ApiProperty({ description: 'The version of the owner that was shown.' }) version!: number;
}

export class DisputeOwnerVersionBody {
  @ApiProperty() version!: number;
}

class DisputeCaseOwnerBody {
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) accountId!: string | null;
  @ApiProperty({ nullable: true, type: String }) name!: string | null;
  @ApiProperty() isYou!: boolean;
  @ApiProperty() version!: number;
}

// --- the work on one case -----------------------------------------------------------------------

export class DisputeTextRequest {
  @ApiProperty({ minLength: 1, maxLength: 2000 }) body!: string;
}

export class DisputeNoteIdBody {
  @ApiProperty({ format: 'uuid' }) noteId!: string;
}

export class DisputeReminderBody {
  @ApiProperty({ format: 'date-time' }) remindedAt!: string;
}

class DisputeCaseNoteBody {
  @ApiProperty({ format: 'uuid' }) noteId!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Null once the buyer was erased.' })
  body!: string | null;
  @ApiProperty({ nullable: true, type: String }) authorName!: string | null;
  @ApiProperty() byYou!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

class DisputeOrderCheckBody {
  @ApiProperty({ enum: STATES }) state!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) paidAt!: string | null;
}

class DisputeDeliveryCheckBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty() reference!: string;
  @ApiProperty({ nullable: true, type: String }) storeName!: string | null;
  @ApiProperty({ enum: PART_STATES }) state!: string;
  @ApiProperty() pickup!: boolean;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) shippedAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) deliveredAt!: string | null;
  @ApiProperty() hasTracking!: boolean;
  @ApiProperty({ nullable: true, type: Boolean, description: 'Null when it cannot be read.' })
  hasCourierRecord!: boolean | null;
}

class DisputeEmailCheckBody {
  @ApiProperty({ enum: STATES }) state!: string;
  @ApiProperty() count!: number;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) lastSentAt!: string | null;
}

class DisputeAnswerCheckBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ nullable: true, type: String }) reference!: string | null;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ nullable: true, type: String }) storeName!: string | null;
  @ApiProperty({ enum: PART_STATES }) state!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) recordedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) body!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) askedAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) remindedAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  remindAgainAt!: string | null;
  @ApiProperty() canRemind!: boolean;
  @ApiProperty() canRecord!: boolean;
}

class DisputeEvidenceChecksBody {
  @ApiProperty({ type: DisputeOrderCheckBody }) order!: DisputeOrderCheckBody;
  @ApiProperty({
    type: [DisputeDeliveryCheckBody],
    nullable: true,
    description: 'Null when the order cannot be read.',
  })
  delivery!: DisputeDeliveryCheckBody[] | null;
  @ApiProperty({ type: DisputeEmailCheckBody }) emails!: DisputeEmailCheckBody;
  @ApiProperty({ type: [DisputeAnswerCheckBody] }) answers!: DisputeAnswerCheckBody[];
}

export class DisputeCaseWorkBody {
  @ApiProperty({ format: 'uuid' }) disputeId!: string;
  @ApiProperty() canFollowUp!: boolean;
  @ApiProperty() canOpenEvidence!: boolean;
  @ApiProperty({ type: DisputeCaseOwnerBody }) owner!: DisputeCaseOwnerBody;
  @ApiProperty({
    type: [DisputeCaseNoteBody],
    nullable: true,
    description: 'Newest first; null when they cannot be opened (needs ordering.order.view).',
  })
  notes!: DisputeCaseNoteBody[] | null;
  @ApiProperty({ type: DisputeEvidenceChecksBody }) evidence!: DisputeEvidenceChecksBody;
}

export const disputeCaseWorkBody = (view: DisputeCaseWorkView): DisputeCaseWorkBody => ({
  disputeId: view.disputeId,
  canFollowUp: view.canFollowUp,
  canOpenEvidence: view.canOpenEvidence,
  owner: {
    accountId: view.owner.accountId,
    name: view.owner.name,
    isYou: view.owner.isYou,
    version: view.owner.version,
  },
  notes:
    view.notes?.map((note) => ({
      noteId: note.noteId,
      body: note.body,
      authorName: note.authorName,
      byYou: note.byYou,
      createdAt: note.createdAt.toString(),
    })) ?? null,
  evidence: {
    order: { state: view.evidence.order.state, paidAt: iso(view.evidence.order.paidAt) },
    delivery:
      view.evidence.delivery?.map((part) => ({
        sellerOrderId: part.sellerOrderId,
        reference: part.reference,
        storeName: part.storeName,
        state: part.state,
        pickup: part.pickup,
        shippedAt: iso(part.shippedAt),
        deliveredAt: iso(part.deliveredAt),
        hasTracking: part.hasTracking,
        hasCourierRecord: part.hasCourierRecord,
      })) ?? null,
    emails: {
      state: view.evidence.emails.state,
      count: view.evidence.emails.count,
      lastSentAt: iso(view.evidence.emails.lastSentAt),
    },
    answers: view.evidence.answers.map((answer) => ({
      sellerOrderId: answer.sellerOrderId,
      reference: answer.reference,
      sellerId: answer.sellerId,
      storeName: answer.storeName,
      state: answer.state,
      recordedAt: iso(answer.recordedAt),
      body: answer.body,
      askedAt: iso(answer.askedAt),
      remindedAt: iso(answer.remindedAt),
      remindAgainAt: iso(answer.remindAgainAt),
      canRemind: answer.canRemind,
      canRecord: answer.canRecord,
    })),
  },
});

// --- the evidence pack --------------------------------------------------------------------------

class EvidenceDisputeBody {
  @ApiProperty({ format: 'uuid' }) disputeId!: string;
  @ApiProperty() providerDisputeId!: string;
  @ApiProperty() reason!: string;
  @ApiProperty({ type: DisputeCaseMoneyBody }) amount!: DisputeCaseMoneyBody;
  @ApiProperty({ format: 'date-time' }) openedAt!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) evidenceDueBy!: string | null;
}

class EvidenceLineBody {
  @ApiProperty({ nullable: true, type: String }) productName!: string | null;
  @ApiProperty({ nullable: true, type: String }) variantLabel!: string | null;
  @ApiProperty() quantity!: number;
  @ApiProperty({ type: DisputeCaseMoneyBody }) unitPrice!: DisputeCaseMoneyBody;
  @ApiProperty({ type: DisputeCaseMoneyBody }) discount!: DisputeCaseMoneyBody;
  @ApiProperty({ type: DisputeCaseMoneyBody }) amount!: DisputeCaseMoneyBody;
}

class EvidenceStoreBody {
  @ApiProperty() reference!: string;
  @ApiProperty({ nullable: true, type: String }) storeName!: string | null;
  @ApiProperty({ type: [EvidenceLineBody] }) lines!: EvidenceLineBody[];
  @ApiProperty({ type: DisputeCaseMoneyBody }) shipping!: DisputeCaseMoneyBody;
  @ApiProperty({ type: DisputeCaseMoneyBody }) shippingDiscount!: DisputeCaseMoneyBody;
  @ApiProperty({ type: DisputeCaseMoneyBody, nullable: true }) tax!: DisputeCaseMoneyBody | null;
  @ApiProperty({ type: DisputeCaseMoneyBody }) total!: DisputeCaseMoneyBody;
}

class EvidenceRefundBody {
  @ApiProperty({ type: DisputeCaseMoneyBody }) amount!: DisputeCaseMoneyBody;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) settledAt!: string | null;
}

class EvidenceReceiptBody {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty() reference!: string;
  @ApiProperty({ format: 'date-time' }) placedAt!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) paidAt!: string | null;
  @ApiProperty({ type: DisputeCaseMoneyBody }) total!: DisputeCaseMoneyBody;
  @ApiProperty({ type: DisputeCaseMoneyBody, nullable: true }) tax!: DisputeCaseMoneyBody | null;
  @ApiProperty({ type: DisputeCaseMoneyBody }) storeCredit!: DisputeCaseMoneyBody;
  @ApiProperty({ type: DisputeCaseMoneyBody }) cardAmount!: DisputeCaseMoneyBody;
  @ApiProperty({ type: [EvidenceStoreBody] }) stores!: EvidenceStoreBody[];
  @ApiProperty({ type: [EvidenceRefundBody] }) refunds!: EvidenceRefundBody[];
}

class EvidenceAddressBody {
  @ApiProperty() recipient!: string;
  @ApiProperty() line1!: string;
  @ApiProperty({ nullable: true, type: String }) line2!: string | null;
  @ApiProperty() suburb!: string;
  @ApiProperty({ nullable: true, type: String }) region!: string | null;
  @ApiProperty() postcode!: string;
  @ApiProperty({ description: 'ISO 3166.' }) countryCode!: string;
}

class EvidenceBuyerBody {
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ nullable: true, type: String }) email!: string | null;
  @ApiProperty({ type: EvidenceAddressBody, nullable: true }) address!: EvidenceAddressBody | null;
}

class EvidenceCourierBody {
  @ApiProperty() fleet!: string;
  @ApiProperty() reference!: string;
  @ApiProperty() proofOfDelivery!: boolean;
  @ApiProperty({ format: 'date-time' }) bookedAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

class EvidenceDeliveryBody {
  @ApiProperty() reference!: string;
  @ApiProperty({ nullable: true, type: String }) storeName!: string | null;
  @ApiProperty() deliveryMethod!: string;
  @ApiProperty({ nullable: true, type: String }) carrier!: string | null;
  @ApiProperty({ nullable: true, type: String }) trackingRef!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) shippedAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) deliveredAt!: string | null;
  @ApiProperty({ type: EvidenceCourierBody, nullable: true }) courier!: EvidenceCourierBody | null;
}

class EvidenceEmailBody {
  @ApiProperty() kind!: string;
  @ApiProperty({ nullable: true, type: String, description: 'The part it was about.' })
  reference!: string | null;
  @ApiProperty({ format: 'date-time', description: 'When the mail provider took it.' })
  sentAt!: string;
}

class EvidenceAnswerBody {
  @ApiProperty() reference!: string;
  @ApiProperty({ nullable: true, type: String }) storeName!: string | null;
  @ApiProperty() text!: string;
  @ApiProperty({ format: 'date-time' }) recordedAt!: string;
}

export class DisputeEvidencePackBody {
  @ApiProperty({ format: 'date-time' }) preparedAt!: string;
  @ApiProperty({ type: EvidenceDisputeBody }) dispute!: EvidenceDisputeBody;
  @ApiProperty({ type: EvidenceReceiptBody }) receipt!: EvidenceReceiptBody;
  @ApiProperty({
    type: EvidenceBuyerBody,
    nullable: true,
    description: 'Null without identity.customer-account.view.',
  })
  buyer!: EvidenceBuyerBody | null;
  @ApiProperty({ type: [EvidenceDeliveryBody] }) deliveries!: EvidenceDeliveryBody[];
  @ApiProperty({ type: [EvidenceEmailBody] }) emails!: EvidenceEmailBody[];
  @ApiProperty({ type: [EvidenceAnswerBody] }) sellerAnswers!: EvidenceAnswerBody[];
  @ApiProperty({
    enum: GAPS,
    isArray: true,
    description: 'What the pack should hold and does not.',
  })
  gaps!: string[];
}

export function disputeEvidencePackBody(view: DisputeEvidenceView): DisputeEvidencePackBody {
  const { dispute, receipt, buyer } = view;
  const referenceOf = (sellerOrderId: string | null) =>
    receipt.parts.find((part) => part.sellerOrderId === sellerOrderId)?.reference ?? null;
  return {
    preparedAt: view.preparedAt.toString(),
    dispute: {
      disputeId: dispute.disputeId,
      providerDisputeId: dispute.providerDisputeId,
      reason: dispute.reason,
      amount: money(dispute.amount),
      openedAt: dispute.openedAt.toString(),
      evidenceDueBy: iso(dispute.evidenceDueBy),
    },
    receipt: {
      orderId: receipt.orderId,
      reference: receipt.reference,
      placedAt: receipt.placedAt.toString(),
      paidAt: iso(receipt.paidAt),
      total: money(receipt.total),
      tax: optionalMoney(receipt.tax),
      storeCredit: money(receipt.storeCredit),
      cardAmount: money(receipt.cardAmount),
      stores: receipt.parts.map((part) => ({
        reference: part.reference,
        storeName: part.storeName,
        lines: part.lines.map((line) => ({
          productName: line.productName,
          variantLabel: line.variantLabel,
          quantity: line.quantity,
          unitPrice: money(line.unitPrice),
          discount: money(line.discount),
          amount: money(line.amount),
        })),
        shipping: money(part.shipping),
        shippingDiscount: money(part.shippingDiscount),
        tax: optionalMoney(part.tax),
        total: money(part.total),
      })),
      refunds: receipt.refunds.map((refund) => ({
        amount: money(refund.amount),
        settledAt: iso(refund.settledAt),
      })),
    },
    buyer:
      buyer === null
        ? null
        : {
            displayName: buyer.displayName,
            email: buyer.email,
            address:
              buyer.address === null
                ? null
                : {
                    recipient: buyer.address.recipient,
                    line1: buyer.address.line1,
                    line2: buyer.address.line2,
                    suburb: buyer.address.suburb,
                    region: buyer.address.region,
                    postcode: buyer.address.postcode,
                    countryCode: buyer.address.countryCode,
                  },
          },
    deliveries: view.deliveries.map((part) => ({
      reference: part.reference,
      storeName: part.storeName,
      deliveryMethod: part.deliveryMethod,
      carrier: part.carrier,
      trackingRef: part.trackingRef,
      shippedAt: iso(part.shippedAt),
      deliveredAt: iso(part.deliveredAt),
      courier:
        part.courier === null
          ? null
          : {
              fleet: part.courier.fleet,
              reference: part.courier.reference,
              proofOfDelivery: part.courier.proofOfDelivery,
              bookedAt: part.courier.bookedAt.toString(),
              updatedAt: part.courier.updatedAt.toString(),
            },
    })),
    emails: view.emails.map((mail) => ({
      kind: mail.kind,
      reference: referenceOf(mail.sellerOrderId),
      sentAt: mail.sentAt.toString(),
    })),
    sellerAnswers: view.sellerAnswers.map((answer) => ({
      reference: answer.reference,
      storeName: answer.storeName,
      text: answer.text,
      recordedAt: answer.recordedAt.toString(),
    })),
    gaps: [...view.gaps],
  };
}
