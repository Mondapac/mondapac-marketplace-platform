import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { FleetBoardView } from '../../src/sales/shipments/fleet-board.tsx';

const NOW = Date.parse('2026-12-04T03:00:00.000Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const fleet = (over: Record<string, unknown>) => ({
  fleet: 'x',
  displayName: 'X',
  enabled: true,
  shipments: 0,
  active: 0,
  problems: 0,
  noUpdate: 0,
  medianBookedToDeliveredMinutes: null,
  feed: 'webhook',
  lastFeedAt: null,
  ...over,
});
const board = (range: string) => ({
  range,
  since: ago(600),
  noUpdateMinutes: 30,
  fleets: [
    fleet({
      fleet: 'mondapac_drive',
      displayName: 'Mondapac Drive',
      shipments: range === '7d' ? 61 : 9,
      active: 3,
      problems: 0,
      noUpdate: 0,
      medianBookedToDeliveredMinutes: 48,
      lastFeedAt: ago(2),
    }),
    fleet({
      fleet: 'uber_direct',
      displayName: 'Uber Direct',
      shipments: range === '7d' ? 40 : 6,
      active: 2,
      problems: 1,
      noUpdate: 1,
      medianBookedToDeliveredMinutes: 125,
      lastFeedAt: ago(41),
    }),
    fleet({ fleet: 'zoom2u', displayName: 'Zoom2u', enabled: false }),
    fleet({
      fleet: 'auspost',
      displayName: 'Australia Post',
      feed: 'poll',
    }),
  ],
});
const state = new URLSearchParams(location.search).get('state') ?? 'full';
window.fetch = ((input: string) => {
  const url = new URL(input, 'http://x');
  if (state === 'failed') return Promise.resolve(new Response('{}', { status: 503 }));
  const body = board(url.searchParams.get('range') ?? 'today');
  return Promise.resolve(
    new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }),
  );
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <h1 className="mb-4 text-2xl font-semibold">{messages.shipments['fleet-board'].title}</h1>
      <FleetBoardView zone="Australia/Brisbane" />
    </main>
  </NextIntlClientProvider>,
);
