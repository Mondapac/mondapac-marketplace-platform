import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { MarketLedgerList } from '../../src/ledger/market-ledger-list.tsx';

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <h1 className="mb-2 text-2xl font-semibold">{messages.ledger.title}</h1>
      <div className="flex flex-col gap-4">
        <MarketLedgerList
          paging="pages"
          canSeeOrders
          canSeeSellers
          accountId="shots"
          marketId="AU"
          zone="Australia/Brisbane"
          csrfToken="c"
          currency="AUD"
        />
        <p className="text-sm text-fg-muted">{messages.ledger.footnote}</p>
      </div>
    </main>
  </NextIntlClientProvider>,
);
