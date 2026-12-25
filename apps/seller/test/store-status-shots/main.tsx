import { AppShell, Icon, Topbar, type IconName } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CounterScreen } from '../../src/counter/counter-screen.tsx';
import { StoreStatus } from '../../src/store-status/store-status.tsx';
import type { StoreStatusNow } from '../../src/store-status/types.ts';

const params = new URLSearchParams(window.location.search);
const scenario = params.get('s') ?? 'open';
const onCounter = params.has('counter');
const ZONE = 'Australia/Brisbane';
// run.mjs sets the clock to Tuesday 12 January 2027, 2:40 pm in Brisbane.
const at = (day: number, hour: number) => new Date(Date.UTC(2027, 0, day, hour - 10)).toISOString();
const OPEN: StoreStatusNow = {
  enabled: true,
  zone: ZONE,
  status: 'open',
  openNow: true,
  changesAt: null,
  shortStatus: null,
  closedDays: null,
  latestShortEnd: at(13, 10),
  openTimes: [
    { start: at(12, 10), end: at(12, 19) },
    { start: at(13, 10), end: at(13, 19) },
  ],
  limits: {
    periodsPerDayMax: 4,
    specialDaysMax: 60,
    daysAheadMax: 400,
    closedDaysMax: 30,
    pauseMaxMinutes: 720,
    busyStepsMinutes: [10, 15, 30, 45],
  },
};
const until = '2027-01-12T05:40:00.000Z';
const views: Record<string, StoreStatusNow> = {
  open: OPEN,
  busy: {
    ...OPEN,
    status: 'busy',
    shortStatus: { id: 's', kind: 'busy', until, extraMinutes: 15 },
  },
  paused: {
    ...OPEN,
    status: 'paused',
    shortStatus: { id: 's', kind: 'paused', until, extraMinutes: null },
  },
  closed: {
    ...OPEN,
    status: 'closed',
    openNow: false,
    closedDays: { id: 'c', firstDate: '2027-01-12', lastDate: '2027-01-24', message: null },
    openTimes: [{ start: at(25, 10), end: at(25, 19) }],
  },
};
const orders = [1, 2].map((n) => ({
  sellerOrderId: `0190a000-0000-7000-8000-00000000000${n}`,
  reference: `MP-1048${n}-A`,
  deliveryMethod: 'pickup',
  acceptBy: new Date(Date.now() + n * 600_000).toISOString(),
  lines: [{ productName: 'Lamb shoulder', variantLabel: '1 kg', quantity: 2 }],
}));
const bodyFor = (path: string): unknown => {
  if (path.includes('store-status')) return views[scenario];
  const now = new Date().toISOString();
  const waiting = scenario === 'busy' ? orders.length : 0;
  if (path.includes('/orders/counter')) {
    return { acceptance: 'manual', waiting, orders: orders.slice(0, waiting), now };
  }
  if (path.includes('/orders/waiting')) {
    return {
      acceptance: 'manual',
      waiting,
      repeating: waiting,
      nearestAcceptBy: null,
      remindFrom: null,
      newestPaidAt: null,
      now,
    };
  }
  return path.includes('unread-count') ? { unread: 0, newest: null } : { items: [] };
};
// A window that went full screen cannot be resized for the next picture.
document.documentElement.requestFullscreen = () => Promise.resolve();
globalThis.fetch = (input) => {
  const path = input instanceof Request ? input.url : String(input);
  return Promise.resolve(new Response(JSON.stringify(bodyFor(path)), { status: 200 }));
};

const status = (
  <StoreStatus topbar={!onCounter} sellerId="s" csrfToken="tok" canManage={!params.has('view')} />
);
const icons: readonly IconName[] = ['pin', 'help', 'search', 'bell', 'user'];

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={ZONE}>
    {onCounter ? (
      <CounterScreen csrfToken="tok" canAccept canReject teamHref={null} status={status} />
    ) : (
      <AppShell
        sidebar={<nav className="p-4 text-sm text-fg-secondary">Menu</nav>}
        topbar={
          <Topbar
            pageTitle="Orders"
            trail={[{ label: 'Orders', href: '/orders' }, { label: 'Packing slips' }]}
            trailLabel="Path"
            status={status}
            actions={icons.map((name) => (
              <span
                key={name}
                className={`size-(--mp-size-control) items-center justify-center ${name === 'pin' ? 'hidden md:flex' : 'flex'}`}
              >
                <Icon name={name} />
              </span>
            ))}
          />
        }
        labels={{
          menu: 'Menu',
          close: 'Close',
          more: 'More',
          main: 'Main',
          collapse: 'Collapse',
          expand: 'Expand',
          toasts: { region: 'Messages', close: 'Close' },
        }}
      >
        <h1 className="text-xl font-semibold">Orders</h1>
        <p className="mt-2 text-sm text-fg-muted">The page stays below the bar.</p>
      </AppShell>
    )}
  </NextIntlClientProvider>,
);
