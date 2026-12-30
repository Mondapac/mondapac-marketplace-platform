import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { EventDetailView } from '../../src/stripe-events/event-detail.tsx';
import { EventsList } from '../../src/stripe-events/events-list.tsx';
import { detail } from './fixtures.ts';

const zone = 'Australia/Brisbane';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {window.location.hash === '#detail' ? (
        <EventDetailView initial={detail} zone={zone} accountId="shots" csrfToken="c" />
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
