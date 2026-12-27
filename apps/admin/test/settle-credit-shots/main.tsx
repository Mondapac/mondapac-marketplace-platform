import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BuyerDeletion } from '../../src/account-deletion/buyer-deletion.tsx';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';
import { WaitingSettlementsList } from '../../src/wallet/waiting-settlements.tsx';
import { SettleCreditDialog } from '../../src/wallet/settle-credit-dialog.tsx';

const ID = '0190a000-0000-7000-8000-0000000000c1';

function Page() {
  const [open, setOpen] = useState(false);
  return (
    <main className="mx-auto max-w-3xl p-4 md:p-6">
      <BuyerDeletion
        accountId={ID}
        waitingPeriodDays={90}
        csrfToken="shots"
        onSettleCredit={() => setOpen(true)}
      />
      {open ? (
        <SettleCreditDialog
          customerId={ID}
          customerName="Sara Ahmadi"
          csrfToken="shots"
          zone="Australia/Brisbane"
          onClose={() => setOpen(false)}
          onSettled={() => setOpen(false)}
        />
      ) : null}
    </main>
  );
}

function Queue() {
  return (
    <main className="p-4 md:p-6">
      <PageHeader title={messages.wallet.settlements.title} className="mb-4" />
      <WaitingSettlementsList csrfToken="shots" zone="Australia/Brisbane" canOpenCustomers />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <StepUpProvider>
      {new URLSearchParams(window.location.search).has('queue') ? <Queue /> : <Page />}
    </StepUpProvider>
  </NextIntlClientProvider>,
);
