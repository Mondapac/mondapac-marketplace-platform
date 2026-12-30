import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import {
  CATEGORY_PREVIEW,
  NO_DIFFERENCES,
  SOME_DIFFERENCES,
} from '../category-differences-sample.ts';
import { GENERAL_TERMS } from '../payout-terms-sample.ts';
import { CategoriesPanel } from '../../src/commission-settings/categories-panel.tsx';
import { CommissionPanel } from '../../src/commission-settings/commission-panel.tsx';
import type { CommissionPage, CommissionPreview } from '../../src/commission-settings/types.ts';
import { PayoutTermsCard } from '../../src/payouts/terms-card.tsx';
import { CommissionRateCard } from '../../src/commission/rate-card.tsx';
import type { SellerValuePreview } from '../../src/commission-settings/seller-values.ts';
import { sampleRate } from '../commission-rate-sample.ts';
import { ChangeDiff } from '../../src/system-requests/diff.tsx';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';

// A throwaway page: Commission and payouts with a mocked relay. `?v=` picks the case: open, read (no
// manage key), pending (a change waits), early (the start is too near), seller (the card on a seller's page),
// held (sellers' own planned changes stand in the way), diff (the request of a seller's change),
// rate, rate-general and rate-waits (the commission rate on a seller's page), categories, categories-none and
// categories-read (commission by category).
const variant = new URLSearchParams(location.search).get('v') ?? 'open';
const pending = variant === 'pending' || variant === 'read';
const value = { rateBps: 1600 };
const startsAt = '2027-02-28T14:00:00Z';
const page: CommissionPage = {
  now: '2026-12-27T02:00:00Z',
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  settings: [
    {
      setting: 'general-rate',
      fields: [{ name: 'rateBps', min: 0, max: 3000, higherIsWorse: true }],
      value: { rateBps: 1500 },
      since: null,
      versionId: null,
      next: pending ? { id: 'v2', value, startsAt, cancellable: true, sellersTold: true } : null,
    },
    {
      setting: 'exclusive-customer',
      fields: [
        { name: 'reductionBps', min: 1, max: 10_000, higherIsWorse: false },
        { name: 'floorBps', min: 0, max: 3000, higherIsWorse: true },
        { name: 'months', min: 1, max: 60, higherIsWorse: false },
      ],
      value: { reductionBps: 5000, floorBps: 300, months: 12 },
      since: null,
      versionId: null,
      next: null,
    },
    ...GENERAL_TERMS.map(({ setting, min, max, market }) => ({
      setting,
      fields: [{ name: 'number' as const, min, max, higherIsWorse: null }],
      value: { number: market },
      ...{ since: null, versionId: null, next: null },
    })),
    {
      setting: 'dispute-lead-days',
      fields: [{ name: 'leadDays', min: 1, max: 14, higherIsWorse: null }],
      value: { leadDays: 3 },
      since: null,
      versionId: null,
      next: null,
    },
  ],
  versions: pending
    ? [
        {
          id: 'v2',
          setting: 'general-rate',
          value,
          startsAt,
          state: 'scheduled',
          reason: 'Yearly price review',
          scheduledAt: '2026-12-27T01:00:00Z',
          scheduledBy: 'Sara Karimi',
          cancelled: null,
        },
        {
          id: 'v1',
          setting: 'general-rate',
          value: { rateBps: 1700 },
          startsAt,
          state: 'cancelled',
          reason: 'Yearly price review',
          scheduledAt: '2026-12-26T01:00:00Z',
          scheduledBy: 'John Smith',
          cancelled: {
            at: '2026-12-26T03:00:00Z',
            by: 'Sara Karimi',
            reason: 'The rate was typed wrong',
          },
        },
      ]
    : [],
  sellersWithOwnRate: 14,
  categoriesWithDifference: 2,
  rewardsAllowed: false,
  safety: {
    largestTransfer: { amount: '500000', currency: 'AUD' },
    dailyAlert: { amount: '2000000', currency: 'AUD' },
    bankChangeWaitHours: 24,
    firstPayoutByAdmin: true,
  },
};
const preview: CommissionPreview = {
  setting: 'general-rate',
  before: { rateBps: 1500 },
  after: value,
  worseForSellers: true,
  noticeHours: 720,
  startsAt,
  earliestDay: '2027-01-27',
  tooEarly: variant === 'early',
  subject: 's',
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  sellers: { touched: 186, all: 200 },
  sales: {
    days: 30,
    standard: { lines: 900, base: '8200000', now: '1230000', after: '1312000' },
    exclusive: { lines: 10, base: '100000', now: '7500', after: '8000' },
    rewarded: { lines: 2, base: '12000' },
  },
};

const deadline: CommissionPreview = {
  ...preview,
  setting: 'dispute-lead-days',
  before: { leadDays: 3 },
  after: { leadDays: 5 },
  worseForSellers: false,
  noticeHours: 0,
  startsAt: '2026-12-27T14:00:00Z',
  sellers: { touched: 200, all: 200 },
  sales: null,
};

const payoutDays: CommissionPreview = {
  ...preview,
  ...{ setting: 'payout-days', before: { number: 2 }, after: { number: 16 }, sales: null },
};
const sellerPreview: SellerValuePreview = {
  ...{ setting: 'payout-hold-carrier', before: null, after: 21 },
  steps: [
    { startsAt, before: 7, after: 21 },
    { startsAt: '2027-03-31T14:00:00Z', before: 9, after: 21 },
  ],
  ...{ direction: 'worse', noticeHours: 720, startsAt, earliestDay: '2027-01-27' },
  ...{ tooEarly: false, subject: 's' },
};

const heldUp = {
  code: 'commission-payouts.seller-changes-pending',
  details: {
    sellers: [
      { id: 's1', name: 'Al Noor Grocery' },
      { id: 's2', name: 'Sunnybank Spices' },
    ],
    total: 2,
  },
};

window.fetch = (input, init) => {
  if (variant === 'held') {
    return Promise.resolve(new Response(JSON.stringify(heldUp), { status: 409 }));
  }
  const body = typeof init?.body === 'string' ? init.body : '';
  const url = input instanceof Request ? input.url : input.toString();
  const answer = url.includes('/category-differences/')
    ? CATEGORY_PREVIEW
    : url.includes('/commission-rate/')
      ? ratePreview
      : url.includes('/sellers/')
        ? sellerPreview
        : body.includes('leadDays')
          ? deadline
          : body.includes('payout-days')
            ? payoutDays
            : preview;
  // What has to wait cannot start at once: the dialog then asks for its first day.
  const tooEarly = answer !== deadline && body.includes('"startsOn":null');
  return Promise.resolve(
    new Response(JSON.stringify(tooEarly ? { ...answer, tooEarly } : answer), { status: 200 }),
  );
};

const ratePreview: SellerValuePreview = {
  ...{ setting: 'commission-rate', before: 1200, after: null },
  steps: [
    { startsAt, before: 1200, after: 1500 },
    { startsAt: '2027-03-31T14:00:00Z', before: 1200, after: 1600 },
  ],
  ...{ direction: 'worse', noticeHours: 720, startsAt, earliestDay: '2027-01-27' },
  ...{ tooEarly: false, subject: 's', categoriesDiffer: true },
};
const marketNext = { number: 1600, startsAt: '2027-03-31T14:00:00Z' };
const waits = { id: 'r1', number: 1000, startsAt, cancellable: true, sellerTold: false };
const rates = {
  rate: sampleRate({ own: 1200, versionId: 'r0', marketNext, categoriesDiffer: true }),
  'rate-general': sampleRate(),
  'rate-waits': sampleRate(
    { own: 1200, versionId: 'r0', next: waits },
    {
      versions: [
        {
          ...{ id: 'r1', number: 1000, startsAt, state: 'scheduled' as const },
          ...{ reason: 'Moves its whole range to us', scheduledAt: '2026-12-27T01:00:00Z' },
          ...{ scheduledBy: 'Sara Karimi', cancelled: null },
        },
      ],
    },
  ),
};
const rate = rates[variant as keyof typeof rates] as (typeof rates)['rate'] | undefined;

const sellerVersions = [
  {
    ...{ id: 'n1', setting: 'payout-hold-seller-click' as const, number: 30, startsAt },
    ...{ state: 'scheduled' as const, reason: 'Many late refunds in December' },
    ...{ scheduledAt: '2026-12-27T01:00:00Z', scheduledBy: 'Sara Karimi', cancelled: null },
  },
  {
    ...{ id: 'm1', setting: 'payout-minimum' as const, number: 9000 },
    ...{ startsAt: '2026-12-01T14:00:00Z', state: 'in-force' as const },
    ...{ reason: 'Agreed with the seller', scheduledAt: '2026-11-28T01:00:00Z' },
    ...{ scheduledBy: 'John Smith', cancelled: null },
  },
];

/** The card on the page of a seller: one own value, one change that waits. */
const seller = (
  <PayoutTermsCard
    canEdit
    csrfToken="tok"
    initial={{
      ...{ sellerId: 's1', now: page.now, currency: 'AUD', timeZone: page.timeZone },
      versions: sellerVersions,
      settings: GENERAL_TERMS.map((term) => ({
        ...term,
        ...(term.setting === 'payout-minimum' ? { own: 9000 } : {}),
        ...(term.setting === 'payout-hold-seller-click'
          ? { next: { id: 'n1', number: 30, startsAt, cancellable: true, sellerTold: true } }
          : {}),
      })),
    }}
  />
);

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
    <StepUpProvider>
      <div className="p-4">
        {variant.startsWith('categories') ? (
          <CategoriesPanel
            initial={variant === 'categories-none' ? NO_DIFFERENCES : SOME_DIFFERENCES}
            canManage={variant !== 'categories-read'}
            csrfToken="tok"
          />
        ) : rate !== undefined ? (
          <CommissionRateCard initial={rate} canEdit csrfToken="tok" />
        ) : variant === 'seller' ? (
          seller
        ) : variant === 'diff' ? (
          <ChangeDiff
            kind="commission-payouts.payout-terms"
            before={{ setting: 'payout-hold-carrier', number: null, currency: 'AUD' }}
            after={{ setting: 'payout-hold-carrier', number: 21, currency: 'AUD', startsAt }}
            history={false}
          />
        ) : (
          <CommissionPanel initial={page} canManage={variant !== 'read'} csrfToken="tok" />
        )}
      </div>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
