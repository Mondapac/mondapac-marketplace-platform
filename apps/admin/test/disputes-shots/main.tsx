import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { DisputeDetailView } from '../../src/disputes/dispute-detail.tsx';
import { DisputeTotals } from '../../src/disputes/dispute-totals.tsx';
import { DisputesList } from '../../src/disputes/disputes-list.tsx';
import { EvidencePackView } from '../../src/disputes/evidence-pack.tsx';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';
import { CASE, detail, work } from './case-fixtures.ts';

const ZONE = 'Australia/Brisbane';
/** `?page=case`, `?page=pack`, or the list. */
function Page() {
  const page = new URL(window.location.href).searchParams.get('page');
  if (page === 'case') {
    return (
      <DisputeDetailView
        initial={detail}
        initialWork={work}
        zone={ZONE}
        canDecide
        canOpenOrders
        canOpenSellers
        accountId="shots"
        csrfToken="c"
      />
    );
  }
  if (page === 'pack') return <EvidencePackView disputeId={CASE} zone={ZONE} csrfToken="c" />;
  return (
    <>
      <h1 className="mb-2 text-2xl font-semibold">{messages.disputes.title}</h1>
      <div className="flex flex-col gap-4">
        <DisputeTotals />
        <DisputesList
          paging="pages"
          canSeeOrders
          accountId="shots"
          marketId="AU"
          zone={ZONE}
          csrfToken="c"
          initialView="all"
        />
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <StepUpProvider>
      <main className="mx-auto max-w-7xl p-4 md:p-6">
        <Page />
      </main>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
