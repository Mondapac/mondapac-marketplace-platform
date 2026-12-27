import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { GstStatus } from '../../src/gst-status/gst-status.tsx';
import type { GstAnswer, GstReport, GstStatusView } from '../../src/gst-status/types.ts';

// A throwaway page. `?v=` picks the state.
const settled: GstAnswer = {
  registered: false,
  from: '2026-01-12',
  state: 'settled',
  settleBy: null,
};
const differs: GstAnswer = { ...settled, state: 'differs', settleBy: '2027-01-08T03:00:00Z' };
const open: GstReport = {
  id: 'r',
  version: 1,
  registered: true,
  effectiveFrom: '2026-12-20',
  createdAt: '2026-12-27T01:00:00Z',
  status: 'open',
  refusal: null,
  closedAt: null,
};
const closedAt = '2026-12-28T04:00:00Z';
const zone = 'Australia/Brisbane';
const views: Record<string, GstStatusView> = {
  form: { zone, answer: settled, report: null },
  open: { zone, answer: differs, report: open },
  'turned-down': {
    zone,
    answer: differs,
    report: { ...open, status: 'turned-down', refusal: 'no-document', closedAt },
  },
  matched: {
    zone,
    answer: { ...settled, registered: true, from: '2026-12-27' },
    report: { ...open, status: 'matched', closedAt: open.createdAt },
  },
  none: { zone, answer: null, report: null },
};
const view = views[new URLSearchParams(location.search).get('v') ?? 'form']!;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-3xl p-4">
      <GstStatus view={view} today="2026-12-28" supportEmail="sellers@example.com" csrfToken="t" />
    </main>
  </NextIntlClientProvider>,
);
