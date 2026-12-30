import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CustomerMoney } from '../../src/customers/customer-money.tsx';
import { PROMOTIONS_VIEW, WALLET_SETTLE } from '../../src/customers/page-types.ts';
import { CreditRequestsList } from '../../src/wallet/credit-requests-list.tsx';
import { WaitingSettlementsList } from '../../src/wallet/waiting-settlements.tsx';

// `?viewer`: an admin who may only look. `?queue`: the page of the requests to remove credit.
// `?customer`: the promotion credits on the Money tab of a customer's page.
const query = new URLSearchParams(window.location.search);

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {query.has('queue') ? (
        <>
          <PageHeader title={messages.wallet.settlements.title} className="mb-4" />
          <WaitingSettlementsList csrfToken="shots" zone="Australia/Brisbane" canOpenCustomers />
        </>
      ) : query.has('customer') ? (
        <CustomerMoney
          customer={{
            accountId: '0190a000-0000-7000-8000-0000000000c1',
            email: 'ada@example.test',
            displayName: 'Ada Lovelace',
            status: 'active',
            emailVerified: true,
            signedUpAt: '2026-10-01T02:30:00.000Z',
            lastOrderAt: '2026-11-10T02:30:00.000Z',
            orderCount: 3,
            spentMinor: '12550',
            currency: 'AUD',
            refundCount: 1,
            firstOrderAt: '2026-10-05T02:30:00.000Z',
            refundedMinor: '1000',
          }}
          adminAccountId="0190a000-0000-7000-8000-0000000000a1"
          marketId="AU"
          csrfToken="shots"
          keys={new Set([PROMOTIONS_VIEW, WALLET_SETTLE])}
          zone="Australia/Brisbane"
          paging="pages"
          walletBalance={null}
          onCreditTaken={() => undefined}
        />
      ) : (
        <>
          <PageHeader title={messages.wallet.list.title} className="mb-4" />
          <div className="flex flex-col gap-4">
            <CreditRequestsList
              paging="pages"
              accountId="0190a000-0000-7000-8000-0000000000a1"
              csrfToken="shots"
              marketId="AU"
              zone="Australia/Brisbane"
              initialView="all"
              can={{ issue: !query.has('viewer'), customers: !query.has('viewer'), settings: true }}
            />
          </div>
        </>
      )}
    </main>
  </NextIntlClientProvider>,
);
