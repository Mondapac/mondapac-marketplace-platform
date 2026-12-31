import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { EventDetailView } from '../../src/stripe-events/event-detail.tsx';
import type { EventDetail } from '../../src/stripe-events/types.ts';
import { EventsList } from '../../src/stripe-events/events-list.tsx';
import { detail, refusedDetail, reviewedDetail } from './fixtures.ts';

const DETAILS: Record<string, EventDetail> = {
  '#detail': detail,
  '#refused': refusedDetail,
  '#reviewed': reviewedDetail,
};
const shown = DETAILS[window.location.hash];
const zone = 'Australia/Brisbane';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {shown ? (
        <EventDetailView initial={shown} zone={zone} accountId="shots" csrfToken="c" />
      ) : (
        <>
          <PageHeader title={messages['stripe-events'].title} className="mb-2" />
          <EventsList
            initialView="attention"
            paging="pages"
            accountId="shots"
            marketId="AU"
            zone={zone}
            csrfToken="c"
          />
        </>
      )}
    </main>
  </NextIntlClientProvider>,
);
