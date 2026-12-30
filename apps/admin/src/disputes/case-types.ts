// Answers of the routes for the work on a dispute case and its evidence pack (accounting PR 3.1):
// GET commission-payouts/admin/{dispute-totals, dispute-owners, disputes/:id/work} and
// POST commission-payouts/admin/disputes/:id/evidence-pack.

import type { DisputeMoney } from './types.ts';

/** Change the owner, write notes and sellers' answers, remind sellers. */
export const FOLLOW_UP_PERMISSION = 'commission-payouts.dispute.follow-up';
/** Open the evidence pack (protected). */
export const EVIDENCE_PERMISSION = 'commission-payouts.dispute.evidence';

/** The longest note or answer, in characters. */
export const TEXT_MAX = 2000;

export type EvidenceState = 'ready' | 'missing' | 'not-needed' | 'no-record' | 'not-loaded';
type PartState = 'ready' | 'missing' | 'not-needed';

export interface DisputeCaseOwner {
  readonly accountId: string | null;
  readonly name: string | null;
  readonly isYou: boolean;
  readonly version: number;
}

export interface DisputeCaseNote {
  readonly noteId: string;
  /** Null once the buyer's account was erased. */
  readonly body: string | null;
  readonly authorName: string | null;
  readonly byYou: boolean;
  readonly createdAt: string;
}

export interface DeliveryCheck {
  readonly sellerOrderId: string;
  readonly reference: string;
  readonly storeName: string | null;
  readonly state: PartState;
  readonly pickup: boolean;
  readonly shippedAt: string | null;
  readonly deliveredAt: string | null;
  readonly hasTracking: boolean;
  /** Null when it could not be read. */
  readonly hasCourierRecord: boolean | null;
}

export interface AnswerCheck {
  readonly sellerOrderId: string;
  readonly reference: string | null;
  readonly sellerId: string;
  readonly storeName: string | null;
  readonly state: PartState;
  readonly recordedAt: string | null;
  readonly body: string | null;
  readonly askedAt: string | null;
  readonly remindedAt: string | null;
  readonly remindAgainAt: string | null;
  readonly canRemind: boolean;
  readonly canRecord: boolean;
}

export interface DisputeCaseWork {
  readonly disputeId: string;
  readonly canFollowUp: boolean;
  readonly canOpenEvidence: boolean;
  readonly owner: DisputeCaseOwner;
  /** Newest first; null when they cannot be opened now. */
  readonly notes: readonly DisputeCaseNote[] | null;
  readonly evidence: {
    readonly order: { readonly state: EvidenceState; readonly paidAt: string | null };
    /** Null when the order cannot be read. */
    readonly delivery: readonly DeliveryCheck[] | null;
    readonly emails: {
      readonly state: EvidenceState;
      readonly count: number;
      readonly lastSentAt: string | null;
    };
    readonly answers: readonly AnswerCheck[];
  };
}

export interface OwnerCandidates {
  readonly admins: readonly {
    readonly accountId: string;
    readonly name: string | null;
    readonly isYou: boolean;
  }[];
}

export const TOTAL_PERIODS = ['30d', '90d', '12m', 'all'] as const;
export type TotalPeriod = (typeof TOTAL_PERIODS)[number];

export interface DisputeTotalsAnswer {
  readonly period: string;
  readonly won: number;
  readonly lost: number;
  /** Basis points; null when no case was won or lost. */
  readonly winRateBps: number | null;
  readonly amountLost: readonly DisputeMoney[];
}

export const EVIDENCE_GAPS = [
  'buyer-hidden',
  'buyer',
  'payment',
  'delivery',
  'courier-record',
  'emails',
  'seller-answer',
] as const;
export type EvidenceGap = (typeof EVIDENCE_GAPS)[number];

export const EMAIL_KINDS = [
  'confirmation',
  'accepted',
  'ready',
  'shipped',
  'refund',
  'cancelled',
] as const;

export interface EvidencePack {
  readonly preparedAt: string;
  readonly dispute: {
    readonly disputeId: string;
    readonly providerDisputeId: string;
    readonly reason: string;
    readonly amount: DisputeMoney;
    readonly openedAt: string;
    readonly evidenceDueBy: string | null;
  };
  readonly receipt: {
    readonly orderId: string;
    readonly reference: string;
    readonly placedAt: string;
    readonly paidAt: string | null;
    readonly total: DisputeMoney;
    readonly tax: DisputeMoney | null;
    readonly storeCredit: DisputeMoney;
    readonly cardAmount: DisputeMoney;
    readonly stores: readonly {
      readonly reference: string;
      readonly storeName: string | null;
      readonly lines: readonly {
        readonly productName: string | null;
        readonly variantLabel: string | null;
        readonly quantity: number;
        readonly unitPrice: DisputeMoney;
        readonly discount: DisputeMoney;
        readonly amount: DisputeMoney;
      }[];
      readonly shipping: DisputeMoney;
      readonly shippingDiscount: DisputeMoney;
      readonly tax: DisputeMoney | null;
      readonly total: DisputeMoney;
    }[];
    readonly refunds: readonly {
      readonly amount: DisputeMoney;
      readonly settledAt: string | null;
    }[];
  };
  readonly buyer: {
    readonly displayName: string | null;
    readonly email: string | null;
    readonly address: {
      readonly recipient: string;
      readonly line1: string;
      readonly line2: string | null;
      readonly suburb: string;
      readonly region: string | null;
      readonly postcode: string;
      readonly countryCode: string;
    } | null;
  } | null;
  readonly deliveries: readonly {
    readonly reference: string;
    readonly storeName: string | null;
    readonly deliveryMethod: string;
    readonly carrier: string | null;
    readonly trackingRef: string | null;
    readonly shippedAt: string | null;
    readonly deliveredAt: string | null;
    readonly courier: {
      readonly fleet: string;
      readonly reference: string;
      readonly proofOfDelivery: boolean;
      readonly bookedAt: string;
      readonly updatedAt: string;
    } | null;
  }[];
  readonly emails: readonly {
    readonly kind: string;
    readonly reference: string | null;
    readonly sentAt: string;
  }[];
  readonly sellerAnswers: readonly {
    readonly reference: string;
    readonly storeName: string | null;
    readonly text: string;
    readonly recordedAt: string;
  }[];
  readonly gaps: readonly string[];
}
