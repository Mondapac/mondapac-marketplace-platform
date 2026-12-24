import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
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
  productIds: [],
  categoryIds: [],
  brandIds: [],
  collectionIds: [],
  sellerIds: [],
  zones: [],
  tiers: [],
  buyQty: null,
  getQty: null,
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

const OPTIONS: FormOptions = {
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  testModeOnly: true,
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
  [`promotions/admin/promotions/${id(1)}/batch-codes`]: {
    promotionId: id(1),
    total: 500,
    used: 120,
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
globalThis.fetch = (input: RequestInfo | URL) => {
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
      {scenario === 'form' || scenario === 'edit' ? (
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
          gates={{ sellers: true, customers: true, orders: true }}
          csrfToken="tok"
          zone="Australia/Brisbane"
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
