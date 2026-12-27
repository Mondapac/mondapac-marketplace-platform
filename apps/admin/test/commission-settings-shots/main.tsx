import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CommissionPanel } from '../../src/commission-settings/commission-panel.tsx';
import type { CommissionPage, CommissionPreview } from '../../src/commission-settings/types.ts';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';

// A throwaway page: Commission and payouts with a mocked relay. `?v=` picks the case: open, read (no
// manage key), pending (a change waits), early (the start is too near).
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

window.fetch = (_input, init) => {
  const lead = typeof init?.body === 'string' && init.body.includes('leadDays');
  return Promise.resolve(new Response(JSON.stringify(lead ? deadline : preview), { status: 200 }));
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
    <StepUpProvider>
      <div className="p-4">
        <CommissionPanel initial={page} canManage={variant !== 'read'} csrfToken="tok" />
      </div>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
