import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { DifferenceDetailView } from '../../src/money-checks/difference-detail.tsx';
import { MoneyChecksView } from '../../src/money-checks/money-checks-view.tsx';
import { checks, detail } from './fixtures.ts';

const zone = 'Australia/Brisbane';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {window.location.hash === '#detail' ? (
        <DifferenceDetailView
          initial={detail}
          zone={zone}
          canOpenOrders
          canOpenPayouts
          canOpenSellers
          accountId="shots"
          csrfToken="c"
        />
      ) : (
        <>
          <PageHeader title={messages['money-checks'].title} className="mb-2" />
          <MoneyChecksView
            initial={checks}
            paging="pages"
            accountId="shots"
            marketId="AU"
            zone={zone}
            csrfToken="c"
            initialView="open"
            sellerId={null}
            check={null}
          />
        </>
      )}
    </main>
  </NextIntlClientProvider>,
);
