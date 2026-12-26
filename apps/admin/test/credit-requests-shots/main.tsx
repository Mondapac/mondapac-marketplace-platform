import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CreditRequestsList } from '../../src/wallet/credit-requests-list.tsx';

// `?viewer`: an admin who may only look.
const query = new URLSearchParams(window.location.search);

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <PageHeader title={messages.wallet.list.title} className="mb-4" />
      <CreditRequestsList
        paging="pages"
        accountId="0190a000-0000-7000-8000-0000000000a1"
        csrfToken="shots"
        marketId="AU"
        zone="Australia/Brisbane"
        initialView="all"
        can={{ issue: !query.has('viewer'), customers: !query.has('viewer'), settings: true }}
      />
    </main>
  </NextIntlClientProvider>,
);
