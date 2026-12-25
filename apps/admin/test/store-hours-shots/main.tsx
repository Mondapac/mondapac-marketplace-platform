import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { OrderAcceptancePanel } from '../../src/order-acceptance/order-acceptance-panel.tsx';
import { StoreHoursCard } from '../../src/sellers/store-hours-card.tsx';
import type { SellerStoreHours } from '../../src/sellers/store-hours-types.ts';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';

const page = new URLSearchParams(window.location.search).get('p') ?? 'settings';

const VALUES: Readonly<Record<string, string>> = {
  'order-acceptance-mode': 'manual',
  'order-acceptance-fast-minutes': '30',
  'order-acceptance-business-minutes': '120',
  'order-acceptance-fast-target-minutes': '10',
  'order-acceptance-business-target-minutes': '60',
  'order-acceptance-business-days': '1,2,3,4,5,6',
  'order-acceptance-opens': '09:00',
  'order-acceptance-closes': '18:00',
  'order-ready-grace-hours': '24',
  'order-acceptance-reminder-minutes': '10',
  'order-acceptance-store-hours': 'off',
  'store-hours-pause-max-hours': '72',
  'store-hours-busy-steps': '15,30,45',
  'store-hours-closed-days-max': '30',
  'store-hours-pickup-days-ahead': '7',
  'store-hours-periods-per-day': '4',
  'store-hours-special-days': '60',
};
const nineToFive = (startDay: number) => ({ startDay, startMinute: 540, lengthMinutes: 480 });
const OPEN: SellerStoreHours = {
  enabled: true,
  zone: 'Australia/Brisbane',
  week: [
    ...[1, 2, 3].map(nineToFive),
    { startDay: 4, startMinute: 420, lengthMinutes: 300 },
    { startDay: 4, startMinute: 960, lengthMinutes: 300 },
    { startDay: 5, startMinute: 1080, lengthMinutes: 480 },
    { startDay: 6, startMinute: 0, lengthMinutes: 1440 },
  ],
  marketWeek: [1, 2, 3, 4, 5, 6].map((startDay) => ({
    startDay,
    startMinute: 540,
    lengthMinutes: 540,
  })),
  specialDays: [
    { date: '2027-01-26', periods: [], label: 'Australia Day' },
    { date: '2027-02-08', periods: [{ startMinute: 600, lengthMinutes: 240 }], label: null },
    { date: '2027-03-26', periods: [], label: 'Good Friday' },
    { date: '2027-03-27', periods: [{ startMinute: 540, lengthMinutes: 240 }], label: null },
    { date: '2027-03-28', periods: [], label: 'Easter Sunday' },
    { date: '2027-03-29', periods: [], label: 'Easter Monday' },
  ],
  status: 'open',
  openNow: true,
  changesAt: '2027-01-12T07:00:00Z',
  shortStatus: null,
  closedDays: { firstDate: '2027-02-15', lastDate: '2027-02-19', message: 'Closed for repairs' },
  pauses: { count: 0, minutes: 0, openMinutes: 0, reasons: [], more: false },
};
const CARDS: Readonly<Record<string, SellerStoreHours | null>> = {
  open: OPEN,
  paused: {
    ...OPEN,
    status: 'paused',
    shortStatus: { until: '2027-01-12T05:40:00Z', extraMinutes: null, reason: 'too-many-orders' },
    pauses: {
      count: 7,
      minutes: 1040,
      openMinutes: 385,
      reasons: [
        { reason: 'too-many-orders', count: 4, minutes: 700 },
        { reason: 'short-staffed', count: 2, minutes: 300 },
        { reason: 'other', count: 1, minutes: 40 },
      ],
      more: false,
    },
  },
  off: { ...OPEN, enabled: false, week: null, specialDays: [], closedDays: null },
  unreadable: null,
};

const body = () =>
  page in CARDS ? (
    <StoreHoursCard hours={CARDS[page] ?? null} />
  ) : (
    <OrderAcceptancePanel
      canManage
      csrfToken="tok"
      initial={{
        settings: Object.entries(VALUES).map(([code, value]) => ({
          code,
          value,
          version: 0,
          updatedAt: null,
          review: { reviewed: false, risk: 'low' },
        })),
      }}
    />
  );

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    <StepUpProvider>
      <main className="mx-auto max-w-6xl p-4">{body()}</main>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
