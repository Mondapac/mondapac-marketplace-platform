import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { FundingNotice } from '../../src/payouts/funding-notice.tsx';
import { PayoutDetailView } from '../../src/payouts/payout-detail.tsx';
import { PayoutsList } from '../../src/payouts/payouts-list.tsx';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';
import { historyPayouts, latePayouts, splitPayout } from './api-stub.ts';

// `?detail` shows one payout that goes in parts, `?late…` one whose transfer went out late,
// `?history` and `?history-expired` one with its steps, else the list.
const { search } = window.location;
const detail = search === '?detail' ? splitPayout : (historyPayouts[search] ?? latePayouts[search]);
// `?short` and `?unreadable` show the notice about the platform's Stripe balance above the list.
const funding = window.location.search.slice(1);
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const check = {
  checkedAt: '2026-12-27T00:15:00.000Z',
  current: funding === 'short',
  outcome: funding === 'short' ? ('short' as const) : ('unreadable' as const),
  available: funding === 'short' ? aud('120000') : null,
  pending: funding === 'short' ? aud('450000') : null,
  needed: aud('310000'),
  waiting: aud('190000'),
  waitingCount: 2,
  missing: funding === 'short' ? aud('190000') : null,
  aboveLimit: null,
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <StepUpProvider>
      <main className="mx-auto max-w-7xl p-4 md:p-6">
        {detail ? (
          <PayoutDetailView
            initial={detail}
            zone="Australia/Brisbane"
            canApprove
            canOpenSellers
            canSeeOrders
            accountId="shots"
            marketId="AU"
            paging="pages"
            csrfToken="c"
          />
        ) : (
          <>
            <h1 className="mb-2 text-2xl font-semibold">{messages.payouts.title}</h1>
            {funding === 'short' || funding === 'unreadable' ? (
              <FundingNotice check={check} zone="Australia/Brisbane" />
            ) : null}
            <PayoutsList
              paging="pages"
              accountId="shots"
              marketId="AU"
              zone="Australia/Brisbane"
              csrfToken="c"
              initialView="all"
            />
          </>
        )}
      </main>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
