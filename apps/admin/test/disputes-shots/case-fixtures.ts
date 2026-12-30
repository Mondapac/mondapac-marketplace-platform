// The case page and the evidence pack of the screenshots: made-up people, stores and orders.
import type { DisputeCaseWork, EvidencePack } from '../../src/disputes/case-types.ts';
import type { DisputeDetail } from '../../src/disputes/types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const FIRST = 'Cedar Lane Halal Meats';
const SECOND = 'Sunnybank Butchery and Fine Foods of Greater Brisbane';

export const CASE = id(700);
export const detail: DisputeDetail = {
  disputeId: CASE,
  orderId: id(500),
  orderReference: 'MP-7K3D-9QXA',
  providerDisputeId: 'dp_1ABCdefGHIjkl',
  amount: aud('18450'),
  status: 'needs_response',
  inquiry: false,
  closed: false,
  outcome: null,
  reason: 'product_not_received',
  evidenceDueBy: '2027-01-08T10:00:00Z',
  moneyState: 'withdrawn',
  bucket: 'needs-response',
  needsReview: false,
  openedAt: '2026-12-20T01:30:00Z',
  sellerOrders: [FIRST, SECOND].map((storeName, n) => ({
    sellerOrderId: id(600 + n),
    reference: `MP-7K3D-9QXA-${n + 1}`,
    sellerId: id(300 + n),
    storeName,
    sellerShare: aud('7600'),
    recoverableCap: aud('7600'),
    holdActive: true,
    decision: 'not-allowed' as const,
    decided: null,
  })),
  timeline: [
    { kind: 'opened', at: '2026-12-20T01:30:00Z', sellerOrderId: null },
    { kind: 'funds-withdrawn', at: '2026-12-20T01:31:00Z', sellerOrderId: null },
  ],
  owner: null,
} as DisputeDetail;

export const work: DisputeCaseWork = {
  disputeId: CASE,
  canFollowUp: true,
  canOpenEvidence: true,
  owner: { accountId: id(901), name: 'Dana Ali', isYou: false, version: 2 },
  notes: [
    {
      noteId: id(801),
      body: 'The buyer wrote that the parcel was left at the wrong door.\nAsked the courier for the photo.',
      authorName: 'Dana Ali',
      byYou: false,
      createdAt: '2026-12-22T03:10:00Z',
    },
    {
      noteId: id(802),
      body: 'Called the first store, they will send the packing slip.',
      authorName: null,
      byYou: true,
      createdAt: '2026-12-21T05:00:00Z',
    },
  ],
  evidence: {
    order: { state: 'ready', paidAt: '2026-12-10T02:00:00Z' },
    delivery: [
      {
        sellerOrderId: id(600),
        reference: 'MP-7K3D-9QXA-1',
        storeName: FIRST,
        state: 'ready',
        pickup: false,
        shippedAt: '2026-12-11T02:00:00Z',
        deliveredAt: '2026-12-11T04:20:00Z',
        hasTracking: true,
        hasCourierRecord: true,
      },
      {
        sellerOrderId: id(601),
        reference: 'MP-7K3D-9QXA-2',
        storeName: SECOND,
        state: 'missing',
        pickup: false,
        shippedAt: '2026-12-11T02:00:00Z',
        deliveredAt: null,
        hasTracking: false,
        hasCourierRecord: false,
      },
    ],
    emails: { state: 'ready', count: 4, lastSentAt: '2026-12-11T04:21:00Z' },
    answers: [
      {
        sellerOrderId: id(600),
        reference: 'MP-7K3D-9QXA-1',
        sellerId: id(300),
        storeName: FIRST,
        state: 'ready',
        recordedAt: '2026-12-22T01:00:00Z',
        body: 'We packed the order on 11 December and handed two bags to the courier at noon.',
        askedAt: '2026-12-20T01:31:00Z',
        remindedAt: null,
        remindAgainAt: null,
        canRemind: false,
        canRecord: true,
      },
      {
        sellerOrderId: id(601),
        reference: 'MP-7K3D-9QXA-2',
        sellerId: id(301),
        storeName: SECOND,
        state: 'missing',
        recordedAt: null,
        body: null,
        askedAt: '2026-12-20T01:31:00Z',
        remindedAt: null,
        remindAgainAt: null,
        canRemind: true,
        canRecord: true,
      },
    ],
  },
};

const line = (
  productName: string,
  variantLabel: string | null,
  quantity: number,
  each: number,
) => ({
  productName,
  variantLabel,
  quantity,
  unitPrice: aud(String(each)),
  discount: aud('0'),
  amount: aud(String(each * quantity)),
});
export const pack: EvidencePack = {
  preparedAt: '2026-12-27T02:00:00Z',
  dispute: {
    disputeId: CASE,
    providerDisputeId: 'dp_1ABCdefGHIjkl',
    reason: 'product_not_received',
    amount: aud('18450'),
    openedAt: '2026-12-20T01:30:00Z',
    evidenceDueBy: '2027-01-08T10:00:00Z',
  },
  receipt: {
    orderId: id(500),
    reference: 'MP-7K3D-9QXA',
    placedAt: '2026-12-10T01:58:00Z',
    paidAt: '2026-12-10T02:00:00Z',
    total: aud('18450'),
    tax: aud('0'),
    storeCredit: aud('0'),
    cardAmount: aud('18450'),
    stores: [
      {
        reference: 'MP-7K3D-9QXA-1',
        storeName: FIRST,
        lines: [
          line('Lamb shoulder, bone in', '2 kg', 2, 3850),
          line('Beef mince', '1 kg', 1, 1650),
        ],
        shipping: aud('950'),
        shippingDiscount: aud('0'),
        tax: aud('0'),
        total: aud('10300'),
      },
      {
        reference: 'MP-7K3D-9QXA-2',
        storeName: SECOND,
        lines: [line('Chicken thigh fillets', '1 kg', 4, 1800)],
        shipping: aud('950'),
        shippingDiscount: aud('0'),
        tax: aud('0'),
        total: aud('8150'),
      },
    ],
    refunds: [],
  },
  buyer: {
    displayName: 'Sam Example',
    email: 'sam@example.test',
    address: {
      recipient: 'Sam Example',
      line1: '1 Test Street',
      line2: 'Unit 4',
      suburb: 'Sunnybank',
      region: 'QLD',
      postcode: '4109',
      countryCode: 'AU',
    },
  },
  deliveries: [
    {
      reference: 'MP-7K3D-9QXA-1',
      storeName: FIRST,
      deliveryMethod: 'same_day',
      carrier: 'Uber Direct',
      trackingRef: 'TRK-448812',
      shippedAt: '2026-12-11T02:00:00Z',
      deliveredAt: '2026-12-11T04:20:00Z',
      courier: {
        fleet: 'uber_direct',
        reference: 'del_9f31c2',
        proofOfDelivery: true,
        bookedAt: '2026-12-11T01:40:00Z',
        updatedAt: '2026-12-11T04:20:00Z',
      },
    },
  ],
  emails: [
    { kind: 'confirmation', reference: null, sentAt: '2026-12-10T02:01:00Z' },
    { kind: 'shipped', reference: 'MP-7K3D-9QXA-1', sentAt: '2026-12-11T02:01:00Z' },
  ],
  sellerAnswers: [
    {
      reference: 'MP-7K3D-9QXA-1',
      storeName: FIRST,
      text: 'We packed the order on 11 December and handed two bags to the courier at noon.',
      recordedAt: '2026-12-22T01:00:00Z',
    },
  ],
  gaps: ['delivery', 'seller-answer'],
};
