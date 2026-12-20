import { Banner, Card } from '@mondapac/ui';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BusinessActivitiesCard } from '../../src/store-profile/business-activities-card.tsx';
import type {
  ActivityRequest,
  ActivityRequests,
} from '../../src/store-profile/business-activities.ts';

// The Store profile's Business activities card (business activities v2 phase 3) with fixtures:
// the store's activities, a waiting request, a turned-down one, no activity, and the dialog.

const scenario = new URLSearchParams(globalThis.location.search).get('s') ?? 'card';
const BUTCHER = '0190a000-0000-7000-8000-0000000000b1';
const BAKERY = '0190a000-0000-7000-8000-0000000000b2';
const GROCERY = '0190a000-0000-7000-8000-0000000000b3';
const catalogue = {
  defaultLocale: 'en-AU',
  items: [
    {
      id: BUTCHER,
      code: 'butcher',
      names: { 'en-AU': 'Butcher' },
      departments: ['Meat', 'Poultry'],
    },
    { id: BAKERY, code: 'bakery', names: { 'en-AU': 'Bakery' }, departments: ['Bread and bakery'] },
    {
      id: GROCERY,
      code: 'grocery',
      names: { 'en-AU': 'Grocery' },
      departments: ['Pantry', 'Drinks', 'Frozen'],
    },
  ],
};
const assigned = { mainActivityId: BUTCHER, extraActivityIds: [BAKERY] };
const request = (over: Partial<ActivityRequest>): ActivityRequest => ({
  id: '0190a000-0000-7000-8000-0000000000c1',
  version: 1,
  status: 'open',
  before: assigned,
  requested: { mainActivityId: GROCERY, extraActivityIds: [BUTCHER] },
  note: 'We now sell a full grocery range next to the meat counter.',
  requestedAt: '2026-12-18T23:00:00Z',
  decidedAt: null,
  reason: null,
  ...over,
});
const open = request({});
const turnedDown = request({
  status: 'turned-down',
  version: 2,
  decidedAt: '2026-12-19T02:00:00Z',
  reason: 'Please add your food business licence to your documents first.',
});
const requests: Record<string, ActivityRequests> = {
  card: { assigned, open: null, latest: [] },
  dialog: { assigned, open: null, latest: [] },
  'dialog-unchanged': { assigned, open: null, latest: [] },
  'dialog-too-many': { assigned, open: null, latest: [] },
  'dialog-open-exists': { assigned, open: null, latest: [] },
  open: { assigned, open, latest: [open] },
  'turned-down': { assigned, open: null, latest: [turnedDown] },
  none: { assigned: { mainActivityId: null, extraActivityIds: [] }, open: null, latest: [] },
};

// The card when a read failed: the page draws this instead (store-profile.tsx).
function LoadError() {
  const t = useTranslations();
  return (
    <Card title={t('store-profile.activities.title')}>
      <Banner tone="critical">{t('store-profile.activities.unavailable')}</Banner>
    </Card>
  );
}

createRoot(globalThis.document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      {scenario === 'load-error' ? (
        <LoadError />
      ) : (
        <BusinessActivitiesCard
          data={{ requests: requests[scenario] ?? requests['card']!, catalogue }}
          locale="en-AU"
          csrfToken="csrf"
          openOnLoad={scenario.startsWith('dialog')}
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
