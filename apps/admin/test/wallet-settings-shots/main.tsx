import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import type { Limit, LimitChange } from '../../src/limits/types.ts';
import { PanelZoneProvider } from '../../src/shared/panel-zone.tsx';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';
import { SettingsPanel } from '../../src/wallet/settings-panel.tsx';

// A throwaway page: Settings › Customer wallet with a mocked relay. `?v=` picks the case: list, read
// (an admin who may only look), failed, zz (a Market of another currency).
const variant = new URLSearchParams(location.search).get('v') ?? 'list';
const pending = {
  requestedAt: '2026-12-26T02:00:00Z',
  requestedBy: 'Sara Karimi',
  approvedBy: null,
  cancellable: true,
  blockedBy: null,
};
const base = { since: null, followsId: null, pending: null, secondAdmin: false } as const;
const limits: Limit[] = [
  {
    ...base,
    setting: 'balance-cap',
    unit: 'money',
    amount: '50000',
    min: '1',
    max: '200000',
    waits: 'raise',
    pending: {
      ...pending,
      id: 'c1',
      amount: '60000',
      reason: 'Finance agreed on a higher balance for the new year.',
      startsAt: '2026-12-29T02:00:00Z',
    },
  },
  {
    ...base,
    setting: 'promo-expiry-months',
    unit: 'months',
    amount: '12',
    min: '3',
    max: '60',
    waits: 'any',
  },
  {
    ...base,
    setting: 'admin-issue-cap',
    unit: 'money',
    amount: '5000',
    min: '0',
    max: '50000',
    waits: 'raise',
    secondAdmin: true,
    pending: {
      ...pending,
      id: 'c2',
      amount: '7500',
      reason: 'More goodwill credit during the Christmas weeks, when deliveries are late.',
      startsAt: null,
    },
  },
  {
    ...base,
    setting: 'admin-daily-cap',
    unit: 'money',
    amount: '50000',
    min: '0',
    max: '200000',
    waits: 'raise',
    secondAdmin: true,
  },
  {
    ...base,
    setting: 'request-expiry-days',
    unit: 'days',
    amount: '7',
    min: '1',
    max: '30',
    waits: 'none',
    since: '2026-12-20T00:00:00Z',
  },
  {
    ...base,
    setting: 'expiring-soon-days',
    unit: 'days',
    amount: '30',
    min: '1',
    max: '90',
    waits: 'none',
  },
  {
    ...base,
    setting: 'spend-confirm-above',
    unit: 'money',
    amount: '20000',
    min: '0',
    max: '100000',
    waits: 'raise',
  },
];
const change: LimitChange = {
  id: 'c2',
  setting: 'admin-issue-cap',
  before: '5000',
  amount: '7500',
  reason: 'More goodwill credit during the Christmas weeks, when deliveries are late.',
  requestedAt: '2026-12-26T02:00:00Z',
  requestedBy: 'Sara Karimi',
  needsApproval: true,
  approvedAt: null,
  approvedBy: null,
  startsAt: null,
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
};
const changes: LimitChange[] = [
  change,
  {
    ...change,
    id: 'c3',
    setting: 'request-expiry-days',
    before: '14',
    amount: '7',
    reason: 'Requests waited too long.',
    startsAt: '2026-12-20T00:00:00Z',
  },
  {
    ...change,
    id: 'c4',
    amount: '10000',
    reason: 'A trial for one week.',
    cancelledAt: '2026-12-24T03:00:00Z',
    cancelledBy: 'Omar Hassan',
    cancelReason: 'Not agreed with finance.',
  },
];
window.fetch = ((url: string, init?: RequestInit) => {
  const answer = (status: number, body: object) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
  if (init?.method === 'POST') {
    return answer(403, {
      code: 'second-factor.required',
      details: { actionKey: 'wallet.limit.change' },
    });
  }
  if (url.includes('limits/history')) return answer(200, { changes });
  if (url.includes('limits')) {
    return variant === 'failed'
      ? answer(503, { code: 'access.unavailable' })
      : answer(200, { currency: variant === 'zz' ? 'JPY' : 'AUD', limits });
  }
  return answer(200, { status: 'active', reason: null, updatedAt: null, version: 1 });
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <PanelZoneProvider zone="Australia/Brisbane">
      <StepUpProvider>
        <div className="p-4">
          <SettingsPanel
            canManage={variant !== 'read'}
            canManageLimits={variant !== 'read'}
            csrfToken="tok"
          />
        </div>
      </StepUpProvider>
    </PanelZoneProvider>
  </NextIntlClientProvider>,
);
