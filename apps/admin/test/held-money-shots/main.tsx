import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { HeldMoneyList } from '../../src/held-money/held-money-list.tsx';

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <h1 className="mb-2 text-2xl font-semibold">{messages['held-money'].title}</h1>
      <HeldMoneyList
        paging="pages"
        accountId="shots"
        marketId="AU"
        zone="Australia/Brisbane"
        csrfToken="c"
        canRemind
        access={{ sellers: true, accounts: true, disputes: true }}
      />
    </main>
  </NextIntlClientProvider>,
);
