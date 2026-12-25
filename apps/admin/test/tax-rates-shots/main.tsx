import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';
import { RatesPanel } from '../../src/tax/rates-panel.tsx';
import type { RateTable, RateVersion, RateVersionList } from '../../src/tax/types.ts';

// A throwaway page: Tax rates with a mocked relay. `?v=` picks the case: empty, versions, read,
// zz (a Market with three tax categories).
const variant = new URLSearchParams(location.search).get('v') ?? 'versions';
const id = (n: number) => `01990000-0000-7000-8000-00000000000${String(n)}`;
const zz = variant === 'zz';
const rates: RateTable = {
  categoryRatesBps: zz ? { standard: 2000, reduced: 550, zero: 0 } : { taxable: 1000, gst_free: 0 },
  deliveryRateBps: zz ? 2000 : 1000,
  commissionRateBps: zz ? 2000 : 1000,
  defaultRateBps: zz ? 2000 : 1000,
};
const act = {
  at: '2026-12-20T03:10:00Z',
  by: 'John Smith',
  reason: 'Follows the letter of the tax adviser of 18 December.',
};
const base: RateVersion = {
  id: id(1),
  version: 1,
  name: 'Rates from July 2026',
  state: 'in-force',
  startsAt: '2026-06-30T14:00:00Z',
  startsOn: '2026-07-01',
  startsNow: false,
  takenOver: false,
  rates,
  follows: { versionId: null },
  subject: `${id(1)}:1`,
  createdAt: '2026-06-01T00:00:00Z',
  updatedAt: '2026-12-20T03:10:00Z',
  updatedBy: 'John Smith',
  scheduled: act,
  cancelled: null,
};
const versions: RateVersion[] = [
  {
    ...base,
    id: id(4),
    name: 'Free delivery tax trial',
    state: 'draft',
    startsAt: '2027-09-30T14:00:00Z',
    startsOn: '2027-10-01',
    rates: { ...rates, deliveryRateBps: 0 },
    follows: { versionId: id(3) },
    scheduled: null,
  },
  {
    ...base,
    id: id(3),
    name: 'Rates from July 2027',
    state: 'scheduled',
    startsAt: '2027-06-30T14:00:00Z',
    startsOn: '2027-07-01',
    rates: { ...rates, deliveryRateBps: 1250 },
    follows: { versionId: id(1) },
  },
  base,
  {
    ...base,
    id: id(2),
    name: 'Christmas correction',
    state: 'cancelled',
    startsAt: '2026-12-24T14:00:00Z',
    startsOn: '2026-12-25',
    cancelled: act,
  },
];
const list: RateVersionList = {
  now: '2026-12-25T10:00:00Z',
  timeZone: zz ? 'Etc/UTC' : 'Australia/Brisbane',
  currency: zz ? 'EUR' : 'AUD',
  pricesIncludeTax: true,
  usualCommissionBps: 1500,
  categories: zz
    ? [
        { code: 'standard', labelKey: 'catalog.tax.standard' },
        { code: 'reduced', labelKey: 'catalog.tax.reduced' },
        { code: 'zero', labelKey: 'catalog.tax.zero' },
      ]
    : [
        { code: 'taxable', labelKey: 'catalog.tax.taxable' },
        { code: 'gst_free', labelKey: 'catalog.tax.gst-free' },
      ],
  builtIn: rates,
  inForceId: variant === 'versions' || variant === 'read' ? id(1) : null,
  versions: variant === 'versions' || variant === 'read' ? versions : [],
};
const figures = { netMinor: '1000', grossMinor: '1100', commissionMinor: '150' };
window.fetch = ((url: string) => {
  const [status, body] = url.includes('/try')
    ? [
        200,
        {
          current: { versionId: id(1), rateBps: 1000, taxMinor: '100', ...figures },
          chosen: { versionId: id(3), rateBps: 1250, taxMinor: '122', ...figures, netMinor: '978' },
        },
      ]
    : [
        403,
        {
          code: 'second-factor.required',
          details: { actionKey: 'tax.rate-version.schedule' },
        },
      ];
  return Promise.resolve(new Response(JSON.stringify(body), { status: status }));
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <StepUpProvider>
      <div className="p-4">
        <RatesPanel initial={list} canManage={variant !== 'read'} csrfToken="tok" />
      </div>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
