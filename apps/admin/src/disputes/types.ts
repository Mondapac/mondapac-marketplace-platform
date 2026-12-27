// Answers of GET commission-payouts/admin/disputes[/:id] and the decision route (package 8b).

export const VIEW_PERMISSION = 'commission-payouts.dispute.view';
export const ATTRIBUTE_PERMISSION = 'commission-payouts.dispute.attribute';

/**
 * Where a case is opened in Stripe's Dashboard. Stripe keeps live and test cases on separate pages;
 * the API says which mode the platform runs in (`providerMode`).
 */
export const stripeDisputeHref = (
  detail: Pick<DisputeDetail, 'providerDisputeId' | 'providerMode'>,
): string =>
  `https://dashboard.stripe.com/${detail.providerMode === 'live' ? '' : 'test/'}disputes/${encodeURIComponent(detail.providerDisputeId)}`;

export const BUCKETS = [
  'needs-response',
  'decision-needed',
  'under-review',
  'won',
  'closed',
] as const;
export type Bucket = (typeof BUCKETS)[number];

export const REASON_CODES = [
  'no-delivery-proof',
  'not-as-described',
  'card-fraud-not-seller',
  'other',
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export interface DisputeMoney {
  /** Minor units, as a string. */
  readonly amountMinor: string;
  readonly currency: string;
}

export interface DisputeRow {
  readonly disputeId: string;
  readonly orderId: string;
  /** `MP-7K3D-9QXA`; null when the admin may not see orders or it could not be read. */
  readonly orderReference: string | null;
  readonly sellers: readonly { readonly sellerId: string; readonly storeName: string | null }[];
  readonly reason: string;
  readonly moneyState: string;
  readonly status: string;
  readonly bucket: string;
  readonly evidenceDueBy: string | null;
  readonly amount: DisputeMoney;
  readonly openedAt: string;
  /** The admin who looks after the case; null without one. */
  readonly owner: { readonly accountId: string; readonly name: string | null } | null;
}

export interface DisputeDecided {
  readonly bearer: 'platform' | 'seller';
  readonly amount: DisputeMoney | null;
  readonly reasonCode: string;
  readonly decidedBy: string;
  readonly decidedByName: string | null;
  readonly decidedAt: string;
  readonly reversal: {
    readonly reasonCode: string;
    readonly decidedBy: string;
    readonly decidedByName: string | null;
    readonly decidedAt: string;
  } | null;
}

export interface DisputeSellerOrder {
  readonly sellerOrderId: string;
  /** `MP-7K3D-9QXA-2`; null like the order's. */
  readonly reference: string | null;
  readonly sellerId: string;
  readonly storeName: string | null;
  readonly sellerShare: DisputeMoney;
  readonly recoverableCap: DisputeMoney;
  readonly holdActive: boolean;
  readonly decision: 'allowed' | 'reversal-allowed' | 'not-allowed';
  readonly decided: DisputeDecided | null;
}

export interface DisputeTimelineEntry {
  readonly kind: string;
  readonly at: string;
  readonly sellerOrderId: string | null;
}

export interface DisputeDetail {
  readonly disputeId: string;
  readonly orderId: string;
  readonly orderReference: string | null;
  readonly providerDisputeId: string;
  /** The mode of Stripe the platform runs in; an API from before accounting PR 0.3 sends none. */
  readonly providerMode?: 'test' | 'live';
  readonly amount: DisputeMoney;
  readonly status: string;
  readonly inquiry: boolean;
  readonly closed: boolean;
  readonly outcome: 'won' | 'lost' | null;
  readonly reason: string;
  readonly evidenceDueBy: string | null;
  readonly moneyState: string;
  readonly bucket: string;
  readonly needsReview: boolean;
  readonly openedAt: string;
  readonly sellerOrders: readonly DisputeSellerOrder[];
  readonly timeline: readonly DisputeTimelineEntry[];
}

export interface DecisionBody {
  readonly bearer: 'platform' | 'seller';
  readonly amountMinor?: string;
  readonly reasonCode: ReasonCode;
}
