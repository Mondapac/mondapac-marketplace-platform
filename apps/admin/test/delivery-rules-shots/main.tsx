import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { DeliveryRules } from '../../src/delivery-settings/delivery-rules.tsx';
import type { DeliverySettings } from '../../src/delivery-settings/types.ts';
import type { Limit } from '../../src/limits/types.ts';
import { PanelZoneProvider } from '../../src/shared/panel-zone.tsx';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';

// A throwaway page: Settings › Delivery rules with a mocked relay. `?v=` picks the case: list, read
// (an admin who may only look), zz (a Market of another currency).
const variant = new URLSearchParams(location.search).get('v') ?? 'list';
const currency = variant === 'zz' ? 'JPY' : 'AUD';
const settings: DeliverySettings = {
  enabled: { pickup: true, instant: false, same_day: true, scheduled: true },
  sameDayCutoff: '12:00',
  scheduledDaysAhead: 7,
  scheduledWindowMinutes: 120,
  margin: { kind: 'none' },
  roundingStepMinor: 1,
  version: 1,
  currency,
  marketZone: 'Australia/Brisbane',
  roundingSteps: [1, 5, 10, 50, 100],
};
const limit = (
  setting: string,
  amount: string,
  min: string,
  max: string,
  over: Partial<Limit> = {},
): Limit => ({
  setting,
  unit: 'money',
  amount,
  min,
  max,
  waits: 'raise',
  secondAdmin: false,
  since: null,
  followsId: null,
  pending: null,
  ...over,
});
const FLEETS = [
  limit('fallback-cap', '1000', '0', '5000'),
  limit('quote-min', '500', '100', '5000', { waits: 'lower', since: '2026-12-20T00:00:00Z' }),
  limit('quote-max', '10000', '1000', '50000'),
  limit('uber-direct-max-order', '50000', '100', '100000', {
    pending: {
      id: 'c1',
      amount: '80000',
      reason: 'The new contract covers orders up to this amount.',
      requestedAt: '2026-12-26T02:00:00Z',
      requestedBy: 'Sara Karimi',
      approvedBy: null,
      startsAt: '2026-12-29T02:00:00Z',
      cancellable: true,
      blockedBy: null,
    },
  }),
  limit('zoom2u-max-order', '50000', '100', '100000'),
  limit('doordash-drive-max-order', '50000', '100', '100000'),
  limit('auspost-max-order', '50000', '100', '500000'),
];
const MINIMUM = [limit('minimum-order-max', '100000', '1000', '1000000')];

window.fetch = ((url: string) =>
  Promise.resolve(
    new Response(
      JSON.stringify(
        url.includes('/history')
          ? { changes: [] }
          : { currency, limits: url.includes('minimum-order-limit') ? MINIMUM : FLEETS },
      ),
    ),
  )) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <PanelZoneProvider zone="Australia/Brisbane">
      <StepUpProvider>
        <div className="p-4">
          <DeliveryRules
            initial={settings}
            canManage={variant !== 'read'}
            canSeeMinimumOrder
            canManageMinimumOrder={variant !== 'read'}
            csrfToken="tok"
          />
        </div>
      </StepUpProvider>
    </PanelZoneProvider>
  </NextIntlClientProvider>,
);
