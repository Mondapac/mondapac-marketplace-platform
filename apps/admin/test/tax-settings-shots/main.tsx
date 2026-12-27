import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';
import { TaxSettingsPanel } from '../../src/tax/settings-panel.tsx';
import type { Readiness, TaxProposal, TaxSettings } from '../../src/tax/settings-types.ts';

// A throwaway page: Tax settings with a mocked relay. `?v=` picks the case: open, done, unknown
// (counts that cannot be read), read (no manage key), waiting (a second admin is required, with
// changes that wait), approve, few (one admin counts), zz (another currency and tax year).
const variant = new URLSearchParams(location.search).get('v') ?? 'open';
const zz = variant === 'zz';
const row = (code: string, value: string) => ({
  code,
  value,
  version: 1,
  updatedAt: null,
  review: { reviewed: false },
});
const proposal: TaxProposal = {
  id: 'p1',
  code: 'tax-difference-days',
  value: '30',
  reason: 'Sellers asked for more time to talk to their accountant.',
  proposedAt: '2026-12-25T10:00:00Z',
  proposedBy: 'Sara Karimi',
  stale: false,
  blockedBy: null,
  subject: 'p1:1',
};
const waiting: TaxProposal[] = [
  { ...proposal, blockedBy: 'tax.second-admin-required' },
  { ...proposal, id: 'p2', code: 'tax-second-admin', value: 'off', proposedBy: 'John Smith' },
];
const settings: TaxSettings = {
  settings: [
    row('tax-seller-threshold', zz ? 'EUR:4000000' : 'AUD:7500000'),
    row('tax-seller-warning-percent', '80'),
    row('tax-report-period', 'quarter'),
    row('tax-difference-days', '14'),
    row('tax-second-admin', variant === 'waiting' ? 'on' : 'off'),
  ],
  currency: zz ? 'EUR' : 'AUD',
  yearStartMonth: zz ? 1 : 7,
  invoiceLimits: zz ? null : { requiredMinor: 8250, buyerDetailsMinor: 100000 },
  proposals: variant === 'waiting' ? waiting : variant === 'approve' ? [proposal] : [],
  secondAdmins: variant === 'few' ? 1 : 2,
};
const readiness: Readiness =
  variant === 'done'
    ? {
        categories: { open: 0, total: 86 },
        products: { open: 0, total: 0 },
        sellers: { open: 0, total: 38 },
        buying: { open: 0, total: 38 },
        answers: { open: 0, total: 10 },
      }
    : variant === 'unknown'
      ? {
          categories: 'no-access',
          products: 'no-access',
          sellers: null,
          buying: null,
          answers: null,
        }
      : {
          categories: { open: 12, total: 86 },
          products: { open: 9, total: 9 },
          sellers: { open: 2, total: 38 },
          buying: { open: 5, total: 38, off: true },
          answers: { open: 10, total: 10 },
        };

window.fetch = () =>
  Promise.resolve(new Response(JSON.stringify({ code: 'access.unavailable' }), { status: 503 }));

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
    <StepUpProvider>
      <div className="p-4">
        <TaxSettingsPanel
          initial={settings}
          initialReadiness={readiness}
          canManage={variant !== 'read'}
          csrfToken="tok"
        />
      </div>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
