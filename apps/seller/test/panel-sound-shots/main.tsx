import { AppShell, Topbar } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CounterScreen } from '../../src/counter/counter-screen.tsx';
import { SellerNotifications } from '../../src/notifications/seller-notifications.tsx';

const scenario = new URLSearchParams(window.location.search).get('s') ?? '';

/** The Counter screen for a Seller Owner, or for the Order Fulfilment role, which cannot reject. */
const counter = (
  <CounterScreen
    csrfToken="tok"
    canAccept
    canReject={scenario !== 'counter-fulfilment'}
    teamHref="/settings/team"
  />
);

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    {scenario.startsWith('counter') ? (
      counter
    ) : (
      <AppShell
        sidebar={<nav className="p-4 text-sm text-fg-secondary">Menu</nav>}
        topbar={
          <Topbar
            pageTitle="Orders"
            trailLabel="Path"
            actions={<SellerNotifications csrfToken="tok" seesOrders />}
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
        <p className="mt-2 text-sm text-fg-muted">The page stays below the strip.</p>
      </AppShell>
    )}
  </NextIntlClientProvider>,
);
