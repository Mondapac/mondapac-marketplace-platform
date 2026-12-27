import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { DiscountPage } from '../../src/discounts/discount-page.tsx';
import { DiscountsView } from '../../src/discounts/discounts-view.tsx';
import { DiscountFormPage } from '../../src/discounts/form/discount-form-page.tsx';
import { emptyForm, formOf, type FormType } from '../../src/discounts/form/discount-form.ts';
import { NewDiscount } from '../../src/discounts/form/new-discount.tsx';
import type { DiscountDetail, DiscountRow, FormOptions } from '../../src/discounts/types.ts';

const params = new URLSearchParams(window.location.search);
const scenario = params.get('s') ?? 'list';
const ZONE = 'Australia/Brisbane';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const row = (n: number, patch: Partial<DiscountRow>): DiscountRow => ({
  id: id(n),
  name: '',
  code: null,
  type: 'CART_DISCOUNT',
  segmentKind: null,
  packDate: null,
  status: 'ACTIVE',
  pausedBy: null,
  startsAt: '2026-11-30T14:00:00Z',
  endsAt: '2026-12-31T13:59:00Z',
  usesCount: 0,
  createdAt: '2026-11-28T02:00:00Z',
  currency: 'AUD',
  budgetMinor: null,
  spentMinor: '0',
  budgetUse: null,
  ...patch,
});
const ROWS: readonly DiscountRow[] = [
  row(1, {
    name: 'Spring 15% off',
    code: 'SPRING15',
    type: 'CART_CODE',
    usesCount: 312,
    budgetMinor: '200000',
    spentMinor: '168040',
    budgetUse: { percent: 84, level: 'warning' },
  }),
  row(2, {
    name: 'Honey sale',
    type: 'SELLER_SALE',
    status: 'PENDING_APPROVAL',
    endsAt: null,
  }),
  row(3, {
    name: 'Buy 2 bread, 3rd free',
    type: 'BUY_X_GET_Y',
    status: 'PAUSED',
    pausedBy: 'ADMIN',
    usesCount: 27,
    spentMinor: '16200',
  }),
  row(4, {
    name: 'Honey and dates set',
    type: 'BUNDLE',
    usesCount: 41,
    budgetMinor: '50000',
    spentMinor: '16400',
    budgetUse: { percent: 32, level: 'ok' },
  }),
  row(5, {
    name: 'Weekend flash sale',
    type: 'FLASH_SALE',
    status: 'BUDGET_USED_UP',
    usesCount: 120,
    budgetMinor: '30000',
    spentMinor: '30000',
    budgetUse: { percent: 100, level: 'used-up' },
  }),
  row(6, { name: 'Follower thank you', type: 'STORE_FOLLOWER', status: 'SCHEDULED' }),
];
const PRODUCTS = [
  [201, 'Raw honey 500 g', 'HONEY-500'],
  [202, 'Medjool dates 1 kg', 'DATES-1KG'],
  [203, 'Extra virgin olive oil 1 L', 'OIL-1L'],
] as const;

const base: DiscountDetail = {
  id: id(1),
  type: 'CART_CODE',
  name: 'Spring 15% off',
  code: 'SPRING15',
  displayStatus: 'ACTIVE',
  pausedBy: null,
  rejection: null,
  combinable: true,
  startsAt: '2026-11-30T14:00:00Z',
  endsAt: '2026-12-31T13:59:00Z',
  createdAt: '2026-11-28T02:00:00Z',
  updatedAt: '2026-11-28T02:00:00Z',
  currency: 'AUD',
  reward: { kind: 'PERCENT', bps: 1500, amountMinor: null },
  minSpendMinor: '6000',
  capMinor: null,
  maxPerOrderMinor: '3000',
  budgetMinor: '200000',
  budgetUse: { percent: 84, level: 'warning' },
  maxTotalUses: null,
  maxUsesPerCustomer: 1,
  hours: { weekdays: [2, 5], from: '18:00', until: '21:00', timeZone: 'Australia/Brisbane' },
  productIds: [],
  categoryIds: [],
  brandIds: [],
  buyQty: null,
  getQty: null,
  giftProductId: null,
  groupQty: null,
  bundleItems: [],
  maxRepeatsPerOrder: null,
  flash: null,
  segment: null,
  usesCount: 312,
  spentMinor: '168040',
};
const bundle: DiscountDetail = {
  ...base,
  type: 'BUNDLE',
  name: 'Honey and dates set',
  code: null,
  reward: { kind: 'FIXED', bps: null, amountMinor: '400' },
  minSpendMinor: null,
  maxPerOrderMinor: null,
  budgetMinor: '50000',
  spentMinor: '16400',
  budgetUse: { percent: 32, level: 'ok' },
  usesCount: 41,
  bundleItems: [
    { productId: id(201), quantity: 2 },
    { productId: id(202), quantity: 1 },
  ],
};
const PAGES: Readonly<Record<string, DiscountDetail>> = {
  page: base,
  bundle,
  waiting: {
    ...base,
    type: 'SELLER_SALE',
    name: 'Honey sale',
    code: null,
    displayStatus: 'PENDING_APPROVAL',
    productIds: [id(201)],
    minSpendMinor: null,
    maxPerOrderMinor: null,
    budgetMinor: null,
    budgetUse: null,
    usesCount: 0,
    spentMinor: '0',
    endsAt: null,
  },
  rejected: {
    ...base,
    type: 'SELLER_SALE',
    name: 'Dates half price',
    code: null,
    displayStatus: 'REJECTED',
    productIds: [id(201)],
    minSpendMinor: null,
    maxPerOrderMinor: null,
    budgetMinor: null,
    budgetUse: null,
    usesCount: 0,
    spentMinor: '0',
    endsAt: null,
    rejection: {
      reason: 'MISLEADING',
      note: 'The price before the discount was never charged.\nPlease use the usual price.',
    },
  },
};
const OPTIONS: FormOptions = {
  currency: 'AUD',
  timeZone: ZONE,
  hoursTimeZone: ZONE,
  sellerMaxDiscountBps: 7000,
  approvalAboveBps: 5000,
  newSeller: params.has('new'),
  newSellerDays: 30,
  activeCount: 4,
  maxActive: 20,
  gifts: true,
  shopCustomerGroups: true,
  returningDays: 60,
  nearExpirySale: true,
};

const rows = scenario === 'empty' ? [] : ROWS;
const none = { all: 0, active: 0, scheduled: 0, paused: 0, waiting: 0, ended: 0 };
const ANSWERS: Readonly<Record<string, unknown>> = {
  'promotions/seller/list': {
    items: rows,
    total: rows.length,
    page: 1,
    pageSize: 25,
    paging: 'pages',
    hasNext: false,
  },
  'promotions/seller/list/counts': {
    counts:
      scenario === 'empty'
        ? none
        : { all: 9, active: 3, scheduled: 1, paused: 1, waiting: 1, ended: 3 },
    budgetWarnings: scenario === 'empty' ? 0 : 2,
  },
  'lists/seller/saved-filters': { items: [] },
  'catalog/seller/offers': {
    items: PRODUCTS.map(([n, name, sellerSku]) => ({
      productId: id(n),
      sellerSku,
      product: { name, productCode: sellerSku, primaryImageId: null },
    })),
    hasNext: false,
  },
  'promotions/seller/preview': {
    currency: 'AUD',
    goodsMinor: '5000',
    discountMinor: '750',
    buyerPaysMinor: '4250',
    commissionRateBps: 1500,
    commissionMinor: '638',
    commissionTaxRateBps: 1000,
    commissionTaxIncluded: false,
    commissionTaxMinor: '64',
    sellerReceivesMinor: '3548',
    taxRateEstimated: false,
    approval: null,
    heldUntilReviewed: false,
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
const editing = scenario === 'edit';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={ZONE}>
    <main className="mx-auto max-w-7xl p-4">
      {scenario === 'form' || editing ? (
        <DiscountFormPage
          initial={
            editing
              ? formOf(bundle, ZONE)
              : emptyForm(
                  (params.get('type') ?? 'CART_CODE') as FormType,
                  ZONE,
                  '2026-12-24T00:00:00Z',
                  OPTIONS.returningDays,
                )
          }
          saved={editing ? bundle : null}
          options={OPTIONS}
          zone={ZONE}
          canReadProducts
          marketId="AU"
          csrfToken="tok"
        />
      ) : page === undefined ? (
        <>
          <PageHeader title="Discounts" className="mb-4" actions={<NewDiscount />} />
          <DiscountsView
            csrfToken="tok"
            paging="pages"
            accountId="a"
            marketId="AU"
            timeZone={ZONE}
          />
        </>
      ) : (
        <DiscountPage
          initial={page}
          marketId="AU"
          canReadProducts
          csrfToken="tok"
          timeZone={ZONE}
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
