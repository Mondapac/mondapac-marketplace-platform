import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ReviewView } from '../../src/sellers/review-view.tsx';
import type { ReviewRead } from '../../src/sellers/review-types.ts';

// Business details tab (seller page v2, phase 4): masked, shown, and a pending application.
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'masked';
const clear = {
  storeName: 'Cedar Lane Halal Meats',
  businessName: 'Cedar Lane Pty Ltd',
  phone: '+61 7 3000 0000',
  contactEmail: 'owner@cedarlane.example',
  address: { line1: '1 Cedar Lane', suburb: 'Nundah', postalCode: '4012' },
  registeredAddress: null,
  identifier: { scheme: 'abn', value: '51824753556', display: '51 824 753 556' },
  registeredForIndirectTax: true,
};
const dots = '••••';
const masked = {
  ...clear,
  businessName: `C${dots}`,
  phone: `${dots}000`,
  contactEmail: `o${dots}@cedarlane.example`,
  address: { line1: dots, suburb: dots, postalCode: dots },
  identifier: { scheme: 'abn', value: `${dots}556`, display: `${dots}556` },
};
const review = (access: string, isMasked: boolean, status = 'approved'): ReviewRead => ({
  sellerId: '0190a000-0000-7000-8000-000000000001',
  access,
  masked: isMasked,
  current: {
    id: '0190a000-0000-7000-8000-0000000000b1',
    kind: 'onboarding',
    revisionNo: 1,
    status,
    createdAt: '2026-10-08T01:00:00.000Z',
    serviceAreaCode: 'greater-brisbane',
    serviceAreaName: 'Greater Brisbane',
    operatingTimezone: 'Australia/Brisbane',
    registerAtSubmission: {
      outcome: 'active',
      mismatches: [],
      checkedAt: '2026-10-08T00:59:00.000Z',
    },
    storeNameClaimWords: [],
    content: isMasked ? masked : clear,
  },
  previous: null,
  register: {
    lookup: 'configured',
    state: 'active',
    mismatches: [],
    staleReason: null,
    checkedAt: '2026-10-08T00:59:00.000Z',
    blocksApproval: false,
    manualCheck: null,
  },
  decisionInProgress: false,
});
const data =
  scenario === 'shown'
    ? review('approved', false)
    : scenario === 'pending'
      ? review('pending', false, 'pending')
      : review('approved', true);
const element = await ReviewView({
  review: data,
  header: null,
  reveal: { showHref: '#show', hideHref: '#hide' },
});
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="bg-canvas p-4 text-fg sm:p-8">{element}</main>
  </NextIntlClientProvider>,
);
