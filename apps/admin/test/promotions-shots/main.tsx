import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ReviewQueueView } from '../../src/catalog/review-queue-view.tsx';
import { NewPromotion } from '../../src/promotions/form/new-promotion.tsx';
import { PromotionFormPage } from '../../src/promotions/form/promotion-form-page.tsx';
import {
  emptyForm,
  formOf,
  type FormOptions,
  type FormType,
} from '../../src/promotions/form/promotion-form.ts';
import { PromotionPage } from '../../src/promotions/promotion-page.tsx';
import { PromotionsView } from '../../src/promotions/promotions-view.tsx';
import type { ReviewDetail, ReviewRow } from '../../src/promotions/review/types.ts';
import type { PromotionDetail, PromotionRow } from '../../src/promotions/types.ts';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'list';
const viewer = scenario === 'viewer';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const kuraby = { id: id(501), storeName: 'Kuraby Fresh Halal' };
const sunnybank = { id: id(502), storeName: 'Sunnybank Bakery' };

const money = (funding: 'PLATFORM' | 'SELLER' | 'CO_FUNDED', spent: string, budget?: number) => {
  const percent = budget === undefined ? 0 : Math.min(100, Math.floor((+spent * 100) / budget));
  return {
    funding,
    currency: 'AUD',
    budgetMinor: budget === undefined ? null : String(budget),
    spentMinor: spent,
    budgetUse:
      budget === undefined
        ? null
        : {
            percent,
            level:
              percent >= 100
                ? ('used-up' as const)
                : percent >= 80
                  ? ('warning' as const)
                  : ('ok' as const),
          },
  };
};
const row = (n: number, patch: Partial<PromotionRow>): PromotionRow => ({
  id: id(n),
  name: '',
  code: null,
  type: 'CART_DISCOUNT',
  status: 'ACTIVE',
  pausedBy: null,
  testMode: false,
  seller: null,
  openReviewId: null,
  startsAt: '2026-10-31T14:00:00Z',
  endsAt: '2026-11-30T13:59:00Z',
  usesCount: 0,
  createdAt: '2026-10-28T02:00:00Z',
  money: money('PLATFORM', '0'),
  ...patch,
});
const ROWS: readonly PromotionRow[] = [
  row(1, {
    name: 'Spring 15% off',
    code: 'SPRING15',
    type: 'CART_CODE',
    testMode: true,
    usesCount: 312,
    money: money('PLATFORM', '168040', 200000),
  }),
  row(2, {
    name: 'Local Produce Week',
    type: 'CO_FUNDED_CAMPAIGN',
    status: 'SCHEDULED',
    testMode: true,
    money: money('CO_FUNDED', '0', 500000),
  }),
  row(3, {
    name: 'Organic honey 20% off',
    type: 'SELLER_SALE',
    status: 'PENDING_APPROVAL',
    seller: kuraby,
    openReviewId: id(801),
    endsAt: null,
    money: money('SELLER', '0'),
  }),
  row(4, {
    name: 'Free delivery over A$50',
    type: 'FREE_SHIPPING',
    status: 'BUDGET_USED_UP',
    testMode: true,
    endsAt: null,
    usesCount: 1204,
    money: money('PLATFORM', '300000', 300000),
  }),
  row(5, {
    name: 'Buy 2 bread, 3rd free',
    type: 'BUY_X_GET_Y',
    status: 'PAUSED',
    pausedBy: 'ADMIN',
    seller: sunnybank,
    usesCount: 27,
    money: money('SELLER', '16200'),
  }),
  row(6, {
    name: 'Newsletter codes, spring issue',
    type: 'BATCH_CODE',
    testMode: true,
    usesCount: 96,
    money: money('PLATFORM', '48000', 150000),
  }),
];
const shownRows = viewer
  ? ROWS.map((item) => ({
      ...item,
      money: null,
      status: item.status === 'BUDGET_USED_UP' ? ('ACTIVE' as const) : item.status,
    }))
  : scenario === 'empty'
    ? []
    : ROWS;

const base: PromotionDetail = {
  id: id(1),
  type: 'CART_CODE',
  name: 'Spring 15% off',
  code: 'SPRING15',
  displayStatus: 'ACTIVE',
  pausedBy: null,
  testMode: true,
  specialCampaign: false,
  funding: 'PLATFORM',
  platformSplitBps: null,
  seller: null,
  openReviewId: null,
  openApproval: null,
  rejection: null,
  combinable: true,
  startsAt: '2026-10-31T14:00:00Z',
  endsAt: '2026-11-30T13:59:00Z',
  createdAt: '2026-10-28T02:00:00Z',
  updatedAt: '2026-10-28T02:00:00Z',
  currency: 'AUD',
  reward: { kind: 'PERCENT', bps: 1500, amountMinor: null },
  minSpendMinor: '6000',
  capMinor: '3000',
  maxPerOrderMinor: null,
  budgetMinor: '200000',
  budgetUse: { percent: 84, level: 'warning' },
  maxTotalUses: null,
  maxUsesPerCustomer: 1,
  hours: { weekdays: [2, 5], from: '18:00', until: '21:00', timeZone: 'Australia/Brisbane' },
  productIds: [],
  categoryIds: [],
  brandIds: [],
  collectionIds: [],
  sellerIds: [],
  zones: [],
  tiers: [],
  buyQty: null,
  getQty: null,
  giftProductId: null,
  groupQty: null,
  bundleItems: [],
  maxRepeatsPerOrder: null,
  flash: null,
  segment: null,
  refereeRewardMinor: null,
  usage: {
    usesCount: 312,
    spentMinor: '168040',
    sellerShareMinor: '0',
    platformShareMinor: '168040',
  },
};
const PAGES: Readonly<Record<string, { promotion: PromotionDetail; tab?: string }>> = {
  page: { promotion: base },
  activity: { promotion: base, tab: 'activity' },
  seller: {
    promotion: {
      ...base,
      type: 'BUY_X_GET_Y',
      name: 'Buy 2 bread, 3rd free',
      code: null,
      displayStatus: 'PAUSED',
      pausedBy: 'ADMIN',
      testMode: false,
      funding: 'SELLER',
      seller: sunnybank,
      reward: { kind: 'PERCENT', bps: 10000, amountMinor: null },
      buyQty: 2,
      getQty: 1,
      minSpendMinor: null,
      capMinor: null,
      productIds: [id(1), id(2), id(3), id(4)],
      budgetMinor: null,
      budgetUse: null,
      usage: {
        usesCount: 27,
        spentMinor: '16200',
        sellerShareMinor: '16200',
        platformShareMinor: '0',
      },
    },
  },
  'near-expiry': {
    promotion: {
      ...base,
      type: 'FLASH_SALE',
      name: 'Last yoghurts of the week',
      code: null,
      testMode: false,
      funding: 'SELLER',
      seller: sunnybank,
      reward: { kind: 'PERCENT', bps: 4000, amountMinor: null },
      minSpendMinor: null,
      capMinor: null,
      budgetMinor: null,
      budgetUse: null,
      hours: null,
      productIds: [id(1)],
      flash: {
        unitLimit: 20,
        timeZone: 'Australia/Brisbane',
        packDate: { kind: 'USE_BY', date: '2026-11-30' },
      },
    },
  },
  'new-customers': {
    promotion: {
      ...base,
      type: 'CUSTOMER_GROUP',
      name: 'Welcome to Sunnybank',
      code: null,
      testMode: false,
      funding: 'SELLER',
      seller: sunnybank,
      budgetMinor: null,
      budgetUse: null,
      hours: null,
      segment: { kind: 'SELLER_NEW', minDaysSinceLastOrder: null, groupId: null },
    },
  },
  waiting: {
    promotion: {
      ...base,
      displayStatus: 'PENDING_APPROVAL',
      testMode: false,
      openApproval: {
        id: id(802),
        worthMinor: '3000',
        limitMinor: '2000',
        togetherMinor: '3000',
        togetherLimitMinor: '20000',
        raisedBudgetMinor: null,
        requestedAt: '2026-10-31T14:00:00Z',
        requestedByLabel: 'Amina Yusuf',
        isOwnRequest: false,
      },
    },
  },
  raised: {
    promotion: {
      ...base,
      testMode: false,
      openApproval: {
        id: id(803),
        worthMinor: '1500',
        limitMinor: '2000',
        togetherMinor: '21500',
        togetherLimitMinor: '20000',
        raisedBudgetMinor: '400000',
        requestedAt: '2026-10-31T14:00:00Z',
        requestedByLabel: 'Amina Yusuf',
        isOwnRequest: false,
      },
    },
  },
  rejected: {
    promotion: {
      ...base,
      type: 'SELLER_SALE',
      name: 'Dates half price',
      code: null,
      displayStatus: 'REJECTED',
      testMode: false,
      funding: 'SELLER',
      seller: kuraby,
      reward: { kind: 'PERCENT', bps: 5000, amountMinor: null },
      minSpendMinor: null,
      capMinor: null,
      budgetMinor: null,
      budgetUse: null,
      usage: { usesCount: 0, spentMinor: '0', sellerShareMinor: '0', platformShareMinor: '0' },
      rejection: {
        reason: 'MISLEADING',
        note: 'The price before the discount was never charged. Please use the usual price.',
      },
    },
  },
  codes: { promotion: { ...base, type: 'BATCH_CODE', code: null }, tab: 'codes' },
  campaign: {
    promotion: {
      ...base,
      type: 'CO_FUNDED_CAMPAIGN',
      name: 'Local Produce Week',
      code: null,
      funding: 'CO_FUNDED',
      platformSplitBps: 5000,
    },
    tab: 'sellers',
  },
};

const reviewed = (
  n: number,
  name: string,
  reason: ReviewRow['review']['reason'],
  patch: Partial<ReviewRow['promotion']>,
  more: Partial<ReviewRow> = {},
): ReviewRow => ({
  review: {
    id: id(800 + n),
    reason,
    status: 'OPEN',
    openedAt: `2026-11-1${String(n)}T01:00:00Z`,
    decidedAt: null,
    rejection: null,
  },
  promotion: {
    ...base,
    id: id(n),
    type: 'SELLER_SALE',
    name,
    code: null,
    testMode: false,
    funding: 'SELLER',
    minSpendMinor: null,
    capMinor: null,
    budgetMinor: null,
    budgetUse: null,
    maxUsesPerCustomer: null,
    productIds: [id(1), id(2)],
    startsAt: '2026-11-13T14:00:00Z',
    endsAt: null,
    usage: { usesCount: 0, spentMinor: '0', sellerShareMinor: '0', platformShareMinor: '0' },
    updatedAt: '2026-11-12T01:00:00.000Z',
    ...patch,
  },
  displayStatus: 'PENDING_APPROVAL',
  seller: kuraby,
  ...more,
});
const REVIEWS: readonly ReviewRow[] = [
  reviewed(1, 'Organic honey 20% off', 'NEW_SELLER', {
    reward: { kind: 'PERCENT', bps: 2000, amountMinor: null },
  }),
  reviewed(
    2,
    'Buy 2 bread, 3rd free',
    'POST_REVIEW',
    {
      type: 'BUY_X_GET_Y',
      reward: { kind: 'PERCENT', bps: 10000, amountMinor: null },
      buyQty: 2,
      getQty: 1,
    },
    { displayStatus: 'ACTIVE', seller: sunnybank },
  ),
  reviewed(3, 'End of season: everything in the store 70% off', 'HIGH_DISCOUNT', {
    type: 'CART_DISCOUNT',
    reward: { kind: 'PERCENT', bps: 7000, amountMinor: null },
    productIds: [],
    minSpendMinor: '3000',
  }),
];
if (scenario === 'reviews-decided') {
  const [first] = REVIEWS;
  (REVIEWS as ReviewRow[])[0] = {
    ...first!,
    displayStatus: 'REJECTED',
    review: {
      ...first!.review,
      status: 'REJECTED',
      decidedAt: '2026-11-13T02:00:00Z',
      rejection: {
        reason: 'MISLEADING',
        note: 'The price before the discount was never charged.\nPlease use the usual price.',
      },
    },
  };
}
const reviewDetail = (entry: ReviewRow): ReviewDetail => ({
  ...entry,
  products:
    entry.promotion.productIds.length === 0
      ? []
      : [
          { id: id(1), name: 'Organic honey 500 g' },
          { id: id(2), name: 'Raw honeycomb 250 g' },
        ],
  history: {
    approved: 2,
    rejected: 1,
    latest: [
      {
        promotionId: id(31),
        name: 'Dates half price',
        status: 'REJECTED',
        openedAt: '2026-10-20T01:00:00Z',
        rejectionReason: 'MISLEADING',
      },
      {
        promotionId: id(32),
        name: 'Olive oil 10% off',
        status: 'APPROVED',
        openedAt: '2026-10-02T01:00:00Z',
        rejectionReason: null,
      },
    ],
  },
  sellerActiveSince: '2026-09-14T00:00:00Z',
});
const OPTIONS: FormOptions = {
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  testModeOnly: true,
  gifts: true,
  stepUpAboveMinor: '100000',
  sellerMaxDiscountBps: 7000,
  codeWarningBps: 1000,
  returningDays: 60,
  batchCodes: { maxPerBatch: 1000, maxPerPromotion: 10000 },
};
/** `?s=form&type=CART_CODE`, or `?s=edit` for the saved promotion. */
const formType = new URLSearchParams(window.location.search).get('type') as FormType | null;

const ANSWERS: Readonly<Record<string, unknown>> = {
  'promotions/admin/list': {
    items: shownRows,
    total: shownRows.length,
    page: 1,
    pageSize: 25,
    paging: 'pages',
    hasNext: false,
  },
  'promotions/admin/list/counts': {
    counts: viewer
      ? { all: 42, active: 18, scheduled: 5, paused: 3, ended: 12 }
      : scenario === 'empty'
        ? { all: 0, active: 0, scheduled: 0, paused: 0, 'needs-review': 0, ended: 0 }
        : { all: 42, active: 18, scheduled: 5, paused: 3, 'needs-review': 4, ended: 12 },
    budgetWarnings: viewer ? null : scenario === 'empty' ? 0 : 2,
    testMode: true,
  },
  'lists/admin/saved-filters': { items: [] },
  'promotions/admin/reviews/list': {
    items: scenario === 'reviews-empty' ? [] : REVIEWS,
    sellers: [kuraby, sunnybank],
    total: scenario === 'reviews-empty' ? 0 : REVIEWS.length,
    page: 1,
    pageSize: 25,
    paging: 'pages',
    hasNext: false,
  },
  'promotions/admin/reviews/list/counts': {
    counts:
      scenario === 'reviews-empty'
        ? { open: 0, approved: 0, rejected: 0, all: 0 }
        : { open: 3, approved: 21, rejected: 2, all: 26 },
  },
  ...Object.fromEntries(
    REVIEWS.map((entry) => [`promotions/admin/reviews/${entry.review.id}`, reviewDetail(entry)]),
  ),
  [`promotions/admin/promotions/${id(1)}/batch-codes`]: {
    promotionId: id(1),
    total: 500,
    used: 120,
    uses: 130,
    maxUses: 1000,
    maxPerPromotion: 10000,
    maxPerBatch: 1000,
  },
  'promotions/admin/preview-quote': {
    currency: 'AUD',
    applied: [
      {
        promotionId: id(1),
        amountMinor: '750',
        sellerShareMinor: '0',
        platformShareMinor: '750',
      },
    ],
    totals: { goodsGrossMinor: '5000', shippingGrossMinor: '0', payableMinor: '4250' },
    draft: { promotionId: id(1), limitedByCommission: true, commissionRateBps: 1500 },
  },
  'catalog/categories': {
    categories: [
      { id: id(601), parentId: null, name: 'Pantry', slug: 'pantry', inMenu: true },
      { id: id(602), parentId: id(601), name: 'Spices', slug: 'spices', inMenu: true },
      { id: id(603), parentId: null, name: 'Bakery', slug: 'bakery', inMenu: true },
    ],
  },
  'catalog/admin/brands': {
    items: [
      { id: id(611), name: 'Zar', status: 'active', logoImageId: null, productCount: 24 },
      { id: id(612), name: 'Crescent Farms', status: 'active', logoImageId: null, productCount: 8 },
    ],
    total: 2,
  },
  'storefront/admin/showcases': {
    items: [
      {
        id: id(621),
        content: 'product',
        internalName: 'Ramadan picks',
        status: 'live',
        sourceKind: 'chosen',
      },
    ],
    total: 1,
  },
  'sellers/admin/list': {
    items: [kuraby, sunnybank].map((seller) => ({ ...seller, sellerId: seller.id })),
    next: null,
  },
  [`promotions/admin/promotions/${id(1)}/sellers`]: {
    promotionId: id(1),
    platformSplitBps: 5000,
    liveCount: 1,
    members: [
      { sellerId: kuraby.id, optedInAt: '2026-11-02T01:30:00Z', withdrawnAt: null },
      {
        sellerId: sunnybank.id,
        optedInAt: '2026-11-01T05:00:00Z',
        withdrawnAt: '2026-11-04T03:00:00Z',
      },
    ],
  },
  [`promotions/admin/promotions/${id(1)}/activity`]: {
    items: [
      {
        id: id(903),
        at: '2026-11-12T03:10:00Z',
        kind: 'budget-changed',
        byDisplayName: 'Ali R.',
        byKind: 'member',
        changes: [
          {
            field: 'budget',
            before: { amount: '150000', currency: 'AUD' },
            after: { amount: '200000', currency: 'AUD' },
          },
        ],
      },
      {
        id: id(902),
        at: '2026-11-03T00:20:00Z',
        kind: 'edited',
        byDisplayName: 'Mina K.',
        byKind: 'member',
        changes: [
          { field: 'rewardBps', before: 1000, after: 1500 },
          { field: 'endsAt', before: null, after: '2026-11-30T13:59:00Z' },
          { field: 'combinable', before: false, after: true },
        ],
      },
      {
        id: id(901),
        at: '2026-10-28T02:00:00Z',
        kind: 'created',
        byDisplayName: 'Ali R.',
        byKind: 'member',
        changes: [],
      },
    ],
    next: id(901),
  },
};
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  // Every decision meets a promotion the seller changed meanwhile.
  if (init?.method === 'PUT') {
    return Promise.resolve(
      new Response(JSON.stringify({ code: 'promotions.invalid-state' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
    );
  }
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, 'http://x').pathname.replace(/^\/api\//, '');
  return Promise.resolve(
    new Response(JSON.stringify(ANSWERS[path] ?? {}), {
      headers: { 'content-type': 'application/json' },
    }),
  );
};

const page = PAGES[scenario];
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <main className="mx-auto max-w-7xl p-4">
      {scenario.startsWith('reviews') ? (
        <>
          <PageHeader title="Catalogue requests" className="mb-4" />
          <ReviewQueueView
            tab="promotion"
            paging="pages"
            accountId="a"
            marketId="AU"
            csrfToken="tok"
            zone="Australia/Brisbane"
            products
            promotions={{ open: scenario === 'reviews' ? 3 : 0 }}
            canOpenSellers
            ruleNames={{ products: true, brands: true, collections: true, customers: true }}
          />
        </>
      ) : scenario === 'form' || scenario === 'edit' ? (
        <PromotionFormPage
          initial={
            scenario === 'edit'
              ? formOf(base, OPTIONS)
              : emptyForm(formType ?? 'CART_CODE', OPTIONS, '2026-11-02T00:00:00Z')
          }
          saved={scenario === 'edit' ? base : null}
          options={OPTIONS}
          gates={{
            products: true,
            brands: true,
            collections: true,
            sellers: true,
            customers: true,
          }}
          csrfToken="tok"
        />
      ) : page === undefined ? (
        <>
          <PageHeader
            title="Promotions"
            className="mb-4"
            actions={viewer ? null : <NewPromotion />}
          />
          <PromotionsView
            manager={!viewer}
            canOpenSellers={!viewer}
            ruleNames={{ products: true, brands: true, collections: true, customers: true }}
            csrfToken="tok"
            paging="pages"
            accountId="a"
            marketId="AU"
            zone="Australia/Brisbane"
          />
        </>
      ) : (
        <PromotionPage
          initial={page.promotion}
          initialTab={page.tab}
          gates={{
            sellers: true,
            customers: true,
            orders: true,
            approve: true,
            products: true,
            brands: true,
            collections: true,
          }}
          csrfToken="tok"
          zone="Australia/Brisbane"
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
