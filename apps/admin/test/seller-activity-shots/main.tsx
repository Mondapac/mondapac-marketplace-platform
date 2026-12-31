import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ActivityList } from '../../src/sellers/activity/activity-list.tsx';

// Activity tab (seller page v2, phase 9): a page of rows, and a seller with none.
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="bg-canvas p-4 text-fg sm:p-8">
      <ActivityList
        sellerId="0190a000-0000-7000-8000-0000000000c1"
        paging="pages"
        accountId="0190a000-0000-7000-8000-0000000000a1"
        marketId="AU"
        zone="Australia/Brisbane"
        auditLog
        csrfToken="csrf"
      />
    </main>
  </NextIntlClientProvider>,
);
