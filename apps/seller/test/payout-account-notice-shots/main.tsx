import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PayoutAccountNoticeBanner } from '../../src/payout/account-notice-banner.tsx';
import type { PayoutAccountAsked } from '../../src/payout/account-notice-types.ts';
import { PayoutAccountView } from '../../src/payout/payout-account.tsx';

const asked: PayoutAccountAsked = {
  state: 'asked',
  dueAt: '2027-01-31T14:00:00Z',
  timeZone: 'Australia/Brisbane',
  ...{ stops: true, pastDue: false, inReview: false },
};
const stopped = { ...asked, state: 'stopped', pastDue: true } as const;
const router = { refresh: () => undefined } as never;

createRoot(document.getElementById('root')!).render(
  <AppRouterContext value={router}>
    <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
      <div className="flex flex-col gap-6 p-4">
        <h1 className="m-0 text-xl font-semibold text-fg">Dashboard</h1>
        <PayoutAccountNoticeBanner asked={asked} isOwner />
        <PayoutAccountNoticeBanner asked={{ ...asked, stops: false, pastDue: true }} isOwner />
        <PayoutAccountNoticeBanner asked={stopped} isOwner={false} />
        <PayoutAccountNoticeBanner asked={{ ...stopped, inReview: true }} isOwner />
        <PayoutAccountView
          initial={{
            ...{ status: 'not-connected', ready: false, requirementsDue: 0 },
            ...{ requirementsPastDue: false, secondFactorActive: true, coolingOffUntil: null },
            ...{ payoutsPaused: false, replacement: null, changes: [] },
          }}
          csrfToken=""
          canManage
          back={null}
          notice={<PayoutAccountNoticeBanner asked={asked} isOwner onAccountPage />}
        />
      </div>
    </NextIntlClientProvider>
  </AppRouterContext>,
);
