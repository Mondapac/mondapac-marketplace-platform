import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { OrderDetail } from '../../src/orders/order-detail.tsx';
import type { AdminOrderDetail, SellerPart } from '../../src/orders/types.ts';
import { PayoutDetailView } from '../../src/payouts/payout-detail.tsx';
import { DisputeDetailView } from '../../src/disputes/dispute-detail.tsx';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';
import { ReviewView } from '../../src/certificates/review/review-view.tsx';
import { RequestView } from '../../src/certificates/requests/request-view.tsx';
import { PolicyView } from '../../src/certificates/type-registry/policy-view.tsx';
import { OffersList } from '../../src/catalog/review-lists.tsx';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const money = (amount: string) => ({ amount, currency: 'AUD' });
const line = (n: number, name: string, price: string) => ({
  lineId: id(100 + n),
  offerId: id(200 + n),
  variantId: id(300 + n),
  quantity: 1,
  unitPrice: money(price),
  lineAmount: money(price),
  discount: money('0'),
  taxInclusive: true,
  taxRateBps: 1000,
  tax: money('182'),
  productName: name,
  variantLabel: null,
});
const part = (n: number, store: string, over: Partial<SellerPart> = {}): SellerPart => ({
  sellerOrderId: id(10 + n),
  reference: `MP-7K3D-9QXA-${n}`,
  sellerId: id(900 + n),
  storeName: store,
  subtotal: money('4200'),
  shipping: money('990'),
  discount: money('0'),
  shippingDiscount: money('0'),
  shippingGross: money('990'),
  tax: money('382'),
  total: money('5190'),
  fulfilment: 'shipped',
  carrier: 'Uber Direct',
  trackingRef: 'del_8f3a',
  shippedAt: '2026-12-04T01:48:00.000Z',
  deliveredAt: null,
  deliveryMethod: 'same_day',
  deliveryWindowStart: null,
  deliveryWindowEnd: null,
  acceptedAt: '2026-12-04T01:05:00.000Z',
  readyAt: '2026-12-04T01:31:00.000Z',
  deliveryAttention: null,
  cancelledAt: null,
  lines: [line(n, n === 1 ? 'Lamb shoulder, 1 kg' : 'Medjool dates, 500 g', '4200')],
  ...over,
});

const order: AdminOrderDetail = {
  orderId: id(1),
  reference: 'MP-7K3D-9QXA',
  status: 'confirmed',
  cancelReason: null,
  paymentState: 'captured',
  total: money('5190'),
  tax: money('382'),
  createdAt: '2026-12-04T01:00:00.000Z',
  confirmedAt: '2026-12-04T01:02:00.000Z',
  cancelledAt: null,
  payBy: null,
  sellerOrders: [part(1, 'Al Noor Butchery', { fulfilment: 'ready', deliveryAttention: null })],
  accountId: id(500),
  customer: { displayName: 'Amira Haddad', email: 'amira@example.com' },
  paymentIntentId: 'pi_123',
  taxStrategyId: id(777),
  refunds: [],
  refundsEnabled: true,
};
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const dispute = {
  disputeId: id(801),
  orderId: id(1),
  orderReference: 'MP-7K3D-9QXA',
  providerDisputeId: 'dp_1ABC',
  amount: aud('12500'),
  status: 'needs_response',
  inquiry: false,
  closed: false,
  outcome: null,
  reason: 'product_not_received',
  evidenceDueBy: '2026-12-10T01:00:00.000Z',
  moneyState: 'withdrawn',
  bucket: 'decision-needed',
  needsReview: false,
  openedAt: '2026-12-01T01:00:00.000Z',
  sellerOrders: [
    {
      sellerOrderId: id(11),
      reference: 'MP-7K3D-9QXA-1',
      sellerId: id(900),
      storeName: 'Cedar Lane Halal Meats',
      sellerShare: aud('10000'),
      recoverableCap: aud('9000'),
      holdActive: true,
      decision: 'allowed',
      decided: null,
    },
    {
      sellerOrderId: id(12),
      reference: 'MP-7K3D-9QXA-2',
      sellerId: id(901),
      storeName: 'Sunnybank Butchery and Fine Foods of Greater Brisbane',
      sellerShare: aud('4000'),
      recoverableCap: aud('4000'),
      holdActive: false,
      decision: 'not-allowed',
      decided: {
        bearer: 'seller',
        amount: aud('4000'),
        reasonCode: 'no-delivery-proof',
        decidedBy: id(6),
        decidedByName: 'Dana Ali',
        decidedAt: '2026-12-05T01:00:00.000Z',
        reversal: {
          reasonCode: 'other',
          decidedBy: id(7),
          decidedByName: 'سارا محمدی',
          decidedAt: '2026-12-06T01:00:00.000Z',
        },
      },
    },
  ],
  timeline: [{ kind: 'opened', at: '2026-12-01T01:00:00.000Z', sellerOrderId: null }],
};
const payout = {
  payoutId: id(850),
  sellerId: id(900),
  storeName: 'Cedar Lane Halal Meats',
  state: 'approved',
  gross: aud('33000'),
  netted: aud('0'),
  transfer: aud('33000'),
  approvalMode: 'MANUAL',
  approvalReason: 'first-payout',
  slotAt: '2026-12-08T00:00:00.000Z',
  outcomeCode: null,
  createdAt: '2026-12-08T00:00:00.000Z',
  stateChangedAt: '2026-12-08T02:00:00.000Z',
  approval: {
    approvedBy: id(6),
    approvedByName: 'Dana Ali',
    approvedAt: '2026-12-08T02:00:00.000Z',
    approvedTransfer: aud('33000'),
  },
  items: [
    { sellerOrderId: id(11), orderId: id(1), reference: 'MP-7K3D-9QXA-1', amount: aud('20000') },
    { sellerOrderId: id(21), orderId: null, reference: null, amount: aud('13000') },
  ],
  accountReadiness: 'ready',
  lastBankChangeAt: null,
  limits: null,
};
const certPage = {
  certificate: {
    certificateId: id(601),
    sellerId: id(900),
    typeCode: 'halal',
    status: 'awaiting-review',
    version: 4,
    createdAt: '2026-11-01T00:00:00.000Z',
  },
  submission: {
    submissionId: id(602),
    submissionNo: 2,
    kind: 'resubmission',
    pending: true,
    verificationMode: 'THIRD_PARTY_DOCUMENT',
    requiresDocument: true,
    requiresExpiry: true,
    issuer: { issuerId: 'i1', displayName: 'Halal Authority', state: 'active' },
    certificateNumber: 'HC-123',
    issueDate: '2026-01-01',
    expiryDate: '2027-01-01',
    selfDeclared: null,
    selfDeclarationNote: null,
    submittedZone: 'Australia/Brisbane',
    submittedAt: '2026-11-09T01:00:00.000Z',
  },
  documents: [{ position: 0, mediaType: 'application/pdf', byteSize: 1258291, pageCount: 2 }],
  checks: [
    { code: 'legibility-language', required: true, result: null, recordedAt: null },
    { code: 'tampering', required: false, result: 'done', recordedAt: '2026-11-09T02:00:00.000Z' },
  ],
  scope: null,
  confirmation: null,
  reasons: { 'changes-requested': [], declined: [] },
  duplicateHints: [],
  business: { status: 'ok', businessName: 'Acme Pty Ltd', storeName: 'Acme Store' },
  history: [],
  decision: null,
};
const request = {
  issuerRequestId: id(701),
  version: 2,
  state: 'open',
  typeCode: 'halal',
  sellerId: id(900),
  storeName: 'Logan Road Grocer',
  typedIssuerName: 'Brisbane Halal Board',
  documents: [{ position: 0, mediaType: 'application/pdf', byteSize: 1258291, pageCount: 2 }],
  createdAt: '2026-11-09T01:00:00.000Z',
  answer: null,
  activeIssuers: [{ issuerId: id(1), displayName: 'Halal Authority' }],
  reasons: [{ code: 'not-an-issuer', label: 'This is not a certificate issuer.' }],
};
const MEAT = id(11);
const policy = {
  typeId: id(1),
  typeCode: 'halal',
  defaultBasis: 'SELLER_REQUIRED',
  version: 4,
  published: {
    revisionNo: 2,
    createdAt: '2026-11-01T01:00:00.000Z',
    rows: [
      { selector: 'platform-category', categoryId: MEAT, basis: 'SELLER_REQUIRED' },
      { selector: 'platform-category', categoryId: id(99), basis: 'SELLER_REQUIRED' },
    ],
    reason: { state: 'given', text: 'first rules' },
  },
  pendingRevision: null,
  history: [],
  review: { reviewed: false, risk: 'high' },
};

const which = new URLSearchParams(location.search).get('page') ?? 'order';
const noop = () => undefined;
const body = () => {
  switch (which) {
    case 'payout':
      return (
        <StepUpProvider>
          <PayoutDetailView
            initial={payout as never}
            zone="Australia/Brisbane"
            canApprove
            canOpenOrders
            canOpenSellers
            accountId={id(5)}
            csrfToken="t"
          />
        </StepUpProvider>
      );
    case 'dispute':
      return (
        <StepUpProvider>
          <DisputeDetailView
            initial={dispute as never}
            initialWork={null}
            zone="Australia/Brisbane"
            canDecide
            canOpenOrders
            canOpenSellers
            accountId={id(5)}
            csrfToken="t"
          />
        </StepUpProvider>
      );
    case 'review':
      return (
        <ReviewView page={certPage as never} typeName="Halal" canReview canDecide csrfToken="t" />
      );
    case 'request':
      return <RequestView request={request as never} typeName="Halal" canAnswer csrfToken="t" />;
    case 'policy':
      return (
        <PolicyView
          policy={policy as never}
          categories={[{ id: MEAT, name: 'Meat', depth: 0 }]}
          categoriesLoaded
          canEdit
          csrfToken="c"
        />
      );
    case 'offers':
      return (
        <OffersList
          paging="pages"
          accountId={id(5)}
          marketId="AU"
          csrfToken="t"
          zone="Australia/Brisbane"
          onTotals={noop}
        />
      );
    default:
      return (
        <OrderDetail
          order={order}
          canViewCustomer
          canRefund={false}
          canNote={false}
          notes={[]}
          delivery={{ available: false, parts: [] }}
          csrfToken="csrf"
        />
      );
  }
};
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <div className="mx-auto max-w-6xl p-4">{body()}</div>
  </NextIntlClientProvider>,
);
