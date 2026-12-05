import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ProgressView } from '../../src/sellers/progress-view.tsx';
import type { SellerProgress } from '../../src/sellers/progress-types.ts';

// The two rows john opened on 5 Dec 2026 ("Details incomplete", "Ready to submit"), plus an
// address outside the areas and a seller with no owner yet.
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'incomplete';
const step = (key: string, state: string, fieldsLeft: number | null = null) => ({
  titleKey: `sellers.steps.${key}`,
  state,
  fieldsLeft,
});
const base: SellerProgress = {
  sellerId: '0190a000-0000-7000-8000-000000000001',
  status: 'details-incomplete',
  storeName: 'Nundah Corner Store',
  slug: null,
  origin: 'self',
  owner: { displayName: 'Ibrahim Osman', email: 'ibrahim@nundah.ops.example' },
  serviceAreaCode: null,
  serviceAreaName: null,
  outsideServiceArea: null,
  timezone: null,
  missing: ['address', 'timezone', 'identifier', 'slug'],
  steps: [
    step('business', 'done'),
    step('address', 'to-do', 2),
    step('number', 'to-do', 1),
    step('slug', 'to-do', 1),
    step('submit', 'waiting'),
  ],
  submitted: false,
  createdAt: '2026-11-28T18:31:00.000Z',
  lastChangedAt: '2026-11-28T18:31:00.000Z',
};
const scenarios: Record<string, SellerProgress> = {
  incomplete: base,
  ready: {
    ...base,
    status: 'ready-to-submit',
    storeName: 'R9 Test Grocer',
    slug: 'r9-test-grocer',
    owner: { displayName: 'Test Seller', email: 'r9@r9grocer.ops.example' },
    serviceAreaCode: 'greater-brisbane',
    serviceAreaName: 'Greater Brisbane',
    timezone: 'Australia/Brisbane',
    missing: [],
    steps: [
      step('business', 'done'),
      step('address', 'done'),
      step('number', 'done'),
      step('slug', 'done'),
      step('submit', 'to-do'),
    ],
  },
  outside: {
    ...base,
    status: 'outside-service-area',
    owner: null,
    origin: 'invitation',
    storeName: null,
    missing: ['identifier', 'slug'],
    steps: [
      step('business', 'done'),
      step('address', 'needs-attention'),
      step('number', 'to-do', 1),
      step('slug', 'to-do', 1),
      step('submit', 'waiting'),
    ],
  },
};
const element = await ProgressView({ progress: scenarios[scenario] ?? base });
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="bg-canvas p-4 text-fg sm:p-8">{element}</main>
  </NextIntlClientProvider>,
);
