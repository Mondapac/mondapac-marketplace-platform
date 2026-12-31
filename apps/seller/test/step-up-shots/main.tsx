import { Toaster } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PayoutAccountView } from '../../src/payout/payout-account.tsx';
import { TwoStepPanel } from '../../src/security/two-step-panel.tsx';

const page = new URLSearchParams(globalThis.location.search).get('page');

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {page === 'security' ? (
        <TwoStepPanel active csrfToken="shots" />
      ) : (
        <PayoutAccountView
          initial={{
            status: 'not-connected',
            ready: false,
            requirementsDue: 0,
            requirementsPastDue: false,
            coolingOffUntil: null,
            payoutsPaused: false,
            replacement: null,
            secondFactorActive: true,
            changes: [],
          }}
          csrfToken="shots"
          canManage
          back={null}
        />
      )}
    </main>
    <Toaster labels={{ region: 'Action notifications', close: 'Close notification' }} />
  </NextIntlClientProvider>,
);
