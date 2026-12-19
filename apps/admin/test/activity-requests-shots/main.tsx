import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BusinessActivitiesView } from '../../src/business-activities/business-activities-view.tsx';
import { ActivityRequestsList } from '../../src/business-activities/requests/requests-list.tsx';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const A = { butcher: id(31), grocery: id(32), bakery: id(33), general: id(34), fish: id(35) };
const activities = [
  { id: A.butcher, name: 'Butcher' },
  { id: A.grocery, name: 'Grocery' },
  { id: A.bakery, name: 'Bakery' },
  { id: A.general, name: 'General store' },
  { id: A.fish, name: 'Fishmonger' },
];
const request = (n: number, over: Record<string, unknown>) => ({
  id: id(n),
  version: 1,
  status: 'open',
  sellerId: id(100 + n),
  storeName: 'Store',
  before: { mainActivityId: A.grocery, extraActivityIds: [] },
  requested: { mainActivityId: A.grocery, extraActivityIds: [A.butcher] },
  current: { mainActivityId: A.grocery, extraActivityIds: [] },
  added: [A.butcher],
  removed: [],
  mainChanged: false,
  note: '',
  requestedAt: `2026-12-1${n}T01:30:00.000Z`,
  decidedAt: null,
  decidedBy: null,
  reason: null,
  actions: ['approve', 'turn-down'],
  ...over,
});
const open = [
  request(1, {
    storeName: 'Al-Noor Halal Meats',
    note: 'We opened a butcher counter in October and have a licence from the council.',
  }),
  request(2, {
    storeName: 'Sunrise Bakehouse and Café of Greater Brisbane',
    before: { mainActivityId: A.general, extraActivityIds: [A.grocery] },
    requested: { mainActivityId: A.bakery, extraActivityIds: [A.grocery] },
    current: { mainActivityId: A.general, extraActivityIds: [A.grocery] },
    added: [A.bakery],
    removed: [A.general],
    mainChanged: true,
  }),
  request(3, {
    storeName: 'Bay Fresh Fish',
    before: { mainActivityId: A.fish, extraActivityIds: [A.grocery] },
    requested: { mainActivityId: A.fish, extraActivityIds: [] },
    current: { mainActivityId: A.fish, extraActivityIds: [A.grocery] },
    added: [],
    removed: [A.grocery],
    note: 'We stopped selling pantry items.',
  }),
];
const decided = [
  request(4, {
    status: 'approved',
    storeName: 'Corner Grocer',
    decidedAt: '2026-12-18T03:00:00.000Z',
    decidedBy: { kind: 'staff', name: 'Sara (Catalogue)' },
    actions: [],
  }),
  request(5, {
    status: 'turned-down',
    storeName: 'Spice Route',
    decidedAt: '2026-12-18T05:10:00.000Z',
    decidedBy: { kind: 'staff', name: 'Omar' },
    reason: 'Please upload your food business licence first, then ask again.',
    actions: [],
  }),
  request(6, { status: 'withdrawn', storeName: 'Tiny Treats', actions: [] }),
];
const counts = { open: 3, approved: 12, 'turned-down': 2, withdrawn: 1, all: 18 };
window.fetch = ((input: string) => {
  const url = new URL(input, 'http://x');
  const path = url.pathname.replace(/^\/api\//, '');
  let body: unknown = { code: 'not-found' };
  if (path === 'sellers/admin/activity-requests') {
    const view = url.searchParams.get('view') ?? 'open';
    const items =
      view === 'all'
        ? [...open, ...decided]
        : [...open, ...decided].filter((row) => row.status === view);
    body = {
      items,
      total: items.length,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
      counts,
    };
  } else if (path === 'catalog/admin/business-activities') {
    body = {
      items: [],
      total: 0,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
      locales: { default: 'en', supported: ['en'] },
    };
  } else if (path.startsWith('lists/admin/saved-filters')) {
    body = { items: [], canShare: false };
  }
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

const header = new URLSearchParams(window.location.search).get('page') === 'activities';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {header ? (
        <>
          <PageHeader title={messages['business-activities'].title} className="mb-4" />
          <BusinessActivitiesView
            canEdit
            csrfToken="tok"
            paging="pages"
            accountId={id(99)}
            marketId="AU"
            zone="Australia/Brisbane"
            openRequests={3}
          />
        </>
      ) : (
        <>
          <PageHeader title={messages['business-activities'].requests.title} className="mb-4" />
          <ActivityRequestsList
            activities={activities}
            canDecide
            paging="pages"
            accountId={id(99)}
            marketId="AU"
            zone="Australia/Brisbane"
            csrfToken="tok"
          />
        </>
      )}
    </main>
  </NextIntlClientProvider>,
);
