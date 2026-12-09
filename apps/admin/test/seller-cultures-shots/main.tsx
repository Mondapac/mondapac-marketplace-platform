import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CulturesCard } from '../../src/sellers/cultures-card.tsx';
import type { SellerCulture } from '../../src/sellers/cultures-types.ts';

// Cultures card (seller page v2, phase 8): list, empty and unreadable states.
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'list';
const culture = (over: Partial<SellerCulture>): SellerCulture => ({
  cultureId: '0190a000-0000-7000-8000-0000000000c1',
  cultureCode: 'halal',
  names: { 'en-AU': 'Halal' },
  cultureStatus: 'active',
  requiredCertificationType: 'halal',
  status: 'requested',
  reason: null,
  requestedAt: '2026-12-01T01:00:00Z',
  decidedAt: null,
  needsCertificate: true,
  certificate: 'held',
  version: 1,
  ...over,
});
const list = [
  culture({}),
  culture({
    cultureId: '0190a000-0000-7000-8000-0000000000c2',
    cultureCode: 'kosher',
    names: { 'en-AU': 'Kosher' },
    requiredCertificationType: 'kosher',
    certificate: 'missing',
  }),
  culture({
    cultureId: '0190a000-0000-7000-8000-0000000000c3',
    cultureCode: 'vegan',
    names: { 'en-AU': 'Vegan' },
    requiredCertificationType: null,
    needsCertificate: false,
    certificate: 'not-required',
    status: 'approved',
    decidedAt: '2026-12-03T01:00:00Z',
  }),
  culture({
    cultureId: '0190a000-0000-7000-8000-0000000000c4',
    cultureCode: 'organic',
    names: { 'en-AU': 'Organic' },
    requiredCertificationType: null,
    needsCertificate: false,
    certificate: 'not-required',
    status: 'rejected',
    reason: 'No evidence supplied.',
    decidedAt: '2026-12-03T01:00:00Z',
  }),
];
const cultures = scenario === 'empty' ? [] : scenario === 'unreadable' ? null : list;
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="bg-canvas p-4 text-fg sm:p-8">
      <CulturesCard sellerId="s" cultures={cultures} canDecide csrfToken="t" />
    </main>
  </NextIntlClientProvider>,
);
