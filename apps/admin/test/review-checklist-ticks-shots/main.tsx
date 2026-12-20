import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ReviewDetail } from '../../src/offer-review/detail.tsx';
import type { FirstRow } from '../../src/offer-review/types.ts';
import { DecisionPanel } from '../../src/sellers/decision-panel.tsx';

// Business activities v2, phase 5: the review checklist ticks in the seller application's
// Decision card (`?view=seller`) and in a seller's first Offer review (`?view=offer`).
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const view = new URLSearchParams(location.search).get('view') ?? 'seller';
const items = [
  { id: id(301), text: 'Food business registration seen' },
  { id: id(302), text: 'Cold room or fridge photo seen' },
  { id: id(303), text: 'Business address matches the registration' },
];
const extra = [{ id: id(311), text: 'Bread labels list allergens' }];
window.fetch = ((input: string) => {
  const path = new URL(input, 'http://x').pathname.replace(/^\/api\//, '');
  let body: unknown = { code: 'not-found' };
  let status = 404;
  if (path.endsWith('/review/checklist')) {
    status = 200;
    body = {
      required: 4,
      activities: [
        { activityId: id(1), code: 'butcher', name: 'Butcher', active: true, main: true, items },
        {
          activityId: id(2),
          code: 'bakery',
          name: 'Bakery',
          active: true,
          main: false,
          items: extra,
        },
      ],
    };
  } else if (path.endsWith('/review-checklist')) {
    status = 200;
    body = {
      required: true,
      ticks: [],
      activities: [
        {
          id: id(1),
          code: 'butcher',
          active: true,
          names: [{ locale: 'en', name: 'Butcher' }],
          items,
        },
      ],
    };
  }
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}) as typeof fetch;

const offer = {
  kind: 'offer-first-publication',
  offerId: id(101),
  version: 2,
  sellerId: id(10),
  storeName: 'Al Noor Meats',
  productId: id(201),
  product: { productCode: 'P1', typeCode: 'grocery', name: 'Lamb shoulder 1 kg' },
  sellerSku: 'SKU-1',
  conditionCode: 'new',
  description: { 'en-AU': 'Fresh lamb shoulder, bone in, cut to order.' },
  handling: 'SEALED_ORIGINAL',
  reasons: ['probation'],
  tagTypes: [],
  submittedAt: '2026-12-19T01:00:00.000Z',
  actions: ['approve', 'request-changes'],
} as unknown as FirstRow;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-3xl p-4 md:p-6">
      {view === 'seller' ? (
        <DecisionPanel
          sellerId={id(10)}
          revisionId={id(20)}
          register={{
            lookup: 'none',
            state: 'not-performed',
            mismatches: [],
            staleReason: null,
            checkedAt: null,
            blocksApproval: false,
            manualCheck: null,
          }}
          decisionInProgress={false}
          canDecide
          canCheck={false}
          csrfToken="tok"
        />
      ) : (
        <ReviewDetail
          subject={{ kind: 'first', row: offer }}
          csrfToken="tok"
          zone="Australia/Brisbane"
          canDecide
          viewerKeys={[]}
          layout="page"
          onDecided={() => undefined}
          onReload={() => undefined}
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
